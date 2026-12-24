import { TFile, type App, type Editor } from "obsidian";
import { findAnnotatedImage } from "./canvas-items";
import { readKnowledgeRefs } from "./knowledge-refs";
import { contentHash } from "../../core/map-chat-context";
import { planChainOf } from "../../core/map-chat-chain";
import { normalizeVaultPath } from "../../core/map-chat-guard";
import { MapChatFiles } from "../../core/map-chat-files";
import type { TopicKind } from "../../note-values";
import { t } from "../../i18n";
import type VisualAgentMapPlugin from "../../main";
import type { MapSession } from "./session/map-session";
import type { MapWrite } from "./map-write";
import type { MapLayout } from "./map-layout";
import type { MapCamera } from "./map-camera";
import type { TopicCreate } from "./topic-create";
import type { TopicMove } from "./topic-move";
import type { TopicRemoval } from "./topic-removal";
import type { TopicSelection } from "./topic-selection";
import type { HistoryTravel } from "./history-travel";
import type { RunAvailability } from "./run-availability";
import type { CardTaskContext } from "./card-task-context";
import type { MapChatPanel } from "./map-chat";
import type { PlanPreview } from "./chat-plan-overlay";
import type { ChatRequest } from "./chat-request";
import type { ChatRecords } from "./chat-records";
import type { ChatMapSwitch } from "./chat-map-switch";
import type { ChatRollup } from "./chat-rollup";
import type { ChatHighlight } from "./chat-highlight";
import type { ChatPicture } from "./chat-picture";
import type { ChatImagesStart } from "./chat-images-start";
import type { ChatImageFinder } from "./chat-image-finder";
import type { ChatActionStart } from "./chat-action-start";
import { chatRefTitles } from "./chat-action-label";
import { ChatActionWriter, type ChatWriterPorts } from "./chat-action-writer";
import { ChatControl, type ChatControlHost } from "./chat-controller";
import { ChatReplyBatch } from "./chat-reply-batch";
import { ChatReplyLater } from "./chat-reply-later";
import { ChatReplyLayout } from "./chat-reply-layout";
import { ChatReplyLoop } from "./chat-reply-loop";
import { ChatTurnState } from "./chat-turn-state";
import { ChatUndo } from "./chat-undo";
import { ChatWriteBatch, type ChatWriteBatchHost } from "./chat-write-batch";
import { ChatWriteGate, type ChatWriteGateHost } from "./chat-write-gate";
import { MapChatChainRunner, type MapChatChainPorts } from "./map-chat-chain-run";
import { MapChatConversation, type MapChatConversationPorts } from "./map-chat-conversation";

/** The open map of a turn: what it reads, how it writes, and the undo step the writes leave. */
export interface ChatTurnMap {
  session(): MapSession;
  closed(): boolean;
  notesLoading(): boolean;
  app(): App;
  /** The vault behind the map, and the one queue its writes wait in. */
  store(): Pick<VisualAgentMapPlugin, "repo" | "mutate" | "orphansAdopted" | "logs" | "mermaidSyntax" | "modelLabel"> &
    ReturnType<ChatWriteBatchHost["plugin"]>;
  write(): Pick<
    MapWrite,
    "mapChange" | "beginMapTransaction" | "noteChange" | "newCard" | "readMadeNotes" | "adoptSavedMap" | "hydrate"
  >;
  cards(): Pick<
    CardTaskContext,
    "relationsEnabled" | "topicKindOf" | "hypothesisLeaningOf" | "hypothesisStrengthOf" | "usageMapField"
  >;
  tree(): Pick<TopicCreate, "addNode"> &
    Pick<TopicMove, "moveTopic" | "chatMoveBefore" | "chatReorderChildren"> &
    Pick<TopicRemoval, "removeToUnassignedEntry">;
  /** Which cards may be written now, and their notes as the vault has them. */
  locks(): Pick<
    RunAvailability,
    "isMerging" | "aiLockReason" | "freshNotes" | "freshNotesOf" | "researchCallBasis" | "chatChoice"
  >;
  history(): Pick<HistoryTravel, "chatCanonicalDetailOf" | "closeChatReply" | "travelBackTo">;
  /** Why a plan made for this map cannot be applied now (another map, read-only here), or null. */
  planBlock(anchor: { path: string; id: string | undefined }): string | null;
  readFile(path: string): Promise<{ file: TFile; text: string; editor: Editor | null } | null>;
  gate: Pick<ChatWriteGateHost, "cardsOnTab" | "writebackHooks">;
  /** The picture book of this map: its plan is changed by the book, never by the map writer. */
  book: Pick<ChatWriterPorts, "applyBookPlanEdit" | "applyBookThreadEdit" | "applyBookStructureEdit"> &
    Required<Pick<MapChatConversationPorts, "bookGate1Confirm" | "bookProgressAnswer">>;
}

