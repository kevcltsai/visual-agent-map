import { movedPaths } from "../../core/moved-paths";
import { subtreeIds } from "../../core/subtree-ids";
import { isAnnotatedImage, isTextItem, TEXT_AUTO_WIDTH_MAX, type CanvasItem, type ImageItem } from "./canvas-items";
import { t } from "../../i18n";
import { type MapDocument, type MapNode } from "../../map-model";
import { arrangeNewTree, DEFAULT_CARD_HEIGHT, layoutOf } from "../../map-layout";
import { CARD_WIDTH, visibleNodes } from "../../map-graph";
import { TEXT_NODE_HEIGHT } from "./map-layout";
import { clearOfTexts, ringMemberIds } from "../../map-layout-text";
import { ringMembers } from "./image-ring";
import { imageRoots } from "./image-root";
import { type MapChatAction } from "../../core/steps/map-chat/step";
import { MAP_CHAT_AUTO_LAYOUT_MIN_NEW } from "../../core/map-chat-plan";
import type { ChatReplyBatch } from "./chat-reply-batch";
import type { ChatHighlight } from "./chat-highlight";
import type { MapCamera } from "./map-camera";
import type { MapLayout } from "./map-layout";
import type { MapSession } from "./session/map-session";
import type { ChatReply } from "./chat-reply-batch";
import { READABLE_ZOOM } from "./viewport-inset";

/** Between a picture and the first cards of its map: the frame around a tree fits in it. */
const PICTURE_GAP = 80;

/** What laying out a reply's cards needs from the map view. */
export interface ChatReplyLayoutHost {
  session(): MapSession;
  chatHighlight(): Pick<ChatHighlight, "showChatAddedHint">;
  closed(): boolean;
  flushChatRender(): void;
  placesLocally(map: MapDocument): boolean;
  mapChange(change: (map: MapDocument) => void, rebuildDerivedData: boolean): Promise<void>;
  arrangeAll(map: MapDocument): void;
  cardHeightOf(): (id: string) => number | undefined;
  cardWidthOf(): (id: string) => number | undefined;
  cardsGrewLate: MapLayout["cardsGrewLate"];
  placeRingMember(map: MapDocument, imageId: string, topicId: string, pending: ReadonlySet<string>): void;
  solveRingsIn(map: MapDocument, options: { imageIds: ReadonlySet<string>; enlarge: boolean }): void;
  camera(): Pick<MapCamera, "fitCards" | "wholeZoom">;
  arrangeBranchNodes(parentId: string, nodes: MapNode[], newIds: Set<string>): MapNode[];
}

/** Closes every first-level card that has cards below it; false when there is none. */
function closeBranches(nodes: MapNode[]): boolean {
  const roots = new Set(nodes.filter(node => !node.parentId).map(node => node.id));
  const parents = new Set(nodes.map(node => node.parentId));
  const branches = nodes.filter(node => node.parentId && roots.has(node.parentId) && parents.has(node.id));
  for (const node of branches) node.collapsed = true;
  return branches.length > 0;
}

