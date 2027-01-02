import { movedPaths, PathMap } from "../../core/moved-paths";
import type { ChatTurns } from "./chat-turns";
import { errorNotice } from "./note-style-picker";
import { openBookReader } from "./book-reader-open";
import { oneStopView, type OneStopActions } from "./book-one-stop";
import { BookWaitView, type BookWaitViewHost } from "./book-wait-view";
import type { BookStart } from "./book-start";
import { bookTreeRemoval } from "./book-tree-removal";
import { putTextBack, textBackCount, type TextBackPorts } from "./book-text-back";
import { BookStructurePanel } from "./book-structure-panel";
import { isOpenIssuesNote, openIssuesFileName } from "../../core/book-pipeline/open-issues";
import { bookReadingOrder } from "./presentation-order";
import { closeHints, hintKey, hintsClosed } from "../../core/closed-hints";
import { t } from "../../i18n";
import { bookRootOf, bookScopeRoot, bookTreeRoots } from "../../core/book-tree";
import { takeBooksOf } from "../../core/book-pipeline/books";
import { MapSession } from "./session/map-session";
import { refusedWithoutWeb } from "./web-switch";
import {
  effectiveOrder,
  isV2Book,
  readBookPipeline,
  readPipelineStage,
  type BookLeftOut,
  type BookPipelineData,
  v2BookSidecarPath
} from "../../core/book-pipeline/model";
import { renderBookV2Bar } from "./book-v2";
import { bookBarState, renderBookBar, runBookEntry } from "./book-pipeline-ui";
import type { BookMustView } from "./book-must-list";
import { roundCardOfNote } from "./book-round-cards";
import type { BookItemRef } from "../../core/book-pipeline/ai-round";
import { BookChapterReview } from "./book-chapter-review";
import { BookChapterRewrite } from "./book-chapter-rewrite";
import { ResearchStageClock } from "./research-stage-clock";
import { type App, Notice, TFile } from "obsidian";
import {
  parseBookPlanBody,
  parseBookPlanSourceLines,
  parseBookPlanSourceRows
} from "../../core/book-pipeline/plan-text";
import type VisualAgentMapPlugin from "../../main";
import { cardVault } from "../../core/card-vault";

/** What the picture-book bar needs from the map view. */
export interface BookBarHost {
  session(): MapSession;
  plugin(): VisualAgentMapPlugin;
  app(): App;
  chapterReview(): BookChapterReview;
  chapterRewrite(): BookChapterRewrite;
  chatTurns(): Pick<ChatTurns, "syncChiefEditor">;
  researchStageClock(): ResearchStageClock;
  bookStructurePanel(): BookStructurePanel;
  closed(): boolean;
  contentEl(): HTMLElement;
  render(): void;
  bookStart(): Pick<BookStart, "showBookSettings" | "startBookPipelineFromUi">;
  openShare(saveOnly: boolean): Promise<void>;
  /** Takes the given-up book's own tree and run off the map; false when it has none. */
  removeBookTree(mapPath: string, runId: string): Promise<boolean>;
  /** For the one move to the book when it stops for the user (book-wait-view.ts). */
  canvas(): Pick<BookWaitViewHost, "showCards" | "holding">;
}

/** What giving up says: nothing but the run went, or the cards also have their text from before the book. */
const sayAbandoned = ({ back, left }: { back: number; left: number }): void =>
  void new Notice(
    [
      back ? t("ui.book_text_back_0", back) : t("ui.book_abandoned"),
      ...(left ? [t("ui.book_text_back_left_0", left)] : [])
    ].join("\n"),
    back || left ? 12000 : undefined
  );

