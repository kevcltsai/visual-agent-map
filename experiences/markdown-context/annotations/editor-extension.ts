import { invertedEffects } from "@codemirror/commands";
import {
  StateEffect,
  StateField,
  type ChangeDesc,
  type EditorState,
  type Extension,
  type Range,
  type Transaction
} from "@codemirror/state";
import { Decoration, EditorView, ViewPlugin, type DecorationSet, type ViewUpdate } from "@codemirror/view";
import type { Annotation } from "./model";

/**
 * The pale-yellow marks of selection annotations in an editor. The field holds one mark per annotation (its id in a data
 * attribute) and maps the marks through every edit, so the controller reads the current ranges back from here.
 */

export interface MarkedRange {
  id: string;
  from: number;
  to: number;
  failed: boolean;
}

/** Replaces the marks of one editor. */
export const setAnnotationMarks = StateEffect.define<readonly MarkedRange[]>();

/**
 * Annotations that left the note with a transaction (applied, deleted, cleared), and ones that came back. Each is the other's undo step,
 * so the editor's own undo and redo keep the annotations with the text they belong to.
 */
export const annotationsGone = StateEffect.define<readonly Annotation[]>();
export const annotationsBack = StateEffect.define<readonly Annotation[]>();
/** Undo step of an edit that took a part of annotated words away: the annotations as they were. A mark does not grow back over words undo returns. */
export const annotationsWere = StateEffect.define<readonly Annotation[]>();

const mark = (id: string, failed: boolean): Decoration =>
  Decoration.mark({
    class: failed ? "vam-annotation is-failed" : "vam-annotation",
    attributes: { "data-vam-annotation": id },
    inclusiveStart: false,
    inclusiveEnd: false
  });

export const annotationField = StateField.define<DecorationSet>({
  create: () => Decoration.none,
  update(set, tr) {
    let next = set.map(tr.changes);
    for (const effect of tr.effects) {
      if (!effect.is(setAnnotationMarks)) continue;
      const size = tr.newDoc.length;
      const ranges: Range<Decoration>[] = [];
      for (const item of effect.value)
        if (item.from < item.to && item.from >= 0 && item.to <= size)
          ranges.push(mark(item.id, item.failed).range(item.from, item.to));
      next = Decoration.set(ranges, true);
    }
    return next;
  },
  provide: field => EditorView.decorations.from(field)
});

/** The current ranges of the marks in `state` (an emptied range is gone: its text was deleted). */
export function markedRanges(view: EditorView | EditorState): MarkedRange[] {
  const state = "state" in view ? view.state : view;
  const out: MarkedRange[] = [];
  const set = state.field(annotationField, false);
  if (!set) return out;
  set.between(0, state.doc.length, (from, to, value) => {
    const spec = value.spec as { attributes?: Record<string, string>; class?: string };
    const id = spec.attributes?.["data-vam-annotation"];
    if (id && from < to) out.push({ id, from, to, failed: /is-failed/.test(spec.class ?? "") });
  });
  return out;
}

/** Hooks the controller sees: every editor's edits and redraws. */
export interface AnnotationEditorHooks {
  /**
   * The document of `view` changed (the marks have been mapped already). `replaced` is true when the whole old text was
   * replaced (another file loaded into the editor): the marks are then meaningless, not deleted. `before` is the ids
   * marked before the edit.
   */
  changed(view: EditorView, replaced: boolean, before: ReadonlySet<string>): void;
  /** `view` redrew (scroll, a table widget re-rendered): table-cell highlights are drawn again. */
  drawn(view: EditorView): void;
  /** `view` is gone. */
  destroyed(view: EditorView): void;
  /** The annotations of the note `state` shows, as they are before the transaction. */
  annotationsOf(state: EditorState): readonly Annotation[];
  /** Undo or redo in `view` brought these annotations back (a later one of the same id is the older state and counts), or took them away again. */
  travelled(view: EditorView, back: readonly Annotation[], gone: readonly Annotation[]): void;
}

