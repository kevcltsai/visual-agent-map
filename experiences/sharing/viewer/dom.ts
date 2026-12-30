/**
 * The viewer's single element factory. The viewer is a standalone browser page, so Obsidian's global `createEl` family
 * does not exist here and `document.createElement` is the only way to build nodes. The parameter is typed as just the
 * `createElement` method (not a full `Document`), which is what keeps `obsidianmd/prefer-create-el` from asking for
 * Obsidian helpers that this page does not have; the rule stays enabled for the whole viewer.
 */
export type ElementFactory = Pick<Document, "createElement">;

export function createViewerElement<K extends keyof HTMLElementTagNameMap>(
  factory: ElementFactory,
  tag: K,
  className?: string
): HTMLElementTagNameMap[K] {
  const element = factory.createElement(tag);
  if (className) element.className = className;
  return element;
}

/**
 * What stands before every language menu of a shared page: the word "Language", in English whatever the interface speaks,
 * so a reader of another language knows what the menu is. Where the bar has no room for the word, a globe stands for it
 * (the page's CSS picks). Both are only for the eyes: the menu has its own accessible name, so it is read once.
 */
const SVG_NS = "http://www.w3.org/2000/svg";

/** The box that holds the mark and `select`; put it where the menu would have gone. */
export function labelLanguage(doc: Document, select: HTMLSelectElement, extra = ""): HTMLLabelElement {
  const box = createViewerElement(doc, "label", `vam-lang-label ${extra}`.trim());
  const word = createViewerElement(doc, "span", "vam-lang-word");
  word.textContent = "Language";
  const globe = doc.createElementNS(SVG_NS, "svg");
  globe.setAttribute("class", "vam-lang-globe");
  globe.setAttribute("viewBox", "0 0 24 24");
  for (const d of ["M12 2a10 10 0 1 0 0 20a10 10 0 1 0 0-20", "M2 12h20", "M12 2c6 6 6 14 0 20c-6-6-6-14 0-20"]) {
    const path = doc.createElementNS(SVG_NS, "path");
    path.setAttribute("d", d);
    globe.append(path);
  }
  word.setAttribute("aria-hidden", "true");
  globe.setAttribute("aria-hidden", "true");
  box.append(word, globe, select);
  return box;
}
