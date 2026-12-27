import type { Menu } from "obsidian";
import type { GuideItem } from "./guide-list";
import { drawGuideNote, type NoteOffers } from "./guide-note";

/** What a menu of Obsidian is made of; not in its types, so each part may be missing. */
interface MenuParts {
  dom?: HTMLElement;
  items?: { dom?: HTMLElement }[];
}

/**
 * Explains features in a menu that has just opened: before that its entries stand nowhere. `nameOf` finds the entry of each: they get a
 * dot, the first one's explanation stands open under it, and the pointer or the arrow keys on another entry open that one instead. Without
 * it the menu itself is the feature, and the explanation stands on top. `seen` tells what an explanation offers once it opens.
 */
export function explainInMenu(
  menu: Menu,
  room: HTMLElement,
  features: readonly GuideItem[],
  nameOf: ((item: GuideItem) => string) | null,
  seen: (item: GuideItem) => NoteOffers
): void {
  const parts = menu as unknown as MenuParts;
  let note: HTMLElement | null = null;
  const show = (item: GuideItem, put: (el: HTMLElement) => void): void => {
    note?.remove();
    const { next, clear } = seen(item);
    const leave = (go: () => void) => () => {
      menu.hide();
      go();
    };
    note = drawGuideNote(room, item, {
      ...(next ? { next: { ...next, go: leave(next.go) } } : {}),
      ...(clear ? { clear: { ...clear, go: leave(clear.go) } } : {})
    });
    note.addClass("is-in-menu");
    // A press on the text is no choice of the entry, and does not close the menu.
    note.addEventListener("click", event => event.stopPropagation());
    put(note);
    keepIn(parts.dom);
  };
  if (!nameOf) {
    const first = parts.items?.find(({ dom }) => dom?.parentElement)?.dom;
    if (first) show(features[0], el => first.before(el));
    return;
  }
  const Watch = room.ownerDocument.defaultView?.MutationObserver;
  const entries = features.flatMap(item => {
    const el = parts.items?.find(
      ({ dom }) => dom?.querySelector(".menu-item-title")?.textContent === nameOf(item)
    )?.dom;
    return el ? [{ item, el }] : [];
  });
  let shown: HTMLElement | null = null;
  const open = ({ item, el }: (typeof entries)[number]): void => {
    if (shown === el) return;
    shown?.removeClass("is-explained");
    shown = el;
    el.addClass("is-explained");
    el.querySelector(".vam-guide-dot")?.remove();
    show(item, each => el.after(each));
  };
  for (const entry of entries) {
    entry.el.querySelector(".menu-item-title")?.createSpan({ cls: "vam-guide-dot", attr: { "aria-hidden": "true" } });
    // Obsidian marks the entry the pointer or the arrow keys are on.
    if (Watch)
      new Watch(() => entry.el.hasClass("selected") && open(entry)).observe(entry.el, {
        attributes: true,
        attributeFilter: ["class"]
      });
  }
  if (entries.length) open(entries[0]);
}

/** Obsidian placed the menu before the explanation made it larger. */
function keepIn(menu: HTMLElement | undefined): void {
  const view = menu?.ownerDocument.defaultView;
  if (!menu || !view) return;
  const { left, top, right, bottom } = menu.getBoundingClientRect();
  if (right > view.innerWidth) menu.setCssStyles({ left: `${Math.max(0, left - (right - view.innerWidth) - 8)}px` });
  if (bottom > view.innerHeight) menu.setCssStyles({ top: `${Math.max(0, top - (bottom - view.innerHeight) - 8)}px` });
}
