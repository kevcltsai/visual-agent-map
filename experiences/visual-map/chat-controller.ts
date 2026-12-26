import type { ChatView } from "./chat-view";
import { errorMessage } from "../../core/error-message";
import { prewarmMapChat } from "../../core/map-chat-service";
import { runPromptImprove, type PromptImproveResult } from "../../core/prompt-improve-service";
import { ChatPicture } from "./chat-picture";
import { ChatRecords } from "./chat-records";
import { CardTaskContext } from "./card-task-context";
import { ChatTurnState } from "./chat-turn-state";
import { TopicSelection } from "./topic-selection";
import { t } from "../../i18n";
import { plainFailure, rawErrorText } from "../../ai/plain-error";
import { PlanPreview } from "./chat-plan-overlay";
import { normalizeMapChatImageMode } from "../../repository";
import { type MapChatImages, type MapChatOrigin } from "./map-chat";
import type { ChatCoverFinder } from "./chat-cover-finder";
import { ChatImageFinder } from "./chat-image-finder";
import { MapChatConversation } from "./map-chat-conversation";
import { MapChatChainRunner, type ChatChainRun } from "./map-chat-chain-run";
import { type MapChatImageMode } from "../../core/map-chat-plan";
import type VisualAgentMapPlugin from "../../main";

/** While typing goes on the pre-start is renewed this often, well inside the idle time after which the process is killed. */
const PREWARM_EVERY_MS = 60_000;

/** What driving the map chat's turns needs from the map view. */
export interface ChatControlHost {
  plugin(): Pick<
    VisualAgentMapPlugin,
    "aiCalls" | "confirmAiUsage" | "currentModelChoice" | "knowledgeIndex" | "settings" | "usageNoticePending"
  >;
  chat(): Pick<ChatView, "draft" | "refreshAutoApply" | "settleImages"> | null;
  chatPicture(): Pick<ChatPicture, "chatImageNotice">;
  chatTurn(): ChatTurnState;
  chatLog(): Pick<ChatRecords, "session" | "newFile">;
  chatImageFinder(): Pick<ChatImageFinder, "stopAll">;
  chatCoverFinder(): Pick<ChatCoverFinder, "stopAll">;
  chatChainRunner(): MapChatChainRunner;
  mapChatConversation(): MapChatConversation;
  planPreview(): Pick<PlanPreview, "clear">;
  selection(): Pick<TopicSelection, "state">;
  cardContext(): Pick<CardTaskContext, "usageMapField">;
}

