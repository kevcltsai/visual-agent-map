// The points on an annotated picture: a click hides the cards a point links to, or shows them again (the map's image-anchors.ts).
import type { MapNode } from "../../../map-graph";
import { anchorHiddenTopicIds, anchorRef } from "../../visual-map/anchor-hide";
import type { AnnotatedImageItem } from "../../visual-map/canvas-items";
import type { ShareViewerUi } from "../share-viewer-ui";
import type { ViewerImage } from "./image-data";
import { createViewerElement } from "./dom";
import { fill } from "./ui-text";

export interface AnchorsHost {
  doc: Document;
  nodes: MapNode[];
  images: readonly ViewerImage[];
  items: () => AnnotatedImageItem[];
  ui: () => ShareViewerUi;
  /** Draws the cards and lines again; no card moves. */
  changed: () => void;
  /** The point under the pointer or holding the focus is another one: its lines stand out. */
  pointed: () => void;
}

/** What is hidden is the reader's own look: it is never kept, and every card is there when the file is opened again. */
export function createAnchors({ doc, nodes, images, items, ui, changed, pointed }: AnchorsHost) {
  const hidden = new Set<string>();
  let at: string | null = null;
  const dots = new Map<string, HTMLElement>();
  const span = (className: string): HTMLElement => createViewerElement(doc, "span", className);
  const topics = (refs: ReadonlySet<string> = hidden, imageId?: string): Set<string> =>
    refs.size ? anchorHiddenTopicIds(items(), nodes, refs, imageId) : new Set();
  const toggle = (ref: string): void => {
    // A point that links only to the picture's own card hides nothing.
    if (!hidden.delete(ref) && topics(new Set([ref])).size) hidden.add(ref);
    changed();
  };
  return {
    topics,
    at: (): string | null => at,
    /** The points of one picture; `label` writes their text. */
    render(el: HTMLElement, image: ViewerImage): void {
      for (const anchor of image.anchors) {
        const dot = createViewerElement(doc, "button");
        dot.type = "button";
        dot.className = anchor.linked ? "vam-anchor is-linked" : "vam-anchor";
        dot.dataset.anchorId = anchor.id;
        // Only numbers reach the style: the position was clamped to 0-1 when the file was read.
        dot.style.left = `${Math.round(anchor.x * 1e6) / 1e4}%`;
        dot.style.top = `${Math.round(anchor.y * 1e6) / 1e4}%`;
        if (anchor.note || anchor.linked) {
          const tip = span("vam-anchor-tip");
          tip.id = `vam-anchor-tip-${image.id}-${anchor.id}`;
          tip.setAttribute("role", "tooltip");
          if (anchor.note) {
            const note = span("vam-anchor-tip-note");
            note.textContent = anchor.note;
            tip.append(note);
          }
          if (anchor.linked) tip.append(span("vam-anchor-tip-links"));
          dot.append(tip);
          dot.setAttribute("aria-describedby", tip.id);
        }
        // A press on an anchor never pans the canvas.
        dot.addEventListener("pointerdown", event => event.stopPropagation());
        dot.addEventListener("click", event => {
          event.stopPropagation();
          if (!anchor.linked) return;
          toggle(anchorRef(image.id, anchor.id));
          dot.focus({ preventScroll: true }); // drawing again took the pictures out of the page for a moment
        });
        const mark = (on: boolean): void => {
          const ref = anchorRef(image.id, anchor.id);
          if (!on && at !== ref) return;
          at = on ? ref : null;
          pointed();
        };
        for (const name of ["pointerenter", "focus"]) dot.addEventListener(name, () => mark(true));
        for (const name of ["pointerleave", "blur"]) dot.addEventListener(name, () => mark(false));
        dots.set(anchorRef(image.id, anchor.id), dot);
        el.append(dot);
      }
    },
    /** The text and the state of a picture's points, in the language on screen. */
    label(el: HTMLElement, image: ViewerImage): void {
      const text = ui();
      for (const dot of Array.from(el.querySelectorAll<HTMLElement>(".vam-anchor"))) {
        const anchor = image.anchors.find(each => each.id === dot.dataset.anchorId);
        if (!anchor) continue;
        dot.setAttribute("aria-label", anchor.note ? fill(text.anchorNamed, anchor.note) : text.anchorUnnamed);
        const note = dot.querySelector(".vam-anchor-tip-note");
        if (note) note.textContent = anchor.note;
        const links = dot.querySelector(".vam-anchor-tip-links");
        if (!links) continue;
        const ref = anchorRef(image.id, anchor.id);
        const off = hidden.has(ref);
        dot.classList.toggle("is-topics-hidden", off);
        dot.setAttribute("aria-pressed", String(off));
        links.textContent = off
          ? fill(text.anchorTopicsHidden, topics(new Set([ref])).size)
          : fill(text.anchorLinks, image.links.filter(link => link.anchor === anchor.id).length) +
            text.anchorClickToHide;
      }
    },
    /** The button that shows every hidden card of a picture, in its title bar; none while nothing is hidden. */
    showAll(bar: HTMLElement, image: ViewerImage): void {
      bar.querySelector(".vam-annotated-showall")?.remove();
      const count = topics(hidden, image.id).size;
      if (!count) return;
      const all = createViewerElement(doc, "button", "vam-annotated-showall");
      all.type = "button";
      all.textContent = fill(ui().anchorShowAll, count);
      all.addEventListener("pointerdown", event => event.stopPropagation());
      all.addEventListener("click", event => {
        event.stopPropagation();
        const first = image.anchors.find(anchor => hidden.has(anchorRef(image.id, anchor.id)));
        for (const anchor of image.anchors) hidden.delete(anchorRef(image.id, anchor.id));
        changed();
        // This button is gone: the keyboard goes on from the first point that was off.
        if (first) dots.get(anchorRef(image.id, first.id))?.focus({ preventScroll: true });
      });
      bar.append(all);
    },
    /** The reader goes to a card that a point hides: that point shows its cards again. */
    reveal(id: string): void {
      if (!topics().has(id)) return;
      for (const image of images)
        for (const anchor of image.anchors) {
          const ref = anchorRef(image.id, anchor.id);
          if (hidden.has(ref) && topics(new Set([ref])).has(id)) hidden.delete(ref);
        }
      changed();
    }
  };
}