/** The AI of a turn: asking it, whether it may be asked, and the work that runs beside the conversation. */
export interface ChatTurnAi
  extends
    Pick<
      MapChatConversationPorts,
      "requestChat" | "modelChoice" | "usageNoticePending" | "registerTask" | "unregisterTask"
    >,
    Required<Pick<MapChatConversationPorts, "aiBlocked">> {
  /** `hooks`: what the caller says while a notice is open (see {@link MapChatConversationPorts.confirmAiUsage}). */
  confirmAiUsage: VisualAgentMapPlugin["confirmAiUsage"];
  taskKey(): string;
  stopResearch(key: string): void;
  /** Improving a draft and starting the AI process while the user types. */
  drafts(): ReturnType<ChatControlHost["plugin"]>;
}

/** What a turn shows: the conversation, and what it draws and moves on the canvas. */
export interface ChatTurnShow {
  panel(): MapChatPanel | null;
  preview(): Pick<PlanPreview, "show" | "clear">;
  /** The view the reply runs in: its repaints wait while a long reply is written. */
  view: ChatWriteBatchHost["view"];
  render(): void;
  /** A repaint that is held back happens now: the step after it measures the cards. */
  flushRender(): void;
  layout(): Pick<
    MapLayout,
    | "arrangeAll"
    | "placesLocally"
    | "cardHeightOf"
    | "cardWidthOf"
    | "cardsGrewLate"
    | "placeRingMember"
    | "solveRingsIn"
    | "arrangeBranchNodes"
  >;
  camera(): Pick<MapCamera, "focusNode" | "fitCards" | "wholeZoom">;
  selection(): Pick<TopicSelection, "state">;
  /** Moves the conversation between the opening screen and its window. */
  relocate(): void;
  notice(text: string): void;
  /** A send that broke in a way no turn reports. */
  failed(error: unknown): void;
  refLabel(id: string): string | null;
  pickKind(ids: string[], kind: TopicKind): Promise<void>;
}

/** Chat parts the view still owns; they move in here next, and this goes away. */
export interface ChatTurnNeighbours {
  request(): Pick<ChatRequest, "buildChatRequest" | "chatTopicState" | "foundForReply">;
  records(): Pick<
    ChatRecords,
    "session" | "acceptChatRead" | "markOwnFilesRecorded" | "begin" | "end" | "newFile" | "sourcesMarkedIn"
  >;
  mapSwitch(): Pick<ChatMapSwitch, "create" | "rename" | "open">;
  rollup(): Pick<ChatRollup, "finalFacts" | "plan" | "card" | "finalQuestions" | "rewrites">;
  highlight(): Pick<ChatHighlight, "selectReply" | "showChatAddedHint">;
  picture(): Pick<ChatPicture, "chatImageId" | "chatImageNotice" | "chatSelectedImage">;
  imagesStart(): Pick<ChatImagesStart, "chatPlaceCanvasImage">;
  imageFinder(): Pick<ChatImageFinder, "stopAll">;
  actions(): Pick<ChatActionStart, "runChatSelection">;
  /** The path is inside the folder of the map the chat is on. */
  insideMapFolder(key: string): boolean;
}

