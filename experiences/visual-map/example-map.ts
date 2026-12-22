import { setIcon } from "obsidian";
import { t } from "../../i18n";
import { CARD_WIDTH, type MapNode } from "../../map-graph";
import { arrangeMap, DEFAULT_CARD_HEIGHT } from "../../map-layout";
import {
  fitScale,
  fitView,
  panBy,
  wheelFactor,
  zoomAt,
  ZOOM_STEP,
  type Size,
  type View
} from "../mermaid-zoom/zoom-math";
import type { ExampleCard, OnboardingExample } from "./onboarding-example";
import { edgePathData } from "./relation-geometry";
import { TREE_KIND_KEY, ZONE_PAD, zoneRects } from "./tree-zones";

const PAN_STEP = 80;
const FIT_EDGE = 12;
/** Px the pointer may move in a press that still counts as a click on a card. */
const CLICK_SLOP = 4;
/** Below this fitted scale (a narrow window) a card shows its title only. */
const SUMMARY_SCALE = 0.5;
const LAYOUT = { direction: "right", spacing: "compact" } as const;

/**
 * The example's cards as a picture of a map: laid out and joined by the same pure functions as a real map (`arrangeMap`,
 * `edgePathData`, `zoneRects`) and drawn with the real map's classes, but with no map file, session, repository or AI port. It can
 * be moved, zoomed and fitted; one card is always selected and its short note stands under the map, with a button for the finished
 * note when the card has one. Nothing can be edited.
 */
export class ExampleMap {
  private view: View = { scale: 1, x: 0, y: 0 };
  private natural: Size = { width: CARD_WIDTH, height: CARD_WIDTH };
  private readonly viewport: HTMLElement;
  private readonly stage: HTMLElement;
  private readonly zone: SVGElement;
  private readonly edges: SVGElement;
  private readonly noteEl: HTMLElement;
  private readonly whole: HTMLElement;
  private more: HTMLElement | null = null;
  /** The finished note stands in the place of the map: the map keeps its view and leaves the keys alone. */
  covered = false;
  /** The row under the map: the note, the key that shows the whole map, and what the window adds. */
  readonly bar: HTMLElement;
  private readonly cards = new Map<string, HTMLElement>();
  private readonly places = new Map<string, { x: number; y: number; w: number; h: number }>();
  private readonly pointers = new Map<number, { x: number; y: number }>();
  private pressed: { x: number; y: number } | null = null;
  private dragged = false;
  /** The user has moved or zoomed the map: a resized window no longer fits it again. */
  private moved = false;
  private resizeObserver: ResizeObserver | null = null;

  constructor(
    root: HTMLElement,
    private readonly example: OnboardingExample,
    private readonly read: (card: ExampleCard) => void
  ) {
    this.viewport = root.createDiv({
      cls: "vam-viewport vam-example-viewport",
      attr: { role: "group", tabindex: "0", "aria-label": t("ui.guide_example_map_label") }
    });
    this.stage = this.viewport.createDiv({ cls: "vam-stage vam-example-stage" });
    this.zone = createSvg("svg");
    this.zone.setAttribute("class", "vam-tree-zones");
    this.edges = createSvg("svg");
    this.edges.setAttribute("class", "vam-edges");
    for (const layer of [this.zone, this.edges]) {
      layer.setAttribute("aria-hidden", "true");
      this.stage.appendChild(layer);
    }
    for (const card of example.cards) this.cards.set(card.id, this.drawCard(card));
    this.bar = root.createDiv({ cls: "vam-example-bar" });
    this.noteEl = this.bar.createDiv({ cls: "vam-example-card-note", attr: { role: "status" } });
    this.whole = this.bar.createEl("button", {
      cls: "vam-example-fit",
      attr: { type: "button", "aria-label": t("ui.guide_example_fit") }
    });
    setIcon(this.whole, "maximize");
    this.whole.addEventListener("click", () => this.fit());
    // Opens as a freshly built map does: the main card selected, its note in view.
    this.open(example.cards[0]);
    this.listen(root);
    this.fit();
    if (typeof ResizeObserver === "undefined") return;
    // The first layout may report no size yet, and the window can be resized: keep the whole map in view until the user moves it.
    this.resizeObserver = new ResizeObserver(() => {
      if (!this.moved && !this.covered) this.fit();
    });
    this.resizeObserver.observe(this.viewport);
  }
  /** Back from a finished note: the focus returns to the button that opened it. */
  uncover(): void {
    this.covered = false;
    this.more?.focus();
  }
  dispose(): void {
    this.resizeObserver?.disconnect();
    this.resizeObserver = null;
    this.pointers.clear();
  }

