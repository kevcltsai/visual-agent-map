import { StateEffect, StateField, type EditorState, type Extension, type Range } from "@codemirror/state";
import { Decoration, EditorView, ViewPlugin, type DecorationSet, type ViewUpdate } from "@codemirror/view";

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
}

export function annotationExtension(hooks: AnnotationEditorHooks): Extension {
  const plugin = ViewPlugin.fromClass(
    class {
      constructor(readonly view: EditorView) {
        hooks.drawn(view);
      }
      update(update: ViewUpdate): void {
        if (update.docChanged) {
          let replaced = false;
          update.changes.iterChangedRanges((fromA, toA) => {
            if (fromA === 0 && toA === update.startState.doc.length && toA > 0) replaced = true;
          });
          hooks.changed(update.view, replaced, new Set(markedRanges(update.startState).map(mark => mark.id)));
        }
        if (update.docChanged || update.viewportChanged || update.geometryChanged || marksChanged(update))
          // Widgets (tables) render during this update; draw after the DOM settles.
          update.view.requestMeasure({ read: () => null, write: () => hooks.drawn(update.view) });
      }
      destroy(): void {
        hooks.destroyed(this.view);
      }
    }
  );
  return [annotationField, plugin];
}

function marksChanged(update: ViewUpdate): boolean {
  return update.transactions.some(tr => tr.effects.some(effect => effect.is(setAnnotationMarks)));
}
