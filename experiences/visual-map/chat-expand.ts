import { errorMessage } from "../../core/error-message";
import { defaultOutputLanguage, existingNoteLanguage } from "../../core/content-language";
import { skipped, type ChatOutcome, chatFailureReason } from "./chat-action-writer";
import { t } from "../../i18n";
import { Notice } from "obsidian";
import { type ReferenceGroup } from "../../ai/reference-materials";
import { type MapDocument, type MapNode } from "../../map-model";
import { DEFAULT_OUTLINE_PRESET_ID } from "../../ai/prompt-presets";
import { errorNotice } from "./note-style-picker";
import { MapChatPanel, expandFailureLine } from "./map-chat";
import { expandBasisOf, type MapChatBasis } from "../../core/map-chat-basis";
import { type MapChatAction } from "../../core/steps/map-chat/step";
import { type ChatExpandOutcome, type ChatRoundWork } from "./map-chat-chain-run";
import { OUTLINE_NODE_LIMIT } from "./outline-import";
import type { ResearchSteer } from "../../ai/research-observer";
import { outlineProposals, proposalOutline } from "./modals";
import type VisualAgentMapPlugin from "../../main";
import type { MapSession } from "./session/map-session";
import type { ChatTurnState } from "./chat-turn-state";
import type { RunAvailability } from "./run-availability";
import type { CardTaskContext } from "./card-task-context";
import type { ChatHighlight } from "./chat-highlight";
import type { OutlineAiDraft } from "./outline-ai-draft";

/** A chat expand that produced this many headings (root included) or more tells the user it came close to the ceiling (OUTLINE_NODE_LIMIT). */
const EXPAND_NEAR_LIMIT = 90;

/** What expanding a card from a chat needs from the map view. */
export interface ChatExpanderHost {
  plugin(): VisualAgentMapPlugin;
  session(): MapSession;
  chatTurn(): ChatTurnState;
  runAvailability(): RunAvailability;
  cards(): CardTaskContext;
  outlineAi(): OutlineAiDraft;
  chatHighlight(): ChatHighlight;
  chat(): MapChatPanel | null;
  closed(): boolean;
  render(): void;
}

