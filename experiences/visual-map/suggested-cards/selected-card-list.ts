// 摘要全開: the suggestions of the selected card, listed under its text while it is selected. The cards it would cover step aside on
// the screen only: their places are worked out on a copy of the map (as a 白話 tab does), and Map.md is never written for it.
import { t } from "../../../i18n";
import type { MapDocument, MapNode } from "../../../map-model";
import { isTextItem } from "../canvas-items";
import type { EdgeLayer } from "../edge-layer";
import { computeTidy, mapSignature, overlayPositions } from "../layout-preview";
import { TOOLS_MIN_ZOOM } from "../map-camera";
import type { MapCanvas } from "../map-canvas";
import type { MapLegend } from "../map-legend";
import type { MapLayout } from "../map-layout";
import type { MapSession } from "../session/map-session";
import type { TopicSelection } from "../topic-selection";
import type { SuggestedCards } from "./suggested-cards";
import { drawSuggestionFoot, drawSuggestionRows, suggestionButton, type SuggestionActions } from "./suggestion-rows";

type Place = { x: number; y: number };

/** More suggestions than this are listed on request. */
const SHOWN = 5;
/** A list that opens past the edge is brought into view after the time of a double click, so no second click lands in it. */
const REVEAL_MS = 350;
/** Room for the zoom buttons at the bottom of the map. */
const FOOT_ROOM = 72;

export interface SelectedCardListHost {
  session(): MapSession;
  selection(): TopicSelection;
  mapCanvas(): MapCanvas;
  mapLayout(): MapLayout;
  edgeLayer(): EdgeLayer;
  suggested(): SuggestedCards;
  /** Steps back from under a list that opens where it stands. */
  legend(): Pick<MapLegend, "keepOff">;
  canvasNodes(): readonly MapNode[];
  /** The map shows something else than its cards with their own summaries: 逐層看, a tab, a search, a presentation. */
  elsewhere(id: string): boolean;
  transform(): void;
}

export class SelectedCardList {
  private panel: HTMLElement | null = null;
  private drawnFor = "";
  /** The card whose list shows, and whether all its suggestions do. */
  private at: string | null = null;
  private whole = false;
  private places: ReadonlyMap<string, Place> = new Map();
  private textPlaces: ReadonlyMap<string, Place> = new Map();
  private placedFor = "";
  /** A card is being dragged: every card stands where it is stored. */
  private held = false;
  private syncing = false;
  constructor(private readonly host: SelectedCardListHost) {}

  /** The cards as they stand on screen while a list shows. Copies: never written back to the map. */
  display(nodes: MapNode[]): MapNode[] {
    return this.places.size ? overlayPositions(nodes, this.places) : nodes;
  }

  /** The card that shows its list now. */
  private wanted(): { id: string; card: HTMLElement; titles: string[] } | null {
    const { map } = this.host.session();
    const canvas = this.host.mapCanvas();
    const { selected: id, multiSelectMode, multiSelected } = this.host.selection().state;
    if (!map || !id || this.held || multiSelectMode || multiSelected.size > 1) return null;
    if (canvas.zoomTier === "overview" || map.viewport.zoom < TOOLS_MIN_ZOOM || this.host.elsewhere(id)) return null;
    // The bar of a picture has the picture right under it.
    if (this.host.mapLayout().imageRootBox(id)) return null;
    const card = canvas.cardEls.get(id);
    const titles = card?.isConnected ? this.host.suggested().of(id) : [];
    return card && titles.length ? { id, card, titles } : null;
  }

  /** After a paint, a new selection or a zoom: the list and the places follow. */
  sync(): void {
    if (this.syncing) return;
    this.syncing = true;
    try {
      const was = this.at;
      const now = this.wanted();
      if (now?.id !== was) this.whole = false;
      this.at = now?.id ?? null;
      this.draw(now);
      // The card the user looks at stays under the eye: the one just selected, or the one just left.
      this.move(now, this.host.selection().state.selected ?? was);
      if (!now) this.host.legend().keepOff(null);
      else if (now.id === was) this.host.legend().keepOff(this.panel);
      else
        window.setTimeout(() => {
          this.reveal(now.id);
          if (this.at === now.id) this.host.legend().keepOff(this.panel);
        }, REVEAL_MS);
    } finally {
      this.syncing = false;
    }
  }