export interface ChatTurnsHost {
  map: ChatTurnMap;
  ai: ChatTurnAi;
  show: ChatTurnShow;
  rest: ChatTurnNeighbours;
}

/**
 * The map chat's turns. One turn: the message and its references become a request, the AI answers, the actions it asked for are written
 * to the map as one undo step, and the panel is told. What a turn needs of the map, the AI and the screen are three ports, so a
 * test runs whole turns on a session and an AI of its own, without a view (tests/steps-chat-turns.cjs). The parts below find
 * each other here, not through the view.
 */
export class ChatTurns {
  /** What the conversation and its current turn remember. */
  readonly state: ChatTurnState;
  /** The files of this conversation: what it wrote, what the user dragged in, what it may read back. */
  readonly files: MapChatFiles;
  /** Sends, stops, the plan that waits for a yes, and the order of all of them. */
  readonly conversation: MapChatConversation;
  /** The rounds that go on by themselves after a reply. */
  readonly chain: MapChatChainRunner;
  readonly control: ChatControl;
  /** Writes a reply's actions one at a time. */
  readonly writer: ChatActionWriter;
  /** Repaints and re-reads held while a long reply is written. */
  readonly batch: ChatWriteBatch;
  readonly gate: ChatWriteGate;
  /** Applies a reply: its order, its writes, where its cards land, and what runs after the writes. */
  readonly replyLoop: ChatReplyLoop;
  readonly replyBatch: ChatReplyBatch;
  readonly replyLayout: ChatReplyLayout;
  readonly replyLater: ChatReplyLater;
  readonly undo: ChatUndo;