/** What undoing `tr` has to do with the annotations: those it took away come back, also those whose text it deleted. */
function undoOf(tr: Transaction, hooks: AnnotationEditorHooks): StateEffect<readonly Annotation[]>[] {
  const undo: StateEffect<readonly Annotation[]>[] = [];
  const named = new Set<string>();
  const now = new Map(hooks.annotationsOf(tr.startState).map(item => [item.id, item]));
  for (const effect of tr.effects) {
    const gone = effect.is(annotationsGone);
    if (!gone && !effect.is(annotationsBack)) continue;
    const list = effect.value;
    for (const item of list) named.add(item.id);
    // As it stands before this step: a redo names it as it was left by an earlier edit.
    undo.push(gone ? annotationsBack.of(list.map(item => now.get(item.id) ?? item)) : annotationsGone.of(list));
  }
  const marks = tr.startState.field(annotationField, false);
  if (!tr.docChanged || !marks?.size || replacesAll(tr.changes, tr.startState.doc.length)) return undo;
  const [lost, cut]: Annotation[][] = [[], []];
  for (const range of markedRanges(tr.startState)) {
    const item = named.has(range.id) ? undefined : now.get(range.id);
    if (!item) continue;
    if (tr.changes.mapPos(range.from, 1) >= tr.changes.mapPos(range.to, -1)) lost.push(item);
    else if (cutsInto(tr.changes, range)) cut.push(item);
  }
  if (lost.length) undo.push(annotationsBack.of(lost));
  if (cut.length) undo.push(annotationsWere.of(cut));
  return undo;
}

/** Words inside `range` were deleted or replaced. */
function cutsInto(changes: ChangeDesc, range: { from: number; to: number }): boolean {
  let cut = false;
  changes.iterChangedRanges((from, to) => {
    if (from < range.to && to > range.from && from < to) cut = true;
  });
  return cut;
}

/** The whole old text was replaced: another file was loaded into the editor. */
function replacesAll(changes: ChangeDesc, length: number): boolean {
  let all = false;
  changes.iterChangedRanges((from, to) => {
    if (from === 0 && to === length && to > 0) all = true;
  });
  return all;
}

export function annotationExtension(hooks: AnnotationEditorHooks): Extension {
  const plugin = ViewPlugin.fromClass(
    class {
      constructor(readonly view: EditorView) {
        hooks.drawn(view);
      }
      update(update: ViewUpdate): void {
        if (update.docChanged) {
          const replaced = replacesAll(update.changes, update.startState.doc.length);
          hooks.changed(update.view, replaced, new Set(markedRanges(update.startState).map(mark => mark.id)));
        }
        const travel = update.transactions.filter(tr => tr.isUserEvent("undo") || tr.isUserEvent("redo"));
        const listed = (...types: (typeof annotationsGone)[]): readonly Annotation[] =>
          travel.flatMap(tr =>
            tr.effects.flatMap(effect => types.flatMap(type => (effect.is(type) ? effect.value : [])))
          );
        const [back, gone] = [listed(annotationsBack, annotationsWere), listed(annotationsGone)];
        if (back.length || gone.length) hooks.travelled(update.view, back, gone);
        if (update.docChanged || update.viewportChanged || update.geometryChanged || marksChanged(update))
          // Widgets (tables) render during this update; draw after the DOM settles.
          update.view.requestMeasure({ read: () => null, write: () => hooks.drawn(update.view) });
      }
      destroy(): void {
        hooks.destroyed(this.view);
      }
    }
  );
  return [annotationField, invertedEffects.of(tr => undoOf(tr, hooks)), plugin];
}

function marksChanged(update: ViewUpdate): boolean {
  return update.transactions.some(tr => tr.effects.some(effect => effect.is(setAnnotationMarks)));
}
