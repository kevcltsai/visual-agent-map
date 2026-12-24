import {
  findAnnotatedImage,
  isAnnotatedImage,
  type AnnotatedImageItem,
  type SummaryItem,
  type CanvasItem,
  type TextItem
} from "./canvas-items";
import { MapCanvas } from "./map-canvas";
import { alignSiblingsToScreen } from "./presentation-order";
import { TopicSelection } from "./topic-selection";
import { MapSession } from "./session/map-session";
import { descendants, type MapDocument, type MapNode, supersededAimNodeIds, visibleNodes } from "../../map-model";
import { CARD_WIDTH } from "../../map-graph";
import {
  cardsOverlapAny,
  type CardBox,
  nearestFreeOffset,
  sameSideOf,
  resolveLayout,
  DEFAULT_CARD_HEIGHT,
  layoutOf,
  medianHeight,
  type LayoutKind
} from "../../map-layout";
import { pushAffected } from "../../layouts/push";
import {
  arrangeMapWithRings,
  arrangeNewBranchWithRings,
  directionWithRings,
  ringImagesInTheWay,
  ringMemberIds,
  ringFixedLines,
  ringOutwardDirections,
  solveRings
} from "../../map-layout-text";
import { placeNewMember, ringMembers, type Rect as RingRect } from "./image-ring";
import { imageRootBar, imageRootIndex } from "./image-root";
import { branchDirectionResolver } from "./tree-edge-rules";
import { ringTreeIds } from "../../map-layout-text";
import { carryFoldedBranches } from "./folded-branch";
import { TEXT_AUTO_WIDTH_MAX } from "./canvas-items";
import { TEXT_WIDTH_MIN } from "./canvas-items";
import { type PushHints } from "../../map-layout";
import { type PushBox } from "../../layouts/push";
import { type PushDecoration } from "../../layouts/push";
import { type TextWidthOf } from "../../map-layout-text";

/** What a layout assumes about text blocks: their widths and the heights of every card and block. */
interface TextSizes {
  widthOf: TextWidthOf;
  heightOf: (id: string) => number | undefined;
}

/** A one-line plain text node as drawn (padding + one line); a node not drawn yet takes this so the layout leaves no gap. */
export const TEXT_NODE_HEIGHT = 28;

/** What an automatic block's width will roughly be before it is drawn: its longest line (CJK counts double) plus padding and border, within the automatic limits. */
export function estimateTextWidth(text: string): number {
  const line = Math.max(
    0,
    ...text
      .split(/\r?\n/)
      .map(part =>
        Array.from(part).reduce(
          (sum, ch) =>
            sum + (/[\u1100-\u11ff\u2e80-\ua4cf\uac00-\ud7af\uf900-\ufaff\uff00-\uffef]/.test(ch) ? 13 : 6.5),
          0
        )
      )
  );
  return Math.min(TEXT_AUTO_WIDTH_MAX, Math.max(TEXT_WIDTH_MIN, Math.ceil(line + 16)));
}

/**
 * What the push needs from the screen (A9): each drawn card's box including its cover and other children, and each summary
 * bracket's reach beyond its cards, all in canvas units (screen size divided by zoom). A card or bracket that is not drawn
 * is left out, so the layout falls back to the stored size.
 */