/** The picture-book bar of the map: drawing it, its in-bar questions and keyboard focus, the runner entries, and what the chat writes meanwhile. */
export class BookBar {
  private readonly waitView: BookWaitView;
  constructor(private readonly host: BookBarHost) {
    this.waitView = new BookWaitView({
      contentEl: () => host.contentEl(),
      showCards: ids => host.canvas().showCards(ids),
      holding: () => host.canvas().holding()
    });
  }
  private get session(): MapSession {
    return this.host.session();
  }
  /** Book writing needs the web: with the research switch off it says so and does not resume. */
  private resumeBook(path: string, options?: { addTokens: number }): void {
    if (refusedWithoutWeb(this.plugin.settings ?? {})) return;
    void this.bookEntry(() => this.plugin.resumeBookPipeline(path, options));
  }
  private get plugin(): VisualAgentMapPlugin {
    return this.host.plugin();
  }
  private get chapterReview(): BookChapterReview {
    return this.host.chapterReview();
  }
  private get chapterRewrite(): BookChapterRewrite {
    return this.host.chapterRewrite();
  }
  private get researchStageClock(): ResearchStageClock {
    return this.host.researchStageClock();
  }
  private get bookStructurePanel(): BookStructurePanel {
    return this.host.bookStructurePanel();
  }
  private get closed(): boolean {
    return this.host.closed();
  }
  private get contentEl(): HTMLElement {
    return this.host.contentEl();
  }
  private get app(): App {
    return this.host.app();
  }
  private render(): void {
    this.host.render();
  }
  /** The run goes to planning while the cards are planned again in the background: the bar reads the saved run now, as the undo path's repaint does. */
  private async rereadBookRun(): Promise<void> {
    if (this.closed || !this.session.map || !this.session.path) return;
    const saved = await this.plugin.repo.readMap(this.session.path).catch(() => null);
    if (!saved || this.closed || !this.session.map || saved.id !== this.session.map.id) return;
    // Giving a book up can open the one that was put aside: all its records come from the file.
    takeBooksOf(this.session.map, saved);
    this.render();
  }
  /** True while the chat's own structure apply runs: the chat turn does not block the runner then (bookPipelineBlocked). */
  bookStructureOwn = false;
  /** True while the chat writes a plan edit to the cards: the book run does not start writing meanwhile. */
  bookPlanApplying = false;
  /** The book run's own "direction is right" is blocked while the plan is being written (bookPipelineBlocked). */
  async applyingBookPlan<T>(work: () => Promise<T>): Promise<T> {
    this.bookPlanApplying = true;
    try {
      return await work();
    } finally {
      this.bookPlanApplying = false;
    }
  }
  /** Runs the chat's own structure apply: the runner is not blocked by this turn meanwhile, and the bar reads the saved run after it. */
  async applyingOwnStructureEdit<T extends { status: string }>(work: () => Promise<T>): Promise<T> {
    // The runner's own gate entry asks bookPipelineBlocked: this chat turn's apply is not a reason to refuse itself
    // (another entry meanwhile gets "busy" from the runner's drive slot).
    this.bookStructureOwn = true;
    try {
      const outcome = await work();
      if (outcome.status === "done") await this.rereadBookRun();
      return outcome;
    } finally {
      this.bookStructureOwn = false;
    }
  }
  /** Cards the picture-book author step is writing right now (path to start time); in memory only, never written to a card. */
  readonly bookAuthoring = new PathMap<number>();
  private bookLeftOutSeen: { raw: unknown; left: unknown; out?: BookLeftOut } | null = null;
  /** The book mark of a card that left the book (memoized per `bookPipeline` value: the cards ask once each, no scan). */
  bookLeftOut(id: string): { into?: string } | undefined {
    const raw = this.session.map?.bookPipeline;
    const left = (raw as { leftOut?: unknown } | undefined)?.leftOut;
    let seen = this.bookLeftOutSeen;
    if (!seen || seen.raw !== raw || seen.left !== left) {
      const read = this.session.map ? readBookPipeline(this.session.map) : undefined;
      seen = this.bookLeftOutSeen = {
        raw,
        left,
        ...(read?.kind === "usable" && read.data.leftOut ? { out: read.data.leftOut } : {})
      };
    }
    return seen.out?.[id];
  }
  /** The toolbar draws a picture-book bar (renderBookPipelineBar): a v2 book, or a usable book in any phase, done or stopped included. */
  showsBookBar(): boolean {
    if (!this.session.map || !this.session.path) return false;
    return this.isV2BookMap() || readBookPipeline(this.session.map).kind === "usable";
  }
  /** What a card is doing now: the runner's sub-step (planning, writing, finding pictures, proofreading) or the author call this view runs. */
  bookWorkingStep(
    nodeId: string,
    path: string
  ): { step: "plan" | "write" | "images" | "proof"; startedAt: number; rerun?: boolean } | undefined {
    const authoring = this.bookAuthoring.get(path);
    const progress = this.session.path ? this.plugin.getBookPipelineProgress(this.session.path) : undefined;
    // The whole-book plan is recorded under the name "global": it is never a card.
    const current = progress?.current?.find(item => item.nodeId === nodeId && item.nodeId !== "global");
    // A single-card rerun: the label says so (no clock).
    if (progress?.rerun?.nodeId === nodeId)
      return {
        step: authoring !== undefined ? "write" : (current?.step ?? "plan"),
        startedAt: progress.rerun.startedAt,
        rerun: true
      };
    if (authoring !== undefined) return { step: "write", startedAt: authoring };
    return current ? { step: current.step, startedAt: current.startedAt } : undefined;
  }
  /** The count of hints beside a finished book: closed, it stays away until the book has another number of them. */
  private hintsOf(runId: string, count: number): { closed: boolean; close: () => void } {
    const keys = [hintKey("book", runId, String(count))];
    return {
      closed: hintsClosed(this.plugin, keys),
      close: () => {
        closeHints(this.plugin, keys);
        this.host.render();
      }
    };
  }
  /** The map's picture-book bar: only for a map that has `bookPipeline` (even an unreadable one is not drawn: the entries refuse it). */
  renderBookPipelineBar(toolbar: HTMLElement): void {
    if (!this.session.map || !this.session.path) return;
    if (this.isV2BookMap()) {
      const path = this.session.path;
      renderBookV2Bar(
        toolbar,
        () =>
          void this.bookEntry(async () => {
            await this.plugin.giveUpV2Book(path);
            // this.session.map may be stale: read the saved key so the bar goes at once, not at the next vault modify.
            await this.rereadBookRun();
          })
      );
      return;
    }
    const read = readBookPipeline(this.session.map);
    if (read.kind !== "usable") return;
    const path = this.session.path;
    const map = this.session.map;
    const length = this.bookStructurePanel.bookLengthSummaryFor(read.data);
    const progress = this.plugin.getBookPipelineProgress(path);
    const state = bookBarState(
      read.data,
      // The last numbers of a book that is no longer the open one are not this book's.
      progress?.runId === read.data.runId ? progress : undefined,
      id => readPipelineStage(this.session.notes.get(id)?.pipelineStage),
      // A run paused for a map change, a gate or a finished book counts the map as it is now, the way the runner reads it.
      bookReadingOrder(map),
      this.bookStructurePanel.bookStructureOf(effectiveOrder(read.data)),
      id => this.session.notes.get(id)?.title,
      id => this.session.notes.get(id)?.pipelineIssue,
      id => this.chapterReview.isResolved(id),
      length,
      id => {
        const note = this.session.notes.get(id);
        return note && roundCardOfNote(note, readPipelineStage(note.pipelineStage));
      }
    );
    const root = bookTreeRoots(map.nodes).length > 1 ? bookRootOf(map) : undefined;
    if (root) state.book = this.session.notes.get(root.id)?.title;
    this.host.chatTurns().syncChiefEditor();
    this.waitView.note(map, read.data.runId, state.mode);
    // The map-changed choice takes the keyboard once when it appears (the same way the inline asks do).
    if (state.mode !== "changed") this.bookMapFocusedRun = null;
    else if (this.bookMapFocusedRun !== read.data.runId) {
      this.bookMapFocusedRun = read.data.runId;
      this.bookBarFocus = "map-go";
    }
    // A card left open while the book stopped being fixable (or a round started) does not come back by itself later.
    if (movedPaths.same(this.bookFixAgainAsking, path) && !state.fixAgain) this.bookFixAgainAsking = null;
    const left = state.mustItems?.filter(item => !item.skipped);
    if (this.bookSkipped && !movedPaths.same(this.bookSkipped.path, path)) this.bookSkipped = null;
    if (!movedPaths.same(this.bookUnfolded.path, path)) this.bookUnfolded = { path, open: false, top: 0 };
    const rerunAsk = this.chapterRewrite.rerunAskFor(path);
    // Giving up an unfinished book takes its own tree away; a finished one only becomes a plain mind map.
    const ownTree = state.mode !== "done" && !!bookTreeRemoval(map);
    const { runId } = read.data;
    if (this.bookAbandonAsking !== runId) this.bookAbandonAsking = null;
    const { advisory } = state.ai;
    const hints = this.hintsOf(runId, advisory);
    const bar = renderBookBar(toolbar, state, {
      stop: () => void this.bookEntry(() => this.plugin.stopBookPipeline(path, { saved: true })),
      showSettings: () => void this.host.bookStart().showBookSettings(),
      resume: () => this.resumeBook(path),
      restart: () => void this.host.bookStart().startBookPipelineFromUi({ restart: true }),
      mapChanged: {
        replan: () => void this.host.bookStart().startBookPipelineFromUi({ restart: true }),
        keep: () => void this.bookEntry(() => this.plugin.keepBookMap(path))
      },
      abandon: {
        asking: this.bookAbandonAsking === runId,
        ownTree,
        ...(ownTree || !this.bookTextBack ? {} : { textBack: this.bookTextBack }),
        ask: () => {
          this.bookTextBack = 0;
          this.askBookAbandon(runId, true);
          if (!ownTree) void this.countTextBack(path, runId);
        },
        cancel: () => this.askBookAbandon(runId, false),
        confirm: (textBack = false) => {
          this.bookAbandonAsking = null;
          void this.bookEntry(async () => {
            let left = false;
            let put: Awaited<ReturnType<typeof putTextBack>> = { back: 0, left: 0, planned: {} };
            await this.plugin.abandonBookPipeline(
              path,
              ownTree ? async runId => (left = await this.host.removeBookTree(path, runId)) : undefined,
              textBack ? async () => (put = await putTextBack(this.textBackPorts, path)).planned : undefined
            );
            // The book leaving the map says it by itself.
            if (!left) sayAbandoned(put);
          });
        }
      },
      fixAgain: {
        asking: movedPaths.same(this.bookFixAgainAsking, path),
        ask: () => this.askBookFixAgain(path, true),
        cancel: () => this.askBookFixAgain(path, false),
        confirm: () => {
          // A second press on the same card (before the repaint takes it away) starts nothing.
          if (!movedPaths.same(this.bookFixAgainAsking, path)) return;
          this.bookFixAgainAsking = null;
          this.bookSkipped = null;
          void this.bookEntry(() => this.plugin.fixBookAgain(path));
          if (!this.closed) this.render();
        }
      },
      addBudget: extra => this.resumeBook(path, { addTokens: extra }),
      confirmGate1: () => void this.bookEntry(() => this.plugin.confirmBookGate1(path)),
      startTrial: () => void this.bookEntry(() => this.plugin.startBookTrial(path)),
      backToPlan: () => void this.bookEntry(() => this.plugin.backBookToPlan(path)),
      ...(state.mode === "gate1" && !state.planReview ? this.oneStop(read.data, path) : {}),
      trackClock: (element, startedAt) => {
        element.setText(this.researchStageClock.researchElapsedText(startedAt));
        this.researchStageClock.trackResearchElapsed(element, startedAt);
      },
      trackEta: (element, text) =>
        this.researchStageClock.trackText(element, () => {
          const left = this.plugin.getBookPipelineProgress(path)?.etaSeconds;
          return left === undefined ? null : text(left);
        }),
      read: () => void openBookReader(this.app, path).catch(error => errorNotice(error)),
      share: () => {
        this.warnUnfinishedBeforeShare(path, left);
        void this.host.openShare(false);
      },
      saveHtml: () => {
        this.warnUnfinishedBeforeShare(path, left);
        void this.host.openShare(true);
      },
      openChapter: nodeId => void this.openBookChapter(nodeId),
      openIssues: () => void this.openBookOpenIssues(),
      hints,
      unfoldItems: this.bookUnfolded,
      skipItem: {
        set: (ref, on) => void this.skipBookItem(path, ref, on),
        recent: ref => !!this.bookSkipped?.items.has(JSON.stringify(ref)),
        setAll: (refs, on) => {
          // What the reader skipped counts as hints: with no other hint open, that count needs no second press.
          const own = state.mustItems?.filter(item => item.skipped).length ?? 0;
          if (on && (advisory === own || hints.closed))
            closeHints(this.plugin, [hintKey("book", runId, String(advisory + refs.length))]);
          void this.skipAllBookItems(path, refs, on);
        },
        all: this.bookSkipped?.all ?? []
      },
      undoStructure: ids => void this.bookStructurePanel.undoBookStructure(path, ids),
      ...(state.length ? { length: this.bookStructurePanel.bookLengthControl() } : {}),
      ...(state.structureEdit
        ? { structureFold: this.bookStructurePanel.bookStructureFold(map.id, state.structureEdit.key) }
        : {}),
      openArchived: archived => void this.openBookArchived(archived),
      ...(this.bookStructurePanel.bookStructureUndo
        ? { structureUndo: this.bookStructurePanel.bookStructureUndo }
        : {}),
      ...(rerunAsk ? { rerunAsk } : {}),
      ...this.chapterRewrite.pagesBar(path)
    });
    // The plan review also shows which research cards each chapter was planned from (folded; read from the plan in the root note).
    if (state.mode === "gate1" && state.planReview) {
      const sources = (bar.querySelector<HTMLElement>(".vam-run-details") ?? bar).createEl("details", {
        cls: "vam-book-plan-sources"
      });
      sources.createEl("summary", { text: t("ui.book_plan_sources_title") });
      void this.fillPlanSources(sources.createDiv("vam-book-plan-sources-body"));
    }
  }
  private bookThread?: { path: string; text: string };
  /**
   * The thread of the plan. The plan stands in the root's note outside the card's text, so the file itself is read; the bar is painted
   * again when that gives another thread than the one shown.
   */
  private threadOf(path: string): string | undefined {
    const file = this.app.vault.getAbstractFileByPath(path);
    if (file instanceof TFile)
      void this.app.vault
        .cachedRead(file)
        .then(raw => {
          const text = parseBookPlanBody(raw).thread;
          if (this.closed || (movedPaths.same(this.bookThread?.path, path) && this.bookThread?.text === text)) return;
          this.bookThread = { path, text };
          this.render();
        })
        .catch(() => undefined);
    return movedPaths.same(this.bookThread?.path, path) ? this.bookThread?.text : undefined;
  }
  /** The one stop: chapter 1 is written and the user looks at the book as a whole (book-one-stop.ts). */
  private oneStop(data: BookPipelineData, path: string): { oneStop?: OneStopActions } {
    const structure = this.bookStructurePanel.bookStructureOf(effectiveOrder(data));
    const root = this.session.map ? bookScopeRoot(this.session.map) : undefined;
    if (!structure || !root) return {};
    const noteOf = (id: string) => this.session.notes.get(id);
    return {
      oneStop: {
        view: oneStopView(data, structure, {
          title: id => noteOf(id)?.title,
          stage: id => readPipelineStage(noteOf(id)?.pipelineStage),
          role: id => noteOf(id)?.bookRole,
          thread: this.threadOf(root.path)
        }),
        read: chapter => void openBookReader(this.app, path, chapter).catch(error => errorNotice(error)),
        strike: (op, on) =>
          void this.bookEntry(async () => {
            await this.bookStructurePanel.strikeAdded(path, op, on);
            await this.rereadBookRun();
            this.contentEl.querySelector<HTMLElement>(`[data-op="${CSS.escape(op)}"] button`)?.focus();
          })
      }
    };
  }
  /** What the bar and the card reruns remember in memory (the repaint rebuilds the DOM). */
  /** Where the keyboard goes after the next paint of the bar (the repaint rebuilds the buttons). */
  bookBarFocus:
    | "rerun-go"
    | "pages-go"
    | "rerun-opener"
    | "map-go"
    | "structure-undo"
    | "structure-toggle"
    | "plan-go"
    | "again-cancel"
    | "again-opener"
    | "length-toggle"
    | null = null;
  /** The run whose map-changed choice already took the keyboard. */
  private bookMapFocusedRun: string | null = null;
  applyBookBarFocus(): boolean {
    const focus = this.bookBarFocus;
    this.bookBarFocus = null;
    if (!focus || this.closed) return false;
    if (focus === "structure-undo") {
      const undos = Array.from(this.contentEl.querySelectorAll<HTMLElement>(".vam-book-structure-undo"));
      const next = undos[Math.min(this.bookStructurePanel.bookStructureFocusAt, undos.length - 1)];
      (this.bookStructurePanel.bookStructureFocusAt >= 0 && next
        ? next
        : this.contentEl.querySelector<HTMLElement>(".vam-book-confirm")
      )?.focus();
      return true;
    }
    const selector = {
      "rerun-go": ".vam-book-rerun-ask .vam-book-ask-go",
      "pages-go": ".vam-book-pages-ask .vam-book-ask-go",
      "rerun-opener": ".vam-node-rerun",
      "map-go": ".vam-book-map-replan",
      "structure-toggle": ".vam-book-structure-toggle",
      "plan-go": ".vam-book-confirm",
      "again-cancel": ".vam-book-fix-again-cancel",
      "again-opener": ".vam-book-fix-again",
      "length-toggle": ".vam-book-length-toggle"
    }[focus];
    const target = this.contentEl.querySelector<HTMLElement>(selector);
    target?.focus();
    return !!target;
  }
  /** A save of a chapter note of the open book: the owner's length limit and a review box in it may have changed. */
  onBookNoteModified(path: string): void {
    this.bookStructurePanel.refreshBookOwnerLength(path);
    this.chapterReview.noteModified(path);
  }
  /** The run whose bar shows the "give up this book" confirmation card (in-page; never window.confirm): never carried to another book. */
  private bookAbandonAsking: string | null = null;
  /** Cards whose text from before the book can go back, counted when the question opens (it reads the notes and their versions). */
  private bookTextBack = 0;
  private get textBackPorts(): TextBackPorts {
    return { repo: this.plugin.repo, versions: this.plugin.noteBackups };
  }
  private async countTextBack(path: string, runId: string): Promise<void> {
    const count = await textBackCount(this.textBackPorts, path).catch(() => 0);
    if (!count || this.bookAbandonAsking !== runId) return;
    this.bookTextBack = count;
    if (!this.closed) this.render();
  }
  private askBookAbandon(runId: string, asking: boolean): void {
    this.bookAbandonAsking = asking ? runId : null;
    // The two in-bar cards are never open together.
    if (asking) this.bookFixAgainAsking = null;
    if (!this.closed) this.render();
  }
  /** The map whose bar shows the "fix again" confirmation card. Cancel and Escape hand the keyboard back to the button that opened it. */
  private bookFixAgainAsking: string | null = null;
  private askBookFixAgain(path: string, asking: boolean): void {
    this.bookFixAgainAsking = asking ? path : null;
    if (asking) this.bookAbandonAsking = null;
    this.bookBarFocus = asking ? "again-cancel" : "again-opener";
    if (!this.closed) this.render();
  }
  /** Whether the reader unfolded the list of what is left, of which book, and how far it was scrolled. */
  private bookUnfolded = { path: "", open: false, top: 0 };
  /** The things skipped since this map was opened or the last round began: their rows stay, with the way back. */
  private bookSkipped: { path: string; items: Set<string>; all?: readonly BookItemRef[] } | null = null;
  private async skipBookItem(path: string, ref: BookItemRef, on: boolean): Promise<void> {
    await this.bookEntry(() => this.plugin.bookPipelineRuns.skipBookItem(path, ref, on));
    if (this.closed || !movedPaths.same(this.session.path, path)) return;
    const before = movedPaths.same(this.bookSkipped?.path, path) ? this.bookSkipped : null;
    const { items, all } = before ?? { items: new Set<string>(), all: undefined };
    if (on) items.add(JSON.stringify(ref));
    this.bookSkipped = { path, items, ...(all ? { all } : {}) };
    await this.rereadBookRun();
  }
  /** Everything left at once: one line stays, with the way back for all of it. */
  private async skipAllBookItems(path: string, refs: readonly BookItemRef[], on: boolean): Promise<void> {
    let done = false;
    await this.bookEntry(async () => {
      await this.plugin.bookPipelineRuns.skipBookItem(path, refs, on);
      done = true;
    });
    if (!done || this.closed || !movedPaths.same(this.session.path, path)) return;
    this.bookSkipped = on ? { path, items: new Set(), all: refs } : null;
    await this.rereadBookRun();
  }
  /** Sharing a book that still has must-fix problems: one reminder per book and session, listing them; sharing is never blocked. */
  private bookShareWarned = new Set<string>();
  private warnUnfinishedBeforeShare(path: string, items: readonly BookMustView[] | undefined): void {
    if (!items?.length || this.bookShareWarned.has(path)) return;
    this.bookShareWarned.add(path);
    const list = items.map(item => (item.chapter ? `${item.chapter}: ${item.text}` : item.text)).join("\n");
    new Notice(t("ui.book_share_unfinished_0_1", items.length, list), 15000);
  }
  /** "Open this chapter": the chapter's note in a tab. */
  private async openBookChapter(nodeId: string): Promise<void> {
    const node = this.session.map?.nodes.find(n => n.id === nodeId);
    const file = node ? this.app.vault.getAbstractFileByPath(node.path) : null;
    if (!(file instanceof TFile)) {
      new Notice(t("ui.the_file_was_moved_or_deleted_you_can_remove_this_node_from"));
      return;
    }
    try {
      await this.app.workspace.getLeaf("tab").openFile(file);
    } catch (error) {
      errorNotice(error);
    }
  }
  /** The plan review's folded list: for each chapter, the research cards its plan was made from (read from the root's saved plan). */
  private async fillPlanSources(body: HTMLElement): Promise<void> {
    const root = this.session.map ? bookScopeRoot(this.session.map) : undefined;
    const file = root ? this.app.vault.getAbstractFileByPath(root.path) : null;
    const text =
      file instanceof TFile
        ? await cardVault(this.app)
            .cachedRead(file)
            .catch(() => "")
        : "";
    const rows = parseBookPlanSourceRows(parseBookPlanSourceLines(text));
    if (!body.isConnected) return;
    if (!rows.length) {
      body.createEl("p", { cls: "vam-book-plan-sources-none", text: t("ui.book_plan_sources_none") });
      return;
    }
    const list = body.createEl("ul");
    for (const row of rows) {
      const item = list.createEl("li");
      item.createEl("b", { text: row.card });
      item.appendText(" ");
      for (const note of row.notes) {
        const link = item.createEl("a", { cls: "vam-book-plan-source-link", text: note.title, href: "#" });
        link.addEventListener("click", event => {
          event.preventDefault();
          void this.app.workspace.openLinkText(note.path, root?.path ?? "", "tab");
        });
        item.appendText(" ");
      }
      if (row.rest) item.appendText(row.rest);
    }
  }
  /** "See what is still open": opens the book's closing page (the marked file named "Still open" in the book's folder). */
  private async openBookOpenIssues(): Promise<void> {
    const root = this.session.map ? bookScopeRoot(this.session.map) : undefined;
    const folder = root?.path.includes("/") ? root.path.slice(0, root.path.lastIndexOf("/")) : "";
    for (let copy = 1; copy <= 20; copy++) {
      for (const language of ["zh-TW", "en"] as const) {
        const name = openIssuesFileName(language, copy);
        const file = this.app.vault.getAbstractFileByPath(folder ? `${folder}/${name}` : name);
        if (!(file instanceof TFile)) continue;
        const text = await this.app.vault.read(file).catch(() => "");
        if (!isOpenIssuesNote(text)) continue;
        try {
          await this.app.workspace.getLeaf("tab").openFile(file);
        } catch (error) {
          errorNotice(error);
        }
        return;
      }
    }
    new Notice(t("ui.book_bar_open_issues_missing"));
  }
  /** A parked (archived) note opens in a tab. */
  private async openBookArchived(path: string): Promise<void> {
    const file = this.app.vault.getAbstractFileByPath(path);
    if (!(file instanceof TFile)) {
      new Notice(t("ui.the_file_was_moved_or_deleted_you_can_remove_this_node_from"));
      return;
    }
    try {
      await this.app.workspace.getLeaf("tab").openFile(file);
    } catch (error) {
      errorNotice(error);
    }
  }
  /** After a replan or rerun: this card's note is read again so the panel shows the new plan without waiting for the repaint. */
  async rereadBookCard(id: string): Promise<void> {
    const current = this.chapterReview.session();
    const node = this.session.map?.nodes.find(item => item.id === id);
    if (!node || !current()) return;
    const { path } = node;
    const note = await this.plugin.repo.readNote(path).catch(() => null);
    const now = this.session.map?.nodes.find(item => item.id === id);
    if (note && current() && now && movedPaths.same(now.path, path)) this.session.notes.set(id, note);
  }
  /** Runs a runner entry (these resolve when the drive ends, except confirmGate1: once writing has begun); a refusal becomes a notice, and the map repaints either way. */
  bookEntry(entry: () => Promise<void>): Promise<void> {
    return runBookEntry(entry, message => new Notice(message)).finally(() => {
      if (!this.closed) this.render();
    });
  }
  /** A book made by the retired v2 engine (isV2Book): the old engine never writes to it until it is given up (every start goes through startBookPipelineFromUi). */
  isV2BookMap(): boolean {
    return (
      !!this.session.map &&
      !!this.session.path &&
      isV2Book(this.session.map, !!this.app.vault?.getAbstractFileByPath(v2BookSidecarPath(this.session.path)))
    );
  }
}
