import { movedPaths, PathMap } from "../../core/moved-paths";
import { briefKey } from "./multi-research-request";
import { askForPoints, pointsUnderTheirs, withCardPoints } from "../../core/card-points-reply";
import type { ModelChoice } from "../../ai/model-resolution";
import { Notice } from "obsidian";
import { t } from "../../i18n";
import type VisualAgentMapPlugin from "../../main";
import { joinCardUndo, type CardUndoItem } from "../../map-history";
import type { MapDocument } from "../../map-model";
import { isPlaceholder, type Note } from "../../repository";
import { ProgressRender } from "./progress-render";
import { RunClock } from "./cards-progress";
import { summaryOwner } from "../../core/detail-ai-hash";
import { deepSummaryOf, summaryLead } from "../../core/deep-summary";
import { withLostExamples } from "../../core/summary-examples";
import { summaryWidth } from "../../ai/result-utils";
import { DEEP_SUMMARY_MAX_RANGE } from "../../core/repository-settings";
import { followedPreview } from "../../core/repository-note-body";
import { localDate } from "../../core/map-chat-transcript";
import {
  RESEARCH_OUTLINE_CARDS,
  RESEARCH_OUTLINE_SEARCHES,
  RESEARCHED_OUTLINE_CARDS,
  type ResearchOutlineText
} from "../../core/steps/research-outline/step";
import { namesNoSubject, withoutCardStatus } from "../../core/steps/research-outline/card-status";
import { proofBody } from "../../core/steps/research-proof/step";
import { coverFolderName } from "../../core/book-pipeline/cover";
import { failedCards, failedNext, runCounts, skippedWhy, stoppedWhy, type SkipReason } from "./research-report";
import type { BriefOwn } from "./research-all-control";
import type { ResearchBatchResult } from "./multi-research";
import { justDoneOf } from "./just-done";
import { errorNotice } from "./note-style-picker";
import { noteUndoStep } from "./note-undo";
import type { CardActionHost } from "./card-actions";
import type { CoverJob, CoverRun } from "./research-covers";
import { type MapSession } from "./session/map-session";
import { type PlanNode } from "./subtree-plan";
import { type TreeProofControlHost } from "./tree-proof-control";
import type { PlainTab } from "../../core/plain-language/tabs";
import { keepOutlineDraft } from "./outline-draft";
import { KeptLookups } from "./kept-lookups";
import { PlainLanguageRun, topFirst, type PlainOrder, type PlainProgress } from "./plain-language-run";

/** The levels of 全部研究 between 展開 and 深研究: 深摘要 ("outline": a summary and a preview a card) and 淺研究 ("preview": a brief of each card). */
export type ResearchLevel = "outline" | "preview" | "plain";

interface LevelRun {
  map: MapDocument;
  path: string;
  signal: AbortSignal;
  live: () => boolean;
  /** The cards were ticked by hand: another 快速研究 from the menu would take more than what is left of these. */
  picked?: boolean;
}
interface LevelTree {
  /** Every card of the tree, its root first and each branch together, so the cards of one call belong together. */
  cards: PlanNode[];
  /** The cards this level writes. */
  write: string[];
  /** The other cards, each with why it is left alone. */
  leave: SkipReason[];
}

interface SummaryChange {
  id: string;
  before: Note;
  after: Note;
}
interface LevelResult {
  /** The summary is new. */
  done: number;
  /** The user's own summary stayed. */
  kept: number;
  failed: number;
  /** Of the kept and done ones, summaries nobody knows the writer of: replaced, the old note backed up. */
  unsure: number;
  /** Why each other card was left alone. */
  skipped: SkipReason[];
  /** Which cards failed. */
  failedTitles: string[];
  /** Runs after the last call of the run: a card its own call left out gets what another call said about it, or has failed. */
  finish: () => Promise<void>;
  error?: unknown;
}

/**
 * The trees of the chosen roots (a root with cards below it) with the cards a level is for: research never takes a final question, a rewrite does. 深摘要 writes every card, each time it is
 * run; 淺研究 those that are not researched yet (a brief counts).
 */
export function levelTrees(
  nodes: readonly PlanNode[],
  level: ResearchLevel,
  roots: readonly string[] | undefined,
  isFinalQuestion: (id: string) => boolean,
  /** Only these cards; the others are not in the run at all. One with only a quick text is written again: it was ticked. */
  picked?: ReadonlySet<string>
): LevelTree[] {
  return nodes
    .filter(node => node.parentId === null && (!roots || roots.includes(node.id)))
    .flatMap(root => {
      const branch = (top: PlanNode): PlanNode[] => [
        top,
        ...nodes.filter(node => node.parentId === top.id).flatMap(branch)
      ];
      const all = branch(root);
      const cards = picked ? all.filter(card => picked.has(card.id)) : all;
      const write: string[] = [];
      const leave: SkipReason[] = [];
      for (const card of cards)
        if (level !== "plain" && isFinalQuestion(card.id)) leave.push("final");
        else if (level === "preview" && card.researched && !(picked && card.overview)) leave.push("researched");
        else write.push(card.id);
      // A rewrite is also of a root alone: a question tree with no cards yet has tabs too.
      return (picked ? cards.length : all.length > 1) || level === "plain" ? [{ cards, write, leave }] : [];
    });
}

/** The whole tree a card is in, its root first. */
function treeOf(nodes: readonly PlanNode[], id: string): PlanNode[] {
  const byId = new Map(nodes.map(node => [node.id, node]));
  const rootOf = (card: PlanNode): PlanNode => {
    const parent = byId.get(card.parentId ?? "");
    return parent ? rootOf(parent) : card;
  };
  const card = byId.get(id);
  if (!card) return [];
  const root = rootOf(card);
  return [root, ...nodes.filter(node => node !== root && rootOf(node) === root)];
}

