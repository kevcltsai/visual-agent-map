import { analysisRoles, branchSizeResolver, childIndex } from "../../map-graph";
import { type MapDocument, type MapNode } from "../../map-model";
import { type TopicKind } from "../../note-values";
import { cardIndex, type CardIndex } from "./card-index";
import { type BookStructure } from "../../core/book-pipeline/structure";
import { type BookStart } from "./book-start";
import { type BookStructurePanel } from "./book-structure-panel";
import { type CardCoverLayer } from "./card-cover-layer";
import { type CardMarks } from "./card-marks";
import { type MapCanvas } from "./map-canvas";
import { type MapLayout } from "./map-layout";
import { type NoteLoading, type NoteLoadState } from "./note-loading";
import { MapSession } from "./session/map-session";
import { type UiParts } from "./ui-parts";

export interface CardPaintPassHost {
  session(): MapSession;
  uiParts(): UiParts;
  mapCanvas(): MapCanvas;
  mapLayout(): MapLayout;
  cardMarks(): CardMarks;
  cardCoverLayer(): CardCoverLayer;
  bookStructurePanel(): BookStructurePanel;
  noteLoading(): NoteLoading;
  bookStart(): BookStart;
  dragging(): boolean;
  canvasNodes(): MapNode[];
  renderNode(node: MapNode, cut: ReadonlySet<string>): void;
  drawEdges(): void;
  fitCards(cards: Array<[HTMLElement, TopicKind]>): void;
}

/** Draws many cards in one pass with the lookups computed once, and redraws the ones whose notes have just arrived. */
export class CardPaintPass {
  /** The map's child index while a paint draws its cards; null otherwise. */
  paintBranchSize: ((id: string) => number) | null = null;
  /** The map's child lists for the paint in progress (the detail line counts a card's direct sub-topics). */
  paintChildren: Map<string, MapNode[]> | null = null;
  /** Which cards stand in an analysis tree, built once per paint; empty when the map has none. */
  paintAnalysisRoles: ReadonlyMap<string, "root" | "member"> | null = null;
  paintCardIndex: CardIndex | null = null;
  /** The book structure computed once for a whole paint (every card asks for its place); null outside a paint. */
  paintBookStructure: { value: BookStructure | undefined } | null = null;
  /** Card measurements waiting for the paint to finish building every card; null outside a paint. */
  pendingCardFits: Array<[HTMLElement, TopicKind]> | null = null;

