import { ChangeSet } from "@codemirror/state";
import type { EditorView } from "@codemirror/view";
import {
  Component,
  MarkdownView,
  Menu,
  Notice,
  Platform,
  editorInfoField,
  loadMermaid,
  parseYaml,
  setIcon,
  type App,
  type Editor
} from "obsidian";
import { noteTextAiLocked } from "../../../note-values";
import { livingEditorRefusal } from "../../../core/living-node-region";
import { prepareStep, type PreparedStep } from "../../../core/step-runner";
import { intakeAiMarkdownChecked } from "../../../ai/markdown-intake";
import { mermaidSyntaxCheck } from "../../../ai/mermaid-safety";
import { t } from "../../../i18n";
import { annotateStep } from "../steps/annotate/step";
import { annotationExtension, markedRanges, setAnnotationMarks, type MarkedRange } from "./editor-extension";
import {
  annotationAt,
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
  type BatchResult
} from "./model";
import type { AnnotationStore } from "./store";

export interface AnnotationOptions {
  store: AnnotationStore;
  model: () => string;
  /** The language the AI writes in for this text (see `selectionOutputLanguage`). */
  language: (text: string) => string;
  /** One AI call behind the usage confirmation; rejects when the person declines or the call is stopped. */
  run: <Input, Output>(prepared: PreparedStep<Input, Output>, model: string, signal: AbortSignal) => Promise<string>;
  /** True when `notePath` is a card an argument map owns (such a note is AI-locked whatever its frontmatter says). */
  isManagedNote?: (notePath: string) => Promise<boolean>;
}

interface Header {
  path: string | undefined;
  wrap: HTMLElement;
  status: HTMLElement;
  runButton: HTMLButtonElement;
  button: HTMLElement;
  badge: HTMLElement;
}

interface Run {
  controller: AbortController;
  count: number;
}

