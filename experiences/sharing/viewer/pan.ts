// Pan, pinch and wheel on the page's canvas, as on the map (experiences/visual-map/pan-select.ts).
type Point = { x: number; y: number };

export interface PanHost {
  viewport: HTMLElement;
  moveBy: (dx: number, dy: number) => void;
  zoomBy: (factor: number, at: Point) => void;
  /** A press on the empty canvas that moved nothing. */
  tapped: () => void;
}

/** A press on a card opens it: it is a drag from this distance on. */
const DRAG = 3;

export interface Pan {
  held(): boolean;
  /** This finger moves something else now. */
  release(pointerId: number): void;
}

export function setupPan({ viewport, moveBy, zoomBy, tapped }: PanHost): Pan {
  const pointers = new Map<number, Point>();
  /** Where a press on a card that is read began, until it is a drag. */
  const pressed = new Map<number, Point>();
  let pinchDistance = 0;
  let moved = false;
  /** This drag began on a card. */
  let onCard = false;
  const spread = (): number => {
    const [a, b] = Array.from(pointers.values());
    return Math.hypot(a.x - b.x, a.y - b.y);
  };
  const take = (id: number): void => {
    pressed.delete(id);
    viewport.setPointerCapture(id);
    viewport.classList.add("is-panning");
  };
  // The browser made the whole page larger (two fingers on a text): on the map its own fingers have to be able to make it small again,
  // or the reader stays in there.
  const eye = window.visualViewport;
  const enlarged = (): boolean => !!eye && eye.scale > 1.02;
  eye?.addEventListener("resize", () => viewport.classList.toggle("is-page-enlarged", enlarged()));
  viewport.addEventListener("pointerdown", event => {
    if (event.pointerType === "touch" && enlarged()) return;
    const target = event.target as Element;
    // While the whole map is read its cards stay where they are and fill most of the screen: a drag that starts on one pans too.
    // A finger moves the map wherever it lands, also on a card that can be moved: there it has to rest first (main.ts, pressCard).
    const card = event.pointerType === "touch" ? ".vam-node" : ".vam-level-tree .vam-level-card";
    const read = !!target.closest(card) && (event.pointerType === "touch" || !target.closest("button, a"));
    if ((!read && target.closest(".vam-node, button")) || (event.pointerType === "mouse" && event.button !== 0)) return;
    const at = { x: event.clientX, y: event.clientY };
    pointers.set(event.pointerId, at);
    if (pointers.size === 1) {
      moved = false;
      onCard = read;
    }
    if (read) pressed.set(event.pointerId, at);
    else take(event.pointerId);
    if (pointers.size === 2) {
      for (const id of [...pressed.keys()]) take(id);
      pinchDistance = spread();
    }
  });
  viewport.addEventListener("pointermove", event => {
    const previous = pointers.get(event.pointerId);
    if (!previous) return;
    const from = pressed.get(event.pointerId);
    if (from) {
      if (Math.hypot(event.clientX - from.x, event.clientY - from.y) <= DRAG) return;
      take(event.pointerId);
    }
    pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
    if (pointers.size === 2 && pinchDistance) {
      const [a, b] = Array.from(pointers.values());
      const rect = viewport.getBoundingClientRect();
      const distance = spread();
      zoomBy(distance / pinchDistance, { x: (a.x + b.x) / 2 - rect.left, y: (a.y + b.y) / 2 - rect.top });
      pinchDistance = distance;
      moved = true;
      return;
    }
    const dx = event.clientX - previous.x,
      dy = event.clientY - previous.y;
    if (!dx && !dy) return;
    moved = true;
    moveBy(dx, dy);
  });
  const end = (event: PointerEvent): void => {
    pressed.delete(event.pointerId);
    if (!pointers.delete(event.pointerId)) return;
    if (pointers.size < 2) pinchDistance = 0;
    if (pointers.size) return;
    viewport.classList.remove("is-panning");
    if (event.type !== "pointerup") return;
    if (!moved && !onCard) tapped();
    if (!moved || !onCard) return;
    // The click that ends the drag opens nothing.
    const swallow = (click: Event): void => click.stopPropagation();
    viewport.addEventListener("click", swallow, { capture: true, once: true });
    window.setTimeout(() => viewport.removeEventListener("click", swallow, { capture: true }));
  };
  viewport.addEventListener("pointerup", end);
  viewport.addEventListener("pointercancel", end);
  viewport.addEventListener(
    "wheel",
    event => {
      event.preventDefault();
      const rect = viewport.getBoundingClientRect();
      // Pinch on a trackpad arrives as ctrl+wheel; a mouse wheel moves in notches. Two-finger scrolling pans.
      const zooms =
        event.ctrlKey || event.metaKey || event.deltaMode === 1 || (!event.deltaX && Math.abs(event.deltaY) >= 50);
      if (zooms)
        zoomBy(Math.exp(-event.deltaY * (event.deltaMode === 0 ? 0.002 : 0.04)), {
          x: event.clientX - rect.left,
          y: event.clientY - rect.top
        });
      else moveBy(-event.deltaX, -event.deltaY);
    },
    { passive: false }
  );
  return {
    held: () => pointers.size > 0,
    release: id => {
      pointers.delete(id);
      pressed.delete(id);
    }
  };
}
