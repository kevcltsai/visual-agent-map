import { Component, MarkdownView, Menu, type App } from "obsidian";
import { t } from "../../i18n";
import {
  ImageTranslateAction,
  markdownImageTarget,
  type ImageToken,
  type ImageTranslateOptions
} from "./image-translate-action";

export { markdownImageTarget };

interface MarkdownImageActionOptions extends ImageTranslateOptions {
  /** Offer the translate action in the right-click menu of an image in a note (the setting). */
  inMenu: () => boolean;
}

/**
 * Which embed in `markdown` the image came from. VAM notes often show the same image twice (preview and
 * detail), so a single match is not enough: the reading view's line range, the editor position, or the order of
 * the rendered copies picks the right one. Null when none of these can tell.
 */
function locateImageToken(
  view: MarkdownView,
  image: HTMLImageElement,
  markdown: string,
  matches: RegExpMatchArray[]
): ImageToken | null {
  if (!matches.length) return null;
  const toToken = (match: RegExpMatchArray): ImageToken => {
    const same = matches.filter(item => item[0] === match[0]);
    return { text: match[0], occurrence: same.indexOf(match), count: same.length };
  };
  if (matches.length === 1) return toToken(matches[0]);
  // Reading view: the plugin tags each rendered block with its source lines.
  const block = image.closest<HTMLElement>("[data-vam-line-start]");
  if (block) {
    const lineOffset = (line: number): number => {
      let offset = 0;
      for (let index = 0; index < line && offset >= 0; index++) offset = markdown.indexOf("\n", offset) + 1 || -1;
      return offset < 0 ? markdown.length : offset;
    };
    const from = lineOffset(Number(block.dataset.vamLineStart));
    const to = lineOffset(Number(block.dataset.vamLineEnd) + 1);
    const inside = matches.filter(match => (match.index ?? -1) >= from && (match.index ?? -1) < to);
    if (inside.length === 1) return toToken(inside[0]);
  }
  // Live preview: the editor knows the document position of the rendered image.
  const cm = (view.editor as unknown as { cm?: { posAtDOM(node: Node): number } }).cm;
  try {
    const pos = cm?.posAtDOM(image);
    if (typeof pos === "number" && pos >= 0) {
      const nearest = [...matches].sort((a, b) => Math.abs((a.index ?? 0) - pos) - Math.abs((b.index ?? 0) - pos))[0];
      if (nearest) return toToken(nearest);
    }
  } catch {
    /* Not rendered by the editor. */
  }
  // Last resort: the rendered copies, in page order, match the embeds one to one.
  const rendered = Array.from(view.containerEl.querySelectorAll("img")).filter(
    item => item.getAttribute("src") === image.getAttribute("src")
  );
  return rendered.length === matches.length ? toToken(matches[rendered.indexOf(image)]) : null;
}

/**
 * The image action of Markdown notes: the right-click menu of an image offers a translated version of it. A plain click stays
 * Obsidian's own. (Selected text is handled by annotations, see `annotations/controller.ts`.)
 */
export class MarkdownImageAction extends Component {
  private imageAction!: ImageTranslateAction;

  constructor(
    private readonly app: App,
    private readonly options: MarkdownImageActionOptions
  ) {
    super();
  }

  onload(): void {
    this.imageAction = this.addChild(new ImageTranslateAction(this.app, this.options));
    // Capture: the reading view has no menu on an image and enlarges it instead, unless a menu has claimed the event first.
    const onMenu = (event: MouseEvent): void => {
      const image = event.target;
      if (!(image instanceof HTMLImageElement) || !this.options.inMenu()) return;
      const view = this.app.workspace
        .getLeavesOfType("markdown")
        .map(leaf => leaf.view)
        .find(candidate => candidate instanceof MarkdownView && candidate.containerEl.contains(image));
      if (!(view instanceof MarkdownView) || !view.file) return;
      const markdown = view.editor.getValue();
      const embeddedPath = image.closest(".internal-embed")?.getAttribute("src");
      const tokens = [...markdown.matchAll(/!\[\[[^\]\n]+\]\]|!\[[^\]\n]*\]\([^\n]+?\)/g)].filter(match => {
        const target = match[0].startsWith("![[") ? match[0].slice(3, -2).split("|")[0] : markdownImageTarget(match[0]);
        if (embeddedPath) {
          // Obsidian renders a local picture as an embed whichever syntax wrote it: ![[a.png]] and ![](a.png) both match.
          const source = this.app.metadataCache.getFirstLinkpathDest(embeddedPath.split("#")[0], view.file!.path);
          const candidate = this.app.metadataCache.getFirstLinkpathDest(target.split("#")[0], view.file!.path);
          return !!source && source === candidate;
        }
        return target === image.currentSrc || target === image.src;
      });
      const token = locateImageToken(view, image, markdown, tokens);
      Menu.forEvent(event).addItem(item =>
        item
          .setTitle(t("ui.image_translate_action"))
          .setIcon("languages")
          .onClick(() => this.imageAction.show(view, image, token, { x: event.clientX, y: event.clientY }))
      );
    };
    // Not activeDocument: the plugin may be enabled or updated from Obsidian's settings, which are a window of their own.
    this.registerDomEvent(this.app.workspace.containerEl.ownerDocument, "contextmenu", onMenu, { capture: true });
  }
}
