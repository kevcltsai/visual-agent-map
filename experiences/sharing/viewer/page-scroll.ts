// On a phone the page itself scrolls while a card of 「閱讀」 is read, not a box inside it: a finger anywhere on the screen moves the text, as on
// the reading page of a book (viewer.css, `vam-card-page`). The reading view goes on asking the box how far it was scrolled; the box answers for
// the page.
import type { LevelViewHost } from "../../visual-map/levels/level-host";
import type { Make } from "./legend";

const ON = "vam-card-page";
/** Too narrow, or too low (a phone on its side), for a box that scrolls under a title that does not. */
const SMALL = "(max-width: 600px), (max-height: 480px)";

export interface PageScroll {
  /** A card was drawn for reading; before it is scrolled to where it was left. */
  drawn: NonNullable<LevelViewHost["drawnPage"]>;
  /** The whole map is back. */
  leave(): void;
}

export function createPageScroll(viewport: HTMLElement): PageScroll {
  const doc = viewport.ownerDocument;
  const root = doc.documentElement;
  const view = doc.defaultView!;
  const small = view.matchMedia(SMALL);
  let box: HTMLElement | null = null;
  let width = view.innerWidth;
  /** How far down the page is read, 0 to 1, and the same kept while the phone is turned. */
  let read = 0;
  let turned: number | null = null;
  const room = (): number => Math.max(1, root.scrollHeight - view.innerHeight);
  /** What stays at the top while the page scrolls. */
  const bar = (): number => doc.querySelector<HTMLElement>(".vam-toolbar")?.offsetHeight ?? 0;
  const topOf = (el: HTMLElement): number => el.getBoundingClientRect().top + view.scrollY - bar();

  function answer(el: HTMLElement): void {
    box = el;
    Object.defineProperties(el, {
      scrollTop: {
        configurable: true,
        get: () => Math.max(0, view.scrollY - topOf(el)),
        // Its start is the start of the page: the title stands above it.
        set: (top: number) => view.scrollTo(0, top > 0 ? top + topOf(el) : 0)
      },
      clientHeight: { configurable: true, get: () => view.innerHeight - bar() }
    });
  }
  function enter(): void {
    if (root.classList.contains(ON)) return;
    // The map behind keeps its size, whatever the browser's own bars do meanwhile: another size would draw the card anew under the finger.
    viewport.style.height = `${viewport.clientHeight}px`;
    root.classList.add(ON);
  }
  function leave(): void {
    box = null;
    if (!root.classList.contains(ON)) return;
    view.scrollTo(0, 0);
    root.classList.remove(ON);
    viewport.style.removeProperty("height");
  }
  view.addEventListener(
    "scroll",
    () => {
      if (view.innerWidth === width && root.classList.contains(ON)) read = view.scrollY / room();
      box?.dispatchEvent(new Event("scroll"));
    },
    { passive: true }
  );
  view.addEventListener("resize", () => {
    if (view.innerWidth === width) return;
    width = view.innerWidth;
    // Turned round: the map is measured again, and the card drawn for it, where it was being read.
    if (box) turned = read;
    leave();
  });
  return {
    drawn: page => {
      const part = page.querySelector<HTMLElement>("[data-scroll]:not([data-scroll=menu])");
      if (!small.matches) return leave();
      enter();
      // The cards beside the one that is read keep their room, on a phone held sideways.
      const main = page.querySelector<HTMLElement>(".vam-level-main");
      main?.style.setProperty("--vam-level-side", main.style.left);
      if (part) answer(part);
      else box = null;
      read = turned ?? 0;
      if (turned !== null) view.requestAnimationFrame(() => view.scrollTo(0, read * room()));
      turned = null;
    },
    leave
  };
}

/** A diagram wider than a phone slides sideways in a box of its own (viewer.css); elsewhere the box looks like nothing. */
export function boxDiagrams(note: HTMLElement, make: Make): void {
  for (const diagram of Array.from(note.querySelectorAll<SVGElement>("svg.pele, svg[aria-roledescription]"))) {
    const box = make("span", "vam-wide");
    // Its own style says that a finger only scrolls the page up and down.
    diagram.style.removeProperty("touch-action");
    diagram.replaceWith(box);
    box.append(diagram);
  }
}