/** 深摘要 calls that run at the same time; the other groups wait, and each group shows as soon as it is written. */
const OUTLINE_CALLS = 5;

/**
 * The notes an unfinished 深摘要 (stopped, or with failed cards) has written, with the 字數上限 it used: the next press writes only
 * the others. Kept while Obsidian runs.
 */
const STOPPED = new WeakMap<VisualAgentMapPlugin, PathMap<number>>();
/** What the look-up of a tree found, until all its summaries are written. */
const LOOKUPS = new WeakMap<object, KeptLookups<string>>();

/** A call of a 深摘要 run; `top` when it writes the root or a card right below it, which every tree gets first. */
interface OutlineCall {
  top: boolean;
  run: () => Promise<void>;
}

/** The 深摘要 run of a map: what waits, what it has written, and the look-ups still out. */
interface OutlineRunState {
  path: string;
  /** Every card the run writes. */
  ids: Set<string>;
  queued: Set<string>;
  writing: Set<string>;
  done: number;
  looking: number;
  /** How many calls write its cards. */
  groups: number;
  clock: RunClock;
}

/**
 * What 深摘要 may do with the summary a card has. "keep": the user wrote it, only the preview is written. "backup": who wrote it
 * is not known, so the note is copied first. "replace": the AI's own, or none.
 */
export const summaryRule = (note: Parameters<typeof summaryOwner>[0]): "keep" | "backup" | "replace" =>
  (({ user: "keep", unknown: "backup", ai: "replace", none: "replace" }) as const)[summaryOwner(note)];

/** A 深摘要 paragraph is at least this long; the one sentence of 展開 is 45 characters at most. */
const DEEP_SUMMARY_PARAGRAPH_MIN = 60;
/** An AI summary that is no one sentence: the old list form, or the paragraph of today. */
const isDeepSummary = (summary: string): boolean =>
  !!deepSummaryOf(summary) || summary.trim().length >= DEEP_SUMMARY_PARAGRAPH_MIN;

/**
 * True for a card that is not researched and whose AI summary of an earlier 深摘要 is written anew. The mark may be gone (the
 * user removed it): a summary of the deep form that is the AI's own counts the same.
 */
const replacesOutline = (note: Note): boolean =>
  (note.researchOutline === true || (summaryOwner(note) === "ai" && isDeepSummary(note.summary ?? ""))) &&
  summaryRule(note) !== "keep";

/**
 * A card that already has its 詳細摘要: the AI's own paragraph (the old list form is written anew once), or the mark of an earlier run. 詳細摘要 of a whole tree leaves it
 * alone and writes only the cards without one; clearing a card's summary makes it a card to write again.
 */
export const hasDetailSummary = (note: Note): boolean =>
  note.researchOutline === true ||
  (summaryOwner(note) === "ai" && summaryLead(note.summary ?? "").trim().length >= DEEP_SUMMARY_PARAGRAPH_MIN);

/** The cards that only hold a place: no text, no summary about a subject, no card below, and a title that names nothing. */
const emptyPlaces = (
  cards: ReadonlyArray<{ id: string; title: string; parentId: string | null; summary: string; content?: unknown }>
): Set<string> => {
  const parents = new Set(cards.map(card => card.parentId));
  return new Set(
    cards
      .filter(card => !card.content && !parents.has(card.id) && namesNoSubject(card.title))
      .filter(card => !withoutCardStatus(card.summary).trim())
      .map(card => card.id)
  );
};

/**
 * What the summary of a researched card is written from: its preview and text, without the sentence an automatic preview starts
 * with. That is an old summary, maybe an older one than the card has now: a rewrite leaves the preview as it is. Without a text,
 * what the AI is known to have written of the preview does not count: an earlier 深摘要 guessed it from the titles.
 */
