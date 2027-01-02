import { errorNotice } from "../../visual-map/note-style-picker";
import { RunClock } from "../../visual-map/cards-progress";
import { RUN_LINE_WIDTH, showRunTime } from "../../visual-map/run-line";
import { ChangeSet, Text as DocText, Transaction, type StateEffect } from "@codemirror/state";
import type { EditorView } from "@codemirror/view";
import {
  Component,
  MarkdownView,
  Menu,
  Notice,
  Platform,
  TFile,
  editorInfoField,
  loadMermaid,
  parseYaml,
  setIcon,
  type App,
  type Editor
} from "obsidian";
import { noteTextAiLocked } from "../../../note-values";
import { cardText } from "../../../core/card-vault";
import { aiWordsIn } from "../../../core/note-write";
import type { AiWords } from "../../../core/repository-note-body";
import { legacyAiCardText } from "../../../core/legacy-ai-card";
import { prepareStep, type PreparedStep } from "../../../core/step-runner";
import { mediaGiven } from "../../../ai/markdown-neutralize";
import { intakeAiMarkdownChecked } from "../../../ai/markdown-intake";
import { mermaidSyntaxCheck } from "../../../ai/mermaid-safety";
import { t } from "../../../i18n";
import { annotateStep } from "../steps/annotate/step";
import {
  annotationExtension,
  annotationsGone,
  markedRanges,
  setAnnotationMarks,
  type MarkedRange
} from "./editor-extension";
import {
  annotationAt,
  locateExact,
  batchContext,
  batchTargets,
  makeAnnotation,
  planBatch,
  relocateAll,
  tableAt,
  tableCell,
  withRange,
  type Annotation,
  type AnnotationFailure,
  type BatchResult,
  type BatchTarget
} from "./model";
import type { AnnotationStore } from "./store";
import { targetIs } from "../../../ui/preview-utils";

/** What a picture re-find did for an annotation: swapped, or why not (`none`: the search found no other fitting picture). */
export type PictureOutcome = { replaced: true } | { replaced: false; none?: boolean; reason: string };

export interface AnnotationOptions {
  store: AnnotationStore;
  model: () => string;
  /** The language the AI writes in for this text (see `selectionOutputLanguage`). */
  language: (text: string) => string;
  /** One AI call behind the usage confirmation; rejects when the person declines or the call is stopped. */
  run: <Input, Output>(prepared: PreparedStep<Input, Output>, model: string, signal: AbortSignal) => Promise<string>;
  /** True when `notePath` is a card an argument map owns (such a note is AI-locked whatever its frontmatter says). */
  isManagedNote?: (notePath: string) => Promise<boolean>;
  /**
   * Swaps the book picture at or near `line` (0-based) of the note for another one found with `direction`, as the book's own "find another
   * picture" does; `signal` stops it. Absent (or a note that is no book chapter) answers with why not.
   */
  refindPicture?: (
    notePath: string,
    line: number,
    direction: { explains: string; search: string[] },
    signal: AbortSignal
  ) => Promise<PictureOutcome>;
}

interface Header {
  path: string | undefined;
  wrap: HTMLElement;
  status: HTMLElement;
  runButton: HTMLButtonElement;
  button: HTMLElement;
  badge: HTMLElement;
}

/** What a run or "clear all" did to a note no editor showed: a reading view has no undo of its own. */
interface FileUndo {
  /** The note's text before and after; absent when only annotations were cleared. */
  text?: { before: string; after: string };
  gone: readonly Annotation[];
  /** The step before, taken back by the next press: each press of 核對 is one. */
  earlier?: FileUndo;
}

interface Run {
  controller: AbortController;
  count: number;
  clock: RunClock;
}

const mermaidSyntax = mermaidSyntaxCheck(loadMermaid);
const CLEARED_MS = 15000;
const HIGHLIGHT = "vam-annotation";
const HIGHLIGHT_FAILED = "vam-annotation-failed";

const cmOf = (view: MarkdownView): EditorView | null =>
  (view.editor as unknown as { cm?: EditorView } | undefined)?.cm ?? null;
const pathOfCm = (cm: EditorView): string | undefined => cm.state.field(editorInfoField, false)?.file?.path;
let sequence = 0;
const newId = (): string => `a${Date.now().toString(36)}${(++sequence).toString(36)}`;

/**
 * Selection annotations in Markdown notes: the header button and its annotation mode, the small input box, the
 * highlights and their hover card, and the one-call batch run that writes the results straight into the note.
 */
export class MarkdownAnnotations extends Component {
  private readonly modes = new WeakMap<MarkdownView, boolean>();
  private readonly headers = new Map<MarkdownView, Header>();
  private readonly runs = new Map<string, Run>();
  /** The last run's outcome per note, shown in the header until the annotations change. */
  private readonly outcomes = new Map<string, { applied: number } | { cleared: number }>();
  private readonly fileUndos = new Map<string, FileUndo>();
  /** Picture annotations the last apply left for the picture re-find, per note (read and cleared by the run that made them). */
  private readonly pictureWork = new Map<string, PictureWork[]>();
  /** Which note each editor's marks were loaded for. */
  private readonly loaded = new WeakMap<EditorView, string>();
  private readonly editors = new Set<EditorView>();
  /** Table-cell highlights per editor (the editor's own marks are hidden under the table widget). */
  private readonly cellRanges = new Map<EditorView, { id: string; failed: boolean; range: Range }[]>();
  private box: { el: HTMLElement; close(): void } | null = null;
  private card: { el: HTMLElement; id: string; close(): void } | null = null;
  private cardTimer: number | null = null;
  private lastPopup = "";
  /** False once unloaded: late timers and run endings must not draw again. */
  private alive = false;

  private store: AnnotationStore;

  constructor(
    private readonly app: App,
    private readonly options: AnnotationOptions
  ) {
    super();
    this.store = options.store;
  }

  /** The saved store finished loading (it replaces the in-memory one): show its annotations in every open editor. */
  useStore(store: AnnotationStore): void {
    this.store = store;
    for (const cm of this.editors) this.loadMarks(cm);
  }

  /** The interface language changed: build the header controls again with the new words. */
  refreshLanguage(): void {
    for (const header of this.headers.values()) header.wrap.remove();
    this.headers.clear();
    this.syncHeaders();
  }

  readonly extension = annotationExtension({
    changed: (cm, replaced, before) => this.editorChanged(cm, replaced, before),
    drawn: cm => {
      this.editors.add(cm);
      if (this.loaded.get(cm) !== pathOfCm(cm)) window.setTimeout(() => this.loadMarks(cm), 0);
      this.drawCells(cm);
    },
    annotationsOf: state => this.list(state.field(editorInfoField, false)?.file?.path ?? ""),
    travelled: (cm, back, gone) => {
      const path = pathOfCm(cm);
      // After the edits of the same step are noted down.
      if (path) window.setTimeout(() => this.travelled(path, back, gone), 0);
    },
    destroyed: cm => {
      this.editors.delete(cm);
      this.cellRanges.delete(cm);
      this.paintHighlights();
    }
  });