  private draw(now: { id: string; card: HTMLElement; titles: string[] } | null): void {
    const key = now ? JSON.stringify([now.id, this.whole, now.titles]) : "";
    if (now && this.panel?.parentElement === now.card && key === this.drawnFor) return;
    this.panel?.parentElement?.classList.remove("has-suggestions");
    this.panel?.remove();
    this.panel = null;
    this.drawnFor = key;
    if (!now) return;
    const { id, card, titles } = now;
    const panel = card.createDiv("vam-suggest-panel");
    // A press in the list is no press on the card: it neither drags it nor opens its note.
    for (const type of ["pointerdown", "click", "dblclick", "contextmenu"])
      panel.addEventListener(type, event => event.stopPropagation());
    const suggested = this.host.suggested();
    const actions: SuggestionActions = {
      add: chosen => suggested.add([{ id, titles: chosen }]),
      dismiss: chosen => suggested.dismiss([{ id, titles: chosen }])
    };
    if (titles.length === 1) {
      panel.createDiv({ cls: "vam-suggest-title", text: titles[0], attr: { dir: "auto" } });
      const foot = panel.createDiv("vam-suggest-foot");
      suggestionButton(foot, "plus", t("ui.suggested_cards_add"), false, () => actions.add(titles));
      suggestionButton(foot, "", t("ui.suggested_cards_drop_one"), false, () => actions.dismiss(titles));
    } else {
      const shown = this.whole ? titles : titles.slice(0, SHOWN);
      drawSuggestionRows(panel, shown, false, actions);
      if (shown.length < titles.length)
        suggestionButton(panel, "", t("ui.suggested_cards_more_0", titles.length - shown.length), false, () => {
          this.whole = true;
          this.sync();
        });
      drawSuggestionFoot(panel.createDiv("vam-suggest-foot"), titles, actions);
    }
    panel.createDiv("vam-suggest-frame");
    card.addClass("has-suggestions");
    // The frame of the selection goes around the card and its list; the card's own row of buttons goes below both.
    card.style.setProperty("--vam-suggest-over", `${card.offsetHeight}px`);
    card.style.setProperty("--vam-suggest-under", `${panel.offsetHeight}px`);
    this.panel = panel;
  }

  /** Moves the map up as far as the list needs to be seen whole, never so far that the top of its card leaves the screen. */
  private reveal(id: string): void {
    const { map } = this.host.session();
    const view = this.host.mapCanvas().viewportEl?.getBoundingClientRect();
    if (!map || !view || !this.panel?.isConnected || this.at !== id) return;
    const below = this.panel.getBoundingClientRect().bottom - (view.bottom - FOOT_ROOM);
    const above = this.panel.parentElement!.getBoundingClientRect().top - (view.top + FOOT_ROOM);
    const up = Math.min(below, above);
    if (up <= 0) return;
    map.viewport.y -= up;
    this.host.transform();
  }

  /** Works out where the cards stand and puts them there; `anchor` keeps its place on the screen. */
  private move(now: { id: string; card: HTMLElement } | null, anchor: string | null): void {
    const { map } = this.host.session();
    const canvas = this.host.mapCanvas();
    const before = { cards: this.places, texts: this.textPlaces };
    if (!map || !now) {
      this.places = new Map();
      this.textPlaces = new Map();
      this.placedFor = "";
    } else this.place(map, now);
    const eye = anchor ? canvas.cardEls.get(anchor) : undefined;
    const from = eye && { x: eye.offsetLeft, y: eye.offsetTop };
    let moved = false;
    const put = (el: HTMLElement | undefined, at: Place | undefined): void => {
      if (!el || !at || (el.style.left === `${at.x}px` && el.style.top === `${at.y}px`)) return;
      el.style.left = `${at.x}px`;
      el.style.top = `${at.y}px`;
      moved = true;
    };
    const touched = new Set([...before.cards.keys(), ...this.places.keys()]);
    if (touched.size)
      for (const node of this.host.canvasNodes()) if (touched.has(node.id)) put(canvas.cardEls.get(node.id), node);
    for (const item of map?.canvasItems ?? [])
      if (isTextItem(item) && (before.texts.has(item.id) || this.textPlaces.has(item.id)))
        put(canvas.textEls.get(item.id), this.textPlaces.get(item.id) ?? item);
    if (!moved) return;
    if (map && eye && from) {
      // In memory only, as when the map follows a new card: the next pan or zoom saves the camera.
      map.viewport.x -= (eye.offsetLeft - from.x) * map.viewport.zoom;
      map.viewport.y -= (eye.offsetTop - from.y) * map.viewport.zoom;
      this.host.transform();
    }
    this.host.edgeLayer().drawEdges();
  }
  private place(map: MapDocument, { id, card }: { id: string; card: HTMLElement }): void {
    const height = card.offsetHeight + this.panel!.offsetHeight;
    const key = `${id}|${height}|${mapSignature(map)}`;
    if (key === this.placedFor) return;
    this.placedFor = key;
    const layout = this.host.mapLayout();
    const texts = new Map<string, Place>();
    layout.viewHeights = new Map([[id, height]]);
    try {
      this.places = computeTidy(map, copy => {
        layout.tidyAfterResize(copy, new Set([id]));
        const stored = new Map((map.canvasItems ?? []).filter(isTextItem).map(item => [item.id, item]));
        for (const { id: text, x, y } of (copy.canvasItems ?? []).filter(isTextItem)) {
          const was = stored.get(text);
          if (was && (was.x !== x || was.y !== y)) texts.set(text, { x, y });
        }
      }).positions;
    } finally {
      layout.viewHeights = null;
    }
    this.textPlaces = texts;
  }

  /** A drag of `id` begins: the list goes and every card stands where it is stored, with `id` still under the pointer. */
  hold(id: string): void {
    if (!this.at) return;
    this.held = true;
    this.at = null;
    this.draw(null);
    this.move(null, id);
  }
  get holding(): boolean {
    return this.held;
  }
  /** The drag is over and written. */
  release(): void {
    if (!this.held) return;
    this.held = false;
    this.sync();
  }
}
