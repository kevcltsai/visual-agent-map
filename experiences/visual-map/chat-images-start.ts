import type { ChatView } from "./chat-view";
import { skipped, type ChatOutcome } from "./chat-action-writer";
import { type MapDocument } from "../../map-model";
import { type ChatRoundWork } from "./map-chat-chain-run";
import { newChatImageBatch, type ChatImageBatch } from "./chat-image-finder";
import type { MapSession } from "./session/map-session";
import type { ChatTurnState } from "./chat-turn-state";
import type { ChatImageFinder } from "./chat-image-finder";

/** What starting a picture search from the chat needs from the map view. */
export interface ChatImagesStartHost {
  session(): MapSession;
  chatTurn(): ChatTurnState;
  chat(): ChatView | null;
  chatImageFinder(): Pick<ChatImageFinder, "find" | "findCanvas">;
}

/** Starts the picture searches the map chat asks for. */
export class ChatImagesStart {
  constructor(private readonly host: ChatImagesStartHost) {}
  private get map(): MapDocument | null {
    return this.host.session().map;
  }
  private get chatTurn(): ChatTurnState {
    return this.host.chatTurn();
  }
  /** The conversation has started research or read the map's sources. */
  private get readsUntrusted(): boolean {
    return this.chatTurn.chatStartedResearch || this.chatTurn.chatReadsSources;
  }
  private get chat(): ChatView | null {
    return this.host.chat();
  }
  private get chatImageFinder(): ReturnType<ChatImagesStartHost["chatImageFinder"]> {
    return this.host.chatImageFinder();
  }
  /**
   * find_images: the cards and the search words come from the chat; {@link ChatImageFinder} runs the searches and puts the
   * pictures in (the note write is in ChatImageWrites.placeNow). The outcome is "done" once the searches
   * are set up; their blocks change later.
   */
  async chatFindImages(
    direction: string,
    targets: string[],
    batch: ChatImageBatch,
    /** A continuation round of the chat: it reads researched web text like a research conversation. */
    continuation: boolean,
    /** The user's message: what it names is what the picture must show. */
    message: string
  ): Promise<ChatOutcome> {
    const map = this.map;
    const chat = this.chat;
    if (!map || !chat) return skipped("ui.map_chat_skip_map_changed");
    const wanted = targets;
    if (!wanted.length) return skipped("ui.map_chat_skip_images_one_card");
    const readsResearch = this.readsUntrusted || continuation;
    // Once the chat has read text of others, a button's sentence may carry it: only what the user typed goes online.
    const said = readsResearch ? this.chatTurn.ownWords(message) : message;
    const found = await this.chatImageFinder.find(map, chat, wanted, direction, readsResearch, batch, said);
    if ("skipped" in found) return skipped(found.skipped);
    if ("failed" in found) return { status: "failed", reason: found.failed };
    return { status: "done", images: found.blocks };
  }
  /**
   * place_image: searches like find_images, but the picture goes on the canvas as an annotated image. The outcome is "done" once the
   * search is set up; the image arrives later (see ChatImageWrites.writeCanvas), and `work.canvasImage` settles with its id.
   */
  async chatPlaceCanvasImage(
    direction: string,
    work?: ChatRoundWork,
    request: string = direction
  ): Promise<ChatOutcome> {
    const map = this.map;
    const chat = this.chat;
    if (!map || !chat) return skipped("ui.map_chat_skip_map_changed");
    const found = await this.chatImageFinder.findCanvas(
      map,
      chat,
      direction,
      newChatImageBatch(),
      work?.controller.signal,
      this.readsUntrusted ? this.chatTurn.ownWords(request) : request
    );
    if ("skipped" in found) return skipped(found.skipped);
    if ("failed" in found) return { status: "failed", reason: found.failed };
    if (work) work.canvasImage = found.placed;
    return { status: "done", images: [found.block] };
  }
}
