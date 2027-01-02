import { panToShow } from "./viewport-pan";
import { KeepInSight, type SightBox } from "./keep-in-sight";
import { CounterZoom } from "./counter-zoom";
import { type MapSession } from "./session/map-session";
import { type KeyboardNav } from "./keyboard-nav";
import { type CanvasHold } from "./canvas-hold";
import { isBig, type CardFit } from "./card-fit";
import { type EdgeLayer } from "./edge-layer";
import { type TopicChatRequest } from "./topic-chat-request";
import { type TopicSelection } from "./topic-selection";
import { type CardToolbar } from "./card-toolbar";
import { type NoteLoading } from "./note-loading";
import { type BranchFocus } from "./branch-focus";
import type { LevelView } from "./levels/level-view";
import { type MapCanvas } from "./map-canvas";
import { type MapLayout, TEXT_NODE_HEIGHT } from "./map-layout";
import { type MapDocument, type MapNode, visibleNodes } from "../../map-model";
import { nextZoomTier, SWITCH_MIN_ZOOM, TOOLS_MIN_ZOOM } from "./zoom-tier";
import { t } from "../../i18n";
import {
  isObscured,
  insetFromRects,
  type CanvasInsets,
  bottomInsetFromRects,
  leftInsetFromRects,
  rightInsetForTabs,
  initialViewport,
  clearToolbar,
  rectsIntersect,
  focusViewport,
  FIT_MIN_ZOOM,
  NAME_ROOM,
  readableAt,
  zoomAround,
  fitViewport,
  anyBoxOffscreen,
  stepIn
} from "./viewport-inset";
import { CARD_HEIGHT_MIN, CARD_WIDTH, SMALLEST_ZOOM } from "../../map-graph";
import { Notice } from "obsidian";
import {
  type ImageItem,
  type AnnotatedImageItem,
  isAnnotatedImage,
  type CanvasItem,
  type TextItem
} from "./canvas-items";
import { ringMembers } from "./image-ring";
import { TEXT_NODE_WIDTH } from "./text-node-layer";
import { bracketTextBox } from "./summary-text-box";
import { computeTidy } from "./layout-preview";
import { cardsOverlapAny } from "../../map-layout";
import type VisualAgentMapPlugin from "../../main";

/** Below this zoom the gap between columns has no room for the words on the edge button. */
const EDGE_WORDS_MIN_ZOOM = 0.8;
/** On a big map the look that changes at a zoom limit waits for a pause of the wheel this long, and never longer than the second. */
const LOOK_PAUSE_MS = 120;
const LOOK_AT_LATEST_MS = 1000;
/** Below this zoom the relation names are hidden; at it they show. */
const RELATION_LABEL_MIN_ZOOM = 0.6;

export interface MapCameraHost {
  session(): MapSession;
  contentEl(): HTMLElement;
  plugin(): VisualAgentMapPlugin;
  keyboardNav(): KeyboardNav;
  canvasHold(): CanvasHold;
  cardFit(): CardFit;
  edgeLayer(): EdgeLayer;
  topicChatRequest(): TopicChatRequest;
  selection(): TopicSelection;
  cardToolbar(): CardToolbar;
  noteLoading(): NoteLoading;
  branchFocusView(): BranchFocus;
  levels(): LevelView;
  mapCanvas(): MapCanvas;
  mapLayout(): MapLayout;
}

