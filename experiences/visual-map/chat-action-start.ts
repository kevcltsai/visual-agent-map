import { skipped, type ChatOutcome } from "./chat-action-writer";
import { t } from "../../i18n";
import { type MapDocument } from "../../map-model";
import { type TopicAppearanceChange } from "../../repository";
import { MapChatPanel } from "./map-chat";
import { type MapChatAction } from "../../core/steps/map-chat/step";
import { type ChatRoundWork } from "./map-chat-chain-run";
import { isAiCard, type PromptBatchState, type PromptOutcome } from "./prompt-run";
import { newChatImageBatch, type ChatImageBatch } from "./chat-image-finder";
import type { MapSession } from "./session/map-session";
import type { RunAvailability } from "./run-availability";
import type { ChatHighlight } from "./chat-highlight";
import type { ChatExpander } from "./chat-expand";
import type { ChatCombine } from "./chat-combine";
import type { ChatImagesStart } from "./chat-images-start";
import type { ChatResearchRun } from "./chat-research-run";

/** The last count of a Run All / Run Card round: only the classes that happened; "done" is changed + no-change only. */
export function livingRunSummary(outcome: PromptOutcome): string {
  const parts = [
    outcome.done &&
      (outcome.noChange
        ? t("ui.ai_run_summary_done_0_1", outcome.done, outcome.noChange)
        : t("ui.ai_run_summary_done_0", outcome.done)),
    outcome.failed && t("ui.ai_run_summary_failed_0", outcome.failed),
    outcome.blocked && t("ui.ai_run_summary_blocked_0", outcome.blocked),
    outcome.cancelled && t("ui.ai_run_summary_cancelled_0", outcome.cancelled),
    outcome.skipped && t("ui.ai_run_summary_skipped_0", outcome.skipped),
    outcome.reused && t("ui.ai_run_summary_reused_0", outcome.reused)
  ].filter((part): part is string => !!part);
  if (!parts.length) return "";
  const list = parts.join(t("ui.ai_run_summary_separator"));
  return t(outcome.stopped ? "ui.ai_run_summary_stopped_0" : "ui.ai_run_summary_finished_0", list);
}

/** What starting a chat reply's card actions needs from the map view. */
export interface ChatActionStartHost {
  session(): MapSession;
  runAvailability(): RunAvailability;
  chatHighlight(): ChatHighlight;
  chatImageStart(): ChatImagesStart;
  chatResearch(): ChatResearchRun;
  chatExpander(): ChatExpander;
  chatCombine(): ChatCombine;
  chat(): MapChatPanel | null;
  notesLoading(): boolean;
  presentation(): object | null;
  runLivingBatch(requested?: readonly string[], stop?: AbortSignal): Promise<PromptBatchState["outcome"]>;
  canSelectTopics(): boolean;
}

/** Selecting cards, and the run actions of a chat reply that start the map's own tasks. */
export class ChatActionStart {
  constructor(private readonly host: ChatActionStartHost) {}
  private get map(): MapDocument | null {
    return this.host.session().map;
  }
  private get runAvailability(): RunAvailability {
    return this.host.runAvailability();
  }
  private get chatHighlight(): ChatHighlight {
    return this.host.chatHighlight();
  }
  private get chat(): MapChatPanel | null {
    return this.host.chat();
  }
  private get chatExpander(): ChatExpander {
    return this.host.chatExpander();
  }
  private get chatImageStart(): ChatImagesStart {
    return this.host.chatImageStart();
  }
  private get chatResearch(): ChatResearchRun {
    return this.host.chatResearch();
  }
  private get chatCombine(): ChatCombine {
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
    // AI lock: the actions that write into their target cards are a tool error when every target is locked (mixed targets
    // skip the locked ones further on); integrating several cards writes a new topic only.
    const lockedOnly = async (ids: string[]): Promise<boolean> => {
      if (!ids.length) return false;
      const fresh = await this.runAvailability.freshNotesOf(ids);
      return ids.every(id => !!this.runAvailability.aiLockReason("write", [id], fresh));
    };
    const writesTargets =
      action.action === "research_standard" || action.action === "expand" || action.action === "find_images";
    const lockIds = targets.length ? targets : this.chatHighlight.chatTargetIds(selection.ids);
    if ((writesTargets || (action.action === "synthesize" && lockIds.length === 1)) && (await lockedOnly(lockIds)))
      return skipped("ui.ai_locked_notice");
    switch (action.action) {
      case "run_living_card":
      case "run_living_all":
        return this.runLiving(map, action, targets, work);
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
          continuation
        );
    }
  }
  /** The chat's "run card" and "run all" actions: the same planner and confirmation as the buttons. */
  private async runLiving(
    map: MapDocument,
    action: Extract<MapChatAction, { kind: "run_map_action" }>,
    targets: string[],
    work: ChatRoundWork | undefined
  ): Promise<ChatOutcome> {
    if (work?.controller.signal.aborted) return skipped("ui.map_chat_skip_stopped");
    if (this.runAvailability.promptRunning()) return skipped("ui.prompt_run_already");
    if (this.host.notesLoading() || this.runAvailability.bookLock().ai || this.host.presentation())
      return skipped("ui.map_chat_skip_unavailable");
    const fresh = await this.runAvailability.freshNotesOf(
      action.action === "run_living_all" ? map.nodes.map(node => node.id) : targets
    );
    if (this.map?.id !== map.id || work?.controller.signal.aborted) return skipped("ui.map_chat_skip_map_changed");
    const ids = action.action === "run_living_all" ? [...fresh.keys()] : targets;
    if (
      action.action === "run_living_card" &&
      (ids.length !== action.nodeIds.length || ids.some(id => !isAiCard(fresh.get(id))))
    )
      return skipped("ui.map_chat_skip_unavailable");
    if (action.action === "run_living_card" && ids.some(id => fresh.get(id)?.aiLocked))
      return skipped("ui.ai_locked_notice");
    if (!ids.some(id => isAiCard(fresh.get(id)) && !fresh.get(id)?.aiLocked)) return skipped("ui.prompt_run_nothing");
    // Formal Run Card / Run All use the identical planner and per-model usage confirmation.
    if (this.runAvailability.promptRunning()) return skipped("ui.prompt_run_already");
    const outcome = await this.host.runLivingBatch(
      action.action === "run_living_all" ? undefined : ids,
      work?.controller.signal
    );
    if (!outcome || outcome.stopped) return skipped("ui.map_chat_skip_stopped");
    if (outcome.failed || outcome.blocked) return { status: "failed", reason: livingRunSummary(outcome) };
    if (outcome.done) return { status: "done" };
    // Every card was already current: nothing ran, so it is not "done".
    return skipped(outcome.reused ? "ui.map_chat_skip_living_current" : "ui.prompt_run_nothing");
  }
}