  onload(): void {
    this.alive = true;
    const refresh = (): void => {
      this.syncHeaders();
      for (const cm of this.editors) if (this.loaded.get(cm) !== pathOfCm(cm)) this.loadMarks(cm);
    };
    this.registerEvent(this.app.workspace.on("layout-change", refresh));
    this.registerEvent(this.app.workspace.on("file-open", refresh));
    this.registerEvent(this.app.workspace.on("active-leaf-change", refresh));
    this.registerEvent(
      this.app.workspace.on("resize", () => {
        // Only where it stands: painted again, its Stop would lose the focus and a screen reader would say it again.
        for (const [view, { wrap }] of this.headers)
          if (this.runs.get(view.file?.path ?? "")?.count) placeHeader(view, wrap, true);
      })
    );
    this.app.workspace.onLayoutReady(refresh);
    this.registerEvent(
      this.app.workspace.on("editor-menu", (menu, editor, info) => {
        if (!(info instanceof MarkdownView) || !info.file || !editor.somethingSelected()) return;
        const view = info;
        // The view's editor reports note offsets even inside a table cell's own editor.
        const { from, to } = selectionOf(view.editor);
        menu.addItem(item =>
          item
            .setSection("title")
            .setTitle(t("ui.annotation_menu"))
            .setIcon("message-square-plus")
            .onClick(() => this.openAt(view, from, to, true, true))
        );
      })
    );
    this.registerEvent(
      this.app.vault.on("rename", (file, oldPath) => {
        this.store.renamed(oldPath, file.path);
        const outcome = this.outcomes.get(oldPath);
        this.outcomes.delete(oldPath);
        if (outcome) this.outcomes.set(file.path, outcome);
        this.fileUndos.delete(oldPath);
        this.syncHeaders();
      })
    );
    this.registerEvent(
      this.app.vault.on("delete", file => {
        this.store.deleted(file.path);
        this.outcomes.delete(file.path);
        this.fileUndos.delete(file.path);
      })
    );
    const afterSelection = (byKeyboard: boolean): void => {
      window.requestAnimationFrame(() => this.onSelectionDone(byKeyboard));
    };
    this.registerDomEvent(activeDocument, "pointerup", () => afterSelection(false));
    // While Shift is held the selection is still being made: every arrow press ends in a keyup of its own.
    this.registerDomEvent(activeDocument, "keyup", event => {
      if (event.key === "Shift" && !event.shiftKey) afterSelection(true);
    });
    this.registerDomEvent(activeDocument, "keydown", event => this.undoInReading(event));
    this.registerDomEvent(activeDocument, "pointermove", event => this.onHover(event));
    // A table cell editor opens on a click without changing the note: draw its highlight again.
    this.registerDomEvent(activeDocument, "focusin", () =>
      window.setTimeout(() => {
        for (const cm of this.editors) this.drawCells(cm);
      }, 0)
    );
  }

  onunload(): void {
    this.alive = false;
    for (const run of this.runs.values()) run.controller.abort();
    this.runs.clear();
    this.box?.close();
    this.card?.close();
    for (const header of this.headers.values()) header.wrap.remove();
    this.headers.clear();
    for (const cm of this.editors) cm.dispatch(marksOnly([]));
    highlightRegistry()?.delete(HIGHLIGHT);
    highlightRegistry()?.delete(HIGHLIGHT_FAILED);
    void this.store.flush();
  }

  /** The command: annotate the selection of the active note. */
  annotateSelection(checking: boolean): boolean {
    const view = this.app.workspace.getActiveViewOfType(MarkdownView);
    if (!view?.file || view.getMode() !== "source" || !view.editor.somethingSelected()) return false;
    if (!checking) {
      const { from, to } = selectionOf(view.editor);
      this.openAt(view, from, to, true, true);
    }
    return true;
  }

  /** Command palette: run the active note's annotations (the header button can be out of sight, e.g. in a sidebar). */
  runActiveNote(checking: boolean): boolean {
    const path = this.app.workspace.getActiveFile()?.path;
    if (!path || this.runs.has(path) || !this.runnable(path)) return false;
    if (!checking) void this.runNote(path);
    return true;
  }

  // ── annotations of a note ─────────────────────────────────────────────

  private markdownViews(path?: string): MarkdownView[] {
    return this.app.workspace
      .getLeavesOfType("markdown")
      .map(leaf => leaf.view)
      .filter((view): view is MarkdownView => view instanceof MarkdownView && (!path || view.file?.path === path));
  }

  private editorsOf(path: string): EditorView[] {
    return [...this.editors].filter(cm => pathOfCm(cm) === path && this.loaded.get(cm) === path);
  }

  /** Loads the stored annotations of the editor's note into its marks, re-anchoring them to the text. */
  private loadMarks(cm: EditorView): void {
    const path = pathOfCm(cm);
    if (!this.alive || !path || !this.editors.has(cm)) return;
    const stored = this.store.get(path);
    // The note's text has not loaded yet: anchoring now would mark every annotation as changed.
    if (stored.length && cm.state.doc.length === 0) return;
    const { located, orphans } = relocateAll(cm.state.doc.toString(), stored);
    this.loaded.set(cm, path);
    if (stored.length) this.store.set(path, [...located, ...orphans]);
    cm.dispatch(marksOnly(located.map(markOf)));
    this.syncHeaders();
  }

  private editorChanged(cm: EditorView, replaced: boolean, before: ReadonlySet<string>): void {
    const path = pathOfCm(cm);
    if (replaced || !path || this.loaded.get(cm) !== path) {
      this.loaded.delete(cm);
      window.setTimeout(() => this.loadMarks(cm), 0);
      return;
    }
    // The run of a reading view undone here, by the editor: its annotations come back with the text.
    const undo = this.fileUndos.get(path);
    if (undo?.text?.before === cm.state.doc.toString()) window.setTimeout(() => this.travelled(path, undo.gone, []), 0);
    if (!before.size && !this.store.get(path).length) return;
    const doc = cm.state.doc.toString();
    const marks = new Map(markedRanges(cm).map(mark => [mark.id, mark]));
    const next: Annotation[] = [];
    let removed = false;
    for (const annotation of this.store.get(path)) {
      const mark = marks.get(annotation.id);
      if (mark) next.push(withRange(doc, annotation, mark.from, mark.to));
      // A marked annotation whose text was deleted goes; an orphan (never marked) stays.
      else if (before.has(annotation.id)) removed = true;
      else next.push(annotation);
    }
    this.store.set(path, next);
    if (removed) this.syncHeaders();
  }

  /** Annotations an undo brought back, or a redo took away again. */
  private travelled(path: string, back: readonly Annotation[], gone: readonly Annotation[]): void {
    if (!this.alive) return;
    this.fileUndos.delete(path);
    const list = this.list(path);
    const left = new Set(gone.map(item => item.id));
    const were = new Map(back.map(item => [item.id, item]));
    if (!were.size && !list.some(item => left.has(item.id))) return;
    // One still in the note takes its old words back and keeps what was written on it since.
    const next = list
      .filter(item => !left.has(item.id))
      .map(item => {
        const was = were.get(item.id);
        were.delete(item.id);
        return was ? { ...was, instruction: item.instruction } : item;
      });
    next.push(...were.values());
    const doc = this.editorsOf(path)[0]?.state.doc.toString();
    if (doc === undefined) this.update(path, next, false);
    else {
      const { located, orphans } = relocateAll(doc, next);
      this.update(path, [...located, ...orphans], false);
    }
  }

