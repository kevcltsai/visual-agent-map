import { Notice } from "obsidian";
import { t } from "../../i18n";
import type VisualAgentMapPlugin from "../../main";
import { joinCardUndo, type CardUndoItem } from "../../map-history";
import type { MapDocument } from "../../map-model";
import { isPlaceholder, type Note } from "../../repository";
import { summaryAiHash, writtenBy } from "../../core/detail-ai-hash";
import { localDate } from "../../core/map-chat-transcript";
import { RESEARCH_OUTLINE_CARDS } from "../../core/steps/research-outline/step";
import { aiModeOptions } from "./ai-mode";
import { type CardRuns } from "./card-runs";
import { type CardTaskContext } from "./card-task-context";
import { researchWebLines, type ResearchWebTally } from "./chat-research-run";
import { type ChatResearchOutcome } from "./map-chat-chain-run";
import { type MapWrite } from "./map-write";
import { type MultiResearch } from "./multi-research";
import { errorNotice } from "./note-style-picker";
import { noteUndoStep } from "./note-undo";
import { type NoteWriteRecord } from "./note-write-record";
import { type ResearchAllRuns } from "./research-all";
import { type ResearchAllControl } from "./research-all-control";
import { type RunAvailability } from "./run-availability";
import { type MapSession } from "./session/map-session";
import { type PlanNode } from "./subtree-plan";
import { type TreeAlignment } from "./tree-alignment";

/** The two levels of 全部研究 before the full notes: 大綱 (one sentence a card) and 預覽 (a brief of each card). */
export type ResearchLevel = "outline" | "preview";

export interface ResearchLevelsHost {
  session(): MapSession;
  plugin(): VisualAgentMapPlugin;
  cardContext(): CardTaskContext;
  runAvailability(): RunAvailability;
  researchAll(): ResearchAllControl;
  multiResearch(): MultiResearch;
  cardRuns(): CardRuns;
  noteRecord(): NoteWriteRecord;
  mapWrite(): MapWrite;
  treeAlignment(): TreeAlignment;
  researchAllRuns(): ResearchAllRuns;
  render(): void;
  closed(): boolean;
  updateHistoryButtons(): void;
  /** The view as the origin of its own note writes. */
  owner(): object;
}

interface LevelRun {
  map: MapDocument;
  path: string;
  signal: AbortSignal;
  live: () => boolean;
}
interface LevelTree {
  /** Every card of the tree, its root first. */
  cards: PlanNode[];
  /** The cards this level writes. */
  write: string[];
}

/** The trees of the chosen roots with the cards a level still has to write: never one that was researched (a brief counts), nor a final question. */
export function levelTrees(
  nodes: readonly PlanNode[],
  level: ResearchLevel,
  roots: readonly string[] | undefined,
  isFinalQuestion: (id: string) => boolean
): LevelTree[] {
  return nodes
    .filter(node => node.parentId === null && (!roots || roots.includes(node.id)))
    .flatMap(root => {
      const cards = [root];
      for (let at = 0; at < cards.length; at++) cards.push(...nodes.filter(node => node.parentId === cards[at].id));
      const write = cards
        .filter(card => !card.researched && !isFinalQuestion(card.id) && !(level === "outline" && card.outlined))
        .map(card => card.id);
      return cards.length > 1 && write.length ? [{ cards, write }] : [];
    });
}

