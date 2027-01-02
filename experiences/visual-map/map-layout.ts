import {
  findAnnotatedImage,
  isAnnotatedImage,
  treeTextNodes,
  type AnnotatedImageItem,
  type CanvasItem,
  type TextItem,
  isTextItem
} from "./canvas-items";
import { MapCanvas } from "./map-canvas";
import { coversMap } from "./levels/level-place";
import { alignSiblingsToScreen } from "./presentation-order";
import { TopicSelection } from "./topic-selection";
import { type GrowthReason, type LayoutHeights } from "./height-ledger";
import { MapSession } from "./session/map-session";
import {
  clone,
  descendants,
  type MapDocument,
  type MapNode,
  supersededAimNodeIds,
  visibleNodes
} from "../../map-model";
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
import { closeGap, reopenGap, type ClosedGap, type CloseGapOptions, type GapBox } from "../../layouts/close-gap";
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
import { coversText, pushAffectedWithText, ringTreeIds } from "../../map-layout-text";
import { carryFoldedBranches } from "./folded-branch";
import { TEXT_AUTO_WIDTH_MAX } from "./canvas-items";
import { TEXT_WIDTH_MIN } from "./canvas-items";
import { pushHintsFor } from "./push-hints";
export { pushHintsFor };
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

/** What laying out the map needs from the map view. */
export interface MapLayoutHost {
  session(): MapSession;
  selection(): TopicSelection;
  mapCanvas(): MapCanvas;
  zonesAllowed(): boolean;
  textAnchoredX(id: string, from: number, to: number): number;
  heights(): LayoutHeights;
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
  /** The card heights kept between two looks at the map. */
  get heights(): LayoutHeights {
    return this.host.heights();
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
    // A tab being laid out: its cards are as tall as they are drawn, at any zoom.
    this.heights.assumedHeight(id) ||
    this.layoutCardHeightOf(id) ||
    // card-height: a card that is not drawn yet is as tall as the user set it, before the median guess.
    this.map?.nodes.find(node => node.id === id)?.height ||
    // A card folded away since it was last drawn keeps that height.
    this.heights.foldHeight(id) ||
    // A text node is no card: its measured height (drawn, or measured in a hidden copy), else the default.
    (this.isTextId(id)
      ? this.textBoxOf(id)?.height || TEXT_NODE_HEIGHT
      : medianHeight(
          this.inZoomTier()
            ? [...this.heights.last.values()]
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
    // A card first painted in the tier was never seen at normal zoom; it is held at its measured normal height.
    return this.heights.seenHeight(id) ?? (card?.dataset.detailHold ? parseFloat(card.style.height) : undefined);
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
  /**
   * True when a card that grew covers another card or, unless `coveringOnly`, left it less than the usual space (the tag above it needs
   * that too) or lies on a text block. A block alone never moves a map that is only opened, nor lays the whole map out again.
   */
  crowded(map: MapDocument, grown: ReadonlySet<string>, coveringOnly = false): boolean {
    const room = coveringOnly ? 0 : this.roomUnder(map);
    return (
      cardsOverlapAny(map.nodes, grown, this.cardHeightOf, this.cardWidthOf, room) ||
      (!coveringOnly && coversText(map.nodes, map.canvasItems ?? [], grown, this.cardHeightOf, this.textWidthOf))
    );
  }
  /** True when a card stands exactly the layout's space below where `id` would end at height `bare`, and `height` reaches over it. Heights are read as whole px, so the picture and the card can be 1 px apart. */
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
        [gap, column - CARD_WIDTH].some(space => Math.abs(down - bare - space) < 2)
      );
    });
  }
  /** Pushes apart what the cards `moving` (grown or just unfolded, at their stored places) cover, with the siblings after it (`spare`: only those without room for the push; `asOne`: nothing stays between the moving cards either); every other card keeps its x and y. */
  pushFrom(map: MapDocument, moving: ReadonlySet<string>, room = 0, spare = false): void {
    const items = map.canvasItems ?? [];
    // In detail the cards of a small map are held at a whole number of pixels; those of a big map are not, and count as if they were.
    const whole = this.mapCanvas.zoomTier === "detail";
    const hints = pushHintsFor(map, this.mapCanvas.cardEls, this.mapCanvas.summaryEls, whole);
    const fixed = ringTreeIds(map.nodes, items);
    const out = pushAffectedWithText(
      map.nodes,
      items,
      moving,
      {
        fixed: new Set([...(hints.fixed ?? []), ...fixed]),
        boxOf: hints.boxOf,
        heightOf: this.cardHeightOf,
        decorations: hints.decorations ?? [],
        layout: { direction: layoutOf(map).direction, gap: resolveLayout(layoutOf(map)).gap },
        settleMoving: true,
        room,
        spare
      },
      this.textWidthOf,
      !spare
    );
    this.take(map, out, fixed);
  }
  /**
   * Takes the branches under `topIds` off `map` and closes the places they took (layouts/close-gap.ts), their text blocks and
   * folded branches along: a map as tall as before with a third of it empty is hard to read. What each closed is handed back.
   */
  removeBranches(map: MapDocument, topIds: readonly string[], rows?: number): Map<string, ClosedGap> {
    const closed = new Map<string, ClosedGap>();
    const gone = new Set(topIds.flatMap(id => [id, ...descendants(map.nodes, id)]));
    this.withTexts(map, (nodes, options) => {
      let left = nodes;
      if (!map.aim)
        for (const id of topIds) {
          const out = closeGap(left, id, { ...options, rows });
          left = out.nodes;
          closed.set(id, out.closed);
        }
      map.nodes = map.nodes.filter(node => !gone.has(node.id));
      return left;
    });
    return closed;
  }
  /** The branch `id` is back in `map`: the cards that came closer when it left make room again. */
  reopen(map: MapDocument, id: string, closed: ClosedGap, isBefore: (id: string) => boolean | undefined): void {
    if (!map.aim) this.withTexts(map, (nodes, options) => reopenGap(nodes, id, closed, options, isBefore));
  }
  /** `ids` came to `parentId` from another place of the map: only what has to make room for them moves (B22). */
  arrangeMoved(map: MapDocument, parentId: string, ids: Set<string>): void {
    this.arrangeBranch(map, parentId, ids, undefined, undefined, false, true);
  }
  /**
   * `ids` came to `parentId` from another place of the map, right in front of its child `beforeId`: they take the place that child
   * stands at, and only what has to make room moves. False, and nothing done, where the arrangement decides the places itself
   * (radial, timeline, fishbone, the ring around a picture), in a folded branch, where nothing is seen, or where it would put them on
   * the other side of the parent than `beforeId` (balanced). `opened`: the parent was folded, so all its cards came to light and need room too.
   */
  arrangeBefore(map: MapDocument, parentId: string, ids: Set<string>, beforeId: string, opened = false): boolean {
    if (map.aim || !this.placesLocally(map)) return false;
    const branchOf = (id: string): Set<string> => new Set([id, ...descendants(map.nodes, id)]);
    const row = map.nodes.filter(node => node.parentId === parentId && !ids.has(node.id));
    const others = new Set(row.flatMap(node => [...branchOf(node.id)]));
    const ringed = ringTreeIds(map.nodes, map.canvasItems ?? []);
    if ([...ids, ...others].some(id => ringed.has(id))) return false;
    // In a branch nobody sees (a card further up is folded) there is no place to measure.
    if (!visibleNodes(map.nodes).some(node => node.id === beforeId)) return false;
    // Their own shape beside the parent, as if they were its only children.
    const alone: MapDocument = {
      ...map,
      nodes: map.nodes.filter(node => !others.has(node.id)).map(node => ({ ...node })),
      canvasItems: clone(map.canvasItems ?? [])
    };
    this.arrangeMoved(alone, parentId, ids);
    const across = ["down", "up"].includes(this.directionOf(map, parentId));
    const parentX = map.nodes.find(node => node.id === parentId)!.x;
    const right = (node: MapNode | undefined): boolean => across || (node?.x ?? 0) >= parentX;
    const next = row.find(node => node.id === beforeId);
    if (!next || right(alone.nodes.find(node => ids.has(node.id) && node.parentId === parentId)) !== right(next))
      return false;
    const spanOf = (nodes: readonly MapNode[], branch: ReadonlySet<string>): { start: number; end: number } => {
      // What a folded card holds is not seen and takes no place.
      const cards = visibleNodes([...nodes]).filter(node => branch.has(node.id));
      const start = (node: MapNode): number => (across ? node.x : node.y);
      const size = (node: MapNode): number =>
        across ? CARD_WIDTH : (this.cardHeightOf(node.id) ?? DEFAULT_CARD_HEIGHT);
      return {
        start: Math.min(...cards.map(start)),
        end: Math.max(...cards.map(node => start(node) + size(node)))
      };
    };
    const shift = (branch: ReadonlySet<string>, by: number): void => {
      const texts = (map.canvasItems ?? []).filter(isTextItem).filter(item => branch.has(item.parentId ?? ""));
      for (const at of [...map.nodes.filter(node => branch.has(node.id)), ...texts])
        if (across) at.x += by;
        else at.y += by;
    };
    const place = <T extends { id: string }>(
      list: readonly T[],
      from: readonly { id: string; x: number; y: number }[]
    ) => {
      const at = new Map(from.map(({ id, x, y }) => [id, { x, y }]));
      for (const item of list) Object.assign(item, at.get(item.id));
    };
    place(
      map.nodes,
      alone.nodes.filter(node => ids.has(node.id))
    );
    place(
      (map.canvasItems ?? []).filter(isTextItem),
      alone.canvasItems!.filter(isTextItem).filter(item => ids.has(item.parentId ?? ""))
    );
    const own = spanOf(map.nodes, ids);
    const from = spanOf(map.nodes, branchOf(beforeId)).start;
    shift(ids, from - own.start);
    // The ones after them make room in their order, up to the first free space that takes it.
    const { gap } = resolveLayout(layoutOf(map));
    const moved = new Set(opened ? [...ids, ...others] : ids);
    let end = from + own.end - own.start + gap;
    for (const node of row.slice(row.indexOf(next)).filter(node => right(node) === right(next))) {
      const branch = branchOf(node.id);
      const span = spanOf(map.nodes, branch);
      if (span.start >= end) break;
      shift(branch, end - span.start);
      end += span.end - span.start + gap;
      for (const id of branch) moved.add(id);
    }
    this.pushFrom(map, moved, 0, true);
    return true;
  }
  /** Runs `work` on the cards of `map` and the text blocks that hang under them, and takes the places it gives. */
  private withTexts(map: MapDocument, work: (nodes: MapNode[], options: CloseGapOptions) => MapNode[]): void {
    const items = map.canvasItems ?? [];
    const texts = treeTextNodes(items, new Set(map.nodes.map(node => node.id))).attached;
    const isText = new Set(texts.map(text => text.id));
    const hints = pushHintsFor(map, this.mapCanvas.cardEls, this.mapCanvas.summaryEls);
    const heights = new Map<string, number>();
    const heightOf = (id: string): number => {
      if (!heights.has(id)) heights.set(id, this.cardHeightOf(id) ?? DEFAULT_CARD_HEIGHT);
      return heights.get(id)!;
    };
    const boxOf = (node: MapNode): GapBox => {
      const drawn = isText.has(node.id) ? undefined : hints.boxOf?.(node.id);
      const l = node.x + (drawn?.dx ?? 0);
      const t = node.y + (drawn?.dy ?? 0);
      const width = isText.has(node.id) ? this.textWidthOf(node.id) : undefined;
      return { l, t, r: l + (drawn?.w ?? width ?? node.width ?? CARD_WIDTH), b: t + (drawn?.h ?? heightOf(node.id)) };
    };
    const fixed = ringTreeIds(map.nodes, items);
    const layout = layoutOf(map);
    const placed = new Map(
      work([...map.nodes, ...texts.map(text => ({ ...text, path: "" }) as unknown as MapNode)], {
        direction: layout.direction,
        gap: resolveLayout(layout).gap,
        boxOf,
        fixed,
        still: items.flatMap(item => {
          const { x, y, w, h } = item as { x?: unknown; y?: unknown; w?: unknown; h?: unknown };
          if (isText.has(item.id as string) || typeof x !== "number" || typeof y !== "number") return [];
          return [
            {
              l: x,
              t: y,
              r: x + (typeof w === "number" ? w : CARD_WIDTH),
              b: y + (typeof h === "number" ? h : heightOf(item.id as string))
            }
          ];
        })
      }).map(node => [node.id, node])
    );
    this.take(
      map,
      {
        nodes: map.nodes.map(node => placed.get(node.id) ?? node),
        items: items.map(item => {
          const at = isText.has(item.id as string) ? placed.get(item.id as string) : undefined;
          return at ? { ...item, x: at.x, y: at.y } : item;
        })
      },
      fixed
    );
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
    keepView = false,
    /** See PushHints. */
    spare = false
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
      { ...pushHintsFor(map, this.mapCanvas.cardEls, this.mapCanvas.summaryEls), spare }
    );
    this.take(map, out);
    const after = from && selectedId ? map.nodes.find(node => node.id === selectedId) : undefined;
    // Only for added cards: a moved, sorted or re-parented card (already drawn) is no reason to pan.
    const addedOnly = [...newIds].every(
      id => !(this.mapCanvas.cardEls as Map<string, HTMLElement> | undefined)?.has(id)
    );
    if (!keepView && !coversMap(this.mapCanvas.viewportEl) && addedOnly && from && after && map.viewport) {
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
  /** These cards take more room in a change that is being made to `map`: what is in their way makes it. */
  cardsGrew(map: MapDocument, cards: ReadonlySet<string>, reason: "resized" | "dropped" | "shown"): void {
    if (this.heights.roomFor(map, cards, reason) !== "none") this.tidyAfterResize(map, cards);
  }
  /** These cards of the open map take more room, and no change is under way. When others have to make it, `write` is given the change. True when it was. */
  async cardsGrewLate(
    cards: ReadonlySet<string>,
    reason: Extract<GrowthReason, "reply" | "placed">,
    write: (change: (map: MapDocument) => void) => Promise<void>
  ): Promise<boolean> {
    if (!this.map || this.heights.roomFor(this.map, cards, reason) === "none") return false;
    await write(map => void this.tidyAfterResize(map, cards));
    return true;
  }
  /** A picture got another size in a change that is being made to `map`: a ring with a card in the way is solved again. */
  imageResized(map: MapDocument, id: string): void {
    this.tidyAfterResize(map, new Set(), { resizedImages: new Set([id]) });
  }
  /**
   * After cards grew: one that now covers another card, or stands closer to it than the arrangement would, pushes it on (or
   * the whole map is laid out again, as "Auto layout" does); when there is room nothing moves, so a position the user set stays. A card that
   * moved away from a parent had its old branch closed up already, at the move.
   * Only for this file and CardFit: whoever makes cards grow reports it (cardsGrew, cardsGrewLate).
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
      // Opening a map moves only what is really covered (and gives that the usual space): a card that merely stands closer than the layout
      // would put it is where the user left it, and one push for each of those adds up down a column.
      if (this.placesLocally(map)) this.pushFrom(map, plain, opening ? 0 : this.roomUnder(map), opening);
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
}