  /** Mod+Z in a reading view: what the last run or "clear all" did to its note goes back, the annotations too. */
  private undoInReading(event: KeyboardEvent): void {
    if (event.key.toLowerCase() !== "z" || event.shiftKey || event.altKey || !(event.metaKey || event.ctrlKey)) return;
    const view = this.app.workspace.getActiveViewOfType(MarkdownView);
    const path = view?.file?.path;
    const undo = path ? this.fileUndos.get(path) : undefined;
    if (!view || !path || view.getMode() === "source" || this.runs.has(path)) return;
    // Another tab edits this note: the step is in that editor's own undo.
    const editing = this.outcomes.has(path) ? this.markdownViews(path).find(item => item.getMode() === "source") : null;
    if (!undo && !editing) return;
    if (targetIs(event.target, Element) && event.target.closest("input, textarea, [contenteditable='true']")) return;
    event.preventDefault();
    event.stopPropagation();
    if (editing) editing.editor.undo();
    else if (undo) void this.undoFile(path, undo).catch(error => errorNotice(error));
  }

  private async undoFile(path: string, undo: FileUndo): Promise<void> {
    const file = this.app.vault.getAbstractFileByPath(path);
    if (undo.text && file instanceof TFile) {
      const { before, after } = undo.text;
      let same = true;
      await this.app.vault.process(file, data => {
        same = data === after;
        return same ? before : data;
      });
      if (!same) return void new Notice(t("ui.annotation_undo_edited"));
    }
    this.travelled(path, undo.gone, []);
    if (undo.earlier) this.fileUndos.set(path, undo.earlier);
  }

  private list(path: string): Annotation[] {
    return this.store.get(path);
  }

  /** Saves the list and shows it in every editor of the note. `undoable`: the annotations that leave with it are an undo step. */
  private update(path: string, next: readonly Annotation[], undoable = true): void {
    const gone = undoable ? this.list(path).filter(item => !next.some(other => other.id === item.id)) : [];
    this.store.set(path, next);
    this.outcomes.delete(path);
    if (gone.length) {
      this.fileUndos.set(path, { gone });
      this.undoEditor(path)?.dispatch({ effects: annotationsGone.of(gone) });
    }
    for (const cm of this.editorsOf(path)) {
      const shown = new Map(markedRanges(cm).map(mark => [mark.id, mark]));
      const doc = cm.state.doc.toString();
      // Marked annotations keep their mark's range; a new one is marked where its text is; orphans stay unmarked.
      const marks = next.flatMap(item => {
        if (doc.slice(item.from, item.to) === item.text) return [markOf(item)];
        const mark = shown.get(item.id);
        return mark ? [{ ...mark, failed: !!item.failure }] : [];
      });
      cm.dispatch(marksOnly(marks));
    }
    this.syncHeaders();
  }
  /** The one editor of the note where the user would press undo: the one in use, else one that is edited in, else a reading view's own. */
  private undoEditor(path: string): EditorView | undefined {
    const active = this.app.workspace.getActiveViewOfType(MarkdownView);
    const here = active?.file?.path === path && active.getMode() === "source" ? cmOf(active) : null;
    const editors = this.editorsOf(path);
    return editors.find(cm => cm === here) ?? this.sourceEditor(path) ?? editors[0];
  }

  // ── adding ────────────────────────────────────────────────────────────

  /** After the mouse the cursor goes into the box; after the keyboard it stays in the note, where the next key belongs. */
  private onSelectionDone(byKeyboard: boolean): void {
    if (!this.alive || this.box || this.card) return;
    const view = this.app.workspace.getActiveViewOfType(MarkdownView);
    if (!view?.file || view.getMode() !== "source" || !this.modes.get(view)) return;
    if (!view.containerEl.contains(activeDocument.activeElement)) return;
    if (!view.editor.somethingSelected()) {
      this.lastPopup = "";
      return;
    }
    const { from, to } = selectionOf(view.editor);
    const key = `${view.file.path}:${from}:${to}`;
    if (key === this.lastPopup) return;
    this.lastPopup = key;
    this.openAt(view, from, to, !byKeyboard);
    if (byKeyboard) this.closeOnNextKey();
  }

  /** The popup opened beside a keyboard selection goes as soon as the person goes on in the note (a key, or dictated text). */
  private closeOnNextKey(): void {
    const popup = this.box ?? this.card;
    if (!popup) return;
    const doc = activeDocument;
    const stop = (): void => {
      doc.removeEventListener("keydown", goOn, true);
      doc.removeEventListener("input", goOn, true);
    };
    const goOn = (event: Event): void => {
      if (this.box !== popup && this.card !== popup) return stop();
      if (targetIs(event.target, Node) && popup.el.contains(event.target)) return;
      stop();
      popup.close();
      if (!("key" in event) || event.key !== "Escape") return;
      // Escape only puts the popup away: the editor would drop the selection too.
      event.preventDefault();
      event.stopPropagation();
    };
    doc.addEventListener("keydown", goOn, true);
    doc.addEventListener("input", goOn, true);
  }

  /** A selection inside an annotation opens that annotation; any other selection opens the input box. `asked`: by the command or the menu. */
  private openAt(view: MarkdownView, from: number, to: number, focus = true, asked = false): void {
    const path = view.file?.path;
    if (!path) return;
    const existing = annotationAt(
      this.list(path).filter(item => item.failure !== "changed" || this.isShown(path, item.id)),
      from,
      to
    );
    const rect = selectionRect(view, from, to);
    if (existing) {
      this.showCard(path, existing.id, rect, asked);
      return;
    }
    this.openBox(view, path, from, to, rect, focus);
  }

  private isShown(path: string, id: string): boolean {
    return this.editorsOf(path).some(cm => markedRanges(cm).some(mark => mark.id === id));
  }

  private openBox(view: MarkdownView, path: string, from: number, to: number, rect: DOMRect, focus: boolean): void {
    this.box?.close();
    this.card?.close();
    const el = activeDocument.body.createDiv({ cls: "vam-annotation-box" });
    el.setAttribute("role", "dialog");
    el.setAttribute("aria-label", t("ui.annotation_menu"));
    const input = el.createEl("textarea", { cls: "vam-annotation-input" });
    input.rows = 2;
    input.placeholder = t("ui.annotation_placeholder");
    const save = el.createEl("button", { cls: "mod-cta", text: t("ui.annotation_add") });
    const commit = (): void => {
      const instruction = input.value.trim();
      if (!instruction) {
        input.focus();
        return;
      }
      const doc = view.editor.getValue();
      const annotation = makeAnnotation(doc, from, to, instruction, newId());
      close();
      if (!annotation || view.file?.path !== path) return;
      const list = this.list(path);
      const clash = annotationAt(
        list.filter(item => item.failure !== "changed" || this.isShown(path, item.id)),
        annotation.from,
        annotation.to
      );
      if (clash) {
        this.showCard(path, clash.id, rect);
        return;
      }
      this.update(
        path,
        [...list, annotation].sort((a, b) => a.from - b.from)
      );
    };
    input.addEventListener("keydown", event => {
      if (event.key === "Enter" && !event.shiftKey && !event.isComposing) {
        event.preventDefault();
        commit();
      } else if (event.key === "Escape") {
        event.preventDefault();
        close();
        view.editor.focus();
      }
    });
    save.addEventListener("click", commit);
    const outside = (event: PointerEvent): void => {
      if (targetIs(event.target, Node) && !el.contains(event.target)) close();
    };
    const close = (): void => {
      activeDocument.removeEventListener("pointerdown", outside, true);
      el.remove();
      if (this.box?.el === el) this.box = null;
    };
    activeDocument.addEventListener("pointerdown", outside, true);
    this.box = { el, close };
    place(el, rect, 320);
    if (focus) input.focus();
  }