  private drawCard(card: ExampleCard): HTMLElement {
    // A div, as on the real map: Obsidian's own button look would win over the card's.
    const el = this.stage.createDiv({
      cls: "vam-node vam-example-card",
      attr: { role: "button", tabindex: "0", "aria-pressed": "false", "data-node-id": card.id }
    });
    // Only the frame, as on the real map (card-trust.ts).
    if (card.trust) el.dataset.trust = String(card.trust);
    el.createDiv({ cls: "vam-card-title", text: card.title });
    el.createEl("p", { cls: "vam-card-summary", text: card.summary });
    el.addEventListener("click", () => {
      if (!this.dragged) this.open(card);
    });
    el.addEventListener("keydown", event => {
      if (event.key !== "Enter" && event.key !== " ") return;
      event.preventDefault();
      this.open(card);
    });
    el.addEventListener("focus", () => this.reveal(card.id));
    return el;
  }
  private open(card: ExampleCard): void {
    for (const [id, el] of this.cards) {
      el.toggleClass("is-selected", id === card.id);
      el.setAttr("aria-pressed", String(id === card.id));
    }
    this.noteEl.empty();
    this.noteEl.createDiv({ cls: "vam-example-note-title", text: card.title });
    this.noteEl.createDiv({ text: card.note });
    this.more?.remove();
    this.more = null;
    this.noteEl.toggleClass("has-more", !!card.fullNote);
    if (!card.fullNote) return;
    this.more = this.bar.createEl("button", {
      cls: "vam-example-more",
      text: t("ui.guide_example_full_note"),
      attr: { type: "button" }
    });
    this.bar.insertBefore(this.more, this.whole);
    this.more.addEventListener("click", () => this.read(card));
  }

