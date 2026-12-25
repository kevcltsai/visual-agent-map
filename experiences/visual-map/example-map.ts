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

type Point = { x: number; y: number };
type Place = Point & { w: number; h: number };

const PAN_STEP = 80;
const FIT_EDGE = 12;
/** Px the pointer may move in a press that still counts as a click on a card. */
const CLICK_SLOP = 4;
const LABEL_ID = "vam-example-map-label";
/** Below this fitted scale (a narrow window) a card shows its title only. */
const SUMMARY_SCALE = 0.5;
const LAYOUT = { direction: "right", spacing: "compact" } as const;

/**
 * The example's cards as a picture of a map: laid out and joined by the same pure functions as a real map (`arrangeMap`,
 * `edgePathData`, `zoneRects`) and drawn with the real map's classes, but with no map file, session, repository or AI port. It can
 * be moved, zoomed and fitted. A card with a finished note has a key that opens it; nothing can be edited.
 */
export class ExampleMap {
  private view: View = { scale: 1, x: 0, y: 0 };
  private natural: Size = { width: CARD_WIDTH, height: CARD_WIDTH };
  private readonly viewport: HTMLElement;
  private readonly stage: HTMLElement;
  private readonly zone: SVGElement;
  private readonly edges: SVGElement;
  private readonly whole: HTMLElement;
  private noteKey: HTMLElement | null = null;
  /** A note stands in the place of the map: the map keeps its view and leaves the keys alone. */
  covered = false;
  /** The row under the map: the key that shows the whole map, and what the window adds. */
  readonly bar: HTMLElement;
  private readonly cards = new Map<string, HTMLElement>();
  private readonly places = new Map<string, Place>();
  /** Where a press began, and the card with a note under it; null once it has become a drag. */
  private pressed: (Point & { card: ExampleCard }) | null = null;
  private readonly pointers = new Map<number, { x: number; y: number }>();
  /** The user has moved or zoomed the map: a resized window no longer fits it again. */
  private moved = false;
  private resizeObserver: ResizeObserver | null = null;

