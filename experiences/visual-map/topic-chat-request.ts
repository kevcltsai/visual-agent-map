import { PathMap } from "../../core/moved-paths";
import { hasUncheckedPoints } from "../../core/unchecked-points";
import { withoutEarlierText } from "../../core/earlier-text";
import { Notice, type App } from "obsidian";
import { t, type ContentLanguage } from "../../i18n";
import { type MapDocument, type MapNode } from "../../map-model";
import { isManagedMapPath, type Note } from "../../repository";
import {
  isSafeTopicNodeId,
  restoreTopicChat,
  topicChatReadsSources,
  type RestoredTopicTurn,
  type TopicChatLineInput
} from "../../core/topic-chat-records";
import { buildMapChatContext, type MapChatOutlineNode, type MapChatTurn } from "../../core/map-chat-context";
import type { MapChatRequest } from "../../core/map-chat-service";
import { mapChatLanguageSources, outputLanguageForMap } from "../../core/content-language";
import type { MapChatAction } from "../../core/steps/map-chat/step";
import { TopicChatRecordWriter } from "./topic-chat-record-writer";
import type { TopicChatTurn, TopicChatWindow } from "./topic-chat";
import { TopicChatRun, type TopicChatEntry, type TopicChatRunPorts } from "./topic-chat-run";
import { topicSubtreeIds } from "./topic-chat-scope";
import { researchWebLines, tallyResearch, type ResearchWebTally } from "./chat-research-run";
import type { ChatOutcome } from "./chat-action-writer";
import type { ChatExpandOutcome } from "./map-chat-chain-run";
import { chatSynthesisOptions } from "./topic-integration";
import { TaskOptions, type SynthesisObserver } from "./modals";
import type VisualAgentMapPlugin from "../../main";
import type { MapSession } from "./session/map-session";
import type { CardChatParts } from "./chat-turns";
import type { CardTaskContext } from "./card-task-context";
import type { CardRuns } from "./card-runs";
import type { MapLayout } from "./map-layout";
import type { ResearchAllControl } from "./research-all-control";
import type { RunAvailability } from "./run-availability";
import { asksForOwnNotes } from "../../core/own-notes";
import type { SourcesRead } from "./chat-turn-state";
import { notesLine } from "./chat-reply-basis";
import type { TopicChatWork } from "./topic-chat-work";

/** What a topic's chat entry, its records and the request of a question need from the map view. */
export interface TopicChatRequestHost {
  app(): App;
  session(): MapSession;
  plugin(): VisualAgentMapPlugin;
  chatParts(): Pick<CardChatParts, "chatTopicState" | "chatMapSources" | "chatExpand">;
  cardContext(): CardTaskContext;
  cardRuns(): CardRuns;
  runAvailability(): RunAvailability;
  closed(): boolean;
  mapLayout(): MapLayout;
  topicChatWork(): TopicChatWork;
  researchAll(): Pick<ResearchAllControl, "briefCard">;
  startSynthesis(
    node: MapNode,
    options: TaskOptions,
    direction: string,
    failed: (message: string) => void,
    accepted: () => void,
    observer?: SynthesisObserver & { onWritten?: () => void }
  ): Promise<void>;
  topicChatRunPorts(): Omit<TopicChatRunPorts, "buildRequest" | "runAction" | "hasFullResearch">;
}

/**
 * The topic chats of one view: each topic's entry, the open window, the record files, and what a free question sends and
 * carries out.
 */
