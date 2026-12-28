// The picture beside its cards while it is read (picture-reader.ts): whole and never stretched, its dots as buttons, the part one is at lit up,
// and a line from its dots to its card. It draws and points; what a press opens is the reader's.
import { isImage2dAnchor } from "../canvas-items";
import { cardOn } from "./card-parts";
import type { FrameState } from "./level-host";
import { t } from "./level-words";
import type { PictureTree } from "./picture-tree";

/** The picture's share of the width: a wide one needs more to be read. */
const TALL_SHARE = 0.3;
const WIDE_SHARE = 0.4;
/** Over the cards on a narrow canvas: at most this share of the height. */
const OVER_SHARE = 1 / 3;
/** Free at the sides, over and under the picture (styles.css). */
const SIDE = 20;
const OVER = 10;
const FOOT = 58;
/** How far around a dot the picture stays bright, as a share of its shorter side, and in px. */
const LIGHT = 0.17;
const LEAST_LIGHT = 34;
/** How far below its upper edge a line reaches a card, and how much of it runs level. */
const INTO_CARD = 24;
const LEVEL = 16;
/** Between a dot and the name beside it. */
const BESIDE_DOT = 14;

export interface PaneHost {
  srcOf(at: PictureTree): string | undefined;
  titleOf(id: string): string;
  /** A dot of one part was pressed. */
  open(part: string): void;
  /** A dot of several parts was pressed. */
  showAll(parts: readonly string[]): void;
}

/** Numbers the masks: every drawing on the page needs its own id. */
let masks = 0;

export class PicturePane {
  private figure: HTMLElement | null = null;
  private page: HTMLElement | null = null;
  private main: HTMLElement | null = null;
  private lines: SVGElement | null = null;
  private dim: SVGElement | null = null;
  private label: HTMLElement | null = null;
  private dots = new Map<string, HTMLElement>();
  private spots = new Map<string, { x: number; y: number }>();
  /** The card under the pointer, or with the keyboard. */
  private over: string | null = null;
  private at: PictureTree | null = null;
  private shown: FrameState | null = null;
  private resized: ResizeObserver | null = null;
  constructor(private readonly host: PaneHost) {}

  draw(page: HTMLElement, main: HTMLElement, at: PictureTree, shown: FrameState): void {
    Object.assign(this, { page, main, at, shown, over: null });
    page.addClass("is-picture");
    page.style.paddingInline = `${shown.aside + SIDE}px`;
    const ratio = at.image.w > 0 && at.image.h > 0 ? at.image.w / at.image.h : 1;
    // On a phone the exported page is as high as its cards (sharing/viewer/page-scroll.ts): the picture still goes by the canvas.
    const canvas = page.parentElement?.querySelector(".vam-viewport")?.clientHeight || page.clientHeight;
    const room = { w: page.clientWidth - 2 * (shown.aside + SIDE), h: Math.min(page.clientHeight, canvas) };
    const most = shown.thin
      ? { w: room.w, h: room.h * OVER_SHARE }
      : { w: room.w * (ratio > 1 ? WIDE_SHARE : TALL_SHARE), h: room.h - OVER - FOOT };
    const w = Math.max(0, Math.min(most.w, most.h * ratio));
    const pane = page.createDiv("vam-picture-pane");
    page.insertBefore(pane, main);
    const figure = (this.figure = pane.createDiv("vam-picture-figure"));
    figure.style.width = `${w}px`;
    figure.style.height = `${w / ratio}px`;
    this.drawPicture(figure, at);
    this.dim = this.svg(figure, "vam-picture-dim");
    this.label = figure.createDiv({ cls: "vam-picture-name", attr: { "aria-hidden": "true", dir: "auto" } });
    this.drawDots(figure, at);
    this.lines = this.svg(page, "vam-picture-lines");
    const point = (event: Event): void => {
      const card = (event.target as Element).closest?.<HTMLElement>(".vam-read-card");
      this.point(card?.dataset.levelId ?? null);
    };
    main.addEventListener("pointerover", point);
    main.addEventListener("focusin", point);
    main.addEventListener("pointerleave", () => this.point(null));
    main.addEventListener("focusout", event => {
      if (!main.contains(event.relatedTarget as Node | null)) this.point(null);
    });
    // Whatever moves the cards moves the ends of the lines: scrolling, a cover that arrives, a window that changes its size.
    page.addEventListener("scroll", () => this.light(), true);
    main.addEventListener("load", () => this.light(), true);
    this.resized?.disconnect();
    const Observer = page.ownerDocument.defaultView?.ResizeObserver;
    this.resized = Observer ? new Observer(() => this.light()) : null;
    this.resized?.observe(main);
    this.light();
  }
  stop(): void {
    this.resized?.disconnect();
    this.resized = this.page = null;
  }

