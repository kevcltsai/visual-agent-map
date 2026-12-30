import { moveItem, pruneBoundaries, removeItem, removeLinksTo, type CanvasItem, type TextItem } from "./canvas-items";
import type { CanvasImageLayer } from "./canvas-image-layer";
import type { ChatPicture } from "./chat-picture";
import type { MapCanvas } from "./map-canvas";
import type { PresentationState } from "./presentation-mode";
import type { TopicRemoval } from "./topic-removal";
import type { TopicSelection } from "./topic-selection";
import type { MapWrite } from "./map-write";
import type { MapSession } from "./session/map-session";
import type { MapDocument } from "../../map-model";
import { t } from "../../i18n";

/** The cards an item hangs on: those it frames, hangs under, links to or stands for. A free item has none. */
export function cardsOfItem(item: CanvasItem | undefined): string[] {
  const { parentId, topicId, members, links, relations } = (item ?? {}) as Record<string, unknown>;
  const ends = Array.isArray(relations)
    ? relations.flatMap(({ from, to }: { from: string; to: string }) => [from, to])
    : [];
  return [parentId, topicId, members, links, ends].flat().filter((id): id is string => typeof id === "string");
}

/** What editing the free items of a map needs from the map view. */
export interface CanvasItemEditsHost {
  session(): MapSession;
  mapWrite(): MapWrite;
  selection(): TopicSelection;
  chatPicture(): ChatPicture;
  mapCanvas(): MapCanvas;
  presentation(): PresentationState | null;
  notesLoading(): boolean;
  /** True when one of these cards stands on a tab (a tab changes no tree); it says so. */
  offTab(ids: readonly string[]): boolean;
  render(): void;
  canvasImageLayer(): Pick<CanvasImageLayer, "pictureFollowers" | "shiftFollowers">;
  topicRemoval(): Pick<TopicRemoval, "sayItemRemoved">;
}

/** What a removed item is called in the notice: the user's own words on it, else the picture's file. */
function nameOf(item: CanvasItem): string {
  const { text, label, note, path } = item as Record<string, unknown>;
  const words = [text, label, note].find((value): value is string => typeof value === "string" && !!value.trim());
  if (!words) return typeof path === "string" ? path.split("/").at(-1)! : t("ui.canvas_boundary_default");
  const line = [...words.trim().replace(/\s+/g, " ")];
  // Cut: inside, only the name in the notice is short; Undo brings the whole text back.
  return line.length > 30 ? `${line.slice(0, 30).join("")}…` : line.join("");
}

