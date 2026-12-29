import type { ChatView } from "./chat-view";
import { errorMessage } from "../../core/error-message";
import { defaultOutputLanguage, existingNoteLanguage } from "../../core/content-language";
import { skipped, type ChatOutcome, chatFailureReason } from "./chat-action-writer";
import { t } from "../../i18n";
import { Notice } from "obsidian";
import { type ReferenceGroup } from "../../ai/reference-materials";
import { type MapDocument, type MapNode } from "../../map-model";
import { DEFAULT_OUTLINE_PRESET_ID } from "../../ai/prompt-presets";
import { errorNotice } from "./note-style-picker";
import { isCardTaskSentence } from "./chat-card-task";
import { expandFailureLine } from "./map-chat";
import { expandBasisOf, type MapChatBasis } from "../../core/map-chat-basis";
import { type MapChatAction } from "../../core/steps/map-chat/step";
import { type ChatExpandOutcome, type ChatRoundWork } from "./map-chat-chain-run";
import { OUTLINE_NODE_LIMIT } from "./outline-import";
import type { ResearchSteer } from "../../ai/research-observer";
import { outlineProposals, proposalOutline, type RunOnceModel } from "./modals";
import type VisualAgentMapPlugin from "../../main";
import type { MapSession } from "./session/map-session";
import type { ChatTurnState } from "./chat-turn-state";
import type { RunAvailability } from "./run-availability";
import type { CardTaskContext } from "./card-task-context";
import type { ChatHighlight } from "./chat-highlight";
import type { OutlineAiDraft } from "./outline-ai-draft";
import type { Action } from "./session/map-session";
import { History } from "../../map-history";
import { expandDepth, levelsFromAction, withinLevels, type ExpandLevels } from "../../core/expand-levels";

/** A chat expand that produced this many headings (root included) or more tells the user it came close to the ceiling (OUTLINE_NODE_LIMIT). */
const EXPAND_NEAR_LIMIT = 90;

/** What expanding a card from a chat needs from the map view. */
export interface ChatExpanderHost {
  plugin(): Pick<
    VisualAgentMapPlugin,
    | "confirmAiUsage"
    | "expansionCoordinator"
    | "quickExpandPending"
    | "recordFailure"
    | "repo"
    | "settings"
    | "topicRuns"
  >;
  session(): MapSession;
  chatTurn(): ChatTurnState;
  runAvailability(): Pick<RunAvailability, "aiLockReason" | "chatChoice">;
  cards(): Pick<CardTaskContext, "outputLanguageMemory">;
  outlineAi(): Pick<OutlineAiDraft, "quickOutline">;
  chatHighlight(): Pick<ChatHighlight, "chatTargetIds">;
  chat(): ChatView | null;
  closed(): boolean;
  render(): void;
}

/** "Grow each branch of X one more level" is offered only for this many branch ends or fewer (no number is shown). */
export const EXPAND_EACH_LIMIT = 12;

/** What one "Grow each branch of X one more level" did. */
export interface ExpandEachResult {
  /** Branch ends it worked on. */
  targets: number;
  /** New cards in all. */
  added: number;
  failed: { title: string; reason: string }[];
  stopped: boolean;
  /** The undo step of all the new cards. */
  step?: Action;
}

