import { movedPaths } from "../../core/moved-paths";
import { subtreeStats } from "./subtree-plan";
import type { ChatView } from "./chat-view";
import { Notice } from "obsidian";
import { t } from "../../i18n";
import { defaultOutputLanguage, existingNoteLanguage } from "../../core/content-language";
import { chatSynthesisOptions } from "./topic-integration";
import { resolveMapTextLanguage, synthesisDefaultName } from "./map-text-language";
import { skipped, type ChatOutcome } from "./chat-action-writer";
import { sanitizeModelTitle } from "../../core/title-safety";
import { type MapDocument, type MapNode } from "../../map-model";
import { type Note, isPlaceholder, type TopicAppearanceChange } from "../../repository";
import { type MapChatAction } from "../../core/steps/map-chat/step";
import { type ChatRoundWork } from "./map-chat-chain-run";
import { hasMergeContent } from "./merge-topics";
import { TaskOptions, type SynthesisObserver } from "./modals";
import type VisualAgentMapPlugin from "../../main";
import type { MapSession } from "./session/map-session";
import type { ChatTurnState } from "./chat-turn-state";
import type { RunAvailability } from "./run-availability";
import type { CardTaskContext } from "./card-task-context";
import type { ChatHighlight } from "./chat-highlight";
import type { ChatExpander } from "./chat-expand";
import type { SelectionSynthesisRun } from "./selection-synthesis";
import type { CardRuns } from "./card-runs";
import type { MergeFlow } from "./merge-flow";

/** The end of the round's work, once its reply is undone, ends the integration it started. */
const stoppedBy = (work: ChatRoundWork | undefined): SynthesisObserver | undefined =>
  work && {
    isOpen: () => false,
    accepted: cancel => work.controller.signal.addEventListener("abort", cancel, { once: true })
  };

/** What integrating or merging from the chat needs from the map view. */
export interface ChatCombineHost {
  plugin(): Pick<VisualAgentMapPlugin, "mutate" | "repo" | "settings" | "topicRuns">;
  session(): MapSession;
  chatTurn(): ChatTurnState;
  runAvailability(): Pick<RunAvailability, "chatChoice" | "freshNotes" | "mergeLockReason">;
  cards(): Pick<
    CardTaskContext,
    "basisNodes" | "isFinalQuestionId" | "outputLanguageMemory" | "readMapSourceGroups" | "subtreePlanNodes"
  >;
  cardRuns(): Pick<CardRuns, "holds">;
  chatHighlight(): Pick<ChatHighlight, "chatSelect" | "chatTargetIds">;
  selectionSynthesis(): Pick<SelectionSynthesisRun, "startSelectionSynthesis">;
  mergeFlow(): Pick<MergeFlow, "mergeCheck" | "mergeDrafts" | "mergeSelected" | "startMergeDraft">;
  chatExpander(): Pick<ChatExpander, "launchChatTask">;
  chat(): ChatView | null;
  closed(): boolean;
  owner(): object;
  startSynthesis(
    node: MapNode,
    options: TaskOptions,
    direction: string,
    failed: (message: string) => void,
    accepted: () => void,
    observer?: SynthesisObserver
  ): Promise<void>;
}