export function pushHintsFor(
  map: MapDocument,
  cardEls: Map<string, HTMLElement> | undefined,
  summaryEls: Map<string, HTMLElement> | undefined
): PushHints {
  const storedZoom = map.viewport?.zoom || 1;
  // The zoom the card is really drawn at: the stored one is behind while the zoom is still moving (a wheel, a step back from a zoom tier).
  const zoomOf = (el: HTMLElement, width: number): number =>
    el.offsetWidth > 0 && width > 0 ? width / el.offsetWidth : storedZoom;
  // A view built without its drawn cards (tests, a view not painted yet) measures nothing: the layout's own sizes apply.
  const cards: Map<string, HTMLElement> = cardEls ?? new Map<string, HTMLElement>();
  const brackets: Map<string, HTMLElement> = summaryEls ?? new Map<string, HTMLElement>();
  // The push asks for the same card many times; each card is measured once (one layout read per card).
  const seen = new Map<string, PushBox | undefined>();
  const boxOf = (id: string): PushBox | undefined => {
    if (!seen.has(id)) seen.set(id, measure(id));
    return seen.get(id);
  };
  const measure = (id: string): PushBox | undefined => {
    const card = cards.get(id);
    if (!card?.isConnected) return undefined;
    const own = card.getBoundingClientRect();
    if (!own.width || !own.height) return undefined;
    const zoom = zoomOf(card, own.width);
    let left = own.left,
      top = own.top,
      right = own.right,
      bottom = own.bottom;
    for (const part of Array.from(card.querySelectorAll<HTMLElement>(".vam-card-cover"))) {
      const rect = part.getBoundingClientRect();
      if (!rect.width || !rect.height) continue;
      left = Math.min(left, rect.left);
      top = Math.min(top, rect.top);
      right = Math.max(right, rect.right);
      bottom = Math.max(bottom, rect.bottom);
    }
    return {
      dx: (left - own.left) / zoom,
      dy: (top - own.top) / zoom,
      w: (right - left) / zoom,
      h: (bottom - top) / zoom
    };
  };
  const decorations: PushDecoration[] = [];
  const summaries = (map.canvasItems ?? []).filter((item): item is SummaryItem => item.kind === "summary");
  for (const item of summaries) {
    const bracket = brackets.get(item.id);
    if (!bracket?.isConnected) continue;
    const members = new Set<string>();
    for (const id of item.members) {
      members.add(id);
      for (const below of descendants(map.nodes, id)) members.add(below);
    }
    const rects = [...members]
      .map(id => cards.get(id)?.getBoundingClientRect())
      .filter((rect): rect is DOMRect => !!rect && rect.width > 0);
    // The brace's own box is a dot at the map's origin (its line overflows it): only the line itself says where it is drawn.
    const parts = Array.from(bracket.querySelectorAll(".vam-summary-brace path, .vam-summary-text"))
      .map(part => part.getBoundingClientRect())
      .filter(rect => rect.width > 0);
    if (!rects.length || !parts.length) continue;
    const union = (list: DOMRect[]) => ({
      l: Math.min(...list.map(rect => rect.left)),
      t: Math.min(...list.map(rect => rect.top)),
      r: Math.max(...list.map(rect => rect.right)),
      b: Math.max(...list.map(rect => rect.bottom))
    });
    const sample = [...members].map(id => cards.get(id)).find(el => el?.isConnected && el.offsetWidth > 0);
    const zoom = sample ? zoomOf(sample, sample.getBoundingClientRect().width) : storedZoom;
    const cardsBox = union(rects),
      drawn = union(parts);
    decorations.push({
      members: [...members],
      pad: {
        l: Math.max(0, cardsBox.l - drawn.l) / zoom,
        t: Math.max(0, cardsBox.t - drawn.t) / zoom,
        r: Math.max(0, drawn.r - cardsBox.r) / zoom,
        b: Math.max(0, drawn.b - cardsBox.b) / zoom
      }
    });
  }
  return { boxOf, decorations };
}

/** What laying out the map needs from the map view. */
export interface MapLayoutHost {
  session(): MapSession;
  selection(): TopicSelection;
  mapCanvas(): MapCanvas;
  zonesAllowed(): boolean;
  textAnchoredX(id: string, from: number, to: number): number;
}