  private size(): Size {
    return { width: this.viewport.clientWidth || 800, height: this.viewport.clientHeight || 480 };
  }
  /**
   * Lays the cards out for the room there is, and gives the map just the height the tree needs (the window follows it, up to its own
   * limit), so no empty band stays above and below. `--vam-zoom` is the opening scale: as on the real map, words are drawn larger when
   * it is small.
   */
  private arrange(): void {
    const levels = Math.max(0, ...this.example.cards.map(card => this.depth(card)));
    // 330 is the compact column distance of map-layout.ts.
    const full = { width: levels * 330 + CARD_WIDTH + ZONE_PAD * 2, height: 1 };
    const widest = Math.min(1, fitScale(full, { width: this.size().width, height: 1e6 }, FIT_EDGE));
    this.place(widest);
    this.viewport.setCssProps({
      "--vam-example-height": `${Math.ceil(this.natural.height * widest) + FIT_EDGE * 2 + 2}px`
    });
    // A low window cannot give that height: the words are measured once more for the smaller scale.
    const scale = fitScale(this.natural, this.size(), FIT_EDGE);
    if (scale >= widest) return;
    this.place(scale);
    // Larger words make taller cards, so the map may end up smaller than measured: too small for summaries, it shows titles only.
    const last = fitScale(this.natural, this.size(), FIT_EDGE);
    if (scale >= SUMMARY_SCALE && last < SUMMARY_SCALE) this.place(last);
  }
  private place(scale: number): void {
    this.stage.setCssProps({ "--vam-zoom": String(Math.round(scale * 1000) / 1000) });
    this.stage.toggleClass("is-compact", scale < SUMMARY_SCALE);
    const heightOf = (id: string): number | undefined => this.cards.get(id)?.offsetHeight || undefined;
    const nodes = this.example.cards.map((card): MapNode => ({
      id: card.id,
      path: card.id,
      parentId: card.parentId,
      x: 0,
      y: 0,
      collapsed: false
    }));
    const placed = arrangeMap(nodes, undefined, heightOf, LAYOUT);
    const [area] = zoneRects([{ rootId: nodes[0].id, kind: "knowledge", ids: nodes.map(node => node.id) }], id => {
      const node = placed.find(item => item.id === id);
      return node && { x: node.x, y: node.y, w: CARD_WIDTH, h: heightOf(id) ?? DEFAULT_CARD_HEIGHT };
    });
    this.natural = { width: area.rect.w, height: area.rect.h };
    this.places.clear();
    for (const node of placed) {
      const place = {
        x: node.x - area.rect.x,
        y: node.y - area.rect.y,
        w: CARD_WIDTH,
        h: heightOf(node.id) ?? DEFAULT_CARD_HEIGHT
      };
      this.places.set(node.id, place);
      this.cards.get(node.id)?.setCssProps({ left: `${place.x}px`, top: `${place.y}px` });
    }
    this.drawArea();
    this.edges.replaceChildren(
      ...placed.flatMap(node => {
        const child = this.places.get(node.id);
        const parent = node.parentId ? this.places.get(node.parentId) : undefined;
        if (!child || !parent) return [];
        const line = createSvg("path");
        line.setAttribute("class", "vam-edge");
        line.setAttribute("data-parent-line", "");
        line.setAttribute(
          "d",
          edgePathData(parent.x + parent.w, parent.y + parent.h / 2, child.x, child.y + child.h / 2)
        );
        return [line];
      })
    );
  }
  /** The tinted area behind the tree with its name, as the real map draws it (edge-layer.ts), without the handle that moves it. */
  private drawArea(): void {
    const group = createSvg("g");
    group.setAttribute("class", "vam-tree-zone is-knowledge");
    const rect = createSvg("rect");
    rect.setAttribute("rx", "18");
    rect.setAttribute("width", String(this.natural.width));
    rect.setAttribute("height", String(this.natural.height));
    const name = createSvg("text");
    name.textContent = t(TREE_KIND_KEY.knowledge);
    name.setAttribute("x", String(ZONE_PAD));
    name.setAttribute("y", "6");
    group.replaceChildren(rect, name);
    this.zone.replaceChildren(group);
  }
  private depth(card: ExampleCard): number {
    const parent = this.example.cards.find(item => item.id === card.parentId);
    return parent ? this.depth(parent) + 1 : 0;
  }

  /** The whole map in view, as it opens. */
  private fit(): void {
    this.moved = false;
    this.arrange();
    this.show(fitView(this.natural, this.size(), FIT_EDGE));
  }
  private zoom(factor: number): void {
    const { width, height } = this.size();
    this.move(zoomAt(this.view, factor, width / 2, height / 2));
  }
  private move(view: View): void {
    this.moved = true;
    this.show(view);
  }
  private show(view: View): void {
    this.view = view;
    this.stage.setCssProps({ transform: `translate(${view.x}px, ${view.y}px) scale(${view.scale})` });
  }
  /** A card the keyboard reached outside the visible part: the map moves just enough to show it. */
  private reveal(id: string): void {
    const place = this.places.get(id);
    if (!place || this.pressed) return;
    const { width, height } = this.size();
    const shift = (start: number, length: number, room: number): number =>
      start < FIT_EDGE || length > room
        ? FIT_EDGE - start
        : start + length > room - FIT_EDGE
          ? room - FIT_EDGE - start - length
          : 0;
    const { scale, x, y } = this.view;
    const dx = shift(place.x * scale + x, place.w * scale, width);
    const dy = shift(place.y * scale + y, place.h * scale, height);
    if (Math.abs(dx) > 1 || Math.abs(dy) > 1) this.move(panBy(this.view, dx, dy));
  }

