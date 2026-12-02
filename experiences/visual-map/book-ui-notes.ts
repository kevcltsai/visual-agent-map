import { StateEffect, StateField, type Extension, type Range } from "@codemirror/state";
import { Decoration, EditorView, type DecorationSet } from "@codemirror/view";
import { Modal, type App } from "obsidian";
import { t, type TranslationKey } from "../../i18n";
import {
  isNewSourcesHeading,
  isOpenQuestionsHeading,
  isResearchNotesHeading,
  SECTION_NAME
} from "../../ai/section-aliases";
import type { BookView, Outcome } from "../../core/book/book-run";
import { fencedLines, readBodyRecord, detailBlockOf, withoutHiddenCallouts } from "../../core/book/chapter-file";
import { figureHash } from "../../core/book/images";
import { countNotes, noteParagraphs, wrapNote } from "../../core/book/notes";
import type { PlacedFigure } from "../../core/book/types";
import { actionStatus, modalActions } from "../../ui/modals/action-bar";
import { bookErrorReason, bookOutcomeText } from "./book-ui";
import type { NoteWriteResult } from "./book-ui-callouts";

/**
 * The reader's hand on a picture-book chapter, driven by the new engine's `BookRun` (C5): add a note to a selection (pure checks, the
 * editor menu/command, the input dialog), apply the notes (one engine call, running clock, cancel, undo, light-green mark from a
 * before/after line diff), find another picture (and put the old one back), and the two answers on a hand-edited chapter (keep my
 * version, rewrite with AI; a rewrite asked while the engine is busy is sent when it is idle again). Pure logic and ports; the host wires it.
 */

// ---- where a note may stand ----

const DETAIL_START = "<!-- visual-agent-map:detail:start -->";
const DETAIL_END = "<!-- visual-agent-map:detail:end -->";
const HEADING = /^[ \t]{0,3}(#{1,6})[ \t]+(.*?)[ \t]*#*[ \t]*$/;
const IMAGE_ONLY_LINE = /^\s*(?:(?:!\[[^\]]*\]\([^)]*\)|!\[\[[^\]]*\]\])\s*)+$/;
const COMMENT_ONLY_LINE = /^\s*<!--.*-->\s*$/;
const CAPTION_LINE = /^\*(.+)\*$/;
const SOURCES_HEADING = /^(?:圖片來源|图片来源|Image sources)$/i;
const bare = (line: string): string => line.replace(/\r$/, "");
const isSystemHeading = (text: string): boolean => {
  const name = text.trim().replace(/[：:][ \t]*$/, "");
  return (
    isResearchNotesHeading(text) ||
    [SECTION_NAME.log.zh, SECTION_NAME.log.en].some(entry => entry.toLowerCase() === text.trim().toLowerCase()) ||
    isNewSourcesHeading(name) ||
    SOURCES_HEADING.test(name) ||
    isOpenQuestionsHeading(text)
  );
};

/**
 * Per line of a whole note text: true where the visible chapter text stands (the lines a reader's note may be put on). Not in it: anything
 * outside the Detail block, code fences, the hidden work records and the program's own callouts, headings, picture-only lines, a picture's
 * caption and record line, and the sections the system adds (research notes, update log, sources, open questions).
 */
export function chapterTextMask(lines: string[]): boolean[] {
  const mask = lines.map(() => false);
  const start = lines.findIndex(line => line.trim() === DETAIL_START);
  const end = start < 0 ? -1 : lines.findIndex((line, i) => i > start && line.trim() === DETAIL_END);
  if (start < 0 || end < 0) return mask;
  const inner = lines.slice(start + 1, end);
  // `withoutHiddenCallouts` returns a subsequence of its input: walk both to put each kept line back at its index.
  const kept = withoutHiddenCallouts(inner);
  const index: number[] = [];
  let at = 0;
  for (const line of kept) {
    while (at < inner.length && inner[at] !== line) at++;
    index.push(start + 1 + at);
    at++;
  }
  const fenced = fencedLines(kept);
  const system = kept.map(() => false);
  for (let i = 0; i < kept.length; i++) {
    const head = fenced[i] ? null : HEADING.exec(bare(kept[i]));
    if (!head || !isSystemHeading(head[2])) continue;
    let stop = kept.length;
    for (let j = i + 1; j < kept.length; j++) {
      const next = fenced[j] ? null : HEADING.exec(bare(kept[j]));
      if (next && next[1].length <= head[1].length) {
        stop = j;
        break;
      }
    }
    for (let j = i; j < stop; j++) system[j] = true;
  }
  kept.forEach((line, i) => {
    const text = bare(line);
    const caption = i > 0 && IMAGE_ONLY_LINE.test(bare(kept[i - 1])) && CAPTION_LINE.test(text.trim());
    mask[index[i]] =
      !fenced[i] &&
      !system[i] &&
      !HEADING.test(text) &&
      !IMAGE_ONLY_LINE.test(text) &&
      !COMMENT_ONLY_LINE.test(text) &&
      !caption;
  });
  return mask;
}

// ---- the pure half of adding a note ----

/** Why a selection cannot take a note: nothing selected, more than one line, `==` or `%%` in or around it, not chapter text, the text moved. */
export type NoteRefusal = "empty" | "multiline" | "marks" | "outside" | "changed";
export type SelectionCheck = { ok: true; text: string } | { ok: false; reason: NoteRefusal };

/** Highlights and comments already on a line: a selection may not touch them (a note inside a note, or half of a highlight). */
const MARKED = /==(?:(?!==)[^\r\n])+?==|%%[^\r\n]*?%%/g;