/** The map chat's turns: send, a new conversation, the abort, and the few things the window asks about them. */
export class ChatControl {
  constructor(private readonly host: ChatControlHost) {}
  private get plugin(): ReturnType<ChatControlHost["plugin"]> {
    return this.host.plugin();
  }
  private get chat(): ReturnType<ChatControlHost["chat"]> {
    return this.host.chat();
  }
  private get chatPicture(): ReturnType<ChatControlHost["chatPicture"]> {
    return this.host.chatPicture();
  }
  private get chatTurn(): ChatTurnState {
    return this.host.chatTurn();
  }
  private get chatLog(): ReturnType<ChatControlHost["chatLog"]> {
    return this.host.chatLog();
  }
  private get chatImageFinder(): ReturnType<ChatControlHost["chatImageFinder"]> {
    return this.host.chatImageFinder();
  }
  private get chatChainRunner(): MapChatChainRunner {
    return this.host.chatChainRunner();
  }
  private get mapChatConversation(): MapChatConversation {
    return this.host.mapChatConversation();
  }
  private get planPreview(): ReturnType<ChatControlHost["planPreview"]> {
    return this.host.planPreview();
  }
  private get selection(): ReturnType<ChatControlHost["selection"]> {
    return this.host.selection();
  }
  private get cardContext(): ReturnType<ChatControlHost["cardContext"]> {
    return this.host.cardContext();
  }
  /** The map chat's "Complete it": one call on the chat's current model; declining the usage notice closes it quietly (null). */
  async improveChatPrompt(draft: string, signal: AbortSignal): Promise<PromptImproveResult | null> {
    const settings = this.plugin.settings;
    const { model, reasoning } = this.plugin.currentModelChoice();
    let result: PromptImproveResult | null = null;
    await this.plugin.confirmAiUsage(model, async () => {
      result = await runPromptImprove(
        this.plugin.aiCalls,
        {
          ...this.cardContext.usageMapField(),
          draft,
          language: settings.language,
          model,
          reasoning
        },
        signal
      );
    });
    // Declined (or no AI for the model): the suggestion closes without a word.
    return result;
  }
  /** The cards the user has selected: they count as chat references without being dragged in. */
  chatSelectionIds(): string[] {
    if (this.selection.state.multiSelected.size) return [...this.selection.state.multiSelected];
    return this.selection.state.selected ? [this.selection.state.selected] : [];
  }
  /** "AI changes to a picture: show me first" or "apply at once": the chat panel's switch, remembered in the settings. */
  chatImageMode(): MapChatImageMode {
    return normalizeMapChatImageMode(this.plugin.settings.mapChatImageMode);
  }
  /** The text of a failed turn; `wrapped` when it already says that the chat failed (so a reader is not told twice). */
  chatErrorText(error: unknown): { text: string; wrapped: boolean; technical?: string } {
    const code =
      (error as { name?: unknown; code?: unknown } | null)?.name === "MapChatError"
        ? (error as { code?: unknown }).code
        : null;
    if (code === "over_budget") return { text: t("ui.map_chat_error_over_budget"), wrapped: false };
    if (code === "invalid") return { text: t("ui.map_chat_error_invalid"), wrapped: false };
    if (code === "stopped") return { text: t("ui.map_chat_stopped"), wrapped: false };
    // Plain sentences (what did not finish, what next; "not changed" only when confirmed); the raw text only under "Technical details".
    return {
      text: plainFailure(t("error.plain_chat_context"), error),
      wrapped: true,
      technical: rawErrorText(error) || errorMessage(error)
    };
  }
  /** The last pre-start; forgotten when a turn is sent, which uses the process up. */
  private prewarmed: { model: string; reasoning: string; at: number } | null = null;
  /** A message is being typed: an idle Claude CLI starts now, so sending only has to write the prompt. Makes no AI call. */
  prewarmMapChat(): void {
    // A message is matched with the cards of all maps: they are read while it is written, not once it is sent (seconds in a large vault).
    void this.plugin.knowledgeIndex?.get().catch(() => {});
    try {
      const { model, reasoning } = this.plugin.currentModelChoice();
      // Finding the CLI blocks the window for some milliseconds, so this must not run on every key.
      const last = this.prewarmed;
      if (last?.model === model && last.reasoning === reasoning && Date.now() - last.at < PREWARM_EVERY_MS) return;
      if (this.plugin.usageNoticePending(model)) return;
      this.prewarmed = { model, reasoning, at: Date.now() };
      prewarmMapChat(this.plugin.aiCalls, model, reasoning);
    } catch {
      /* Pre-starting is an optimisation: the turn starts the process itself. */
    }
  }
  /** Send was pressed: a new message starts a new piece of work, so the AI's earlier picks no longer stand in for "the selection". */
  sendNewMapChat(): void {
    this.chatTurn.aiTargets = null;
    void this.sendMapChat();
  }
  /** Sends the draft (see MapChatConversation). */
  sendMapChat(again?: MapChatOrigin, restore?: string, retryOf?: ChatChainRun): Promise<void> {
    // Send is off while the chip says the model cannot read the picture; nothing is read, sent or asked.
    if (!again && this.chatPicture.chatImageNotice()) return Promise.resolve();
    this.prewarmed = null;
    if (!again) this.chatTurn.typed(this.chat?.draft);
    return this.mapChatConversation.sendMapChat(again, restore, retryOf);
  }
  /** "New conversation" (the panel is already empty): the next send starts a new file. */
  newChatConversation(): void {
    this.chatChainRunner.interruptChain(this.chatChainRunner.current, "user_took_over");
    // The searches of the old conversation stop: a late picture is not put into a card for a conversation that is gone.
    this.abortChatImageSearches();
    this.chatTurn.resetChatResearch();
    this.chat?.refreshAutoApply();
    this.mapChatConversation.planToken++;
    this.chatLog.newFile();
  }
  settleChatImages(
    chat: ChatView,
    block: MapChatImages,
    patch: Partial<Pick<MapChatImages, "state" | "reason" | "items" | "code">>
  ): void {
    chat.settleImages(block, patch);
    const record = this.chatLog.session.images.get(block);
    record?.images(block);
    // The result line of the turn (progress, then the count) follows the blocks.
    record?.relines();
  }
  /** Closing the view or leaving the map: abort without touching the window. */
  abortMapChat(): void {
    // The continuation ends; the research and expansions it started go on (a map switch or a close is not a Stop).
    this.chatChainRunner.interruptChain(this.chatChainRunner.current, "map_changed");
    this.mapChatConversation.planToken++;
    this.planPreview.clear();
    const controller = this.mapChatConversation.controller;
    this.mapChatConversation.releaseChatTask();
    controller?.abort();
    this.mapChatConversation.dropGrown();
    this.abortChatImageSearches();
  }
  /** Every picture search the chat started stops; a result that still arrives is neither shown nor written. */
  private abortChatImageSearches(): void {
    this.chatImageFinder.stopAll();
    this.host.chatCoverFinder().stopAll();
  }
}