  constructor(
    root: HTMLElement,
    private readonly example: OnboardingExample,
    private readonly read: (card: ExampleCard) => void
  ) {
    // Named by an element and not by `aria-label`: Obsidian shows that one as a tooltip, over the map as soon as it opens.
    root.createDiv({ cls: "vam-sr-only", text: t("ui.guide_example_map_label"), attr: { id: LABEL_ID } });
    this.viewport = root.createDiv({
      cls: "vam-viewport vam-example-viewport",
      attr: { role: "group", tabindex: "0", "aria-labelledby": LABEL_ID }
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
    this.whole = this.bar.createEl("button", {
      cls: "vam-example-fit",
      attr: { type: "button", "aria-label": t("ui.guide_example_fit") }
    });
    setIcon(this.whole, "maximize");
    this.whole.addEventListener("click", () => this.fit());
    this.listen(root);
    this.fit();
    if (typeof ResizeObserver === "undefined") return;
    // The first layout may report no size yet, and the window can be resized: keep the whole map in view until the user moves it.
    this.resizeObserver = new ResizeObserver(() => {
      if (!this.moved && !this.covered) this.fit();
    });
    this.resizeObserver.observe(this.viewport);
  }
  /** Back from a note: the focus returns to the key that opened it. */
  uncover(): void {
    this.covered = false;
    this.noteKey?.focus();
  }
  dispose(): void {
    this.resizeObserver?.disconnect();
    this.resizeObserver = null;
    this.pointers.clear();
  }

  private drawCard(card: ExampleCard): HTMLElement {
    const el = this.stage.createDiv({ cls: "vam-node vam-example-card", attr: { "data-node-id": card.id } });
    el.createDiv({ cls: "vam-card-title", text: card.title });
    el.createEl("p", { cls: "vam-card-summary", text: card.summary });
    if (!card.fullNote) return el;
    el.addClass("has-note");
    this.noteKey = el.createEl("button", {
      cls: "vam-example-open",
      text: t("ui.guide_example_note"),
      attr: { type: "button" }
    });
    // A press of the mouse is read with the card's (`up` below), so only the keyboard's click is left here.
    this.noteKey.addEventListener("click", event => {
      if (event.detail === 0) this.read(card);
    });
    return el;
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
  /** `at`: the point of the window that a zoom keeps in place; the middle unless the pointer gives it. */
  private move(view: View, at?: Point): void {
    this.moved = true;
    const { width, height } = this.size();
    this.show(this.withSummaries(view, at ?? { x: width / 2, y: height / 2 }));
  }
  /**
   * A map that opened with titles only shows the summaries once it is zoomed in far enough to read them. The cards are laid out again
   * for that, so the card at (or nearest to) the point is held there.
   */
  private withSummaries(view: View, at: Point): View {
    if (view.scale < SUMMARY_SCALE || !this.stage.hasClass("is-compact")) return view;
    const on = { x: (at.x - view.x) / view.scale, y: (at.y - view.y) / view.scale };
    const away = (place: Place): number =>
      Math.hypot(
        Math.max(place.x - on.x, 0, on.x - place.x - place.w),
        Math.max(place.y - on.y, 0, on.y - place.y - place.h)
      );
    const [id, before] = [...this.places].reduce((near, next) => (away(next[1]) < away(near[1]) ? next : near));
    this.place(view.scale);
    const after = this.places.get(id) ?? before;
    return {
      scale: view.scale,
      x: at.x - (after.x + on.x - before.x) * view.scale,
      y: at.y - (after.y + ((on.y - before.y) / before.h) * after.h) * view.scale
    };
  }
  private show(view: View): void {
    this.view = view;
    this.stage.setCssProps({ transform: `translate(${view.x}px, ${view.y}px) scale(${view.scale})` });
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
        this.move(
          zoomAt(this.view, wheelFactor(event.deltaY, event.ctrlKey, event.deltaMode), point.x, point.y),
          point
        );
      },
      { passive: false }
    );
    this.viewport.addEventListener("pointerdown", event => {
      if (event.button > 0) return;
      const id = (event.target as HTMLElement | null)?.closest?.<HTMLElement>(".has-note")?.dataset.nodeId;
      const card = this.pointers.size ? undefined : this.example.cards.find(item => item.id === id);
      this.pressed = card ? { ...at(event), card } : null;
      this.pointers.set(event.pointerId, at(event));
      this.viewport.setPointerCapture(event.pointerId);
      this.viewport.addClass("is-panning");
    });
    this.viewport.addEventListener("pointermove", event => this.drag(event, at(event)));
    const up = (event: PointerEvent): void => {
      this.pointers.delete(event.pointerId);
      if (this.pointers.size) return;
      this.viewport.removeClass("is-panning");
      const card = event.type === "pointerup" ? this.pressed?.card : undefined;
      this.pressed = null;
      if (card) this.read(card);
    };
    for (const type of ["pointerup", "pointercancel"] as const) this.viewport.addEventListener(type, up);
    root.addEventListener("keydown", event => this.key(event));
  }
  private drag(event: PointerEvent, next: { x: number; y: number }): void {
    const last = this.pointers.get(event.pointerId);
    if (!last) return;
    if (this.pressed && Math.hypot(next.x - this.pressed.x, next.y - this.pressed.y) <= CLICK_SLOP) return;
    this.pressed = null;
    const other = [...this.pointers].find(([id]) => id !== event.pointerId)?.[1];
    this.pointers.set(event.pointerId, next);
    if (!other) return this.move(panBy(this.view, next.x - last.x, next.y - last.y));
    const before = Math.hypot(last.x - other.x, last.y - other.y);
    const after = Math.hypot(next.x - other.x, next.y - other.y);
    if (before > 0 && after > 0) {
      const middle = { x: (next.x + other.x) / 2, y: (next.y + other.y) / 2 };
      this.move(zoomAt(this.view, after / before, middle.x, middle.y), middle);
    }
  }
  private key(event: KeyboardEvent): void {
    if (this.covered || event.ctrlKey || event.metaKey || event.altKey) return;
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