/** Whether `raw[from, to)` may take a note: one line of the visible chapter text, clear of `==`, `%%` and earlier notes. */
export function checkSelection(raw: string, from: number, to: number): SelectionCheck {
  const text = raw.slice(from, to);
  if (from < 0 || to > raw.length || !text.trim()) return { ok: false, reason: "empty" };
  if (/[\r\n]/.test(text)) return { ok: false, reason: "multiline" };
  if (/==|%%/.test(text)) return { ok: false, reason: "marks" };
  const lines = raw.split("\n");
  const lineAt = raw.slice(0, from).split("\n").length - 1;
  if (!chapterTextMask(lines)[lineAt]) return { ok: false, reason: "outside" };
  const lineStart = raw.lastIndexOf("\n", from - 1) + 1;
  for (const found of lines[lineAt].matchAll(MARKED)) {
    const a = lineStart + (found.index ?? 0);
    if (from < a + found[0].length && to > a) return { ok: false, reason: "marks" };
  }
  return { ok: true, text };
}

export type NoteTextProblem = "empty" | "marks";

/** The note text as it will be written (trimmed), or why it cannot be: empty, or a line break, `==` or `%%` in it. */
export function checkNoteText(note: string): { ok: true; note: string } | { ok: false; problem: NoteTextProblem } {
  const text = note.trim();
  if (!text) return { ok: false, problem: "empty" };
  return /[\r\n]|==|%%/.test(text) ? { ok: false, problem: "marks" } : { ok: true, note: text };
}