  private listen(root: HTMLElement): void {
    const at = (event: MouseEvent): { x: number; y: number } => {
      const box = this.viewport.getBoundingClientRect();
      return { x: event.clientX - box.left, y: event.clientY - box.top };
    };
    this.viewport.addEventListener(
      "wheel",
      event => {
        event.preventDefault();
        const point = at(event);
        this.move(zoomAt(this.view, wheelFactor(event.deltaY, event.ctrlKey, event.deltaMode), point.x, point.y));
      },
      { passive: false }
    );
    this.viewport.addEventListener("pointerdown", event => {
      if (event.button > 0) return;
      if (!this.pointers.size) {
        this.pressed = at(event);
        this.dragged = false;
      }
      this.pointers.set(event.pointerId, at(event));
    });
    this.viewport.addEventListener("pointermove", event => this.drag(event, at(event)));
    const up = (event: PointerEvent): void => {
      this.pointers.delete(event.pointerId);
      if (this.pointers.size) return;
      this.pressed = null;
      this.viewport.removeClass("is-panning");
    };
    // Released outside before the drag captured the pointer: `pointerleave` ends the press.
    for (const type of ["pointerup", "pointercancel", "pointerleave"] as const)
      this.viewport.addEventListener(type, up);
    root.addEventListener("keydown", event => this.key(event));
  }
  private drag(event: PointerEvent, next: { x: number; y: number }): void {
    const last = this.pointers.get(event.pointerId);
    if (!last || !this.pressed) return;
    if (!this.dragged) {
      if (this.pointers.size < 2 && Math.hypot(next.x - this.pressed.x, next.y - this.pressed.y) <= CLICK_SLOP) return;
      this.dragged = true;
      this.viewport.addClass("is-panning");
    }
    // Captured only once it is a drag: a captured press would send its click to the viewport and not to the card.
    this.viewport.setPointerCapture(event.pointerId);
    const other = [...this.pointers].find(([id]) => id !== event.pointerId)?.[1];
    this.pointers.set(event.pointerId, next);
    if (!other) return this.move(panBy(this.view, next.x - last.x, next.y - last.y));
    const before = Math.hypot(last.x - other.x, last.y - other.y);
    const after = Math.hypot(next.x - other.x, next.y - other.y);
    if (before > 0 && after > 0)
      this.move(zoomAt(this.view, after / before, (next.x + other.x) / 2, (next.y + other.y) / 2));
  }
  private key(event: KeyboardEvent): void {
    if (this.covered || event.ctrlKey || event.metaKey || event.altKey) return;
    // A click made by Enter or Space must open the card even after a drag.
    this.dragged = false;
    const step = event.shiftKey ? PAN_STEP * 3 : PAN_STEP;
    const actions: Record<string, () => void> = {
      "+": () => this.zoom(ZOOM_STEP),
      "=": () => this.zoom(ZOOM_STEP),
      "-": () => this.zoom(1 / ZOOM_STEP),
      _: () => this.zoom(1 / ZOOM_STEP),
      "0": () => this.fit(),
      ArrowLeft: () => this.move(panBy(this.view, step, 0)),
      ArrowRight: () => this.move(panBy(this.view, -step, 0)),
      ArrowUp: () => this.move(panBy(this.view, 0, step)),
      ArrowDown: () => this.move(panBy(this.view, 0, -step))
    };
    if (!Object.hasOwn(actions, event.key)) return;
    event.preventDefault();
    actions[event.key]();
  }
}