  // ── hover card ────────────────────────────────────────────────────────

  private onHover(event: PointerEvent): void {
    const target = targetIs(event.target, Element) ? event.target : null;
    if (!target) return;
    if (this.card && (this.card.el.contains(target) || this.cardTimer === null)) {
      if (this.card.el.contains(target)) this.cancelCardClose();
    }
    const markEl = target.closest<HTMLElement>("[data-vam-annotation]");
    let id = markEl?.dataset.vamAnnotation;
    let rect = markEl?.getBoundingClientRect();
    if (!id) {
      const hit = this.cellAt(event.clientX, event.clientY);
      if (hit) ({ id, rect } = hit);
    }
    const path = id ? this.markdownViews().find(item => item.containerEl.contains(target))?.file?.path : undefined;
    if (id && rect && path && !this.runs.has(path)) {
      this.cancelCardClose();
      if (this.card?.id !== id && !this.box) this.showCard(path, id, rect);
      return;
    }
    if (
      this.card &&
      !this.card.el.contains(target) &&
      this.cardTimer === null &&
      !this.card.el.contains(activeDocument.activeElement)
    )
      this.cardTimer = window.setTimeout(() => {
        this.cardTimer = null;
        this.card?.close();
      }, 400);
  }

  private cancelCardClose(): void {
    if (this.cardTimer !== null) window.clearTimeout(this.cardTimer);
    this.cardTimer = null;
  }

  private cellAt(x: number, y: number): { id: string; rect: DOMRect } | null {
    for (const ranges of this.cellRanges.values())
      for (const item of ranges)
        for (const rect of Array.from(item.range.getClientRects()))
          if (x >= rect.left && x <= rect.right && y >= rect.top && y <= rect.bottom) return { id: item.id, rect };
    return null;
  }

  private showCard(path: string, id: string, rect: DOMRect, focus = false): void {
    const annotation = this.list(path).find(item => item.id === id);
    if (!annotation) return;
    this.card?.close();
    this.cancelCardClose();
    // Opened with the keyboard: closing it by a key or a button gives the cursor back to where it was.
    const from = focus ? activeDocument.activeElement : null;
    const el = activeDocument.body.createDiv({ cls: "vam-annotation-card" });
    el.setAttribute("role", "dialog");
    el.setAttribute("aria-label", t("ui.annotation_card"));
    if (annotation.failure) {
      const reason = el.createEl("p", { cls: "vam-annotation-reason", text: failureText(annotation.failure) });
      if (annotation.failureNote) reason.createSpan({ text: ` ${annotation.failureNote}` });
    }
    // Its text is gone from the note: this is the one place that still shows which it was.
    const orphan = annotation.failure === "changed" && !this.isShown(path, id);
    if (orphan) el.createEl("p", { cls: "vam-annotation-quote", text: annotation.text });
    const input = el.createEl("textarea", { cls: "vam-annotation-input" });
    input.rows = 2;
    input.value = annotation.instruction;
    const actions = el.createDiv({ cls: "vam-annotation-actions" });
    const remove = actions.createEl("button", { text: t("ui.annotation_delete") });
    const save = actions.createEl("button", { cls: "mod-cta", text: t("ui.annotation_save") });
    // While the note runs, its result belongs to the instruction that was sent: no edits until it ends.
    const running = this.runs.has(path);
    input.readOnly = running;
    save.disabled = running;
    remove.disabled = running;
    const commit = (): void => {
      const instruction = input.value.trim();
      if (!instruction || this.runs.has(path)) return;
      this.update(
        path,
        this.list(path).map(item =>
          item.id === id
            ? { ...item, instruction, failure: orphan ? item.failure : undefined, failureNote: undefined }
            : item
        )
      );
      leave();
    };
    save.addEventListener("click", commit);
    remove.addEventListener("click", () => {
      if (this.runs.has(path)) return;
      this.update(
        path,
        this.list(path).filter(item => item.id !== id)
      );
      leave();
    });
    input.addEventListener("keydown", event => {
      if (event.key === "Enter" && !event.shiftKey && !event.isComposing) {
        event.preventDefault();
        commit();
      } else if (event.key === "Escape") {
        event.preventDefault();
        leave();
      }
    });
    el.addEventListener("pointerenter", () => this.cancelCardClose());
    const outside = (event: PointerEvent): void => {
      if (targetIs(event.target, Node) && !el.contains(event.target)) close();
    };
    const close = (): void => {
      activeDocument.removeEventListener("pointerdown", outside, true);
      el.remove();
      if (this.card?.el === el) this.card = null;
    };
    const leave = (): void => {
      close();
      if (targetIs(from, HTMLElement) && from.isConnected) from.focus({ preventScroll: true });
    };
    activeDocument.addEventListener("pointerdown", outside, true);
    this.card = { el, id, close };
    place(el, rect, 300);
    if (focus) input.focus();
  }

  // ── table cells ───────────────────────────────────────────────────────

  /** Finds the rendered table cell of each annotation inside a table and highlights its text there. */
  private drawCells(cm: EditorView): void {
    if (!this.alive || !cm.dom.isConnected) return;
    const marks = markedRanges(cm);
    if (!marks.length && !this.cellRanges.has(cm)) return;
    const doc = cm.state.doc.toString();
    const widgets = Array.from(cm.dom.querySelectorAll<HTMLElement>(".cm-table-widget"));
    const found: { id: string; failed: boolean; range: Range }[] = [];
    if (widgets.length) {
      const positions = widgets.map(widget => {
        try {
          return cm.posAtDOM(widget);
        } catch {
          return -1;
        }
      });
      for (const mark of marks) {
        const table = tableAt(doc, mark.from);
        if (!table) continue;
        const widget = widgets.find((_item, index) => positions[index] >= table.from && positions[index] <= table.to);
        if (!widget) continue;
        const cell = tableCell(doc, table, mark.from);
        const rowEl = widget.querySelectorAll("tr")[cell.row];
        const cellEl = rowEl?.querySelectorAll(":scope > th, :scope > td")[cell.col];
        const container = cellEl?.querySelector(".cm-content") ?? cellEl?.querySelector(".table-cell-wrapper");
        const range = container ? textRange(container, doc.slice(mark.from, mark.to)) : null;
        if (range) found.push({ id: mark.id, failed: mark.failed, range });
      }
    }
    if (found.length) this.cellRanges.set(cm, found);
    else if (!this.cellRanges.delete(cm)) return;
    this.paintHighlights();
  }

  private paintHighlights(): void {
    const registry = highlightRegistry();
    if (!this.alive || !registry || typeof Highlight === "undefined") return;
    const plain: Range[] = [];
    const failed: Range[] = [];
    for (const ranges of this.cellRanges.values())
      for (const item of ranges) (item.failed ? failed : plain).push(item.range);
    registry.set(HIGHLIGHT, new Highlight(...plain));
    registry.set(HIGHLIGHT_FAILED, new Highlight(...failed));
  }

