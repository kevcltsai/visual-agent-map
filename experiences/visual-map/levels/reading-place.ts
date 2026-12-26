// Where the reader is on the page of a card. A page drawn anew (a card added above, a window made narrower) has other heights: the
// lines being read go back to where they stood, not the number of pixels scrolled.

/** The line with the names of the parts stands over the top of the text by then. */
export const UNDER_BAR = 44;
/** Where the layout puts it. Not where it is painted: a card still sliding to its place (level-motion.ts) counts as there. */
function placed(el: HTMLElement): number {
  const parent = el.offsetParent as HTMLElement | null;
  return el.offsetTop + (parent ? parent.clientTop + placed(parent) : 0);
}
export const topIn = (flow: HTMLElement, el: HTMLElement): number => placed(el) - placed(flow);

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

/**
 * What the reader has in sight, kept from the moment they last scrolled. While the window or the AI chat is being resized the page is
 * squeezed for a moment and drawn several times: noting the place anew each time would let it drift.
 */
export class PagePlace {
  private sight: InSight | null = null;
  /** Where the page was put by itself, and how wide it was drawn. */
  private put: number | null = null;
  private wide = 0;
  /** The reader scrolled the list on the left past the card that is open. */
  private listLeft = false;
  clear(): void {
    this.sight = null;
    this.listLeft = false;
  }
  /** Something on the page was scrolled. */
  scrolled(root: HTMLElement): void {
    const list = root.querySelector<HTMLElement>("[data-scroll=menu]");
    const here = list?.querySelector<HTMLElement>(".is-here");
    if (list && here) {
      const top = topIn(list, here) - list.scrollTop;
      this.listLeft = top + here.offsetHeight <= 0 || top >= list.clientHeight;
    }
    this.note(root);
  }
  /** The open card is brought into sight in the list, but not taken back to while the reader looks further along it. */
  showInList(here: HTMLElement): void {
    if (!this.listLeft) here.scrollIntoView?.({ block: "nearest" });
  }
  note(root: HTMLElement): void {
    const flow = root.querySelector<HTMLElement>("[data-scroll=page]");
    if (!flow || flow.clientWidth !== this.wide || (this.sight && flow.scrollTop === this.put)) return;
    this.sight = inSight(root);
    this.put = flow.scrollTop;
  }
  /** What is drawn next comes or goes below this card: the card itself stays where it stands. */
  hold(root: HTMLElement, id: string): void {
    const flow = root.querySelector<HTMLElement>("[data-scroll=page]");
    const card = flow?.querySelector<HTMLElement>(`.vam-read-card[data-level-id="${CSS.escape(id)}"]`);
    if (!flow || !card) return;
    this.sight = [{ key: id, nth: 0, top: topIn(flow, card) - flow.scrollTop }];
    this.put = flow.scrollTop;
    this.wide = flow.clientWidth;
  }
  /** After a page was drawn: how far it has to be scrolled; null when nothing has to be put back. */
  wanted(flow: HTMLElement): number | null {
    return this.sight && scrollFor(flow, this.sight);
  }
  /** The page stands where `wanted` said, as far as it is long enough yet: its text may still come. */
  drawn(flow: HTMLElement, wanted: number | null, texts: readonly Promise<void>[]): void {
    this.wide = flow.clientWidth;
    this.put = flow.scrollTop;
    const { sight, put } = this;
    if (!sight) return;
    void Promise.allSettled(texts).then(() => {
      // Scrolled by the reader meanwhile, or drawn anew.
      if (this.sight !== sight || !flow.isConnected || ![put, wanted].includes(flow.scrollTop)) return;
      flow.scrollTop = this.wanted(flow) ?? flow.scrollTop;
      this.put = flow.scrollTop;
    });
  }
}

/** How far each part was scrolled, kept while it is drawn anew. */
export class PartScrolls {
  readonly tops = new Map<string, number>();
  /** The parts read to their end. */
  readonly ended = new Set<string>();
  /** Parts still too short for where they stood: their text is on its way. */
  private cut = new Map<HTMLElement, { top: number; now: number }>();
  constructor(
    private readonly parts: () => HTMLElement[],
    private readonly keyOf: (el: HTMLElement) => string
  ) {}
  clear(): void {
    this.tops.clear();
    this.ended.clear();
  }
  note(): void {
    for (const el of this.parts()) {
      const cut = this.cut.get(el);
      this.tops.set(this.keyOf(el), cut && cut.now === el.scrollTop ? cut.top : el.scrollTop);
      const ended = el.scrollTop > 0 && el.scrollTop + el.clientHeight >= el.scrollHeight - 4;
      if (ended) this.ended.add(this.keyOf(el));
      else this.ended.delete(this.keyOf(el));
    }
  }
  putBack(texts: readonly Promise<void>[] = []): void {
    const cut = new Map<HTMLElement, { top: number; now: number }>();
    for (const el of this.parts()) {
      const top = this.tops.get(this.keyOf(el)) ?? 0;
      el.scrollTop = top;
      if (texts.length && el.scrollTop < top) cut.set(el, { top, now: el.scrollTop });
    }
    this.cut = cut;
    if (!cut.size) return;
    void Promise.allSettled(texts).then(() => {
      for (const [el, { top, now }] of cut) if (el.isConnected && el.scrollTop === now) el.scrollTop = top;
      if (this.cut === cut) this.cut = new Map();
    });
  }
}
