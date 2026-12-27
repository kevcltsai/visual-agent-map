import { asksForOwnNotes } from "../../core/own-notes";
import { readForMessage } from "./own-notes";
import { notesLine } from "./chat-reply-basis";
import { keptAsDraft } from "./research-report";
import type { CardChatParts } from "./chat-turns";
import { errorMessage } from "../../core/error-message";
import { defaultOutputLanguage, existingNoteLanguage } from "../../core/content-language";
import type { CardTaskContext } from "./card-task-context";
import { chatSynthesisOptions } from "./topic-integration";
import { onceFrom, researchMediaLine, type TopicChatWork, type SubtreeChainOutcome } from "./topic-chat-work";
import { ChatExpander } from "./chat-expand";
import { expandFailureLine } from "./map-chat";
import { requestedLevels } from "../../core/expand-levels";
import { researchWebText, tallyResearch, type ResearchWebTally } from "./chat-research-run";
import type { TopicChatRequest } from "./topic-chat-request";
import type { MapWrite } from "./map-write";
import type { NoteWriteRecord } from "./note-write-record";
import type { ResearchAllControl } from "./research-all-control";
import type { RunAvailability } from "./run-availability";
import type { CardRuns } from "./card-runs";
import type VisualAgentMapPlugin from "../../main";
import { t, type ContentLanguage } from "../../i18n";
import type { MapSession } from "./session/map-session";
import { type MapDocument, type MapNode } from "../../map-model";
import { type Note } from "../../repository";
import { subtreeStats, type IntegrationDepth } from "./subtree-plan";
import { type TopicChatKind, type TopicChatTurn } from "./topic-chat";
import { TopicChatSteers } from "./topic-chat-steer";
import type { TopicChatRun, TopicChatEntry } from "./topic-chat-run";
import { researchImageLine, researchProofLine } from "./research-proof-lines";
import { TaskOptions, type BackgroundHooks, type RunOnceModel, type SynthesisObserver } from "./modals";

/** What running one topic chat request needs from the map view. */
export interface TopicChatTurnHost {
  session(): MapSession;
  plugin(): VisualAgentMapPlugin;
  topicChatRequest(): TopicChatRequest;
  topicChatWork(): TopicChatWork;
  cardContext(): CardTaskContext;
  cardRuns(): CardRuns;
  runAvailability(): RunAvailability;
  chatParts(): Pick<CardChatParts, "chatExpand" | "expandEach" | "expandEachOffer">;
  closed(): boolean;
  backgroundHooks(key: string, node?: MapNode): BackgroundHooks;
  startSynthesis(
    node: MapNode,
    options: TaskOptions,
    direction: string,
    failed: (message: string) => void,
    accepted: () => void,
    observer?: SynthesisObserver & { onWritten?: () => void }
  ): Promise<void>;
  mapWrite(): MapWrite;
  noteRecord(): Pick<NoteWriteRecord, "asOneStep">;
  researchAll(): Pick<ResearchAllControl, "briefCard">;
}

/** One running research or synthesis request: what its steps share. */
interface TopicChatJob {
  entry: TopicChatEntry;
  node: MapNode;
  note: Note;
  text: string;
  controller: AbortController;
  steers: TopicChatSteers;
  userTurn: TopicChatTurn;
  depth: IntegrationDepth | undefined;
  language: ContentLanguage;
  live: () => boolean;
  hooks: BackgroundHooks;
  endHooks: () => void;
}

