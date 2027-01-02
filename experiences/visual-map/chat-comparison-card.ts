import {
  buildComparisonTable,
  comparisonColumnHeader,
  comparisonMarkdown,
  type MapChatComparison
} from "../../core/map-chat-comparison";
import { summaryTextHash } from "../../core/detail-ai-hash";
import { summaryAsText } from "../../ai/markdown-neutralize";
import { sanitizeGeneratedTitle } from "../../core/title-safety";
import { t } from "../../i18n";
import type VisualAgentMapPlugin from "../../main";
import { clone, type MapDocument, type MapNode } from "../../map-model";
import { isManagedMapPath } from "../../repository";
import { chatFailureReason } from "./chat-action-writer";
import type { MapSession } from "./session/map-session";

export type ComparisonAnchor = { path: string; id: string | undefined };

export interface ComparisonCardHost {
  plugin: VisualAgentMapPlugin;
  session: MapSession;
  /** Why the chat may not write to the map the comparison was made on now (another map, presenting, notes loading), or null. */
  planBlock(anchor: ComparisonAnchor): string | null;
  isMerging(nodeId: string): boolean;
  /** The card's title as the chat shows it; null when it left the map. */
  topicTitle(id: string): string | null;
  /** The ordinary new-card write: the notes `create` makes plus the Map.md edit, one transaction and one history step. */
  writeNewBranches(before: MapDocument, target: null, create: (copies: MapNode[]) => Promise<void>): Promise<MapNode[]>;
}

/**
 * "Save as a new card" under a chat comparison (V3.3 F08b): only on the user's press, one new top-level card in this map through
 * the ordinary new-card write (placed like any new top-level card, P1.4), holding the table as Markdown and linking the compared
 * cards' notes as its sources. One undo step; no AI call; the compared cards and their notes are not touched.
 */
export class ComparisonCard {
  /** A save is under way; a second press while it runs writes nothing. */
  private saving = false;
  constructor(private readonly host: ComparisonCardHost) {}

  /**
   * Why a comparison cannot be saved as a card now, or null: its map is not the open one, the map is read-only here (presented,
   * notes loading, a legacy map), it is an AIM map, or one of its cards is being merged. Read when the button is drawn (and again
   * when a merge starts or ends) and again just before the write.
   */
  block(comparison: MapChatComparison, anchor: ComparisonAnchor): string | null {
    const read = this.host.planBlock(anchor);
    if (read) return read;
    if (this.host.session.map?.aim) return t("ui.map_chat_comparison_blocked_aim");
    if (!isManagedMapPath(this.host.plugin.settings, this.host.session.path)) return t("ui.legacy_map_view_only");
    if (comparison.rows.some(row => this.host.isMerging(row.nodeId))) return t("ui.merge_locked");
    return null;
  }

  async save(
    comparison: MapChatComparison,
    anchor: ComparisonAnchor
  ): Promise<{ ok: true; nodeId: string } | { ok: false; reason: string }> {
    const refuse = (reason: string): { ok: false; reason: string } => ({ ok: false, reason });
    if (this.saving) return refuse(t("ui.map_chat_comparison_saving"));
    const blocked = this.block(comparison, anchor);
    if (blocked) return refuse(blocked);
    this.saving = true;
    let made: MapNode | undefined;
    try {
      let reason = "";
      await this.host.plugin.mutate(
        async () => {
          // The queue may have waited: the map is checked again just before the write.
          const again = this.block(comparison, anchor);
          if (again) reason = again;
          else made = await this.write(comparison);
        },
        { told: true }
      );
      return made ? { ok: true, nodeId: made.id } : refuse(reason || t("ui.map_chat_skip_unavailable"));
    } catch (error) {
      // The card is there: only the reading back failed. "Not saved" would have the user make a second one.
      return made ? { ok: true, nodeId: made.id } : refuse(chatFailureReason(error));
    } finally {
      this.saving = false;
    }
  }

  private async write(comparison: MapChatComparison): Promise<MapNode | undefined> {
    const { session, plugin } = this.host;
    const map = session.map;
    if (!map) return undefined;
    const table = buildComparisonTable(comparison, {
      titleOf: id => this.host.topicTitle(id),
      unknown: t("ui.map_chat_comparison_unknown")
    });
    const cut = comparison.truncated;
    const detail = comparisonMarkdown(table, {
      header: column =>
        comparisonColumnHeader(column, {
          withUnit: (name, unit) => t("ui.map_chat_comparison_header_0_1", name, unit),
          noUnit: name => t("ui.map_chat_comparison_no_unit_0", name)
        }),
      gone: t("ui.map_chat_comparison_gone"),
      notes: [
        ...(cut?.rows ? [t("ui.map_chat_comparison_cut_rows_0", String(cut.rows))] : []),
        ...(cut?.attributes ? [t("ui.map_chat_comparison_cut_attributes_0", String(cut.attributes))] : [])
      ]
    });
    // The compared cards' notes, once each, in table order (a card that left the map has none).
    const sourcePaths = [
      ...new Set(
        table.rows.flatMap(row => {
          const node = map.nodes.find(item => item.id === row.nodeId);
          return node ? [node.path] : [];
        })
      )
    ];
    const all = table.rows.flatMap(row => (row.title === null ? [] : [row.title]));
    const list = (names: string[]): string => names.join(t("ui.map_chat_count_separator"));
    // Cut: says ui.map_chat_comparison_more_0_1
    const shown = all.slice(0, 3);
    const names =
      all.length > shown.length ? t("ui.map_chat_comparison_more_0_1", list(shown), String(all.length)) : list(shown);
    // Both stand in the note as text: no tag, comment or hidden-text marker from a source card's title may reach it.
    const plain = (text: string): string =>
      text
        .replace(/[<>]/g, "")
        .replace(/%+/g, match => (match.length > 1 ? "%" : match))
        .trim();
    const title =
      plain(sanitizeGeneratedTitle(all.length ? t("ui.map_chat_comparison_card_title_0", names) : t("ui.new_topic"))) ||
      t("ui.new_topic");
    // The card says every card and what is compared, so the map tells it without opening the note.
    const compared = [...new Set(table.columns.map(column => column.name))];
    // What is compared is named by the AI; the titles are the user's.
    const summary = all.length
      ? summaryAsText(plain(t("ui.map_chat_comparison_summary_0_1", list(all), list(compared))), list(all))
      : "";
    const repo = plugin.repo;
    const parent = map.nodes.find(node => !node.parentId) ?? null;
    const model = plugin.currentModelChoice().model;
    const previous = session.history.undoEntry;
    const made = await this.host.writeNewBranches(clone(map), null, async copies => {
      const node = await repo.createNote(title, model, map, session.path, parent ? "inherited" : "workspace", {
        detail,
        complete: {
          patch: {
            ...(summary ? { summary, summaryTextHash: summaryTextHash(summary) } : {}),
            sourcePaths,
            status: "completed"
          }
        }
      });
      node.parentId = null;
      copies.push(node);
    });
    const pushed = session.history.undoEntry;
    if (pushed && pushed !== previous) pushed.label = t("ui.map_chat_comparison_undo");
    return made[0];
  }
}
