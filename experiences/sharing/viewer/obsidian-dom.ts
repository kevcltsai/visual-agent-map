// The page runs 「閱讀」 with the map's own program (experiences/visual-map/levels/), which draws with the few helpers Obsidian adds to every
// element. The page has no Obsidian: here are those helpers, doing the same.
import { createViewerElement } from "./dom";

interface Info {
  cls?: string | string[];
  text?: string;
  attr?: Record<string, string | number | boolean | null>;
  prepend?: boolean;
}
const SVG_NS = "http://www.w3.org/2000/svg";
const words = (names: readonly string[]): string[] => names.flatMap(name => name.split(/\s+/)).filter(Boolean);

function setAttr(el: Element, name: string, value: string | number | boolean | null): void {
  if (value === null || value === false) el.removeAttribute(name);
  else el.setAttribute(name, value === true ? "" : String(value));
}
function create(doc: Document, parent: Element, tag: string, given?: Info | string): HTMLElement {
  const info = typeof given === "string" ? { cls: given } : (given ?? {});
  const el: HTMLElement = createViewerElement(doc, tag as "div");
  const cls = words([info.cls ?? []].flat());
  if (cls.length) el.className = cls.join(" ");
  if (info.text !== undefined) el.textContent = info.text;
  for (const [name, value] of Object.entries(info.attr ?? {})) setAttr(el, name, value);
  if (info.prepend) parent.prepend(el);
  else parent.append(el);
  return el;
}

/** Once per page. What is there already stays: a file opened inside Obsidian keeps Obsidian's own. */
export function addObsidianHelpers(doc: Document): void {
  const view = doc.defaultView;
  if (!view) return;
  const add = (to: object, helpers: Record<string, unknown>): void => {
    for (const [name, value] of Object.entries(helpers))
      if (!(name in to)) Object.defineProperty(to, name, { value, configurable: true, writable: true });
  };
  add(view.Element.prototype, {
    createEl(this: Element, tag: string, info?: Info | string) {
      return create(doc, this, tag, info);
    },
    createDiv(this: Element, info?: Info | string) {
      return create(doc, this, "div", info);
    },
    createSpan(this: Element, info?: Info | string) {
      return create(doc, this, "span", info);
    },
    setText(this: Element, text: string | DocumentFragment) {
      if (typeof text === "string") this.textContent = text;
      else this.replaceChildren(text);
    },
    empty(this: Element) {
      this.replaceChildren();
    },
    addClass(this: Element, ...names: string[]) {
      this.classList.add(...words(names));
    },
    removeClass(this: Element, ...names: string[]) {
      this.classList.remove(...words(names));
    },
    toggleClass(this: Element, names: string | string[], on: boolean) {
      for (const name of words([names].flat())) this.classList.toggle(name, on);
    },
    hasClass(this: Element, name: string) {
      return this.classList.contains(name);
    },
    setAttr(this: Element, name: string, value: string | number | boolean | null) {
      setAttr(this, name, value);
    },
    setCssProps(this: HTMLElement, props: Record<string, string>) {
      for (const [name, value] of Object.entries(props)) this.style.setProperty(name, value);
    }
  });
  add(view, { createSvg: (tag: string) => doc.createElementNS(SVG_NS, tag) });
}
