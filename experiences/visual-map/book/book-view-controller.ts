import { selectionOutputLanguage } from "../../../core/content-language";
import { unitForLanguage } from "../../../core/book-pipeline/length-plan";
import { lengthSummary, type LengthSummary } from "../../../core/book-pipeline/length-summary";
import { bookStructure, type BookStructure } from "../../../core/book-pipeline/structure";
import { isOpenIssuesNote, openIssuesFileName } from "../../../core/book-pipeline/open-issues";
import { bookReadingOrder } from "../presentation-order";

import { keepSubmenuBeside } from "../submenu-beside";
import { t } from "../../../i18n";
import { Menu, Notice, TFile } from "obsidian";
import { type MapNode } from "../../../map-model";
import { BookPipelineRunError, type AuthorInput, type AuthorOutcome } from "../book-pipeline-run";
import {
  BOOK_OPEN_SOURCES_RULE,
  bookAuthorRequirements,
  effectiveSettings
} from "../../../core/book-pipeline/settings";
import { parseBookPlanDecisions } from "../../../core/book-pipeline/plan-text";
import {
  BOOK_SETTING_FIELDS,
  bookCardLock,
  bookKindOf,
  effectiveOrder,
  isV2Book,
  type BookRole,
  type PipelinePhase,
  type BookSettings,
  readBookPipeline,
  readPipelineStage,
  type BookLeftOut,
  type BookPipelineData,
  v2BookSidecarPath
} from "../../../core/book-pipeline/model";
import { integrityFp, integrityFpRaw, mayRewriteRaw } from "../../../core/book-pipeline/body-integrity";
import type { BookProgressModel, CardLights } from "../../../core/book-pipeline/progress";
import { renderBookV2Bar } from "../book-v2";
import { type BookBarActions, bookBarState, bookProgressOf, renderBookBar, runBookEntry } from "../book-pipeline-ui";
import {
  BookReviewMemory,
  isReviewResolved,
  isRewriteAsked,
  readReviewState,
  reviewEntries,
  runTrackedRerun,
  type Gate2Card,
  type ReviewProblem,
  type ReviewState
} from "../book-pipeline-review";
import { cardRevision } from "../../../core/book-pipeline/machine";
import { chapterInconsistencies } from "../../../core/book-pipeline/consistency";
import { CARD_ACTION_REASONS, type CardAvailability } from "../card-actions";
import {
  BOOK_SUGGEST_TIMEOUT_MS,
  BookSettingsViewModal,
  BookStartModal,
  deletedChapterTitles,
  type BookModelChoiceInput
} from "../book-pipeline-start-modal";
import { bookRerunMenuReason, chapterPagesOf, chapterPagesPlan } from "../book-pipeline-rerun";
import { TaskOptions } from "../modals";
import type { VisualAgentMapView } from "../view";

/** The book pipeline on the map: bar, menus, pages, reruns, review session, structure and length controls. Moved out of view.ts (PR #276). */
export class BookViewController {
  constructor(private readonly view: VisualAgentMapView) {}

