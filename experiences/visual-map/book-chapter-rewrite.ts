import { Menu, Notice, TFile, type App } from "obsidian";
import { integrityFp, integrityFpRaw, mayRewriteRaw } from "../../core/book-pipeline/body-integrity";
import { bookScopeRoot } from "../../core/book-tree";
import { effectiveOrder, readBookPipeline, type BookRole } from "../../core/book-pipeline/model";
import type { BookStructure } from "../../core/book-pipeline/structure";
import { t } from "../../i18n";
import type VisualAgentMapPlugin from "../../main";
import type { MapNode } from "../../map-model";
import type { BookChapterReview } from "./book-chapter-review";
import { bookRerunMenuReason, chapterPagesOf, chapterPagesPlan } from "./book-pipeline-rerun";
import { refusedWithoutWeb } from "./web-switch";
import type { BookBarActions } from "./book-pipeline-ui";
import { RewriteUndo } from "./book-rewrite-undo";
import type { MapSession } from "./session/map-session";
import { keepSubmenuBeside } from "./submenu-beside";
import { cardVault } from "../../core/card-vault";

export type BookRewriteFocus = "pages-go" | "rerun-go" | "rerun-opener";

export interface BookChapterRewriteHost {
  app: App;
  plugin: Pick<
    VisualAgentMapPlugin,
    "repo" | "settings" | "getBookPipelineProgress" | "stopBookPipeline" | "rewriteBookChapterPages"
  >;
  session: MapSession;
  review: BookChapterReview;
  closed(): boolean;
  render(): void;
  hasBookPipeline(): boolean;
  /** The book's chapters and sections in reading order; undefined when the map has no root. */
  structureOf(order: readonly string[]): BookStructure | undefined;
  /** True while something else on this map stops a rewrite (a chat, a plan being applied, research). */
  blocked(): boolean;
  /** Runs a runner entry: a refusal becomes a notice and the map repaints. */
  entry(run: () => Promise<void>): Promise<void>;
  /** Reads one card's note again into the session. */
  rereadCard(id: string): Promise<void>;
  /** Where the bar puts the keyboard after its next paint. */
  barFocus(): string | null;
  focusBar(key: BookRewriteFocus): void;
}

/**
 * How the rewrite of the chapter pages ended: the pages written (`done`; with `undo` they go back in one step, else it says where the old ones are) and
 * the ones that kept their text (`failed`, their names). `stopped` null: an error ended it, and only written pages are worth a word.
 */
export function pagesEnded(
  done: number,
  stopped: boolean | null,
  failed: string,
  skipText: string,
  undo = false
): string {
  const end = t("ui.sentence_end");
  if (stopped === null && !done) return "";
  return [
    stopped ? t("ui.book_pages_stopped", done) + end : done ? t("ui.book_pages_done", done) + skipText + end : "",
    done ? t(undo ? "ui.book_pages_undo" : "ui.book_pages_old") : "",
    failed ? t("ui.book_pages_failed_0_1", failed, t("ui.book_card_menu_rerun")) : ""
  ]
    .filter(Boolean)
    .join(" ");
}

/**
 * Rewriting a book's chapters and choosing their roles: the card menu's "Picture book" rows and the bar's two questions (rewrite
 * the chapter pages; overwrite your edits). It holds its own asks and the running page count.
 */
export class BookChapterRewrite {
  constructor(private readonly host: BookChapterRewriteHost) {}

