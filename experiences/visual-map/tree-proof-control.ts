import { movedPaths } from "../../core/moved-paths";
import { inUserWords } from "../../core/user-words-write";
import { outputLanguageForMap } from "../../core/content-language";
import { ResearchLevels } from "./research-levels";
import { BranchRefit } from "./branch-refit/branch-refit";
import { PlainView } from "./plain-view";
import { PlainTabBar } from "./plain-tab-bar";
import { tabRow, type TabRow } from "./plain-tab-buttons";
import { PictureTones } from "./picture-tones";
import { plainTemplateStore } from "../../ui/plain-templates-setting";
import type { MapLayout } from "./map-layout";
import type { MapCamera } from "./map-camera";
import { ResearchAllControl } from "./research-all-control";
import { CardTaskContext } from "./card-task-context";
import type { CardActionHost } from "./card-actions";
import { TreeAlignment } from "./tree-alignment";
import { MapWrite } from "./map-write";
import { NoteWriteRecord } from "./note-write-record";
import { RunAvailability } from "./run-availability";
import { CardRuns } from "./card-runs";
import { t, type TranslationKey } from "../../i18n";
import { Notice } from "obsidian";
import { ResearchAllRuns } from "./research-all";
import { MapSession, type Action } from "./session/map-session";
import { noteUndoStep, sameForUndo } from "./note-undo";
import { type MapDocument, type MapNode } from "../../map-model";
import { joinCardUndo, type CardUndoItem } from "../../map-history";
import { type Note } from "../../repository";
import { ProgressRender } from "./progress-render";
import { RunClock } from "./cards-progress";
import { detailAiHash, summaryLeftByProof, summaryOwner, writtenBy } from "../../core/detail-ai-hash";
import { errorNotice } from "./note-style-picker";
import { withNoteFile } from "./map-copy/map-copies";
import {
  runTreeProofs,
  type NotChangedReason,
  type NotProofreadReason,
  type ProofCard,
  type TreeProofResult
} from "./tree-proof-run";
import { ProofKeptMarks } from "./proof-kept-marks";
import type VisualAgentMapPlugin from "../../main";
import type { NoteText } from "../../core/steps/research-proof/step";
import { oldQuotes, saidBefore } from "../../core/old-numbers";
import { backgroundResultNotice } from "../../ui/background-run";

/** What 全部校對 needs from the map view. */
export interface TreeProofControlHost {
  session(): MapSession;
  plugin(): VisualAgentMapPlugin;
  cardContext(): CardTaskContext;
  runAvailability(): RunAvailability;
  researchAll(): ResearchAllControl;
  cardRuns(): CardRuns;
  noteRecord(): NoteWriteRecord;
  mapWrite(): MapWrite;
  treeAlignment(): TreeAlignment;
  researchAllRuns(): ResearchAllRuns;
  /** What the tabs need of the view: the layout, the canvas, and whether a presentation is open. */
  plainPorts(): {
    mapLayout: MapLayout;
    mapCamera: MapCamera;
    presentation: boolean;
    /** Folded cards the map search holds open. */
    opened: ReadonlySet<string>;
    /** The selected card. */
    selected: string | null;
  };
  /** Redraws the map; `step` = for a step of a run, which a map that is slow to draw paces (map-canvas.ts). */
  render(step?: boolean): void;
  closed(): boolean;
  updateHistoryButtons(): void;
  /** The view as the origin of its own note writes. */
  owner(): object;
}

/** 「照新的改」 or 「退回原本的卡」 on numbers that changed. */
export interface NumberFixRun {
  /** The changed cards whose new numbers count, each with all it was before. */
  sources: ReadonlyMap<string, readonly NoteText[]>;
  /** Those of them that an AI run changed. */
  byAi: ReadonlySet<string>;
  /** The changed cards that go back to what they were. */
  restore: ReadonlyMap<string, Note>;
  /** Called while the map still shows. `step`: the one undo of all of it; null when nothing was written. */
  ended(end: { result: TreeProofResult; step: Action | null; notRestored: readonly string[] }): void;
}

/** The words of the tags 全部校對 puts on the cards . */
export const PROOF_TAGS = {
  checking: "ui.tree_proof_tag_checking",
  refitting: "ui.refit_tag",
  answer: "ui.tree_proof_answer_changed",
  outdated: "ui.tree_proof_tag_outdated"
} as const;

