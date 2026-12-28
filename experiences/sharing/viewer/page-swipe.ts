// On a phone, while a card is read: a finger that moves left brings the next page and one that moves right the page before, as in a book.
// The two buttons at the foot do the same (page-bar.ts). The very edge of the screen stays with the browser: from there it goes back.

/** From here on the browser, or the app that shows the page, takes the finger for its own way back. */
const EDGE = 24;
/** The finger has said where it goes: before the browser begins to scroll. */
const SAID = 8;
/** Clearly sideways: a thumb that scrolls runs in a curve. */
const SIDEWAYS = 1.5;
/** A finger that rested first marks words. */
const RESTED_MS = 450;
/** Let go here, the page turns: that far, or a short quick flick. */
const FAR = 90;
const FLICK = 36;
const FLICK_SPEED = 0.35;
/** At the first and the last page it gives a little and comes back. */
const STUCK = 0.2;
const SLIDE_MS = 180;
/** Moved by a finger themselves, or a list of their own. */
const OWN = "input, select, textarea, video, audio, .vam-picture-pane, .vam-level-menu";

interface Held {
  id: number;
  x: number;
  y: number;
  since: number;
  main: HTMLElement;
  /** The way it went the last moment, for its speed. */
  last: { x: number; at: number };
  speed: number;
  turns: boolean;
}

export function followSwipes(
  canvas: HTMLElement,
  pages: { free(): boolean; has(by: 1 | -1): boolean; turn(by: 1 | -1): void }
): void {
  const doc = canvas.ownerDocument;
  const view = doc.defaultView!;
  let held: Held | null = null;

  /** A wide table, a diagram or a formula under the finger slides itself. */
  const slides = (from: Element, page: Element): boolean => {
    for (let el: Element | null = from; el && el !== page; el = el.parentElement)
      if (el.scrollWidth > el.clientWidth + 1 && /auto|scroll/.test(view.getComputedStyle(el).overflowX)) return true;
    return false;
  };
  /** On its side a phone shows the cards beside the page: it stays clear of them. */
  const clip = (main: HTMLElement, by: number): string =>
    by < 0 && main.offsetLeft > 60 ? `inset(0 -100vw 0 ${-by}px)` : "";
  const put = (main: HTMLElement, by: number): void => {
    main.style.transform = by ? `translateX(${by}px)` : "";
    main.style.clipPath = clip(main, by);
  };
  const slide = (main: HTMLElement | null, from: number): void => {
    if (!main?.animate || view.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const clipPath = clip(main, from);
    const at = { transform: `translateX(${from}px)`, ...(clipPath && { clipPath }) };
    const to = { transform: "none", ...(clipPath && { clipPath: "inset(0 -100vw 0 0px)" }) };
    main.animate([at, to], { duration: SLIDE_MS, easing: "ease-out" });
  };
  const moved = (one: Held, x: number): number => {
    const by = x - one.x;
    return pages.has(by < 0 ? 1 : -1) ? by : by * STUCK;
  };
  /** The page goes back to its place: the finger was not meant for it, or went not far enough. */
  const letGo = (): void => {
    const one = held;
    held = null;
    if (!one?.turns) return;
    const by = moved(one, one.last.x);
    put(one.main, 0);
    slide(one.main, by);
  };

  canvas.addEventListener(
    "touchstart",
    event => {
      // A second finger makes the text larger.
      if (event.touches.length > 1) return letGo();
      held = null;
      const [touch] = Array.from(event.touches);
      const from = event.target as Element;
      const page = from.closest?.(".vam-card-page .vam-level-read");
      const main = page?.querySelector<HTMLElement>(":scope > .vam-level-main");
      if (!page || !main || !pages.free() || from.closest(OWN) || slides(from, page)) return;
      if (touch.clientX < EDGE || touch.clientX > view.innerWidth - EDGE) return;
      // Enlarged, one finger moves about on the page; with words marked it moves the end of the mark.
      if ((view.visualViewport?.scale ?? 1) > 1.02 || doc.getSelection()?.isCollapsed === false) return;
      const { identifier: id, clientX: x, clientY: y } = touch;
      const at = event.timeStamp;
      held = { id, x, y, since: at, main, last: { x, at }, speed: 0, turns: false };
    },
    { passive: true }
  );
  canvas.addEventListener(
    "touchmove",
    event => {
      const one = held;
      const touch = Array.from(event.changedTouches).find(({ identifier }) => identifier === one?.id);
      if (!one || !touch) return;
      const across = Math.abs(touch.clientX - one.x),
        along = Math.abs(touch.clientY - one.y);
      if (!one.turns) {
        if (Math.max(across, along) < SAID) return;
        // Once the browser scrolls, the finger is its own until it leaves.
        const meant = across > along * SIDEWAYS && event.timeStamp - one.since < RESTED_MS && event.cancelable;
        if (!meant) return void (held = null);
        one.turns = true;
      }
      if (event.cancelable) event.preventDefault();
      const passed = event.timeStamp - one.last.at;
      if (passed > 0) one.speed = (touch.clientX - one.last.x) / passed;
      one.last = { x: touch.clientX, at: event.timeStamp };
      put(one.main, moved(one, touch.clientX));
    },
    { passive: false }
  );
  canvas.addEventListener("touchend", event => {
    const one = held;
    if (!one || !Array.from(event.changedTouches).some(({ identifier }) => identifier === one.id)) return;
    const far = one.last.x - one.x;
    const by = far < 0 ? 1 : -1;
    // A finger that stopped before it left did not flick.
    const speed = event.timeStamp - one.last.at < 60 ? one.speed : 0;
    const flicked = Math.abs(far) >= FLICK && speed * far > 0 && Math.abs(speed) >= FLICK_SPEED;
    const wide = Math.min(FAR, view.innerWidth / 4);
    if (!one.turns || !(Math.abs(far) >= wide || flicked) || !pages.has(by)) return letGo();
    held = null;
    put(one.main, 0);
    pages.turn(by);
    slide(canvas.querySelector<HTMLElement>(".vam-level-read > .vam-level-main"), (by * view.innerWidth) / 3);
  });
  // The app around the page, or the browser, took the finger.
  canvas.addEventListener("touchcancel", letGo);
}
