import type { ChatView } from "./chat-view";
import { skipped, type ChatOutcome } from "./chat-action-writer";
import { type MapDocument } from "../../map-model";
import { type TopicAppearanceChange } from "../../repository";
import { type MapChatAction } from "../../core/steps/map-chat/step";
import { type ChatRoundWork } from "./map-chat-chain-run";
import { newChatImageBatch, type ChatImageBatch } from "./chat-image-finder";
import type { MapSession } from "./session/map-session";
import type { RunAvailability } from "./run-availability";
import type { ChatHighlight } from "./chat-highlight";
import type { ChatExpander } from "./chat-expand";
import type { ChatCombine } from "./chat-combine";
import type { ChatCoverFinder } from "./chat-cover-finder";
import type { ChatImagesStart } from "./chat-images-start";
import type { ChatResearchRun } from "./chat-research-run";

/** What starting a chat reply's card actions needs from the map view. */
export interface ChatActionStartHost {
  session(): MapSession;
  runAvailability(): Pick<RunAvailability, "aiLockReason" | "freshNotesOf">;
  chatHighlight(): Pick<ChatHighlight, "chatSelect" | "chatTargetIds">;
  chatImageStart(): Pick<ChatImagesStart, "chatFindImages">;
  chatCovers(): Pick<ChatCoverFinder, "start">;
  chatResearch(): Pick<ChatResearchRun, "research">;
  chatExpander(): Pick<ChatExpander, "expandFromChat">;
  chatCombine(): Pick<ChatCombine, "merge" | "synthesize">;
  chat(): ChatView | null;
  notesLoading(): boolean;
  presentation(): object | null;
  canSelectTopics(): boolean;
  /** The card stands on a tab (a tab is not researched and changes no tree). */
  onTab(id: string): boolean;
}

/** Selecting cards, and the run actions of a chat reply that start the map's own tasks. */
export class ChatActionStart {
  constructor(private readonly host: ChatActionStartHost) {}
  private get map(): MapDocument | null {
    return this.host.session().map;
  }
  private get runAvailability(): ReturnType<ChatActionStartHost["runAvailability"]> {
    return this.host.runAvailability();
  }
  private get chatHighlight(): ReturnType<ChatActionStartHost["chatHighlight"]> {
    return this.host.chatHighlight();
  }
  private get chat(): ChatView | null {
    return this.host.chat();
  }
  private get chatExpander(): ReturnType<ChatActionStartHost["chatExpander"]> {
    return this.host.chatExpander();
  }
  private get chatImageStart(): ReturnType<ChatActionStartHost["chatImageStart"]> {
    return this.host.chatImageStart();
  }
  private get chatResearch(): ReturnType<ChatActionStartHost["chatResearch"]> {
    return this.host.chatResearch();
  }
  private get chatCombine(): ReturnType<ChatActionStartHost["chatCombine"]> {
    return this.host.chatCombine();
  }
  /** Selecting cards, and the run actions that start the map's own tasks; both after every write, outside a mutate. */
  async runChatSelection(
    action: Extract<MapChatAction, { kind: "select_topics" | "run_map_action" }>,
    /** The user's message: the direction of an integration. */
    message = "",
    /** What the later actions of this reply have started so far. */
    batch: ChatImageBatch = newChatImageBatch(),
    /** The appearance the reply asked for the cards this merge takes: it goes to the merged card. */
    held?: TopicAppearanceChange,
    /** Where the research and expansions this action starts are collected, for a continuation to wait for. */
    work?: ChatRoundWork,
    /** An automatic continuation round: a picture search reads researched text and ignores the model's direction. */
    continuation = false,
    /** The cards selected when the message was sent (none given: none); a select_topics of the reply replaces them. */
    selection: { ids: string[] } = { ids: [] }
  ): Promise<ChatOutcome> {
    const map = this.map;
    if (!map) return skipped("ui.map_chat_skip_map_changed");
    const known = (ids: string[]): string[] => ids.filter(id => this.map?.nodes.some(node => node.id === id));
    if (action.kind === "select_topics") {
      if (!this.host.canSelectTopics()) return skipped("ui.map_chat_skip_unavailable");
      const ids = action.all ? map.nodes.map(node => node.id) : known(action.nodeIds);
      if (!ids.length) return skipped("ui.map_chat_skip_topic_gone");
      this.chatHighlight.chatSelect(ids);
      selection.ids = ids;
      if (work) work.selected = ids;
      return { status: "done" };
    }
    if (!this.host.canSelectTopics()) return skipped("ui.map_chat_skip_unavailable");
    const targets = known(action.nodeIds);
    if (action.nodeIds.length && !targets.length) return skipped("ui.map_chat_skip_topic_gone");
    // Which cards it comes to, and which stay as they are, is its own matter: a map with one locked card or a tab still gets covers.
    if (action.action === "find_covers")
      return this.host
        .chatCovers()
        .start({ ...action, nodeIds: targets }, this.chatHighlight.chatTargetIds(selection.ids), continuation);
    const acted = targets.length ? targets : this.chatHighlight.chatTargetIds(selection.ids);
    if (acted.some(id => this.host.onTab(id))) return skipped("ui.map_chat_skip_plain_tab");
    // AI lock: the actions that write into their target cards are a tool error when every target is locked (mixed targets
    // skip the locked ones further on); integrating several cards writes a new topic only.
    const lockedOnly = async (ids: string[]): Promise<boolean> => {
      if (!ids.length) return false;
      const fresh = await this.runAvailability.freshNotesOf(ids);
      return ids.every(id => !!this.runAvailability.aiLockReason("write", [id], fresh));
    };
    const writesTargets =
      action.action === "research_standard" || action.action === "expand" || action.action === "find_images";
    if ((writesTargets || (action.action === "synthesize" && acted.length === 1)) && (await lockedOnly(acted)))
      return skipped("ui.ai_locked_notice");
    switch (action.action) {
      case "research_standard": {
        // A picture book was asked for: this turn builds the outline only; the sources are looked up when the book is written.
        if (this.chat?.bookOutline) return skipped("ui.map_chat_skip_book_outline");
        return this.chatResearch.research(action, targets, selection, message, work, continuation);
      }
      case "expand":
        return this.chatExpander.expandFromChat(map, action, targets, selection, work);
      case "synthesize":
        return this.chatCombine.synthesize(targets, selection, message, work);
      case "merge":
        return this.chatCombine.merge(map, action, targets, selection, held, work);
      case "find_images":
        return this.chatImageStart.chatFindImages(
          action.direction,
          targets.length ? targets : this.chatHighlight.chatTargetIds(selection.ids),
          batch,
          continuation,
          message
        );
    }
  }
}
