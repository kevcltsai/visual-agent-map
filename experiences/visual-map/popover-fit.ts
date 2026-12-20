/** Room kept between a menu and the edge that would clip it. */
const EDGE_GAP = 8;

/** Where an upward menu goes, in window coordinates: its own height, its bottom edge, its box, and the area that is not clipped. */
export interface PopoverRoom {
  /** The height the menu needs to show every row. */
  need: number;
  /** The menu's bottom edge where the CSS puts it (above its box). */
  menuBottom: number;
  /** The bottom edge of the box the menu belongs to (it opens below this when it goes down). */
  boxBottom: number;
  /** The visible area: the window, cut by every ancestor that clips or scrolls. */
  clipTop: number;
  clipBottom: number;
}

/**
 * Up when it fits there (the usual place); else the side with more room, at most as tall as that room so every row can be
 * scrolled to. `maxHeight` null leaves the CSS height alone.
 */
export function popoverPlace(room: PopoverRoom): { below: boolean; maxHeight: number | null } {
  const above = room.menuBottom - room.clipTop - EDGE_GAP;
  if (room.need <= above) return { below: false, maxHeight: null };
  const below = room.clipBottom - room.boxBottom - EDGE_GAP;
  if (below > above) return { below: true, maxHeight: room.need <= below ? null : Math.max(0, Math.floor(below)) };
  return { below: false, maxHeight: Math.max(0, Math.floor(above)) };
}

/**
 * A menu that opens upward from the message box (absolute, its `bottom` above the box) was cut off where there is little room
 * above it, such as the opening screen's card: the top rows (Claude in the model menu) could be neither seen nor scrolled to.
 * Called once the menu is shown: it opens below the box (class `is-below`) when there is more room there, and is made no
 * taller than the room it has, so it scrolls instead of being cut.
 */
export function fitPopover(menu: HTMLElement): void {
  const win = menu.ownerDocument?.defaultView;
  const box = menu.offsetParent;
  if (!win || !box) return;
  menu.removeClass("is-below");
  menu.style.removeProperty("max-height");
  const need = menu.scrollHeight + (menu.offsetHeight - menu.clientHeight);
  if (!need) return;
  let clipTop = 0,
    clipBottom = win.innerHeight;
  for (let el = menu.parentElement; el; el = el.parentElement) {
    if (win.getComputedStyle(el).overflowY === "visible") continue;
    const rect = el.getBoundingClientRect();
    clipTop = Math.max(clipTop, rect.top);
    clipBottom = Math.min(clipBottom, rect.bottom);
  }
  const place = popoverPlace({
    need,
    menuBottom: menu.getBoundingClientRect().bottom,
    boxBottom: box.getBoundingClientRect().bottom,
    clipTop,
    clipBottom
  });
  menu.toggleClass("is-below", place.below);
  if (place.maxHeight !== null) menu.style.maxHeight = `${place.maxHeight}px`;
}
