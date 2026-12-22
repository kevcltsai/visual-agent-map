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

const PAN_STEP = 80;
const FIT_EDGE = 12;
/** Px the pointer may move in a press that still counts as a click on a card. */
const CLICK_SLOP = 4;
/** Below this fitted scale (a narrow window) a card shows its title only. */
const SUMMARY_SCALE = 0.55;
const LAYOUT = { direction: "right", spacing: "compact" } as const;

/**
 * The example's cards as a picture of a map: laid out and joined by the same pure functions as a real map (`arrangeMap`,
 * `edgePathData`), but with no map file, session, repository or AI port. It can be moved, zoomed and fitted; a press on a card shows
 * its note under the map. Nothing can be edited.
 */
export class ExampleMap {
  private view: View = { scale: 1, x: 0, y: 0 };
  private natural: Size = { width: CARD_WIDTH, height: CARD_WIDTH };
  private readonly viewport: HTMLElement;
  private readonly stage: HTMLElement;
  private readonly edges: SVGElement;
  private readonly noteEl: HTMLElement;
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
    private readonly example: OnboardingExample
  ) {
    this.viewport = root.createDiv({
      cls: "vam-example-viewport",
      attr: { role: "group", tabindex: "0", "aria-label": t("ui.guide_example_map_label") }
    });
    this.stage = this.viewport.createDiv({ cls: "vam-example-stage" });
    this.edges = createSvg("svg");
    this.edges.setAttribute("class", "vam-example-edges");
    this.edges.setAttribute("aria-hidden", "true");
    this.stage.appendChild(this.edges);
    for (const card of example.cards) this.cards.set(card.id, this.drawCard(card));
    const bar = root.createDiv({ cls: "vam-example-bar" });
    this.noteEl = bar.createDiv({
      cls: "vam-example-card-note",
      text: t("ui.guide_example_map_hint"),
      attr: { role: "status" }
    });
    const tools = bar.createDiv({ cls: "vam-example-tools" });
    this.tool(tools, "zoom-out", t("ui.zoom_out"), () => this.zoom(1 / ZOOM_STEP));
    this.tool(tools, "zoom-in", t("ui.zoom_in"), () => this.zoom(ZOOM_STEP));
    this.tool(tools, "maximize", t("ui.guide_example_fit"), () => this.fit(), true);
    this.listen(root);
    this.fit();
    if (typeof ResizeObserver === "undefined") return;
    // The first layout may report no size yet, and the window can be resized: keep the whole map in view until the user moves it.
    this.resizeObserver = new ResizeObserver(() => {
      if (!this.moved) this.fit();
    });
    this.resizeObserver.observe(this.viewport);
  }
  dispose(): void {
    this.resizeObserver?.disconnect();
    this.resizeObserver = null;
    this.pointers.clear();
  }

  private drawCard(card: ExampleCard): HTMLElement {
    const el = this.stage.createEl("button", {
      cls: "vam-example-card",
      attr: { type: "button", "aria-pressed": "false" }
    });
    el.createSpan({ cls: "vam-example-card-title", text: card.title });
    el.createSpan({ cls: "vam-example-card-summary", text: card.summary });
    el.addEventListener("click", () => {
      if (!this.dragged) this.open(card);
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
  }
  private tool(parent: HTMLElement, icon: string, label: string, run: () => void, named = false): void {
    const button = parent.createEl("button", {
      cls: "vam-example-tool",
      attr: { type: "button", "aria-label": label }
    });
    setIcon(button.createSpan({ attr: { "aria-hidden": "true" } }), icon);
    if (named) button.createSpan({ text: label });
    button.addEventListener("click", run);
  }

  private size(): Size {
    return { width: this.viewport.clientWidth || 800, height: this.viewport.clientHeight || 480 };
  }
  /** Lays the cards out for the room there is. Text, borders and lines are drawn larger the smaller the fitted map is, so they stay readable. */
  private arrange(): void {
    const { width } = this.size();
    const levels = Math.max(0, ...this.example.cards.map(card => this.depth(card)));
    // 330 is the compact column distance of map-layout.ts; a wrong guess here only changes the text size.
    const scale = Math.min(
      1,
      fitScale({ width: levels * 330 + CARD_WIDTH, height: 1 }, { width, height: 1e6 }, FIT_EDGE)
    );
    this.stage.setCssProps({ "--vam-example-unit": `${Math.round((1 / scale) * 1000) / 1000}px` });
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
    const left = Math.min(...placed.map(node => node.x));
    const top = Math.min(...placed.map(node => node.y));
    this.places.clear();
    for (const node of placed) {
      const place = { x: node.x - left, y: node.y - top, w: CARD_WIDTH, h: heightOf(node.id) ?? DEFAULT_CARD_HEIGHT };
      this.places.set(node.id, place);
      this.cards.get(node.id)?.setCssProps({ left: `${place.x}px`, top: `${place.y}px` });
    }
    const boxes = [...this.places.values()];
    this.natural = {
      width: Math.max(...boxes.map(box => box.x + box.w)),
      height: Math.max(...boxes.map(box => box.y + box.h))
    };
    this.edges.replaceChildren(
      ...placed.flatMap(node => {
        const child = this.places.get(node.id);
        const parent = node.parentId ? this.places.get(node.parentId) : undefined;
        if (!child || !parent) return [];
        const line = createSvg("path");
        line.setAttribute(
          "d",
          edgePathData(parent.x + parent.w, parent.y + parent.h / 2, child.x, child.y + child.h / 2)
        );
        return [line];
      })
    );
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
      this.viewport.removeClass("is-dragging");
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
      this.viewport.addClass("is-dragging");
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
    if (event.ctrlKey || event.metaKey || event.altKey) return;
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