/** 全部校對 on this map, in memory: the progress, and the tags on the cards (proof-kept-marks.ts keeps those the user must look at). */
export interface ProofState {
  /** The branch is being fitted to its new place (branch-refit.ts), which holds the map as a proofread does. */
  refit?: true;
  path: string;
  done: number;
  total: number;
  /** "checked" is the run's own record: a card shows nothing for it (owner 2026-12-23), the end notice says the run is done. */
  tags: Map<string, keyof typeof PROOF_TAGS | "checked">;
  clock: RunClock;
}

/** A run while it holds the map's texts. */
export interface HeldRun {
  map: MapDocument;
  state: ProofState;
  signal: AbortSignal;
  /** The map it began on is still open here. */
  live: () => boolean;
  stop: () => void;
}

/** The reasons a proofread leaves a card as it is every time: the card is marked "needs you", not "changed". */
const MANUAL_REASONS = ["calc", "source", "refused", "own"] as const;
export type ManualReason = (typeof MANUAL_REASONS)[number];
const isManualReason = (reason: NotChangedReason): reason is ManualReason =>
  (MANUAL_REASONS as readonly NotChangedReason[]).includes(reason);

/** A "needs you" card as the last proofread left it, with the key it was judged on (its text and its basis's text, see `cardKeys`). */
interface ManualRecord {
  reason: ManualReason;
  key: string;
}
/** The device storage slot of a map's "needs you" cards: kept across closing the map, like the baseline of the marks. */
const manualSlot = (mapId: string): string => `vam-proof-manual:${mapId}`;

/** The records read back from the device; anything else counts as none. */
function readManual(raw: unknown): Map<string, ManualRecord> {
  const entries = Object.entries(raw && typeof raw === "object" ? raw : {});
  return new Map(
    entries.flatMap(([id, value]): Array<[string, ManualRecord]> => {
      const record = value as Partial<ManualRecord> | null;
      return record &&
        typeof record === "object" &&
        MANUAL_REASONS.includes(record.reason as ManualReason) &&
        typeof record.key === "string"
        ? [[id, { reason: record.reason as ManualReason, key: record.key }]]
        : [];
    })
  );
}

/** Each reason a family was left out, as the end message counts it. */
const SKIP_REASONS: ReadonlyArray<[NotProofreadReason, TranslationKey]> = [
  ["not researched", "ui.tree_proof_skip_not_researched_0"],
  ["busy", "ui.tree_proof_skip_busy_0"],
  ["too long", "ui.tree_proof_skip_too_long_0"],
  ["gone", "ui.tree_proof_skip_gone_0"],
  ["failed", "ui.tree_proof_skip_failed_0"]
];
/**
 * What a finished 全部校對 tells the user when it left cards out: that there was nothing to proofread (no card with cards below it, or
 * none of them researched), or how many groups it skipped and why. `groups` counts the cards in scope with cards below them: each heads
 * a group once it and one below it are researched. Null when every group ran (see {@link treeProofEndNotice}) or the run was stopped.
 */
export function treeProofSkippedNotice(result: TreeProofResult, groups: number): string | null {
  if (result.stopped) return null;
  if (!groups) return t("ui.tree_proof_no_families");
  if (!result.families) return t("ui.tree_proof_none_researched");
  const reasons = [
    ...new Map(result.notProofread.map(item => [item.card, item.reason])).values(),
    ...Array<NotProofreadReason>(Math.max(0, groups - result.families)).fill("not researched")
  ];
  if (!reasons.length) return null;
  const said = SKIP_REASONS.map(([reason, key]) => [reasons.filter(item => item === reason).length, key] as const)
    .filter(([count]) => count)
    .map(([count, key]) => t(key, count))
    .join(t("ui.list_separator"));
  return reasons.length >= groups ? t("ui.tree_proof_none_done_0", said) : t("ui.tree_proof_skipped_0", said);
}

/** How many cards a notice names; the rest are in the count only. */
const NAMED_CARDS = 3;
/**
 * The one notice at the end of a 全部校對: done, what it left out, how many cards it changed, and the cards where it found something it
 * could not change (locked, not written, …). Only a run with none of these had nothing to change. A stopped run says what it had changed.
 */
