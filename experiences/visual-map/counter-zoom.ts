/** The elements on the stage that keep a readable size while the map is zoomed out: what in styles.css reads `--vam-zoom`. */
interface Readers {
  /** What the stylesheet sizes by the zoom. */
  selector: string;
  /** The zooms below 100% at which it does so; outside them the size stays as it was at the nearer end. */
  from: number;
  to: number;
  /** Set on a card, for the card alone: what is in the card does not take it over (see `@property` in styles.css). */
  own?: boolean;
}
export const COUNTER_ZOOMED: readonly Readers[] = [
  {
    selector: ".vam-card-edge, .vam-boundary-label-input, .vam-removed-branch, .vam-level-card",
    from: 0,
    to: 1
  },
  {
    // Only the rows that show: a card's row is brought up to date when it opens (card-toolbar.ts).
    selector: ".vam-node.is-selected > .vam-node-tools, .vam-node:focus-within > .vam-node-tools",
    from: 0,
    to: 1
  },
  { selector: ".vam-tree-zone text, .vam-level-switch", from: 0, to: 0.9 },
  {
    selector: [
      ".vam-node > .vam-card-title",
      ".vam-node > .vam-change-tag",
      ".vam-node > .vam-proof-tag",
      ".vam-node-header > .vam-node-rerun",
      ".vam-node-header > .vam-collapse-button",
      ".vam-node-header > .vam-status-error",
      ".vam-node-header > .vam-node-stop",
      ".vam-boundary-label",
      ".vam-summary-text",
      ".vam-text-node-body",
      ".vam-knowledge-ref-title"
    ].join(", "),
    from: 0,
    // The overview lasts up to 65% on the way in (zoom-tier.ts).
    to: 0.66
  },
  {
    selector: ".vam-node[data-trust], .vam-depth-sheets, .vam-depth-shape, .vam-done-glow",
    from: 0.6,
    to: 1,
    own: true
  }
];

/** How long the wheel rests before what is out of sight follows, and how much of it at a time, so that none of it is felt. */
const REST_MS = 200;
const NEXT_MS = 30;
const AT_ONCE = 60;

/**
 * Tells the stylesheet how far the map is zoomed out. Written on the stage, one new value makes the browser work out the style of
 * everything on the map again, at every turn of the wheel: 70 ms on a map of 300 cards. So only a new stage gets it there, before
 * it is drawn; after that it is written on the elements that use it, and on those that come later.
 */
export class CounterZoom {
  private stage: HTMLElement | null = null;
  private now = "";
  private written: string[] = [];
  private later: MutationObserver | null = null;
  /** What is outside the window and still has an older size: written when it comes into sight, or once the wheel rests. */
  private readonly behind = new Map<HTMLElement, Map<Readers, string>>();
  private rest = 0;

  show(
    stage: HTMLElement,
    value: string,
    inSight: (card: HTMLElement) => boolean,
    fresh: (value: string) => void
  ): void {
    if (this.stage !== stage) {
      this.close();
      this.stage = stage;
      this.now = value;
      this.written = COUNTER_ZOOMED.map(readers => inRange(readers, value));
      fresh(value);
      return;
    }
    if (this.now === value && !this.behind.size) return;
    this.now = value;
    const seen = new Map<HTMLElement, boolean>();
    const shows = (el: HTMLElement): boolean => {
      const card = el.closest<HTMLElement>(".vam-node");
      if (!card) return true;
      if (!seen.has(card)) seen.set(card, inSight(card));
      return seen.get(card)!;
    };
    COUNTER_ZOOMED.forEach((readers, i) => {
      const wanted = inRange(readers, value);
      if (this.written[i] === wanted) return;
      this.written[i] = wanted;
      stage.querySelectorAll<HTMLElement>(readers.selector).forEach(el => {
        if (shows(el)) {
          this.behind.get(el)?.delete(readers);
          write(el, readers, wanted);
        } else this.keepBehind(el, readers, wanted);
      });
    });
    for (const el of this.behind.keys()) if (shows(el)) this.bringUp(el);
    if (this.behind.size) this.whenResting();
    this.watch(stage);
  }
  close(): void {
    this.later?.disconnect();
    this.later = null;
    this.stage = null;
    window.clearTimeout(this.rest);
    this.behind.clear();
  }
  private keepBehind(el: HTMLElement, readers: Readers, value: string): void {
    const waiting = this.behind.get(el) ?? new Map<Readers, string>();
    waiting.set(readers, value);
    this.behind.set(el, waiting);
  }
  private bringUp(el: HTMLElement): void {
    this.behind.get(el)?.forEach((value, readers) => write(el, readers, value));
    this.behind.delete(el);
  }
  private whenResting(wait = REST_MS): void {
    window.clearTimeout(this.rest);
    this.rest = window.setTimeout(() => {
      let left = AT_ONCE;
      for (const el of this.behind.keys()) {
        if (left-- <= 0) break;
        this.bringUp(el);
      }
      if (this.behind.size) this.whenResting(NEXT_MS);
    }, wait);
  }
  /** What is put on the stage later still takes the stage's old value over: it gets the one that holds before it is seen. */
  private watch(stage: HTMLElement): void {
    if (this.later || typeof MutationObserver === "undefined") return;
    this.later = new MutationObserver(changes => {
      if (this.stage !== stage) return;
      for (const change of changes)
        for (const added of Array.from(change.addedNodes))
          if (added.nodeType === 1 && added.isConnected) this.catchUp(added as HTMLElement);
    });
    this.later.observe(stage, { childList: true, subtree: true });
  }
  private catchUp(added: HTMLElement): void {
    COUNTER_ZOOMED.forEach((readers, i) => {
      const value = this.written[i];
      if (added.matches(readers.selector)) write(added, readers, value);
      added.querySelectorAll<HTMLElement>(readers.selector).forEach(el => write(el, readers, value));
    });
  }
}
const inRange = ({ from, to }: Readers, value: string): string => String(Math.min(to, Math.max(from, Number(value))));
const write = (el: HTMLElement, { own }: Readers, value: string): void =>
  el.style.setProperty(own ? "--vam-own-zoom" : "--vam-zoom", value);