  // ── header ────────────────────────────────────────────────────────────

  private syncHeaders(): void {
    if (!this.alive) return;
    const views = new Set(this.markdownViews());
    for (const [view, header] of this.headers)
      if (!views.has(view) || !header.wrap.isConnected) {
        header.wrap.remove();
        this.headers.delete(view);
      }
    for (const view of views) this.paintHeader(view);
  }

  private paintHeader(view: MarkdownView): void {
    let header = this.headers.get(view);
    if (!header) {
      header = this.createHeader(view) ?? undefined;
      if (!header) return;
      this.headers.set(view, header);
    }
    const path = view.file?.path;
    header.path = path;
    placeHeader(view, header.wrap, !!path && !!this.runs.get(path)?.count);
    header.wrap.hidden = !path;
    if (!path) return;
    const list = this.list(path);
    const failed = list.filter(item => item.failure).length;
    const run = this.runs.get(path);
    const outcome = this.outcomes.get(path);
    // Reading shows no annotations and takes none: the mode belongs to editing.
    const mode = !!this.modes.get(view) && view.getMode() === "source";
    header.button.toggleClass("is-active", mode);
    header.button.setAttribute("aria-pressed", String(mode));
    header.badge.setText(list.length ? String(list.length) : "");
    header.badge.hidden = !list.length;
    header.status.empty();
    header.status.removeClass("is-running");
    header.runButton.hidden = true;
    header.runButton.toggleClass("mod-cta", true);
    if (run?.count) {
      header.status.addClass("is-running");
      const words = header.status.createSpan({ text: t("ui.annotation_running_0", run.count) });
      showRunTime(words, run.clock);
      const stop = header.status.createEl("button", { cls: "vam-annotation-stop", text: t("ui.annotation_stop") });
      stop.addEventListener("click", () => run.controller.abort());
      return;
    }
    const parts: string[] = [];
    if (outcome) {
      const undo = Platform.isMacOS ? "⌘" : "Ctrl+";
      // Said only where the key does something: a picture that was swapped has no undo while the note is only read.
      const undoable = this.fileUndos.has(path) || this.markdownViews(path).some(item => item.getMode() === "source");
      if ("applied" in outcome)
        parts.push(
          undoable
            ? t("ui.annotation_applied_0_1", outcome.applied, undo)
            : t("ui.annotation_applied_0", outcome.applied)
        );
      else parts.push(t("ui.annotation_cleared_0_1", outcome.cleared, undo));
    }
    if (!parts.length && !failed && mode) parts.push(t("ui.annotation_mode_hint"));
    header.status.setText(parts.join(" · "));
    if (failed) {
      if (parts.length) header.status.appendText(" · ");
      const which = header.status.createEl("button", {
        cls: "vam-annotation-stop",
        text: t("ui.annotation_unapplied_0", failed)
      });
      which.addEventListener("click", () => this.pickFailed(view, path, which.getBoundingClientRect()));
    }
    const runnable = this.runnable(path);
    if (runnable > 0) {
      header.runButton.hidden = false;
      header.runButton.setText(t("ui.annotation_run_0", runnable));
    }
  }

  /** The annotations that were not applied, by the words they stand on: one opens at once, several are a menu. */
  private pickFailed(view: MarkdownView, path: string, rect: DOMRect): void {
    const failed = this.list(path).filter(item => item.failure);
    if (failed.length === 1) return this.openFailed(view, path, failed[0], rect);
    const menu = new Menu();
    for (const item of failed) {
      const words = item.text.replace(/\s+/g, " ");
      menu.addItem(row =>
        row
          // Cut: inside, the row only tells the annotations apart; picking it shows the words in the note or whole on the card.
          .setTitle(words.length > 32 ? `${words.slice(0, 32)}…` : words)
          .onClick(() => this.openFailed(view, path, item, rect))
      );
    }
    menu.showAtPosition({ x: rect.left, y: rect.bottom });
  }
  /** Opens the card of one: beside its words where the editor shows them, else at `rect`. */
  private openFailed(view: MarkdownView, path: string, item: Annotation, rect: DOMRect): void {
    const cm = view.getMode() === "source" ? cmOf(view) : null;
    const mark = cm ? markedRanges(cm).find(other => other.id === item.id) : undefined;
    if (!mark) return this.showCard(path, item.id, rect, true);
    const [from, to] = [view.editor.offsetToPos(mark.from), view.editor.offsetToPos(mark.to)];
    view.editor.scrollIntoView({ from, to }, true);
    window.requestAnimationFrame(() => {
      if (this.alive && view.file?.path === path)
        this.showCard(path, item.id, selectionRect(view, mark.from, mark.to), true);
    });
  }

  /** Annotations a run would send: all but those whose text is gone from the note. */
  private runnable(path: string): number {
    const list = this.list(path);
    return list.length - list.filter(item => item.failure === "changed" && !this.isShown(path, item.id)).length;
  }

  private createHeader(view: MarkdownView): Header | null {
    const actions = (view as unknown as { actionsEl?: HTMLElement }).actionsEl;
    if (!actions) return null;
    const wrap = createDiv({ cls: "vam-annotation-header" });
    const status = wrap.createSpan({ cls: "vam-annotation-status" });
    status.setAttribute("role", "status");
    const runButton = wrap.createEl("button", { cls: "vam-annotation-run mod-cta" });
    runButton.addEventListener("click", () => {
      const path = view.file?.path;
      if (path) void this.runNote(path);
    });
    const button = wrap.createDiv({ cls: "clickable-icon view-action vam-annotation-button" });
    button.setAttribute("aria-label", t("ui.annotation_mode_toggle"));
    setIcon(button.createSpan({ cls: "vam-annotation-icon" }), "message-square");
    const badge = button.createSpan({ cls: "vam-annotation-badge" });
    const caret = button.createSpan({ cls: "vam-annotation-caret" });
    setIcon(caret, "chevron-down");
    caret.setAttribute("aria-label", t("ui.annotation_more"));
    button.addEventListener("click", event => {
      if (caret.contains(event.target as Node)) {
        const path = view.file?.path;
        const menu = new Menu();
        menu.addItem(item =>
          item
            .setTitle(t("ui.annotation_clear_all"))
            .setIcon("trash-2")
            .setDisabled(!path || !this.list(path).length || (!!path && this.runs.has(path)))
            .onClick(() => {
              if (path) this.clearAll(path);
            })
        );
        menu.showAtMouseEvent(event);
        return;
      }
      const reading = view.getMode() !== "source";
      this.modes.set(view, reading || !this.modes.get(view));
      this.lastPopup = "";
      if (reading) void editNow(view).then(() => this.syncHeaders());
      else this.paintHeader(view);
    });
    placeHeader(view, wrap);
    return { path: view.file?.path, wrap, status, runButton, button, badge };
  }

  /** Takes all annotations off the note; undo brings them back, and the header says so for as long as a notice would. */
  private clearAll(path: string): void {
    const cleared = this.list(path).length;
    this.update(path, []);
    const outcome = { cleared };
    this.outcomes.set(path, outcome);
    this.syncHeaders();
    window.setTimeout(() => {
      if (this.outcomes.get(path) !== outcome) return;
      this.outcomes.delete(path);
      this.syncHeaders();
    }, CLEARED_MS);
  }