/** 全部研究大綱 and 全部研究預覽 on this map. They share 全部研究's run key, so its button shows them and stops them. */
export class ResearchLevels {
  /** The cards whose outline is being written now (their tag says so). */
  private writing: { path: string; ids: Set<string> } | null = null;
  constructor(private readonly host: ResearchLevelsHost) {}
  private get session(): MapSession {
    return this.host.session();
  }
  private get plugin(): VisualAgentMapPlugin {
    return this.host.plugin();
  }
  isWriting(id: string): boolean {
    return this.writing?.path === this.session.path && this.writing.ids.has(id);
  }
  async start(level: ResearchLevel, roots?: readonly string[]): Promise<void> {
    const map = this.session.map;
    const researchAll = this.host.researchAll();
    if (!map || this.host.closed() || !researchAll.zonesAllowed() || researchAll.blockedByProof()) return;
    const trees = levelTrees(this.host.cardContext().subtreePlanNodes(), level, roots, id =>
      this.host.cardContext().isFinalQuestionId(id)
    );
    if (!trees.length) return void new Notice(t("ui.research_level_nothing_left"));
    const key = this.host.runAvailability().researchAllKey();
    const controller = this.host.researchAllRuns().begin(key);
    if (!controller) return void new Notice(t("ui.research_all_already_running"));
    const path = this.session.path;
    const run: LevelRun = {
      map,
      path,
      signal: controller.signal,
      live: () => !this.host.closed() && this.session.path === path && this.session.map?.id === map.id
    };
    this.host.render();
    try {
      await (level === "outline" ? this.outline(trees, run) : this.preview(trees, run));
    } catch (error) {
      errorNotice(error);
    } finally {
      this.writing = null;
      this.host.researchAllRuns().end(key, controller);
      if (!this.host.closed()) this.host.render();
    }
  }
  private report(
    level: ResearchLevel,
    stopped: boolean,
    done: number,
    skipped: number,
    failed: number,
    web = ""
  ): void {
    const name = t(level === "outline" ? "ui.research_all_outline" : "ui.research_all_preview");
    new Notice(
      [
        t(
          stopped ? "ui.research_level_stopped_0_1_2_3" : "ui.research_level_finished_0_1_2_3",
          name,
          done,
          skipped,
          failed
        ),
        web
      ]
        .filter(Boolean)
        .join(" ")
    );
  }

  /** Each card researched briefly once, from the outline of its tree: no plan, proofread, charts, images or videos. */
  private async preview(trees: readonly LevelTree[], { map, path, signal, live }: LevelRun): Promise<void> {
    const ids = trees.flatMap(tree => tree.write);
    const web: ResearchWebTally = { searches: 0 };
    const outcome = await new Promise<ChatResearchOutcome>(resolve => {
      void this.host.multiResearch().startMultiResearch(
        {
          requirements: "",
          settled: aiModeOptions(false, false, "fast", this.plugin.settings.webResearch !== false, false),
          // A card that holds the user's own text keeps it.
          rewrite: false
        },
        undefined,
        tally => (web.searches += tally.searches),
        resolve,
        signal,
        undefined,
        ids,
        this.host.runAvailability().researchAllKnowledgeKey(),
        { outline: this.host.cardContext().subtreePlanNodes(), chartOwner: signal }
      );
    });
    if (outcome.kind !== "settled") return void new Notice(t("ui.research_all_not_started"));
    const written = (outcome.topics ?? []).filter(topic => topic.status === "succeeded").map(topic => topic.id);
    this.report(
      "preview",
      signal.aborted || outcome.stopped > 0,
      outcome.succeeded,
      ids.length - outcome.succeeded - outcome.failed,
      outcome.failed,
      researchWebLines(web)
        .map(line => line.text)
        .join(" ")
    );
    if (live()) await this.host.mapWrite().hydrate();
    if (written.length) await this.host.treeAlignment().markAligned(written, { path, id: map.id });
  }