const noteContent = ({
  summary,
  preview,
  previewSection,
  previewAutoHash,
  previewInitialized,
  detail
}: Note): string => {
  const followed = followedPreview(previewSection ?? "", "", previewAutoHash, previewInitialized === true).preview;
  const own = preview.replace(summaryLead(summary), "");
  if (!proofBody(detail)) return proofBody(previewAutoHash && followed !== null ? followed : own);
  return proofBody(
    `${followed !== null ? own.replace(/^\s*[^\s#>|<!*+\-`][^\n]*(?![^\n])(?=\n\s*\n|\s*$)/, "") : own}\n\n${detail}`
  );
};

/**
 * What 深摘要 writes a card from: the text of its note when it is researched. "" for a card that is not, and for one that is
 * called researched but whose note has nothing but its summary: both are written from the titles and the cards above and below.
 */
const researchedContent = (note: Note): string =>
  note.status === "idea" || note.status === "error" ? "" : noteContent(note);

/** 全部研究深摘要 and 全部研究淺研究 on this map. They share 全部研究's run key, so its button shows them and stops them. */
export class ResearchLevels {
  /** True while the run is the rewrite of a tab, which the stop item and the tags name. */
  plainRunning = false;
  /** The trees whose tab is being rewritten now: their bookmark's ⋯ offers the stop. */
  plainRoots: ReadonlySet<string> = new Set();
  /** The cards whose outline is being written now (their tag says so). */
  private writing: ({ path: string; tabs: ReadonlyMap<string, PlainTab> } & PlainProgress) | null = null;
  private outlineRun: OutlineRunState | null = null;
  /** The notes whose summary is being written anew, each by its own call, with what stops it. */
  private readonly rewriting = new PathMap<{ controller: AbortController; clock: RunClock }>();
  rewriteOf(path: string): AbortController | undefined {
    return this.rewriting.get(path)?.controller;
  }
  /** The time of the card whose summary alone is written anew; a card of a whole run has none of its own. */
  rewriteClock(id: string): RunClock | undefined {
    return this.rewriting.get(this.session.map?.nodes.find(node => node.id === id)?.path ?? "")?.clock;
  }
  /** What the card actions run (card-actions.ts). */
  readonly cardActions: Pick<CardActionHost, "briefResearch" | "rewriteSummary"> = {
    briefResearch: card => void this.card(card.id),
    rewriteSummary: card => void this.rewriteSummary(card.id)
  };
  private readonly progress = new ProgressRender(step => {
    if (!this.host.closed()) this.host.render(step);
  });
  /** The rewritten version of a tree (see plain-language-run.ts). */
  readonly plainRun: PlainLanguageRun;
  constructor(
    private readonly host: TreeProofControlHost,
    /** Whether the card shows the tab being written for its tree. */
    private readonly shows: (id: string, tabs: ReadonlyMap<string, PlainTab>) => boolean
  ) {
    this.plainRun = new PlainLanguageRun(host);
  }
  private get lookups(): KeptLookups<string> {
    let kept = LOOKUPS.get(this.plugin);
    if (!kept) LOOKUPS.set(this.plugin, (kept = new KeptLookups<string>()));
    return kept;
  }
  private get stopped(): Map<string, number> {
    let notes = STOPPED.get(this.plugin);
    if (!notes) STOPPED.set(this.plugin, (notes = new PathMap<number>()));
    return notes;
  }
  private get session(): MapSession {
    return this.host.session();
  }
  private get plugin(): VisualAgentMapPlugin {
    return this.host.plugin();
  }
  private openPlain(): PlainProgress | null {
    return movedPaths.same(this.writing?.path, this.session.path) ? this.writing : null;
  }
  /** How far 全部改寫 of the open map is, for the progress line. */
  plainProgress(): { done: number; total: number } | null {
    const run = this.openPlain();
    return run?.total ? { done: run.done, total: run.total } : null;
  }
  plainClock(): RunClock | null {
    return this.openPlain()?.clock ?? null;
  }
  outlineClock(): RunClock | null {
    const run = this.openOutline();
    // While something is looked up nothing comes in between.
    if (run) run.clock.kind = run.groups > 1 && !run.looking ? "groups" : "group";
    return run?.clock ?? null;
  }
  /** What the card shows is being written: 全部改寫 writes a tab, so only a card on that tab says so. */
  isWriting(id: string): boolean {
    const { map } = this.session;
    if (this.openPlain()?.writing.has(id) && this.shows(id, this.writing!.tabs)) return true;
    if (this.openOutline()?.writing.has(id)) return true;
    return !!this.rewriting.size && this.rewriting.has(map?.nodes.find(node => node.id === id)?.path ?? "");
  }
  private openOutline(): OutlineRunState | null {
    return movedPaths.same(this.outlineRun?.path, this.session.path) ? this.outlineRun : null;
  }
  /** A card of the 深摘要 or 全部改寫 run whose group has not started. */
  isQueued(id: string): boolean {
    if (this.openPlain()?.queued.has(id) && this.shows(id, this.writing!.tabs)) return true;
    return !!this.openOutline()?.queued.has(id);
  }
  /** A card of the 深摘要 run, whose one undo step comes when the run ends: a move made for its growth waits for that step. */
  holdsStep(id: string): boolean {
    return !!this.openOutline()?.ids.has(id);
  }
  /** How far the 深摘要 run of the open map is, for the progress line. */
  outlineProgress(): { done: number; total: number; looking: boolean } | null {
    const run = this.openOutline();
    return run && { done: run.done, total: run.ids.size, looking: run.looking > 0 };
  }
  async start(
    level: ResearchLevel,
    roots?: readonly string[],
    /** For "plain": the tabs to write. */
    plain?: PlainOrder,
    /** Only these cards (the ones ticked in 全部研究's window). */
    picked?: ReadonlySet<string>
  ): Promise<void> {
    const map = this.session.map;
    const researchAll = this.host.researchAll();
    if (!map || this.host.closed() || !researchAll.zonesAllowed() || researchAll.blockedByProof()) return;
    const trees: LevelTree[] = plain?.picture
      ? plain.picture.trees.map(tree => ({ ...tree }))
      : levelTrees(
          this.host.cardContext().subtreePlanNodes(),
          level,
          roots,
          id => this.host.cardContext().isFinalQuestionId(id),
          picked
        );
    if (!trees.length) return void new Notice(t("ui.research_all_no_tree"));
    if (!trees.some(tree => tree.write.length))
      return void new Notice(
        [
          t(
            "ui.research_all_nothing_left_0",
            trees.flatMap(tree => tree.leave.filter(reason => reason === "researched")).length
          ),
          t("ui.research_all_redo_summary_0", t("ui.research_all_outline")),
          t("ui.research_all_redo_0_1", t("ui.research_all"), t("ui.research_pick_again_short"))
        ].join(" ")
      );
    const key = this.host.runAvailability().researchAllKey();
    const controller = this.host.researchAllRuns().begin(key);
    if (!controller) return void new Notice(t("ui.research_all_already_running"));
    const path = this.session.path;
    const run: LevelRun = {
      map,
      path,
      signal: controller.signal,
      live: () => !this.host.closed() && movedPaths.same(this.session.path, path) && this.session.map?.id === map.id,
      picked: !!picked
    };
    try {
      this.plainRunning = !!plain;
      this.plainRoots = new Set(plain?.picture ? [plain.picture.id] : plain ? trees.map(tree => tree.cards[0].id) : []);
      this.host.render();
      await (plain
        ? this.plainRun.run(trees, { ...run, progress: state => this.markPlain(path, state, plain.tabs) }, plain)
        : level === "outline"
          ? this.outline(trees, run)
          : this.preview(trees, run));
    } catch (error) {
      errorNotice(error);
    } finally {
      this.writing = null;
      this.outlineRun = null;
      this.plainRunning = false;
      this.plainRoots = new Set();
      this.host.researchAllRuns().end(key, controller);
      this.progress.now();
    }
  }
  /** How many cards of this tree a rewrite of `tab` would write now; 0 also where the tree cannot be rewritten. */
  async plainPending(rootId: string, tab: PlainTab): Promise<number> {
    const map = this.session.map;
    if (!map) return 0;
    const trees = levelTrees(this.host.cardContext().subtreePlanNodes(), "plain", [rootId], id =>
      this.host.cardContext().isFinalQuestionId(id)
    );
    return this.plainRun.pending(trees, map, tab);
  }
  private markPlain(path: string, state: PlainProgress, tabs: ReadonlyMap<string, PlainTab>): void {
    this.writing = { ...state, path, tabs };
    this.progress.soon();
  }
  /**
   * 快速研究 of these cards beside whatever else runs on the map, in a batch of its own (`key`) that is stopped on its cards. The
   * window and the toolbar go through {@link start} when nothing else runs, the AI chat through its own batch; all of them end in
   * `startMultiResearch`.
   */
  async cards(
    ids: readonly string[],
    { key, requirements, ...own }: BriefOwn & { key: string; requirements?: string }
  ): Promise<ResearchBatchResult> {
    const map = this.session.map;
    if (!map || this.host.closed()) return { kind: "not_started" };
    const { path } = this.session;
    const live = (): boolean =>
      !this.host.closed() && movedPaths.same(this.session.path, path) && this.session.map?.id === map.id;
    // Stop: goes on, it is stopped on its cards through `key`.
    const { signal } = new AbortController();
    const outcome = await this.briefs(ids, { map, path, signal, live }, { ...own, key, requirements });
    // Closed on the way, the cards that never came out stay to be finished.
    if (outcome.kind === "settled" && ids.length > 1 && live()) justDoneOf(this.plugin).dropRest(map.id);
    return outcome;
  }
  /** 淺研究 of one card, beside whatever else runs on the map; it is stopped on the card like any research. */
  async card(id: string, requirements = ""): Promise<boolean> {
    const outcome = await this.cards([id], { key: briefKey(this.session.path, [id]), requirements });
    return outcome.kind === "settled" && outcome.succeeded > 0;
  }
  /**
   * 用 AI 重寫摘要 of one card: the summary is replaced whoever wrote it, after a backup and as one undo step. The AI does not see
   * the old one. A researched card gets it from its own note and keeps its preview.
   */
  async rewriteSummary(id: string): Promise<void> {
    const { map, path: mapPath } = this.session;
    const node = map?.nodes.find(item => item.id === id);
    if (!map || !node || this.host.closed() || this.host.cardRuns().holds(node, "tab")) return;
    const { path } = node;
    if (this.host.cardRuns().holds(node, "write")) return void new Notice(t("ui.research_all_already_running"));
    const { model, reasoning } = this.host.runAvailability().runChoice();
    const live = (): boolean =>
      !this.host.closed() && movedPaths.same(this.session.path, mapPath) && this.session.map?.id === map.id;
    // Stop: goes on, the summary is written to its note also when the map is closed.
    const controller = new AbortController();
    const { signal } = controller;
    this.rewriting.set(path, { controller, clock: new RunClock("one") });
    try {
      this.host.render();
      await this.plugin.confirmAiUsage(model, async () => {
        const context = this.host.cardContext();
        const nodes = context.subtreePlanNodes();
        const { webResearch } = this.plugin.settings;
        const saved = await this.plugin.repo.readNote(path, map);
        if (saved.aiLocked) return void new Notice(t("ui.card_action_off_ai_lock"));
        const content = researchedContent(saved);
        const base = context.planRequestBase(model, context.batchLanguageSource(), reasoning);
        const request = {
          ...(base.usageMapPath ? { usageMapPath: base.usageMapPath } : {}),
          language: base.contentLanguage ?? base.language,
          model: base.model,
          reasoning: base.reasoning,
          title: map.title,
          today: localDate(new Date()),
          summaryMax: this.plugin.settings.deepSummaryMax
        };
        const tree = treeOf(nodes, id).map(card => ({
          id: card.id,
          title: card.title,
          parentId: card.parentId,
          summary: card.id === id || isPlaceholder(card.summary) ? "" : card.summary,
          ...(card.id === id && content ? { content } : {})
        }));
        const empty = emptyPlaces(tree);
        const cards = tree.filter(card => card.id === id || !empty.has(card.id));
        // Looked up for this card, with the cards right above and below it.
        const near = cards.filter(card => [card.id, card.parentId].includes(id) || card.id === node.parentId);
        const asked = [request.language, map.title, near.map(({ id, title, parentId }) => [id, title, parentId])];
        const findings =
          webResearch !== false && !content
            ? await this.lookups.of(`summary:${path}`, asked, () => this.lookUp({ ...request, cards: near }, signal))
            : "";
        const reply = await this.plugin.topicRuns.outline(
          { ...request, cards, write: [id], findings, covers: false },
          signal
        );
        const text = reply.get(id);
        const changes: SummaryChange[] = [];
        const failed = (): void =>
          void new Notice(
            t(signal.aborted ? "ui.summary_rewrite_stopped_0" : "ui.summary_rewrite_failed_0", saved.title)
          );
        if (signal.aborted || !text?.summary) return failed();
        const write = {
          path,
          saved,
          researched: !!content,
          summary: withCardPoints(text.summary, text.points ?? []),
          points: !!text.points,
          preview: text.preview,
          language: request.language,
          map,
          origin: this.host.owner()
        };
        const wrote = await this.plugin.topicRuns.writeOutline({
          ...write,
          signal,
          backup: () => this.host.noteRecord().texts.backup(path),
          onWritten: change => changes.push({ id, ...change })
        });
        if (wrote === "backup_failed") return failed();
        this.lookups.drop(`summary:${path}`);
        if (wrote === "edited" && !signal.aborted) {
          keepOutlineDraft(this.plugin, id, saved.title, write);
          return void new Notice(t("ui.research_draft_kept"));
        }
        if (wrote !== "written" && signal.aborted) return failed();
        await this.host.treeAlignment().followSummaries(map, changes);
        const previous = this.session.history.undoEntry;
        const undoable = changes.length > 0 && live();
        if (undoable) {
          const label = t("ui.card_menu_rewrite_summary");
          const step = noteUndoStep({ repo: this.plugin.repo, path, ...changes[0], label });
          this.pushUndo([{ name: saved.title, undo: step.undo, redo: step.redo }], label, map, changes);
        }
        const ended = t(
          wrote === "written" ? "ui.summary_rewritten_0" : "ui.summary_rewrite_changed_meanwhile_0",
          saved.title
        );
        if (undoable) this.host.noteRecord().undoNotice(ended, previous);
        else new Notice(ended);
        if (live()) await this.host.mapWrite().hydrate();
      });
    } catch (error) {
      if (signal.aborted) new Notice(t("ui.summary_rewrite_stopped_0", this.session.notes.get(id)?.title ?? node.path));
      else errorNotice(error);
    } finally {
      this.rewriting.delete(path);
      if (!this.host.closed()) this.host.render();
    }
  }
  /** One undo step for the written cards; the marks of the cards built on them go back and forth with the summaries. */
  private pushUndo(
    items: readonly CardUndoItem[],
    label: string,
    map: MapDocument,
    changes: readonly SummaryChange[]
  ): void {
    this.session.history.pushSolo(
      this.host.treeAlignment().followInUndo(joinCardUndo(items, label), map, changes),
      changes.map(change => change.id)
    );
    this.host.updateHistoryButtons();
  }
  private treeKey(tree: LevelTree, map: MapDocument): string {
    return `${map.id}\n${tree.cards[0].id}`;
  }
  /** What the summaries look up before they are written. A failed look-up leaves nothing found; they are written all the same. */
  private async lookUp(
    request: Omit<Parameters<VisualAgentMapPlugin["topicRuns"]["outlineLookup"]>[0], "searches">,
    signal: AbortSignal,
    answered?: () => void
  ): Promise<string> {
    try {
      const searches = RESEARCH_OUTLINE_SEARCHES;
      const found = await this.plugin.topicRuns.outlineLookup({ ...request, searches }, signal);
      if (!signal.aborted) answered?.();
      return found;
    } catch (error) {
      if (!signal.aborted)
        this.plugin.logs.appendLog(
          "warn",
          `research-level look-up failed: ${error instanceof Error ? error.message : String(error)}`
        );
      return "";
    }
  }
  /** Why no run may write this card now; undefined when one may. */
  private blockedBy(id: string, map: MapDocument): "locked" | "busy" | undefined {
    if (this.host.runAvailability().aiLockReason("write", [id])) return "locked";
    const node = map.nodes.find(item => item.id === id);
    return !node || this.host.cardRuns().holds(node, "write") ? "busy" : undefined;
  }

  /** Each card researched briefly once, from the outline of its tree: no plan, proofread, charts or videos. */
  private async preview(trees: readonly LevelTree[], run: LevelRun): Promise<void> {
    const { map, signal, live } = run;
    const ids = trees.flatMap(tree => tree.write);
    const marks = justDoneOf(this.plugin);
    marks.begin(map.id, { depth: "quick", ids });
    // The batch leaves these out before it starts.
    const blockedIds = ids.filter(id => this.blockedBy(id, map));
    const blocked = blockedIds.flatMap(id => this.blockedBy(id, map) ?? []);
    const outcome = await this.briefs(ids, run);
    // Closed on the way, the cards that never came out stay to be finished.
    if (live() && !signal.aborted) marks.dropRest(map.id);
    // Nothing started: the cards that were locked or busy say why.
    if (outcome.kind !== "settled")
      return marks.notStarted(map.id, new Map(blockedIds.map((id, index) => [id, blocked[index]])));
    blockedIds.forEach((id, index) => marks.skipped(map.id, id, blocked[index]));
  }
  /** The batch of 快速研究 and what every one of them leaves: one undo step for several cards, the map read again, the cards marked as in line. */
  private async briefs(
    ids: readonly string[],
    { map, path, signal, live }: LevelRun,
    { key, requirements, ...own }: BriefOwn & { key?: string; requirements?: string } = {}
  ): Promise<ResearchBatchResult> {
    // What the cards' research writes is one undo step, named after the level, as 詳細摘要's is. A card the batch leaves out
    // (one researched on its own meanwhile) keeps its own steps, and so does a card researched alone.
    const paths =
      ids.length < 2
        ? []
        : ids.filter(id => !this.blockedBy(id, map)).flatMap(id => map.nodes.find(node => node.id === id)?.path ?? []);
    const writes = this.host.noteRecord().collectWrites(paths);
    let outcome: ResearchBatchResult;
    try {
      outcome = await this.host.researchAll().runBriefs(ids, signal, key, requirements, own);
    } finally {
      writes.end();
    }
    if (writes.items.length && live()) {
      const label = t("ui.research_all_preview");
      const step = joinCardUndo(writes.items, label);
      this.session.history.pushSolo(step, ids);
      justDoneOf(this.plugin).wroteAll(step, ids);
      this.host.updateHistoryButtons();
    }
    if (outcome.kind !== "settled") return outcome;
    const written = outcome.topics.filter(topic => topic.status === "succeeded").map(topic => topic.id);
    if (live()) await this.host.mapWrite().hydrate();
    if (written.length) await this.host.treeAlignment().markAligned(written, { path, id: map.id });
    return outcome;
  }

  /**
   * A few calls of a few cards at a time, each with the whole tree to read: a group's summaries show when it is written and the
   * next one starts. The covers are looked for after all text is written.
   */
  private async outline(all: readonly LevelTree[], run: LevelRun): Promise<void> {
    // Cards that already have their 詳細摘要 are left alone: only the others are written.
    const have = new Set<string>();
    const pathsById = new Map(run.map.nodes.map(node => [node.id, node.path]));
    for (const id of all.flatMap(tree => tree.write)) {
      const note = await this.plugin.repo.readNote(pathsById.get(id) ?? "", run.map).catch(() => null);
      if (note && !note.aiLocked && hasDetailSummary(note) && summaryRule(note) !== "keep") have.add(id);
    }
    const chosen = all.map(tree => ({ ...tree, write: tree.write.filter(id => !have.has(id)) }));
    if (!chosen.some(tree => tree.write.length)) return void new Notice(t("ui.research_outline_all_have_0", have.size));
    const { model, reasoning } = this.host.runAvailability().runChoice();
    await this.plugin.confirmAiUsage(model, async () => {
      const state: OutlineRunState = {
        path: run.path,
        ids: new Set(),
        queued: new Set(),
        writing: new Set(),
        done: 0,
        looking: 0,
        groups: 0,
        clock: new RunClock("group")
      };
      this.outlineRun = state;
      // After an unfinished run only what it did not write is written, unless nothing is left or the limit has changed since.
      const max = this.plugin.settings.deepSummaryMax;
      const stopped = this.stopped;
      const pathOf = new Map(run.map.nodes.map(node => [node.id, node.path]));
      const alreadyWritten = (id: string): boolean => stopped.get(pathOf.get(id)!) === max;
      const every = chosen.flatMap(tree => tree.write);
      const rest = every.some(alreadyWritten) && !every.every(alreadyWritten);
      const trees = rest
        ? chosen.map(tree => ({ ...tree, write: tree.write.filter(id => !alreadyWritten(id)) }))
        : chosen;
      const before = every.length - trees.flatMap(tree => tree.write).length + have.size;
      const paths = chosen.flatMap(tree => tree.cards.map(card => pathOf.get(card.id)!));
      if (!rest) for (const path of paths) stopped.delete(path);
      const round: string[] = [];
      const covers: CoverJob[] = [];
      // Set when the covers start; an undo after that takes the card's cover back too.
      let placing: CoverRun | undefined;
      const undo: CardUndoItem[] = [];
      const changes: SummaryChange[] = [];
      const written = (path: string, name: string, change: SummaryChange): void => {
        const { repo } = this.plugin;
        changes.push(change);
        const step = noteUndoStep({ repo, path, ...change, label: t("ui.research_all_outline") });
        round.push(path);
        // Undone, the note no longer has this run's text.
        let taken: number | undefined;
        undo.push({
          name,
          undo: async scope => {
            await step.undo(scope);
            taken = stopped.get(path);
            stopped.delete(path);
            await placing?.take(path, scope ?? repo);
          },
          redo: async scope => {
            await step.redo(scope);
            if (taken !== undefined) stopped.set(path, taken);
            await placing?.put(path, scope ?? repo);
          }
        });
      };
      // The calls of all trees share one limit.
      const queue: OutlineCall[] = [];
      const results = await Promise.all(
        trees.map(tree => this.outlineTree(tree, run, { model, reasoning }, state, queue, covers, written))
      );
      // Stable: within that, each tree keeps its branch after branch order.
      queue.sort((a, b) => Number(b.top) - Number(a.top));
      state.groups = queue.length;
      if (!run.signal.aborted)
        new Notice(
          rest
            ? t("ui.research_outline_rest_0", state.ids.size)
            : have.size
              ? t("ui.research_outline_missing_0_1", state.ids.size, have.size)
              : t("ui.research_outline_all_0", state.ids.size)
        );
      const worker = async (): Promise<void> => {
        for (let next = queue.shift(); next && !run.signal.aborted; next = queue.shift()) await next.run();
      };
      await Promise.all(Array.from({ length: Math.min(OUTLINE_CALLS, queue.length) }, worker));
      for (const item of results) await item.finish();
      // A run that was stopped or that lost cards is not finished.
      if (run.signal.aborted || results.some(item => item.failed)) for (const path of round) stopped.set(path, max);
      else {
        for (const path of paths) stopped.delete(path);
        for (const tree of trees) this.lookups.drop(this.treeKey(tree, run.map));
      }
      const sum = (key: "done" | "failed" | "kept" | "unsure"): number =>
        results.reduce((total, item) => total + item[key], 0);
      const error = results.find(item => item.error !== undefined)?.error;
      const [done, kept, failed, unsure] = [sum("done"), sum("kept"), sum("failed"), sum("unsure")];
      // A call that failed but whose cards another call answered for is no failure.
      if (error !== undefined && failed && !run.signal.aborted) errorNotice(error);
      const total = trees.flatMap(tree => tree.cards).length - before;
      // A stop leaves cards without a reason of their own: they are the ones not written yet.
      const skipped = total - done - kept - failed;
      const reasons = results.flatMap((item, at) => [...trees[at].leave, ...item.skipped]);
      const ended = [
        runCounts({
          name: t("ui.research_all_outline"),
          stopped: run.signal.aborted,
          total,
          done,
          kept,
          skipped,
          failed
        }),
        failedCards(results.flatMap(item => item.failedTitles)),
        failedNext(failed, t("ui.failed_next_rest_0", t("ui.research_all_outline"))),
        run.signal.aborted ? stoppedWhy(done, reasons, skipped) : skippedWhy(reasons, skipped),
        unsure ? t("ui.summary_unsure_backed_up_0", unsure) : ""
      ]
        .filter(Boolean)
        .join(" ");
      this.plugin.logs.appendLog(
        "info",
        `research-level map=${run.map.id} level=2 written=${undo.length} cards=${run.map.nodes.length}`
      );
      if (covers.length && !run.signal.aborted) placing = this.plugin.researchCovers.start(covers);
      await this.host.treeAlignment().followSummaries(run.map, changes);
      if (!run.live()) return void new Notice(ended);
      const previous = this.session.history.undoEntry;
      if (undo.length) this.pushUndo(undo, t("ui.research_all_outline"), run.map, changes);
      if (undo.length) this.host.noteRecord().undoNotice(ended, previous);
      else new Notice(ended);
      await this.host.mapWrite().hydrate();
    });
  }
  /** Reads the cards of one tree and queues its calls; the result fills while they run. */
  private async outlineTree(
    tree: LevelTree,
    { map, signal }: LevelRun,
    { model, reasoning }: ModelChoice,
    state: OutlineRunState,
    queue: OutlineCall[],
    covers: CoverJob[],
    written: (path: string, name: string, change: SummaryChange) => void
  ): Promise<LevelResult> {
    const result: LevelResult = {
      done: 0,
      failed: 0,
      kept: 0,
      unsure: 0,
      skipped: [],
      failedTitles: [],
      finish: async () => {}
    };
    const context = this.host.cardContext();
    const base = context.planRequestBase(model, context.batchLanguageSource(), reasoning);
    const pathOf = new Map(map.nodes.map(node => [node.id, node.path]));
    const runs = this.plugin.topicRuns;
    const { webResearch, mapChatFindImages } = this.plugin.settings;
    const web = webResearch !== false;
    const language = base.contentLanguage ?? base.language;
    const rootPath = pathOf.get(tree.cards[0].id) ?? "";
    const folder = [rootPath.split("/").slice(0, -1).join("/"), coverFolderName(language)].filter(Boolean).join("/");
    // What the call reads is what each write is checked against: a card changed meanwhile is left alone.
    const read = new Map<string, Note>();
    const contents = new Map<string, string>();
    for (const id of tree.write) {
      const blocked = this.blockedBy(id, map);
      const note = blocked ? null : await this.plugin.repo.readNote(pathOf.get(id)!, map).catch(() => null);
      // By the file, not by what the map last showed: another window may have researched the card.
      const researched = !!note && note.status !== "idea" && note.status !== "error";
      // The user's summary stays; a card that is not researched still gets its preview, once.
      if (note && !note.aiLocked && summaryRule(note) === "keep" && (researched || note.researchOutline)) result.kept++;
      else if (note && !note.aiLocked) {
        read.set(id, note);
        const content = researchedContent(note);
        if (content) contents.set(id, content);
      } else result.skipped.push(blocked ?? (note ? "locked" : "left"));
    }
    const listed = tree.cards.map(card => {
      const summary = read.get(card.id)?.summary ?? card.summary;
      return {
        id: card.id,
        title: read.get(card.id)?.title ?? card.title,
        parentId: card.parentId,
        summary: isPlaceholder(summary) ? "" : summary
      };
    });
    // Nothing can be written from a card that only holds a place, and the cards above would speak of it.
    const empty = emptyPlaces(
      listed.map(card => {
        const note = read.get(card.id);
        return contents.has(card.id)
          ? { ...card, content: true }
          : note && replacesOutline(note)
            ? { ...card, summary: "" }
            : card;
      })
    );
    const cards = listed.filter(card => !empty.has(card.id));
    for (const id of empty) if (read.delete(id)) result.skipped.push("vague");
    const ids = [...read.keys()].filter(id => !contents.has(id));
    const today = localDate(new Date());
    // One look-up for the whole tree: its first call starts it, the others wait for it.
    let lookup: Promise<string> | undefined;
    const lookUp = (): Promise<string> =>
      (lookup ??= (async () => {
        state.looking++;
        this.host.render();
        try {
          // The summaries written so far do not make it another question: a run that goes on after a stop or a failure asks the same.
          const question = [language, map.title, cards.map(({ id, title, parentId }) => [id, title, parentId])];
          return await this.lookups.of(this.treeKey(tree, map), question, () =>
            this.lookUp(
              {
                ...(base.usageMapPath ? { usageMapPath: base.usageMapPath } : {}),
                language,
                model: base.model,
                reasoning: base.reasoning,
                title: map.title,
                cards,
                today
              },
              signal,
              // Also with nothing found: the tree is looked up. A look-up that failed is no progress.
              () => state.clock.moved()
            )
          );
        } finally {
          state.looking--;
          this.host.render();
        }
      })());
    // What a call said about a card it was not asked to write; used when the call that was asked leaves the card out.
    const spare = new Map<string, { text: ResearchOutlineText; looked: boolean }>();
    const missing: string[] = [];
    const fail = (id: string): void => {
      result.failed++;
      result.failedTitles.push(read.get(id)!.title);
    };
    const writeOne = async (id: string, text: ResearchOutlineText, looked: boolean): Promise<void> => {
      if (!text.summary) return void result.skipped.push("vague");
      const saved = read.get(id)!;
      const path = pathOf.get(id)!;
      const rule = summaryRule(saved);
      // Without a text or the web behind them the points are only what the AI knows: they get no mark, and none go under the user's sentence.
      const grounded = contents.has(id) || looked;
      const write = {
        path,
        saved,
        researched: contents.has(id),
        summary:
          rule === "keep"
            ? grounded
              ? pointsUnderTheirs(saved, text.points)
              : undefined
            : withCardPoints(
                withLostExamples(
                  // Of points the AI wrote nothing is put back: the reply has them anew.
                  askForPoints(saved, saved.summary).summary,
                  text.summary,
                  Math.max(summaryWidth(text.summary), DEEP_SUMMARY_MAX_RANGE.max)
                ),
                text.points ?? []
              ),
        points: !!text.points && grounded,
        own: rule === "keep",
        preview: text.preview,
        language,
        map,
        origin: this.host.owner()
      };
      const wrote = await runs.writeOutline({
        ...write,
        signal,
        ...(rule === "backup" ? { backup: () => this.host.noteRecord().texts.backup(path) } : {}),
        onWritten: change => written(path, saved.title, { id, ...change })
      });
      if (wrote === "backup_failed") return fail(id);
      if (wrote !== "written") {
        // A stop during the write is not a change of the card: it is one of those not written yet.
        if (signal.aborted) return;
        if (wrote === "edited") keepOutlineDraft(this.plugin, id, saved.title, write);
        result.skipped.push("changed");
        return;
      }
      result[rule === "keep" ? "kept" : "done"]++;
      state.done++;
      // The card shows its new text now, not when the whole run ends.
      const note = await this.plugin.repo.readNote(path, map).catch(() => null);
      if (note && this.session.map?.id === map.id) this.session.notes.set(id, note);
      if (rule === "backup") result.unsure++;
      if (text.cover) covers.push({ path, title: saved.title, search: text.cover, folder });
    };
    const writeBatch = async (write: readonly string[], online: boolean): Promise<void> => {
      const left = [...write];
      for (const id of write) {
        state.queued.delete(id);
        state.writing.add(id);
      }
      if (!this.host.closed()) this.host.render();
      try {
        const findings = online ? await lookUp() : "";
        if (signal.aborted) return;
        const reply = await runs.outline(
          {
            ...(base.usageMapPath ? { usageMapPath: base.usageMapPath } : {}),
            language,
            model: base.model,
            reasoning: base.reasoning,
            title: map.title,
            // Researched cards are written from their notes, not from the summaries that are being replaced. A card that has a
            // deep summary from before is written anew too, not from that one.
            cards: cards.map(card =>
              contents.has(write[0]) && contents.has(card.id)
                ? { ...card, summary: "", ...(write.includes(card.id) ? { content: contents.get(card.id) } : {}) }
                : write.includes(card.id) && replacesOutline(read.get(card.id)!)
                  ? { ...card, summary: "" }
                  : card
            ),
            write,
            findings,
            covers: web && mapChatFindImages && !contents.has(write[0]),
            today,
            summaryMax: this.plugin.settings.deepSummaryMax
          },
          signal
        );
        state.clock.moved();
        // A researched card is only ever written from its own content, which no other call read.
        for (const [id, text] of reply)
          if (text.summary && !write.includes(id) && ids.includes(id) && (online || !spare.has(id)))
            spare.set(id, { text, looked: !!findings });
        for (const id of write) {
          if (signal.aborted) break;
          const text = reply.get(id);
          if (text) await writeOne(id, text, !!findings);
          else missing.push(id);
          left.shift();
          state.writing.delete(id);
          if (!this.host.closed()) this.host.render();
        }
      } catch (error) {
        if (signal.aborted) return;
        result.error ??= error;
        missing.push(...left);
      } finally {
        for (const id of write) state.writing.delete(id);
        if (!this.host.closed()) this.host.render();
      }
    };
    result.finish = async () => {
      for (const id of missing) {
        const said = signal.aborted ? undefined : spare.get(id);
        try {
          if (said) await writeOne(id, said.text, said.looked);
          else fail(id);
        } catch (error) {
          result.error ??= error;
          fail(id);
        }
      }
    };
    const { order, top } = topFirst(tree.cards);
    const calls: Array<{ write: string[]; online: boolean }> = [];
    const group = (of: readonly string[], size: number, online: boolean): void => {
      const cardsOf = order.filter(id => of.includes(id));
      for (let from = 0; from < cardsOf.length; from += size)
        calls.push({ write: cardsOf.slice(from, from + size), online });
    };
    group(ids, RESEARCH_OUTLINE_CARDS, web);
    // Researched cards go in their own calls: each brings its content, and nothing is looked up.
    group([...contents.keys()], RESEARCHED_OUTLINE_CARDS, false);
    calls.sort((a, b) => order.indexOf(a.write[0]) - order.indexOf(b.write[0]));
    for (const { write, online } of calls) queue.push({ top: top.has(write[0]), run: () => writeBatch(write, online) });
    for (const id of read.keys()) {
      state.ids.add(id);
      state.queued.add(id);
    }
    return result;
  }
}
