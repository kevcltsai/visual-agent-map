import { moveItem, pruneBoundaries, removeItem, removeLinksTo, type CanvasItem, type TextItem } from "./canvas-items";
import type { ChatPicture } from "./chat-picture";
import type { MapCanvas } from "./map-canvas";
import type { PresentationState } from "./presentation-mode";
import type { TopicSelection } from "./topic-selection";
import type { MapWrite } from "./map-write";
import type { MapSession } from "./session/map-session";
import type { MapDocument } from "../../map-model";

/** What editing the free items of a map needs from the map view. */
export interface CanvasItemEditsHost {
  session(): MapSession;
  mapWrite(): MapWrite;
  selection(): TopicSelection;
  chatPicture(): ChatPicture;
  mapCanvas(): MapCanvas;
  presentation(): PresentationState | null;
  notesLoading(): boolean;
  pictureFollowers(
    map: MapDocument,
    seeds: { topics?: Iterable<string>; images?: Iterable<string> }
  ): { topics: Set<string>; images: Set<string> };
  shiftFollowers(
    map: MapDocument,
    follow: { topics: ReadonlySet<string>; images: ReadonlySet<string> },
    dx: number,
    dy: number,
    done?: { topics?: ReadonlySet<string>; images?: ReadonlySet<string>; texts?: ReadonlySet<string> }
  ): void;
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
    return this.host.pictureFollowers(map, seeds);
  }
  private shiftFollowers(
    map: MapDocument,
    follow: { topics: ReadonlySet<string>; images: ReadonlySet<string> },
    dx: number,
    dy: number,
    done?: { topics?: ReadonlySet<string>; images?: ReadonlySet<string>; texts?: ReadonlySet<string> }
  ): void {
    return this.host.shiftFollowers(map, follow, dx, dy, done);
  }
  /** Free images only change on a map the user may edit: not AIM, not while picking topics. */
  canEditCanvasItems(): boolean {
    return !this.notesLoading() && !this.selection.state.multiSelectMode;
  }
  /** Text nodes change only on a map the user may edit, and never while presenting. */
  canEditText(): boolean {
    return this.canEditCanvasItems() && !this.presentation;
  }
  /** Writes a canvas-item change as one undo step; an empty list leaves no `canvasItems` field in Map.md. */
  async changeCanvasItems(
    id: string,
    change: (items: readonly CanvasItem[]) => CanvasItem[],
    /** Runs on the same map in the same undo step once the items are written (a text block's followers are laid out here; a ring moving with its picture). */
    after?: (map: MapDocument) => void
  ): Promise<void> {
    if (!this.map || !this.canEditCanvasItems()) return;
    if (!this.map.canvasItems?.some(item => (item as { id?: unknown }).id === id)) return;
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
    await this.changeCanvasItems(
      id,
      items => moveItem(items, id, dx, dy),
      map => {
        const follow = this.pictureFollowers(map, { images: [id] });
        if (!follow.topics.size && follow.images.size <= 1) return;
        this.shiftFollowers(map, follow, dx, dy, { images: new Set([id]) });
      }
    );
  }
  /** Removes the reference only; the image file stays in the Vault. */
  async removeCanvasItem(id: string): Promise<void> {
    this.mapCanvas.focusItemId = null;
    if (this.chatPicture.chatImageId === id) this.chatPicture.clearChatImage();
    await this.changeCanvasItems(id, items => removeItem(items, id));
  }
}