export class TopicChatRequest {
  /** The record files of the topic chats; created on the first write. */
  topicChatRecords: TopicChatRecordWriter | null = null;
  /** Topic chat conversations by topic id: they outlive the small window (a task goes on when it is closed). */
  readonly topicChatSessions = new PathMap<TopicChatEntry>();
  /** The one topic chat window that is open (not whether it is attached: a repaint takes it out for a moment). */
  topicChatOpen: { entry: TopicChatEntry; win: TopicChatWindow } | null = null;
  readonly topicChatRun: TopicChatRun;
  constructor(private readonly host: TopicChatRequestHost) {
    this.topicChatRun = new TopicChatRun({
      ...host.topicChatRunPorts(),
      buildRequest: (...args) => this.buildTopicChatRequest(...args),
      runAction: (...args) => this.runTopicChatAction(...args),
      hasFullResearch: id => this.cardContext.hasFullResearch(id)
    });
  }
  private get app(): App {
    return this.host.app();
  }
  private get map(): MapDocument | null {
    return this.host.session().map;
  }
  private get path(): string {
    return this.host.session().path;
  }
  private get notes(): Map<string, Note> {
    return this.host.session().notes;
  }
  private get plugin(): VisualAgentMapPlugin {
    return this.host.plugin();
  }
  private get chatParts(): ReturnType<TopicChatRequestHost["chatParts"]> {
    return this.host.chatParts();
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
  private get closed(): boolean {
    return this.host.closed();
  }
  private get mapLayout(): MapLayout {
    return this.host.mapLayout();
  }
  private get topicChatWork(): TopicChatWork {
    return this.host.topicChatWork();
  }
  private startSynthesis(...args: Parameters<TopicChatRequestHost["startSynthesis"]>): Promise<void> {
    return this.host.startSynthesis(...args);
  }
  topicChatEntry(node: MapNode): TopicChatEntry {
    const map = this.map;
    const existing = this.topicChatSessions.get(node.id);
    if (existing && existing.mapId === map?.id) return existing;
    const entry = this.newEntry(node);
    this.topicChatSessions.set(node.id, entry);
    void this.restoreTopicChat(entry);
    return entry;
  }
  /** An empty conversation about one card. */
  newEntry(node: MapNode): TopicChatEntry {
    return {
      nodeId: node.id,
      mapId: this.map?.id ?? "",
      mapPath: this.path,
      session: { turns: [], mode: "standard", running: false, draftKind: null, draftText: "" },
      watchers: new Set(),
      runningTurnId: null
    };
  }
  /** The managed folder the topic chat records of this map live in (null: kept in memory only). */
  private topicChatRoot(entry: Pick<TopicChatEntry, "mapId" | "mapPath">): string | null {
    // The map's current path (a rename or Organize moves it); the path from creation is only the fallback for a map that is no longer open.
    const mapPath = this.map?.id === entry.mapId ? this.path : entry.mapPath;
    return isManagedMapPath(this.plugin.settings, mapPath) ? this.plugin.repo.topicRoot(mapPath) : null;
  }
  topicChatWriter(): TopicChatRecordWriter | null {
    if (this.closed) return null;
    if (!this.topicChatRecords)
      this.topicChatRecords = new TopicChatRecordWriter({
        app: this.plugin.repo.app,
        log: (level, message) => this.plugin.logs.appendLog(level, message),
        disposed: () => this.plugin.repo.isDisposed(),
        onFailure: () => {
          new Notice(t("ui.topic_chat_record_failed"));
        },
        configDir: this.app.vault.configDir
      });
    return this.topicChatRecords;
  }
  /** Reads the saved conversation of a topic back in front of what this session already has. A turn without a result says so. */
  private async restoreTopicChat(entry: TopicChatEntry): Promise<void> {
    const writer = this.topicChatWriter();
    if (!writer || !isSafeTopicNodeId(entry.nodeId)) return;
    const parsed = await writer.read(this.topicChatRoot(entry), entry.nodeId);
    if (!parsed || this.closed || this.topicChatSessions.get(entry.nodeId) !== entry) return;
    // A turn of the saved conversation sent the sources: its later writes stay behind the plan (before anything of it is used).
    if (topicChatReadsSources(parsed.lines)) entry.readsSources = true;
    const restored: TopicChatTurn[] = [];
    for (const turn of restoreTopicChat(parsed.lines)) {
      if (turn.id === entry.runningTurnId) continue;
      restored.push({
        role: "user",
        kind: turn.kind,
        text: turn.message,
        ...(turn.steers.length ? { steers: turn.steers.map(text => ({ text, state: "live" as const })) } : {})
      });
      restored.push({
        role: "ai",
        text: turn.result ? turn.result.text : t("ui.topic_chat_result_unknown"),
        ...(turn.kind === "ask" ? { markdown: true } : {})
      });
    }
    if (!restored.length) return;
    entry.session.turns.splice(0, 0, ...restored);
    this.notifyTopicChat(entry);
  }
  /** The saved conversation of one card of the open map, oldest first; empty when it has none. Reads only. */
  async pastTurns(nodeId: string): Promise<RestoredTopicTurn[]> {
    const root = this.topicChatRoot({ mapId: this.map?.id ?? "", mapPath: this.path });
    const parsed = await this.topicChatWriter()?.read(root, nodeId);
    return parsed ? restoreTopicChat(parsed.lines) : [];
  }
  /** Nothing is written while "save map AI conversations" is off; what was saved before stays and is still read. */
  writeTopicChatLine(entry: TopicChatEntry, line: TopicChatLineInput): void {
    if (this.plugin.settings.mapChatRecords !== true) return;
    this.topicChatWriter()?.write(this.topicChatRoot(entry), entry.nodeId, line);
  }
  notifyTopicChat(entry: TopicChatEntry): void {
    for (const watcher of [...entry.watchers]) watcher();
  }
  /** The request of a free question: the context holds this topic and what is under it, nothing else of the map. */
  async buildTopicChatRequest(
    entry: TopicChatEntry,
    node: MapNode,
    note: Note,
    message: string,
    signal: AbortSignal
  ): Promise<MapChatRequest> {
    const map = this.map!;
    const settings = this.plugin.settings;
    const scope = topicSubtreeIds(map.nodes, node.id);
    const byId = new Map(map.nodes.map(item => [item.id, item]));
    const summaryOf = (id: string): string => this.chatParts.chatTopicState(id)?.summary ?? "";
    const titleOf = (item: MapNode): string => this.chatParts.chatTopicState(item.id)?.title ?? item.path;
    const depthOf = (item: MapNode): number => {
      let depth = 0;
      for (let at: MapNode | undefined = item; at && at.id !== node.id && depth < 200; depth++)
        at = at.parentId ? byId.get(at.parentId) : undefined;
      return depth;
    };
    const outline: MapChatOutlineNode[] = this.mapLayout
      .onScreenSiblingOrder(map)
      .filter(item => scope.has(item.id))
      .map(item => {
        const strength = this.cardContext.hypothesisStrengthOf(item.id),
          leaning = this.cardContext.hypothesisLeaningOf(item.id);
        return {
          id: item.id,
          title: titleOf(item),
          summary: summaryOf(item.id),
          // The topic is the root of what the model sees: its own parent is outside and is not named.
          parentId: item.id === node.id ? null : item.parentId,
          depth: depthOf(item),
          kind: this.cardContext.topicKindOf(item.id),
          ...(leaning ? { leaning } : {}),
          ...(strength ? { strength } : {}),
          ...(hasUncheckedPoints(this.notes.get(item.id)) ? { uncheckedPoints: true as const } : {}),
          ...(this.notes.get(item.id)?.aiLocked ? { aiLocked: true } : {})
        };
      });
    const history: MapChatTurn[] = [];
    const turns = entry.session.turns;
    for (let i = 0; i + 1 < turns.length; i++)
      if (turns[i].role === "user" && turns[i].kind === "ask" && turns[i + 1].role === "ai")
        history.push(
          {
            role: "user",
            // What the task took in while it ran is part of what was asked.
            text: [
              turns[i].text,
              ...(turns[i].steers ?? []).filter(item => item.state === "live").map(item => item.text)
            ].join("\n\n")
          },
          { role: "assistant", text: turns[i + 1].text }
        );
    // The condensing is an AI call on this model: it waits for this model's usage notice (the question's own notice may be the
    // topic's model, another provider).
    const choice = entry.runModel ?? this.runAvailability.runChoice();
    if (
      this.plugin.usageNoticePending?.(choice.model) &&
      !(await this.plugin.confirmAiUsage(choice.model, async () => {}))
    )
      throw new Error(t("ui.ai_task_cancelled"));
    if (signal.aborted) throw new Error(t("ui.ai_task_cancelled"));
    const ownNotes = asksForOwnNotes(message);
    entry.notesRefused = ownNotes === false;
    let read: SourcesRead | undefined;
    const mapSources = await this.chatParts.chatMapSources(
      signal,
      choice,
      { text: message, cards: [node.id], ownNotes },
      found => (read = found)
    );
    entry.notesLine = ownNotes && read ? notesLine(read) : undefined;
    const context = buildMapChatContext({
      mapTitle: map.title,
      mapFolder: this.plugin.repo.topicRoot(this.path),
      mapTitles: [],
      noEditableMap: !isManagedMapPath(settings, this.path),
      outline,
      selected: [
        {
          id: node.id,
          title: titleOf(node),
          summary: summaryOf(node.id),
          detail: withoutEarlierText(note.detail),
          path: node.path
        }
      ],
      references: [],
      snippets: [],
      files: [],
      aim: !this.cardContext.relationsEnabled(),
      relations: this.cardContext.relationsEnabled()
        ? (map.topicRelations ?? []).filter(relation => scope.has(relation.from) && scope.has(relation.to))
        : [],
      activeFile: null,
      history,
      ...(mapSources ? { mapSources } : {})
    });
    if (settings.webResearch === false) context.webOff = true;
    if (read?.missing) context.ownNotesMissing = "none";
    // Sent once, untrusted for every later turn of this topic's conversation.
    if (context.mapSourcesSent) {
      entry.readsSources = true;
      if (entry.runningTurnId)
        this.writeTopicChatLine(entry, { type: "sources", id: entry.runningTurnId, at: new Date().toISOString() });
    }
    // The prompt hides the topic's parent (outline parentId null), but the stale check compares against the real one:
    // keep the baseline true so a topic that is not the map root is not judged moved. `topicHashes` is never sent to the model.
    if (context.topicHashes[node.id])
      context.topicHashes[node.id] = { ...context.topicHashes[node.id], parentId: node.parentId };
    return {
      message,
      context,
      language: settings.language,
      contentLanguage: outputLanguageForMap(map, settings.language, ...mapChatLanguageSources(message)),
      model: choice.model,
      reasoning: choice.reasoning,
      ...this.cardContext.usageMapField()
    };
  }
  /** Carries out a research, expansion or integration a free question asked for, on the topics it names (all inside the subtree). */
  async runTopicChatAction(
    action: Extract<MapChatAction, { kind: "run_map_action" }>,
    targets: string[],
    language: ContentLanguage,
    signal: AbortSignal,
    /** The model and level of the question, for every topic it names. */
    choice = this.runAvailability.runChoice(),
    /** The user said not to use their notes. */
    noSources = false
  ): Promise<ChatOutcome> {
    let done = 0;
    let reason = t("ui.map_chat_skip_unavailable");
    // True while `reason` is one chatExpand already told by a Notice.
    let noticed = false;
    /** What a check among the words came to, for each card: the chat tells it, the conclusion does not. */
    const answers: string[] = [];
    const web: ResearchWebTally = { searches: 0 };
    let quick = 0;
    for (const id of targets) {
      if (signal.aborted) break;
      const target = this.map?.nodes.find(item => item.id === id);
      if (!target) continue;
      if (this.cardRuns.holds(target, "chat")) {
        reason = t("ui.ai_running_ai");
        noticed = false;
        continue;
      }
      const note = await this.plugin.repo.readNote(target.path, this.map ?? undefined);
      if (this.runAvailability.aiLockReason("write", [id], new Map([[id, note]]))) {
        reason = t("ui.ai_locked_notice");
        noticed = false;
        continue;
      }
      if (action.action === "research_standard" && action.quick) {
        // 快速研究 never replaces a full research, as in the chat about the whole map.
        if (this.cardContext.hasFullResearch(id)) {
          reason = t("ui.map_chat_skip_full_kept");
          noticed = false;
          continue;
        }
        const run = await this.host.researchAll().briefCard(target, signal, action.direction, {
          ...(action.images ? { pictures: "search" as const } : action.imagesOff ? { pictures: "none" as const } : {}),
          ...(action.videos ? { videos: true } : action.videosOff ? { videos: false } : {}),
          ...(noSources ? { noSources } : {}),
          choice
        });
        const topic = run.kind === "settled" ? run.topics.find(item => item.id === id) : undefined;
        if (topic?.status === "succeeded") {
          done++;
          quick++;
          if (topic.answer) answers.push(topic.answer);
        } else {
          reason = topic?.error ?? t("ui.shallow_research_did_not_start");
          noticed = false;
        }
      } else if (action.action === "research_standard") {
        const run = await this.topicChatWork.runTopicChatResearch(
          target,
          language,
          action.direction,
          signal,
          undefined,
          undefined,
          true,
          {
            ...(action.images ? { visualMode: "on" as const } : action.imagesOff ? { visualMode: "off" as const } : {}),
            ...(action.videos ? { videoMode: "on" as const } : action.videosOff ? { videoMode: "off" as const } : {}),
            ...(action.check ? { check: true as const } : {}),
            ...(noSources ? { noSources } : {})
          },
          choice
        );
        if (run.result?.checkAnswer) answers.push(run.result.checkAnswer);
        if (run.result) done++;
        else if (run.failure) {
          reason = run.failure;
          noticed = false;
        }
        tallyResearch(web, run.result);
      } else if (action.action === "expand") {
        const expanded: { outcome?: ChatExpandOutcome } = {};
        await this.plugin.confirmAiUsage(choice.model, async () => {
          expanded.outcome = await this.chatParts.chatExpand(target, action.direction, signal, undefined, [], choice, {
            noSources
          });
        });
        const { outcome } = expanded;
        if (!outcome) {
          reason = t("ui.map_chat_skip_unavailable");
          noticed = false;
        } else if (outcome.status === "succeeded") done++;
        else if (outcome.status === "failed") {
          reason = outcome.reason;
          noticed = true;
        }
      } else if (action.action === "synthesize") {
        let written = false;
        await this.startSynthesis(
          target,
          {
            ...chatSynthesisOptions({
              outputLanguage: language,
              referenceGroups: await this.cardContext.readMapSourceGroups(signal, {
                cards: [target.id],
                text: action.direction ?? "",
                ...(noSources ? { ownNotes: false } : {})
              })
            }),
            signal,
            runOnce: choice,
            onProgress: () => {},
            onAnswer: text => answers.push(text)
          },
          action.direction,
          message => {
            reason = message;
            noticed = false;
          },
          () => {},
          {
            isOpen: () => false,
            chatTells: true,
            onWritten: () => {
              written = true;
            }
          }
        );
        if (written) done++;
      }
    }
    const lines = [
      ...(quick ? [t("ui.map_chat_auto_applied_quick_research_0", quick)] : []),
      ...researchWebLines(web).map(line => line.text),
      ...answers
    ];
    return done
      ? { status: "done", ...(lines.length ? { web: lines } : {}) }
      : { status: "failed", reason, ...(noticed ? { noticed } : {}) };
  }
  topicChatOpenFor(entry: TopicChatEntry): boolean {
    return this.windowFor(entry) !== null;
  }
  /** The window that shows this conversation now (the chat window for work sent from it), or null. */
  windowFor(entry: TopicChatEntry): Pick<TopicChatWindow, "setInputText"> | null {
    if (entry.chat) return entry.chat.shown() ? entry.chat : null;
    return this.topicChatOpen?.entry === entry ? this.topicChatOpen.win : null;
  }
}