  /** "Picture book ▸": rewrite this chapter and the chapter role, only for a card that is a chapter of this map's book. */
  addMenu(menu: Menu, node: MapNode): void {
    const why = this.why(node);
    const choices = this.roleChoices(node);
    if (why === undefined && !choices) return;
    menu.addSeparator();
    let sub: Menu | undefined;
    menu.addItem(item => {
      item.setTitle(t("ui.book_card_menu")).setIcon("book-open");
      sub = (item as unknown as { setSubmenu?: () => Menu }).setSubmenu?.();
      if (sub) keepSubmenuBeside(sub, menu);
    });
    const target = sub ?? menu;
    this.addRerunItem(target, node, why, menu);
    this.addPagesItem(target, node, menu);
    this.addRoleItem(target, node, choices);
  }
  /** The book root's chapter pages (chapters that have sections), or undefined when this card is not the root of a usable book at gate 2 or done. */
  pagesOf(node: MapNode): { id: string; number: number; path: string }[] | undefined {
    const path = this.host.session.path;
    const map = this.host.session.map;
    const root = map ? bookScopeRoot(map) : undefined;
    if (!path || !map || !root || node.id !== root.id || !this.host.hasBookPipeline()) return undefined;
    const read = readBookPipeline(map);
    if (read.kind !== "usable") return undefined;
    const phase = this.host.plugin.getBookPipelineProgress(path)?.phase ?? read.data.phase;
    if (phase !== "gate2" && phase !== "done") return undefined;
    const structure = this.host.structureOf(effectiveOrder(read.data));
    if (!structure) return undefined;
    const found = chapterPagesOf(structure).flatMap(page => {
      const card = map.nodes.find(item => item.id === page.id);
      return card ? [{ ...page, path: card.path }] : [];
    });
    return found.length ? found : undefined;
  }
  /** Closes the whole menu, then runs the action: a bar that takes the keyboard while the menu is still open loses it back to the card when the menu hides. */
  private afterMenuClosed(root: Menu | undefined, action: () => void): void {
    root?.hide();
    window.setTimeout(action, 0);
  }
  /** "Rewrite chapter pages (keep sections)": only on the root card; greyed with the reason while the book or another rerun is busy. */
  private addPagesItem(menu: Menu, node: MapNode, root?: Menu): void {
    const pages = this.pagesOf(node);
    const path = this.host.session.path;
    if (!pages || !path) return;
    const progress = this.host.plugin.getBookPipelineProgress(path);
    const reason = bookRerunMenuReason({
      nodeId: node.id,
      rerunNodeId: progress?.rerun?.nodeId,
      active: !!progress?.active || !!this.pagesRun,
      busyCards: progress?.busyCards ?? [],
      blocked: this.host.blocked()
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
        .onClick(() => this.afterMenuClosed(root, () => this.askPages(node)))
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
  private pagesAsk: {
    path: string;
    rewrite: { id: string; fp: string; number: number }[];
    skipped: number[];
    calls: number;
  } | null = null;
  /** In memory only: a chapter-pages rewrite is running (page index of the total); the bar shows it with Stop. */
  private pagesRun: { path: string; index: number; total: number } | null = null;
  askPages(node: MapNode): void {
    const path = this.host.session.path;
    const pages = this.pagesOf(node);
    if (!path || !pages) return;
    void this.host.entry(async () => {
      const read = await Promise.all(
        pages.map(async page => {
          const file = this.host.app.vault.getAbstractFileByPath(page.path);
          const raw =
            file instanceof TFile
              ? await cardVault(this.host.app)
                  .read(file)
                  .catch(() => null)
              : null;
          return { ...page, raw };
        })
      );
      // A page that cannot be read is left out (it is not rewritten blind).
      const readable = read.flatMap(page => (page.raw === null ? [] : [{ ...page, raw: page.raw }]));
      const plan = chapterPagesPlan(
        readable,
        // A page holding the reader's own notes is skipped and named in the question, like one the reader edited.
        raw => mayRewriteRaw(raw, { rerun: true, holdNotes: true })
      );
      this.pagesAsk = {
        path,
        rewrite: plan.rewrite.map(page => ({ id: page.id, fp: integrityFpRaw(page.raw), number: page.number })),
        skipped: plan.skipped.map(page => page.number),
        calls: plan.calls
      };
      this.host.focusBar("pages-go");
    });
  }
  private pagesLabels(numbers: readonly number[]): string {
    return numbers.map(number => t("ui.book_pages_label", number)).join(t("ui.book_pages_sep"));
  }
  /** The bar's pieces for this feature: the question (or the running line). An ask of another map is dropped. */
  pagesBar(path: string): Pick<BookBarActions, "pagesAsk" | "pagesRun"> {
    const run = this.pagesRun;
    if (run && run.path === path)
      return {
        pagesRun: {
          text: t("ui.book_pages_progress", run.index - 1, run.total),
          stop: () => void this.host.entry(() => this.host.plugin.stopBookPipeline(path, { saved: true }))
        }
      };
    const ask = this.pagesAsk;
    if (!ask) return {};
    if (ask.path !== path) {
      this.pagesAsk = null;
      return {};
    }
    const close = (): void => {
      this.pagesAsk = null;
      if (!this.host.closed()) this.host.render();
    };
    const skipText = ask.skipped.length ? t("ui.book_pages_ask_skip", this.pagesLabels(ask.skipped)) : "";
    if (!ask.rewrite.length)
      return { pagesAsk: { text: t("ui.book_pages_none"), none: true, cancel: close, confirm: close, focus: true } };
    const numbers = ask.rewrite.map(page => page.number);
    return {
      pagesAsk: {
        text:
          t("ui.book_pages_ask", ask.rewrite.length, this.pagesLabels(numbers), ask.calls) +
          (skipText ? " " + skipText : ""),
        none: false,
        cancel: close,
        confirm: () => {
          this.pagesAsk = null;
          this.runPages(path, ask.rewrite, ask.skipped);
        },
        focus: this.host.barFocus() === "pages-go"
      }
    };
  }
  private async pageRaw(path: string | undefined): Promise<string | null> {
    const file = path ? this.host.app.vault.getAbstractFileByPath(path) : null;
    return file instanceof TFile
      ? await cardVault(this.host.app)
          .read(file)
          .catch(() => null)
      : null;
  }
  /** Rewrites the chapter pages one by one (each page: the usual rerun with backup, then its read-through); a page whose text changed since the question is dropped. */
  private runPages(
    path: string,
    rewrite: readonly { id: string; fp: string; number: number }[],
    skipped: readonly number[]
  ): void {
    void this.host.entry(async () => {
      const ids: string[] = [];
      const paths: Array<string | undefined> = [];
      for (const page of rewrite) {
        const notePath = this.host.session.map?.nodes.find(item => item.id === page.id)?.path;
        const raw = await this.pageRaw(notePath);
        // The text changed since the question: it expires, nothing is rewritten.
        if (raw === null || integrityFpRaw(raw) !== page.fp) {
          new Notice(t("ui.book_pages_changed"));
          return;
        }
        ids.push(page.id);
        // Kept: another map may be open when the run ends.
        paths.push(notePath);
      }
      const current = this.host.review.session();
      this.pagesRun = { path, index: 1, total: ids.length };
      this.host.render();
      let reached = 0;
      const undos: RewriteUndo[] = [];
      for (const [at, id] of ids.entries()) {
        const undo = await this.host.review.undoOf(path, { id, path: paths[at] ?? "" });
        if (undo) undos.push(undo);
      }
      // By the text now in the notes: a page whose AI steps all failed ends its rerun too, with the old text.
      const ended = async (stopped: boolean | null): Promise<string> => {
        const same: number[] = [];
        let done = 0;
        for (const [at, page] of rewrite.slice(0, reached).entries()) {
          const raw = await this.pageRaw(paths[at]);
          if (raw !== null && integrityFpRaw(raw) !== page.fp) done++;
          else same.push(page.number);
        }
        const skipText = skipped.length ? t("ui.book_pages_done_skip", this.pagesLabels(skipped)) : "";
        const step = await RewriteUndo.endAll(undos, t("ui.book_pages_menu")).catch(() => undefined);
        // Another map is open: its history is not the place for this step.
        const undo = !!step && current();
        if (step && undo) this.host.session.history.push(step);
        return pagesEnded(done, stopped, stopped ? "" : this.pagesLabels(same), skipText, undo);
      };
      try {
        const result = await this.host.plugin.rewriteBookChapterPages(path, ids, index => {
          reached = index;
          if (this.pagesRun) this.pagesRun.index = index;
          if (!this.host.closed()) this.host.render();
        });
        new Notice(await ended(result.stopped), 12000);
      } catch (error) {
        // The error is told on its own; the pages written before it too.
        const said = await ended(null);
        if (said) new Notice(said, 12000);
        throw error;
      } finally {
        this.pagesRun = null;
        if (current()) {
          for (const id of ids) await this.host.rereadCard(id);
        }
      }
    });
  }
  /** Why this card's "rerun this card" (menu item and card button) cannot be used now: "" when it can; undefined when the map offers no rerun. */
  why(node: MapNode, gate2Only = false): string | undefined {
    const path = this.host.session.path;
    if (!this.host.session.map || !path || !this.host.hasBookPipeline()) return undefined;
    const progress = this.host.plugin.getBookPipelineProgress(path);
    // Asked for every card of a paint: a run known to be elsewhere needs no look at the saved book.
    if (gate2Only && progress && progress.phase !== "gate2") return undefined;
    const read = readBookPipeline(this.host.session.map);
    if (read.kind !== "usable") return undefined;
    // A card the owner added later is not in the book's order; the rerun would only fail with "missing".
    if (!effectiveOrder(read.data).includes(node.id)) return undefined;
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
      active: !!progress?.active || !!this.pagesRun,
      busyCards: progress?.busyCards ?? [],
      blocked: this.host.blocked()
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
  rerunFromNote(notePath: string): string | null {
    const node = this.host.session.map?.nodes.find(item => item.path === notePath);
    if (!node) return null;
    const why = this.why(node);
    if (why !== "") return why || t("ui.book_note_attention_cannot_now");
    this.rerun(node);
    return "";
  }
  /** The rerun both entries share. The same "same result" mark as the panel's button: the old one goes first, a new one only if nothing changed. */
  rerun(node: MapNode): void {
    const path = this.host.session.path;
    if (!path || refusedWithoutWeb(this.host.plugin.settings ?? {})) return;
    void this.host.entry(async () => {
      // A chapter the reader's hand has been on is not overwritten without a question (decision G): the bar asks once, bound to this text.
      const file = this.host.app.vault.getAbstractFileByPath(node.path);
      const raw =
        file instanceof TFile
          ? await cardVault(this.host.app)
              .read(file)
              .catch(() => null)
          : null;
      if (raw !== null) {
        // A kept text the program wrote itself ("accept as it is") holds no edits: the rerun is the reader's ask, no question.
        // The reader's own notes (==text==%%備註#n：…%%) are edits: the rewrite would drop them, so it asks (owner rule: keep what the reader wrote).
        if (!mayRewriteRaw(raw, { rerun: true, holdNotes: true })) {
          this.rerunAsk = { path, nodeId: node.id, fp: integrityFpRaw(raw) };
          this.host.focusBar("rerun-go");
          return;
        }
      }
      await this.host.review.rerun(path, node.id);
    });
  }
  /** The chapter whose card rerun is waiting for "overwrite your edits?"; bound to the text (integrity fingerprint) it asked about. */
  private rerunAsk: { path: string; nodeId: string; fp: string } | null = null;
  /** The bar's question for it; an ask whose text has changed (or whose map is not this one) is dropped, never answered. */
  rerunAskFor(path: string): BookBarActions["rerunAsk"] {
    const ask = this.rerunAsk;
    if (!ask) return undefined;
    const note = this.host.session.notes.get(ask.nodeId);
    if (ask.path !== path || (note && integrityFp(note.detail) !== ask.fp)) {
      this.rerunAsk = null;
      return undefined;
    }
    return {
      cancel: () => {
        this.rerunAsk = null;
        this.host.focusBar("rerun-opener");
        if (!this.host.closed()) this.host.render();
      },
      confirm: () => {
        this.rerunAsk = null;
        void this.host.entry(async () => {
          const node = this.host.session.map?.nodes.find(item => item.id === ask.nodeId);
          const file = node ? this.host.app.vault.getAbstractFileByPath(node.path) : null;
          const raw =
            file instanceof TFile
              ? await cardVault(this.host.app)
                  .read(file)
                  .catch(() => null)
              : null;
          // The text changed since the question: it expires, nothing is rewritten.
          if (raw === null || integrityFpRaw(raw) !== ask.fp) return;
          await this.host.review.rerun(path, ask.nodeId, { operation: crypto.randomUUID(), fingerprint: ask.fp });
        });
      },
      ...(this.host.barFocus() === "rerun-go" ? { focus: "go" as const } : {})
    };
  }
  /** "Rewrite this chapter" (plan, write, proof): only on a map with `bookPipeline` at gate 1, gate 2 or done. */
  private addRerunItem(menu: Menu, node: MapNode, why = this.why(node), root?: Menu): void {
    if (why === undefined) return;
    menu.addItem(item =>
      item
        .setTitle(t("ui.book_card_menu_rerun"))
        .setIcon("refresh-cw")
        .setDisabled(why !== "")
        .onClick(() => this.afterMenuClosed(root, () => this.rerun(node)))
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
  roleChoices(node: MapNode): { choice: BookRole | "ai"; label: string; checked: boolean }[] | undefined {
    const map = this.host.session.map;
    if (!map || !this.host.hasBookPipeline()) return undefined;
    const read = readBookPipeline(map);
    if (read.kind !== "usable" || !effectiveOrder(read.data).includes(node.id)) return undefined;
    const note = this.host.session.notes.get(node.id);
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
  private addRoleItem(menu: Menu, node: MapNode, choices = this.roleChoices(node)): void {
    if (!choices) return;
    const fill = (target: Menu): void => {
      for (const { choice, label, checked } of choices)
        target.addItem(item => {
          item.setTitle(label).onClick(() => void this.chooseRole(node, choice));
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
  private async chooseRole(node: MapNode, choice: BookRole | "ai"): Promise<void> {
    const path = this.host.session.path;
    try {
      const outcome = await this.host.plugin.repo.writeBookRoleChoice(node.path, choice);
      if (outcome === "discarded") throw new Error("discarded");
      const running = !!path && !!this.host.plugin.getBookPipelineProgress(path)?.active;
      const first =
        choice === "ai" ? t("ui.book_role_ai_set") : t("ui.book_role_set_0", t(`ui.book_role_${choice}` as const));
      new Notice(running ? `${first}\n${t("ui.book_role_running_suffix")}` : first);
    } catch {
      new Notice(t("ui.book_role_failed"));
    }
    await this.host.rereadCard(node.id);
    if (!this.host.closed()) this.host.render();
  }
}