const mermaidSyntax = mermaidSyntaxCheck(loadMermaid);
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
  private readonly outcomes = new Map<string, { applied: number }>();
  /** Which note each editor's marks were loaded for. */
  private readonly loaded = new WeakMap<EditorView, string>();
  private readonly editors = new Set<EditorView>();
  /** Table-cell highlights per editor (the editor's own marks are hidden under the table widget). */
  private readonly cellRanges = new Map<EditorView, { id: string; failed: boolean; range: Range }[]>();
  private box: { el: HTMLElement; close(): void } | null = null;
  private card: { el: HTMLElement; id: string; close(): void } | null = null;
  private cardTimer: number | null = null;
  private lastPopup = "";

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
    destroyed: cm => {
      this.editors.delete(cm);
      this.cellRanges.delete(cm);
      this.paintHighlights();
    }
  });

  onload(): void {
    const refresh = (): void => {
      this.syncHeaders();
      for (const cm of this.editors) if (this.loaded.get(cm) !== pathOfCm(cm)) this.loadMarks(cm);
    };
    this.registerEvent(this.app.workspace.on("layout-change", refresh));
    this.registerEvent(this.app.workspace.on("file-open", refresh));
    this.registerEvent(this.app.workspace.on("active-leaf-change", refresh));
    this.app.workspace.onLayoutReady(refresh);
    this.registerEvent(
      this.app.workspace.on("editor-menu", (menu, editor, info) => {
        if (!(info instanceof MarkdownView) || !info.file || !editor.somethingSelected()) return;
        const view = info;
        const { from, to } = selectionOf(editor);
        menu.addItem(item =>
          item
            .setSection("title")
            .setTitle(t("ui.annotation_menu"))
            .setIcon("message-square-plus")
            .onClick(() => this.openAt(view, from, to))
        );
      })
    );
    this.registerEvent(
      this.app.vault.on("rename", (file, oldPath) => {
        this.store.renamed(oldPath, file.path);
        const outcome = this.outcomes.get(oldPath);
        this.outcomes.delete(oldPath);
        if (outcome) this.outcomes.set(file.path, outcome);
        this.syncHeaders();
      })
    );
    this.registerEvent(
      this.app.vault.on("delete", file => {
        this.store.deleted(file.path);
        this.outcomes.delete(file.path);
      })
    );
    const afterSelection = (): void => {
      window.requestAnimationFrame(() => this.onSelectionDone());
    };
    this.registerDomEvent(document, "pointerup", afterSelection);
    this.registerDomEvent(document, "keyup", event => {
      if (event.shiftKey || event.key === "Shift") afterSelection();
    });
    this.registerDomEvent(document, "pointermove", event => this.onHover(event));
    // A table cell editor opens on a click without changing the note: draw its highlight again.
    this.registerDomEvent(document, "focusin", () =>
      window.setTimeout(() => {
        for (const cm of this.editors) this.drawCells(cm);
      }, 0)
    );
  }

  onunload(): void {
    for (const run of this.runs.values()) run.controller.abort();
    this.runs.clear();
    this.box?.close();
    this.card?.close();
    for (const header of this.headers.values()) header.wrap.remove();
    this.headers.clear();
    for (const cm of this.editors) cm.dispatch({ effects: setAnnotationMarks.of([]) });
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
      this.openAt(view, from, to);
    }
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
    if (!path || !this.editors.has(cm)) return;
    const stored = this.store.get(path);
    const { located, orphans } = relocateAll(cm.state.doc.toString(), stored);
    this.loaded.set(cm, path);
    if (stored.length) this.store.set(path, [...located, ...orphans]);
    cm.dispatch({ effects: setAnnotationMarks.of(located.map(markOf)) });
    this.syncHeaders();
  }

  private editorChanged(cm: EditorView, replaced: boolean, before: ReadonlySet<string>): void {
    const path = pathOfCm(cm);
    if (replaced || !path || this.loaded.get(cm) !== path) {
      this.loaded.delete(cm);
      window.setTimeout(() => this.loadMarks(cm), 0);
      return;
    }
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

  private list(path: string): Annotation[] {
    return this.store.get(path);
  }

  /** Saves the list and shows it in every editor of the note. */
  private update(path: string, next: readonly Annotation[]): void {
    this.store.set(path, next);
    this.outcomes.delete(path);
    for (const cm of this.editorsOf(path)) {
      const shown = new Map(markedRanges(cm).map(mark => [mark.id, mark]));
      const doc = cm.state.doc.toString();
      // Marked annotations keep their mark's range; a new one is marked where its text is; orphans stay unmarked.
      const marks = next.flatMap(item => {
        const mark = shown.get(item.id);
        if (mark) return [{ ...mark, failed: !!item.failure }];
        return doc.slice(item.from, item.to) === item.text ? [markOf(item)] : [];
      });
      cm.dispatch({ effects: setAnnotationMarks.of(marks) });
    }
    this.syncHeaders();
  }

  // ── adding ────────────────────────────────────────────────────────────

  private onSelectionDone(): void {
    if (this.box || this.card) return;
    const view = this.app.workspace.getActiveViewOfType(MarkdownView);
    if (!view?.file || view.getMode() !== "source" || !this.modes.get(view)) return;
    if (!view.containerEl.contains(document.activeElement)) return;
    if (!view.editor.somethingSelected()) {
      this.lastPopup = "";
      return;
    }
    const { from, to } = selectionOf(view.editor);
    const key = `${view.file.path}:${from}:${to}`;
    if (key === this.lastPopup) return;
    this.lastPopup = key;
    this.openAt(view, from, to);
  }

  /** A selection inside an annotation opens that annotation; any other selection opens the input box. */
  private openAt(view: MarkdownView, from: number, to: number): void {
    const path = view.file?.path;
    if (!path) return;
    const existing = annotationAt(
      this.list(path).filter(item => item.failure !== "changed" || this.isShown(path, item.id)),
      from,
      to
    );
    const rect = selectionRect(view, from, to);
    if (existing) {
      this.showCard(path, existing.id, rect);
      return;
    }
    this.openBox(view, path, from, to, rect);
  }

  private isShown(path: string, id: string): boolean {
    return this.editorsOf(path).some(cm => markedRanges(cm).some(mark => mark.id === id));
  }

  private openBox(view: MarkdownView, path: string, from: number, to: number, rect: DOMRect): void {
    this.box?.close();
    this.card?.close();
    const el = document.body.createDiv({ cls: "vam-annotation-box" });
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
      const clash = annotationAt(list, annotation.from, annotation.to);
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
      if (event.target instanceof Node && !el.contains(event.target)) close();
    };
    const close = (): void => {
      document.removeEventListener("pointerdown", outside, true);
      el.remove();
      if (this.box?.el === el) this.box = null;
    };
    document.addEventListener("pointerdown", outside, true);
    this.box = { el, close };
    place(el, rect, 320);
    input.focus();
  }

  // ── hover card ────────────────────────────────────────────────────────

  private onHover(event: PointerEvent): void {
    const target = event.target instanceof Element ? event.target : null;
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
    const view = this.markdownViews().find(item => item.containerEl.contains(target));
    const path = view?.file?.path;
    if (id && rect && path && !this.runs.has(path)) {
      this.cancelCardClose();
      if (this.card?.id !== id && !this.box) this.showCard(path, id, rect);
      return;
    }
    if (
      this.card &&
      !this.card.el.contains(target) &&
      this.cardTimer === null &&
      !this.card.el.contains(document.activeElement)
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

  private showCard(path: string, id: string, rect: DOMRect): void {
    const annotation = this.list(path).find(item => item.id === id);
    if (!annotation) return;
    this.card?.close();
    this.cancelCardClose();
    const el = document.body.createDiv({ cls: "vam-annotation-card" });
    el.setAttribute("role", "dialog");
    el.setAttribute("aria-label", t("ui.annotation_card"));
    if (annotation.failure) {
      const reason = el.createEl("p", { cls: "vam-annotation-reason", text: failureText(annotation.failure) });
      if (annotation.failureNote) reason.createSpan({ text: ` ${annotation.failureNote}` });
    }
    const input = el.createEl("textarea", { cls: "vam-annotation-input" });
    input.rows = 2;
    input.value = annotation.instruction;
    const actions = el.createDiv({ cls: "vam-annotation-actions" });
    const remove = actions.createEl("button", { text: t("ui.annotation_delete") });
    const save = actions.createEl("button", { cls: "mod-cta", text: t("ui.annotation_save") });
    const commit = (): void => {
      const instruction = input.value.trim();
      if (!instruction) return;
      this.update(
        path,
        this.list(path).map(item =>
          item.id === id ? { ...item, instruction, failure: undefined, failureNote: undefined } : item
        )
      );
      close();
    };
    save.addEventListener("click", commit);
    remove.addEventListener("click", () => {
      this.update(
        path,
        this.list(path).filter(item => item.id !== id)
      );
      close();
    });
    input.addEventListener("keydown", event => {
      if (event.key === "Enter" && !event.shiftKey && !event.isComposing) {
        event.preventDefault();
        commit();
      } else if (event.key === "Escape") {
        event.preventDefault();
        close();
      }
    });
    el.addEventListener("pointerenter", () => this.cancelCardClose());
    const outside = (event: PointerEvent): void => {
      if (event.target instanceof Node && !el.contains(event.target)) close();
    };
    const close = (): void => {
      document.removeEventListener("pointerdown", outside, true);
      el.remove();
      if (this.card?.el === el) this.card = null;
    };
    document.addEventListener("pointerdown", outside, true);
    this.card = { el, id, close };
    place(el, rect, 300);
  }

  // ── table cells ───────────────────────────────────────────────────────

  /** Finds the rendered table cell of each annotation inside a table and highlights its text there. */
  private drawCells(cm: EditorView): void {
    if (!cm.dom.isConnected) return;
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
      for (const mark of markedRanges(cm)) {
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
    if (!registry || typeof Highlight === "undefined") return;
    const plain: Range[] = [];
    const failed: Range[] = [];
    for (const ranges of this.cellRanges.values())
      for (const item of ranges) (item.failed ? failed : plain).push(item.range);
    registry.set(HIGHLIGHT, new Highlight(...plain));
    registry.set(HIGHLIGHT_FAILED, new Highlight(...failed));
  }

  // ── header ────────────────────────────────────────────────────────────

  private syncHeaders(): void {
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
    header.wrap.hidden = !path;
    if (!path) return;
    const list = this.list(path);
    const failed = list.filter(item => item.failure).length;
    const run = this.runs.get(path);
    const outcome = this.outcomes.get(path);
    const mode = !!this.modes.get(view);
    header.button.toggleClass("is-active", mode);
    header.button.setAttribute("aria-pressed", String(mode));
    header.badge.setText(list.length ? String(list.length) : "");
    header.badge.hidden = !list.length;
    header.status.empty();
    header.status.removeClass("is-running");
    header.runButton.hidden = true;
    header.runButton.toggleClass("mod-cta", true);
    if (run) {
      header.status.addClass("is-running");
      header.status.createSpan({ text: t("ui.annotation_running_0", run.count) });
      const stop = header.status.createEl("button", { cls: "vam-annotation-stop", text: t("ui.annotation_stop") });
      stop.addEventListener("click", () => run.controller.abort());
      return;
    }
    const parts: string[] = [];
    if (outcome) parts.push(t("ui.annotation_applied_0_1", outcome.applied, Platform.isMacOS ? "⌘" : "Ctrl+"));
    if (failed) parts.push(t("ui.annotation_unapplied_0", failed));
    if (!parts.length && mode) parts.push(t("ui.annotation_mode_hint"));
    header.status.setText(parts.join(" · "));
    const runnable =
      list.length - list.filter(item => item.failure === "changed" && !this.isShown(path, item.id)).length;
    if (runnable > 0) {
      header.runButton.hidden = false;
      header.runButton.setText(t("ui.annotation_run_0", runnable));
    }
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
      if (path) void this.runNote(view, path);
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
              if (path) this.update(path, []);
            })
        );
        menu.showAtMouseEvent(event);
        return;
      }
      this.modes.set(view, !this.modes.get(view));
      this.lastPopup = "";
      this.paintHeader(view);
    });
    // Beside the reading/editing toggle.
    const toggle = (view as unknown as { modeButtonEl?: HTMLElement }).modeButtonEl;
    if (toggle?.parentElement === actions) actions.insertBefore(wrap, toggle);
    else actions.prepend(wrap);
    return { path: view.file?.path, wrap, status, runButton, button, badge };
  }

  // ── running ───────────────────────────────────────────────────────────

  private async locked(path: string, text: string): Promise<string | null> {
    let managed = false;
    try {
      managed = (await this.options.isManagedNote?.(path)) ?? false;
    } catch {
      /* An unreadable map cannot name its cards; the note's own frontmatter decides. */
    }
    if (managed || noteTextAiLocked(text, parseYaml)) return t("ui.ai_locked_notice");
    const living = livingEditorRefusal(text, parseYaml);
    if (living) return t(living === "damaged" ? "error.living_node_markers_damaged" : "ui.living_node_use_run_card");
    return null;
  }

  private async runNote(view: MarkdownView, path: string): Promise<void> {
    if (this.runs.has(path)) return;
    this.box?.close();
    this.card?.close();
    const cm = cmOf(view);
    if (!cm) return;
    const doc = cm.state.doc.toString();
    const refusal = await this.locked(path, doc);
    if (refusal) {
      new Notice(refusal);
      return;
    }
    const shown = new Set(markedRanges(cm).map(mark => mark.id));
    const annotations = this.list(path)
      .filter(item => shown.has(item.id))
      .map(item => {
        const mark = markedRanges(cm).find(range => range.id === item.id);
        return mark ? withRange(doc, item, mark.from, mark.to) : item;
      });
    if (!annotations.length) return;
    const targets = batchTargets(doc, annotations);
    const context = batchContext(doc, targets);
    const prepared = prepareStep(annotateStep, {
      note: context.text,
      mode: context.mode,
      targets,
      language: this.options.language(annotations.map(item => item.text).join("\n"))
    });
    const run: Run = { controller: new AbortController(), count: annotations.length };
    this.runs.set(path, run);
    this.outcomes.delete(path);
    this.syncHeaders();
    try {
      const raw = await this.options.run(prepared, this.options.model(), run.controller.signal);
      if (run.controller.signal.aborted) return;
      const results = prepared.parse(raw);
      const cleaned = new Map<string, string>();
      for (const result of results)
        if (result.status === "ok")
          cleaned.set(
            result.target,
            await intakeAiMarkdownChecked(result.replacement, { kind: "selection-insert" }, mermaidSyntax)
          );
      if (run.controller.signal.aborted) return;
      await this.apply(path, targets, results, cleaned);
    } catch (error) {
      if (!run.controller.signal.aborted) new Notice(error instanceof Error ? error.message : String(error));
    } finally {
      if (this.runs.get(path) === run) this.runs.delete(path);
      this.syncHeaders();
    }
  }

  private async apply(
    path: string,
    targets: ReturnType<typeof batchTargets>,
    results: readonly BatchResult[],
    cleaned: ReadonlyMap<string, string>
  ): Promise<void> {
    const ids = new Set(targets.flatMap(target => target.annotations.map(item => item.id)));
    const markAll = (failure: AnnotationFailure): void => {
      const list = this.list(path).map(item =>
        ids.has(item.id) ? { ...item, failure, failureNote: undefined } : item
      );
      this.update(path, list);
    };
    const view = this.markdownViews(path)[0];
    const cm = view ? cmOf(view) : null;
    if (!view || !cm || this.loaded.get(cm) !== path) {
      markAll("closed");
      return;
    }
    // AI lock and Living Node admission again, on the text as it is now.
    if (await this.locked(path, cm.state.doc.toString())) {
      markAll("locked");
      return;
    }
    const doc = cm.state.doc.toString();
    const marks = new Map(markedRanges(cm).map(mark => [mark.id, mark]));
    const outcome = planBatch(
      doc,
      targets,
      results,
      target => {
        const mark = marks.get(target.annotations[0].id);
        if (!mark) return null;
        if (target.kind === "text") return { from: mark.from, to: mark.to };
        return tableAt(doc, mark.from);
      },
      (target, replacement) => cleaned.get(target.id) ?? replacement
    );
    const applied = new Set(outcome.applied);
    const failures = new Map(outcome.failed.map(item => [item.id, item]));
    const changes = ChangeSet.of(outcome.changes, doc.length);
    const remaining: Annotation[] = [];
    for (const item of this.list(path)) {
      if (applied.has(item.id)) continue;
      const failure = failures.get(item.id);
      const mark = marks.get(item.id);
      const base = failure ? { ...item, failure: failure.failure, failureNote: failure.note } : item;
      remaining.push(mark ? { ...base, from: changes.mapPos(mark.from, 1), to: changes.mapPos(mark.to, -1) } : base);
    }
    const shownAfter = remaining.filter(item => marks.has(item.id) && item.from < item.to);
    cm.dispatch({
      changes,
      effects: setAnnotationMarks.of(shownAfter.map(markOf)),
      userEvent: "vam.annotations"
    });
    const newDoc = cm.state.doc.toString();
    const next = remaining.map(item =>
      marks.has(item.id) && item.from < item.to ? withRange(newDoc, item, item.from, item.to) : item
    );
    this.update(path, next);
    if (applied.size) this.outcomes.set(path, { applied: applied.size });
    // Reading view: the change is made in the hidden editor, so save it to the note.
    if (view.getMode() !== "source") void view.save();
  }
}

/** The CSS Custom Highlight registry (a Map; the bundled DOM types predate its methods). */
const highlightRegistry = (): Map<string, Highlight> | undefined =>
  (CSS as unknown as { highlights?: Map<string, Highlight> }).highlights;

function markOf(annotation: Annotation): MarkedRange {
  return { id: annotation.id, from: annotation.from, to: annotation.to, failed: !!annotation.failure };
}

function selectionOf(editor: Editor): { from: number; to: number } {
  return { from: editor.posToOffset(editor.getCursor("from")), to: editor.posToOffset(editor.getCursor("to")) };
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
  const walker = document.createTreeWalker(container, NodeFilter.SHOW_TEXT);
  const nodes: Text[] = [];
  let all = "";
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    nodes.push(node as Text);
    all += node.textContent ?? "";
  }
  if (!nodes.length) return null;
  const range = document.createRange();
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