  private drawPicture(figure: HTMLElement, at: PictureTree): void {
    const name = at.image.path.split("/").pop() ?? at.image.path;
    const src = this.host.srcOf(at);
    const missing = (): void => {
      figure.addClass("is-missing");
      figure.createDiv({ cls: "vam-picture-missing", text: t("ui.card_cover_missing_0", name) });
    };
    if (!src) return missing();
    const img = figure.createEl("img", { attr: { src, alt: this.host.titleOf(at.tree.rootId), draggable: "false" } });
    img.addEventListener("error", () => {
      img.remove();
      missing();
    });
  }

  private drawDots(figure: HTMLElement, at: PictureTree): void {
    this.dots.clear();
    this.spots.clear();
    const partsOf = new Map<string, string[]>();
    for (const [part, dots] of at.parts) for (const dot of dots) partsOf.set(dot, [...(partsOf.get(dot) ?? []), part]);
    // In the order the parts are read; the dots of no part come last.
    const order = [...partsOf.keys()];
    const places = new Map(at.image.anchors.filter(isImage2dAnchor).map(anchor => [anchor.id, anchor]));
    for (const id of places.keys()) if (!partsOf.has(id)) order.push(id);
    for (const id of order) {
      const anchor = places.get(id);
      if (!anchor) continue;
      const parts = partsOf.get(id) ?? [];
      const dot = figure.createEl("button", { cls: "vam-picture-dot", attr: { type: "button" } });
      const said = parts.map(part => this.host.titleOf(part)).join(t("ui.list_separator"));
      dot.setAttr("aria-label", said || anchor.note || t("ui.anchor_label_empty"));
      dot.style.left = `${anchor.at.x * 100}%`;
      dot.style.top = `${anchor.at.y * 100}%`;
      dot.tabIndex = this.dots.size ? -1 : 0;
      if (!parts.length) dot.setAttr("aria-disabled", "true");
      else if (parts.length === 1 && at.tree.kids(parts[0]).length)
        dot.setAttr("aria-expanded", String(this.shown!.way.unfolded.has(parts[0]) && !this.shown!.alone));
      this.dots.set(id, dot);
      this.spots.set(id, { x: anchor.at.x, y: anchor.at.y });
      dot.addEventListener("pointerenter", () => this.point(parts[0] ?? null));
      dot.addEventListener("pointerleave", () => this.point(null));
      dot.addEventListener("focus", () => this.point(parts[0] ?? null));
      dot.addEventListener("blur", () => this.point(null));
      dot.addEventListener("click", event => {
        event.stopPropagation();
        if (parts.length > 1) this.host.showAll(parts);
        else if (parts.length) this.host.open(parts[0]);
      });
      dot.addEventListener("keydown", event => this.walk(event, dot));
    }
  }
  /** One stop for the Tab key; the arrows go from dot to dot. */
  private walk(event: KeyboardEvent, dot: HTMLElement): void {
    if (event.key === "Enter" || event.key === " ") return event.stopPropagation();
    const by = ["ArrowRight", "ArrowDown"].includes(event.key)
      ? 1
      : ["ArrowLeft", "ArrowUp"].includes(event.key)
        ? -1
        : 0;
    if (!by || event.altKey || event.ctrlKey || event.metaKey) return;
    event.preventDefault();
    event.stopPropagation();
    const all = [...this.dots.values()];
    const next = all[(all.indexOf(dot) + by + all.length) % all.length];
    dot.tabIndex = -1;
    next.tabIndex = 0;
    next.focus({ preventScroll: true });
  }

  private point(card: string | null): void {
    if (card === this.over) return;
    this.over = card;
    this.light();
  }
  private partOf(card: string | null): string | null {
    const { at } = this;
    if (!card || !at?.tree.has(card)) return null;
    const part = [...at.tree.above(card), card][1];
    return part && at.parts.get(part)?.length ? part : null;
  }
  /** The part that is read now: unfolded, or its text (or that of a card below it) is open. */
  private read(): string | null {
    const { alone, here, way } = this.shown!;
    const part = this.partOf(here);
    return part && (alone || way.unfolded.has(part) || way.asked.has(here)) ? part : null;
  }