  constructor(private readonly host: CardPaintPassHost) {}
  private get map(): MapDocument | null {
    return this.host.session().map;
  }
  private get uiParts(): UiParts {
    return this.host.uiParts();
  }
  private get mapCanvas(): MapCanvas {
    return this.host.mapCanvas();
  }
  private get mapLayout(): MapLayout {
    return this.host.mapLayout();
  }
  private get cardMarks(): CardMarks {
    return this.host.cardMarks();
  }
  private get cardCoverLayer(): CardCoverLayer {
    return this.host.cardCoverLayer();
  }
  private get bookStructurePanel(): BookStructurePanel {
    return this.host.bookStructurePanel();
  }
  private get noteLoading(): NoteLoading {
    return this.host.noteLoading();
  }
  private get bookStart(): BookStart {
    return this.host.bookStart();
  }
  private get dragging(): boolean {
    return this.host.dragging();
  }
  private canvasNodes(): MapNode[] {
    return this.host.canvasNodes();
  }
  private renderNode(node: MapNode, cut: ReadonlySet<string>): void {
    this.host.renderNode(node, cut);
  }
  private drawEdges(): void {
    this.host.drawEdges();
  }
  /** The map node with this id: from the paint's index while a paint draws its cards, else a search of the map. */
  mapNodeById(id: string | undefined): MapNode | undefined {
    if (id === undefined) return undefined;
    return this.paintCardIndex ? this.paintCardIndex.node(id) : this.map?.nodes.find(item => item.id === id);
  }
  scheduleLoadBatch(load: NoteLoadState): void {
    if (load.raf !== null) return;
    load.raf = window.requestAnimationFrame(() => {
      load.raf = null;
      if (this.noteLoading.noteLoad !== load || !load.isCurrent() || !load.framed) return;
      // A drag keeps its card: the batch waits for the next frame, the drop repaints anyway.
      if (this.dragging) {
        this.scheduleLoadBatch(load);
        return;
      }
      this.rebuildLoadedCards(load);
    });
  }
  /**
   * Draws cards with the paint-wide lookups computed once (every card shows its branch size, its index, its analysis role, the
   * book's structure and model), then runs the size fits the cards asked for once they are all in place.
   */
  drawCards(draw: (cut: ReturnType<CardMarks["cutIds"]>) => void): void {
    const map = this.map;
    const fits: Array<[HTMLElement, TopicKind]> = [];
    this.uiParts.renderingCard = true;
    this.paintChildren = map ? childIndex(map.nodes) : null;
    this.paintBranchSize = this.paintChildren ? branchSizeResolver(this.paintChildren) : null;
    this.paintCardIndex = map ? cardIndex(map.nodes) : null;
    this.paintAnalysisRoles = map ? analysisRoles(map.nodes) : null;
    this.mapLayout.paintRoots = this.mapLayout.rootsOf(map);
    this.paintBookStructure = { value: this.bookStructurePanel.bookStructureNow() };
    this.bookStart.paintBookModel = { value: this.bookStart.bookModel() };
    this.pendingCardFits = fits;
    try {
      const cut = this.cardMarks.cutIds();
      this.cardMarks.withPaintMarks(() => draw(cut));
    } finally {
      this.uiParts.renderingCard = false;
      this.paintBranchSize = null;
      this.paintChildren = null;
      this.paintCardIndex = null;
      this.paintAnalysisRoles = null;
      this.mapLayout.paintRoots = null;
      this.paintBookStructure = null;
      this.bookStart.paintBookModel = null;
      this.pendingCardFits = null;
    }
    this.host.fitCards(fits);
  }
  /** Runs `change` over drawn cards and fits them together after it: fitted one by one, each makes the browser lay out the whole map. */
  fitTogether(change: () => void): void {
    if (this.pendingCardFits) return change();
    const fits: Array<[HTMLElement, TopicKind]> = (this.pendingCardFits = []);
    try {
      change();
    } finally {
      this.pendingCardFits = null;
    }
    this.host.fitCards(fits);
  }
  /** Fits this card now, or with the others while many are drawn. */
  fitCard(card: HTMLElement, kind: TopicKind): void {
    if (this.pendingCardFits) this.pendingCardFits.push([card, kind]);
    else this.host.fitCards([[card, kind]]);
  }
  /** Redraws only the cards whose notes arrived since the last batch, in place, then the lines once. */
  rebuildLoadedCards(load: NoteLoadState): void {
    const ids = [...load.pending];
    load.pending.clear();
    if (!this.map || !ids.length) return;
    const shown = new Map(this.canvasNodes().map(node => [node.id, node]));
    this.drawCards(cut => {
      for (const id of ids) {
        const node = shown.get(id),
          old = this.mapCanvas.cardEls.get(id);
        if (!node || !old?.isConnected) continue;
        const hadFocus = activeDocument.activeElement === old;
        this.renderNode(node, cut);
        const fresh = this.mapCanvas.cardEls.get(id);
        if (fresh && fresh !== old) {
          this.cardCoverLayer.releaseCardCover(old);
          old.replaceWith(fresh);
          if (hadFocus) fresh.focus({ preventScroll: true });
        }
      }
    });
    this.drawEdges();
    // The rebuilt cards come with live buttons: lock them like the first frame's.
    this.noteLoading.lockWhileLoading();
  }
}