  // ── running ───────────────────────────────────────────────────────────

  private async managed(path: string): Promise<boolean> {
    try {
      return (await this.options.isManagedNote?.(path)) ?? false;
    } catch {
      /* An unreadable map cannot name its cards; the note's own frontmatter decides. */
      return false;
    }
  }

  /** Why AI may not write this note's text (AI lock, a legacy AI card), or null. */
  private textRefusal(text: string): string | null {
    if (noteTextAiLocked(text, parseYaml)) return t("ui.ai_locked_notice");
    if (legacyAiCardText(text, parseYaml)) return t("ui.ai_locked_notice");
    return null;
  }

  private async locked(path: string, text: string): Promise<string | null> {
    if (await this.managed(path)) return t("ui.ai_locked_notice");
    return this.textRefusal(text);
  }

  /** An editing (source or live preview) editor of the note with its marks loaded; a reading view's editor lags the file. */
  private sourceEditor(path: string): EditorView | null {
    for (const view of this.markdownViews(path)) {
      const cm = view.getMode() === "source" ? cmOf(view) : null;
      if (cm && this.loaded.get(cm) === path) return cm;
    }
    return null;
  }

  /** The note's text and its annotations as they are now: from an editing editor, else from the file. */
  private async snapshot(path: string): Promise<{ doc: string; annotations: Annotation[] } | null> {
    const cm = this.sourceEditor(path);
    if (cm) {
      const doc = cm.state.doc.toString();
      const marks = new Map(markedRanges(cm).map(mark => [mark.id, mark]));
      const annotations = this.list(path).flatMap(item => {
        const mark = marks.get(item.id);
        return mark ? [withRange(doc, item, mark.from, mark.to)] : [];
      });
      return { doc, annotations };
    }
    const file = this.app.vault.getAbstractFileByPath(path);
    if (!(file instanceof TFile)) return null;
    const doc = await this.app.vault.read(file);
    return { doc, annotations: relocateAll(doc, this.list(path)).located };
  }

  /** Whether a selection in this view opens the annotation box. */
  isMarking(view: MarkdownView): boolean {
    return view.getMode() === "source" && !!this.modes.get(view);
  }
  /** The note's text as it is now, also what an editor has not saved yet; undefined when there is no such note. */
  async textOf(path: string): Promise<string | undefined> {
    const cm = this.sourceEditor(path);
    if (cm) return cm.state.doc.toString();
    const file = this.app.vault.getAbstractFileByPath(path);
    return file instanceof TFile ? this.app.vault.read(file) : undefined;
  }
  /** AI may not write this note: it is locked, or a map keeps it. */
  async isLocked(path: string, text: string): Promise<boolean> {
    return (await this.locked(path, text)) !== null;
  }
  /** Writes `after` when the note still says `before`. An editing editor takes it as one step of its undo; a reading view's Mod+Z takes it back too, unless it is an undo itself. */
  async writeText(path: string, before: string, after: string, undo = false): Promise<"written" | "edited" | "failed"> {
    const cm = this.sourceEditor(path);
    if (cm) {
      if (cm.state.doc.toString() !== before) return "edited";
      // Only what differs, so the cursor and the annotations around it stay where they are.
      let from = 0;
      while (from < before.length && before[from] === after[from]) from++;
      let end = 0;
      while (end < Math.min(before.length, after.length) - from && before.at(-1 - end) === after.at(-1 - end)) end++;
      cm.dispatch({
        changes: { from, to: before.length - end, insert: after.slice(from, after.length - end) },
        userEvent: "vam.check"
      });
      return "written";
    }
    const file = this.app.vault.getAbstractFileByPath(path);
    if (!(file instanceof TFile)) return "failed";
    let same = false;
    await this.app.vault.process(file, data => {
      same = data === before;
      return same ? after : data;
    });
    if (!same) return "edited";
    const last = this.fileUndos.get(path);
    if (undo && last?.earlier) this.fileUndos.set(path, last.earlier);
    else if (undo) this.fileUndos.delete(path);
    else {
      const follows = last && (!last.text || last.text.after === before);
      this.fileUndos.set(path, { text: { before, after }, gone: [], ...(follows ? { earlier: last } : {}) });
    }
    return "written";
  }

  private async runNote(path: string): Promise<void> {
    if (this.runs.has(path)) return;
    // Taken before any await: a second click while this one checks is ignored, and stop/unload reach it.
    // Stop: goes on, it works on this note and not on a map; its line and Stop stand at the top of the note.
    const run: Run = { controller: new AbortController(), count: 0, clock: new RunClock("one") };
    this.runs.set(path, run);
    this.box?.close();
    this.card?.close();
    try {
      const snap = await this.snapshot(path);
      if (!snap || run.controller.signal.aborted) return;
      const refusal = await this.locked(path, snap.doc);
      if (refusal) {
        new Notice(refusal);
        return;
      }
      const { doc, annotations } = snap;
      if (!annotations.length || run.controller.signal.aborted) return;
      const targets = batchTargets(doc, annotations);
      const context = batchContext(doc, targets);
      const prepared = prepareStep(annotateStep, {
        note: context.text,
        mode: context.mode,
        targets,
        language: this.options.language(annotations.map(item => item.text).join("\n"))
      });
      run.count = annotations.length;
      this.outcomes.delete(path);
      this.pictureWork.delete(path);
      this.syncHeaders();
      const raw = await this.options.run(prepared, this.options.model(), run.controller.signal);
      if (run.controller.signal.aborted) return;
      let results: BatchResult[];
      try {
        results = prepared.parse(raw);
      } catch {
        // An unreadable reply writes nothing: every annotation stays, marked "AI returned nothing", and can run again.
        results = [];
        new Notice(t("ui.annotation_reply_unreadable"));
      }
      const cleaned = new Map<string, string>();
      for (const result of results)
        if (result.status === "ok")
          cleaned.set(
            result.target,
            await intakeAiMarkdownChecked(result.replacement, { kind: "selection-insert" }, mermaidSyntax)
          );
      if (run.controller.signal.aborted) return;
      await this.apply(path, targets, results, cleaned, run.controller.signal);
      const pictures = this.pictureWork.get(path) ?? [];
      this.pictureWork.delete(path);
      if (pictures.length && !run.controller.signal.aborted)
        await this.runPictures(path, pictures, run.controller.signal);
    } catch (error) {
      if (!run.controller.signal.aborted) errorNotice(error);
    } finally {
      if (this.runs.get(path) === run) this.runs.delete(path);
      this.syncHeaders();
    }
  }