/** Runs the topic chat requests of one view to their told result, and what their replies go through. */
export class TopicChatTurns {
  constructor(private readonly host: TopicChatTurnHost) {}
  private get map(): MapDocument | null {
    return this.host.session().map;
  }
  private get notes(): Map<string, Note> {
    return this.host.session().notes;
  }
  private get plugin(): VisualAgentMapPlugin {
    return this.host.plugin();
  }
  private get topicChatRequest(): TopicChatRequest {
    return this.host.topicChatRequest();
  }
  private get topicChatWork(): TopicChatWork {
    return this.host.topicChatWork();
  }
  private get cardContext(): CardTaskContext {
    return this.host.cardContext();
  }
  private get cardRuns(): CardRuns {
    return this.host.cardRuns();
  }
  private get runAvailability(): RunAvailability {
    return this.host.runAvailability();
  }
  private get chatParts(): ReturnType<TopicChatTurnHost["chatParts"]> {
    return this.host.chatParts();
  }
  private get closed(): boolean {
    return this.host.closed();
  }
  private backgroundHooks(...args: Parameters<TopicChatTurnHost["backgroundHooks"]>) {
    return this.host.backgroundHooks(...args);
  }
  private startSynthesis(...args: Parameters<TopicChatTurnHost["startSynthesis"]>) {
    return this.host.startSynthesis(...args);
  }
  private get mapWrite(): MapWrite {
    return this.host.mapWrite();
  }
  newTopicTurnId(): string {
    return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
  }
  /** The turn shows the additions it took (and those that wait), under its text; folded ones went in with the synthesis text. */
  syncTopicSteerTurn(turn: TopicChatTurn, folded: readonly string[], steers: TopicChatSteers): void {
    const views = [...folded.map(text => ({ text, state: "live" as const })), ...steers.views()];
    if (views.length || turn.steers) turn.steers = views;
  }
  /** Runs one request to its end, then tells the result in one sentence (window open) or by Notice (window closed). */
  async runTopicChatTask(
    entry: TopicChatEntry,
    node: MapNode,
    note: Note,
    kind: TopicChatKind,
    text: string,
    controller: AbortController,
    steers: TopicChatSteers,
    userTurn: TopicChatTurn,
    depth?: IntegrationDepth
  ): Promise<void> {
    const turnId = entry.runningTurnId;
    const live = (): boolean => !this.closed && this.map?.id === entry.mapId;
    try {
      await this.runTopicChatBody(entry, node, note, kind, text, controller, steers, userTurn, depth);
    } finally {
      // No additions: `settleTopicChat` already freed the entry, exactly as before.
      if (entry.steers === steers && (steers.entries.length || entry.steerFolded?.length) && entry.session.running)
        await this.topicChatRequest.topicChatRun.endSteers(entry, steers, turnId, live);
    }
  }
  private async runTopicChatBody(
    entry: TopicChatEntry,
    node: MapNode,
    note: Note,
    kind: TopicChatKind,
    text: string,
    controller: AbortController,
    steers: TopicChatSteers,
    userTurn: TopicChatTurn,
    depth?: IntegrationDepth
  ): Promise<void> {
    const mapId = entry.mapId;
    // The map id, not its path: a rename or Organize meanwhile moves the file but the result still belongs here.
    const live = (): boolean => !this.closed && this.map?.id === mapId;
    const hooks = this.backgroundHooks(node.path, node);
    let began = false;
    const endHooks = (): void => {
      if (!began) return;
      began = false;
      hooks.end();
    };
    try {
      const language = defaultOutputLanguage(
        this.plugin.settings.language,
        note.title,
        existingNoteLanguage(note),
        this.cardContext.outputLanguageMemory().outputLanguage,
        this.map?.title
      );
      if (kind === "ask") {
        await this.topicChatRequest.topicChatRun.ask(
          entry,
          node,
          note,
          text,
          controller,
          language,
          live,
          hooks,
          steers
        );
        return;
      }
      await this.readAskedNotes(entry, node, text, controller.signal);
      const read = entry.notesRead;
      if (kind === "expand") {
        const eachOf = entry.eachOf;
        entry.eachOf = null;
        if (eachOf === node.id) {
          // "Grow each branch of X one more level": every branch end grows one level, as one undo step.
          const result = await this.chatParts.expandEach(
            node,
            controller.signal,
            entry.runModel,
            read ?? [],
            undefined,
            !!read || !!onceFrom(text).noSources
          );
          const line = ChatExpander.expandEachLine(note.title, result);
          const failures = result.failed.map(failure => expandFailureLine(failure.title, failure.reason).text);
          if (result.stopped && !result.added)
            this.settleTopicChat(entry, t("ui.topic_chat_stopped"), live, false, "stopped");
          else if (!result.added && result.failed.length && result.failed.length === result.targets)
            this.settleTopicChat(entry, failures.join("\n"), live, false, "failed");
          else this.settleTopicChat(entry, [line, ...failures].join("\n"), live, true, "done");
          return;
        }
        const outcome = await this.chatParts.chatExpand(
          node,
          text,
          controller.signal,
          steers,
          read ?? [],
          entry.runModel,
          {
            // The notes the message asks for are the map's sources, read just now: not a second time.
            noSources: read ? true : onceFrom(text).noSources
          }
        );
        // A failure was already told by chatExpand's own Notice; a success with the window closed is told here.
        if (outcome.status === "succeeded") {
          this.settleTopicChat(
            entry,
            outcome.layerComplete
              ? t("ui.expand_layer_complete_0", note.title)
              : t("ui.topic_chat_expand_done_0_1", outcome.titles.length, outcome.titles.join(t("ui.list_separator"))),
            live,
            true,
            "done"
          );
          // A card with a parent grew its one level: the next step waits under the reply (not after a named depth or a whole branch).
          const offer = live() && requestedLevels(text) === undefined ? this.chatParts.expandEachOffer(node) : null;
          if (offer) {
            entry.session.nextStep = offer;
            this.topicChatRequest.notifyTopicChat(entry);
          }
        } else if (outcome.status === "stopped")
          this.settleTopicChat(entry, t("ui.topic_chat_stopped"), live, false, "stopped");
        else this.settleTopicChat(entry, t("ui.topic_chat_failed_0", outcome.reason), live, false, "failed");
        return;
      }
      if (kind === "research" && entry.briefResearch) {
        await this.runBrief(entry, node, text, controller, steers, live);
        return;
      }
      began = true;
      hooks.begin(controller);
      const job: TopicChatJob = {
        entry,
        node,
        note,
        text,
        controller,
        steers,
        userTurn,
        depth,
        language,
        live,
        hooks,
        endHooks
      };
      if (kind === "research") {
        await this.runResearch(job);
        return;
      }
      await this.runSynthesis(job);
    } catch (error) {
      endHooks();
      const stopped = controller.signal.aborted;
      this.settleTopicChat(
        entry,
        stopped ? t("ui.topic_chat_stopped") : t("ui.topic_chat_failed_0", errorMessage(error)),
        live,
        !stopped,
        stopped ? "stopped" : "failed"
      );
    }
  }
  /** 快速研究 of the card with the sent words, through the batch the right-click's 快速研究 uses (it marks the card as running itself). */
  private async runBrief(
    entry: TopicChatEntry,
    node: MapNode,
    text: string,
    controller: AbortController,
    steers: TopicChatSteers,
    live: () => boolean
  ): Promise<void> {
    // A batch takes no additions while it runs: they wait and go back into the field.
    steers.live(false);
    const outcome = await this.host.researchAll().briefCard(node, controller.signal, text, {
      ...(onceFrom(text).noSources ? { noSources: true } : {}),
      ...(entry.notesRead ? { referenceGroups: entry.notesRead } : {})
    });
    if (outcome.kind === "settled" && outcome.succeeded) {
      if (live()) await this.mapWrite.hydrate();
      const line = [t("ui.topic_chat_research_done"), researchWebText(outcome.web)].filter(Boolean).join(" ");
      this.settleTopicChat(entry, line, live, true, "done");
    } else if (controller.signal.aborted || (outcome.kind === "settled" && outcome.stopped && !outcome.failed))
      this.settleTopicChat(entry, t("ui.topic_chat_stopped"), live, false, "stopped");
    else {
      const reason = outcome.kind === "settled" ? outcome.topics.find(topic => topic.error)?.error : undefined;
      if (this.settleDraft(entry, reason, live)) return;
      const why = reason ?? t("ui.shallow_research_did_not_start");
      this.settleTopicChat(entry, t("ui.topic_chat_failed_0", why), live, true, "failed");
    }
  }
  private async runResearch(job: TopicChatJob): Promise<void> {
    const { entry, node, text, controller, steers, language, live, hooks, endHooks } = job;
    const { result, failure, media } = await this.topicChatWork.runTopicChatResearch(
      node,
      language,
      text,
      controller.signal,
      endHooks,
      steers,
      true,
      { ...onceFrom(text), ...(entry.notesRead ? { referenceGroups: entry.notesRead } : {}) },
      entry.runModel
    );
    endHooks();
    const stopped =
      controller.signal.aborted ||
      failure === t("ui.research_stopped_existing_content_was_preserved") ||
      failure === t("ui.ai_task_cancelled");
    if (result) {
      // The window is closed: the usual Notice tells it.
      if (!this.topicChatRequest.topicChatOpenFor(entry)) hooks.completed?.();
      this.settleTopicChat(
        entry,
        [
          `${t("ui.topic_chat_research_done")} ${media ?? researchMediaLine(this.runAvailability.modeOptions(), { images: false, videos: false })}`,
          researchProofLine(result.proof ? [result.proof] : []),
          researchImageLine(result.image ? [result.image] : []),
          // Asked to check the card: its conclusion does not say what came of it.
          result.checkAnswer
        ]
          .filter(Boolean)
          .join(" "),
        live,
        false,
        "done"
      );
    } else if (stopped) this.settleTopicChat(entry, t("ui.topic_chat_stopped"), live, false, "stopped");
    else if (this.settleDraft(entry, failure, live)) return;
    else if (failure) this.settleTopicChat(entry, t("ui.topic_chat_failed_0", failure), live, true, "failed");
    else this.settleTopicChat(entry, t("ui.topic_chat_result_unknown"), live, true, "failed");
  }
  /** The answer is there and waits as a draft: no failure, and nothing to ask the AI again. */
  private settleDraft(entry: TopicChatEntry, reason: string | null | undefined, live: () => boolean): boolean {
    if (!reason || !keptAsDraft(reason)) return false;
    this.settleTopicChat(entry, reason, live, true, "done");
    return true;
  }
  /** All that an integration writes, subcards researched or integrated on the way included, goes back with one Undo. */
  private async runSynthesis(job: TopicChatJob): Promise<void> {
    const nodes = this.map?.nodes ?? [];
    const branch = [job.node];
    for (let at = 0; at < branch.length; at++) branch.push(...nodes.filter(item => item.parentId === branch[at].id));
    await this.host.noteRecord().asOneStep(branch, job.live, () => this.synthesize(job));
  }
  private async synthesize(job: TopicChatJob): Promise<void> {
    const { entry, node, text, controller, steers, userTurn, depth, language, live, endHooks } = job;
    // Every step of this request runs on the model and level it started with.
    const choice = entry.runModel ?? this.runAvailability.runChoice();
    // synthesize: subtopics that were never researched are researched first (same mode), then everything is integrated.
    const children = this.map?.nodes.filter(item => item.parentId === node.id).length ?? 0;
    // A chosen depth over a deeper subtree: the subtopics below are handled first, one step after the other, then the root.
    let chain: SubtreeChainOutcome | null = null;
    if (depth !== undefined && subtreeStats(this.cardContext.subtreePlanNodes(), node.id).levels > 1) {
      chain = await this.topicChatWork.runSubtreeChain(
        entry,
        node,
        language,
        controller,
        steers,
        depth,
        live,
        onceFrom(text),
        choice
      );
      if (chain.halt) {
        endHooks();
        if (chain.halt === "failed")
          this.settleTopicChat(
            entry,
            t("ui.topic_chat_failed_0", t("ui.topic_chat_failed_subtree")),
            live,
            true,
            "failed"
          );
        else
          this.settleTopicChat(
            entry,
            [t("ui.topic_chat_subtree_stopped_0_1", chain.done, chain.total), chain.reason].filter(Boolean).join(" "),
            live,
            false,
            "stopped"
          );
        return;
      }
    }
    // "Integrate what is there" over one level researches nothing first.
    const toResearch = (chain || depth === "bottom-up" ? [] : (this.map?.nodes ?? [])).filter(item => {
      if (item.parentId !== node.id) return false;
      const status = this.notes.get(item.id)?.status;
      return (status === "idea" || status === "error") && !this.cardRuns.holds(item, "chat");
    });
    const web: ResearchWebTally = chain?.web ?? { searches: 0 };
    const researchedFirst = toResearch.length ? await this.researchChildrenFirst(job, toResearch, web, choice) : 0;
    if (researchedFirst === null) return;
    let direction = text;
    if (toResearch.length || chain) {
      const early = steers.takeQueued();
      steers.live(true);
      if (early.length) {
        entry.steerFolded?.push(...early);
        this.syncTopicSteerTurn(userTurn, entry.steerFolded ?? [], steers);
        this.topicChatRequest.notifyTopicChat(entry);
        direction = [text, ...early].join("\n\n");
      }
    }
    let written = false;
    let failure: string | undefined;
    let answer = "";
    await this.startSynthesis(
      node,
      {
        ...chatSynthesisOptions({
          outputLanguage: language,
          referenceGroups:
            entry.notesRead ??
            (await this.cardContext.readMapSourceGroups(controller.signal, {
              cards: [node.id],
              text,
              ...(onceFrom(text).noSources ? { ownNotes: false } : {})
            }))
        }),
        // Only a chosen depth over a deeper subtree (the chain) sends the outline; a plain integration keeps its old form.
        ...(chain ? { subtreeIntegration: true } : {}),
        runOnce: choice,
        signal: controller.signal,
        onProgress: () => {},
        onAnswer: text => (answer = text),
        steer: steers
      },
      direction,
      message => {
        failure = message;
        endHooks();
      },
      endHooks,
      {
        isOpen: () => false,
        chatTells: true,
        accepted: cancel => controller.signal.addEventListener("abort", cancel, { once: true }),
        onWritten: () => {
          written = true;
        }
      }
    );
    endHooks();
    this.settleSynthesis(job, { chain, researchedFirst, children, web, written, failure, answer });
  }
  /** Researches the subtopics that never were; returns how many succeeded, or null when the request is already settled. */
  private async researchChildrenFirst(
    job: TopicChatJob,
    toResearch: MapNode[],
    web: ResearchWebTally,
    choice: RunOnceModel
  ): Promise<number | null> {
    const { entry, text, controller, steers, language, live, endHooks } = job;
    let researchedFirst = 0;
    // The subtopic researches take no additions (they are not this request): what is typed meanwhile waits, and goes
    // into the integration's text below, once.
    steers.live(false);
    for (const child of toResearch) {
      if (controller.signal.aborted || !live()) break;
      const done = await this.topicChatWork.runTopicChatResearch(
        child,
        language,
        "",
        controller.signal,
        undefined,
        undefined,
        true,
        onceFrom(text),
        choice
      );
      if (done.result) researchedFirst++;
      tallyResearch(web, done.result);
    }
    if (controller.signal.aborted) {
      endHooks();
      this.settleTopicChat(entry, t("ui.topic_chat_stopped"), live, false, "stopped");
      return null;
    }
    if (!researchedFirst) {
      endHooks();
      this.settleTopicChat(
        entry,
        t("ui.topic_chat_failed_0", t("ui.topic_chat_failed_children")),
        live,
        true,
        "failed"
      );
      return null;
    }
    await this.mapWrite.hydrate();
    return researchedFirst;
  }
  private settleSynthesis(
    job: TopicChatJob,
    result: {
      chain: SubtreeChainOutcome | null;
      researchedFirst: number;
      children: number;
      web: ResearchWebTally;
      written: boolean;
      failure: string | undefined;
      /** What a check the user asked for came to. */
      answer: string;
    }
  ): void {
    const { entry, controller, live } = job;
    const { chain, researchedFirst, children, web, written, failure, answer } = result;
    const webText = researchWebText(web);
    if (written && chain) {
      this.settleTopicChat(
        entry,
        [
          t("ui.topic_chat_subtree_done_0_1", chain.read, chain.rewritten + 1),
          chain.unfinished.length
            ? t("ui.topic_chat_subtree_unfinished_0", chain.unfinished.join(t("ui.list_separator")))
            : "",
          webText,
          answer
        ]
          .filter(Boolean)
          .join(" "),
        live,
        false,
        "done"
      );
    } else if (written)
      this.settleTopicChat(
        entry,
        [
          researchedFirst
            ? t("ui.topic_chat_synthesis_researched_first_0_1", researchedFirst, children)
            : t("ui.topic_chat_synthesis_done_0", children),
          webText,
          answer
        ]
          .filter(Boolean)
          .join(" "),
        live,
        false,
        "done"
      );
    else if (controller.signal.aborted || failure === t("ui.ai_task_cancelled"))
      this.settleTopicChat(
        entry,
        chain ? t("ui.topic_chat_subtree_stopped_0_1", chain.done, chain.total) : t("ui.topic_chat_stopped"),
        live,
        false,
        "stopped"
      );
    else if (!this.settleDraft(entry, failure, live))
      this.settleTopicChat(
        entry,
        t("ui.topic_chat_failed_0", failure ?? t("ui.ai_task_cancelled")),
        live,
        true,
        "failed"
      );
  }
  /**
   * 「用我的筆記」 sent with a button means what it means typed as a question: this vault is searched and becomes a source of the map,
   * and the result says which notes were read, or why there are none. Without those words nothing is read here.
   */
  private async readAskedNotes(entry: TopicChatEntry, node: MapNode, text: string, signal: AbortSignal): Promise<void> {
    entry.notesLine = entry.notesRead = undefined;
    if (!asksForOwnNotes(text)) return;
    const focus = { cards: [node.id], text, ownNotes: true };
    const mapId = this.map?.id;
    entry.notesRead = await this.cardContext.readMapSourceGroups(signal, focus);
    entry.notesLine = notesLine(readForMessage(this.plugin.app, mapId, entry.notesRead, focus));
  }
  private settleTopicChat(...args: Parameters<TopicChatRun["settle"]>): void {
    const [entry, sentence, live, notice, status, ...rest] = args;
    const told = status === "done" && entry.notesLine ? `${sentence}\n\n${entry.notesLine}` : sentence;
    entry.notesRead = undefined;
    this.topicChatRequest.topicChatRun.settle(entry, told, live, notice, status, ...rest);
  }
}