/** Edits to the map's free items (pictures, text blocks, frames): when they are allowed, and writing one as an undo step. */
export class CanvasItemEdits {
  constructor(private readonly host: CanvasItemEditsHost) {}
  private get session(): MapSession {
    return this.host.session();
  }
  private get mapWrite(): MapWrite {
    return this.host.mapWrite();
  }
  private get selection(): TopicSelection {
    return this.host.selection();
  }
  private get chatPicture(): ChatPicture {
    return this.host.chatPicture();
  }
  private get mapCanvas(): MapCanvas {
    return this.host.mapCanvas();
  }
  private get presentation(): PresentationState | null {
    return this.host.presentation();
  }
  private get map(): MapDocument | null {
    return this.session.map;
  }
  private notesLoading(): boolean {
    return this.host.notesLoading();
  }
  private pictureFollowers(
    map: MapDocument,
    seeds: { topics?: Iterable<string>; images?: Iterable<string> }
  ): { topics: Set<string>; images: Set<string> } {
    return this.host.canvasImageLayer().pictureFollowers(map, seeds);
  }
  private shiftFollowers(
    map: MapDocument,
    follow: { topics: ReadonlySet<string>; images: ReadonlySet<string> },
    dx: number,
    dy: number,
    done?: { topics?: ReadonlySet<string>; images?: ReadonlySet<string>; texts?: ReadonlySet<string> }
  ): void {
    return this.host.canvasImageLayer().shiftFollowers(map, follow, dx, dy, done);
  }
  /** Free images only change on a map the user may edit: not AIM, not while picking topics. */
  canEditCanvasItems(): boolean {
    return !this.notesLoading() && !this.selection.state.multiSelectMode;
  }
  /** Text nodes change only on a map the user may edit, and never while presenting. */
  canEditText(): boolean {
    return this.canEditCanvasItems() && !this.presentation;
  }
  /** See the host's: for the writers of an item that is made or that does not go through {@link changeCanvasItems}. */
  offTab(ids: readonly string[]): boolean {
    return this.host.offTab(ids);
  }
  /** Writes a canvas-item change as one undo step; an empty list leaves no `canvasItems` field in Map.md. */
  async changeCanvasItems(
    id: string,
    change: (items: readonly CanvasItem[]) => CanvasItem[],
    /** Runs on the same map in the same undo step once the items are written (a text block's followers are laid out here; a ring moving with its picture). */
    after?: (map: MapDocument) => void,
    /** A new frame is named while its cards are still selected. */
    whileSelecting = false
  ): Promise<void> {
    if (!this.map || (whileSelecting ? this.notesLoading() : !this.canEditCanvasItems())) return;
    if (!this.map.canvasItems?.some(item => (item as { id?: unknown }).id === id)) return;
    const cards = (items: readonly CanvasItem[] = []): string[] =>
      cardsOfItem(items.find(item => (item as { id?: unknown }).id === id));
    if (this.offTab([...cards(this.map.canvasItems), ...cards(change(this.map.canvasItems))])) {
      // What was dragged goes back to where it is stored.
      this.host.render();
      return;
    }
    await this.mapWrite.mapChange(map => {
      // An empty frame (every member gone) is cleared with the next canvas write, so an undo of a topic removal still finds it.
      const alive = new Set(map.nodes.map(node => node.id));
      const changed = change(map.canvasItems ?? []);
      // A link to a card that is gone (an older version deleted the card) is cleaned with the next canvas write.
      const dangling = new Set<string>();
      for (const item of changed)
        if (item.kind === "text") for (const id of (item as TextItem).links ?? []) if (!alive.has(id)) dangling.add(id);
      const next = pruneBoundaries(dangling.size ? removeLinksTo(changed, dangling) : changed, [...alive]);
      if (next.length) map.canvasItems = next;
      else delete map.canvasItems;
      after?.(map);
    }, false);
  }
  /** Moves an image by (dx, dy) in map units; a picture with a ring takes its cards, their branches, the text blocks under them and the pictures below them along. */
  async moveCanvasItem(id: string, dx: number, dy: number): Promise<void> {
    if (this.map && this.offTab([...this.pictureFollowers(this.map, { images: [id] }).topics]))
      return this.host.render();
    await this.changeCanvasItems(
      id,
      items => moveItem(items, id, dx, dy),
      map => this.moveFollowers(map, id, dx, dy)
    );
  }
  private moveFollowers(map: MapDocument, id: string, dx: number, dy: number): void {
    const follow = this.pictureFollowers(map, { images: [id] });
    if (!follow.topics.size && follow.images.size <= 1) return;
    this.shiftFollowers(map, follow, dx, dy, { images: new Set([id]) });
  }
  /** The places {@link moveCanvasItem} gives, for a map that is not written yet. */
  itemMoved(id: string, dx: number, dy: number): (map: MapDocument) => void {
    return map => {
      map.canvasItems = moveItem(map.canvasItems ?? [], id, dx, dy);
      this.moveFollowers(map, id, dx, dy);
    };
  }
  /** Removes the reference only; the image file stays in the Vault. */
  async removeCanvasItem(id: string): Promise<void> {
    this.mapCanvas.focusItemId = null;
    if (this.chatPicture.chatImageId === id) this.chatPicture.clearChatImage();
    await this.removeAndSay(id, items => removeItem(items, id));
  }
  /** Takes an item off the map as one undo step and says so, with Undo, as the removal of a card does. */
  async removeAndSay(...[id, change, after]: Parameters<CanvasItemEdits["changeCanvasItems"]>): Promise<void> {
    const item = this.map?.canvasItems?.find(entry => (entry as { id?: unknown }).id === id);
    const { undoEntry } = this.session.history;
    await this.changeCanvasItems(id, change, after);
    if (item) this.host.topicRemoval().sayItemRemoved(nameOf(item), undoEntry);
  }
}