export function treeProofEndNotice(result: TreeProofResult, groups: number, titleOf: (id: string) => string): string {
  const named = (ids: readonly string[]): string => {
    const names = ids.slice(0, NAMED_CARDS).map(titleOf).join(t("ui.list_separator"));
    return ids.length > NAMED_CARDS ? `${names}…` : names;
  };
  // Named: no card keeps a mark of the proofread, so this is where the user learns which ones to read again.
  const changed = [...new Set(result.changed.map(item => item.card))];
  if (result.stopped)
    return changed.length
      ? t("ui.tree_proof_stopped_0_1", changed.length, named(changed))
      : t("ui.tree_proof_stopped_same");
  const skipped = treeProofSkippedNotice(result, groups);
  const left = [...new Set([...result.notChanged.map(item => item.card), ...result.outdated])];
  if (!changed.length && !left.length) return skipped ?? t("ui.tree_proof_done_same");
  return [
    skipped ?? t("ui.tree_proof_done"),
    ...(changed.length ? [t("ui.tree_proof_changed_0_1", changed.length, named(changed))] : []),
    ...(left.length ? [t("ui.tree_proof_left_0_1", left.length, named(left))] : [])
  ].join(" ");
}

/** 全部校對 on this map: its menu label, the run over the picked trees, its stop and what it leaves on the cards. */
export class TreeProofControl {
  readonly proofRuns = new ResearchAllRuns();
  /** The current or last run's state. Null: none. */
  proof: ProofState | null = null;
  /** 全部研究大綱 and 全部研究預覽: whole-tree runs too, over the same parts of the view. */
  readonly levels: ResearchLevels;
  readonly refit: BranchRefit;
  /** The "needs you" records of the map on screen, read from the device once per map. */
  private manualCache: { mapId: string; records: Map<string, ManualRecord> } | null = null;
  /** The keys of the cards, made from the change list they were read with (the same object while nothing changed). */
  private readonly keptMarks = new ProofKeptMarks(
    () => this.treeAlignment,
    () => this.treeAlignment.cardKeys()
  );
  /** The tab each knowledge tree shows: the tree itself or a tab (plain-view.ts), and the bar that switches them. */
  readonly plain: PlainView;
  readonly plainBar: PlainTabBar;
  /** The tones of a picture while it is read (picture-tones.ts). */
  readonly pictureTones: PictureTones;
  readonly pictureTabs: TabRow;
  private readonly progress = new ProgressRender(() => {
    if (this.closed) return;
    try {
      this.render();
    } catch (error) {
      console.error("Visual Agent Map: the proofread progress was not shown", error);
    }
  });
  constructor(private readonly host: TreeProofControlHost) {
    this.levels = new ResearchLevels(host, (id, tabs) =>
      this.pictureTones.reads(id) ? this.pictureTones.shows(id, tabs) : this.plain.shows(id, tabs)
    );
    this.refit = new BranchRefit(host, run => void this.hold(true, held => run(held)));
    this.plain = new PlainView({
      session: () => host.session(),
      mapWrite: () => host.mapWrite(),
      mapLayout: () => host.plainPorts().mapLayout,
      mapCanvas: () => host.plainPorts().mapCamera.mapCanvas,
      vault: () => host.noteRecord().vault(),
      render: () => host.render(),
      closed: () => host.closed(),
      readApart: () => this.pictureTones.readApart(),
      moveView: (dx, dy) => {
        const view = host.session().map?.viewport;
        if (!view) return;
        view.x += dx;
        view.y += dy;
        host.plainPorts().mapCamera.transform();
        host.plainPorts().mapCamera.saveViewport();
      },
      removeTexts: async (cards, tabId) => {
        const taken = await this.levels.plainRun.removeTab(
          cards.map(({ id, path }) => ({ path, title: host.session().notes.get(id)?.title ?? path })),
          tabId
        );
        // The notes are written: a reading of them that fails must not lose the way back.
        await host
          .mapWrite()
          .hydrate()
          .catch(() => {});
        return taken;
      },
      cardState: (path, tabIds) => this.levels.plainRun.cardState(path, host.session().map!, tabIds),
      locks: () => [...host.session().notes].flatMap(([id, note]) => (note.aiLocked ? [id] : [])).join(),
      owes: (path, tab) => this.levels.plainRun.owes(path, tab),
      recount: () => this.plainBar.refresh(),
      mutate: work => host.plugin().mutate(work),
      opened: () => host.plainPorts().opened,
      shown: cards => this.noteFollows(cards)
    });
    this.pictureTones = new PictureTones({
      session: () => host.session(),
      vault: () => host.noteRecord().vault(),
      closed: () => host.closed(),
      plain: () => this.plain,
      run: () => this.levels.plainRun,
      planNodes: () => host.cardContext().subtreePlanNodes(),
      start: order => this.levels.start("plain", undefined, order),
      shown: cards => this.noteFollows(cards)
    });
    const buttons = {
      app: () => host.plugin().app,
      templates: () => plainTemplateStore(host.plugin()),
      editable: () => !host.closed() && !host.plainPorts().presentation && !!host.session().map,
      running: () => this.levels.plainRunning,
      title: (id: string) => host.session().notes.get(id)?.title ?? "",
      rewriting: (rootId: string) => this.levels.plainRunning && this.levels.plainRoots.has(rootId),
      stopRewrite: () => host.researchAll().stopByUser()
    };
    this.pictureTabs = tabRow({
      ...buttons,
      // No whole-map run can start beside a book, so a tone can only be chosen there.
      editable: () => buttons.editable() && host.researchAll().zonesAllowed(),
      source: () => this.pictureTones,
      rewrite: (id, all) => void this.pictureTones.rewrite(id, all),
      pending: (id, tab) => this.pictureTones.pending(id, tab)
    });
    this.plainBar = new PlainTabBar({
      ...buttons,
      plainView: () => this.plain,
      rewrite: (rootId, all) => void this.rewritePlain([rootId], all),
      pending: (rootId, tab) => this.levels.plainPending(rootId, tab),
      view: () => {
        const canvas = host.plainPorts().mapCamera.mapCanvas,
          el = canvas.viewportEl,
          view = host.session().map?.viewport;
        return el && view
          ? { el, x: view.x, y: view.y, zoom: view.zoom, place: canvas.canvasPlace() ?? undefined }
          : null;
      }
    });
  }
  /** Another text shows on these cards: the selected card's open note goes to it (the original's: its top). */
  private noteFollows(cards: ReadonlySet<string>): void {
    const id = this.host.plainPorts().selected;
    const node = id && cards.has(id) ? this.session.map?.nodes.find(item => item.id === id) : undefined;
    const plugin = this.host.plugin();
    // A card on its way out may have lost its file already: nothing of it is open, and nobody asked for it.
    if (node && this.host.noteRecord().vault().getAbstractFileByPath(node.path))
      withNoteFile(plugin.repo, node.path, file =>
        plugin.openDetails(file, "follow", this.tabRead(node.id) ?? "").catch(error => errorNotice(error))
      );
  }
  /** The rewrite of the tab each of these trees shows (改寫這頁); `redo` also writes the cards that are up to date. */
  rewritePlain(roots = [...this.plain.activeTabs().keys()], redo = false): Promise<void> {
    return this.levels.start("plain", roots, { tabs: this.plain.activeTabs(), redo });
  }
  /** The summary a card shows in a tab, and the save that makes it the user's (see CardTextEditHost). */
  get cardActions(): Pick<CardActionHost, "briefResearch" | "rewriteSummary" | "refit"> {
    return { ...this.levels.cardActions, refit: card => this.refit.start(card) };
  }
  /** What the card actions read of the tabs: a card on one is not edited from here, and folds in the tab's own view. */
  actionState(
    node: MapNode | null,
    ids: readonly string[],
    loading: boolean | "copy"
  ): { readOnly: boolean | "plain" | "copy"; folded: boolean; refitOffered: () => boolean } {
    return {
      refitOffered: () => !!node && this.refit.offered(node),
      readOnly: loading || (ids.some(id => this.plain.locks(id)) && "plain"),
      folded: !!node && !!this.plain.folded([node])[0].collapsed
    };
  }
  /** The card has no summary, so one can be typed on the map. While its picture is read, only where both the page and the map show the original. */
  summaryLacking(id: string, original: string): boolean {
    return (
      this.plain.lacksSummary(id, original) &&
      !(this.pictureTones.reads(id) && (this.plain.holds(id) || this.plain.locks(id)))
    );
  }
  tabSummary(node: MapNode): { text: string; save(text: string): Promise<void> } | undefined {
    const tab = this.plain.tabOf(node.id);
    if (!tab) return undefined;
    const title = this.session.notes.get(node.id)?.title ?? node.path;
    return {
      text: this.plain.summaryOf(node.id) ?? "",
      save: async text => {
        await this.levels.plainRun.ownSummary({ path: node.path, title }, tab, text);
        await this.plain.reread();
      }
    };
  }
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
  private get researchAll(): ResearchAllControl {
    return this.host.researchAll();
  }
  private get cardRuns(): CardRuns {
    return this.host.cardRuns();
  }
  private get noteRecord(): NoteWriteRecord {
    return this.host.noteRecord();
  }
  private get mapWrite(): MapWrite {
    return this.host.mapWrite();
  }
  private get treeAlignment(): TreeAlignment {
    return this.host.treeAlignment();
  }
  private get researchAllRuns(): ResearchAllRuns {
    return this.host.researchAllRuns();
  }
  private get closed(): boolean {
    return this.host.closed();
  }
  private render(): void {
    this.host.render();
  }
  private updateHistoryButtons(): void {
    this.host.updateHistoryButtons();
  }
  /** What an AI run does to this card now (see CardFitHost.workOn). Waiting in a batch counts as running: the card says so in a row of its own. */
  workOn(id: string): { writing: boolean; running: boolean } {
    const node = this.session.map?.nodes.find(item => item.id === id);
    return {
      writing: !!node && this.cardRuns.holds(node, "textChanging"),
      running: !!node && this.cardRuns.holds(node, "anything")
    };
  }
  treeProofLabel(): string {
    const count = this.treeAlignment.treeChanges().changed.size;
    return count ? t("ui.tree_proof_all_0", count) : t("ui.tree_proof_all");
  }
  /** The stop button of 全部校對: what is written stays, nothing more is written. */
  stopTreeProof(): void {
    this.proofRuns.stop(this.researchAll.treeProofKey());
  }
  /** Closing the view or another map: the run stops and its tags are gone (the notes keep what was written). */
  leaveTreeProof(): void {
    this.stopTreeProof();
    this.proof = null;
  }
  /** 全部研究 and 全部校對 never run on a map together; says so (and why) when one is on. */
  treeProofBlocked(): boolean {
    const batches = this.plugin.expansionBatches;
    if (
      this.researchAllRuns.isRunning(this.runAvailability.researchAllKey()) ||
      this.runAvailability.researchAllBatchKeys().some(key => batches.get(key)?.status === "running")
    ) {
      new Notice(t("ui.tree_proof_blocked_by_research"));
      return true;
    }
    if (this.cardRuns.treeProofRunning()) {
      new Notice(t(this.proof?.refit ? "ui.refit_already_running" : "ui.tree_proof_already_running"));
      return true;
    }
    return false;
  }
  /**
   * 全部校對 of the picked trees (all of them when none is given): one proofread per family, one undo step for the whole run. `fix`: only
   * the cards behind a changed number are read, and what came of it goes to the one who asked instead of into a notice.
   */
  async startTreeProof(roots?: readonly string[], fix?: NumberFixRun): Promise<void> {
    if (!this.researchAll.zonesAllowed()) return;
    await this.hold(false, run => this.runTreeProof({ ...run, roots, fix }));
  }
  /** A run that holds the map's texts: one at a time, with its progress and Stop in the header. */
  private async hold(refit: boolean, work: (run: HeldRun) => Promise<void>): Promise<void> {
    const map = this.session.map;
    if (!map || this.closed || this.treeProofBlocked()) return;
    const key = this.researchAll.treeProofKey();
    const controller = this.proofRuns.begin(key);
    if (!controller) return;
    this.dropTreeProof();
    this.researchAll.refitting = refit;
    const path = this.session.path;
    const state: ProofState = {
      ...(refit ? { refit: true } : {}),
      path,
      done: 0,
      total: 0,
      tags: new Map(),
      clock: new RunClock("group")
    };
    this.proof = state;
    const live = (): boolean =>
      !this.closed &&
      this.proof === state &&
      movedPaths.same(this.session.path, path) &&
      this.session.map?.id === map.id;
    let ran = false;
    try {
      this.render();
      await this.plugin.confirmAiUsage(this.runAvailability.currentModelId(), async () => {
        ran = true;
        await work({ map, state, signal: controller.signal, live, stop: () => controller.abort() });
      });
    } catch (error) {
      errorNotice(error);
    } finally {
      this.proofRuns.end(key, controller);
      this.progress.cancel();
      if (!ran && this.proof === state) this.proof = null;
      if (live() || (!ran && !this.closed && movedPaths.same(this.session.path, path))) this.render();
    }
  }
  /** The proofread's tag on a card: that of the run on screen, else the one kept since the map was last open. */
  tagOf(id: string): keyof typeof PROOF_TAGS | undefined {
    const { map, path } = this.session;
    const live = movedPaths.same(this.proof?.path, path) ? this.proof?.tags.get(id) : undefined;
    if (live === "checked") return undefined;
    if (live === "checking" || live === "refitting" || !map) return live;
    const kept = this.keptMarks.of(map, id);
    return kept === "stale" ? undefined : (live ?? kept);
  }
  /** The tab whose text the user has before them: on the page of a picture the tone chosen there, else what the tree shows. */
  private tabRead(id: string): string | undefined {
    return this.pictureTones.reads(id) ? this.pictureTones.tabOf(id) : this.plain.tabOf(id)?.id;
  }
  /** The card is opened in the right pane: 答案已改變 has been looked at and goes. Returns the tab the card shows (see PlainView). */
  openedCard(id: string): string | undefined {
    const map = this.session.map;
    if (map && this.keptMarks.seen(map, id)) {
      if (this.proof?.tags.get(id) === "answer") this.proof.tags.delete(id);
      this.progress.soon();
    }
    return this.tabRead(id);
  }
  /** Why a proofread left this card as it is, while the card still reads as it did then; null otherwise (a changed text counts again). */
  manualReasonOf(id: string): ManualReason | null {
    const map = this.session.map;
    const record = map ? this.manualRecords(map).get(id) : undefined;
    return record && this.treeAlignment.cardKeys().get(id) === record.key ? record.reason : null;
  }
  /** The records kept for this map, without those of cards no longer on it. */
  private manualRecords(map: MapDocument): Map<string, ManualRecord> {
    if (this.manualCache?.mapId !== map.id) {
      const ids = new Set(map.nodes.map(node => node.id));
      const raw = this.treeAlignment.loadDeviceValue(manualSlot(map.id));
      this.manualCache = { mapId: map.id, records: new Map([...readManual(raw)].filter(([id]) => ids.has(id))) };
    }
    return this.manualCache.records;
  }
  /**
   * Keeps what this proofread left as "needs you" and stores it on this device. The cards it judged take what it found now; the
   * records whose card is gone or whose text changed since are dropped, so the store does not grow.
   */
  private saveManual(
    map: MapDocument,
    judged: ReadonlySet<string>,
    notChanged: ReadonlyArray<{ card: string; reason: NotChangedReason }>
  ): void {
    const keys = this.treeAlignment.cardKeys();
    const kept = new Map(this.manualRecords(map));
    for (const id of judged) kept.delete(id);
    for (const { card, reason } of notChanged) {
      const key = keys.get(card);
      if (isManualReason(reason) && key) kept.set(card, { reason, key });
    }
    for (const [id, record] of [...kept]) if (keys.get(id) !== record.key) kept.delete(id);
    this.manualCache = { mapId: map.id, records: kept };
    this.treeAlignment.saveDeviceValue(manualSlot(map.id), kept.size ? Object.fromEntries(kept) : null);
  }
  /** Removes the tags of the last 全部校對 (a new run starts). */
  dropTreeProof(): void {
    this.proof = null;
  }
  async runTreeProof(run: {
    map: MapDocument;
    roots: readonly string[] | undefined;
    state: ProofState;
    signal: AbortSignal;
    live: () => boolean;
    fix?: NumberFixRun;
  }): Promise<void> {
    const { map, roots, state, signal, live, fix } = run;
    const repo = this.plugin.repo;
    const runs = this.plugin.topicRuns;
    const nodeOf = (id: string): MapNode | undefined => map.nodes.find(item => item.id === id);
    const titleOf = (id: string): string => this.session.notes.get(id)?.title ?? nodeOf(id)?.path ?? id;
    const parents = new Map(map.nodes.map(node => [node.id, node.parentId ?? null]));
    const rootOf = (id: string): string => {
      let at = id;
      for (let steps = map.nodes.length; parents.get(at) && steps > 0; steps--) at = parents.get(at)!;
      return at;
    };
    const base = this.cardContext.planRequestBase(
      this.runAvailability.currentModelId(),
      this.cardContext.batchLanguageSource()
    );
    const request = {
      ...(base.usageMapPath ? { usageMapPath: base.usageMapPath } : {}),
      language: outputLanguageForMap(
        this.cardContext.batchLanguageSource() ?? map,
        this.plugin.settings.language,
        map.title
      ),
      model: base.model,
      reasoning: base.reasoning
    };
    /** Each card the run changed: the note before its first change and as the run left it (the undo is built from these). */
    type Touch = { path: string; before: Note; after: Note };
    const touched = new Map<string, Touch[]>();
    /** The note as the run last left it joins the card's last entry; text the user changed since starts an entry of its own, so no undo reaches over it. */
    const record = (id: string, path: string, before: Note, after: Note): void => {
      const list = touched.get(id) ?? [];
      const last = list[list.length - 1];
      if (last && sameForUndo(last.after, before)) last.after = after;
      else list.push({ path, before, after });
      touched.set(id, list);
    };
    const backup = async (id: string): Promise<boolean> => {
      const node = nodeOf(id);
      return node ? this.noteRecord.texts.backup(node.path) : false;
    };
    /** The changed cards by id, as they were when the cards that quote them were written: what those are read against. */
    const quoted = new Map<string, readonly NoteText[]>(fix?.sources);
    /** The cards the run wrote, as they were before its first write. */
    const firstOf = new Map<string, Note>();
    /** Each text as its card: the numbers of a text are read once, however often it is asked who is behind. */
    const asCards = new WeakMap<NoteText, ProofCard>();
    const notRestored: string[] = [];
    for (const [id, was] of fix?.restore ?? []) {
      const node = nodeOf(id);
      if (!node || signal.aborted) continue;
      try {
        const now = await repo.readNote(node.path, map);
        if (this.cardRuns.holds(node, "write") || !(await backup(id))) throw new Error("not restored");
        // The old text was last seen while the research that changed it was on: only the text goes back, not "running".
        const before = { ...was, status: now.status };
        await noteUndoStep({ repo, path: node.path, before, after: now, label: "" }).undo();
        const after = await repo.readNote(node.path, map);
        record(id, node.path, now, after);
        if (live()) this.session.notes.set(id, after);
        // The cards that already followed the new number are behind now.
        quoted.set(id, [now]);
      } catch {
        notRestored.push(id);
      }
    }
    const cards: ProofCard[] = this.treeAlignment.treeCardList().map(card => ({
      ...card,
      title: titleOf(card.id),
      path: nodeOf(card.id)?.path,
      file: nodeOf(card.id)?.path.split("/").pop()?.replace(/\.md$/, ""),
      kind: this.researchAll.isQuestionRootId(rootOf(card.id)) ? "question" : "knowledge"
    }));
    const scope = new Set(cards.filter(card => !roots || roots.includes(rootOf(card.id))).map(card => card.id));
    /** Heads of the families that took no aligned-to (they never show 已校對). */
    const unaligned = new Set<string>();
    const result = await runTreeProofs(
      {
        read: async id => {
          const node = nodeOf(id);
          if (!node) return null;
          try {
            const note = await repo.readNote(node.path, map);
            const by = summaryLeftByProof(note) ? "user" : summaryOwner(note) === "ai" ? "ai" : undefined;
            return {
              summary: note.summary,
              detail: note.detail,
              researched: note.status !== "idea" && note.status !== "error",
              locked: note.aiLocked === true,
              detailBy: writtenBy(note.detailAiHash, detailAiHash(note.detail)),
              preview: note.preview,
              ...(fix ? {} : { theirs: inUserWords(note) }),
              ...(by ? { summaryBy: by } : {})
            };
          } catch {
            return null;
          }
        },
        isBusy: id => {
          const node = nodeOf(id);
          return !node || this.cardRuns.holds(node, "treeProof");
        },
        backup,
        write: async (id, read, next, stop, edits) => {
          const node = nodeOf(id);
          if (!node) return "failed";
          return runs.proof.writeTreeCard({
            path: node.path,
            read,
            next,
            edits,
            map,
            origin: this.host.owner(),
            signal: stop,
            ...(fix ? { wholePreview: true } : {}),
            onWritten: ({ before, after }) => {
              if (!firstOf.has(id)) firstOf.set(id, before);
              record(id, node.path, before, after);
              if (live()) this.session.notes.set(id, after);
            }
          });
        },
        restore: async id => {
          const node = nodeOf(id);
          const before = firstOf.get(id);
          const list = touched.get(id) ?? [];
          // Text the user changed in between is not undone.
          if (!node || !before || list.length !== 1) return false;
          try {
            await noteUndoStep({ repo, path: node.path, before, after: list[0].after, label: "" }).undo();
            const now = await repo.readNote(node.path, map);
            if (sameForUndo(list[0].before, now)) touched.delete(id);
            else list[0].after = now;
            if (live()) this.session.notes.set(id, now);
            return true;
          } catch {
            return false;
          }
        },
        ask: (asked, stop) => runs.proof.treeProof({ ...request, ...asked }, stop),
        lookUp: (about, stop) => runs.lookUpTree({ about, title: map.title, ...request }, stop),
        writeAligned: async (id, alignedTo) => {
          const node = nodeOf(id);
          if (!node) return undefined;
          // A locked or AI head never takes aligned-to: that is expected, not a failure of the family.
          const own = this.session.notes.get(id);
          if (own && own.aiLocked) return "skipped";
          const before = await repo.readNote(node.path, map);
          // The view's own write (it skips a card another run holds); the run is told when the value did not go in.
          const outcome = await this.treeAlignment.writeAlignedTo(id, alignedTo);
          if (outcome === "skipped") throw new Error("aligned-to was not written");
          if (outcome === "written")
            record(id, node.path, before, { ...before, alignedTo: alignedTo.length ? [...alignedTo] : undefined });
          return undefined;
        },
        progress: event => {
          if (!live()) return;
          if (event.phase === "checked" && event.head)
            event.notChecked?.includes(event.head) ? unaligned.add(event.head) : unaligned.delete(event.head);
          for (const id of event.cards) {
            if (event.phase === "checked") {
              // A head with no aligned-to stays affected, whatever the family above it finds.
              if (event.notChecked?.includes(id) || unaligned.has(id)) state.tags.delete(id);
              else state.tags.set(id, "checked");
            } else if (!state.tags.has(id)) state.tags.set(id, "checking");
          }
          if (event.families > 1) state.clock.kind = "groups";
          if (event.phase === "checked" && !event.failed) state.clock.moved();
          state.done = event.done;
          state.total = event.total;
          this.progress.soon();
        }
      },
      {
        cards,
        scope,
        ...(fix
          ? {
              numbers: {
                sources: new Set(quoted.keys()),
                byAi: fix.byAi,
                quoting: (now, written, only) => {
                  const heads = new Map<string, { sources: Set<string>; amounts: Set<number> }>();
                  const texts = cards.map(card => {
                    const text = now.get(card.id) ?? card;
                    let is = asCards.get(text);
                    if (!is) asCards.set(text, (is = { ...card, summary: text.summary, detail: text.detail }));
                    return is;
                  });
                  const before = saidBefore(quoted, written);
                  for (const { card, source, amounts } of oldQuotes(texts, before, only)) {
                    const of = heads.get(card) ?? { sources: new Set(), amounts: new Set() };
                    heads.set(card, of);
                    of.sources.add(source);
                    amounts.forEach(value => of.amounts.add(value));
                  }
                  return [...heads].map(([head, of]) => ({ head, sources: [...of.sources], amounts: [...of.amounts] }));
                }
              }
            }
          : {})
      },
      signal
    );
    if (!live()) return;
    this.saveManual(map, fix ? new Set() : scope, result.notChanged);
    const label = t(fix ? "ui.number_fix_undo" : "ui.tree_proof_all");
    // A run that changed no sentence leaves only its aligned-to bookkeeping: no undo step for that.
    const items: CardUndoItem[] = (result.changed.length || fix?.restore.size ? [...touched] : [])
      .flatMap(([id, list]) => list.map(entry => [id, entry] as const))
      .map(([id, entry]) => {
        const step = noteUndoStep({ repo: this.plugin.repo, ...entry, label });
        return { name: titleOf(id), undo: step.undo, redo: step.redo };
      });
    const step = items.length ? joinCardUndo(items, label) : null;
    const groups = cards.filter(card => scope.has(card.id) && card.basisIds.length).length;
    const ended = treeProofEndNotice(result, groups, titleOf);
    // A run takes minutes and leaves no other sign, so its end waits for the user, like that of 全部研究; whoever pressed Stop is there.
    const shown = result.stopped ? 12000 : 0;
    const previous = this.session.history.undoEntry;
    if (step) {
      this.session.history.pushSolo(step);
      this.updateHistoryButtons();
    }
    if (fix) fix.ended({ result, step, notRestored });
    else if (step) {
      // Told while the run's step is the newest: the button takes back all it changed in the user's notes.
      this.noteRecord.undoNotice(ended, previous, shown);
    } else backgroundResultNotice(ended, undefined, shown);
    for (const [id, tag] of state.tags) if (tag === "checking") state.tags.delete(id);
    const checked = [...state.tags].filter(([, tag]) => tag === "checked").map(([id]) => id);
    this.keptMarks.save(map, checked, { answer: result.answerChanged, outdated: result.outdated });
    for (const id of result.answerChanged) state.tags.set(id, "answer");
    for (const id of result.outdated) state.tags.set(id, "outdated");
    await this.mapWrite.hydrate();
    if (!live()) return;
    this.progress.cancel();
    this.render();
  }
}