/** Lays out the cards a chat reply made or grew. */
export class ChatReplyLayout {
  constructor(private readonly host: ChatReplyLayoutHost) {}
  private get map(): MapDocument | null {
    return this.host.session().map;
  }
  private get path(): string {
    return this.host.session().path;
  }
  private get cardHeightOf(): (id: string) => number | undefined {
    return this.host.cardHeightOf();
  }
  private get cardWidthOf(): (id: string) => number | undefined {
    return this.host.cardWidthOf();
  }
  private get chatHighlight(): ReturnType<ChatReplyLayoutHost["chatHighlight"]> {
    return this.host.chatHighlight();
  }
  private get closed(): boolean {
    return this.host.closed();
  }
  /** Where the cards of a reply land once its actions are written: the whole map, the grown cards, or only the new ones. */
  async layOut(
    reply: ChatReply,
    batch: ChatReplyBatch,
    actions: readonly MapChatAction[],
    focuses: boolean
  ): Promise<void> {
    const { anchor, scope, same, lines, run, resized, batched } = reply;
    // Many cards at once land in a rough spot: one layout for the lot, then the view goes to the new branch.
    let arranged = false;
    if (
      !scope &&
      run.created.length >= MAP_CHAT_AUTO_LAYOUT_MIN_NEW &&
      !reply.noNewMap &&
      same() &&
      // Where cards are placed locally the batch is placed like a few cards: every other branch stays where it is.
      !(this.map && this.host.placesLocally(this.map)) &&
      // A reply that made a ring places the ring and the other new cards below, never the whole map again.
      !run.ringImages?.size &&
      !actions.some(action => action.kind === "auto_layout")
    ) {
      await batch.tidy(reply, async () => {
        if (!same() || !this.map) return;
        // The layout measures the cards, so the held repaint comes first.
        this.host.flushChatRender();
        let folded = false;
        await this.host.mapChange(map => {
          this.host.arrangeAll(map);
          folded = this.foldFirstMap(map, run.created);
        }, false);
        if (folded) await this.arrangeFolded(same);
        // The view keeps its frame (P2.4): a corner hint says how many cards came and goes to them on request. A map that was
        // empty has no frame to keep: the view shows the whole map that was just made.
        if (!focuses) this.showAdded(run.created);
        arranged = true;
      });
    }
    // A card that grew (a summary, a longer title) can now cover the one below it: lay out again, only when that happened.
    if (!scope && resized.size && !arranged && !reply.noNewMap && same() && this.map) {
      // The layout measures the cards, so the held repaint comes first. Looked at before any mutate is taken: a reply whose
      // cards still fit writes nothing more (one mutate per action).
      this.host.flushChatRender();
      await this.host.cardsGrewLate(resized, "reply", change =>
        batch.tidy(reply, async () => {
          if (!same() || !this.map) return;
          await this.host.mapChange(change, false);
        })
      );
    }
    if (arranged) lines.push({ status: "done", text: t("ui.map_chat_auto_layout_added") });
    // A stop that lands after the last action is a stop too.
    if (!same()) reply.stopped = true;
    // A stop, or an auto_layout that came before the cards, leaves them at the rough spot of a held batch (unmeasured heights).
    // Only those cards are placed, each branch beside its parent; nothing else moves, and no other action of the reply runs.
    // A reply that made a ring did not lay the whole map out either, so its other new cards are placed the same way.
    const ringed = run.ringImages?.size ? new Set(run.ringImages) : null;
    const local =
      batched &&
      !arranged &&
      !!this.map &&
      this.host.placesLocally(this.map) &&
      run.created.length >= MAP_CHAT_AUTO_LAYOUT_MIN_NEW &&
      !reply.noNewMap;
    const rough =
      batched && !arranged && (reply.stopped || reply.layoutDone || !!ringed || !!scope || local)
        ? run.created.slice(reply.laidOutCount)
        : [];
    if (
      (rough.length || ringed) &&
      !this.closed &&
      movedPaths.same(this.path, anchor.path) &&
      this.map?.id === anchor.id
    ) {
      await batch.tidy(reply, async () => {
        if (this.closed || !movedPaths.same(this.path, anchor.path) || this.map?.id !== anchor.id) return;
        this.host.flushChatRender();
        let folded = false;
        await this.host.mapChange(map => {
          // The ring first: every other new card is then placed beside it.
          if (ringed) {
            // A picture whose ring existed before the reply keeps its cards (some may have been dragged): only the new
            // members are placed, one by one. A picture getting its first ring is solved whole.
            const fresh = new Set<string>();
            for (const imageId of ringed) {
              const added = run.ringAdded?.get(imageId);
              if (added?.hadRing) {
                const pending = new Set(added.topicIds);
                for (const topicId of added.topicIds) {
                  pending.delete(topicId);
                  this.host.placeRingMember(map, imageId, topicId, new Set(pending));
                }
              } else fresh.add(imageId);
            }
            if (fresh.size) this.host.solveRingsIn(map, { imageIds: fresh, enlarge: true });
          }
          if (rough.length) map.nodes = this.placeChatCards(map.nodes, new Set(rough), map.canvasItems ?? []);
          if (!ringed) folded = this.foldFirstMap(map, run.created);
        }, false);
        if (folded) await this.arrangeFolded(() => this.map?.id === anchor.id);
        if (ringed && !reply.stopped && this.map && !focuses) {
          // The whole ring: its cards and what grew from them.
          this.host.camera().fitCards(
            subtreeIds(
              this.map.nodes,
              ringMembers(this.map.canvasItems ?? [], this.map.nodes)
                .filter(member => ringed.has(member.imageId))
                .map(member => member.topicId)
            )
          );
        }
        // The view keeps its frame here too; the corner hint points to the batch (on a map that was empty, the view shows it).
        if (local && !reply.stopped && !ringed && !focuses) this.showAdded(run.created);
      });
    }
    await this.clearOfPictures(reply, batch);
  }
  /** The first cards of a map that only held pictures or texts stand to the right of these, never on top of them. */
  private async clearOfPictures(reply: ChatReply, batch: ChatReplyBatch): Promise<void> {
    const { anchor, run } = reply;
    const covers = (map: MapDocument | null): boolean =>
      !!map &&
      !this.closed &&
      movedPaths.same(this.path, anchor.path) &&
      map.id === anchor.id &&
      this.madeWhole(map, run.created) &&
      this.stepAside(map) > 0;
    if (!covers(this.map)) return;
    await batch.tidy(reply, async () => {
      // Another map, or a card of the user, may have come while this waited for its turn.
      if (!covers(this.map)) return;
      await this.host.mapChange(map => {
        const step = this.stepAside(map);
        for (const node of map.nodes) node.x += step;
      }, false);
      // Also after a reply that went to one card: that card is not where the view went any more.
      this.showAdded(run.created);
    });
  }
  /** How far right the cards go to clear what lay on the map before them; 0 when they stand clear, or hang on a picture. */
  private stepAside({ nodes, canvasItems = [] }: MapDocument): number {
    if (imageRoots(canvasItems, nodes).size || ringMemberIds(nodes, canvasItems).size) return 0;
    const loose = canvasItems.flatMap(item => {
      if (isTextItem(item))
        return [
          {
            x: item.x,
            y: item.y,
            w: item.width ?? TEXT_AUTO_WIDTH_MAX,
            h: this.cardHeightOf(item.id) ?? TEXT_NODE_HEIGHT
          }
        ];
      return isAnnotatedImage(item) || item.kind === "image" ? [item as ImageItem] : [];
    });
    const covered = visibleNodes(nodes).some(({ id, x, y, width }) => {
      const right = x + (this.cardWidthOf(id) ?? width ?? CARD_WIDTH);
      const bottom = y + (this.cardHeightOf(id) ?? DEFAULT_CARD_HEIGHT);
      return loose.some(item => x < item.x + item.w && right > item.x && y < item.y + item.h && bottom > item.y);
    });
    if (!covered) return 0;
    return Math.max(...loose.map(item => item.x + item.w)) + PICTURE_GAP - Math.min(...nodes.map(node => node.x));
  }
  /**
   * After a batch: on a map that had no card before the reply (a map made from the opening screen) the view frames the whole
   * map, since the frame it had shows nothing; on a map that had cards it keeps its frame and the corner hint names the batch.
   */
  private showAdded(created: readonly string[]): void {
    const map = this.map;
    if (map && this.madeWhole(map, created))
      this.host.camera().fitCards(new Set(map.nodes.map(node => node.id)), READABLE_ZOOM);
    else this.chatHighlight.showChatAddedHint(created);
  }
  /** A first map too big to read whole shows its first level only, as it already did while it grew (growing-map.ts). True when it folded. */
  private foldFirstMap(map: MapDocument, created: readonly string[]): boolean {
    if (!this.madeWhole(map, created) || this.host.camera().wholeZoom(map) >= READABLE_ZOOM) return false;
    if (!closeBranches(map.nodes)) return false;
    this.host.arrangeAll(map);
    return true;
  }
  /** A folded card has one more row, 「展開 N」, that was not drawn yet when it was placed: laid out once more at the height it has now. */
  private async arrangeFolded(current: () => boolean): Promise<void> {
    if (this.closed || !current()) return;
    this.host.flushChatRender();
    await this.host.mapChange(map => this.host.arrangeAll(map), false);
  }
  /** The reply made every card of this map: it was empty before. */
  private madeWhole(map: MapDocument, created: readonly string[]): boolean {
    const made = new Set(created);
    return map.nodes.length > 0 && map.nodes.every(node => made.has(node.id));
  }
  /** Places the cards a reply made (and only those): each new branch beside its parent, a new tree below the others. */
  private placeChatCards(
    nodes: MapNode[],
    fresh: Set<string>,
    items: CanvasItem[] = this.map?.canvasItems ?? []
  ): MapNode[] {
    const subtree = (rootId: string): Set<string> => subtreeIds(nodes, [rootId], id => fresh.has(id));
    let placed = nodes;
    const ringIds = ringMemberIds(nodes, items);
    // A picture's root stays on its picture.
    const roots = new Set(imageRoots(items, nodes).values());
    const isFresh = (id: string): boolean => fresh.has(id) && !roots.has(id);
    const tops = nodes.filter(node => isFresh(node.id) && !(node.parentId && isFresh(node.parentId)));
    const done = new Set<string>();
    for (const top of tops) {
      if (done.has(top.id)) continue;
      if (ringIds.has(top.id)) {
        // A ring member stays where the ring put it; only what grew from it is placed, growing outward.
        const ids = subtree(top.id);
        ids.delete(top.id);
        if (ids.size) placed = this.host.arrangeBranchNodes(top.id, placed, ids);
        for (const id of subtree(top.id)) done.add(id);
        continue;
      }
      if (!top.parentId) {
        const ids = subtree(top.id);
        const tree = arrangeNewTree(placed, top.id, ids, this.cardHeightOf, layoutOf(this.map));
        placed = clearOfTexts({ nodes: tree, items }, ids, this.cardHeightOf).nodes;
        for (const id of ids) done.add(id);
        continue;
      }
      // Every new card under the same parent is placed together.
      const siblings = tops.filter(other => other.parentId === top.parentId);
      const ids = new Set<string>();
      for (const sibling of siblings) for (const id of subtree(sibling.id)) ids.add(id);
      placed = this.host.arrangeBranchNodes(top.parentId, placed, ids);
      for (const id of ids) done.add(id);
    }
    return placed;
  }
}