/** Where the cards go: their measured sizes, arranging the map or a branch, the rings around pictures, and pushing what is covered. */
export class MapLayout {
  constructor(private readonly host: MapLayoutHost) {}
  private get session(): MapSession {
    return this.host.session();
  }
  private get selection(): TopicSelection {
    return this.host.selection();
  }
  private get mapCanvas(): MapCanvas {
    return this.host.mapCanvas();
  }
  private get map(): MapDocument | null {
    return this.session.map;
  }
  zonesAllowed(): boolean {
    return this.host.zonesAllowed();
  }
  private textAnchoredX(id: string, from: number, to: number): number {
    return this.host.textAnchoredX(id, from, to);
  }
  /** Rendered card height in canvas units (offsetHeight ignores zoom). A card not on screen yet gets the median of the rendered ones; undefined when nothing is rendered. */
  cardHeightOf = (id: string, roots?: ReadonlyMap<string, AnnotatedImageItem>): number | undefined =>
    // An image root is its picture's title bar: one fixed height.
    this.imageRootBox(id, this.map, roots)?.h ||
    // A card being folded or unfolded is laid out at the height it last had in its new state (a folded card shows a badge).
    (this.heightPin?.id === id ? this.heightPin.height : undefined) ||
    // A tab being laid out: its cards are as tall as they are drawn, at any zoom.
    this.viewHeights?.get(id) ||
    this.layoutCardHeightOf(id) ||
    // card-height: a card that is not drawn yet is as tall as the user set it, before the median guess.
    this.map?.nodes.find(node => node.id === id)?.height ||
    // A card folded away since it was last drawn keeps that height.
    (this.heightsSeenMap === this.map?.id ? this.heightsKnown.get(this.foldKey(id)) : undefined) ||
    // A text node is no card: its measured height (drawn, or measured in a hidden copy), else the default.
    (this.isTextId(id)
      ? this.textBoxOf(id)?.height || TEXT_NODE_HEIGHT
      : medianHeight(
          this.inZoomTier()
            ? [...this.heightsSeen.values()]
            : [...this.mapCanvas.cardEls.values()].map(card => card.offsetHeight)
        ));
  /** Root topic id -> picture of the paint under way (one lookup per pass, not one per card); null outside a paint. */
  paintRoots: ReadonlyMap<string, AnnotatedImageItem> | null = null;
  /** The image roots of a map: the paint's own lookup while one runs on this map, else built now. A pass over many cards builds it once and hands it on. */
  rootsOf(map: MapDocument | null = this.map): ReadonlyMap<string, AnnotatedImageItem> {
    if (map && map === this.map && this.paintRoots) return this.paintRoots;
    return map?.canvasItems?.length ? imageRootIndex(map.canvasItems, map.nodes) : new Map();
  }
  /** The box of an image root (its picture's title bar, from the picture; no width is stored on the card), or undefined for any other topic. */
  imageRootBox(
    id: string,
    map: MapDocument | null = this.map,
    roots: ReadonlyMap<string, AnnotatedImageItem> = this.rootsOf(map)
  ): RingRect | undefined {
    const image = roots.get(id);
    if (!image) return undefined;
    const bar = imageRootBar(image);
    return { x: bar.x, y: bar.y, w: bar.width, h: bar.height };
  }
  /** The drawn width of an image root (its picture's width); undefined for any other card (the stored width counts). */
  cardWidthOf = (id: string): number | undefined => this.imageRootBox(id)?.w;
  /** A topic's box on the map: an image root is its bar, any other card its stored position and width and its measured height. */
  topicBox(
    node: MapNode,
    fallbackHeight: number = DEFAULT_CARD_HEIGHT,
    map: MapDocument | null = this.map,
    roots?: ReadonlyMap<string, AnnotatedImageItem>
  ): RingRect {
    const known = roots ?? this.rootsOf(map);
    return (
      this.imageRootBox(node.id, map, known) ?? {
        x: node.x,
        y: node.y,
        w: node.width ?? CARD_WIDTH,
        h: this.cardHeightOf(node.id, known) ?? node.height ?? fallbackHeight
      }
    );
  }
  private inZoomTier(): boolean {
    return this.mapCanvas.zoomTier === "overview" || this.mapCanvas.zoomTier === "detail";
  }
  /** A drawn card's height for layout and share: at overview / detail zoom the cards are taller on purpose, so the last normal-zoom height counts. */
  layoutCardHeightOf(id: string): number | undefined {
    const card = this.mapCanvas.cardEls.get(id);
    if (!this.inZoomTier()) return card?.offsetHeight;
    const seen = this.heightsSeenMap === this.map?.id ? this.heightsSeen.get(id) : undefined;
    // A card first painted in the tier was never seen at normal zoom; it is held at its measured normal height.
    return seen ?? (card?.dataset.detailHold ? parseFloat(card.style.height) : undefined);
  }
  /** A text block's width for the layout: its measured width, else a guess from its text when nothing can be measured. */
  textWidthOf = (id: string): number | undefined => {
    const measured = this.textBoxOf(id)?.width;
    if (measured) return measured;
    const item = (this.map?.canvasItems ?? []).find(
      (entry): entry is TextItem => entry.kind === "text" && entry.id === id
    );
    return item ? (item.width ?? estimateTextWidth(item.text)) : undefined;
  };
  /**
   * The one measurer of a text block: its width and height as the browser lays it out. Without `as` a drawn block is read
   * from the DOM; with `as` (the text or width it is about to have; `width: null` = automatic) or when it is not drawn, a
   * hidden copy is built in the text layer, read at once and removed, so nothing is painted and no extra undo step is needed.
   * The copy never reads the drawn block, so a drag that already changed its width cannot change the answer.
   */
  textBoxOf(id: string, as?: { text?: string; width?: number | null }): { width: number; height: number } | undefined {
    const drawn = this.mapCanvas.textEls.get(id);
    if (!as && drawn?.offsetWidth && drawn.offsetHeight)
      return { width: drawn.offsetWidth, height: drawn.offsetHeight };
    const item = (this.map?.canvasItems ?? []).find(
      (entry): entry is TextItem => entry.kind === "text" && entry.id === id
    );
    const layer = this.mapCanvas.stageEl?.querySelector<HTMLElement>(".vam-text-nodes");
    if (!item || !layer) return undefined;
    const width = as?.width === undefined ? item.width : (as.width ?? undefined);
    const probe = layer.createDiv("vam-text-node");
    try {
      probe.addClass("vam-text-probe");
      probe.setAttr("aria-hidden", "true");
      if (width !== undefined) {
        probe.style.width = `${width}px`;
        probe.addClass("has-width");
      }
      probe.createDiv({ cls: "vam-text-node-body", text: as?.text ?? item.text });
      const box = { width: probe.offsetWidth, height: probe.offsetHeight };
      return box.width && box.height ? box : undefined;
    } finally {
      probe.remove();
    }
  }
  private isTextId(id: string): boolean {
    return (
      id.startsWith("txt-") ||
      !!this.map?.canvasItems?.some(item => item.kind === "text" && (item as TextItem).id === id)
    );
  }
  /** The free space the arrangement keeps between two cards of a column, less what rounding of drawn heights can take. */
  private roomUnder(map: MapDocument): number {
    return resolveLayout(layoutOf(map)).gap - 1;
  }
  /** `at`: where cards were dropped. How far they still have to move, together, so that they cover no other card. */
  clearOffset(map: MapDocument, at: ReadonlyMap<string, { x: number; y: number }>): { x: number; y: number } {
    const roots = this.rootsOf(map);
    const dropped: CardBox[] = [];
    const others: CardBox[] = [];
    const nodes = visibleNodes(map.nodes);
    const boxes = new Map(nodes.map(node => [node.id, this.topicBox(node, DEFAULT_CARD_HEIGHT, map, roots)]));
    const sides: ((dx: number, dy: number) => boolean)[] = [];
    for (const node of nodes) {
      const box = boxes.get(node.id)!;
      const place = at.get(node.id);
      if (!place) {
        others.push(box);
        continue;
      }
      const drop = { ...box, x: place.x, y: place.y };
      dropped.push(drop);
      const parent = node.parentId && !at.has(node.parentId) ? boxes.get(node.parentId) : undefined;
      if (parent) sides.push(sameSideOf(parent, box, drop));
    }
    return nearestFreeOffset(dropped, others, resolveLayout(layoutOf(map)).gap, (dx, dy) =>
      sides.every(keeps => keeps(dx, dy))
    );
  }
  /** True when a card that grew covers another card or, unless `coveringOnly`, left it less than the usual space (the tag above it needs that too). */
  crowded(map: MapDocument, grown: ReadonlySet<string>, coveringOnly = false): boolean {
    const room = coveringOnly ? 0 : this.roomUnder(map);
    return cardsOverlapAny(map.nodes, grown, this.cardHeightOf, this.cardWidthOf, room);
  }
  /** True when a card stands exactly the layout's space below where `id` would end at height `bare`, and `height` reaches over it. */
  placedUnder(map: MapDocument, id: string, bare: number, height: number): boolean {
    const nodes = visibleNodes(map.nodes);
    const card = nodes.find(node => node.id === id);
    if (!card) return false;
    const { gap, column } = resolveLayout(layoutOf(map));
    const width = (cardId: string) => this.mapCanvas.cardEls.get(cardId)?.offsetWidth || CARD_WIDTH;
    return nodes.some(other => {
      const down = other.y - card.y;
      return (
        other !== card &&
        other.x < card.x + width(card.id) &&
        card.x < other.x + width(other.id) &&
        down < height &&
        [gap, column - CARD_WIDTH].some(space => Math.abs(down - bare - space) < 1)
      );
    });
  }
  /** Pushes apart what the cards `moving` (grown or just unfolded, at their stored places) cover, with the siblings after it; every other card keeps its x and y. */
  pushFrom(map: MapDocument, moving: ReadonlySet<string>, room = 0): void {
    const items = map.canvasItems ?? [];
    const hints = pushHintsFor(map, this.mapCanvas.cardEls, this.mapCanvas.summaryEls);
    const fixed = ringTreeIds(map.nodes, items);
    const { nodes } = pushAffected(map.nodes, moving, {
      fixed: new Set([...(hints.fixed ?? []), ...fixed]),
      boxOf: hints.boxOf,
      heightOf: this.cardHeightOf,
      decorations: hints.decorations ?? [],
      layout: { direction: layoutOf(map).direction, gap: resolveLayout(layoutOf(map)).gap },
      settleMoving: true,
      room
    });
    this.take(map, { nodes, items }, fixed);
  }
  /** Takes the cards and items a layout or a push gave; the hidden branch of a folded card that moved goes with it. */
  private take(
    map: MapDocument,
    out: { nodes: MapNode[]; items: CanvasItem[] },
    fixed: ReadonlySet<string> = ringTreeIds(map.nodes, map.canvasItems ?? [])
  ): void {
    const placed = carryFoldedBranches(map.nodes, out.nodes, out.items, fixed) ?? out;
    map.nodes = placed.nodes;
    if (map.canvasItems) map.canvasItems = placed.items;
  }
  /** True when new, unfolded or grown cards are placed locally (right, left, balanced, down, up); radial, timeline and fishbone maps lay the whole map out (decision #18). */
  placesLocally(map: MapDocument): boolean {
    const kind = layoutOf(map).direction;
    return kind !== "radial" && kind !== "timeline" && kind !== "fishbone";
  }
  /** Arranges the whole map; text nodes under shown topics go with it. Without text nodes it is `arrangeMap`. */
  arrangeAll(map: MapDocument, options: { reset?: boolean } = {}): void {
    // Pictures with a ring of topics keep their cards out of the arrangement and solve the ring after it.
    const out = arrangeMapWithRings(
      map.nodes,
      map.canvasItems ?? [],
      supersededAimNodeIds(map),
      this.cardHeightOf,
      layoutOf(map),
      { ...options, treeAreas: this.zonesAllowed(), widthOf: this.textWidthOf }
    );
    this.take(map, out);
  }
  /** Arranges the new cards under `parentId`; text nodes under them come along, the rest stay put as obstacles. `sizes` gives the text sizes the layout is to assume. */
  arrangeBranch(
    map: MapDocument,
    parentId: string,
    newIds: Set<string>,
    minTop?: number,
    sizes: TextSizes = { widthOf: this.textWidthOf, heightOf: this.cardHeightOf },
    /** A batch (a chat reply's cards, made one by one) never pans the view for the selected card. */
    keepView = false
  ): void {
    // The selected card may be pushed by the arrangement: the view pans (only) so it stays where the eye was.
    const selectedId = this.selection?.state.selected;
    const before = selectedId ? map.nodes.find(node => node.id === selectedId) : undefined;
    const from = before ? { x: before.x, y: before.y } : null;
    const out = arrangeNewBranchWithRings(
      map.nodes,
      map.canvasItems ?? [],
      parentId,
      newIds,
      sizes.heightOf,
      minTop,
      layoutOf(map),
      sizes.widthOf,
      pushHintsFor(map, this.mapCanvas.cardEls, this.mapCanvas.summaryEls)
    );
    this.take(map, out);
    const after = from && selectedId ? map.nodes.find(node => node.id === selectedId) : undefined;
    // Only for added cards: a moved, sorted or re-parented card (already drawn) is no reason to pan.
    const addedOnly = [...newIds].every(
      id => !(this.mapCanvas.cardEls as Map<string, HTMLElement> | undefined)?.has(id)
    );
    if (
      !keepView &&
      !this.mapCanvas.viewportEl?.hasClass?.("has-levels") &&
      addedOnly &&
      from &&
      after &&
      map.viewport
    ) {
      const dx = after.x - from.x,
        dy = after.y - from.y;
      const limit = this.cardHeightOf(after.id) ?? DEFAULT_CARD_HEIGHT;
      if (Math.abs(dx) > limit || Math.abs(dy) > limit) {
        map.viewport.x -= dx * map.viewport.zoom;
        map.viewport.y -= dy * map.viewport.zoom;
      }
    }
  }
  /** Nodes of `nodes` with the new cards under `parentId` placed, rings left alone (for callers that only have a node list). */
  arrangeBranchNodes(parentId: string, nodes: MapNode[], newIds: Set<string>, minTop?: number): MapNode[] {
    const rings = (this.map?.canvasItems ?? []).filter(isAnnotatedImage);
    return arrangeNewBranchWithRings(
      nodes,
      rings,
      parentId,
      newIds,
      this.cardHeightOf,
      minTop,
      layoutOf(this.map),
      undefined,
      this.map ? pushHintsFor(this.map, this.mapCanvas.cardEls, this.mapCanvas.summaryEls) : undefined
    ).nodes;
  }
  /** How ring members grow here (away from their picture); empty without rings. Never stored. */
  ringDirections(map: MapDocument | null | undefined): Map<string, string> {
    return map?.canvasItems?.length
      ? ringOutwardDirections(map.nodes, map.canvasItems, this.cardHeightOf)
      : new Map<string, string>();
  }
  /** `layoutDirectionFor` that knows ring members grow away from their picture. */
  directionOf(map: MapDocument, id: string): string {
    return directionWithRings(map.nodes, this.ringDirections(map), id, layoutOf(map).direction);
  }
  /** Whether cards that grew (`cards`) or pictures that were resized (`images`) left a ring with a card in the way. */
  ringTidyNeeded(cards: ReadonlySet<string>, images?: ReadonlySet<string>): boolean {
    const map = this.map;
    if (!map?.canvasItems?.length) return false;
    return (
      ringImagesInTheWay(map.nodes, map.canvasItems, this.cardHeightOf, this.textWidthOf, { cards, images }).size > 0
    );
  }
  /** Solves the ring of each given picture again (all when none given); cards in the way elsewhere make it move. */
  solveRingsIn(map: MapDocument, options: { imageIds?: ReadonlySet<string>; enlarge?: boolean } = {}): void {
    if (!map.canvasItems?.length) return;
    const out = solveRings(map.nodes, map.canvasItems, this.cardHeightOf, this.textWidthOf, layoutOf(map), {
      ...options,
      hidden: supersededAimNodeIds(map)
    });
    map.nodes = out.nodes;
    map.canvasItems = out.items;
  }
  /**
   * The topics that follow text block `textId` and everything below them, or an empty set when none follow it. Laid out again
   * after the block's width, text or place changed, so the topics after it keep clear of it.
   */
  followersOf(map: MapDocument, textId: string): Set<string> {
    const ids = new Set<string>();
    for (const node of map.nodes)
      if (node.afterTextId === textId) {
        ids.add(node.id);
        for (const below of descendants(map.nodes, node.id)) ids.add(below);
      }
    return ids;
  }
  /**
   * The block's own edit (its width or its text), for a block that has followers: the edge facing its topic stays (right: x;
   * left: the right edge; down: centre and top; up: centre and bottom), and the followers are laid out against the block at
   * its new size. The only place this rule lives; `from` and `to` are measured sizes (see `textBoxOf`). Nothing when no
   * topic follows the block.
   */
  relayoutFollowers(
    map: MapDocument,
    textId: string,
    from: { width: number; height: number },
    to: { width: number; height: number }
  ): void {
    const items = map.canvasItems ?? [];
    const text = items.find((item): item is TextItem => item.kind === "text" && item.id === textId);
    const followers = this.followersOf(map, textId);
    if (!text?.parentId || !followers.size) return;
    const upward =
      branchDirectionResolver(
        map.nodes,
        layoutOf(map).direction,
        undefined,
        this.ringDirections(map)
      )(text.parentId) === "up";
    const anchored = {
      ...text,
      x: this.textAnchoredX(textId, from.width, to.width),
      y: upward ? text.y + from.height - to.height : text.y
    };
    map.canvasItems = items.map(item => (item === text ? anchored : item));
    // Grown from the block, as the + does: the block stays where its edge rule put it and only what follows it moves.
    this.arrangeBranch(map, textId, followers, undefined, {
      widthOf: id => (id === textId ? to.width : this.textWidthOf(id)),
      heightOf: id => (id === textId ? to.height : this.cardHeightOf(id))
    });
  }
  /**
   * After cards grew: one that now covers another card, or stands closer to it than the arrangement would, pushes it on (or
   * the whole map is laid out again, as "Auto layout" does); when there is room nothing moves, so a position the user set stays. A card that
   * moved away from a parent had its old branch closed up already, at the move.
   * `opening`: the map was only opened. Cards that really cover another push it on, and where cards are placed locally the
   * whole map is never laid out again: a cover the push can't clear stays.
   */
  tidyAfterResize(
    map: MapDocument,
    resized: ReadonlySet<string>,
    { resizedImages, opening = false }: { resizedImages?: ReadonlySet<string>; opening?: boolean } = {}
  ): boolean {
    const items = map.canvasItems ?? [];
    // A ring card is judged by its ring (below); every other card by the old rule.
    const members = ringMemberIds(map.nodes, items);
    const plain = members.size ? new Set([...resized].filter(id => !members.has(id))) : resized;
    if (plain.size && this.crowded(map, plain, opening)) {
      // Where cards are placed locally, only what a grown card covers or crowds (and the siblings after it) is pushed.
      if (this.placesLocally(map)) this.pushFrom(map, plain, this.roomUnder(map));
      // A card that still covers another (a card under its own parent, a push that found no sibling to move) falls back to the whole layout.
      if (!this.placesLocally(map) || (!opening && this.crowded(map, plain, true))) this.arrangeAll(map);
      return true;
    }
    if (!members.size) return false;
    // Only a card really in the way makes a ring solve again; a card the user dragged elsewhere stays where it is.
    const images = ringImagesInTheWay(map.nodes, items, this.cardHeightOf, this.textWidthOf, {
      cards: resized,
      images: resizedImages
    });
    if (!images.size) return false;
    this.solveRingsIn(map, { imageIds: images });
    return true;
  }
  /**
   * `map.nodes` with every parent's children in on-screen order: sorted along the sibling axis of the arrangement they sit in
   * (y for right/left, x for down/up). A first level of a timeline, and the roots of a balanced, radial or fishbone map, keep
   * the array order, which is what those arrangements lay out. A manual move or drag changes a position only, so the array
   * order can differ from this.
   */
  onScreenSiblingOrder(map: MapDocument, onlyParentId?: string): MapNode[] {
    const base = layoutOf(map).direction;
    const rings = this.ringDirections(map);
    return alignSiblingsToScreen(map.nodes, (parentId, childId) => {
      if (onlyParentId !== undefined && parentId !== onlyParentId) return null;
      const direction = directionWithRings(map.nodes, rings, childId, base) as LayoutKind;
      if (direction === "down" || direction === "up") return "x";
      if (direction === "right" || direction === "left") return "y";
      return null;
    });
  }
  /**
   * Puts the new ring member `topicId` of picture `imageId` in the ring. The first member makes the ring: the picture grows to
   * ring size and the card goes to its place. A later one takes a free slot without moving any other card; only when no slot is
   * free is the whole ring solved again.
   */
  placeRingMember(map: MapDocument, imageId: string, topicId: string, pending: ReadonlySet<string> = new Set()): void {
    const items = map.canvasItems ?? [];
    const image = findAnnotatedImage(items, imageId);
    const members = ringMembers(items, map.nodes).filter(member => member.imageId === imageId);
    const me = members.find(member => member.topicId === topicId);
    const node = map.nodes.find(item => item.id === topicId);
    if (!image || !me || !node) return;
    const only = new Set([imageId]);
    // `pending`: members of the same reply not placed yet; their rough spots are not part of the ring so far.
    const before = members.filter(member => member !== me && !pending.has(member.topicId));
    if (!before.length) {
      this.solveRingsIn(map, { imageIds: only, enlarge: true });
      return;
    }
    const rectOf = (n: MapNode): RingRect => ({
      x: n.x,
      y: n.y,
      w: n.width ?? CARD_WIDTH,
      h: this.cardHeightOf(n.id) ?? n.height ?? DEFAULT_CARD_HEIGHT
    });
    const states = before.map(member => ({
      id: member.topicId,
      ...rectOf(map.nodes.find(item => item.id === member.topicId)!),
      anchorX: member.x,
      anchorY: member.y
    }));
    const mine = rectOf(node);
    const placed = placeNewMember(
      { x: image.x, y: image.y, w: image.w, h: image.h },
      states,
      { id: topicId, anchorX: me.x, anchorY: me.y, w: mine.w, h: mine.h },
      this.ringObstacles(map, imageId, new Set([topicId, ...before.map(member => member.topicId), ...pending])),
      ringFixedLines(map.nodes, items, imageId, this.cardHeightOf, supersededAimNodeIds(map))
    );
    if (!placed) {
      this.solveRingsIn(map, { imageIds: only });
      return;
    }
    node.x = Math.round(placed.x);
    node.y = Math.round(placed.y);
  }
  /** What a new ring card may not cover: every other card and text block shown, other pictures, and the branches of this ring's cards. */
  private ringObstacles(map: MapDocument, imageId: string, keep: ReadonlySet<string>): RingRect[] {
    const out: RingRect[] = [];
    const shown = visibleNodes(map.nodes);
    const shownIds = new Set(shown.map(node => node.id));
    const hidden = supersededAimNodeIds(map);
    const roots = this.rootsOf(map);
    for (const node of shown) {
      if (keep.has(node.id) || hidden.has(node.id)) continue;
      out.push(this.topicBox(node, DEFAULT_CARD_HEIGHT, map, roots));
    }
    for (const item of map.canvasItems ?? []) {
      if (item.kind === "text") {
        const text = item as TextItem;
        if (text.parentId !== undefined && !shownIds.has(text.parentId)) continue;
        out.push({
          x: text.x,
          y: text.y,
          w: this.textWidthOf(text.id) ?? 160,
          h: this.cardHeightOf(text.id) ?? TEXT_NODE_HEIGHT
        });
      } else if ((item.kind === "image" || isAnnotatedImage(item)) && (item as { id: string }).id !== imageId) {
        const { x, y, w, h } = item as unknown as RingRect;
        if ([x, y, w, h].every(Number.isFinite)) out.push({ x, y, w, h });
      }
    }
    return out;
  }
  /** Heights (canvas units) the cards had at the last check, and the map they belong to. */
  heightsSeen = new Map<string, number>();
  heightsSeenMap: string | null = null;
  /** The user had the map laid out again since its first look: a picture still on its way is no longer part of opening. */
  relaid = false;
  /** Last normal-zoom height of every card drawn on this map, kept while the card is folded away. */
  heightsKnown = new Map<string, number>();
  /** See cardHeightOf: drawn heights of the cards of a tab while its picture is laid out (never set for a write). */
  viewHeights: ReadonlyMap<string, number> | null = null;
  /** See cardHeightOf: the toggled card's height while a fold or unfold lays the map out. */
  heightPin: { id: string; height: number } | null = null;
  /** A card's remembered height depends on whether it is folded (`id|1`) or not (`id|0`). */
  foldKey(id: string, collapsed = !!this.map?.nodes.find(node => node.id === id)?.collapsed): string {
    return `${id}|${collapsed ? 1 : 0}`;
  }
}
