// Where the reader is on the page of a card. A page drawn anew (a card added above, a window made narrower) has other heights: the
// lines being read go back to where they stood, not the number of pixels scrolled.

/** The line with the names of the parts stands over the top of the text by then. */
export const UNDER_BAR = 44;
export const topIn = (flow: HTMLElement, el: HTMLElement): number =>
  el.getBoundingClientRect().top - flow.getBoundingClientRect().top + flow.scrollTop;

interface Mark {
  key: string;
  /** The same words may stand twice. */
  nth: number;
  el: HTMLElement;
}
/** Something in sight, and how far below the upper edge it stood. */
export type InSight = ReadonlyArray<Pick<Mark, "key" | "nth"> & { top: number }>;

const PAPER = "vam-read-paper";
const BLOCKS = ["h1", "h2", "h3", "h4", "h5", "h6", "p", "li", "td"].map(tag => `.${PAPER} ${tag}`);
function marksIn(flow: HTMLElement): Mark[] {
  const count = new Map<string, number>();
  const all = [".vam-read-title", ".vam-read-card", `.${PAPER}`, ...BLOCKS].join(", ");
  return Array.from(flow.querySelectorAll<HTMLElement>(all)).map(el => {
    const own = ["vam-read-title", PAPER].find(name => el.classList.contains(name));
    const key = own ?? el.dataset.levelId ?? (el.textContent ?? "").slice(0, 60);
    const nth = count.get(key) ?? 0;
    count.set(key, nth + 1);
    return { key, nth, el };
  });
}

/** What the reader has in sight, first what is nearest to the middle of the screen; last the text as a whole. Null at the start of the page: it stays there. */
export function inSight(root: HTMLElement): InSight | null {
  const flow = root.querySelector<HTMLElement>("[data-scroll=page]");
  if (!flow || !(flow.scrollTop > 0)) return null;
  const marks = marksIn(flow).map(({ key, nth, el }) => {
    const top = topIn(flow, el) - flow.scrollTop;
    return { key, nth, top, middle: top + el.offsetHeight / 2 };
  });
  const seen = marks.filter(({ key, middle }) => key !== PAPER && middle > UNDER_BAR && middle < flow.clientHeight);
  // With cards above and text below on one screen, a card that comes in between may move only what is further from the middle.
  const off = ({ middle }: { middle: number }): number => Math.abs(middle - flow.clientHeight / 2);
  seen.sort((a, b) => off(a) - off(b));
  return [...seen, ...marks.filter(({ key }) => key === PAPER)].map(({ key, nth, top }) => ({ key, nth, top }));
}

/** How far to scroll so that the first of these that is still there stands where it stood; null when none is. */
export function scrollFor(flow: HTMLElement, was: InSight): number | null {
  const marks = marksIn(flow);
  for (const { key, nth, top } of was) {
    const mark = marks.find(mark => mark.key === key && mark.nth === nth);
    if (mark) return Math.max(0, topIn(flow, mark.el) - top);
  }
  return null;
}