  /** One call a tree (more for a very large one): a sentence for each card, and the conclusion of the whole in the root's preview. */
  private async outline(trees: readonly LevelTree[], run: LevelRun): Promise<void> {
    const model = this.host.runAvailability().currentModelId();
    const confirmed = await this.plugin.confirmAiUsage(model, async () => {
      this.writing = { path: run.path, ids: new Set(trees.flatMap(tree => tree.write)) };
      this.host.render();
      const undo: CardUndoItem[] = [];
      const results = await Promise.all(trees.map(tree => this.outlineTree(tree, run, model, undo)));
      const sum = (key: "done" | "skipped" | "failed"): number => results.reduce((total, item) => total + item[key], 0);
      const error = results.find(item => item.error !== undefined)?.error;
      if (error !== undefined && !run.signal.aborted) errorNotice(error);
      this.report("outline", run.signal.aborted, sum("done"), sum("skipped"), sum("failed"));
      if (!run.live()) return;
      if (undo.length) {
        this.session.history.pushSolo(joinCardUndo(undo, t("ui.research_all_outline")));
        this.host.updateHistoryButtons();
      }
      await this.host.mapWrite().hydrate();
    });
    if (!confirmed) new Notice(t("ui.research_all_not_started"));
  }
  private async outlineTree(
    tree: LevelTree,
    { map, signal }: LevelRun,
    model: string,
    undo: CardUndoItem[]
  ): Promise<{ done: number; skipped: number; failed: number; error?: unknown }> {
    const result: { done: number; skipped: number; failed: number; error?: unknown } = {
      done: 0,
      skipped: 0,
      failed: 0
    };
    const context = this.host.cardContext();
    const base = context.planRequestBase(model, context.batchLanguageSource());
    const pathOf = new Map(map.nodes.map(node => [node.id, node.path]));
    const runs = this.plugin.topicRuns;
    // What the call reads is what each write is checked against: a card changed meanwhile is left alone.
    const read = new Map<string, Note>();
    for (const id of tree.write) {
      const node = map.nodes.find(item => item.id === id);
      const blocked =
        !node || !!this.host.runAvailability().aiLockReason("write", [id]) || this.host.cardRuns().holds(node, "write");
      const note = blocked ? null : await this.plugin.repo.readNote(node.path, map).catch(() => null);
      if (note && !note.aiLocked) read.set(id, note);
      else result.skipped++;
    }
    const clean = (summary: string): string => (isPlaceholder(summary) ? "" : summary);
    const summaries = new Map(tree.cards.map(card => [card.id, clean(read.get(card.id)?.summary ?? card.summary)]));
    const ids = [...read.keys()];
    for (let from = 0; from < ids.length && !signal.aborted; from += RESEARCH_OUTLINE_CARDS) {
      const write = ids.slice(from, from + RESEARCH_OUTLINE_CARDS);
      try {
        const reply = await this.plugin.researchOutline(
          {
            ...(base.usageMapPath ? { usageMapPath: base.usageMapPath } : {}),
            language: base.contentLanguage ?? base.language,
            model: base.model,
            reasoning: base.reasoning,
            title: map.title,
            cards: tree.cards.map(card => ({
              id: card.id,
              title: read.get(card.id)?.title ?? card.title,
              parentId: card.parentId,
              summary: summaries.get(card.id) ?? ""
            })),
            write,
            web: this.plugin.settings.webResearch !== false,
            today: localDate(new Date())
          },
          signal
        );
        for (const id of write) {
          const summary = reply.summaries.get(id);
          const saved = read.get(id)!;
          const path = pathOf.get(id)!;
          if (!summary) {
            result.failed++;
            continue;
          }
          if (signal.aborted) break;
          // The user's own sentence is replaced only with a copy of the note kept.
          const own = clean(saved.summary) && writtenBy(saved.summaryAiHash, summaryAiHash(saved.summary)) !== "ai";
          const wrote =
            own && !(await this.backup(path))
              ? "failed"
              : await runs.writeOutline({
                  path,
                  saved,
                  summary,
                  overall: id === tree.cards[0].id ? reply.overall : "",
                  map,
                  origin: this.host.owner(),
                  signal,
                  onWritten: change => {
                    const step = noteUndoStep({
                      repo: this.plugin.repo,
                      path,
                      ...change,
                      label: t("ui.research_all_outline")
                    });
                    undo.push({ name: saved.title, undo: step.undo, redo: step.redo });
                  }
                });
          if (wrote === "written") {
            result.done++;
            summaries.set(id, summary);
          } else result[wrote]++;
        }
      } catch (error) {
        if (signal.aborted) break;
        result.error = error;
        result.failed += write.length;
      }
    }
    if (signal.aborted) result.skipped = tree.write.length - result.done - result.failed;
    return result;
  }
  private async backup(path: string): Promise<boolean> {
    try {
      const record = this.host.noteRecord();
      return (await record.bookBackupNote(path, await record.writebackHooks().readRaw!(path))).ok;
    } catch {
      return false;
    }
  }
}