/** The number of the next note: one more than the highest in the text, so a deleted note's number is not used again. */
export function nextNoteNumber(raw: string): number {
  let top = 0;
  for (const found of raw.matchAll(/%%備註#(\d+)：/g)) top = Math.max(top, Number(found[1]));
  return top + 1;
}

/**
 * `raw` with the note added around `raw[from, to)`, which must still be `expected` (the text may have moved since the selection was made;
 * then nothing is written). The text is returned unchanged with a reason when the selection or the note cannot be used.
 */
export function addNote(
  raw: string,
  from: number,
  to: number,
  expected: string,
  note: string
): { ok: true; text: string } | { ok: false; reason: NoteRefusal | "note" } {
  if (raw.slice(from, to) !== expected) return { ok: false, reason: "changed" };
  const check = checkSelection(raw, from, to);
  if (!check.ok) return check;
  const noteCheck = checkNoteText(note);
  if (!noteCheck.ok) return { ok: false, reason: "note" };
  const wrapped = wrapNote(check.text, nextNoteNumber(raw), noteCheck.note);
  return wrapped ? { ok: true, text: raw.slice(0, from) + wrapped + raw.slice(to) } : { ok: false, reason: "note" };
}

// ---- the editor menu, the command and the input dialog ----

/**
 * The entry points of the reader's notes in a picture-book chapter: the editor-menu item and command that add a note, the input dialog,
 * and the header action "✎ Apply N notes". Only a chapter note of a usable book has any of them. Applying the notes (the AI rewrite, its clock, cancel
 * and undo) is the controller behind {@link BookNotesPorts.applyNotes}.
 */

const WHY: Record<NoteRefusal, TranslationKey> = {
  empty: "ui.book_note_why_empty",
  multiline: "ui.book_note_why_multiline",
  marks: "ui.book_note_why_marks",
  outside: "ui.book_note_why_outside",
  changed: "ui.book_note_why_changed"
};

/** The handle of one header action: its label can change and it can be taken off. */
export interface ActionHandle {
  setLabel(label: string): void;
  /** A reason makes the action look and read as disabled (a press still answers with the reason); null makes it normal. */
  setDisabled(reason: string | null): void;
  remove(): void;
}
/** One markdown view (a tab): the note it shows, the text it holds now (typed, maybe not saved) and its header. */
export interface NotesLeaf {
  /** The view itself: one header action per key. */
  key: object;
  path(): string | undefined;
  text(): string;
  addAction(label: string, run: () => void): ActionHandle;
}
/** The editor of the active view as the menu and the command see it. */
export interface NotesEditor {
  path: string | undefined;
  text(): string;
  /** The selection as offsets into `text()`. */
  selection(): { from: number; to: number };
}
export interface BookNotesPorts {
  leaves(): NotesLeaf[];
  /** Of these note paths, the ones that are chapters of a usable picture book. */
  chapterPaths(paths: string[]): Promise<Set<string>>;
  /** The write coordinator of the chapter notes (T4). */
  write(path: string, transform: (text: string) => string): Promise<NoteWriteResult>;
  /** The input dialog: `submit` gets the note text and answers a problem to show (the dialog stays open) or null (done). */
  askNote(selected: string, submit: (note: string) => string | null): void;
  notice(message: string): void;
  /** The header action, the menu item and the command: apply the notes of this chapter, or cancel the job that is running (T6c). */
  applyNotes(path: string): void;
  /** What the header action shows for this chapter: the running clock, or the reason it is disabled. */
  applyStatus(path: string): { running: boolean; elapsed?: string; disabled?: string };
  /** Why adding a note is blocked now (a drive of the map is rewriting chapters: a note added meanwhile could be lost); absent or null: allowed. */
  addBlocked?(path: string): string | null;
}

/** What the editor menu should show for the active editor: nothing for a note that is not a chapter. */
export interface MenuPlan {
  add: { title: string; disabled: boolean };
  /** Present when the chapter has notes to apply. */
  apply?: { title: string };
}

export class BookNotes {
  private chapters = new Map<string, boolean>();
  private readonly actions = new Map<object, { handle: ActionHandle; label: string; disabled: string | null }>();
  private pass = 0;
  private disposed = false;

  constructor(private readonly ports: BookNotesPorts) {}

  isChapter(path: string | undefined): boolean {
    return !!path && this.chapters.get(path) === true;
  }

  /** Asks which of the shown notes are chapters, then paints. A newer call supersedes an older one that is still waiting. */
  async refresh(): Promise<void> {
    if (this.disposed) return;
    const mine = ++this.pass;
    const paths = [...new Set(this.ports.leaves().flatMap(leaf => leaf.path() ?? []))];
    const found = await this.ports.chapterPaths(paths).catch(() => new Set<string>());
    if (this.disposed || mine !== this.pass) return;
    this.chapters = new Map(paths.map(path => [path, found.has(path)]));
    this.paint();
  }

  /** From what is known now (no reads): one header action on each view that shows a chapter with notes, none on any other. */
  paint(): void {
    if (this.disposed) return;
    const leaves = this.ports.leaves();
    const live = new Set(leaves.map(leaf => leaf.key));
    for (const [key, action] of this.actions)
      if (!live.has(key)) {
        action.handle.remove();
        this.actions.delete(key);
      }
    for (const leaf of leaves) {
      const path = leaf.path();
      const count = this.isChapter(path) ? countNotes(leaf.text()) : 0;
      const status = path ? this.ports.applyStatus(path) : { running: false };
      const shown = this.actions.get(leaf.key);
      if (!count && !status.running) {
        shown?.handle.remove();
        this.actions.delete(leaf.key);
        continue;
      }
      const label = status.running
        ? t("ui.book_note_applying_0", status.elapsed ?? "0:00")
        : t("ui.book_note_apply_0", count);
      const disabled = status.disabled ?? null;
      if (shown) {
        if (shown.label !== label)
          shown.handle.setLabel(status.running ? t("ui.book_note_cancel_hint_0", label) : label);
        if (shown.disabled !== disabled) shown.handle.setDisabled(disabled);
        shown.label = label;
        shown.disabled = disabled;
      } else {
        const handle = leaf.addAction(label, () => this.press(leaf));
        if (status.running) handle.setLabel(t("ui.book_note_cancel_hint_0", label));
        if (disabled) handle.setDisabled(disabled);
        this.actions.set(leaf.key, { handle, label, disabled });
      }
    }
  }

  /** Plugin unload: every header action is taken off and nothing is painted afterwards. */
  dispose(): void {
    this.disposed = true;
    for (const { handle } of this.actions.values()) handle.remove();
    this.actions.clear();
    this.chapters.clear();
  }

  private press(leaf: NotesLeaf): void {
    const path = leaf.path();
    if (path && this.isChapter(path)) this.ports.applyNotes(path);
  }

  /** The menu items for the active editor; null when the note is not a chapter (no item at all). */
  menu(editor: NotesEditor): MenuPlan | null {
    if (!this.isChapter(editor.path)) return null;
    const { from, to } = editor.selection();
    const text = editor.text();
    const check = checkSelection(text, from, to);
    const count = countNotes(text);
    const blocked = this.ports.addBlocked?.(editor.path ?? "") ?? null;
    return {
      add: blocked
        ? { title: t("ui.book_note_add_disabled_0", blocked), disabled: true }
        : check.ok
          ? { title: t("ui.book_note_add"), disabled: false }
          : { title: t("ui.book_note_add_disabled_0", t(WHY[check.reason])), disabled: true },
      ...(this.ports.applyStatus(editor.path ?? "").running
        ? { apply: { title: t("ui.book_note_cancel_menu") } }
        : count
          ? { apply: { title: t("ui.book_note_apply_menu_0", count) } }
          : {})
    };
  }

  /** The command: asks for the note and writes it. */
  add(editor: NotesEditor): void {
    const path = editor.path;
    if (!path || !this.isChapter(path)) return this.ports.notice(t("ui.book_note_not_chapter"));
    const blocked = this.ports.addBlocked?.(path);
    if (blocked) return this.ports.notice(blocked);
    const { from, to } = editor.selection();
    const check = checkSelection(editor.text(), from, to);
    if (!check.ok) return this.ports.notice(t(WHY[check.reason]));
    const selected = check.text;
    this.ports.askNote(selected, note => {
      const text = checkNoteText(note);
      if (!text.ok) return t(text.problem === "empty" ? "ui.book_note_bad_empty" : "ui.book_note_bad_marks");
      void this.commit(path, from, to, selected, text.note);
      return null;
    });
  }

  /** The command twin of the header action. */
  apply(path: string | undefined): void {
    if (path && this.isChapter(path)) this.ports.applyNotes(path);
  }

  private async commit(path: string, from: number, to: number, selected: string, note: string): Promise<void> {
    let failure: NoteRefusal | "note" | undefined;
    const blocked = this.ports.addBlocked?.(path);
    if (blocked) return this.ports.notice(blocked);
    try {
      const result = await this.ports.write(path, text => {
        const added = addNote(text, from, to, selected, note);
        if (added.ok) return added.text;
        failure = added.reason;
        return text;
      });
      if (result === "written") this.ports.notice(t("ui.book_note_added"));
      else if (failure && failure !== "note") this.ports.notice(t(WHY[failure]));
      else this.ports.notice(t("ui.book_note_write_refused"));
    } catch {
      this.ports.notice(t("ui.book_note_write_refused"));
    }
    this.paint();
  }
}

/** The small input dialog for a note: one line; a note the text cannot hold is answered in the dialog and the dialog stays. */
export class BookNoteModal extends Modal {
  constructor(
    app: App,
    private readonly selected: string,
    private readonly submit: (note: string) => string | null
  ) {
    super(app);
  }
  onOpen(): void {
    this.contentEl.addClass("vam-tokens");
    this.titleEl.setText(t("ui.book_note_title"));
    this.contentEl.createEl("p", { text: this.selected, cls: "vam-book-note-selected" });
    // Mockup ⑦-4: a visible "what to change" label names the input (its accessible name is the same words).
    this.contentEl.createEl("label", { text: t("ui.book_note_input_ask"), attr: { for: "vam-book-note-input" } });
    const input = this.contentEl.createEl("input", {
      type: "text",
      cls: "vam-name-input vam-book-note-input",
      attr: { id: "vam-book-note-input" }
    });
    this.contentEl.createEl("p", { text: t("ui.book_note_input_hint"), cls: "vam-annotated-note-hint" });
    const problem = this.contentEl.createEl("p", { cls: "vam-book-note-problem" });
    problem.setAttr("role", "alert");
    const actions = modalActions(this);
    actionStatus(actions);
    actions.createEl("button", { text: t("ui.cancel") }).addEventListener("click", () => this.close());
    const ok = actions.createEl("button", { text: t("ui.book_note_add_button"), cls: "mod-cta" });
    const send = (): void => {
      const answer = this.submit(input.value);
      if (answer === null) this.close();
      else problem.setText(answer);
    };
    ok.addEventListener("click", send);
    input.addEventListener("keydown", (event: KeyboardEvent) => {
      if (event.key !== "Enter" || event.isComposing) return;
      event.preventDefault();
      send();
    });
    input.focus();
  }
  onClose(): void {
    this.contentEl.empty();
  }
}

// ---- the light-green mark on the paragraphs just rewritten ----

/**
 * The light-green mark on the paragraphs the notes rewrite just replaced. One CM6 extension (registered once by the plugin) holds the
 * marked ranges per editor; {@link AppliedHighlights} decides when they are shown and released.
 */

/** Sets the marked ranges of one editor (null or empty clears them). */
export const setApplied = StateEffect.define<readonly { from: number; to: number }[] | null>();

const MARK = Decoration.mark({ class: "vam-book-applied" });

export const appliedField = StateField.define<DecorationSet>({
  create: () => Decoration.none,
  update(set, tr) {
    let next = set.map(tr.changes);
    for (const effect of tr.effects) {
      if (!effect.is(setApplied)) continue;
      const size = tr.newDoc.length;
      const ranges: Range<Decoration>[] = [];
      for (const range of effect.value ?? [])
        if (range.from < range.to && range.from >= 0 && range.to <= size) ranges.push(MARK.range(range.from, range.to));
      next = Decoration.set(ranges, true);
    }
    return next;
  },
  provide: field => EditorView.decorations.from(field)
});

export const appliedExtension: Extension = appliedField;

/** One open editor as the manager sees it: which note it shows, and how to set or clear its marks. */
export interface HighlightTarget {
  key: object;
  path(): string | undefined;
  set(ranges: readonly { from: number; to: number }[] | null): void;
}
export interface HighlightPorts {
  /** Every open markdown editor now. */
  targets(): HighlightTarget[];
  setTimer(run: () => void, ms: number): unknown;
  clearTimer(handle: unknown): void;
}
export const HIGHLIGHT_MS = 10_000;

/** Shows the marks on every open editor of a note for 10 s; a file switch, a closed view, a newer apply and plugin unload release them. */
export class AppliedHighlights {
  private shown: { path: string; targets: Set<HighlightTarget>; timer: unknown } | null = null;
  constructor(private readonly ports: HighlightPorts) {}

  show(path: string, ranges: readonly { from: number; to: number }[]): void {
    this.release();
    if (!ranges.length) return;
    const targets = new Set(this.ports.targets().filter(target => target.path() === path));
    if (!targets.size) return;
    for (const target of targets) target.set(ranges);
    this.shown = { path, targets, timer: this.ports.setTimer(() => this.release(), HIGHLIGHT_MS) };
  }

  /** The workspace changed (a file switch, a view closed): an editor that no longer shows the note drops its marks. */
  sync(): void {
    const shown = this.shown;
    if (!shown) return;
    const live = new Map(this.ports.targets().map(target => [target.key, target]));
    for (const target of [...shown.targets]) {
      const now = live.get(target.key);
      if (!now) shown.targets.delete(target);
      else if (now.path() !== shown.path) {
        now.set(null);
        shown.targets.delete(target);
      }
    }
    if (!shown.targets.size) this.release();
  }

  release(): void {
    const shown = this.shown;
    this.shown = null;
    if (!shown) return;
    this.ports.clearTimer(shown.timer);
    for (const target of shown.targets) target.set(null);
  }

  dispose(): void {
    this.release();
  }
}

/**
 * The reading view's twin of the CM6 mark: which rendered sections wear the light-green class. A section is matched by its source text
 * (one applied paragraph), not by line numbers: the reading view may still show the text from before the apply when the mark is set,
 * and a callout written afterwards moves the lines.
 */
export class ReadingMarks {
  private marks: { path: string; texts: Set<string> } | null = null;
  set(path: string, texts: readonly string[]): void {
    const kept = texts.map(normalSection).filter(text => text);
    this.marks = kept.length ? { path, texts: new Set(kept) } : null;
  }
  clear(): void {
    this.marks = null;
  }
  /** True when the section of `path` whose source is `section` is one of the marked paragraphs. */
  wears(path: string, section: string): boolean {
    const marks = this.marks;
    return !!marks && marks.path === path && marks.texts.has(normalSection(section));
  }
}

/** A view of a note in reading mode, as far as a forced re-render needs it. */
export interface RenderableView {
  path: string | undefined;
  reading: boolean;
  rerender(): void;
}
/** The text of a note went back (undo): its open reading views render again now, not when Obsidian next gets to it. Returns how many. */
export function rerenderReadingViews(views: readonly RenderableView[], path: string): number {
  let count = 0;
  for (const view of views)
    if (view.path === path && view.reading) {
      view.rerender();
      count++;
    }
  return count;
}

/** A view of a note as the reading mark needs it: re-render a reading view, or drop stale marked elements from an editing one. */
export interface ReadingTarget extends RenderableView {
  unmark(): void;
}
export interface ReadingHighlightPorts {
  /** Every open markdown view now (reading or editing). */
  views(): ReadingTarget[];
  setTimer(run: () => void, ms: number): unknown;
  clearTimer(handle: unknown): void;
}
/**
 * The reading view's mark for 10 s, set from the applied paragraphs themselves: it does not wait for an editor (a reading-only view has
 * no CM6 editor, and an empty set of located ranges must not cancel it).
 */
export class ReadingHighlight {
  readonly marks = new ReadingMarks();
  private shown: { path: string; timer: unknown } | null = null;
  constructor(private readonly ports: ReadingHighlightPorts) {}

  show(path: string, texts: readonly string[]): void {
    this.release();
    this.marks.set(path, texts);
    if (!texts.some(text => normalSection(text))) return;
    this.shown = { path, timer: this.ports.setTimer(() => this.release(), HIGHLIGHT_MS) };
    rerenderReadingViews(this.ports.views(), path);
  }

  release(): void {
    const shown = this.shown;
    this.shown = null;
    this.marks.clear();
    if (!shown) return;
    this.ports.clearTimer(shown.timer);
    for (const view of this.ports.views())
      if (view.path === shown.path) {
        if (view.reading) view.rerender();
        else view.unmark();
      }
  }
}

/** The source lines `[lineStart, lineEnd]` of `text` (a section of the reading view). */
export function sectionSource(text: string, lineStart: number, lineEnd: number): string {
  return text
    .split("\n")
    .slice(lineStart, lineEnd + 1)
    .join("\n");
}

const normalSection = (text: string): string => text.replace(/\r/g, "").trim();

// ---- the "N paragraphs changed · Undo" notice ----
/** The "N paragraphs changed · Undo" box: fixed at the window's bottom right (never over the header buttons) and removed after `ms` by its own timer. */
interface NoticeHost {
  createDiv(o: { cls: string; attr: Record<string, string> }): NoticeBox;
}
interface NoticeBox {
  createSpan(o: { text: string }): unknown;
  createEl(
    tag: "a",
    o: { text: string; cls: string; href: string }
  ): { addEventListener(type: "click", fn: (e: { preventDefault(): void }) => void): void };
  remove(): void;
}
export function showAppliedNotice(
  host: NoticeHost,
  timers: { set(run: () => void, ms: number): unknown; clear(handle: unknown): void },
  message: string,
  label: string,
  onClick: () => void,
  ms: number
): { hide(): void } {
  const box = host.createDiv({ cls: "vam-book-applied-notice vam-tokens", attr: { role: "status" } });
  box.createSpan({ text: message });
  box.createEl("a", { text: label, cls: "vam-book-undo-link", href: "#" }).addEventListener("click", event => {
    event.preventDefault();
    onClick();
  });
  const timer = timers.set(() => box.remove(), ms);
  return {
    hide: () => {
      timers.clear(timer);
      box.remove();
    }
  };
}

// ---- what the engine did to a chapter, from the files ----

/** The lines of `after` that are chapter text and differ from `before` (a line diff), as ranges into `after`: one range per run of changed lines. */
export function changedRanges(before: string, after: string): { from: number; to: number }[] {
  const a = before.split("\n");
  const b = after.split("\n");
  let head = 0;
  while (head < a.length && head < b.length && a[head] === b[head]) head++;
  let tail = 0;
  while (tail < a.length - head && tail < b.length - head && a[a.length - 1 - tail] === b[b.length - 1 - tail]) tail++;
  const ma = a.slice(head, a.length - tail);
  const mb = b.slice(head, b.length - tail);
  const same = new Set<number>();
  if (ma.length * mb.length <= 4_000_000) {
    const w = mb.length + 1;
    const dp = new Uint32Array((ma.length + 1) * w);
    for (let i = ma.length - 1; i >= 0; i--)
      for (let j = mb.length - 1; j >= 0; j--)
        dp[i * w + j] =
          ma[i] === mb[j] ? dp[(i + 1) * w + j + 1] + 1 : Math.max(dp[(i + 1) * w + j], dp[i * w + j + 1]);
    for (let i = 0, j = 0; i < ma.length && j < mb.length;) {
      if (ma[i] === mb[j]) {
        same.add(j++);
        i++;
      } else if (dp[(i + 1) * w + j] >= dp[i * w + j + 1]) i++;
      else j++;
    }
  }
  const mask = chapterTextMask(b);
  const ranges: { from: number; to: number }[] = [];
  let offset = 0;
  let open: { from: number; to: number } | null = null;
  b.forEach((line, i) => {
    const text = bare(line);
    const changed = i >= head && i < b.length - tail && !same.has(i - head) && mask[i] && !!text.trim();
    if (changed) {
      if (open) open.to = offset + text.length;
      else open = { from: offset, to: offset + text.length };
    } else if (open) {
      ranges.push(open);
      open = null;
    }
    offset += line.length + 1;
  });
  if (open) ranges.push(open);
  return ranges;
}

/** What the engine is sent for "apply the notes": every paragraph that carries notes, then the notes on it. */
export function notesText(raw: string): string {
  const detail = detailBlockOf(raw) ?? "";
  return noteParagraphs(detail)
    .map(p => `${p.text}\n${p.notes.map(n => `- 備註#${n.n}「${n.selected}」：${n.note}`).join("\n")}`)
    .join("\n\n");
}

/** The slice of `BookRun` the notes apply needs. */
export interface NotesEngine {
  state(): BookView;
  applyNotes(chapterId: string, notes: string): Promise<Outcome & { applied?: number; skipped?: number }>;
  undoNotes(chapterId: string): Promise<Outcome & { restored?: number; skipped?: number }>;
  stop(): Promise<void>;
}
export interface NotesApplyPorts {
  engine: NotesEngine;
  /** The chapter note as the file holds it now (null: gone). */
  read(path: string): Promise<string | null>;
  notice(message: string): void;
  /** A notice with one clickable word; `hide` closes it. */
  noticeAction(message: string, label: string, onClick: () => void, ms: number): { hide(): void };
  highlight(path: string, ranges: readonly { from: number; to: number }[], afters: readonly string[]): void;
  releaseHighlight(): void;
  /** Saves the open editor of this chapter to its file: the callouts are read from the file, so the undone text must be there first. */
  flush(path: string): Promise<void>;
  /** A chapter's text went back to an earlier state (undo): the map's boxes must be aligned again. */
  undone(path: string): void;
  /** The header action and menu must repaint (state changed). */
  changed(): void;
  now(): number;
  setTimer(run: () => void, ms: number): unknown;
  clearTimer(handle: unknown): void;
  setTick(run: () => void, ms: number): unknown;
  clearTick(handle: unknown): void;
}
export const NOTES_TIMEOUT_MS = 3 * 60_000;
export const UNDO_NOTICE_MS = 10_000;

/** The chapter id of a note path in the run's state, if the note is a chapter of this book. */
export function chapterIdOfPath(view: BookView, path: string): string | undefined {
  return Object.entries(view.data?.chapters ?? {}).find(([, chapter]) => chapter.path === path)?.[0];
}

interface Job {
  startedAt: number;
  cancelled: boolean;
  timedOut: boolean;
  timer: unknown;
}

export class BookNotesApply {
  private readonly jobs = new Map<string, Job>();
  private lastUndo: { path: string; chapterId: string } | null = null;
  private undoNotice: { hide(): void } | null = null;
  private tick: unknown = null;
  private disposed = false;

  constructor(private readonly ports: NotesApplyPorts) {}

  isRunning(path: string): boolean {
    return this.jobs.has(path);
  }
  /** m:ss since the job began, undefined when none runs. */
  elapsed(path: string): string | undefined {
    const job = this.jobs.get(path);
    if (!job) return undefined;
    const seconds = Math.max(0, Math.floor((this.ports.now() - job.startedAt) / 1000));
    return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
  }
  /** Why the action is disabled (the engine is busy with something else); null when it can be pressed or is the running one. */
  disabledReason(path: string): string | null {
    if (this.jobs.has(path)) return null;
    return this.ports.engine.state().busy ? bookOutcomeText("busy") : null;
  }
  canUndo(): boolean {
    return !!this.lastUndo;
  }

  /** The header action, the menu item and the command: start, or cancel when this chapter's job is running. */
  press(path: string): void {
    if (this.disposed) return;
    const job = this.jobs.get(path);
    if (job) {
      job.cancelled = true;
      void this.ports.engine.stop();
      return;
    }
    const why = this.disabledReason(path);
    if (why) return this.ports.notice(why);
    const chapterId = chapterIdOfPath(this.ports.engine.state(), path);
    if (!chapterId) return this.ports.notice(bookOutcomeText("no_chapter"));
    void this.start(path, chapterId);
  }

  private async start(path: string, chapterId: string): Promise<void> {
    const job: Job = {
      startedAt: this.ports.now(),
      cancelled: false,
      timedOut: false,
      timer: this.ports.setTimer(() => {
        job.timedOut = true;
        void this.ports.engine.stop();
      }, NOTES_TIMEOUT_MS)
    };
    this.jobs.set(path, job);
    this.tick ??= this.ports.setTick(() => this.ports.changed(), 1000);
    this.ports.changed();
    try {
      const before = await this.ports.read(path);
      if (before === null) return this.ports.notice(bookOutcomeText("missing"));
      const text = notesText(before);
      if (!text) return this.ports.notice(t("ui.book_note_none_sendable"));
      const result = await this.ports.engine.applyNotes(chapterId, text);
      if (this.disposed) return;
      if (!result.ok) return this.refused(job, result.code);
      const after = await this.ports.read(path);
      await this.done(path, chapterId, result.applied ?? 0, result.skipped ?? 0, before, after);
    } catch (error) {
      if (!this.disposed) this.ports.notice(t("ui.book_note_ai_failed_0", bookErrorReason(error)));
    } finally {
      this.ports.clearTimer(job.timer);
      this.jobs.delete(path);
      if (!this.jobs.size && this.tick !== null) {
        this.ports.clearTick(this.tick);
        this.tick = null;
      }
      if (!this.disposed) this.ports.changed();
    }
  }

  private refused(job: Job, code: string): void {
    if (code === "cancelled" && job.timedOut && !job.cancelled) return this.ports.notice(t("ui.book_note_timeout"));
    this.ports.notice(bookOutcomeText(code));
  }

  private async done(
    path: string,
    chapterId: string,
    applied: number,
    skipped: number,
    before: string,
    after: string | null
  ): Promise<void> {
    if (!applied) {
      this.ports.notice(skipped ? t("ui.book_note_none_skipped_0", skipped) : t("ui.book_note_none_sendable"));
      return;
    }
    this.lastUndo = { path, chapterId };
    const ranges = after === null ? [] : changedRanges(before, after);
    this.ports.highlight(
      path,
      ranges,
      ranges.map(range => (after ?? "").slice(range.from, range.to))
    );
    this.undoNotice?.hide();
    const text =
      t("ui.book_note_applied_n_0", applied) + (skipped ? t("ui.book_note_applied_skipped_0", skipped) : "") + " · ";
    this.undoNotice = this.ports.noticeAction(
      text,
      t("ui.book_note_undo_label"),
      () => void this.undo(),
      UNDO_NOTICE_MS
    );
  }

  /** Puts back the paragraphs of the last apply that are still as it left them (their notes come back with them); the rest are reported. */
  async undo(): Promise<void> {
    const last = this.lastUndo;
    if (!last) return this.ports.notice(t("ui.book_note_undo_unavailable"));
    if (this.ports.engine.state().busy) return this.ports.notice(bookOutcomeText("busy"));
    this.undoNotice?.hide();
    this.undoNotice = null;
    let result: Awaited<ReturnType<NotesEngine["undoNotes"]>>;
    try {
      result = await this.ports.engine.undoNotes(last.chapterId);
    } catch {
      return this.ports.notice(t("ui.book_note_undo_refused"));
    }
    if (!result.ok) return this.ports.notice(t("ui.book_note_undo_refused"));
    this.ports.releaseHighlight();
    this.lastUndo = null;
    const restored = result.restored ?? 0;
    const skipped = result.skipped ?? 0;
    // The header action counts the notes that came back (no editor event in reading mode).
    if (!this.disposed) this.ports.changed();
    if (restored) {
      await this.ports.flush(last.path).catch(() => undefined);
      if (!this.disposed) this.ports.undone(last.path);
      // The repaint above ran before the open view had saved the restored text: paint once more, from the saved text.
      if (!this.disposed) this.ports.changed();
    }
    if (!restored) return this.ports.notice(t("ui.book_note_undo_none"));
    this.ports.notice(
      skipped ? t("ui.book_note_undo_partial_0_1", restored, skipped) : t("ui.book_note_undo_done_0", restored)
    );
  }

  /** Plugin unload: a running job is cancelled, nothing is shown afterwards. */
  dispose(): void {
    this.disposed = true;
    if (this.jobs.size) void this.ports.engine.stop();
    for (const job of this.jobs.values()) this.ports.clearTimer(job.timer);
    this.undoNotice?.hide();
    this.undoNotice = null;
    this.lastUndo = null;
    if (this.tick !== null) this.ports.clearTick(this.tick);
    this.tick = null;
  }
}

// ---- find another picture ----

export interface RefindEngine {
  state(): BookView;
  refindFigure(chapterId: string, hash: string): Promise<Outcome & { previous?: PlacedFigure }>;
  restoreFigure(chapterId: string, previous: PlacedFigure, currentHash: string): Promise<Outcome>;
  stop(): Promise<void>;
}
export interface RefindSlotPorts {
  engine: RefindEngine;
  read(path: string): Promise<string | null>;
  notice(message: string): void;
  noticeAction(message: string, label: string, onClick: () => void, ms: number): { hide(): void };
  changed(): void;
  setTimer(run: () => void, ms: number): unknown;
  clearTimer(handle: unknown): void;
}
export const REFIND_TIMEOUT_MS = 3 * 60_000;
export const REFIND_UNDO_MS = 10_000;

const figuresOf = (raw: string | null): PlacedFigure[] => readBodyRecord(detailBlockOf(raw ?? "") ?? "")?.figures ?? [];

export class BookRefindSlot {
  private readonly jobs = new Map<string, { cancelled: boolean; timedOut: boolean }>();
  private lastUndo: { path: string; chapterId: string; previous: PlacedFigure; currentHash: string } | null = null;
  private undoNotice: { hide(): void } | null = null;
  private disposed = false;

  constructor(private readonly ports: RefindSlotPorts) {}

  isRunning(path: string): boolean {
    return this.jobs.has(path);
  }
  canUndo(): boolean {
    return !!this.lastUndo;
  }

  /** The menu item and the command: start a search for the picture at `url`, or cancel when this chapter's job is running. */
  press(path: string, url: string): void {
    if (this.disposed) return;
    const job = this.jobs.get(path);
    if (job) {
      job.cancelled = true;
      void this.ports.engine.stop();
      return;
    }
    if (this.ports.engine.state().busy) return this.ports.notice(bookOutcomeText("busy"));
    const chapterId = chapterIdOfPath(this.ports.engine.state(), path);
    if (!chapterId) return this.ports.notice(bookOutcomeText("no_chapter"));
    void this.start(path, chapterId, url);
  }

  private async start(path: string, chapterId: string, url: string): Promise<void> {
    const job = { cancelled: false, timedOut: false };
    const timer = this.ports.setTimer(() => {
      job.timedOut = true;
      void this.ports.engine.stop();
    }, REFIND_TIMEOUT_MS);
    this.jobs.set(path, job);
    this.ports.changed();
    this.ports.notice(t("ui.book_refind_started"));
    try {
      const before = figuresOf(await this.ports.read(path));
      const result = await this.ports.engine.refindFigure(chapterId, figureHash(url));
      if (this.disposed) return;
      if (!result.ok) return this.failed(job, result.code);
      const known = new Set(before.map(figure => figure.hash));
      const fresh = figuresOf(await this.ports.read(path)).find(figure => !known.has(figure.hash));
      this.done(path, chapterId, result.previous, fresh?.hash);
    } catch (error) {
      if (!this.disposed) this.ports.notice(t("ui.book_refind_failed_0", bookErrorReason(error)));
    } finally {
      this.ports.clearTimer(timer);
      this.jobs.delete(path);
      if (!this.disposed) this.ports.changed();
    }
  }

  private failed(job: { cancelled: boolean; timedOut: boolean }, code: string): void {
    if (code === "timeout" || (code === "cancelled" && job.timedOut && !job.cancelled))
      return this.ports.notice(t("ui.book_refind_timeout"));
    if (code === "cancelled") return this.ports.notice(t("ui.book_refind_cancelled"));
    if (["no_result", "licence", "duplicate", "mismatch", "no_picture"].includes(code))
      return this.ports.notice(t("ui.book_refind_none"));
    if (["provider", "no_response"].includes(code)) return this.ports.notice(t("ui.book_refind_service_down"));
    this.ports.notice(bookOutcomeText(code));
  }

  private done(
    path: string,
    chapterId: string,
    previous: PlacedFigure | undefined,
    currentHash: string | undefined
  ): void {
    this.undoNotice?.hide();
    this.undoNotice = null;
    this.lastUndo = previous && currentHash ? { path, chapterId, previous, currentHash } : null;
    if (!this.lastUndo) return this.ports.notice(t("ui.book_refind_done"));
    this.undoNotice = this.ports.noticeAction(
      `${t("ui.book_refind_done")} · `,
      t("ui.book_note_undo_label"),
      () => void this.undo(),
      REFIND_UNDO_MS
    );
  }

  /** Puts the last swapped picture back (the engine swaps just that picture; a picture no longer there is refused). */
  async undo(): Promise<void> {
    const last = this.lastUndo;
    if (!last) return;
    this.undoNotice?.hide();
    this.undoNotice = null;
    this.lastUndo = null;
    let ok = false;
    try {
      ok = (await this.ports.engine.restoreFigure(last.chapterId, last.previous, last.currentHash)).ok;
    } catch {
      ok = false;
    }
    if (this.disposed) return;
    this.ports.notice(t(ok ? "ui.book_refind_undo_done" : "ui.book_refind_undo_refused"));
  }

  /** Plugin unload: a running job is cancelled, nothing is shown afterwards. */
  dispose(): void {
    this.disposed = true;
    if (this.jobs.size) void this.ports.engine.stop();
    this.undoNotice?.hide();
    this.undoNotice = null;
    this.lastUndo = null;
  }
}

// ---- the two answers on a hand-edited chapter ----

export interface HandEditEngine {
  state(): BookView;
  keepChapter(chapterId: string): Promise<Outcome>;
  rerunChapter(chapterId: string): Promise<Outcome>;
}
export interface HandEditPorts {
  engine: HandEditEngine;
  notice(message: string): void;
}

/**
 * "Keep my version" is `keepChapter`; "Rewrite with AI" is `rerunChapter`. A rewrite asked while the engine is busy waits in a queue and is
 * sent by {@link settle} (call it on every engine change) once `busy` is false; one rewrite at a time, in the order asked.
 */
export class BookHandEdits {
  private readonly queue: string[] = [];
  private sending = false;
  private deferred = false;
  private disposed = false;

  constructor(private readonly ports: HandEditPorts) {}

  isQueued(chapterId: string): boolean {
    return this.queue.includes(chapterId);
  }

  async keep(chapterId: string): Promise<boolean> {
    if (this.disposed) return false;
    return this.answer(() => this.ports.engine.keepChapter(chapterId));
  }

  /** Sends the rewrite now, or queues it while the engine is busy. Resolves to whether it went through (false also when queued). */
  async rewrite(chapterId: string): Promise<boolean> {
    if (this.disposed) return false;
    if (this.ports.engine.state().busy || this.sending) {
      if (!this.queue.includes(chapterId)) this.queue.push(chapterId);
      return false;
    }
    return this.send(chapterId);
  }

  /** The engine changed: when it is idle, send the next queued rewrite (and then the ones after it). */
  async settle(): Promise<void> {
    while (!this.disposed && !this.sending && this.queue.length && !this.ports.engine.state().busy) {
      this.deferred = false;
      await this.send(this.queue.shift() as string);
      if (this.deferred) break;
    }
  }

  private async send(chapterId: string): Promise<boolean> {
    this.sending = true;
    try {
      return await this.answer(
        () => this.ports.engine.rerunChapter(chapterId),
        () => {
          // Another operation took the engine between the check and the call: ask again at the next settle.
          this.deferred = true;
          if (!this.queue.includes(chapterId)) this.queue.unshift(chapterId);
        }
      );
    } finally {
      this.sending = false;
    }
  }

  private async answer(entry: () => Promise<Outcome>, onBusy?: () => void): Promise<boolean> {
    try {
      const outcome = await entry();
      if (outcome.ok) return true;
      if (outcome.code === "busy" && onBusy) return (onBusy(), false);
      this.ports.notice(bookOutcomeText(outcome.code));
    } catch (error) {
      this.ports.notice(t("ui.book_failed_0", bookErrorReason(error)));
    }
    return false;
  }

  dispose(): void {
    this.disposed = true;
    this.queue.length = 0;
  }
}
