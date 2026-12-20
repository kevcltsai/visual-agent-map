import {
  findAnchorableImage,
  isImage2dAnchor,
  isAnnotatedImage,
  type AnnotatedImageItem,
  type ImageItem
} from "./canvas-items";
import { sniffImage } from "./image-input";
import { toDataUri } from "./map-export";
import { t } from "../../i18n";
import { TFile } from "obsidian";
import { type MapDocument } from "../../map-model";
import { imageRoots } from "./image-root";
import { fitImageForInput } from "../../ui/fit-image-input";
import { buildMapChatContext } from "../../core/map-chat-context";
import type { App } from "obsidian";
import type VisualAgentMapPlugin from "../../main";

/** What the chat's picture choice needs from the map view. */
export interface ChatPictureHost {
  app(): App;
  plugin(): VisualAgentMapPlugin;
  map(): MapDocument | null;
  canvasImageEls(): Map<string, HTMLElement>;
}

/** The picture the chat is about: chosen on the canvas, shown as a chip, read when a message is sent. */
export class ChatPicture {
  constructor(private readonly host: ChatPictureHost) {}
  /**
   * The canvas image the next chat message is about: the last one focused or clicked (D7). Cleared by choosing a card, a click on
   * the empty canvas, Esc, deleting the image and opening another map. Only the id is kept; the picture is read when a message is sent.
   */
  chatImageId: string | null = null;
  private chatImageListeners = new Set<() => void>();
  /**
   * The canvas image the chat is about now, or null (none chosen, or it is gone from the map). `note` is untrusted text: only
   * setText / aria may show it. For the chat panel's chip; `watchChatImage` tells it when this changes.
   */
  chatImage(): { id: string; note: string; name: string } | null {
    const id = this.chatImageId;
    const item = id ? (this.host.map()?.canvasItems ?? []).find(entry => entry.id === id) : undefined;
    if (!item || (item.kind !== "image" && !isAnnotatedImage(item))) return null;
    const image = item as ImageItem | AnnotatedImageItem;
    return {
      id: image.id,
      note: isAnnotatedImage(image) ? (image.note ?? "") : "",
      name: image.path.split("/").pop() ?? image.path
    };
  }
  /** Calls `listener` whenever the picture selection of the chat changes; returns the way to stop. */
  watchChatImage(listener: () => void): () => void {
    this.chatImageListeners.add(listener);
    return () => this.chatImageListeners.delete(listener);
  }
  /** A press or focus on a canvas picture: any picture, plain or with a note, becomes the chat picture and is sent with the next message. */
  pickChatImage(id: string): void {
    const item = (this.host.map()?.canvasItems ?? []).find(entry => entry.id === id);
    if (item && (item.kind === "image" || isAnnotatedImage(item))) this.setChatImage(id);
    else this.clearChatImage();
  }
  /**
   * What to tell the user under the picture chip: the selected picture would be sent but the model cannot read pictures. Null when
   * nothing is wrong. The send is refused while this is set, so nothing is sent and the model is not asked.
   */
  chatImageNotice(): string | null {
    if (!this.chatImage()) return null;
    return this.host.plugin().aiCalls.capabilitiesFor(this.host.plugin().currentModelChoice().model).imageInput
      ? null
      : t("ui.map_chat_image_unsupported");
  }
  setChatImage(id: string): void {
    if (this.chatImageId === id) return;
    this.chatImageId = id;
    this.syncChatImageOutline();
    for (const listener of [...this.chatImageListeners]) listener();
  }
  /** The outline of the canvas pictures follows the picture selection of the chat. The preview dots do not: they follow the plan. */
  private syncChatImageOutline(): void {
    for (const [id, el] of this.host.canvasImageEls()) el.toggleClass("is-selected", id === this.chatImageId);
  }
  clearChatImage(): void {
    if (this.chatImageId === null) return;
    this.chatImageId = null;
    this.syncChatImageOutline();
    for (const listener of [...this.chatImageListeners]) listener();
  }
  /**
   * The selected picture for the context, as the file is now. A picture that is gone from the map is simply not selected. A plain
   * picture is described as an annotated one with no note and no anchors: the reply may write its note draft or place anchors, and
   * the writer converts it then (nothing is written by asking alone).
   */
  chatSelectedImage(
    imageId: string | undefined
  ): { selected: NonNullable<Parameters<typeof buildMapChatContext>[0]["selectedImage"]>; path: string } | null {
    const map = this.host.map();
    const image = imageId && map ? findAnchorableImage(map.canvasItems ?? [], imageId) : undefined;
    if (!map || !image) return null;
    const rootId = imageRoots(map.canvasItems ?? [], map.nodes).get(image.id);
    return {
      selected: {
        id: image.id,
        kind: "annotated",
        note: image.note ?? "",
        // A note the user wrote stays theirs; an empty one or the AI's own draft may be (re)written.
        noteByUser: !!image.note && !image.noteByAi,
        ...(rootId ? { topicId: rootId } : {}),
        anchors: image.anchors.filter(isImage2dAnchor).map(anchor => ({
          id: anchor.id,
          x: anchor.at.x,
          y: anchor.at.y,
          ...(anchor.note ? { note: anchor.note } : {})
        })),
        relations: (image.relations ?? []).map(link => ({
          kind: link.kind,
          from: link.from,
          to: link.to,
          ...(link.description ? { description: link.description } : {})
        })),
        imageAttached: false,
        path: image.path
      },
      path: image.path
    };
  }
  /** The picture file as a data URL fitted to what the model's runtime accepts. Throws a sentence for the user when it cannot. */
  async readChatImage(path: string, model: string, signal: AbortSignal): Promise<string> {
    const limits = this.host.plugin().aiCalls.capabilitiesFor(model).imageInput;
    if (!limits) throw new Error(t("ui.map_chat_image_unsupported"));
    const file = this.host.app().vault.getAbstractFileByPath(path);
    if (!(file instanceof TFile)) throw new Error(t("ui.map_chat_image_unreadable"));
    let loaded: string;
    try {
      const data = await this.host.app().vault.readBinary(file);
      const mime = sniffImage(data);
      if (!mime) throw new Error("not an image");
      loaded = toDataUri(mime, data);
    } catch {
      throw new Error(t("ui.map_chat_image_unreadable"));
    }
    if (signal.aborted) throw new Error(t("ui.ai_task_cancelled"));
    return fitImageForInput(loaded, limits, signal);
  }
}