/** Adds subtopics to a card for the map chat, the topic chat and a new card, and starts a chat task behind the usage notice. */
export class ChatExpander {
  constructor(private readonly host: ChatExpanderHost) {}
  private get map(): MapDocument | null {
    return this.host.session().map;
  }
  private get cardContext(): CardTaskContext {
    return this.host.cards();
  }
  private get plugin(): VisualAgentMapPlugin {
    return this.host.plugin();
  }
  private get chatTurn(): ChatTurnState {
    return this.host.chatTurn();
  }
  private get runAvailability(): RunAvailability {
    return this.host.runAvailability();
  }
  private get outlineAi(): OutlineAiDraft {
    return this.host.outlineAi();
  }
  private get chatHighlight(): ChatHighlight {
    return this.host.chatHighlight();
  }
  private get chat(): MapChatPanel | null {
    return this.host.chat();
  }
  private get closed(): boolean {
    return this.host.closed();
  }
  /**
   * Expand from the chat: the multi-level outline expansion (the same generator and the same writer as the expansion),
   * with as many topics as the content needs, every topic accepted and no review window. The new topics are
   * written without a research (`research-mode: local`, no task text); only the outline generation may search the web (the AI decides). Like the dialog's run, the card shows running and Stop
   * while the outline is generated.
   */
  async chatExpand(
    parent: MapNode,
    direction: string,
    signal?: AbortSignal,
    steer?: ResearchSteer,
    /** What the map chat's turn attached; they join the map's sources in the outline request (the topic chat sends none). */
    turnGroups: ReferenceGroup[] = []
  ): Promise<ChatExpandOutcome> {
    // A batch that is still reading its sources has marked the parent but not registered yet.
    if (this.plugin.expansionCoordinator.isRunning(parent.path) || this.plugin.quickExpandPending.has(parent.path)) {
      new Notice(t("ui.ai_running_ai"));
      return { status: "failed", reason: t("ui.ai_running_ai") };
    }
    if (signal?.aborted) return { status: "stopped" };
    // The topic runs own the busy mark: refused when the topic has a run, and waiting integrations wake on release.
    const run = this.plugin.topicRuns.begin(parent.path, "proposeChildren");
    if (!run) {
      new Notice(t("ui.ai_running_ai"));
      return { status: "failed", reason: t("ui.ai_running_ai") };
    }
    const controller = new AbortController();
    // Stop on a continuation reaches the expansion it started.
    const stopWithOwner = (): void => controller.abort();
    signal?.addEventListener("abort", stopWithOwner, { once: true });
    run.signal.addEventListener("abort", stopWithOwner, { once: true });
    this.plugin.quickExpandPending.add(parent.path);
    this.plugin.topicRuns.registerTask(parent.path, controller);
    this.host.render();
    try {
      const note = await this.plugin.repo.readNote(parent.path, this.map ?? undefined);
      if (note.aiLocked) {
        new Notice(t("ui.ai_locked_notice"));
        return { status: "failed", reason: t("ui.ai_locked_notice") };
      }
      const outline = this.outlineAi.quickOutline(parent);
      const generated = await outline.generate(
        {
          presetId: DEFAULT_OUTLINE_PRESET_ID,
          requirements: direction,
          language: defaultOutputLanguage(
            this.plugin.settings.language,
            note.title,
            existingNoteLanguage(note),
            this.cardContext.outputLanguageMemory().outputLanguage,
            this.map?.title
          ),
          byContent: true,
          ...(turnGroups.length ? { chatSources: turnGroups } : {})
        },
        controller.signal,
        steer
      );
      if (controller.signal.aborted || this.closed) return { status: "stopped" };
      const items = outlineProposals(generated);
      if (!items.length) {
        new Notice(t("ui.ai_does_not_recommend_decomposition_or_did_not_propose_3_to"));
        return { status: "failed", reason: t("ui.ai_does_not_recommend_decomposition_or_did_not_propose_3_to") };
      }
      if (generated.length >= EXPAND_NEAR_LIMIT) new Notice(t("ui.expand_near_limit", OUTLINE_NODE_LIMIT));
      // The parent may have been removed while the AI worked; the writer then refuses and says so.
      await outline.create(proposalOutline(items), {
        researchMode: "local",
        researchDepth: "normal",
        visualMode: "off",
        outputLanguage: defaultOutputLanguage(
          this.plugin.settings.language,
          note.title,
          existingNoteLanguage(note),
          this.cardContext.outputLanguageMemory().outputLanguage,
          this.map?.title
        )
      });
      return { status: "succeeded", titles: items.map(item => item.title) };
    } catch (error) {
      if (controller.signal.aborted) return { status: "stopped" };
      new Notice(this.plugin.recordFailure(t("log.ai_split_failed"), error));
      return { status: "failed", reason: errorMessage(error) };
    } finally {
      signal?.removeEventListener("abort", stopWithOwner);
      this.plugin.topicRuns.releaseTask(parent.path, controller);
      this.plugin.quickExpandPending.delete(parent.path);
      run.release();
      if (!this.closed) this.host.render();
    }
  }
  /**
   * Starts a task for the chat after its model's usage notice. The outcome is "done" once the provider accepted the request, and
   * "failed" when it said no before that (a failure after that is the task's own Notice); a declined notice is a skip.
   */
  launchChatTask(
    model: string,
    start: (failed: (message: string) => void, accepted: () => void) => Promise<void>
  ): Promise<ChatOutcome> {
    return new Promise<ChatOutcome>(resolve => {
      let settled = false;
      const settle = (outcome: ChatOutcome): void => {
        if (settled) return;
        settled = true;
        resolve(outcome);
      };
      void this.plugin
        .confirmAiUsage(model, async () => {
          await start(
            message => {
              if (settled) new Notice(message);
              else settle({ status: "failed", reason: message });
            },
            () => settle({ status: "done" })
          );
        })
        .then(
          () => settle(skipped("ui.map_chat_skip_not_started")),
          error => settle({ status: "failed", reason: errorMessage(error) })
        );
    });
  }
  /** The chat's "expand" action: subtopics for each target card, without the review window. */
  async expandFromChat(
    map: MapDocument,
    action: Extract<MapChatAction, { kind: "run_map_action" }>,
    targets: string[],
    selection: { ids: string[] },
    work: ChatRoundWork | undefined
  ): Promise<ChatOutcome> {
    const known = (ids: string[]): string[] => ids.filter(id => this.map?.nodes.some(node => node.id === id));
    const ids = targets.length ? targets : this.chatHighlight.chatTargetIds(selection.ids);
    const parents = known(ids)
      .map(id => this.map?.nodes.find(node => node.id === id))
      .filter((node): node is MapNode => !!node && !this.runAvailability.aiLockReason("addChild", [node.id]));
    if (!parents.length) return skipped("ui.map_chat_skip_unavailable");
    // The chat request is the confirmation of the changes, not of the AI call: each parent asks for its own model's
    // usage notice first, like the expand button. The subtopics are then added without the review window.
    const infos = await Promise.all(
      parents.map(async parent => ({
        parent,
        note: await this.plugin.repo.readNote(parent.path, this.map ?? undefined)
      }))
    );
    const expandChat = this.chat;
    const expandTurns = expandChat?.transcript().length ?? 0;
    const expandRecord = this.chatTurn.chatLastRecord;
    // The same sources as a research this turn starts: the map's own (read by the outline request) plus this turn's attachments.
    const expandGroups = this.chatTurn.chatTurnReferences;
    const cards = infos.map(({ parent, note }) => ({
      id: parent.id,
      title: note.title,
      hasNote: !!note.detail.trim(),
      existingChildren: map.nodes.filter(node => node.parentId === parent.id).length
    }));
    const allBasis = expandBasisOf(cards);
    // The basis counts only the expansions that did not fail: a failure takes its card out of it.
    let liveBasis: MapChatBasis | null = allBasis;
    const failedIds = new Set<string>();
    for (const { parent, note } of infos) {
      const done = new Promise<ChatExpandOutcome>(resolve => {
        Promise.resolve(
          this.plugin.confirmAiUsage(this.runAvailability.treeModelIdFor(note), async () => {
            if (work?.controller.signal.aborted) {
              resolve({ status: "stopped" });
              return;
            }
            const outcome = (await this.chatExpand(
              parent,
              action.direction,
              work?.controller.signal,
              undefined,
              expandGroups
            )) ?? {
              status: "succeeded" as const,
              titles: []
            };
            resolve(outcome);
          })
        ).then(
          went => {
            // Declined or not ready: nothing started (a started run has already told its own outcome).
            if (!went) resolve({ status: "failed", reason: t("ui.map_chat_skip_not_started") });
          },
          error => {
            errorNotice(error);
            resolve({ status: "failed", reason: chatFailureReason(error) });
          }
        );
      }).then(outcome => {
        // A failure of an expansion that started with this reply is a result line of it, like the search count of research.
        // The basis is judged by the expansions that did not fail; with none left the failure replaces the start line.
        if (
          outcome.status === "failed" &&
          expandChat &&
          this.chat === expandChat &&
          !this.closed &&
          expandChat.transcript().length === expandTurns
        ) {
          failedIds.add(parent.id);
          if (liveBasis)
            liveBasis = expandChat.settleExpandFailure(
              liveBasis,
              expandBasisOf(cards.filter(card => !failedIds.has(card.id))),
              expandFailureLine(note.title, outcome.reason)
            );
          else expandChat.appendLines([expandFailureLine(note.title, outcome.reason)]);
          // The record keeps the turn's lines as they are on screen now (a restore shows the same).
          expandRecord?.relines();
        }
        return outcome;
      });
      work?.expand.push({ id: parent.id, title: note.title, path: parent.path, done });
    }
    return { status: "done", ...(allBasis ? { basis: allBasis } : {}) };
  }
}
