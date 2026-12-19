import { errorMessage } from "../../core/error-message";
import { CardTaskContext } from "./card-task-context";
import { RunAvailability } from "./run-availability";
import { t } from "../../i18n";
import { Notice } from "obsidian";
import { MapSession } from "./session/map-session";
import {
  settingTaken,
  type PlanSetting,
  type PlanBlockPorts,
  type ResearchPlanSession
} from "../../core/research-plan";
import { noteLink } from "../../core/repository-note-references";
import { linkAlias } from "../../core/repository-names";
import type VisualAgentMapPlugin from "../../main";
import { groupByRoot } from "../../core/research-plan";
import { mapPool, NOTE_READS } from "../../core/map-pool";

/** The root of the tree each of these cards is in. */
function rootsOf(tree: Parameters<typeof groupByRoot>[0], ids: readonly string[]): Map<string, string> {
  return new Map([...groupByRoot(tree, ids)].flatMap(([root, group]) => group.map(id => [id, root] as const)));
}

/** What the research plan blocks need from the map view. */
export interface PlanBlocksHost {
  session(): MapSession;
  plugin(): VisualAgentMapPlugin;
  cardContext(): CardTaskContext;
  runAvailability(): RunAvailability;
  closed(): boolean;
}

/** A card note's stored research plan block: reading and writing it, the two-blocks stop, and the notices about it. */
export class PlanBlocks {
  constructor(private readonly host: PlanBlocksHost) {}
  private get session(): MapSession {
    return this.host.session();
  }
  private get plugin(): VisualAgentMapPlugin {
    return this.host.plugin();
  }
  private get cardContext(): CardTaskContext {
    return this.host.cardContext();
  }
  private get runAvailability(): RunAvailability {
    return this.host.runAvailability();
  }
  private get closed(): boolean {
    return this.host.closed();
  }
  /**
   * Where the research plan of the cards is kept: the plan block of each note. Links are `path|title` (the form Obsidian keeps right
   * when a note is renamed); a card whose note cannot take a write now (locked, an AI card, busy with AI, the run or the view gone)
   * reads as it is and is not written, which the caller reports from the session.
   */
  planBlockPorts(signal: AbortSignal): PlanBlockPorts {
    const byId = new Map((this.session.map?.nodes ?? []).map(node => [node.id, node]));
    const stem = (path: string): string => path.replace(/\.md$/i, "");
    const baseOf = (path: string): string => stem(path).split("/").pop() ?? path;
    const titleOf = (id: string): string =>
      this.cardContext.describeForReview(id)?.title ?? baseOf(byId.get(id)?.path ?? id);
    return {
      names: {
        link: id => {
          const path = byId.get(id)?.path ?? id;
          return `${noteLink(path)}|${linkAlias(titleOf(id), baseOf(path))}`;
        },
        resolve: text => {
          const target = stem((/^(.*?)(?<!\\)\|/.exec(text)?.[1] ?? text).replace(/\\\|/g, "|").trim());
          const nodes = [...byId.values()];
          const exact = nodes.find(node => stem(node.path) === target);
          const folded = nodes.filter(node => stem(node.path).toLowerCase() === target.toLowerCase());
          const named = nodes.filter(
            node => !target.includes("/") && baseOf(node.path).toLowerCase() === target.toLowerCase()
          );
          return (exact ?? (folded.length === 1 ? folded[0] : named.length === 1 ? named[0] : undefined))?.id;
        }
      },
      read: async id => {
        const node = byId.get(id);
        if (!node) return { kind: "none" };
        return this.plugin.repo.readPlanBlock(node.path).catch(() => ({ kind: "none" as const }));
      },
      write: async (id, edit) => {
        const node = byId.get(id);
        if (!node || this.closed || signal.aborted || this.runAvailability.aiLockReason("write", [id])) return false;
        if (
          this.plugin.topicRuns.isBusy(node.path) ||
          this.plugin.quickExpandPending.has(node.path) ||
          this.plugin.topicRuns.hasTask(node.path)
        )
          return false;
        try {
          const outcome = await this.plugin.repo.updatePlanBlock(node.path, edit, {
            authorize: () => !signal.aborted && !this.closed
          });
          return outcome === "written";
        } catch {
          return false;
        }
      }
    };
  }
  /** One notice for the cards whose plan could not be saved this run (the run went on with the plan). */
  noticePlanUnsaved(session: ResearchPlanSession): void {
    this.noticePlanSettings(session.settings);
    if (!session.unsaved.length) return;
    const titles = [...new Set(session.unsaved)].map(id => this.cardContext.describeForReview(id)?.title ?? id);
    new Notice(t("ui.research_plan_not_saved_0", titles.join(", ")));
  }
  /** Every added, replaced or refused setting, one line each, as plain text (the values are AI text). */
  noticePlanSettings(settings: readonly PlanSetting[]): void {
    if (!settings.length) return;
    const lines = settings.map(item => {
      const line = item.missing
        ? t("ui.research_plan_setting_missing", item.name, item.wanted)
        : item.added
          ? t("ui.research_plan_setting_added", item.name, item.used)
          : settingTaken(item)
            ? t("ui.research_plan_setting_changed", item.name, item.wanted, item.was)
            : t("ui.research_plan_setting_kept", item.name, item.used, item.wanted);
      return item.tree === undefined ? line : t("ui.research_plan_setting_tree", item.tree, line);
    });
    new Notice(lines.join("\n"), 15000);
  }
  /** Tells why a research plan could not be made (a stop says nothing, except for settings already written to a note). */
  noticePlanFailure(error: unknown, signal: AbortSignal): void {
    const code = (error as { code?: unknown } | null)?.code;
    const written = (error as { settings?: readonly PlanSetting[] } | null)?.settings;
    if (code === "stopped" || signal.aborted) return void (written && this.noticePlanSettings(written));
    if (code === "ambiguous") {
      const id = (error as { detail?: string }).detail ?? "";
      return void new Notice(t("ui.research_plan_two_blocks_0", this.cardContext.describeForReview(id)?.title ?? id));
    }
    new Notice(
      code === "over_budget" ? t("ui.research_plan_too_large") : t("ui.research_plan_failed_0", errorMessage(error))
    );
  }
  /**
   * The shared preflight of every entry: two plan blocks in any card of the run, or in its tree's root, stop it before any planning
   * or AI call, with the notice naming the card. The id of the note holding them when the run must not start.
   */
  async twoBlocksStop(ids: readonly string[], signal: AbortSignal): Promise<string | undefined> {
    const found = await this.firstTwoBlocks(ids, signal);
    if (found) this.noticePlanFailure({ code: "ambiguous", detail: found }, signal);
    return found;
  }
  /** The first note (a card or its tree's root) that holds two plan blocks, if any. */
  private async firstTwoBlocks(ids: readonly string[], signal: AbortSignal): Promise<string | undefined> {
    const ports = this.planBlockPorts(signal);
    const roots = rootsOf(this.cardContext.subtreePlanNodes(), ids);
    const checks = [...new Set(ids.flatMap(id => [id, roots.get(id) ?? id]))];
    const kinds = await mapPool(checks, NOTE_READS, async id => (await ports.read(id)).kind);
    return checks.find((_id, index) => kinds[index] === "ambiguous");
  }
}