  private async apply(
    path: string,
    targets: ReturnType<typeof batchTargets>,
    results: readonly BatchResult[],
    cleaned: ReadonlyMap<string, string>,
    signal: AbortSignal
  ): Promise<void> {
    const ids = new Set(targets.flatMap(target => target.annotations.map(item => item.id)));
    const markAll = (failure: AnnotationFailure): void => {
      const list = this.list(path).map(item =>
        ids.has(item.id) ? { ...item, failure, failureNote: undefined } : item
      );
      this.update(path, list);
    };
    // AI lock and legacy AI card admission again, on the text as it is now.
    const managed = await this.managed(path);
    if (signal.aborted) return;
    if (managed) {
      markAll("locked");
      return;
    }
    const clean = (target: BatchTarget, replacement: string): string => cleaned.get(target.id) ?? replacement;
    const cm = this.sourceEditor(path);
    if (cm) {
      const doc = cm.state.doc.toString();
      if (this.textRefusal(doc)) {
        markAll("locked");
        return;
      }
      const marks = new Map(markedRanges(cm).map(mark => [mark.id, { from: mark.from, to: mark.to }]));
      const before = this.list(path);
      const settled = settle(
        doc,
        before,
        marks,
        targets,
        results,
        clean,
        aiWordsIn(path, cardText(this.app, path, doc))
      );
      const gone = goneFrom(before, settled);
      const effects: StateEffect<unknown>[] = [
        setAnnotationMarks.of(settled.remaining.filter(item => settled.shown.has(item.id)).map(markOf))
      ];
      if (gone.length) effects.push(annotationsGone.of(gone));
      cm.dispatch({
        changes: settled.changes,
        effects,
        userEvent: "vam.annotations"
      });
      this.finish(path, settled.remaining, settled.applied);
      this.pictureWork.set(path, settled.pictures);
      return;
    }
    // No editing view (reading view only, or the note was closed): edit the file itself, checked against its text now.
    const file = this.app.vault.getAbstractFileByPath(path);
    if (!(file instanceof TFile) || !this.markdownViews(path).length) {
      markAll("closed");
      return;
    }
    let settled: Settled | null = null;
    let refused = false;
    let undo: FileUndo | null = null;
    await this.app.vault.process(file, data => {
      if (signal.aborted) return data;
      if (this.textRefusal(data)) {
        refused = true;
        return data;
      }
      // Only an unambiguous place is written; a target that cannot be pinned down is reported as changed.
      const ranges = new Map<string, { from: number; to: number }>();
      for (const item of this.list(path)) {
        const at = locateExact(data, item);
        if (at && ![...ranges.values()].some(other => at.from < other.to && other.from < at.to))
          ranges.set(item.id, at);
      }
      const before = this.list(path);
      settled = settle(data, before, ranges, targets, results, clean, aiWordsIn(path, cardText(this.app, path, data)));
      undo = { text: { before: data, after: settled.newDoc }, gone: goneFrom(before, settled) };
      return settled.newDoc;
    });
    if (refused) markAll("locked");
    else if (settled) {
      this.finish(path, (settled as Settled).remaining, (settled as Settled).applied);
      this.pictureWork.set(path, (settled as Settled).pictures);
      if (undo && (settled as Settled).applied) this.fileUndos.set(path, undo);
    }
  }

  /**
   * The picture annotations, one after another and after the text edits (the run stays "running" meanwhile; Stop ends the one in
   * progress and leaves the rest). Each picture line is read from the annotation's place in the note as it is now. A swap removes the
   * annotation and counts as applied; anything else keeps it with the reason.
   */
  private async runPictures(path: string, pictures: readonly PictureWork[], signal: AbortSignal): Promise<void> {
    let swapped = 0;
    const done = this.outcomes.get(path);
    const base = done && "applied" in done ? done.applied : 0;
    try {
      for (const picture of pictures) {
        if (signal.aborted) break;
        try {
          if (await this.runPicture(path, picture, signal)) swapped++;
        } catch (error) {
          if (signal.aborted) break;
          // One picture that failed keeps its annotation with the reason; the others still get their turn.
          this.keepPicture(path, picture.id, "picture", error instanceof Error ? error.message : String(error));
        }
        this.runs.get(path)?.clock.moved();
      }
    } finally {
      // update() clears the shown count at each change; put back the text edits' count plus the swaps.
      if (base + swapped) this.outcomes.set(path, { applied: base + swapped });
    }
  }
  /** True when the picture was replaced. */
  private async runPicture(path: string, picture: PictureWork, signal: AbortSignal): Promise<boolean> {
    const snap = await this.snapshot(path);
    const item = snap?.annotations.find(entry => entry.id === picture.id);
    if (!snap || signal.aborted) return false;
    if (!item) {
      // Its text is gone from the note: kept with the reason, like a text annotation whose original changed.
      this.keepPicture(path, picture.id, "changed");
      return false;
    }
    const line = snap.doc.slice(0, item.from).split("\n").length - 1;
    const result: PictureOutcome = this.options.refindPicture
      ? await this.options.refindPicture(path, line, picture, signal)
      : { replaced: false, reason: t("ui.annotation_picture_not_book") };
    if (result.replaced) await this.keepUndoBeside(path, snap.doc);
    if (signal.aborted) return false;
    if (result.replaced) {
      this.update(
        path,
        this.list(path).filter(entry => entry.id !== picture.id),
        // The picture is no edit of the text here: undo would bring back only the annotation.
        false
      );
      return true;
    }
    const failureNote = result.none ? t("ui.annotation_picture_none_0", picture.explains) : result.reason;
    this.keepPicture(path, picture.id, "picture", failureNote);
    return false;
  }
  /**
   * A picture was swapped in a note that is only read, after the text edits of the same run: undoing those keeps the new picture.
   * When its lines are not found once in the old text, those edits can't be taken back any more.
   */
  private async keepUndoBeside(path: string, was: string): Promise<void> {
    const undo = this.fileUndos.get(path);
    if (!undo?.text) return;
    const now = (await this.snapshot(path))?.doc;
    const before = undo.text.after === was && now !== undefined ? sameEdit(was, now, undo.text.before) : null;
    if (before === null || now === undefined) this.fileUndos.delete(path);
    else this.fileUndos.set(path, { ...undo, text: { before, after: now } });
  }
  private keepPicture(path: string, id: string, failure: AnnotationFailure, failureNote?: string): void {
    this.update(
      path,
      this.list(path).map(entry => (entry.id === id ? { ...entry, failure, failureNote } : entry))
    );
  }

  private finish(path: string, remaining: Annotation[], applied: number): void {
    this.fileUndos.delete(path);
    // The edit itself carries the ones that left.
    this.update(path, remaining, false);
    if (applied) this.outcomes.set(path, { applied });
  }
}

/** A text annotation whose instruction asks for another picture, waiting for the picture re-find. */
interface PictureWork {
  id: string;
  explains: string;
  search: string[];
}

interface Settled {
  changes: ChangeSet;
  newDoc: string;
  remaining: Annotation[];
  /** The remaining annotations that still have text to mark. */
  shown: Set<string>;
  applied: number;
  pictures: PictureWork[];
}

/**
 * Plans the batch on `doc` with each annotation's current range (`ranges`; a target's range is its first annotation's,
 * or the table around it) and returns the edit plus the annotations left: failed ones with their reason, every one
 * re-anchored to the new text. Annotations without a range keep their stored place.
 */