/** Adds subtopics to a card for the map chat, the topic chat and a new card, and starts a chat task behind the usage notice. */
export class ChatExpander {
  constructor(private readonly host: ChatExpanderHost) {}
  private get map(): MapDocument | null {
    return this.host.session().map;
  }
  private get cardContext(): ReturnType<ChatExpanderHost["cards"]> {
    return this.host.cards();
  }
  private get plugin(): ReturnType<ChatExpanderHost["plugin"]> {
    return this.host.plugin();
  }
  private get chatTurn(): ChatTurnState {
    return this.host.chatTurn();
  }
  private get runAvailability(): ReturnType<ChatExpanderHost["runAvailability"]> {
    return this.host.runAvailability();
  }
  private get outlineAi(): ReturnType<ChatExpanderHost["outlineAi"]> {
    return this.host.outlineAi();
  }
  private get chatHighlight(): ReturnType<ChatExpanderHost["chatHighlight"]> {
    return this.host.chatHighlight();
  }
  private get chat(): ChatView | null {
    return this.host.chat();
  }
  private get closed(): boolean {
    return this.host.closed();
  }
  /**
   * Expand from the chat: the multi-level outline expansion (the same generator and the same writer as the expansion),
   * with as many topics as the content needs, every topic accepted and no review window. The new topics are
   * written without a research (`research-mode: local`, no task text), and the outline generation never searches the web. Like the dialog's run, the card shows running and Stop
   * while the outline is generated.
   */
  async chatExpand(
    parent: MapNode,
    direction: string,
    signal?: AbortSignal,
    steer?: ResearchSteer,
    /** What the map chat's turn attached; they join the map's sources in the outline request (the topic chat sends none). */
    turnGroups: ReferenceGroup[] = [],
    /** The model and level of the message that asked for it. */
    runOnce?: RunOnceModel,
    /**
     * `levels`: what the asker named (the map chat's field, the button); absent: the words of `direction`, else the program's
     * default (see {@link expandDepth}). `pushEntry`: takes the write's undo step (several expands made one step). `emptyIsDone`:
     * nothing to add is a quiet success (one branch end of several), not a failure with its own Notice. `noSources`: the message
     * said not to use the user's notes, so the map's sources stay out.
     */
    options: {
      levels?: ExpandLevels;
      pushEntry?: (entry: Action) => void;
      emptyIsDone?: true;
      noSources?: boolean;
    } = {}
  ): Promise<ChatExpandOutcome> {
    // The button's own sentence is no request of the user's: the content decides whether the card is split at all.
    if (isCardTaskSentence("expand", direction)) direction = "";
    // A batch that is still reading its sources has marked the parent but not registered yet.
    if (this.plugin.topicRuns.noteRuns.holds(parent.path, "expandNow")) {
      new Notice(t("ui.ai_running_ai"));
      return { status: "failed", reason: t("ui.ai_running_ai") };
    }
    if (signal?.aborted) return { status: "stopped" };
    // The topic runs own the busy mark: refused when the topic has a run, and waiting integrations wake on release.
    const run = this.plugin.topicRuns.begin(parent.path, "expand");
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
      // The first build of a tree (a root card) stays whole; a card with a parent grows one complete level (Kevin 2026-12-20).
      const depth = expandDepth({
        ...(options.levels !== undefined ? { asked: options.levels } : {}),
        direction,
        isRoot: parent.parentId === null,
        inBook: this.map?.bookPipeline !== undefined
      });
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
          ...(depth === 1 ? { levels: 1 as const } : {}),
          ...(runOnce ? { runOnce } : {}),
          ...(turnGroups.length ? { chatSources: turnGroups } : {}),
          ...(options.noSources ? { noSources: true as const } : {})
        },
        controller.signal,
        steer
      );
      if (controller.signal.aborted || this.closed) return { status: "stopped" };
      // The model may still write deeper levels: only the asked ones are written.
      const items = withinLevels(outlineProposals(generated), depth);
      const hasChildren = !!this.map?.nodes.some(node => node.parentId === parent.id);
      if (!items.length && depth !== "full" && hasChildren) {
        // One level at a time: a card whose level is already on the map is complete, not "not worth splitting".
        new Notice(t("ui.expand_layer_complete_0", note.title));
        return { status: "succeeded", titles: [], layerComplete: true };
      }
      if (!items.length && options.emptyIsDone) return { status: "succeeded", titles: [] };
      if (!items.length) {
        new Notice(t("ui.ai_does_not_recommend_decomposition_or_did_not_propose_3_to"));
        return { status: "failed", reason: t("ui.ai_does_not_recommend_decomposition_or_did_not_propose_3_to") };
      }
      if (generated.length >= EXPAND_NEAR_LIMIT) new Notice(t("ui.expand_near_limit", OUTLINE_NODE_LIMIT));
      // The parent may have been removed while the AI worked; the writer then refuses and says so.
      let step: Action | undefined;
      await outline.create(proposalOutline(items), entry => {
        step = entry;
        if (options.pushEntry) options.pushEntry(entry);
        else this.host.session().history.push(entry);
      });
      return { status: "succeeded", titles: items.map(item => item.title), ...(step ? { step } : {}) };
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
   * The branch ends under `parentId` that "Grow each branch one more level" grows: the cards of its branch without subtopics,
   * leaving out the ones the AI may not write and the ones with a run going. Empty when the card has no subtopics.
   */
  expandEachTargets(parentId: string): MapNode[] {
    const nodes = this.map?.nodes ?? [];
    const childrenOf = (id: string): MapNode[] => nodes.filter(node => node.parentId === id);
    const ends: MapNode[] = [];
    const walk = (id: string): void => {
      for (const child of childrenOf(id)) {
        if (childrenOf(child.id).length) walk(child.id);
        else ends.push(child);
      }
    };
    walk(parentId);
    return ends.filter(
      node =>
        !this.runAvailability.aiLockReason("addChild", [node.id]) &&
        !this.plugin.topicRuns.noteRuns.holds(node.path, "growEnd")
    );
  }
  /**
   * The next step offered right after a card with a parent grew its one level: "Grow each branch of X one more level", or null
   * (a root card, a picture book's map, no branch end, or more ends than {@link EXPAND_EACH_LIMIT}).
   */
  expandEachOffer(parent: MapNode): { label: string; parentId: string } | null {
    const map = this.map;
    if (!map || map.bookPipeline !== undefined || parent.parentId === null) return null;
    if (!map.nodes.some(node => node.id === parent.id)) return null;
    const count = this.expandEachTargets(parent.id).length;
    if (!count || count > EXPAND_EACH_LIMIT) return null;
    const title = this.host.session().notes.get(parent.id)?.title ?? "";
    if (!title) return null;
    return { label: t("ui.expand_each_label_0", title), parentId: parent.id };
  }
  /**
   * "Grow each branch of X one more level": every branch end under `parent` grows one level, all at once. Everything it wrote
   * is one undo step of its own (also when some fail or it is stopped): one undo takes it all back, one redo brings it back, and
   * the user's own edits meanwhile stay steps of their own. Not into another map's history (a map switch or a cleared history).
   */
  async expandEach(
    parent: MapNode,
    signal?: AbortSignal,
    runOnce?: RunOnceModel,
    turnGroups: ReferenceGroup[] = [],
    steer?: ResearchSteer,
    noSources = false
  ): Promise<ExpandEachResult> {
    const session = this.host.session();
    const mapId = this.map?.id;
    const title = session.notes.get(parent.id)?.title ?? "";
    const targets = this.expandEachTargets(parent.id);
    const collected = new History<Action>();
    const start = collected.mark();
    const historyMark = session.history.mark();
    const outcomes = await Promise.all(
      targets.map(async target => ({
        title: session.notes.get(target.id)?.title ?? "",
        outcome: await this.chatExpand(target, "", signal, steer, turnGroups, runOnce, {
          levels: 1,
          pushEntry: entry => collected.push(entry),
          emptyIsDone: true,
          noSources
        })
      }))
    );
    collected.collapseSince(start, t("ui.expand_each_label_0", title));
    const entry = collected.undoEntry;
    let step: Action | undefined;
    if (
      entry &&
      !this.closed &&
      this.host.session() === session &&
      this.map?.id === mapId &&
      session.history.mark().epoch === historyMark.epoch
    ) {
      session.history.pushSolo((step = entry));
      // The toolbar's undo and redo buttons are repainted with it.
      this.host.render();
    }
    return {
      ...(step ? { step } : {}),
      targets: targets.length,
      added: outcomes.reduce(
        (sum, { outcome }) => sum + (outcome.status === "succeeded" ? outcome.titles.length : 0),
        0
      ),
      failed: outcomes.flatMap(({ title: name, outcome }) =>
        outcome.status === "failed" ? [{ title: name, reason: outcome.reason }] : []
      ),
      stopped: !!signal?.aborted || outcomes.some(({ outcome }) => outcome.status === "stopped")
    };
  }
  /** The map chat's "Grow each branch of X one more level" (the button's sentence sent): one undo step, one result line. */
  private expandEachFromChat(
    action: Extract<MapChatAction, { kind: "run_map_action" }>,
    work: ChatRoundWork | undefined
  ): Promise<ChatOutcome> | ChatOutcome {
    const parent = this.map?.nodes.find(node => node.id === action.nodeIds[0]);
    if (!parent || !this.expandEachTargets(parent.id).length) return skipped("ui.map_chat_skip_unavailable");
    const title = this.host.session().notes.get(parent.id)?.title ?? "";
    const choice = this.runAvailability.chatChoice();
    const expandChat = this.chat;
    const expandTurns = expandChat?.transcript().length ?? 0;
    const expandRecord = this.chatTurn.chatLastRecord;
    const groups = this.chatTurn.chatTurnReferences;
    const noSources = this.chatTurn.notesRefused;
    const done = new Promise<ChatExpandOutcome>(resolve => {
      Promise.resolve(
        this.plugin.confirmAiUsage(choice.model, async () => {
          if (work?.controller.signal.aborted) {
            resolve({ status: "stopped" });
            return;
          }
          const result = await this.expandEach(parent, work?.controller.signal, choice, groups, undefined, noSources);
          if (
            expandChat &&
            this.chat === expandChat &&
            !this.closed &&
            expandChat.transcript().length === expandTurns
          ) {
            expandChat.appendLines([
              {
                status: result.added || !result.failed.length ? "done" : "failed",
                text: ChatExpander.expandEachLine(title, result),
                work: [done]
              },
              ...result.failed.map(failure => expandFailureLine(failure.title, failure.reason))
            ]);
            expandRecord?.relines();
          }
          resolve(
            result.stopped && !result.added
              ? { status: "stopped" }
              : result.failed.length && !result.added && result.failed.length === result.targets
                ? { status: "failed", reason: result.failed[0]?.reason ?? "" }
                : { status: "succeeded", titles: [], ...(result.step ? { step: result.step } : {}) }
          );
        })
      ).then(
        went => {
          if (!went) resolve({ status: "failed", reason: t("ui.map_chat_skip_not_started") });
        },
        error => {
          errorNotice(error);
          resolve({ status: "failed", reason: chatFailureReason(error) });
        }
      );
    });
    work?.expand.push({ id: parent.id, title, path: parent.path, done });
    return { status: "done" };
  }
  /** The one line that tells what {@link expandEach} did. */
  static expandEachLine(title: string, result: ExpandEachResult): string {
    return result.added
      ? t("ui.expand_each_done_0_1", title, result.added)
      : result.stopped
        ? t("ui.topic_chat_stopped")
        : t("ui.expand_each_none_0", title);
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
    if (action.each) return this.expandEachFromChat(action, work);
    const known = (ids: string[]): string[] => ids.filter(id => this.map?.nodes.some(node => node.id === id));
    const ids = targets.length ? targets : this.chatHighlight.chatTargetIds(selection.ids);
    const parents = known(ids)
      .map(id => this.map?.nodes.find(node => node.id === id))
      .filter((node): node is MapNode => !!node && !this.runAvailability.aiLockReason("addChild", [node.id]));
    if (!parents.length) return skipped("ui.map_chat_skip_unavailable");
    // The chat request is the confirmation of the changes, not of the AI call: the model's
    // usage notice is asked first, like the expand button. The subtopics are then added without the review window.
    const infos = await Promise.all(
      parents.map(async parent => ({
        parent,
        note: await this.plugin.repo.readNote(parent.path, this.map ?? undefined)
      }))
    );
    const choice = this.runAvailability.chatChoice();
    const expandChat = this.chat;
    const expandTurns = expandChat?.transcript().length ?? 0;
    const expandRecord = this.chatTurn.chatLastRecord;
    // The same sources as a research this turn starts: the map's own (read by the outline request) plus this turn's attachments.
    const expandGroups = this.chatTurn.chatTurnReferences;
    const noSources = this.chatTurn.notesRefused;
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
          this.plugin.confirmAiUsage(choice.model, async () => {
            if (work?.controller.signal.aborted) {
              resolve({ status: "stopped" });
              return;
            }
            const outcome = (await this.chatExpand(
              parent,
              action.direction,
              work?.controller.signal,
              undefined,
              expandGroups,
              choice,
              {
                noSources,
                ...(levelsFromAction(action.levels) !== undefined ? { levels: levelsFromAction(action.levels) } : {})
              }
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
        // One card with a parent grew its one level: the reply offers the next step, "Grow each branch of X one more level".
        if (
          outcome.status === "succeeded" &&
          infos.length === 1 &&
          (work?.expand.length ?? 1) === 1 &&
          expandChat &&
          this.chat === expandChat &&
          !this.closed &&
          expandChat.transcript().length === expandTurns
        ) {
          const offer = this.expandEachOffer(parent);
          if (offer) expandChat.nextStep.offer(offer.label, offer.parentId, true);
        }
        return outcome;
      });
      work?.expand.push({ id: parent.id, title: note.title, path: parent.path, done });
    }
    return { status: "done", ...(allBasis ? { basis: allBasis } : {}) };
  }
}