  /** The run goes to planning while the cards are planned again in the background: the bar reads the saved run now, as the undo path's repaint does. */
  async rereadBookRun(): Promise<void> {
    if (this.view.closed || !this.view.map || !this.view.path) return;
    const saved = await this.view.plugin.repo.readMap(this.view.path).catch(() => null);
    if (!saved || this.view.closed || !this.view.map || saved.id !== this.view.map.id) return;
    this.view.map.bookPipeline = saved.bookPipeline;
    this.view.render();
  }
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
  /** "Picture book ▸": rewrite this chapter and the chapter role, only for a card that is a chapter of this map's book. */
  addBookMenu(menu: Menu, node: MapNode): void {
    const why = this.bookRerunWhy(node);
    const choices = this.bookRoleChoices(node);
    if (why === undefined && !choices) return;
    menu.addSeparator();
    let sub: Menu | undefined;
    menu.addItem(item => {
      item.setTitle(t("ui.book_card_menu")).setIcon("book-open");
      sub = (item as unknown as { setSubmenu?: () => Menu }).setSubmenu?.();
      if (sub) keepSubmenuBeside(sub, menu);
    });
    const target = sub ?? menu;
    this.addBookRerunMenuItem(target, node, why, menu);
    this.addBookPagesMenuItem(target, node, menu);
    this.addBookRoleMenuItem(target, node, choices);
  }
  /** The book root's chapter pages (chapters that have sections), or undefined when this card is not the root of a usable book at gate 2 or done. */
  bookPagesOf(node: MapNode): { id: string; number: number; path: string }[] | undefined {
    const path = this.view.path;
    const map = this.view.map;
    const root = map?.nodes.find(item => !item.parentId);
    if (!path || !map || !root || node.id !== root.id || !this.hasBookPipeline()) return undefined;
    const read = readBookPipeline(map);
    if (read.kind !== "usable") return undefined;
    const phase = this.view.plugin.getBookPipelineProgress(path)?.phase ?? read.data.phase;
    if (phase !== "gate2" && phase !== "done") return undefined;
    const structure = this.bookStructureOf(effectiveOrder(read.data));
    if (!structure) return undefined;
    const found = chapterPagesOf(structure).flatMap(page => {
      const card = map.nodes.find(item => item.id === page.id);
      return card ? [{ ...page, path: card.path }] : [];
    });
    return found.length ? found : undefined;
  }
  /** Closes the whole menu, then runs the action: a bar that takes the keyboard while the menu is still open loses it back to the card when the menu hides. */
  afterBookMenuClosed(root: Menu | undefined, action: () => void): void {
    root?.hide();
    window.setTimeout(action, 0);
  }
  /** "Rewrite chapter pages (keep sections)": only on the root card; greyed with the reason while the book or another rerun is busy. */
  addBookPagesMenuItem(menu: Menu, node: MapNode, root?: Menu): void {
    const pages = this.bookPagesOf(node);
    const path = this.view.path;
    if (!pages || !path) return;
    const progress = this.view.plugin.getBookPipelineProgress(path);
    const reason = bookRerunMenuReason({
      nodeId: node.id,
      rerunNodeId: progress?.rerun?.nodeId,
      active: !!progress?.active || !!this.bookPagesRun,
      busyCards: progress?.busyCards ?? [],
      blocked: this.bookPipelineBlocked()
    });
    const why =
      reason === "ok"
        ? ""
        : reason === "running"
          ? t("ui.book_pages_why_running")
          : reason === "blocked"
            ? t("ui.book_card_menu_why_blocked")
            : t("ui.book_card_menu_why_other");
    menu.addSeparator();
    menu.addItem(item =>
      item
        .setTitle(t("ui.book_pages_menu"))
        .setIcon("refresh-cw")
        .setDisabled(why !== "")
        .onClick(() => this.afterBookMenuClosed(root, () => this.askBookPages(node)))
    );
    menu.addItem(item => {
      item.setTitle(why || t("ui.book_pages_menu_sub", pages.length));
      const dom = (item as unknown as { dom?: HTMLElement }).dom;
      dom?.addClass("vam-book-menu-note");
      dom?.setAttr("aria-disabled", "true");
    });
    menu.addSeparator();
  }
  /** The confirmation of "rewrite chapter pages only", bound to the text of each page it counted (a changed page voids it). */
  bookPagesAsk: {
    path: string;
    rewrite: { id: string; fp: string; number: number }[];
    skipped: number[];
    calls: number;
  } | null = null;
  /** In memory only: a chapter-pages rewrite is running (page index of the total); the bar shows it with Stop. */
  bookPagesRun: { path: string; index: number; total: number } | null = null;
  askBookPages(node: MapNode): void {
    const path = this.view.path;
    const pages = this.bookPagesOf(node);
    if (!path || !pages) return;
    void this.bookEntry(async () => {
      const read = await Promise.all(
        pages.map(async page => {
          const file = this.view.app.vault.getAbstractFileByPath(page.path);
          const raw = file instanceof TFile ? await this.view.app.vault.read(file).catch(() => null) : null;
          return { ...page, raw };
        })
      );
      // A page that cannot be read is left out (it is not rewritten blind).
      const readable = read.flatMap(page => (page.raw === null ? [] : [{ ...page, raw: page.raw }]));
      const plan = chapterPagesPlan(readable, raw => mayRewriteRaw(raw, { rerun: true }));
      this.bookPagesAsk = {
        path,
        rewrite: plan.rewrite.map(page => ({ id: page.id, fp: integrityFpRaw(page.raw), number: page.number })),
        skipped: plan.skipped.map(page => page.number),
        calls: plan.calls
      };
      this.bookBarFocus = "pages-go";
    });
  }
  bookPagesLabels(numbers: readonly number[]): string {
    return numbers.map(number => t("ui.book_pages_label", number)).join(t("ui.book_pages_sep"));
  }
  /** The bar's pieces for this feature: the question (or the running line). An ask of another map is dropped. */
  bookPagesBar(path: string): Pick<BookBarActions, "pagesAsk" | "pagesRun"> {
    const run = this.bookPagesRun;
    if (run && run.path === path)
      return {
        pagesRun: {
          text: t("ui.book_pages_progress", run.index, run.total),
          stop: () => void this.bookEntry(() => this.view.plugin.stopBookPipeline(path, { saved: true }))
        }
      };
    const ask = this.bookPagesAsk;
    if (!ask) return {};
    if (ask.path !== path) {
      this.bookPagesAsk = null;
      return {};
    }
    const close = (): void => {
      this.bookPagesAsk = null;
      if (!this.view.closed) this.view.render();
    };
    const skipText = ask.skipped.length ? t("ui.book_pages_ask_skip", this.bookPagesLabels(ask.skipped)) : "";
    if (!ask.rewrite.length)
      return { pagesAsk: { text: t("ui.book_pages_none"), none: true, cancel: close, confirm: close, focus: true } };
    const numbers = ask.rewrite.map(page => page.number);
    return {
      pagesAsk: {
        text:
          t("ui.book_pages_ask", ask.rewrite.length, this.bookPagesLabels(numbers), ask.calls) +
          (skipText ? " " + skipText : ""),
        none: false,
        cancel: close,
        confirm: () => {
          this.bookPagesAsk = null;
          this.runBookPages(path, ask.rewrite, ask.skipped);
        },
        focus: this.bookBarFocus === "pages-go"
      }
    };
  }
  /** Rewrites the chapter pages one by one (each page: the usual rerun with backup, then its read-through); a page whose text changed since the question is dropped. */
  runBookPages(path: string, rewrite: readonly { id: string; fp: string }[], skipped: readonly number[]): void {
    void this.bookEntry(async () => {
      const ids: string[] = [];
      for (const page of rewrite) {
        const node = this.view.map?.nodes.find(item => item.id === page.id);
        const file = node ? this.view.app.vault.getAbstractFileByPath(node.path) : null;
        const raw = file instanceof TFile ? await this.view.app.vault.read(file).catch(() => null) : null;
        // The text changed since the question: it expires, nothing is rewritten.
        if (raw === null || integrityFpRaw(raw) !== page.fp) {
          new Notice(t("ui.book_pages_changed"));
          return;
        }
        ids.push(page.id);
      }
      const current = this.bookReviewSession();
      this.bookPagesRun = { path, index: 1, total: ids.length };
      this.view.render();
      try {
        const result = await this.view.plugin.rewriteBookChapterPages(path, ids, index => {
          if (this.bookPagesRun) this.bookPagesRun.index = index;
          if (!this.view.closed) this.view.render();
        });
        const skipText = skipped.length ? t("ui.book_pages_done_skip", this.bookPagesLabels(skipped)) : "";
        new Notice(
          result.stopped ? t("ui.book_pages_stopped", result.done) : t("ui.book_pages_done", result.done) + skipText
        );
      } finally {
        this.bookPagesRun = null;
        if (current()) {
          for (const id of ids) await this.rereadBookCard(id);
        }
      }
    });
  }
  /** Why this card's "rerun this card" (menu item and card button) cannot be used now: "" when it can; undefined when the map offers no rerun. */
  bookRerunWhy(node: MapNode, gate2Only = false): string | undefined {
    const path = this.view.path;
    if (!this.view.map || !path || !this.hasBookPipeline()) return undefined;
    const read = readBookPipeline(this.view.map);
    if (read.kind !== "usable") return undefined;
    // A card the owner added later is not in the book's order; the rerun would only fail with "missing".
    if (!effectiveOrder(read.data).includes(node.id)) return undefined;
    const progress = this.view.plugin.getBookPipelineProgress(path);
    const phase = progress?.phase ?? read.data.phase;
    // The card button is only for gate 2: once the owner accepted the book it goes away (the right-click item stays).
    // A book stopped in the writing phase (not a map pause) may also rerun one chapter.
    const stoppedWriting =
      phase === "writing" && !progress?.active && read.data.status === "stopped" && read.data.pauseReason !== "map";
    if (gate2Only ? phase !== "gate2" : phase !== "gate2" && phase !== "done" && !stoppedWriting) return undefined;
    // Why it cannot be used right now, in words (it was a grey line with no reason).
    const reason = bookRerunMenuReason({
      nodeId: node.id,
      rerunNodeId: progress?.rerun?.nodeId,
      active: !!progress?.active || !!this.bookPagesRun,
      busyCards: progress?.busyCards ?? [],
      blocked: this.bookPipelineBlocked()
    });
    return reason === "this"
      ? t("ui.book_card_menu_why_this")
      : reason === "other"
        ? t("ui.book_card_menu_why_other")
        : reason === "running"
          ? t("ui.book_card_menu_why_running")
          : reason === "blocked"
            ? t("ui.book_card_menu_why_blocked")
            : "";
  }
  /**
   * The "rerun this chapter" button in a chapter's note: the same rerun (and hand-edit question) as the card entry.
   * null: this map has no such chapter; "": the rerun started; otherwise the plain reason it cannot run now.
   */
  rerunBookChapterFromNote(notePath: string): string | null {
    const node = this.view.map?.nodes.find(item => item.path === notePath);
    if (!node) return null;
    const why = this.bookRerunWhy(node);
    if (why !== "") return why || t("ui.book_note_attention_cannot_now");
    this.runBookCardRerun(node);
    return "";
  }
  /** The rerun both entries share. The same "same result" mark as the panel's button: the old one goes first, a new one only if nothing changed. */
  runBookCardRerun(node: MapNode): void {
    const path = this.view.path;
    if (!path) return;
    void this.bookEntry(async () => {
      // A chapter the reader's hand has been on is not overwritten without a question (decision G): the bar asks once, bound to this text.
      const file = this.view.app.vault.getAbstractFileByPath(node.path);
      const raw = file instanceof TFile ? await this.view.app.vault.read(file).catch(() => null) : null;
      if (raw !== null) {
        // A kept text the program wrote itself ("accept as it is") holds no edits: the rerun is the reader's ask, no question.
        if (!mayRewriteRaw(raw, { rerun: true })) {
          this.bookRerunAsk = { path, nodeId: node.id, fp: integrityFpRaw(raw) };
          this.bookBarFocus = "rerun-go";
          return;
        }
      }
      await this.runBookCardRerunNow(path, node.id);
    });
  }
  async runBookCardRerunNow(
    path: string,
    nodeId: string,
    overwrite?: { operation: string; fingerprint: string }
  ): Promise<void> {
    const current = this.bookReviewSession();
    try {
      await runTrackedRerun(this.bookReview, nodeId, () =>
        this.view.plugin.rerunBookCard(path, nodeId, overwrite ? { overwrite } : {})
      );
    } finally {
      if (current()) {
        await this.rereadBookCard(nodeId);
        if (current()) this.view.render();
      }
    }
  }
  /** The chapter whose card rerun is waiting for "overwrite your edits?"; bound to the text (integrity fingerprint) it asked about. */
  bookRerunAsk: { path: string; nodeId: string; fp: string } | null = null;
  /** The bar's question for it; an ask whose text has changed (or whose map is not this one) is dropped, never answered. */
  bookRerunAskFor(path: string): BookBarActions["rerunAsk"] {
    const ask = this.bookRerunAsk;
    if (!ask) return undefined;
    const note = this.view.notes.get(ask.nodeId);
    if (ask.path !== path || (note && integrityFp(note.detail) !== ask.fp)) {
      this.bookRerunAsk = null;
      return undefined;
    }
    return {
      cancel: () => {
        this.bookRerunAsk = null;
        this.bookBarFocus = "rerun-opener";
        if (!this.view.closed) this.view.render();
      },
      confirm: () => {
        this.bookRerunAsk = null;
        void this.bookEntry(async () => {
          const node = this.view.map?.nodes.find(item => item.id === ask.nodeId);
          const file = node ? this.view.app.vault.getAbstractFileByPath(node.path) : null;
          const raw = file instanceof TFile ? await this.view.app.vault.read(file).catch(() => null) : null;
          // The text changed since the question: it expires, nothing is rewritten.
          if (raw === null || integrityFpRaw(raw) !== ask.fp) return;
          await this.runBookCardRerunNow(path, ask.nodeId, { operation: crypto.randomUUID(), fingerprint: ask.fp });
        });
      },
      ...(this.bookBarFocus === "rerun-go" ? { focus: "go" as const } : {})
    };
  }
  /** "Rewrite this chapter" (plan, write, proof): only on a map with `bookPipeline` at gate 1, gate 2 or done. */
  addBookRerunMenuItem(menu: Menu, node: MapNode, why = this.bookRerunWhy(node), root?: Menu): void {
    if (why === undefined) return;
    menu.addItem(item =>
      item
        .setTitle(t("ui.book_card_menu_rerun"))
        .setIcon("refresh-cw")
        .setDisabled(why !== "")
        .onClick(() => this.afterBookMenuClosed(root, () => this.runBookCardRerun(node)))
    );
    // The second line is a note, not a command: the reason when the item is unavailable, else what the rerun does.
    menu.addItem(item => {
      item.setTitle(why || t("ui.book_card_menu_rerun_sub"));
      const dom = (item as unknown as { dom?: HTMLElement }).dom;
      dom?.addClass("vam-book-menu-note");
      dom?.setAttr("aria-disabled", "true");
    });
  }
  /** The role choices of a chapter card's menu, or undefined when the card is not a chapter of a usable book. */
  bookRoleChoices(node: MapNode): { choice: BookRole | "ai"; label: string; checked: boolean }[] | undefined {
    const map = this.view.map;
    if (!map || !this.hasBookPipeline()) return undefined;
    const read = readBookPipeline(map);
    if (read.kind !== "usable" || !effectiveOrder(read.data).includes(node.id)) return undefined;
    const note = this.view.notes.get(node.id);
    // The owner's when recorded, or a hand edit of older data (book-role differs from the pipeline's record).
    const owner =
      note?.bookRoleBy === "owner" || (!!note?.pipelineRole && !!note.bookRole && note.bookRole !== note.pipelineRole);
    const labels: Record<BookRole, string> = {
      body: t("ui.book_role_body"),
      intro: t("ui.book_role_intro"),
      gallery: t("ui.book_role_gallery"),
      closing: t("ui.book_role_closing")
    };
    return [
      ...(["body", "intro", "gallery", "closing"] as const satisfies readonly BookRole[]).map(role => ({
        choice: role,
        label: labels[role],
        checked: owner && note?.bookRole === role
      })),
      { choice: "ai" as const, label: t("ui.book_role_ai"), checked: !owner }
    ];
  }
  /** "Picture book: chapter role": a submenu where the menu has one, else a heading and the same items (all reachable by keyboard). */
  addBookRoleMenuItem(menu: Menu, node: MapNode, choices = this.bookRoleChoices(node)): void {
    if (!choices) return;
    const fill = (target: Menu): void => {
      for (const { choice, label, checked } of choices)
        target.addItem(item => {
          item.setTitle(label).onClick(() => void this.chooseBookRole(node, choice));
          (item as unknown as { setChecked?: (value: boolean) => void }).setChecked?.(checked);
        });
    };
    let sub: Menu | undefined;
    menu.addItem(item => {
      item.setTitle(t("ui.book_role_menu")).setIcon("book-open");
      sub = (item as unknown as { setSubmenu?: () => Menu }).setSubmenu?.();
      if (sub) keepSubmenuBeside(sub, menu);
    });
    if (sub) fill(sub);
    else fill(menu);
  }
  /** Writes the choice (works with no run; a running book takes it from its next load, which the notice says). */
  async chooseBookRole(node: MapNode, choice: BookRole | "ai"): Promise<void> {
    const path = this.view.path;
    try {
      const outcome = await this.view.plugin.repo.writeBookRoleChoice(node.path, choice);
      if (outcome === "discarded") throw new Error("discarded");
      const running = !!path && !!this.view.plugin.getBookPipelineProgress(path)?.active;
      const first =
        choice === "ai" ? t("ui.book_role_ai_set") : t("ui.book_role_set_0", t(`ui.book_role_${choice}` as const));
      new Notice(running ? `${first}\n${t("ui.book_role_running_suffix")}` : first);
    } catch {
      new Notice(t("ui.book_role_failed"));
    }
    await this.rereadBookCard(node.id);
    if (!this.view.closed) this.view.render();
  }
  bookPipelineSeen: { map: unknown; usable: boolean; phase?: PipelinePhase } | null = null;
  /** True when this map carries a usable `bookPipeline` (memoized per map object: the cards ask once each). */
  hasBookPipeline(): boolean {
    if (this.bookPipelineSeen?.map !== this.view.map) {
      const read = this.view.map ? readBookPipeline(this.view.map) : undefined;
      this.bookPipelineSeen = {
        map: this.view.map,
        usable: read?.kind === "usable",
        ...(read?.kind === "usable" ? { phase: read.data.phase } : {})
      };
    }
    return this.bookPipelineSeen.usable;
  }
  bookLeftOutSeen: { raw: unknown; left: unknown; out?: BookLeftOut } | null = null;
  /** The book mark of a card that left the book (memoized per `bookPipeline` value: the cards ask once each, no scan). */
  bookLeftOut(id: string): { into?: string } | undefined {
    const raw = this.view.map?.bookPipeline;
    const left = (raw as { leftOut?: unknown } | undefined)?.leftOut;
    let seen = this.bookLeftOutSeen;
    if (!seen || seen.raw !== raw || seen.left !== left) {
      const read = this.view.map ? readBookPipeline(this.view.map) : undefined;
      seen = this.bookLeftOutSeen = {
        raw,
        left,
        ...(read?.kind === "usable" && read.data.leftOut ? { out: read.data.leftOut } : {})
      };
    }
    return seen.out?.[id];
  }
  /** The one check every card AI and structure entry asks: what a picture-book run that owns this map takes away now (bookCardLock). */
  bookLock(): { ai: boolean; structure: boolean } {
    if (!this.hasBookPipeline()) return bookCardLock(undefined);
    const live = this.view.path ? this.view.plugin.getBookPipelineProgress(this.view.path)?.phase : undefined;
    return bookCardLock(live ?? this.bookPipelineSeen?.phase);
  }
  /** The toolbar draws a picture-book bar (renderBookPipelineBar): a v2 book, or a usable book in any phase, done or stopped included. */
  showsBookBar(): boolean {
    if (!this.view.map || !this.view.path) return false;
    return this.isV2BookMap() || readBookPipeline(this.view.map).kind === "usable";
  }
  /** The book's one progress model, with the inputs the bar reads; undefined without a usable (old-engine) book. */
  bookModel(): BookProgressModel | undefined {
    if (!this.view.map || !this.view.path || this.isV2BookMap()) return undefined;
    const read = readBookPipeline(this.view.map);
    if (read.kind !== "usable") return undefined;
    return bookProgressOf(
      read.data,
      this.view.plugin.getBookPipelineProgress(this.view.path),
      id => readPipelineStage(this.view.notes.get(id)?.pipelineStage),
      id => this.view.notes.get(id)?.pipelineIssue,
      id => this.isBookCardResolved(id)
    );
  }
  /** A card's three lights from the one progress model (the bar reads the same model); undefined for a card outside the run. */
  bookLightsOf(nodeId: string): CardLights | undefined {
    return (this.view.paintBookModel ? this.view.paintBookModel.value : this.bookModel())?.cards.find(
      card => card.nodeId === nodeId
    );
  }
  /** What a card is doing now: the runner's sub-step (planning, writing, finding pictures, proofreading) or the author call this view runs. */
  bookWorkingStep(
    nodeId: string,
    path: string
  ): { step: "plan" | "write" | "images" | "proof"; startedAt: number; rerun?: boolean } | undefined {
    const authoring = this.view.bookAuthoring.get(path);
    const progress = this.view.path ? this.view.plugin.getBookPipelineProgress(this.view.path) : undefined;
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
  /** The runner says a card changed sub-step without a saved change (it now finds pictures): repaint the map. */
  refreshBookProgress(): void {
    if (!this.view.closed && this.hasBookPipeline()) this.view.render();
  }
  /** The map's picture-book bar: only for a map that has `bookPipeline` (even an unreadable one is not drawn: the entries refuse it). */
  renderBookPipelineBar(toolbar: HTMLElement): void {
    if (!this.view.map || !this.view.path) return;
    if (this.isV2BookMap()) {
      const path = this.view.path;
      renderBookV2Bar(
        toolbar,
        () =>
          void this.bookEntry(async () => {
            await this.view.plugin.giveUpV2Book(path);
            // this.map may be stale: read the saved key so the bar goes at once, not at the next vault modify.
            await this.rereadBookRun();
          })
      );
      return;
    }
    const read = readBookPipeline(this.view.map);
    if (read.kind !== "usable") return;
    const path = this.view.path;
    const map = this.view.map;
    const length = this.bookLengthSummaryFor(read.data);
    const state = bookBarState(
      read.data,
      this.view.plugin.getBookPipelineProgress(path),
      id => readPipelineStage(this.view.notes.get(id)?.pipelineStage),
      // A run paused for a map change, a gate or a finished book counts the map as it is now, the way the runner reads it.
      bookReadingOrder(map),
      this.bookStructureOf(effectiveOrder(read.data)),
      id => this.view.notes.get(id)?.title,
      id => this.view.notes.get(id)?.pipelineIssue,
      id => this.isBookCardResolved(id),
      length
    );
    this.view.syncChiefEditor();
    // The map-changed choice takes the keyboard once when it appears (the same way the inline asks do).
    if (state.mode !== "changed") this.bookMapFocusedRun = null;
    else if (this.bookMapFocusedRun !== read.data.runId) {
      this.bookMapFocusedRun = read.data.runId;
      this.bookBarFocus = "map-go";
    }
    // A card left open while the book stopped being fixable (or a round started) does not come back by itself later.
    if (this.bookFixAgainAsking === path && !state.fixAgain) this.bookFixAgainAsking = null;
    const rerunAsk = this.bookRerunAskFor(path);
    renderBookBar(toolbar, state, {
      stop: () => void this.bookEntry(() => this.view.plugin.stopBookPipeline(path, { saved: true })),
      showSettings: () => void this.showBookSettings(),
      resume: () => void this.bookEntry(() => this.view.plugin.resumeBookPipeline(path)),
      restart: () => void this.startBookPipelineFromUi({ restart: true }),
      mapChanged: {
        replan: () => void this.startBookPipelineFromUi({ restart: true }),
        keep: () => void this.bookEntry(() => this.view.plugin.keepBookMap(path))
      },
      abandon: {
        asking: this.bookAbandonAsking === path,
        ask: () => this.askBookAbandon(path, true),
        cancel: () => this.askBookAbandon(path, false),
        confirm: () => {
          this.bookAbandonAsking = null;
          void this.bookEntry(async () => {
            await this.view.plugin.abandonBookPipeline(path);
            new Notice(t("ui.book_abandoned"));
          });
        }
      },
      fixAgain: {
        asking: this.bookFixAgainAsking === path,
        ask: () => this.askBookFixAgain(path, true),
        cancel: () => this.askBookFixAgain(path, false),
        confirm: () => {
          // A second press on the same card (before the repaint takes it away) starts nothing.
          if (this.bookFixAgainAsking !== path) return;
          this.bookFixAgainAsking = null;
          void this.bookEntry(() => this.view.plugin.fixBookAgain(path));
          if (!this.view.closed) this.view.render();
        }
      },
      addBudget: extra => void this.bookEntry(() => this.view.plugin.resumeBookPipeline(path, { addTokens: extra })),
      confirmGate1: () => void this.bookEntry(() => this.view.plugin.confirmBookGate1(path)),
      startTrial: () => void this.bookEntry(() => this.view.plugin.startBookTrial(path)),
      backToPlan: () => void this.bookEntry(() => this.view.plugin.backBookToPlan(path)),
      trackClock: (element, startedAt) => {
        element.setText(this.view.researchCtl.researchElapsedText(startedAt));
        this.view.researchCtl.trackResearchElapsed(element, startedAt);
      },
      openRoot: () => void this.openBookRoot(),
      share: () => void this.view.plugin.openShare(this.view),
      saveHtml: () => void this.view.plugin.openShare(this.view, true),
      openIssues: () => void this.openBookOpenIssues(),
      undoStructure: ids => void this.undoBookStructure(path, ids),
      ...(state.length ? { length: this.bookLengthControl() } : {}),
      ...(state.structureEdit ? { structureFold: this.bookStructureFold(map.id, state.structureEdit.key) } : {}),
      openArchived: archived => void this.openBookArchived(archived),
      ...(this.bookStructureUndo ? { structureUndo: this.bookStructureUndo } : {}),
      ...(rerunAsk ? { rerunAsk } : {}),
      ...this.bookPagesBar(path)
    });
  }
  /** The bar's "Book settings": the root topic's six settings as the run reads them (its own value, else the plan's decision), read-only. */
  async showBookSettings(): Promise<void> {
    const root = this.view.map?.nodes.find(node => !node.parentId);
    const run = this.view.map ? readBookPipeline(this.view.map) : undefined;
    try {
      if (!root) throw new Error("missing");
      const card = await this.view.plugin.readBookCardForChat(root.path);
      this.view.openMapModal(
        new BookSettingsViewModal(
          this.view.app,
          effectiveSettings(card.settings, parseBookPlanDecisions(card.raw)),
          card.sourceCheck ?? "summary",
          card.tokenLimit ?? null,
          // The run's own reading time (an older run has none: nothing is shown, and the old hint stays).
          run?.kind === "usable" ? run.data.lengthPlan?.minutes : undefined,
          // The run's own copy of the kind (an older run has none and reads as illustrated); no run, nothing shown.
          run?.kind === "usable" ? bookKindOf(run.data.kind) : undefined
        )
      );
    } catch {
      new Notice(t("ui.book_settings_view_failed"));
    }
  }
  /** What the bar and the card reruns remember in memory (the repaint rebuilds the DOM). */
  bookReview = new BookReviewMemory();
  /** The book's structure over the cards the run works on (the root is the preface); undefined without a single root. */
  /** The structure of the current run's cards, or undefined (no book run, an unreadable one, or no single root). */
  bookStructureNow(): BookStructure | undefined {
    if (!this.view.map || !this.hasBookPipeline()) return undefined;
    const read = readBookPipeline(this.view.map);
    return read.kind === "usable" ? this.bookStructureOf(effectiveOrder(read.data)) : undefined;
  }
  bookStructureOf(order: readonly string[]): BookStructure | undefined {
    const map = this.view.map;
    const root = map?.nodes.find(node => !node.parentId);
    if (!map || !root) return undefined;
    const parents = new Map(map.nodes.map(node => [node.id, node.parentId]));
    return bookStructure(order, id => parents.get(id), root.id);
  }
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
  /** After an undo: which of the remaining undo buttons takes the keyboard (the one at the place of the pressed row); -1 means "start writing". */
  bookStructureFocusAt = -1;
  /** The run whose map-changed choice already took the keyboard. */
  bookMapFocusedRun: string | null = null;
  applyBookBarFocus(): boolean {
    const focus = this.bookBarFocus;
    this.bookBarFocus = null;
    if (!focus || this.view.closed) return false;
    if (focus === "structure-undo") {
      const undos = Array.from(this.view.contentEl.querySelectorAll<HTMLElement>(".vam-book-structure-undo"));
      const next = undos[Math.min(this.bookStructureFocusAt, undos.length - 1)];
      (this.bookStructureFocusAt >= 0 && next
        ? next
        : this.view.contentEl.querySelector<HTMLElement>(".vam-book-confirm")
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
    const target = this.view.contentEl.querySelector<HTMLElement>(selector);
    target?.focus();
    return !!target;
  }
  /**
   * The chapters that still need a look at gate 2, in reading order: the count in the bar and the cycle of "next chapter to check".
   * The one place the bar decides this; today it is the proofreading rules over the loaded notes.
   */
  bookReviewCards(data: BookPipelineData): Gate2Card[] {
    const map = this.view.map;
    if (!map) return [];
    return reviewEntries({
      proofContext: { runId: data.runId, revisionOf: id => cardRevision(data, id) },
      order: effectiveOrder(data),
      inconsistencies: id => chapterInconsistencies(data, id),
      titleOf: id => this.view.notes.get(id)?.title ?? map.nodes.find(node => node.id === id)?.path ?? id,
      noteOf: id => this.view.notes.get(id)
    })
      .filter(entry => this.bookResolved.get(entry.card.id) !== entry.fp)
      .map(entry => entry.card);
  }
  /** Chapters whose review box is ticked for the attention they have now (fingerprint they were ticked for); the bar does not count them. */
  readonly bookResolved = new Map<string, string>();
  /** Whether the chapter's box is ticked for the attention it has now (its card then looks done on the map). */
  isBookCardResolved(id: string): boolean {
    const ticked = this.bookResolved.get(id);
    const read = ticked && this.view.map && this.hasBookPipeline() ? readBookPipeline(this.view.map) : undefined;
    if (read?.kind !== "usable" || !this.view.notes.get(id)) return false;
    const data = read.data;
    return reviewEntries({
      proofContext: { runId: data.runId, revisionOf: card => cardRevision(data, card) },
      order: [id],
      inconsistencies: card => chapterInconsistencies(data, card),
      titleOf: () => id,
      noteOf: card => this.view.notes.get(card)
    }).some(entry => entry.fp === ticked);
  }
  /** Resolutions run one after another (each reads the note and may write it). */
  bookNoteChain: Promise<void> = Promise.resolve();
  bookReviewEpoch = 0;

  /** The review's logical map session; ordinary paints and read-backs do not replace it. */
  bookReviewSession(): () => boolean {
    const epoch = this.bookReviewEpoch;
    const mapId = this.view.map?.id;
    // No path check: renaming or moving the open map keeps its review (a switch or delete already bumps the epoch).
    return () => !this.view.closed && this.bookReviewEpoch === epoch && this.view.map?.id === mapId;
  }

  dropBookReviewSession(): void {
    this.bookReviewEpoch++;
    for (const id of [...this.bookFoldTimers.keys()]) this.cancelBookFold(id);
    this.bookFoldDue.clear();
    this.bookResolved.clear();
    this.bookReview = new BookReviewMemory();
  }

  queueBookResolve(id: string): Promise<void> {
    const current = this.bookReviewSession();
    this.bookNoteChain = this.bookNoteChain
      .then(async () => {
        if (current()) await this.resolveBookNote(id);
      })
      .catch(() => undefined);
    return this.bookNoteChain;
  }
  /**
   * Reads one chapter's note and its box: a ticked box for the attention it has now resolves the chapter (the box folds at once; a
   * chapter whose only problem was the join with a neighbour confirms that join); otherwise the resolution is dropped.
   */
  async resolveBookNote(id: string): Promise<void> {
    const map = this.view.map;
    const mapPath = this.view.path;
    const current = this.bookReviewSession();
    if (!current() || !map || !mapPath) return;
    const read = readBookPipeline(map);
    if (read.kind !== "usable" || read.data.phase !== "gate2" || !effectiveOrder(read.data).includes(id)) return;
    const node = map.nodes.find(item => item.id === id);
    const file = node ? this.view.app.vault.getAbstractFileByPath(node.path) : null;
    if (!node || !(file instanceof TFile)) return;
    const text = await this.view.app.vault.read(file).catch(() => null);
    if (!current()) return;
    const note = await this.view.plugin.repo.readNote(node.path).catch(() => null);
    if (!current() || this.view.map !== map || text === null || !note) return;
    const entry = reviewEntries({
      proofContext: { runId: read.data.runId, revisionOf: other => cardRevision(read.data, other) },
      order: [id],
      inconsistencies: other => chapterInconsistencies(read.data, other),
      titleOf: () => note.title,
      noteOf: () => note
    })[0];
    const state = readReviewState(text);
    this.view.notes.set(id, note);
    // A hand-edited chapter's "rewrite" tick is a one-time command, not a resolution: it runs now, or waits in the box behind a running book.
    if (isRewriteAsked(state))
      void this.view.plugin.bookHandEdits.tick(mapPath, id).then(async () => {
        if (!current()) return;
        await this.rereadBookCard(id);
        if (current() && this.view.map === map) this.view.render();
      });
    if (!entry || !isReviewResolved(state, entry.fp)) {
      this.bookResolved.delete(id);
      this.cancelBookFold(id);
      // Unticked: the box asks its question again (it was titled "handled" or folded when it was ticked).
      if (entry && state && state.fp === entry.fp && (state.collapsed || state.handled))
        await this.view.plugin.bookCallouts.reopen(node.path);
      // Answered for an attention the chapter no longer has (a kept text edited since, say): the box is written again and asks.
      else if (entry && state && state.fp !== entry.fp && (state.collapsed || state.handled))
        await this.view.plugin.bookCallouts.reconcile(mapPath, this.view.bookMayCarryCallouts);
    } else if (state && !state.collapsed && !this.bookFoldDue.delete(id)) {
      // Just ticked: the count drops now, the box says "handled" and folds three seconds later (mockup ⑦-3), in either view mode.
      this.bookResolved.set(id, entry.fp);
      // "Keep my version" is recorded once, at the tick (the box still asks its question): a later save of the note never moves the kept
      // record to the new text.
      // The note writes are scoped to the note, not the view: a confirmed answer is written through even if the view moves on.
      if (state.accept && !state.handled) await this.keepBookAnswer(node.path, state, entry.problems);
      await this.view.plugin.bookCallouts.markHandled(node.path);
      if (current()) this.scheduleBookFold(id);
    } else {
      this.bookResolved.set(id, entry.fp);
      // "Keep my version" ticked while no view was there to see it (the box still asks its question): recorded now, once.
      if (state?.accept && !state.handled) await this.keepBookAnswer(node.path, state, entry.problems);
      if (state && !state.collapsed) await this.view.plugin.bookCallouts.collapse(node.path);
      if (entry.problems.every(problem => problem.kind === "seam")) {
        await this.view.plugin.confirmBookSeam(mapPath, id).catch(() => undefined);
        await this.view.plugin.bookCallouts.reconcile(mapPath, this.view.bookMayCarryCallouts);
        if (current()) await this.rereadBookCard(id);
      }
    }
    if (current() && this.view.map === map) this.view.render();
  }
  /**
   * The first answer of a box: "keep my version" records the text as kept; "accept as it is" (Primary decision, principle C3: the
   * reader's answer stands) records the program's own text the same way, so a whole-book rerun no longer rewrites it. A box that only
   * asks about a join is a join to confirm, not a text to keep.
   */
  async keepBookAnswer(path: string, state: ReviewState, problems: readonly ReviewProblem[]): Promise<void> {
    if (state.op) await this.view.plugin.bookHandEdits.keep(path);
    else if (!problems.every(problem => problem.kind === "seam")) await this.view.plugin.bookHandEdits.keep(path, true);
  }
  /** How long a ticked review box stays open under its "handled" title before it folds (mockup ⑦-3; tests shorten it). */
  bookFoldDelayMs = 3000;
  /** Ticked boxes waiting to fold, by card id. */
  readonly bookFoldTimers = new Map<string, () => void>();
  /** Cards whose wait is over: their next resolution folds the box (and confirms a join). */
  readonly bookFoldDue = new Set<string>();
  scheduleBookFold(id: string): void {
    if (this.bookFoldTimers.has(id)) return;
    const current = this.bookReviewSession();
    const timerWindow = this.view.contentEl.ownerDocument?.defaultView ?? window;
    const cancel = (): void => timerWindow.clearTimeout(handle);
    const handle = timerWindow.setTimeout(() => {
      if (this.bookFoldTimers.get(id) !== cancel) return;
      this.bookFoldTimers.delete(id);
      if (!current()) return;
      this.bookFoldDue.add(id);
      void this.queueBookResolve(id);
    }, this.bookFoldDelayMs);
    this.bookFoldTimers.set(id, cancel);
  }
  cancelBookFold(id: string): void {
    const cancel = this.bookFoldTimers.get(id);
    this.bookFoldTimers.delete(id);
    cancel?.();
    this.bookFoldDue.delete(id);
  }
  /** A save of a chapter note of the open book: its box may have been ticked or unticked. */
  onBookNoteModified(path: string): void {
    this.refreshBookOwnerLength(path);
    const read = this.view.map ? readBookPipeline(this.view.map) : null;
    if (!read || read.kind !== "usable" || read.data.phase !== "gate2") return;
    const id = this.view.map?.nodes.find(node => node.path === path)?.id;
    if (id && effectiveOrder(read.data).includes(id)) void this.queueBookResolve(id);
  }
  /** After a map opens: its notes are aligned with its run (stale boxes of an earlier run removed, old runs drawn), then ticked boxes are read. */
  async reconcileBookNotes(path: string, isCurrent: () => boolean): Promise<void> {
    try {
      // A finished book whose rerun was cut short (the plugin was unloaded) is closed first, so the boxes below follow the repaired state.
      await this.view.plugin.bookPipelineRuns?.repairFinished(path).catch(() => undefined);
      await this.view.plugin.bookPipelineRuns?.migrateCovers(path).catch(() => undefined);
      await this.view.plugin.bookCallouts.reconcile(path, this.view.bookMayCarryCallouts);
      if (this.view.closed || !isCurrent() || !this.view.map) return;
      const read = readBookPipeline(this.view.map);
      if (read.kind !== "usable" || read.data.phase !== "gate2") return;
      // A rewrite queued in a box before the map was closed runs now when nothing is running.
      void this.view.plugin.bookHandEdits.drain(path);
      for (const card of this.bookReviewCards(read.data)) {
        if (!isCurrent() || this.view.closed) return;
        await this.queueBookResolve(card.id);
      }
    } catch {
      // Fire and forget from the map opening: the aligner logs its own failures, and nothing here may break the map.
    }
  }
  /** The map whose bar shows the "give up this book" confirmation card (in-page; never window.confirm). */
  bookAbandonAsking: string | null = null;
  askBookAbandon(path: string, asking: boolean): void {
    this.bookAbandonAsking = asking ? path : null;
    // The two in-bar cards are never open together.
    if (asking) this.bookFixAgainAsking = null;
    if (!this.view.closed) this.view.render();
  }
  /** The map whose bar shows the "fix again" confirmation card. Cancel and Escape hand the keyboard back to the button that opened it. */
  bookFixAgainAsking: string | null = null;
  askBookFixAgain(path: string, asking: boolean): void {
    this.bookFixAgainAsking = asking ? path : null;
    if (asking) this.bookAbandonAsking = null;
    this.bookBarFocus = asking ? "again-cancel" : "again-opener";
    if (!this.view.closed) this.view.render();
  }
  /** The lists, labels and save of the four model dropdowns (the start card and the trial screen share them with the settings page). */
  bookModelChoice(): Omit<BookModelChoiceInput, "models"> {
    return {
      options: () => this.view.plugin.availableModels(),
      label: model => this.view.plugin.modelLabel(model),
      // The picks are the same settings as the settings page; they apply from this run on.
      onChange: (key, model) => {
        this.view.plugin.settings[key] = model;
        void this.view.plugin.saveSettings();
      }
    };
  }
  /** "Read this book": opens the root note (the preface) in a tab. */
  async openBookRoot(): Promise<void> {
    const root = this.view.map?.nodes.find(node => !node.parentId);
    const file = root ? this.view.app.vault.getAbstractFileByPath(root.path) : null;
    if (!(file instanceof TFile)) {
      new Notice(t("ui.the_file_was_moved_or_deleted_you_can_remove_this_node_from"));
      return;
    }
    try {
      await this.view.app.workspace.getLeaf("tab").openFile(file);
    } catch (error) {
      new Notice(error instanceof Error ? error.message : String(error));
    }
  }
  /** "See what is still open": opens the book's closing page (the marked file named "Still open" in the book's folder). */
  async openBookOpenIssues(): Promise<void> {
    const root = this.view.map?.nodes.find(node => !node.parentId);
    const folder = root?.path.includes("/") ? root.path.slice(0, root.path.lastIndexOf("/")) : "";
    for (let copy = 1; copy <= 20; copy++) {
      for (const language of ["zh-TW", "en"] as const) {
        const name = openIssuesFileName(language, copy);
        const file = this.view.app.vault.getAbstractFileByPath(folder ? `${folder}/${name}` : name);
        if (!(file instanceof TFile)) continue;
        const text = await this.view.app.vault.read(file).catch(() => "");
        if (!isOpenIssuesNote(text)) continue;
        try {
          await this.view.app.workspace.getLeaf("tab").openFile(file);
        } catch (error) {
          new Notice(error instanceof Error ? error.message : String(error));
        }
        return;
      }
    }
    new Notice(t("ui.book_bar_open_issues_missing"));
  }
  /** A parked (archived) note opens in a tab. */
  async openBookArchived(path: string): Promise<void> {
    const file = this.view.app.vault.getAbstractFileByPath(path);
    if (!(file instanceof TFile)) {
      new Notice(t("ui.the_file_was_moved_or_deleted_you_can_remove_this_node_from"));
      return;
    }
    try {
      await this.view.app.workspace.getLeaf("tab").openFile(file);
    } catch (error) {
      new Notice(error instanceof Error ? error.message : String(error));
    }
  }
  /** The structure list's fold (memory only: every open of the view starts folded). */
  bookStructureFold(mapId: string, key: string): { expanded: boolean; toggle: () => void } {
    const id = `${mapId}\n${key}`;
    return {
      expanded: this.bookStructureExpanded === id,
      toggle: () => {
        this.bookStructureExpanded = this.bookStructureExpanded === id ? null : id;
        this.bookBarFocus = "structure-toggle";
        if (!this.view.closed) this.view.render();
      }
    };
  }
  /**
   * The plan gate's length numbers: `lengthSummary` of the saved run with the map's parents and the owner's own chapter length (read from
   * the root note once per run and round; until it is read the block is not drawn, so a number is never shown that the run would not use).
   */
  bookLengthSummaryFor(data: BookPipelineData): LengthSummary | undefined {
    const map = this.view.map;
    const root = map?.nodes.find(node => !node.parentId);
    if (!map || !root || !data.lengthPlan || data.phase !== "gate1" || !data.planReview) return undefined;
    const key = `${this.view.path}|${root.path}|${data.runId}|${data.lengthPlan.round}`;
    if (this.bookOwnerLength?.key !== key) {
      if (this.bookOwnerLengthLoading !== key) this.loadBookOwnerLength(key, root.path);
      return undefined;
    }
    const parents = new Map(map.nodes.map(node => [node.id, node.parentId]));
    return lengthSummary(data, id => parents.get(id), this.bookOwnerLength.value);
  }
  /**
   * Reads the owner's chapter length from the root note and draws again when it arrives. A failed read still lets the block be drawn
   * (without the owner's limit). A newer read (`bookOwnerLengthGen`) or a dropped cache makes an older answer void.
   */
  loadBookOwnerLength(key: string, rootPath: string): void {
    const gen = ++this.bookOwnerLengthGen;
    this.bookOwnerLengthLoading = key;
    const settle = (value: string | undefined): void => {
      if (gen === this.bookOwnerLengthGen) this.bookOwnerLength = { key, value };
    };
    void this.view.plugin
      .readBookCardForChat(rootPath)
      .then(card => settle(effectiveSettings(card.settings, parseBookPlanDecisions(card.raw)).length))
      .catch(() => settle(undefined))
      .finally(() => {
        if (gen !== this.bookOwnerLengthGen) return;
        this.bookOwnerLengthLoading = null;
        if (!this.view.closed) this.view.render();
      });
  }
  /** The map or the run it was read for is gone: the next draw reads again. */
  dropBookOwnerLength(): void {
    this.bookOwnerLengthGen++;
    this.bookOwnerLength = null;
    this.bookOwnerLengthLoading = null;
  }
  /** The root note was saved: the owner's chapter length may have changed. The old number stays on screen until the new one is read. */
  refreshBookOwnerLength(path: string): void {
    const key = this.bookOwnerLengthLoading ?? this.bookOwnerLength?.key;
    const root = this.view.map?.nodes.find(node => !node.parentId);
    if (key !== undefined && root?.path === path) this.loadBookOwnerLength(key, path);
  }
  bookOwnerLength: { key: string; value: string | undefined } | null = null;
  bookOwnerLengthLoading: string | null = null;
  bookOwnerLengthGen = 0;
  /** The length block's fold (memory only: every open starts folded). */
  bookLengthExpanded = false;
  bookLengthControl(): NonNullable<BookBarActions["length"]> {
    return {
      expanded: this.bookLengthExpanded,
      toggle: () => {
        this.bookLengthExpanded = !this.bookLengthExpanded;
        this.bookBarFocus = "length-toggle";
        if (!this.view.closed) this.view.render();
      }
    };
  }
  /** The structure list opened with "show" (memory only: every open of the view starts folded). */
  bookStructureExpanded: string | null = null;
  /** The structure list's undo: the buttons wait while it runs; a failure leaves one line (the runner has put the map back as it was). */
  bookStructureUndo: "busy" | "failed" | undefined;
  async undoBookStructure(path: string, ids: string[] | "all"): Promise<void> {
    if (this.bookStructureUndo === "busy") return;
    const buttons = Array.from(
      this.view.contentEl.querySelectorAll<HTMLElement>(".vam-book-structure-row, .vam-book-length-row")
    );
    // The keyboard goes to the undo button now at the pressed row's place (the next one), or to "start writing" when none is left.
    this.bookStructureFocusAt =
      ids === "all"
        ? -1
        : buttons.filter(r => !r.classList.contains("is-undone")).findIndex(r => ids.includes(r.dataset.op ?? ""));
    this.bookStructureUndo = "busy";
    this.view.render();
    let failed = false;
    try {
      await this.view.plugin.undoBookStructure(path, ids);
    } catch (error) {
      failed = true;
      new Notice(this.view.structureUndoRefusalText(error));
    }
    this.bookStructureUndo = failed ? "failed" : undefined;
    if (!this.view.closed) {
      this.bookBarFocus = "structure-undo";
      this.view.render();
    }
  }
  /** After a replan or rerun: this card's note is read again so the panel shows the new plan without waiting for the repaint. */
  async rereadBookCard(id: string): Promise<void> {
    const current = this.bookReviewSession();
    const node = this.view.map?.nodes.find(item => item.id === id);
    if (!node || !current()) return;
    const note = await this.view.plugin.repo.readNote(node.path).catch(() => null);
    if (note && current() && this.view.map?.nodes.find(item => item.id === id)?.path === node.path)
      this.view.notes.set(id, note);
  }
  /** Runs a runner entry (these resolve when the drive ends, except confirmGate1: once writing has begun); a refusal becomes a notice, and the map repaints either way. */
  bookEntry(entry: () => Promise<void>): Promise<void> {
    return runBookEntry(entry, message => new Notice(message)).finally(() => {
      if (!this.view.closed) this.view.render();
    });
  }
  /** A book made by the retired v2 engine (isV2Book): the old engine never writes to it until it is given up (every start goes through startBookPipelineFromUi). */
  isV2BookMap(): boolean {
    return (
      !!this.view.map &&
      !!this.view.path &&
      isV2Book(this.view.map, !!this.view.app.vault?.getAbstractFileByPath(v2BookSidecarPath(this.view.path)))
    );
  }
  /** The toolbar button and the command: start a picture-book run on this map. */
  async startBookPipelineFromUi(
    options: { restart?: boolean; prefill?: { reader?: string; minutes: number } } = {}
  ): Promise<void> {
    const map = this.view.map;
    if (!this.view.path || !map) return;
    if (this.isV2BookMap()) {
      new Notice(t("ui.book_v2_notice"));
      return;
    }
    const path = this.view.path;
    const roots = map.nodes.filter(node => !node.parentId);
    // A map with a run still going (or one that cannot be read) has nothing to confirm: the entry answers with its own sentence.
    // So does a map without exactly one root topic: the card would only lead to the same refusal.
    const existing = readBookPipeline(map);
    // A restart is only for a run that is stopped (any phase before done): the card opens, and confirming replaces that run.
    const restart = options.restart === true && existing.kind === "usable" && existing.data.status === "stopped";
    const startable =
      existing.kind === "absent" || (existing.kind === "usable" && existing.data.phase === "done") || restart;
    // A root alone (no chapter cards) gets the runner's plain refusal instead of a card that could only lead to it.
    if (!startable || roots.length !== 1 || map.nodes.length < 2)
      return this.bookEntry(() => this.view.plugin.startBookPipeline(path));
    if (this.view.bookStartModal?.isShown) return;
    const root = roots.length === 1 ? roots[0] : undefined;
    const rootNote = root ? await this.view.plugin.repo.readNote(root.path).catch(() => null) : null;
    if (this.view.closed || this.view.bookStartModal?.isShown) return;
    const settings = this.view.plugin.settings;
    // The grey suggestions: one call on the picture model, dropped when the card closes (Start, Cancel, view closed) or after 20 s.
    const suggesting = new AbortController();
    const suggestTimer = window.setTimeout(() => suggesting.abort(), BOOK_SUGGEST_TIMEOUT_MS);
    // A chapter not loaded into the view is named by its file name, so a deleted chapter of the same name is not reported as gone.
    const chapterTitles = new Map(
      map.nodes.map(node => [
        node.id,
        this.view.notes.get(node.id)?.title ?? (node.path.split("/").pop() ?? "").replace(/\.md$/, "")
      ])
    );
    const startOrder = bookReadingOrder(map);
    const parentIds = new Map(map.nodes.map(node => [node.id, node.parentId]));
    const startStructure = bookStructure(startOrder, id => parentIds.get(id), root?.id ?? "");
    const modal = new BookStartModal(this.view.app, {
      cards: startOrder.length,
      trialCards: startStructure.trialOf().length,
      structure: {
        chapters: startStructure.chapters.length,
        sections: startStructure.chapters.reduce((sum, id) => sum + startStructure.sectionsOf(id).length, 0)
      },
      models: {
        plan: settings.bookPlanModel,
        write: settings.bookWriteModel,
        images: settings.bookImageModel,
        proof: settings.bookProofModel
      },
      // Nothing is saved while the card is open: Start saves the picks (see onStart).
      modelChoice: { ...this.bookModelChoice(), onChange: () => undefined },
      settings: rootNote?.bookSettings ?? {},
      sourceCheck: rootNote?.bookSourceCheck ?? "summary",
      tokenLimit: rootNote?.bookTokenLimit,
      ...(rootNote?.bookReadingMinutes !== undefined ? { readingMinutes: rootNote.bookReadingMinutes } : {}),
      ...(rootNote?.bookKind ? { kind: rootNote.bookKind } : {}),
      ...(options.prefill ? { prefill: options.prefill } : {}),
      unit: unitForLanguage(selectionOutputLanguage(settings.language, "")),
      deletedChapterTitles: deletedChapterTitles(
        existing.kind === "usable" ? existing.data.chapters : undefined,
        chapterTitles
      ),
      chapterTitles: [...chapterTitles.values()],
      onClose: () => {
        window.clearTimeout(suggestTimer);
        suggesting.abort();
      },
      onStart: (patch, picked, sourceCheck, tokenLimit, minutes, kind) => {
        void this.bookEntry(async () => {
          // A chat chain holding the map refuses before anything is written.
          if (this.bookPipelineBlocked()) throw new BookPipelineRunError("blocked");
          // The models picked in the card are saved only now (a Cancel leaves the settings as they were).
          const keys = {
            plan: "bookPlanModel",
            write: "bookWriteModel",
            images: "bookImageModel",
            proof: "bookProofModel"
          } as const;
          let modelsChanged = false;
          for (const step of Object.keys(keys) as (keyof typeof keys)[])
            if (picked[step] && this.view.plugin.settings[keys[step]] !== picked[step]) {
              this.view.plugin.settings[keys[step]] = picked[step];
              modelsChanged = true;
            }
          if (modelsChanged) await this.view.plugin.saveSettings();
          // Only the fields the owner changed are written, and only to the root topic; an empty field is left for the global plan.
          if (root && Object.keys(patch).length) await this.view.plugin.repo.writeBookSettings(root.path, patch);
          // The source check is stored on the root only when it changed (summary removes the key).
          if (root && sourceCheck !== (rootNote?.bookSourceCheck ?? "summary"))
            await this.view.plugin.repo.writeBookSourceCheck(root.path, sourceCheck);
          // The token limit is stored on the root only when it changed (automatic removes the key).
          if (root && tokenLimit !== rootNote?.bookTokenLimit)
            await this.view.plugin.repo.writeBookTokenLimit(root.path, tokenLimit);
          // The reading time is saved before the run starts: the runner reads it from the root and keeps it with the run. A failed write
          // throws here, so the run never starts with another length.
          if (root && minutes !== rootNote?.bookReadingMinutes)
            await this.view.plugin.repo.writeBookReadingMinutes(root.path, minutes);
          // The kind of book is saved the same way (illustrated removes the key), still before the run reads it.
          if (root && kind !== bookKindOf(rootNote?.bookKind))
            await this.view.plugin.repo.writeBookKind(root.path, kind);
          await this.view.plugin.startBookPipeline(path, restart ? { restart: true } : undefined);
        });
      }
    });
    const suggestCall = !!root && BOOK_SETTING_FIELDS.some(field => !rootNote?.bookSettings?.[field]?.trim());
    if (root && suggestCall) {
      const children = map.nodes.filter(node => node.parentId === root.id).slice(0, 40);
      const request = (async (): Promise<BookSettings> => {
        const chapters = (
          await Promise.all(
            children.map(node =>
              this.view.plugin.repo.readNote(node.path).then(
                note => note.title,
                () => ""
              )
            )
          )
        ).filter(Boolean);
        return this.view.plugin.suggestBookSettings(
          { mapPath: path, title: rootNote?.title ?? "", summary: rootNote?.summary ?? "", chapters },
          suggesting.signal
        );
      })();
      const dropped = new Promise<never>((_, reject) =>
        suggesting.signal.addEventListener("abort", () => reject(new Error("suggestion dropped")), { once: true })
      );
      // Failed, timed out or late: the fields stay blank and the card starts as usual.
      void Promise.race([request, dropped]).then(
        found => modal.setSuggestions(found),
        () => modal.setSuggestions(null)
      );
      request.catch(() => undefined);
    }
    this.view.bookStartModal = modal;
    this.view.openMapModal(modal);
    // No call is made (every field filled, or no root): the "thinking up suggestions" line must not stay.
    if (!suggestCall) modal.setSuggestions(null);
  }
  /** True while a conversation chain or a multi-select research holds this map: a picture-book run must not start or write then. */
  bookPipelineBlocked(): boolean {
    return (
      (!!this.view.chatChainRunner?.current && !this.view.bookStructureOwn) ||
      this.bookPlanApplying ||
      this.view.plugin.expansionBatches.get(this.view.researchCtl.multiResearchKey())?.status === "running" ||
      (!!this.view.path && this.view.plugin.argumentRuns.isRunning(this.view.path))
    );
  }
  /** The picture-book author step: one card's single-card research (rewrite, no charts), mapped to the runner's outcomes. */
  async runBookAuthor(input: AuthorInput): Promise<AuthorOutcome> {
    const node = this.view.map?.nodes.find(item => item.id === input.nodeId);
    if (!node || node.path !== input.path) return { outcome: "failed", reason: "missing" };
    let written = false;
    let exhausted = false;
    let discarded = false;
    const choices: TaskOptions = {
      rewrite: true,
      runOnce: { model: input.model, reasoning: input.reasoning },
      researchMode: "research",
      researchDepth: "normal",
      visualMode: "off",
      requirements:
        (input.requirements ??
          (input.instruction
            ? `${bookAuthorRequirements(input.settings, input.slots, input.chapters, input.group, input.kind)}\n\n${input.instruction}`
            : bookAuthorRequirements(input.settings, input.slots, input.chapters, input.group, input.kind))) +
        (input.sourceCheck === "open" ? `\n\n${BOOK_OPEN_SOURCES_RULE}` : ""),
      outputLanguage: input.language
    };
    this.view.bookAuthoring.set(node.path, Date.now());
    try {
      await this.view.researchCtl.researchChild(
        node,
        input.signal,
        () => undefined,
        choices,
        false,
        () => {
          written = true;
        },
        undefined,
        undefined,
        {
          pipeline: {
            authorize: input.authorize,
            finalize: input.finalize,
            ...(input.refusal ? { refusal: input.refusal } : {}),
            ...(input.keepSummary ? { keepSummary: true } : {}),
            ...(input.inPlace ? { keepStatusOnFailure: true } : {}),
            onBudgetExhausted: () => {
              exhausted = true;
            },
            onDiscarded: () => {
              discarded = true;
            }
          },
          request: {
            admission: input.admission,
            noContentLog: true,
            sourceCheck: input.sourceCheck ?? "summary",
            bookPictures: true,
            ...(input.inPlace ? { searchOptional: true } : {})
          },
          template: "book-chapter"
        }
      );
    } catch {
      // The outcome comes from the flags above and the signal; the error text is never inspected.
    } finally {
      this.view.bookAuthoring.delete(node.path);
    }
    if (exhausted) return { outcome: "budget-exhausted" };
    if (written) return { outcome: "written" };
    if (input.signal.aborted) return { outcome: "cancelled" };
    if (discarded) return { outcome: "discarded" };
    return { outcome: "failed", reason: "author_failed" };
  }
  /** Byte-exact backup of a card's text before the pipeline rewrites it (never overwrites an earlier backup). */
  async bookBackupNote(path: string, content: string): Promise<{ ok: true; path: string } | { ok: false }> {
    return (await this.view.writebackHooks().backupNote?.(path, content)) ?? { ok: false };
  }
  /** The action is off because a picture-book run owns the map: the bar and its More leave such an action out. */
  offForBook(availability: CardAvailability): boolean {
    return !availability.ok && availability.reasonKey === CARD_ACTION_REASONS.bookLock;
  }
}