/** Where the canvas looks: panning, zooming, fitting cards into view and saving the viewport. */
export class MapCamera {
  constructor(private readonly host: MapCameraHost) {}
  private get map(): MapDocument | null {
    return this.host.session().map;
  }
  private get path(): string {
    return this.host.session().path;
  }
  private get contentEl(): HTMLElement {
    return this.host.contentEl();
  }
  private get plugin(): VisualAgentMapPlugin {
    return this.host.plugin();
  }
  private get keyboardNav(): KeyboardNav {
    return this.host.keyboardNav();
  }
  private get canvasHold(): CanvasHold {
    return this.host.canvasHold();
  }
  private get cardFit(): CardFit {
    return this.host.cardFit();
  }
  private get edgeLayer(): EdgeLayer {
    return this.host.edgeLayer();
  }
  private get topicChatRequest(): TopicChatRequest {
    return this.host.topicChatRequest();
  }
  private get selection(): TopicSelection {
    return this.host.selection();
  }
  private get cardToolbar(): CardToolbar {
    return this.host.cardToolbar();
  }
  private get noteLoading(): NoteLoading {
    return this.host.noteLoading();
  }
  private get branchFocusView(): BranchFocus {
    return this.host.branchFocusView();
  }
  get mapCanvas(): MapCanvas {
    return this.host.mapCanvas();
  }
  private get mapLayout(): MapLayout {
    return this.host.mapLayout();
  }
  /** Only puts the viewport on the stage; measures nothing, so it is safe while a repaint is still drawing cards. */
  applyStageTransform(): void {
    if (!this.map || !this.mapCanvas.stageEl) return;
    const { x, y, zoom } = this.map.viewport;
    // Read before anything is written: see below.
    const inSight = this.inSight();
    // The zoom tier (overview / normal / detail) is a class on the viewport: toggled only when the tier changes or the viewport element is new.
    const was = this.mapCanvas.zoomTier;
    const tier = nextZoomTier(was, zoom);
    const tierChanged = tier !== was || this.mapCanvas.zoomTierEl !== this.mapCanvas.viewportEl;
    if (tierChanged) {
      this.mapCanvas.zoomTier = tier;
      this.mapCanvas.zoomTierEl = this.mapCanvas.viewportEl ?? null;
      // Entering detail: the cards are still at their normal height, so it is read before the class makes them taller.
      // Overview holds them too: its title is laid over the card and no longer gives the card its height.
      // Read before any style below is written: otherwise every card's style is worked out twice in one wheel step.
      // A big map does not stop the wheel for it: detail draws a card as normal zoom does (styles.css has no rule for it), so nothing
      // is done there, and for the overview the cards are held in showLook, before their look changes. No card changes its size.
      this.boxesStay = this.underHand() || (tier === "detail" && isBig(this.mapCanvas.cardEls));
      if (tier !== "normal" && was !== "overview" && was !== "detail" && !this.boxesStay)
        this.cardFit.holdDetailHeights(true);
    }
    this.mapCanvas.stageEl.style.transform = `translate(${x}px, ${y}px) scale(${zoom})`;
    // The stylesheet counter-scales each card's tool row by this, so its buttons stay a tappable size when zoomed out.
    // Every rule that reads it is at its limit from 100% up: above 100% it stays 1.
    this.counterZoom.show(this.mapCanvas.stageEl, String(Math.min(zoom, 1)), inSight, counterZoom =>
      this.mapCanvas.stageEl!.style.setProperty("--vam-zoom", counterZoom)
    );
    this.showLook(zoom, tierChanged);
    if (!tierChanged) return;
    if (this.boxesStay) {
      if (tier !== "overview") this.cardFit.letGoLater();
      return;
    }
    if (tier === "detail" && was !== "detail") this.cardFit.remeasureDetailClips();
    if (tier === "normal" && (was === "overview" || was === "detail")) {
      this.cardFit.releaseDetailHeights();
      this.cardFit.settleFirstLookAfterTier();
    }
  }
  private readonly sight = new KeepInSight();
  /** The end of a repaint: the viewport goes on the stage: clear of the toolbar on a map's first one, and moved when the change left no card in view (see {@link KeepInSight}). */
  painted(): void {
    this.applyInitialViewport();
    this.keepInSight();
    this.transform();
  }
  private keepInSight(): void {
    const canvas = this.mapCanvas.viewportEl;
    if (!this.map || !canvas || this.mapCanvas.hiddenTab()) return;
    // 逐層看 has a camera and places of its own.
    if (this.host.levels().showing) return this.sight.forget();
    const widths = new Map(this.map.nodes.map(node => [node.id, node.width]));
    const cards = [...this.mapCanvas.cardEls].map(([id, el]) => ({
      id,
      x: parseFloat(el.style.left),
      y: parseFloat(el.style.top),
      w: this.mapLayout.cardWidthOf(id) ?? widths.get(id) ?? CARD_WIDTH,
      h: this.mapLayout.cardHeightOf(id) ?? CARD_HEIGHT_MIN
    }));
    const others: SightBox[] = (this.map.canvasItems ?? []).flatMap(item =>
      item.kind === "image" || isAnnotatedImage(item) ? [item as ImageItem | AnnotatedImageItem] : this.freeText(item)
    );
    const size = { width: canvas.clientWidth, height: canvas.clientHeight };
    const next = this.sight.painted(this.path, cards, others, this.map.viewport, size, () => this.canvasInsets());
    if (!next) return;
    this.map.viewport = next;
    this.saveViewport();
  }
  /** The place of a text block that stands on its own; none for an attached one, which follows its topic (a folded one is not drawn). */
  private freeText(item: CanvasItem): SightBox[] {
    if (item.kind !== "text") return [];
    const text = item as TextItem,
      el = this.mapCanvas.textEls.get(text.id);
    if (!el?.hasClass("is-free")) return [];
    const w = el.offsetWidth || text.width || TEXT_NODE_WIDTH;
    return [{ x: text.x, y: text.y, w, h: el.offsetHeight || TEXT_NODE_HEIGHT }];
  }
  private readonly counterZoom = new CounterZoom();
  /** The last change of tier was on a big map: every card keeps the size it had, so its lines are right as they are. */
  private boxesStay = false;
  /** What the zoom changes at a limit: each is a class the stylesheet reads on every card, so on a big map it has a picture of its own. */
  private looksAt(zoom: number): [string, boolean][] {
    return [
      // Below this zoom the tool rows are hidden (they would cover neighbouring cards), see styles.css.
      ["is-zoomed-out", zoom < TOOLS_MIN_ZOOM],
      ["is-zoomed-far", zoom < SWITCH_MIN_ZOOM],
      // Below this zoom the edge button's words are wider than the gap to the next column: only its plus stays, see styles.css.
      ["is-edge-tight", zoom < EDGE_WORDS_MIN_ZOOM],
      ["is-zoom-overview", this.mapCanvas.zoomTier === "overview"],
      ["is-zoom-detail", this.mapCanvas.zoomTier === "detail"]
    ];
  }
  private showLook(zoom: number, tierChanged: boolean): void {
    const viewport = this.mapCanvas.viewportEl;
    if (!viewport) return;
    const seen = this.lookedAt === viewport;
    this.lookedAt = viewport;
    if (isBig(this.mapCanvas.cardEls) && this.onScreen !== viewport)
      window.requestAnimationFrame(() => {
        if (this.lookedAt === viewport) this.onScreen = viewport;
      });
    window.clearTimeout(this.lookLater);
    if (!seen || !this.underHand()) {
      const tiers = tierChanged || this.lookDue > 0;
      this.lookDue = 0;
      for (const [name, on] of this.looksAt(zoom))
        if (tiers || !name.startsWith("is-zoom-")) viewport.toggleClass(name, on);
      return;
    }
    if (this.looksAt(zoom).every(([name, on]) => viewport.hasClass(name) === on)) {
      this.lookDue = 0;
      return;
    }
    // While the wheel turns the next turn must not wait for this; it follows at the first pause, or soon at the latest.
    this.lookDue ||= performance.now() + LOOK_AT_LATEST_MS;
    const next = (then: () => void, wait = 0): void => {
      this.lookLater = window.setTimeout(() => {
        if (this.mapCanvas.viewportEl === viewport) then();
      }, wait);
    };
    // One at a time, each in a picture of its own.
    const step = (): void => {
      const due = this.looksAt(this.map?.viewport.zoom ?? zoom).find(([name, on]) => viewport.hasClass(name) !== on);
      if (!due) {
        this.lookDue = 0;
        return;
      }
      const [name, on] = due;
      // The cards are held before the overview's title is laid over them, some in each picture.
      if (name === "is-zoom-overview" && on && this.cardFit.holdSome()) this.linesDue ||= this.cardFit.heldTaller;
      else {
        viewport.toggleClass(name, on);
        if (this.linesDue) this.edgeLayer.drawEdges();
        this.linesDue = false;
      }
      window.requestAnimationFrame(() => next(step));
    };
    next(step, Math.max(0, Math.min(LOOK_PAUSE_MS, this.lookDue - performance.now())));
  }
  /** A card did not keep its size when it was held: the lines are drawn again. */
  private linesDue = false;
  private lookLater = 0;
  private lookDue = 0;
  private lookedAt: HTMLElement | null = null;
  /** The viewport that has been on the screen. */
  private onScreen: HTMLElement | null = null;
  /**
   * A big map the user may have a hand on: what a zoom limit changes on all its cards is done a little at a time. A map that is still
   * being drawn has no hand on it, and 閱讀 takes its zoom back to 100% there: the cards are let go at once, because they are looked at
   * right after, and a card still held has a whole number of pixels for its height and hides that it covers the next one.
   */
  private underHand(): boolean {
    return isBig(this.mapCanvas.cardEls) && this.onScreen === this.mapCanvas.viewportEl;
  }
  /** Whether a card may be on the screen, by where the map put it and the height it was seen at: nothing is measured. */
  private inSight(): (card: HTMLElement) => boolean {
    if (!isBig(this.mapCanvas.cardEls)) return () => true;
    const { x, y, zoom } = this.map!.viewport;
    const { width, height } = this.mapCanvas.canvasPlace() ?? { width: 0, height: 0 };
    if (!width || !height) return () => true;
    const ids = new Map([...this.mapCanvas.cardEls].map(([id, el]) => [el, id]));
    const left = -x / zoom - 700;
    const top = -y / zoom - 100;
    const right = (width - x) / zoom + 300;
    const bottom = (height - y) / zoom + 300;
    const tall = (card: HTMLElement): number => this.cardFit.heights.seenHeight(ids.get(card) ?? "") || 1600;
    return card => {
      const cx = parseFloat(card.style.left);
      const cy = parseFloat(card.style.top);
      return !(cx < left || cx > right || cy + tall(card) < top || cy > bottom);
    };
  }
  /** The zoom the selected card's tool row was last fitted at. */
  private toolsZoom: number | null = null;
  transform(): void {
    if (!this.map || !this.mapCanvas.stageEl) return;
    this.sight.moved(this.map.viewport);
    const tierBefore = this.mapCanvas.zoomTier;
    this.applyStageTransform();
    // The detail tier gives summaries more lines, so card heights change: the lines between cards follow (no repaint, no tidy-up).
    if (!this.boxesStay && this.mapCanvas.zoomTier !== tierBefore) this.edgeLayer.drawEdges();
    this.topicChatRequest.topicChatOpen?.win.reposition();
    this.edgeLayer.placePlainTabs();
    const { zoom } = this.map.viewport;
    if (zoom !== this.toolsZoom) {
      this.toolsZoom = zoom;
      // The open row was fitted at the old zoom: its max-width and shift would linger.
      this.fitOpenTools();
      this.host.levels().zoomed();
    } else this.fitToolsSoon();
    // Small enough that a name would only crowd the lines: the stylesheet hides every relation label on this attribute.
    if (zoom < RELATION_LABEL_MIN_ZOOM) this.mapCanvas.stageEl.setAttribute("data-relation-labels", "hidden");
    else this.mapCanvas.stageEl.removeAttribute("data-relation-labels");
  }
  /** The selected card's tool row takes the place that is free now. */
  private fitOpenTools(): void {
    const selected = this.selection?.state.selected;
    const card = selected ? this.mapCanvas.cardEls?.get(selected) : undefined;
    if (card?.isConnected) this.cardToolbar.alignCardTools(card);
  }
  private toolsTimer: number | null = null;
  /**
   * A pan carries the row along: over 「閱讀｜編輯」, or under a bar in a corner. Once the map rests it is fitted anew, as after a
   * zoom; while it moves nothing is measured.
   */
  private fitToolsSoon(): void {
    if (!this.selection?.state.selected) return;
    if (this.toolsTimer !== null) window.clearTimeout(this.toolsTimer);
    this.toolsTimer = window.setTimeout(() => {
      this.toolsTimer = null;
      this.canvasHold.holdCanvas(() => this.fitOpenTools())();
    }, 120);
  }
  saveViewport(): void {
    // The user moved the view while the notes were read: the final render must not clear the toolbar and shift it again.
    const frame = this.loadFrameViewport;
    const now = this.map?.viewport;
    if (
      this.noteLoading.notesLoading() &&
      frame &&
      now &&
      (now.x !== frame.x || now.y !== frame.y || now.zoom !== frame.zoom)
    )
      this.toolbarClearedFor = this.path;
    // One branch shown alone and 逐層看 are view-only states: their pan and zoom are not the map's saved view.
    if (this.branchFocusView.keptViewport) return;
    this.saveViewportSoon();
  }
  private saveViewportSoon(): void {
    // A hidden pane measures 0: nothing is requested from it (a camera move asked meanwhile is replayed when the tab is shown).
    // A save scheduled while the pane was shown was computed from a sized pane, so it is written even if the tab hides within the wait.
    if (this.mapCanvas.hiddenTab()) return;
    if (this.viewportTimer !== null) window.clearTimeout(this.viewportTimer);
    // A continuous pan or zoom writes Map.md once, after it stops; closing, switching maps and unload flush it at once.
    this.viewportTimer = window.setTimeout(() => {
      this.viewportTimer = null;
      this.queueViewportWrite();
    }, 500);
    this.plugin.viewportsPending?.add(this);
  }
  /** A viewport write is already waiting in the queue; it reads the viewport when it runs, so later saves join it. */
  private viewportQueued = false;
  /** A viewport write skips the re-read of every note; saves that arrive while one waits in the queue join it. */
  private queueViewportWrite(): void {
    if (this.viewportQueued) return;
    this.viewportQueued = true;
    void this.plugin
      .mutate(
        async () => {
          this.viewportQueued = false;
          await this.persistViewport();
        },
        { sync: false }
      )
      .catch(() => {
        this.viewportQueued = false;
      });
  }
  /** Sends out what this view still has pending for its map (a pan or zoom not yet written). */
  async flushPendingViewport(): Promise<void> {
    if (this.viewportTimer === null) return;
    window.clearTimeout(this.viewportTimer);
    this.viewportTimer = null;
    await this.persistViewport();
  }
  /** Unload: a pan or zoom still in its debounce, or queued behind other work, is written now. */
  flushViewportOnUnload(): void {
    if (this.viewportTimer === null && !this.viewportQueued) return;
    if (this.viewportTimer !== null) window.clearTimeout(this.viewportTimer);
    this.viewportTimer = null;
    void this.persistViewport().catch(() => undefined);
  }
  /** Pan/zoom writes only the viewport onto the current file, never this view's possibly older map copy. */
  private async persistViewport(): Promise<void> {
    this.plugin.viewportsPending?.delete(this);
    if (!this.map || !this.path) return;
    const path = this.path;
    const viewport = { ...(this.branchFocusView.keptViewport ?? this.map.viewport) };
    const written = await this.plugin.repo.updateViewport(path, viewport);
    // A late write for the previous map must not stamp the newly opened map.
    if (this.path !== path) return;
    // The write may stamp a derived field (legacy AIM content language); adopt it so the next change sees no conflict.
    const stamped = written?.aim?.contentLanguage;
    if (stamped !== undefined && this.map?.aim && this.map.aim.contentLanguage === undefined)
      this.map.aim.contentLanguage = stamped;
    const stampedOutput = written?.outputLanguage;
    if (stampedOutput !== undefined && this.map && this.map.outputLanguage === undefined)
      this.map.outputLanguage = stampedOutput;
  }
  viewportTimer: number | null = null;
  /** The "Zoom to 100%" command: back to 100% around the selected card, which is brought into view if it ended up hidden. */
  resetZoom(): void {
    if (!this.map) return;
    this.zoomBy(1 / this.map.viewport.zoom, this.selectionAnchor() ?? undefined);
    const selected = this.selection.state.selected;
    const node = selected ? this.map.nodes.find(item => item.id === selected) : undefined;
    const rect = selected ? this.mapCanvas.cardEls.get(selected)?.getBoundingClientRect() : undefined;
    const view = this.mapCanvas.viewportEl?.getBoundingClientRect();
    if (node && rect && view && isObscured(rect, view, this.keyboardNav.floatingControlRects())) this.focusNode(node);
  }
  /** The zoom-in button: from a whole map too small to read, one press leads back to where titles can be read. */
  zoomIn(): void {
    if (!this.map) return;
    this.zoomBy(stepIn(this.map.viewport.zoom), this.selectionAnchor() ?? undefined);
  }
  zoomBy(factor: number, point?: { x: number; y: number }): void {
    if (!this.map || !this.mapCanvas.viewportEl || this.host.levels().reading) return;
    const center = point ?? {
      x: this.mapCanvas.viewportEl.clientWidth / 2,
      y: this.mapCanvas.viewportEl.clientHeight / 2
    };
    this.map.viewport = zoomAround(this.map.viewport, factor, center, this.wentOut);
    this.transform();
    this.saveViewport();
  }
  /** Safe area under the floating toolbar, measured so a wrapped toolbar is covered too. */
  canvasInset(): number {
    const canvas = this.mapCanvas.viewportEl?.getBoundingClientRect?.();
    return canvas
      ? insetFromRects(
          canvas.top,
          this.contentEl?.querySelector<HTMLElement>(".vam-map-tools")?.getBoundingClientRect?.()
        )
      : 0;
  }
  /**
   * The four sides a programmatic viewport (Show all, focus) keeps clear: the toolbar above, the zoom bar below, and an
   * overlay chat panel on the left (a docked panel is not on the canvas, so it adds nothing). The card tool row is not counted.
   */
  canvasInsets(): CanvasInsets {
    const canvas = this.mapCanvas.viewportEl?.getBoundingClientRect?.();
    if (!canvas) return { top: 0, right: 0, bottom: 0, left: 0 };
    const rectOf = (selector: string) =>
      this.contentEl?.querySelector<HTMLElement>(selector)?.getBoundingClientRect?.();
    return {
      // The open search box floats over the top right: the card a search steps to must land below it.
      top: Math.max(
        insetFromRects(canvas.top, rectOf(".vam-map-tools")),
        insetFromRects(canvas.top, rectOf(".vam-map-search"))
      ),
      right: rightInsetForTabs(!!this.contentEl?.querySelector(".vam-plain-bar")),
      bottom: bottomInsetFromRects(canvas.bottom, rectOf(".vam-zoom-controls")),
      left: leftInsetFromRects(canvas.left, rectOf(".vam-map-chat.is-overlay"))
    };
  }
  /** Lifts a never-moved default viewport below the toolbar. In memory only; it is saved with the next real pan or zoom. */
  applyInitialViewport(): void {
    if (!this.map) return;
    const inset = this.canvasInset();
    const viewport = initialViewport(this.map.viewport, inset);
    // Reading: the cards still have placeholder heights, so the clearing waits for the final render (in memory lift only).
    if (this.noteLoading.notesLoading()) {
      this.map.viewport = viewport;
      this.loadFrameViewport ??= { ...viewport };
      return;
    }
    this.loadFrameViewport = null;
    // Only the first paint of a map clears the toolbar: a later render must not move a view the user panned to.
    if (this.toolbarClearedFor === this.path) {
      this.map.viewport = viewport;
      return;
    }
    // A hidden pane has no toolbar to measure: the first paint that can see it does this.
    if (this.mapCanvas.hiddenTab()) {
      this.map.viewport = viewport;
      return;
    }
    this.toolbarClearedFor = this.path;
    this.map.viewport = clearToolbar(viewport, inset, this.topsUnderToolbar(this.map.viewport.zoom));
  }
  /** The map whose saved viewport was already lifted clear of the toolbar (see applyInitialViewport). */
  private toolbarClearedFor: string | null = null;
  /** The viewport of the loading frame: a different one at the next save means the user moved the view while reading. */
  private loadFrameViewport: { x: number; y: number; zoom: number } | null = null;
  /**
   * Screen tops (canvas coordinates) of the cards the saved viewport would draw under the toolbar. Computed from the
   * saved positions, as the stage is not transformed yet when this runs; a card's height is its laid-out height.
   */
  private topsUnderToolbar(zoomHint: number): number[] {
    const canvas = this.mapCanvas.viewportEl?.getBoundingClientRect?.();
    if (!this.map || !canvas) return [];
    // Only the tool group floats over the canvas top.
    const bars = [".vam-map-tools"].flatMap(selector => {
      const rect = this.contentEl?.querySelector<HTMLElement>(selector)?.getBoundingClientRect?.();
      return rect && rect.bottom > rect.top
        ? [
            {
              left: rect.left - canvas.left,
              right: rect.right - canvas.left,
              top: rect.top - canvas.top,
              bottom: rect.bottom - canvas.top
            }
          ]
        : [];
    });
    if (!bars.length) return [];
    const v = initialViewport(this.map.viewport, this.canvasInset());
    const zoom = v.zoom || zoomHint;
    const tops: number[] = [];
    const roots = this.mapLayout.rootsOf(this.map);
    for (const node of this.keyboardNav.canvasNodes()) {
      const rootBox = this.mapLayout.imageRootBox(node.id, this.map, roots);
      const left = (rootBox?.x ?? node.x) * zoom + v.x,
        top = (rootBox?.y ?? node.y) * zoom + v.y;
      const height = rootBox?.h ?? (this.mapCanvas.cardEls.get(node.id)?.offsetHeight || 180);
      const rect = {
        left,
        top,
        right: left + (rootBox?.w ?? node.width ?? CARD_WIDTH) * zoom,
        bottom: top + height * zoom
      };
      if (bars.some(bar => rectsIntersect(rect, bar))) tops.push(top);
    }
    return tops;
  }
  /** `persist` false is keyboard navigation: the camera follows in memory and Map.md is not written. */
  focusNode(target: MapNode, persist = true, measured = false): void {
    if (!this.map || !this.mapCanvas.viewportEl) return;
    const id = target.id;
    // 逐層看 shows a card by opening it.
    if (this.host.levels().open(id, false)) return;
    if (
      this.holdCamera(() => {
        const node = this.map?.nodes.find(item => item.id === id);
        if (node) this.focusNode(node, persist, measured);
      })
    )
      return;
    // `measured` (outline reveal): centre on the card's laid-out box; other callers keep the fixed +80 estimate.
    const card = measured ? this.mapCanvas.cardEls.get(id) : undefined;
    const rootBox = this.mapLayout.imageRootBox(id);
    const centre = rootBox
      ? { x: rootBox.x + rootBox.w / 2, y: rootBox.y + rootBox.h / 2 }
      : card?.offsetHeight
        ? { x: target.x + (card.offsetWidth || (target.width ?? CARD_WIDTH)) / 2, y: target.y + card.offsetHeight / 2 }
        : { x: target.x + (target.width ?? CARD_WIDTH) / 2, y: target.y + 80 };
    this.map.viewport = focusViewport(
      readableAt(this.map.viewport),
      centre,
      { width: this.mapCanvas.viewportEl.clientWidth, height: this.mapCanvas.viewportEl.clientHeight },
      this.canvasInsets()
    );
    this.transform();
    if (persist) this.saveViewport();
  }
  /** What stands over the foot of the map: the zoom bar, 「說明」 (above that bar on a narrow map), the line of the first tasks. */
  private bottomCovered(): number {
    const bottom = this.mapCanvas.viewportEl?.getBoundingClientRect?.().bottom;
    if (bottom === undefined) return 0;
    const over = [".vam-zoom-controls", ".vam-legend-button", ".vam-guide-line:not(.has-no-room) > .vam-guide-now"];
    return Math.max(
      ...over.map(selector =>
        bottomInsetFromRects(bottom, this.contentEl?.querySelector<HTMLElement>(selector)?.getBoundingClientRect?.())
      )
    );
  }
  private fitNotice: Notice | null = null;
  /** After a new arrangement: 逐層看 goes on with the tree it showed, not with every tree of the map at once. */
  fitArranged(): void {
    if (!this.host.levels().frameTree()) this.fit();
  }
  /** 「顯示全部」 pressed: the whole map in sight, however small that makes it. What frames a map by itself keeps to a size one can read. */
  showAll(): void {
    this.fitNotice?.hide();
    this.fitWhole = true;
    try {
      this.fit();
    } finally {
      this.fitWhole = false;
    }
  }
  fit(): void {
    if (!this.map || !this.mapCanvas.viewportEl) return;
    const [only, floor, whole] = [this.fitOnly, this.fitFloor, this.fitWhole];
    if (this.holdCamera(() => (only ? this.fitCards(only, floor) : whole ? this.showAll() : this.fit()))) return;
    const levels = this.host.levels();
    if (
      only
        ? [...only].some(id => levels.holds(id))
        : levels.frameAll(whole, this.canvasInsets().left > 0 ? Infinity : this.bottomCovered())
    )
      return;
    const nodes = this.keyboardNav.canvasNodes().filter(n => !levels.holds(n.id) && (!only || only.has(n.id)));
    const images = (this.map.canvasItems ?? []).filter(
      (item): item is ImageItem | AnnotatedImageItem => item.kind === "image" || isAnnotatedImage(item)
    );
    if (!nodes.length && !levels.boxes().length && (only || !images.length)) return;
    // Free text blocks (canvas-text-node decision #8) count too: fit must not hide what the user placed.
    const roots = this.mapLayout.rootsOf(this.map);
    const boxes = nodes.map(
      n =>
        this.mapLayout.imageRootBox(n.id, this.map, roots) ?? {
          x: n.x,
          y: n.y,
          w: n.width ?? CARD_WIDTH,
          h: this.mapCanvas.cardEls?.get(n.id)?.offsetHeight ?? 180
        }
    );
    boxes.push(...levels.boxes());
    // Show all takes in every image: a plain one the user placed must stay findable, and an annotated one gets its first anchor by right-clicking the picture.
    // Framing a ring (a reply's cards) takes in only its picture: with one to three cards it would otherwise be cut off.
    const ringImageIds = only
      ? new Set(
          ringMembers(this.map.canvasItems ?? [], this.map.nodes)
            .filter(member => only.has(member.topicId))
            .map(member => member.imageId)
        )
      : null;
    for (const item of images)
      if (!ringImageIds || ringImageIds.has(item.id)) boxes.push({ x: item.x, y: item.y, w: item.w, h: item.h });
    if (!only) boxes.push(...(this.map.canvasItems ?? []).flatMap(item => this.freeText(item)));
    // Summary bracket text (summary-bracket decision #9): it sits beyond the brace tip and would be clipped otherwise.
    for (const el of only ? [] : this.mapCanvas.summaryEls.values()) {
      const box = bracketTextBox(el);
      if (box) boxes.push(box);
    }
    const minX = Math.min(...boxes.map(b => b.x)),
      maxX = Math.max(...boxes.map(b => b.x + b.w));
    const minY = Math.min(...boxes.map(b => b.y)),
      maxY = Math.max(...boxes.map(b => b.y + b.h));
    const fitBounds = { minX, minY, maxX, maxY };
    const fitSize = { width: this.mapCanvas.viewportEl.clientWidth, height: this.mapCanvas.viewportEl.clientHeight };
    const fitInset = this.canvasInsets();
    if (whole) {
      fitInset.bottom = this.bottomCovered();
      if (levels.boxes().length) fitInset.top += NAME_ROOM;
    }
    // The central card: when the zoom floor cannot take in the whole width, the frame starts on its side.
    const rootIndex = nodes.findIndex(n => !n.parentId);
    const rootBox = rootIndex >= 0 ? boxes[rootIndex] : undefined;
    const anchor = rootBox ? { x: rootBox.x + rootBox.w / 2, y: rootBox.y + rootBox.h / 2 } : undefined;
    this.map.viewport = fitViewport(fitBounds, fitSize, fitInset, undefined, anchor, whole ? SMALLEST_ZOOM : floor);
    if (whole) {
      this.wentOut = this.map.viewport.zoom;
      levels.tookAll();
    }
    // transform() re-aligns the selected card's tool row, which may pan the canvas: not while the fitted viewport is being applied.
    this.canvasHold.framingViewport = true;
    try {
      this.transform();
    } finally {
      this.canvasHold.framingViewport = false;
    }
    this.saveViewport();
    // The zoom floor keeps text readable; when it holds some cards off screen, say so instead of hiding them silently.
    // Judged against the real canvas (not the area inside the toolbar insets), and one notice at a time.
    if (anyBoxOffscreen(boxes, this.map.viewport, fitSize)) {
      const hint = t("ui.fit_clamped");
      this.mapCanvas.announcer?.setText(hint);
      this.fitNotice?.hide();
      this.fitNotice = new Notice(hint);
    }
  }
  /** A map just made: every card in view, also for its own camera that waits while 逐層看 shows the map. */
  fitNew(): void {
    if (!this.map || !this.mapCanvas.viewportEl || this.holdCamera(() => this.fitNew())) return;
    const own = this.wholeView(this.map);
    if (own && this.host.levels().keepCamera(own)) this.saveViewportSoon();
    this.fit();
  }
  /** The zoom that would show every card of `map` in the free part of the canvas; 1 when there is no canvas (nothing to judge by). */
  wholeZoom(map: MapDocument): number {
    return this.wholeView(map)?.zoom ?? 1;
  }
  private wholeView(map: MapDocument): MapDocument["viewport"] | null {
    const viewport = this.mapCanvas.viewportEl;
    if (!viewport?.clientWidth || !viewport.clientHeight || !map.nodes.length) return null;
    const { cardHeightOf } = this.mapLayout;
    const boxes = map.nodes.map(node => ({
      x: node.x,
      y: node.y,
      w: node.width ?? CARD_WIDTH,
      h: cardHeightOf(node.id) ?? CARD_HEIGHT_MIN
    }));
    const bounds = {
      minX: Math.min(...boxes.map(box => box.x)),
      minY: Math.min(...boxes.map(box => box.y)),
      maxX: Math.max(...boxes.map(box => box.x + box.w)),
      maxY: Math.max(...boxes.map(box => box.y + box.h))
    };
    const size = { width: viewport.clientWidth, height: viewport.clientHeight };
    const root = boxes[map.nodes.findIndex(node => !node.parentId)];
    const anchor = root && { x: root.x + root.w / 2, y: root.y + root.h / 2 };
    return fitViewport(bounds, size, this.canvasInsets(), undefined, anchor);
  }
  /** Frames only `ids` (a reply's ring and what grew from it), no smaller than `minZoom`. */
  fitCards(ids: ReadonlySet<string>, minZoom?: number): void {
    this.fitOnly = ids;
    this.fitFloor = minZoom;
    try {
      this.fit();
    } finally {
      this.fitOnly = this.fitFloor = undefined;
    }
  }
  /** Pans just enough to show the cards a card the user opened reveals beside it; the zoom stays and nothing moves when they show. */
  showBeside(id: string): void {
    const map = this.map;
    if (!map || !this.mapCanvas.viewportEl || this.holdCamera(() => this.showBeside(id))) return;
    const boxOf = (node: MapNode) => ({
      x: node.x,
      y: node.y,
      w: this.mapLayout.cardWidthOf(node.id) ?? node.width ?? CARD_WIDTH,
      h: this.mapLayout.cardHeightOf(node.id) ?? 180
    });
    const card = map.nodes.find(node => node.id === id);
    const beside = map.nodes.filter(node => node.parentId === id);
    if (!card || !beside.length) return;
    const size = { width: this.mapCanvas.viewportEl.clientWidth, height: this.mapCanvas.viewportEl.clientHeight };
    const next = panToShow(map.viewport, beside.map(boxOf), boxOf(card), size, this.canvasInsets());
    if (next.x === map.viewport.x && next.y === map.viewport.y) return;
    map.viewport = next;
    this.transform();
    this.saveViewport();
  }
  /** Pans just enough to show an element of the stage (a label being typed); the zoom stays. */
  reveal(el: HTMLElement): void {
    const map = this.map;
    const view = this.mapCanvas.viewportEl?.getBoundingClientRect();
    if (!map || !view || this.mapCanvas.hiddenTab()) return;
    const inset = this.canvasInsets();
    const box = el.getBoundingClientRect();
    // The start of a box that is larger than the canvas wins over its end.
    const shift = (from: number, to: number, start: number, end: number): number =>
      from < start ? start - from : to > end ? Math.max(end - to, start - from) : 0;
    const dx = shift(box.left, box.right, view.left + inset.left, view.right - inset.right);
    const dy = shift(box.top, box.bottom, view.top + inset.top, view.bottom - inset.bottom);
    if (!dx && !dy) return;
    map.viewport = { ...map.viewport, x: map.viewport.x + dx, y: map.viewport.y + dy };
    this.transform();
    this.saveViewport();
  }
  /** 逐層看 draws this card, at a place of its own. */
  inLevels(id: string): boolean {
    return this.host.levels().holds(id);
  }
  /** A card a run just made. 閱讀 stays as it is: an open card is not left for it, and the whole map only scrolls to it. */
  showMade(target: MapNode): void {
    const levels = this.host.levels();
    if (levels.reading) return;
    if (levels.showing) this.showCard(target.id);
    else this.focusNode(target);
  }
  /** Moves just enough to have the card on the screen. 逐層看 draws only the upper levels: a card further down is opened. */
  showCard(id: string): void {
    const card = this.inLevels(id)
      ? this.mapCanvas.stageEl?.querySelector<HTMLElement>(`[data-level-id="${CSS.escape(id)}"]`)
      : this.mapCanvas.cardEls.get(id);
    if (card) return this.reveal(card);
    const node = this.map?.nodes.find(item => item.id === id);
    if (node) this.focusNode(node, false);
  }
  /** Centres an outline reveal's card again on the visible area, while the reveal's window lasts. */
  recentreReveal(): void {
    const reveal = this.revealResize;
    const revealed =
      reveal && Date.now() < reveal.until ? this.map?.nodes.find(item => item.id === reveal.id) : undefined;
    if (revealed) this.focusNode(revealed, false, true);
    else this.revealResize = null;
  }
  /** The card an outline reveal just centred, re-centred while the canvas or its insets change until `until` (ms). */
  revealResize: { id: string; until: number } | null = null;
  holdCamera(move: () => void): boolean {
    if (!this.mapCanvas.hiddenTab()) return false;
    this.cameraWhenShown = move;
    return true;
  }
  /** The tab is shown again: makes the camera move that waited for it. */
  moveWhenShown(): void {
    const move = this.cameraWhenShown;
    this.cameraWhenShown = null;
    move?.();
  }
  /** The last camera move (fit, focus) asked of a hidden tab: its pane measures 0, so it waits for drawWhenShown. */
  cameraWhenShown: (() => void) | null = null;
  /** Where the cards stand with `open` unfolded for the search, on a copy of the map. */
  revealLayout(map: MapDocument, open: Set<string>): Map<string, { x: number; y: number }> {
    const before = new Set(visibleNodes(map.nodes).map(node => node.id));
    return computeTidy(map, copy => {
      for (const node of copy.nodes) if (open.has(node.id)) node.collapsed = false;
      // The same placement as unfolding by hand: stored places stay, only what the revealed cards cover is pushed.
      if (!this.mapLayout.placesLocally(copy)) return this.mapLayout.arrangeAll(copy);
      const revealed = new Set(
        visibleNodes(copy.nodes)
          .map(node => node.id)
          .filter(id => !before.has(id))
      );
      if (!revealed.size) return;
      this.mapLayout.pushFrom(copy, revealed);
      if (cardsOverlapAny(copy.nodes, revealed, this.mapLayout.cardHeightOf, this.mapLayout.cardWidthOf))
        this.mapLayout.arrangeAll(copy);
    }).positions;
  }
  /** Where −/+ zoom around: the selected card's centre while it is on the canvas, else (undefined) the canvas centre. */
  selectionAnchor(): { x: number; y: number } | null {
    const selected = this.selection.state.selected;
    if (!selected || this.host.levels().holds(selected)) return null;
    const rect = this.mapCanvas.cardEls.get(selected)?.getBoundingClientRect();
    const view = this.mapCanvas.viewportEl?.getBoundingClientRect();
    if (!rect || !view) return null;
    const x = (rect.left + rect.right) / 2,
      y = (rect.top + rect.bottom) / 2;
    if (x < view.left || x > view.right || y < view.top || y > view.bottom) return null;
    return { x: x - view.left, y: y - view.top };
  }
  /** While set, `fit` frames only these cards (a reply's ring), not the whole map. */
  private fitOnly: ReadonlySet<string> | undefined;
  private fitWhole = false;
  /** How far 「顯示全部」 went out last. */
  private wentOut = FIT_MIN_ZOOM;
  private fitFloor: number | undefined;
}