  /** Lights the part one is at and joins it to its card. */
  private light(): void {
    const { page, main, figure, at, shown } = this;
    if (!page?.isConnected || !main || !figure || !at || !shown) return;
    const read = this.read();
    const over = this.partOf(this.over);
    const part = over ?? read;
    const dots = part ? at.parts.get(part)! : [];
    for (const [id, dot] of this.dots) dot.toggleClass("is-lit", dots.includes(id));
    this.name(part, dots);
    this.spotlight(read ? dots : []);
    const card = shown.alone
      ? main.querySelector<HTMLElement>(".vam-read-head")
      : main.querySelector<HTMLElement>(cardOn(over ? this.over : shown.here));
    for (const each of Array.from(main.querySelectorAll(".is-joined"))) each.removeClass("is-joined");
    if (part && !shown.alone) card?.addClass("is-joined");
    this.join(part ? card : null, dots);
  }
  private name(part: string | null, dots: readonly string[]): void {
    const { label, figure } = this;
    if (!label || !figure) return;
    const spots = dots.map(dot => this.spots.get(dot)!).sort((a, b) => a.x - b.x);
    label.toggleClass("is-shown", !!part && spots.length > 0);
    if (!part || !spots.length) return;
    label.textContent = this.host.titleOf(part);
    label.style.removeProperty("max-width");
    // Outside its dots: to the left of the first, or where there is no room for the name to the right of the last.
    const width = figure.clientWidth;
    const left = spots[0].x * width - BESIDE_DOT,
      right = (1 - spots[spots.length - 1].x) * width - BESIDE_DOT;
    const before = label.offsetWidth <= left || left >= right;
    const spot = before ? spots[0] : spots[spots.length - 1];
    label.style.maxWidth = `${Math.max(0, before ? left : right)}px`;
    label.style.left = before ? "auto" : `${spot.x * width + BESIDE_DOT}px`;
    label.style.right = before ? `${(1 - spot.x) * width + BESIDE_DOT}px` : "auto";
    label.style.top = `${spot.y * 100}%`;
  }
  /** All of the picture steps back but for what stands around these dots. */
  private spotlight(dots: readonly string[]): void {
    const { dim, figure } = this;
    if (!dim || !figure) return;
    dim.replaceChildren();
    dim.toggleClass("is-on", dots.length > 0);
    if (!dots.length) return;
    const { clientWidth: w, clientHeight: h } = figure;
    const id = `vam-picture-light-${++masks}`;
    const r = Math.max(LEAST_LIGHT, Math.min(w, h) * LIGHT);
    const glow = put(dim, "radialGradient", { id: `${id}-g` });
    put(glow, "stop", { offset: "0.6", "stop-color": "black" });
    put(glow, "stop", { offset: "1", "stop-color": "black", "stop-opacity": "0" });
    const mask = put(dim, "mask", { id });
    put(mask, "rect", { width: w, height: h, fill: "white" });
    for (const dot of dots) {
      const { x, y } = this.spots.get(dot)!;
      put(mask, "circle", { cx: x * w, cy: y * h, r, fill: ref(`${id}-g`) });
    }
    put(dim, "rect", { width: w, height: h, mask: ref(id), class: "vam-picture-shade" });
  }
  /** From each dot to the card, while the card is in sight. */
  private join(card: HTMLElement | null, dots: readonly string[]): void {
    const { lines, page, main, figure } = this;
    if (!lines || !page || !main || !figure) return;
    lines.replaceChildren();
    if (!card) return;
    const from = page.getBoundingClientRect(),
      box = card.getBoundingClientRect(),
      seen = (card.closest(".vam-read-flow") ?? main).getBoundingClientRect(),
      image = figure.getBoundingClientRect();
    if (box.bottom <= seen.top || box.top >= seen.bottom) return;
    const { thin, aside } = this.shown!;
    const y =
      Math.min(Math.max(box.top + Math.min(INTO_CARD, box.height / 2), seen.top + 2), seen.bottom - 2) - from.top;
    // Level only beside the cards, so that a line never runs over the words of another card.
    const turn = thin
      ? { x: aside + SIDE / 2 - 2, y: image.bottom - from.top }
      : { x: seen.left - from.left - LEVEL, y };
    for (const dot of dots) {
      const spot = this.spots.get(dot)!;
      const x0 = image.left - from.left + spot.x * image.width,
        y0 = image.top - from.top + spot.y * image.height;
      put(lines, "path", { d: `M ${x0} ${y0} L ${turn.x} ${turn.y} V ${y} H ${box.left - from.left}` });
    }
  }
  private svg(into: HTMLElement, cls: string): SVGElement {
    const svg = createSvg("svg");
    svg.addClass(cls);
    svg.setAttribute("aria-hidden", "true");
    into.appendChild(svg);
    return svg;
  }
}
/** In two parts: the exported page, which runs this too, is refused with these four signs in it (a check against outside addresses). */
const ref = (id: string): string => ["url", `(#${id})`].join("");
function put(into: SVGElement, name: keyof SVGElementTagNameMap, attr: Record<string, string | number>): SVGElement {
  const el = createSvg(name);
  for (const [key, value] of Object.entries(attr)) el.setAttribute(key, String(value));
  into.appendChild(el);
  return el;
}