  constructor(private readonly host: ChatTurnsHost) {
    const { map, show, rest } = host;
    const session = (): MapSession => map.session();
    const closed = (): boolean => map.closed();
    const store = (): ReturnType<ChatTurnMap["store"]> => map.store();
    this.files = new MapChatFiles({
      read: async key => {
        const source = await map.readFile(key);
        return source ? { path: source.file.path, text: source.text } : null;
      },
      mapFolder: () => normalizeVaultPath(store().repo.topicRoot(session().path))
    });
    this.state = new ChatTurnState({ chatLog: () => rest.records(), chatFiles: () => this.files });
    this.writer = new ChatActionWriter(this.writerPorts());
    this.batch = new ChatWriteBatch({ view: show.view, plugin: store, render: () => show.render() });
    this.gate = new ChatWriteGate({
      app: () => map.app(),
      session,
      writer: this.writer,
      cardsOnTab: () => map.gate.cardsOnTab(),
      writebackHooks: () => map.gate.writebackHooks()
    });
    this.replyBatch = new ChatReplyBatch({
      plugin: store,
      session,
      chatBatch: () => this.batch,
      closed,
      adoptSavedMap: saved => map.write().adoptSavedMap(saved),
      render: () => show.render(),
      beginMapTransaction: () => map.write().beginMapTransaction(),
      newCard: (...args) => map.write().newCard(...args),
      readMadeNotes: (...args) => map.write().readMadeNotes(...args)
    });
    this.replyLayout = new ChatReplyLayout({
      session,
      chatHighlight: () => rest.highlight(),
      closed,
      flushChatRender: () => show.flushRender(),
      placesLocally: (...args) => show.layout().placesLocally(...args),
      mapChange: (...args) => map.write().mapChange(...args),
      arrangeAll: (...args) => show.layout().arrangeAll(...args),
      cardHeightOf: () => show.layout().cardHeightOf,
      cardWidthOf: () => show.layout().cardWidthOf,
      cardsGrewLate: (...args) => show.layout().cardsGrewLate(...args),
      placeRingMember: (...args) => show.layout().placeRingMember(...args),
      solveRingsIn: (...args) => show.layout().solveRingsIn(...args),
      camera: () => show.camera(),
      arrangeBranchNodes: (...args) => show.layout().arrangeBranchNodes(...args)
    });
    this.replyLater = new ChatReplyLater({
      plugin: store,
      session,
      cardContext: () => map.cards(),
      mapSwitch: () => rest.mapSwitch(),
      chatActions: () => rest.actions(),
      chatWriter: () => this.writer,
      chat: () => show.panel(),
      chatRequest: () => rest.request(),
      runAvailability: () => map.locks(),
      closed,
      chatApplying: () => this.conversation.applying,
      sendMapChat: (...args) => this.control.sendMapChat(...args),
      chatPickKind: (...args) => show.pickKind(...args),
      knowledgeRefLabel: id => show.refLabel(id)
    });
    this.replyLoop = new ChatReplyLoop({
      plugin: store,
      session,
      chatTurn: () => this.state,
      chatFiles: () => this.files,
      chatBatch: () => this.batch,
      chatLog: () => rest.records(),
      chatReplyLater: () => this.replyLater,
      chatImageStart: () => rest.imagesStart(),
      mapSwitch: () => rest.mapSwitch(),
      chatGate: () => this.gate,
      chatReplyBatch: () => this.replyBatch,
      chatReplyLayout: () => this.replyLayout,
      chatHighlight: () => rest.highlight(),
      closed,
      closeReply: (...args) => map.history().closeChatReply(...args)
    });
    this.undo = new ChatUndo({
      app: () => map.app(),
      plugin: store,
      session,
      chatTurn: () => this.state,
      chatPicture: () => rest.picture(),
      chatRequest: () => rest.request(),
      chat: () => show.panel(),
      applying: () => this.conversation.applying,
      travelBackTo: step => map.history().travelBackTo(step),
      closed,
      readChatFile: path => map.readFile(path)
    });
    this.chain = new MapChatChainRunner(this.chainPorts());
    this.conversation = new MapChatConversation(this.conversationPorts());
    this.control = new ChatControl({
      plugin: () => host.ai.drafts(),
      chat: () => show.panel(),
      chatPicture: () => rest.picture(),
      chatTurn: () => this.state,
      chatLog: () => rest.records(),
      chatImageFinder: () => rest.imageFinder(),
      chatChainRunner: () => this.chain,
      mapChatConversation: () => this.conversation,
      planPreview: () => show.preview(),
      selection: () => show.selection(),
      cardContext: () => map.cards()
    });
  }
  private writerPorts(): ChatWriterPorts {
    const { map, show, rest } = this.host;
    const session = (): MapSession => map.session();
    return {
      map: () => session().map,
      bookOutline: () => !!show.panel()?.bookOutline,
      path: () => session().path,
      plugin: () => map.store(),
      notes: () => session().notes,
      history: () => session().history,
      isMerging: nodeId => map.locks().isMerging(nodeId),
      relationsEnabled: () => map.cards().relationsEnabled(),
      topicKindOf: id => map.cards().topicKindOf(id),
      hypothesisLeaningOf: id => map.cards().hypothesisLeaningOf(id),
      hypothesisStrengthOf: id => map.cards().hypothesisStrengthOf(id),
      mapChange: (change, rebuildDerivedData) => map.write().mapChange(change, rebuildDerivedData),
      beginMapTransaction: () => map.write().beginMapTransaction(),
      app: () => map.app(),
      aiLockReason: (op, ids, fresh, options) => map.locks().aiLockReason(op, ids, fresh, options),
      canonicalDetailOf: node => map.history().chatCanonicalDetailOf(node),
      freshNotes: () => map.locks().freshNotes(),
      freshNotesOf: ids => map.locks().freshNotesOf(ids),
      topicState: (id, fresh) => rest.request().chatTopicState(id, fresh),
      addNode: (
        parentNode,
        suggestedTitle,
        rebuildDerivedData,
        focus,
        kind,
        keyboardFocus,
        hypothesisStart,
        summary,
        prompt
      ) => {
        const batch = session().staging;
        return map
          .tree()
          .addNode(
            parentNode,
            suggestedTitle,
            rebuildDerivedData,
            focus,
            kind,
            keyboardFocus,
            hypothesisStart,
            undefined,
            { summary, ...(prompt ? { prompt } : {}), refused: () => !!batch?.abandoned }
          );
      },
      noteChange: (node, patch) =>
        map
          .write()
          .noteChange(
            node,
            patch,
            undefined,
            patch.summary !== undefined || patch.detail !== undefined ? true : "lock"
          ),
      moveTopic: (node, parent) => map.tree().moveTopic(node, parent),
      removeToUnassignedEntry: (node, branch, adopterId) => map.tree().removeToUnassignedEntry(node, branch, adopterId),
      chatMoveBefore: (node, parent, before) => map.tree().chatMoveBefore(node, parent, before),
      chatReorderChildren: (parent, ids) => map.tree().chatReorderChildren(parent, ids),
      arrangeAll: target => show.layout().arrangeAll(target),
      focusNode: target => show.camera().focusNode(target),
      flushChatRender: () => show.flushRender(),
      readChatFile: path => map.readFile(path),
      chatFileText: path => this.undo.chatFileText(path),
      chatUndoRefusal: () => this.undo.chatUndoRefusal(),
      chatReadableNow: key => this.files.readableNow(key),
      attachedReadOnly: (key, baseline) =>
        this.files.isAttached(key) && !this.state.chatChipPaths.get(baseline)?.has(key) && !rest.insideMapFolder(key),
      noteChatOwnFile: (path, text, created) => {
        if (this.files.noteWrite(path, text, created)) rest.records().markOwnFilesRecorded(this.state.chatLastRecord);
      },
      fileOf: path => {
        const file = map.app().vault.getAbstractFileByPath(path);
        return file instanceof TFile ? file : null;
      },
      applyBookPlanEdit: (...args) => map.book.applyBookPlanEdit(...args),
      applyBookThreadEdit: (...args) => map.book.applyBookThreadEdit(...args),
      applyBookStructureEdit: (...args) => map.book.applyBookStructureEdit(...args)
    };
  }
  private chainPorts(): MapChatChainPorts {
    const { map, ai, show, rest } = this.host;
    return {
      panel: () => show.panel(),
      closed: () => map.closed(),
      applying: () => this.conversation.applying,
      notesLoading: () => map.notesLoading(),
      path: () => map.session().path,
      map: () => map.session().map,
      selectionIds: () => this.control.chatSelectionIds(),
      imageExists: id => !!findAnnotatedImage(map.session().map?.canvasItems ?? [], id),
      autoApply: () => this.state.chatAutoApply,
      researchBasis: () => map.locks().researchCallBasis(),
      lastRecord: () => this.state.chatLastRecord,
      stopResearch: key => ai.stopResearch(key),
      titleOf: id => map.session().notes.get(id)?.title ?? id,
      finalFacts: input => rest.rollup().finalFacts(input),
      rollupPlan: changed => rest.rollup().plan(changed),
      rollupCard: (id, signal) => rest.rollup().card(id, signal),
      rollupModel: () => map.locks().chatChoice().model,
      confirmUsage: (model, run) => ai.confirmAiUsage(model, run),
      finalOpen: ids =>
        rest
          .rollup()
          .finalQuestions()
          .some(question => ids.includes(question.id) && question.open),
      refresh: async () => {
        await map.write().hydrate();
      },
      flushSteers: send => this.conversation.flushSteers(send),
      send: (...args) => {
        void this.control.sendMapChat(...args).catch(error => show.failed(error));
      }
    };
  }
  private conversationPorts(): MapChatConversationPorts {
    const { map, ai, show, rest } = this.host;
    const open = (): MapSession["map"] => map.session().map;
    return {
      panel: () => show.panel(),
      closed: () => map.closed(),
      path: () => map.session().path,
      map: open,
      chain: () => this.chain,
      plans: () => rest.records().session.plans,
      showPreview: (...args) => show.preview().show(...args),
      clearPreview: () => show.preview().clear(),
      applyBlock: anchor => map.planBlock(anchor),
      mergeBlock: ids => (ids.some(id => map.locks().isMerging(id)) ? t("ui.merge_locked") : null),
      targetStamps: async ids => {
        const stamps: Record<string, string> = {};
        for (const id of ids) {
          const node = open()?.nodes.find(item => item.id === id);
          if (!node) continue;
          const text = await this.undo.chatFileText(node.path).catch(() => "unreadable");
          stamps[id] = `${node.parentId ?? ""}|${text === null ? "missing" : contentHash(text)}`;
        }
        return stamps;
      },
      endBlock: ids => {
        const shown = open();
        return shown &&
          ids.some(
            id => !shown.nodes.some(node => node.id === id) && !readKnowledgeRefs(shown).some(ref => ref.id === id)
          )
          ? t("ui.map_chat_impact_missing")
          : null;
      },
      refTitles: actions => chatRefTitles(actions),
      actionLabel: (action, refTitles, selection) => this.replyLater.chatActionLabel(action, refTitles, selection),
      applyActions: (...args) => this.replyLoop.applyMapChatActions(...args),
      notesLoading: () => map.notesLoading(),
      selectionIds: () => this.control.chatSelectionIds(),
      imageId: () => rest.picture().chatImageId,
      modelChoice: () => ai.modelChoice(),
      aiBlocked: () => ai.aiBlocked(),
      usageNoticePending: model => ai.usageNoticePending(model),
      buildRequest: async (message, origin, signal, choice) => ({
        ...(await rest.request().buildChatRequest(message, show.panel()!, origin, signal, choice)),
        ...map.cards().usageMapField()
      }),
      confirmAiUsage: (model, run, hooks) => ai.confirmAiUsage(model, run, hooks),
      rollupRewrites: (run, actions) => rest.rollup().rewrites(run, actions),
      briefFallback: request => this.state.chatBriefFallback.get(request.context) ?? "",
      briefAnyCard: request => this.state.chatBriefMayApply.has(request.context),
      beginRecord: (turn, request, origin) => rest.records().begin(show.panel()!, turn, request, origin),
      endRecord: (status, fields) => rest.records().end(status, fields),
      markLogged: answer => rest.records().session.markLogged(answer),
      taskKey: () => ai.taskKey(),
      registerTask: (key, controller) => ai.registerTask(key, controller),
      unregisterTask: key => ai.unregisterTask(key),
      relocate: () => show.relocate(),
      modelLabel: model => map.store().modelLabel(model),
      requestChat: (...args) => ai.requestChat(...args),
      researchSent: () => this.state.chatResearchSent,
      autoApply: () => this.state.chatAutoApply,
      planOptions: (run, request) => {
        const { path } = map.session();
        return {
          ...map.locks().researchCallBasis(),
          imageMode: this.control.chatImageMode(),
          imageAttached: !!request.imageDataUrl,
          chain: planChainOf(run.state),
          autoApply: this.state.chatAutoApply,
          mapFolder: path.slice(0, Math.max(0, path.lastIndexOf("/"))),
          readablePaths: this.files.readablePaths(),
          callsSoFar: run.state.calls,
          chatStartedResearch: this.state.chatStartedResearch,
          chatReadSources: this.state.chatReadsSources || request.context.mapSourcesSent === true,
          ...this.state.firstTurn(request.context),
          trusted: {
            createdIds: run.createdIds,
            researchedIds: new Set(
              [...this.state.chatResearched].filter(([, info]) => info.status === "succeeded").map(([id]) => id)
            )
          }
        };
      },
      replyEntry: () => this.undo.chatReplyEntry(),
      markTurn: (origin, request) => this.undo.markChatTurn(origin, request),
      errorText: error => this.control.chatErrorText(error),
      notice: text => show.notice(text),
      bookGate1Confirm: () => map.book.bookGate1Confirm(),
      bookProgressAnswer: () => map.book.bookProgressAnswer(),
      send: (...args) => this.control.sendMapChat(...args)
    };
  }
}
