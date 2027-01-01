import { editorLivePreviewField, type Plugin } from "obsidian";
import { RangeSetBuilder } from "@codemirror/state";
import { Decoration, ViewPlugin, type DecorationSet, type EditorView, type ViewUpdate } from "@codemirror/view";
import { sourceQuoteMark } from "../../core/source-quotes";

/**
 * VAM's machine markers in a note: the Detail and Reference Links frame comments, the AIM open-items marker saved
 * after Detail and the frame of the text of a tab (plain-language/note-store.ts). Reading view does not show an HTML comment block; this also hides a marker line in Live Preview and
 * one that a renderer passed through as text, so a note reads without them (C8).
 */
export const INTERNAL_MARKER_LINE =
  /^\s*<!--\s*(?:visual-agent-map:(?:detail|references|plan):(?:start|end)|aim-open-items\s+\[[^\n]*\]|\/?vam-plain(?:-detail)?:[\w-]+)\s*-->\s*$/;
const markerLine = INTERNAL_MARKER_LINE;

function decorations(view: EditorView): DecorationSet {
  const builder = new RangeSetBuilder<Decoration>();
  if (!view.state.field(editorLivePreviewField, false)) return builder.finish();
  let fence: { character: string; length: number } | null = null;
  for (let number = 1; number <= view.state.doc.lines; number++) {
    const line = view.state.doc.line(number);
    const delimiter = /^ {0,3}(`{3,}(?!`)|~{3,}(?!~))(.*)$/.exec(line.text);
    if (delimiter) {
      if (!fence) fence = { character: delimiter[1][0], length: delimiter[1].length };
      else if (delimiter[1][0] === fence.character && delimiter[1].length >= fence.length && !delimiter[2].trim())
        fence = null;
      continue;
    }
    if (!fence && markerLine.test(line.text) && !/^ {4}|^\t/.test(line.text)) {
      builder.add(line.from, line.from, Decoration.line({ class: "vam-internal-marker-line" }));
    }
  }
  return builder.finish();
}

/**
 * The program mark that ends a source quote line (`%%vam-q:…%%`, core/source-quotes.ts) is a comment Live Preview shows in grey: it is
 * hidden there, except on a line the cursor or a selection touches, so it can still be seen and edited. Nothing in the note changes.
 */
function quoteMarks(view: EditorView): DecorationSet {
  const builder = new RangeSetBuilder<Decoration>();
  if (!view.state.field(editorLivePreviewField, false)) return builder.finish();
  const doc = view.state.doc;
  const touched = new Set<number>();
  for (const range of view.state.selection.ranges)
    for (let number = doc.lineAt(range.from).number; number <= doc.lineAt(range.to).number; number++)
      touched.add(number);
  let last = 0;
  for (const { from, to } of view.visibleRanges) {
    for (let at = from; at <= to;) {
      const line = doc.lineAt(at);
      // Visible ranges may share a line; each line is decorated once, in order.
      if (line.number > last) {
        last = line.number;
        const mark =
          line.text.includes("%%vam-q:") && !touched.has(line.number) ? sourceQuoteMark(line.text) : undefined;
        if (mark) builder.add(line.from + mark.from, line.from + mark.to, Decoration.replace({}));
      }
      at = line.to + 1;
    }
  }
  return builder.finish();
}

export function registerInternalMarkerPresentation(plugin: Plugin): void {
  plugin.registerEditorExtension(
    ViewPlugin.fromClass(
      class {
        decorations: DecorationSet;
        constructor(view: EditorView) {
          this.decorations = quoteMarks(view);
        }
        update(update: ViewUpdate): void {
          if (
            update.docChanged ||
            update.selectionSet ||
            update.viewportChanged ||
            update.startState.field(editorLivePreviewField, false) !== update.state.field(editorLivePreviewField, false)
          )
            this.decorations = quoteMarks(update.view);
        }
      },
      { decorations: instance => instance.decorations }
    )
  );

  plugin.registerEditorExtension(
    ViewPlugin.fromClass(
      class {
        decorations: DecorationSet;
        constructor(view: EditorView) {
          this.decorations = decorations(view);
        }
        update(update: ViewUpdate): void {
          if (
            update.docChanged ||
            update.startState.field(editorLivePreviewField, false) !== update.state.field(editorLivePreviewField, false)
          )
            this.decorations = decorations(update.view);
        }
      },
      { decorations: instance => instance.decorations }
    )
  );

  plugin.registerMarkdownPostProcessor(element => {
    const walker = element.ownerDocument.createTreeWalker(element, 4);
    const nodes: Text[] = [];
    while (walker.nextNode()) nodes.push(walker.currentNode as Text);
    for (const node of nodes) {
      if (node.parentElement?.closest("pre, code")) continue;
      const text = node.textContent ?? "";
      const filtered = text
        .split("\n")
        .filter(line => !markerLine.test(line))
        .join("\n");
      if (filtered === text) continue;
      const parent = node.parentElement;
      node.textContent = filtered;
      if (parent?.tagName === "P" && !parent.textContent?.trim() && !parent.querySelector("img, video, audio, iframe"))
        parent.addClass("vam-internal-marker-only");
    }
  });
}