function settle(
  doc: string,
  list: readonly Annotation[],
  ranges: ReadonlyMap<string, { from: number; to: number }>,
  targets: readonly BatchTarget[],
  results: readonly BatchResult[],
  clean: (target: BatchTarget, replacement: string) => string,
  aiWords: AiWords
): Settled {
  const outcome = planBatch(
    doc,
    targets,
    results,
    target => {
      const range = ranges.get(target.annotations[0].id);
      if (!range) return null;
      return target.kind === "text" ? range : tableAt(doc, range.from);
    },
    clean,
    // Only the instructions are typed words; the annotated text is note text, and the note counts by its live pictures.
    mediaGiven(
      list.map(item => item.instruction),
      [doc]
    ),
    aiWords
  );
  const applied = new Set(outcome.applied);
  const failures = new Map(outcome.failed.map(item => [item.id, item]));
  const changes = ChangeSet.of(outcome.changes, doc.length);
  const newDoc = changes.apply(DocText.of(doc.split("\n"))).toString();
  const remaining: Annotation[] = [];
  const shown = new Set<string>();
  for (const item of list) {
    if (applied.has(item.id)) continue;
    const failure = failures.get(item.id);
    const base = failure ? { ...item, failure: failure.failure, failureNote: failure.note } : item;
    const range = ranges.get(item.id);
    if (!range) {
      remaining.push(base);
      continue;
    }
    const from = changes.mapPos(range.from, 1);
    const to = changes.mapPos(range.to, -1);
    if (from < to) shown.add(item.id);
    remaining.push(from < to ? withRange(newDoc, base, from, to) : base);
  }
  return { changes, newDoc, remaining, shown, applied: applied.size, pictures: outcome.pictures };
}

const goneFrom = (before: readonly Annotation[], { remaining }: Settled): Annotation[] =>
  before.filter(item => !remaining.some(other => other.id === item.id));

/** Draws the marks anew: no step of the user, so nothing to undo. */
const marksOnly = (marks: readonly MarkedRange[]) => ({
  effects: setAnnotationMarks.of(marks),
  annotations: Transaction.addToHistory.of(false)
});

/** From reading to editing the same note, at the same place. */
async function editNow(view: MarkdownView): Promise<void> {
  const state = view.leaf.getViewState();
  const place: unknown = view.leaf.getEphemeralState();
  await view.leaf.setViewState({ ...state, state: { ...state.state, mode: "source" } }, place);
}

/** The CSS Custom Highlight registry (a Map; the bundled DOM types predate its methods). */
const highlightRegistry = (): Map<string, Highlight> | undefined =>
  (CSS as unknown as { highlights?: Map<string, Highlight> }).highlights;

/** `text` with the change that made `now` of `was`, by whole lines; null when those lines are not in `text` exactly once. */
export function sameEdit(was: string, now: string, text: string): string | null {
  const [old, next] = [was.split("\n"), now.split("\n")];
  let [start, end] = [0, 0];
  while (start < Math.min(old.length, next.length) && old[start] === next[start]) start++;
  while (end < Math.min(old.length, next.length) - start && old.at(-1 - end) === next.at(-1 - end)) end++;
  const lines = text.split("\n");
  const gone = old.slice(start, old.length - end);
  const places = lines.flatMap((_line, at) => (gone.every((line, index) => lines[at + index] === line) ? [at] : []));
  if (!gone.length || places.length !== 1) return null;
  lines.splice(places[0], gone.length, ...next.slice(start, next.length - end));
  return lines.join("\n");
}

function markOf(annotation: Annotation): MarkedRange {
  return { id: annotation.id, from: annotation.from, to: annotation.to, failed: !!annotation.failure };
}

function selectionOf(editor: Editor): { from: number; to: number } {
  return { from: editor.posToOffset(editor.getCursor("from")), to: editor.posToOffset(editor.getCursor("to")) };
}

/**
 * Beside the reading/editing toggle; where Obsidian hides the view header (a sidebar, or the tab title bar turned off),
 * a slim bar at the top of the note instead, so the controls stay in sight. So too while a run goes on (`running`) in a narrow pane,
 * whose header has no room for its words and Stop.
 */
function placeHeader(view: MarkdownView, wrap: HTMLElement, running = false): void {
  const actions = (view as unknown as { actionsEl?: HTMLElement }).actionsEl;
  const headerEl = (view as unknown as { headerEl?: HTMLElement }).headerEl;
  const inNote =
    !!headerEl?.isConnected &&
    (getComputedStyle(headerEl).display === "none" || (running && headerEl.clientWidth < RUN_LINE_WIDTH));
  wrap.toggleClass("is-in-note", inNote);
  if (inNote) {
    if (wrap.parentElement !== view.contentEl) view.contentEl.prepend(wrap);
    return;
  }
  if (!actions) return;
  const toggle = (view as unknown as { modeButtonEl?: HTMLElement }).modeButtonEl;
  if (toggle?.parentElement === actions) {
    if (wrap.nextElementSibling !== toggle) actions.insertBefore(wrap, toggle);
  } else if (wrap.parentElement !== actions) actions.prepend(wrap);
}

function failureText(failure: AnnotationFailure): string {
  switch (failure) {
    case "changed":
      return t("ui.annotation_reason_changed");
    case "unsupported":
      return t("ui.annotation_reason_unsupported");
    case "no_result":
      return t("ui.annotation_reason_no_result");
    case "locked":
      return t("ui.annotation_reason_locked");
    case "closed":
      return t("ui.annotation_reason_closed");
    case "picture":
      return t("ui.annotation_reason_picture");
  }
}

/** Where the selection is on screen: the DOM selection, else the editor's coordinates, else the view. */
function selectionRect(view: MarkdownView, from: number, to: number): DOMRect {
  const selection = window.getSelection();
  if (selection && !selection.isCollapsed && selection.rangeCount) {
    const rects = selection.getRangeAt(0).getClientRects();
    const last = rects[rects.length - 1];
    if (last && (last.width || last.height)) return last;
  }
  const cm = cmOf(view);
  const coords = cm?.coordsAtPos(to) ?? cm?.coordsAtPos(from);
  if (coords)
    return new DOMRect(coords.left, coords.top, Math.max(1, coords.right - coords.left), coords.bottom - coords.top);
  return view.containerEl.getBoundingClientRect();
}

function place(el: HTMLElement, rect: DOMRect, width: number): void {
  const w = Math.min(width, window.innerWidth - 24);
  el.style.width = `${w}px`;
  el.style.left = `${Math.max(12, Math.min(rect.left, window.innerWidth - w - 12))}px`;
  const height = el.offsetHeight || 96;
  const below = rect.bottom + 6;
  el.style.top = `${below + height < window.innerHeight - 8 ? below : Math.max(8, rect.top - height - 6)}px`;
}

/** A DOM range over `text` inside `container` (its whole content when the rendered text differs from the source). */
function textRange(container: Element, text: string): Range | null {
  const walker = activeDocument.createTreeWalker(container, NodeFilter.SHOW_TEXT);
  const nodes: Text[] = [];
  let all = "";
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    nodes.push(node as Text);
    all += node.textContent ?? "";
  }
  if (!nodes.length) return null;
  const range = activeDocument.createRange();
  const at = text ? all.indexOf(text) : -1;
  if (at < 0) {
    range.setStart(nodes[0], 0);
    const last = nodes[nodes.length - 1];
    range.setEnd(last, last.length);
    return range;
  }
  const point = (offset: number, end: boolean): [Text, number] => {
    let seen = 0;
    for (const node of nodes) {
      const length = node.length;
      if (offset < seen + length || (end && offset === seen + length)) return [node, offset - seen];
      seen += length;
    }
    const last = nodes[nodes.length - 1];
    return [last, last.length];
  };
  range.setStart(...point(at, false));
  range.setEnd(...point(at + text.length, true));
  return range;
}