/** The map chat's integrate and merge actions. */
export class ChatCombine {
  constructor(private readonly host: ChatCombineHost) {}
  private get map(): MapDocument | null {
    return this.host.session().map;
  }
  private get path(): string {
    return this.host.session().path;
  }
  private get notes(): Map<string, Note> {
    return this.host.session().notes;
  }
  private get cardContext(): ReturnType<ChatCombineHost["cards"]> {
    return this.host.cards();
  }
  private get plugin(): ReturnType<ChatCombineHost["plugin"]> {
    return this.host.plugin();
  }
  private get chatTurn(): ChatTurnState {
    return this.host.chatTurn();
  }
  private get runAvailability(): ReturnType<ChatCombineHost["runAvailability"]> {
    return this.host.runAvailability();
  }
  private get chatHighlight(): ReturnType<ChatCombineHost["chatHighlight"]> {
    return this.host.chatHighlight();
  }
  private get chat(): ChatView | null {
    return this.host.chat();
  }
  private get closed(): boolean {
    return this.host.closed();
  }
  private get cardRuns(): ReturnType<ChatCombineHost["cardRuns"]> {
    return this.host.cardRuns();
  }
  private get selectionSynthesis(): ReturnType<ChatCombineHost["selectionSynthesis"]> {
    return this.host.selectionSynthesis();
  }
  private get mergeFlow(): ReturnType<ChatCombineHost["mergeFlow"]> {
    return this.host.mergeFlow();
  }
  private get chatExpander(): ReturnType<ChatCombineHost["chatExpander"]> {
    return this.host.chatExpander();
  }
  /**
   * Integration from the chat, without a dialog: the user's message is the direction and the draft step starts at once (the
   * suggested-directions step is skipped), with the options the dialog would have handed over unchanged. One card: its subtopics
   * are integrated into it (`startSynthesis`, written into that card). Two or more: they are integrated into a new topic, as
   * the selection integration does (`startSelectionSynthesis`). Resolves when the provider has accepted the request (started),
   * or the start failed or was skipped; what happens after that is the task's own (badge, status bar, Notice, undo notice).
   */
  private async chatSynthesize(ids: string[], message: string, work: ChatRoundWork | undefined): Promise<ChatOutcome> {
    const map = this.map;
    if (!map) return skipped("ui.map_chat_skip_map_changed");
    const nodes = ids
      .filter((id, index) => ids.indexOf(id) === index)
      .map(id => map.nodes.find(node => node.id === id))
      .filter((node): node is MapNode => !!node);
    if (!nodes.length) return skipped("ui.map_chat_skip_unavailable");
    const settings = this.plugin.settings;
    const remembered = this.cardContext.outputLanguageMemory().outputLanguage;
    const runOnce = this.host.runAvailability().chatChoice();
    // The same sources as a research this turn starts: the map's own plus what this turn attached (taken now, before any wait).
    const turnGroups = this.chatTurn.chatTurnReferences;
    const without = this.chatTurn.notesRefused ? { ownNotes: false } : {};
    const onAnswer = this.tellAnswer();
    if (nodes.length === 1) {
      const node = nodes[0];
      if (!this.cardContext.basisNodes(node.id).length) return skipped("ui.map_chat_skip_no_children");
      if (this.cardRuns.holds(node, "synthesize")) return skipped("ui.map_chat_skip_synthesis_busy");
      const note = await this.plugin.repo.readNote(node.path, map);
      const options = chatSynthesisOptions({
        outputLanguage: defaultOutputLanguage(
          settings.language,
          note.title,
          existingNoteLanguage(note),
          remembered,
          map.title
        ),
        referenceGroups: [
          ...(await this.cardContext.readMapSourceGroups(new AbortController().signal, {
            cards: nodes.map(item => item.id),
            ...without
          })),
          ...turnGroups
        ]
      });
      // The card's AI menu asks before it starts; the chat was told to start, so it says what is missing.
      const bare = subtreeStats(this.cardContext.subtreePlanNodes(), node.id).directUnresearchedLeaves;
      const outcome = await this.chatExpander.launchChatTask(runOnce.model, (failed, accepted) =>
        this.host.startSynthesis(
          node,
          { ...options, runOnce, onAnswer, ...(work ? { signal: work.controller.signal } : {}) },
          message,
          failed,
          accepted,
          stoppedBy(work)
        )
      );
      return outcome.status === "done" && bare
        ? { ...outcome, note: t("ui.map_chat_synthesize_bare_0", bare) }
        : outcome;
    }
    const synthesisState = this.plugin.topicRuns.synthesis.syntheses(this.host.owner());
    const waiting = movedPaths.same(synthesisState.selection?.mapPath, this.path) ? synthesisState.selection : null;
    if (synthesisState.selectionStarting || (waiting && waiting.state !== "failed" && waiting.state !== "cancelled"))
      return skipped("ui.map_chat_skip_synthesis_busy");
    const names = nodes.map(node => this.notes.get(node.id)?.title ?? node.path);
    const options = chatSynthesisOptions({
      outputLanguage: defaultOutputLanguage(settings.language, "", undefined, remembered),
      synthesisTitle: synthesisDefaultName(resolveMapTextLanguage(map, settings.language), names),
      referenceGroups: [
        ...(await this.cardContext.readMapSourceGroups(new AbortController().signal, {
          cards: nodes.map(item => item.id),
          ...without
        })),
        ...turnGroups
      ]
    });
    // The run lives on the selection bar, so the sources are the selection while it runs.
    this.chatHighlight.chatSelect(nodes.map(node => node.id));
    return this.chatExpander.launchChatTask(runOnce.model, (failed, accepted) =>
      this.selectionSynthesis.startSelectionSynthesis(
        nodes,
        { ...options, runOnce, onAnswer, ...(work ? { signal: work.controller.signal } : {}) },
        message,
        failed,
        accepted,
        stoppedBy(work)
      )
    );
  }
  /**
   * Tells what a check among the user's words came to. The integration ends after the reply that started it: the answer goes under that
   * reply while it is still the last one, else into a notice.
   */
  private tellAnswer(): (text: string) => void {
    const chat = this.chat;
    const turns = chat?.transcript().length ?? 0;
    const record = this.chatTurn.chatLastRecord;
    return text => {
      if (!chat || this.chat !== chat || this.closed || chat.transcript().length !== turns) {
        new Notice(text);
        return;
      }
      chat.appendLines([{ status: "done", text, loud: true }]);
      record?.relines();
    };
  }
  /** The chat's "integrate" action: one card's children, or several cards, into one. */
  async synthesize(
    targets: string[],
    selection: { ids: string[] },
    message: string,
    work: ChatRoundWork | undefined
  ): Promise<ChatOutcome> {
    const ids = targets.length ? targets : this.chatHighlight.chatTargetIds(selection.ids);
    // The final question alone: the chain integrates it, and what it rests on, when its work is done (it is waited for).
    if (work && ids.length === 1 && this.cardContext.isFinalQuestionId(ids[0])) {
      if (
        !this.cardContext
          .basisNodes(ids[0])
          .some(card => this.cardContext.subtreePlanNodes().some(n => n.id === card.id && n.researched))
      )
        return skipped("ui.map_chat_skip_no_children");
      work.rollup = true;
      return { status: "done", rollup: true };
    }
    return this.chatSynthesize(ids, message, work);
  }
  /** The chat's "merge" action: the merge button's merge, under the name the user gave. */
  async merge(
    map: MapDocument,
    action: Extract<MapChatAction, { kind: "run_map_action" }>,
    targets: string[],
    selection: { ids: string[] },
    held: TopicAppearanceChange | undefined,
    work: ChatRoundWork | undefined
  ): Promise<ChatOutcome> {
    const mergeIds = targets.length ? targets : this.chatHighlight.chatTargetIds(selection.ids);
    if (!mergeIds.length) return skipped("ui.map_chat_skip_unavailable");
    this.chatHighlight.chatSelect(mergeIds);
    const title = sanitizeModelTitle(action.title).trim();
    if (!title) return skipped("ui.map_chat_skip_unavailable");
    if (this.mergeFlow.mergeDrafts.has(this.path)) return skipped("ui.map_chat_skip_merge_locked");
    const check = this.mergeFlow.mergeCheck();
    if (!check.ok) return skipped("ui.map_chat_skip_unavailable");
    // AI lock: the chat's merge is AI-initiated, so locked topics, their parents and relations refuse it.
    if (
      this.runAvailability.mergeLockReason(
        check.sources.map(source => source.id),
        check.targetId,
        await this.runAvailability.freshNotes()
      )
    )
      return skipped("ui.ai_locked_notice");
    const snapshot = {
      path: this.path,
      mapId: map.id,
      parentId: check.parentId,
      targetId: check.targetId,
      sources: check.sources.map(source => ({ id: source.id, path: source.path }))
    };
    // The same merge as the merge button, without its dialog: sources with content (Detail or a summary) are merged
    // by AI in the background under the name the user gave; only all-empty cards get the structure merge.
    const sourceNotes = await Promise.all(
      snapshot.sources.map(source => this.plugin.repo.readNote(source.path, this.map ?? undefined))
    );
    if (hasMergeContent(sourceNotes, isPlaceholder)) {
      // A merge that fails its content check later says so under this reply, while the reply is still the last one.
      const mergeChat = this.chat;
      const mergeTurns = mergeChat?.transcript().length ?? 0;
      const mergeRecord = this.chatTurn.chatLastRecord;
      const stop = work?.controller.signal ?? new AbortController().signal;
      const began = await this.mergeFlow.startMergeDraft(title, snapshot, () => {}, stop, {
        stopWith: stop,
        keepTitle: true,
        ...(this.chatTurn.chatReplyStep ? { replyStep: this.chatTurn.chatReplyStep } : {}),
        ...(held ? { appearance: held } : {}),
        failedLine: text => {
          if (!mergeChat || this.chat !== mergeChat || this.closed || mergeChat.transcript().length !== mergeTurns)
            return;
          mergeChat.appendLines([{ status: "failed", text, loud: true }]);
          mergeRecord?.relines();
        }
      });
      return began ? { status: "done" } : skipped("ui.map_chat_skip_unavailable");
    }
    await this.plugin.mutate(() => this.mergeFlow.mergeSelected(title, snapshot, undefined, held));
    return { status: "done" };
  }
}
