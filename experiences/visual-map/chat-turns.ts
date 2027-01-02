import type { NoteCheckHere } from "./note-check-view";
import type { ChatView } from "./chat-view";
import { TFile, type App, type Editor } from "obsidian";
import { findAnnotatedImage } from "./canvas-items";
import { readKnowledgeRefs } from "./knowledge-refs";
import { contentHash } from "../../core/map-chat-context";
import { planChainOf } from "../../core/map-chat-chain";
import { normalizeVaultPath } from "../../core/map-chat-guard";
import { atPresentPath, MapChatFiles } from "../../core/map-chat-files";
import type { TopicKind } from "../../note-values";
import { t } from "../../i18n";
import type VisualAgentMapPlugin from "../../main";
import type { MapSession } from "./session/map-session";
import type { MapWrite } from "./map-write";
import type { MapLayout } from "./map-layout";
import type { LayoutControls } from "./layout-controls";
import type { MapCamera } from "./map-camera";
import type { TopicCreate } from "./topic-create";
import type { TopicMove } from "./topic-move";
import type { TopicRemoval } from "./topic-removal";
import type { TopicSelection } from "./topic-selection";
import type { HistoryTravel } from "./history-travel";
import type { RunAvailability } from "./run-availability";
import type { CardTaskContext } from "./card-task-context";
import type { MapChatCovers, MapChatHost } from "./map-chat-types";
import type { TransactionEntry } from "./map-transaction";
import type { PlanPreview } from "./chat-plan-overlay";
import { ChatRequest, type ChatRequestHost } from "./chat-request";
import { ChatRecords, type ChatRecordsHost } from "./chat-records";
import { ChatMapSwitch, type ChatMapSwitchHost } from "./chat-map-switch";
import { ChatRollup, type ChatRollupHost } from "./chat-rollup";
import type { ChatHighlight } from "./chat-highlight";
import type { ChatPicture } from "./chat-picture";
import { resolveCover } from "./card-cover";
import { ChatCoverFinder, type ChatCoverHost } from "./chat-cover-finder";
import { ChatCoverWrites } from "./chat-cover-writes";
import { ChatImagesStart } from "./chat-images-start";
import { ChatImageFinder, type ChatImagePorts } from "./chat-image-finder";
import { ChatActionStart } from "./chat-action-start";
import { ChatResearchRun, type ChatResearchHost } from "./chat-research-run";
import { ChatExpander, type ChatExpanderHost } from "./chat-expand";
import { ChatCombine, type ChatCombineHost } from "./chat-combine";
import { ChatImageWrites, type ChatImageWritesHost } from "./chat-image-writes";
import { chatRefTitles } from "./chat-action-label";
import { ChatActionWriter, type ChatWriterPorts } from "./chat-action-writer";
import { ChatControl, type ChatControlHost } from "./chat-controller";
import { ChatReplyBatch } from "./chat-reply-batch";
import { ChatReplyLater } from "./chat-reply-later";
import { ChatReplyLayout } from "./chat-reply-layout";
import { ChatReplyLoop } from "./chat-reply-loop";
import { ChatTurnState, type TurnHandOver } from "./chat-turn-state";
import { ChatUndo } from "./chat-undo";
import { ChatWriteBatch, type ChatWriteBatchHost } from "./chat-write-batch";
import { ChatWriteGate, type ChatWriteGateHost } from "./chat-write-gate";
import { MapChatChainRunner, type ChatChainRun, type MapChatChainPorts } from "./map-chat-chain-run";
import type { MapChatTurnRecord } from "./map-chat-turn-record";
import type { ChatReplyStep } from "./merge-drafts";
import { MapChatConversation, type MapChatConversationPorts } from "./map-chat-conversation";

/** The open map of a turn: what it reads, how it writes, and the undo step the writes leave. */
export interface ChatTurnMap {
  session(): MapSession;
  closed(): boolean;
  notesLoading(): boolean;
  app(): App;
  /** The vault behind the map, and the one queue its writes wait in. */
  store(): Pick<VisualAgentMapPlugin, "repo" | "mutate" | "orphansAdopted" | "logs" | "mermaidSyntax" | "modelLabel"> &
    ReturnType<ChatWriteBatchHost["plugin"]> &
    ReturnType<ChatRequestHost["plugin"]> &
    ReturnType<ChatRecordsHost["plugin"]> &
    ReturnType<ChatResearchHost["plugin"]> &
    ReturnType<ChatExpanderHost["plugin"]> &
    ReturnType<ChatCombineHost["plugin"]> &
    ChatMapSwitchHost["plugin"] &
    ChatImageWritesHost["plugin"] & { coverSources: ReturnType<ChatCoverHost["sources"]> };
  write(): Pick<
    MapWrite,
    | "mapChange"
    | "beginMapTransaction"
    | "noteChange"
    | "newCard"
    | "readMadeNotes"
    | "adoptSavedMap"
    | "hydrate"
    | "refreshAfterSavedChange"
  >;
  cards(): Pick<
    CardTaskContext,
    | "relationsEnabled"
    | "topicKindOf"
    | "hypothesisLeaningOf"
    | "hypothesisStrengthOf"
    | "usageMapField"
    | "basisRelations"
  > &
    ReturnType<ChatRequestHost["cards"]> &
    ReturnType<ChatResearchHost["cards"]> &
    ReturnType<ChatExpanderHost["cards"]> &
    ReturnType<ChatCombineHost["cards"]>;
  tree(): Pick<TopicCreate, "addNode"> &
    Pick<TopicMove, "moveTopic" | "chatMoveBefore" | "chatReorderChildren"> &
    Pick<TopicRemoval, "removeToUnassignedEntry" | "removalHeldBy"> &
    Pick<LayoutControls, "setFolded">;
  /** Which cards may be written now, and their notes as the vault has them. */
  locks(): Pick<
    RunAvailability,
    "isMerging" | "aiLockReason" | "freshNotes" | "freshNotesOf" | "researchCallBasis" | "chatChoice"
  > &
    ReturnType<ChatRequestHost["runAvailability"]> &
    ReturnType<ChatResearchHost["runAvailability"]> &
    ReturnType<ChatCombineHost["runAvailability"]>;
  history(): Pick<HistoryTravel, "chatCanonicalDetailOf" | "closeChatReply" | "travelBackTo" | "updateHistoryButtons">;
  /** Why a plan made for this map cannot be applied now (another map, read-only here), or null. */
  planBlock(anchor: { path: string; id: string | undefined }): string | null;
  readFile(path: string): Promise<{ file: TFile; text: string; editor: Editor | null } | null>;
  gate: Pick<ChatWriteGateHost, "cardsOnTab" | "writebackHooks">;
  /** The card stands on a tab (a tab is not researched and changes no tree). */
  onTab(id: string): boolean;
  /** The path is inside the folder of the map the chat is on. */
  insideMapFolder(key: string): boolean;
  /** The cards of other maps shown here, as they were found, and the order the user sees siblings in. */
  refResolved: ChatRequestHost["refResolved"];
  onScreenSiblingOrder: ChatRequestHost["onScreenSiblingOrder"];
  /** Another map in this tab, this map's name, and a card of another map. */
  maps: Pick<ChatMapSwitchHost, "openMapInMutation" | "renameMapTo" | "runningWorkBesideTurn"> &
    Pick<ChatRequestHost, "locateCrossMapCard">;
  /** The canvas as a place for a new picture. */
  canvas: ChatImageWritesHost["canvas"];
  /** The picture book of this map: its plan is changed by the book, never by the map writer. */
  book: Pick<ChatWriterPorts, "applyBookPlanEdit" | "applyBookThreadEdit" | "applyBookStructureEdit"> &
    Pick<ChatRequestHost, "bookPlanChatDeps"> &
    Required<Pick<MapChatConversationPorts, "bookGate1Confirm" | "bookProgressAnswer">>;
}

/** The card work a reply starts and the map carries out: it goes on beside the conversation. */
export interface ChatTurnWork
  extends
    Pick<ChatResearchHost, "startMultiResearch">,
    Pick<ChatExpanderHost, "outlineAi">,
    Pick<ChatCombineHost, "cardRuns" | "selectionSynthesis" | "mergeFlow" | "startSynthesis" | "owner">,
    Pick<ChatRollupHost, "integrate"> {
  /** The chat's rounds ended and left new cards: work that follows, behind the map. */
  mapMade?(made: MadeMap): void;
}

/** What the rounds of one message left on the map. */
export interface MadeMap {
  run: ChatChainRun;
  /** The record of the last turn, and the step its writes can be undone with. */
  record: MapChatTurnRecord | null;
  replyStep: ChatReplyStep | undefined;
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
  searchImages: VisualAgentMapPlugin["searchImages"];
  work: ChatTurnWork;
  taskKey(): string;
  stopResearch(key: string): void;
  /** Improving a draft and starting the AI process while the user types. */
  drafts(): ReturnType<ChatControlHost["plugin"]>;
}

/** What a turn shows: the conversation, and what it draws and moves on the canvas. */
export interface ChatTurnShow {
  panel(): ChatView | null;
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
  selection(): Pick<TopicSelection, "state" | "chatSelect">;
  canSelectTopics(): boolean;
  presentation(): object | null;
  /** The marks on the canvas: the cards the chat works on, and a reply's new branch. */
  highlight(): Pick<ChatHighlight, "selectReply" | "showChatAddedHint" | "chatSelect" | "chatTargetIds">;
  /** The canvas picture the next message is about. */
  picture(): Pick<
    ChatPicture,
    "chatImageId" | "chatImageNotice" | "chatSelectedImage" | "readChatImage" | "clearChatImage"
  >;
  /** Moves the conversation between the opening screen and its window. */
  relocate(): void;
  /** 核對 of an answer's card, and what it came to. */
  noteCheck(): Pick<NoteCheckHere, "start" | "ofAnswer" | "hasRest">;
  notice(text: string): void;
  /** A send that broke in a way no turn reports. */
  failed(error: unknown): void;
  refLabel(id: string): string | null;
  pickKind(ids: string[], kind: TopicKind): Promise<void>;
}

/** The part of the panel's host that a turn answers. */
export type ChatTurnControls = Required<
  Pick<
    MapChatHost,
    | "selectedIds"
    | "prewarm"
    | "send"
    | "stop"
    | "steer"
    | "retry"
    | "runningModel"
    | "resumeChain"
    | "rerunBatch"
    | "skipOpen"
    | "lookUpAgain"
    | "checkSources"
    | "sourceCheck"
    | "imageMode"
    | "improvePrompt"
    | "replyUndoState"
    | "undoReply"
    | "stopWorkOf"
    | "saveTranscript"
    | "autoApply"
    | "setAutoApply"
    | "newConversation"
    | "resumeSummary"
  >
>;
export type CardChatParts = Pick<ChatRequest, "chatTopicState" | "chatMapSources"> &
  Pick<ChatExpander, "chatExpand" | "expandEach" | "expandEachOffer"> &
  Pick<MapChatConversationPorts, "errorText">;

export interface ChatTurnsHost {
  map: ChatTurnMap;
  ai: ChatTurnAi;
  show: ChatTurnShow;
}

/**
 * The map chat's turns. One turn: the message and its references become a request, the AI answers, the actions it asked for are written
 * to the map as one undo step, and the panel is told. What a turn needs of the map, the AI and the screen are three ports, so a
 * test runs whole turns on a session and an AI of its own, without a view (tests/steps-chat-turns.cjs). The parts below find
 * each other here, not through the view.
 */
export class ChatTurns {
  /** What the conversation and its current turn remember. */
  private readonly state: ChatTurnState;
  /** The files of this conversation: what it wrote, what the user dragged in, what it may read back. */
  private readonly files: MapChatFiles;
  /** Sends, stops, the plan that waits for a yes, and the order of all of them. */
  private readonly conversation: MapChatConversation;
  /** The rounds that go on by themselves after a reply. */
  private readonly chain: MapChatChainRunner;
  private readonly control: ChatControl;
  /** Writes a reply's actions one at a time. */
  readonly writer: ChatActionWriter;
  /** Repaints and re-reads held while a long reply is written. */
  private readonly batch: ChatWriteBatch;
  private readonly gate: ChatWriteGate;
  /** Applies a reply: its order, its writes, where its cards land, and what runs after the writes. */
  private readonly replyLoop: ChatReplyLoop;
  private readonly replyBatch: ChatReplyBatch;
  private readonly replyLayout: ChatReplyLayout;
  private readonly replyLater: ChatReplyLater;
  private readonly undo: ChatUndo;
  /** What a message sends: the outline, the attachments, past cards and map sources. */
  private readonly request: ChatRequest;
  /** The conversation's record files and what is marked in them. */
  private readonly records: ChatRecords;
  /** The maps the chat creates, renames and opens, and which map its conversation belongs to. */
  private readonly mapSwitch: ChatMapSwitch;
  /** The roll-up of final questions. */
  private readonly rollup: ChatRollup;
  /** Starts a reply's card actions: research, expand, integrate and merge, pictures. */
  private readonly actions: ChatActionStart;
  private readonly research: ChatResearchRun;
  private readonly expander: ChatExpander;
  private readonly combine: ChatCombine;
  /** Picture searches the chat started, and the writes behind them; closing the view or leaving the map stops them. */
  private readonly imageFinder: ChatImageFinder;
  private readonly covers: ChatCoverFinder;
  private readonly coverRecords = new WeakMap<MapChatCovers, MapChatTurnRecord>();
  private readonly imagesStart: ChatImagesStart;
  private readonly images: ChatImageWrites;

  constructor(private readonly host: ChatTurnsHost) {
    const { map, show } = host;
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
    this.state = new ChatTurnState({ chatLog: () => this.records, chatFiles: () => this.files });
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
      chatHighlight: () => show.highlight(),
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
      mapSwitch: () => this.mapSwitch,
      chatActions: () => this.actions,
      chatWriter: () => this.writer,
      chat: () => show.panel(),
      chatRequest: () => this.request,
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
      chatLog: () => this.records,
      chatReplyLater: () => this.replyLater,
      chatImageStart: () => this.imagesStart,
      mapSwitch: () => this.mapSwitch,
      chatGate: () => this.gate,
      chatReplyBatch: () => this.replyBatch,
      chatReplyLayout: () => this.replyLayout,
      chatHighlight: () => show.highlight(),
      closed,
      closeReply: (...args) => map.history().closeChatReply(...args)
    });
    this.undo = new ChatUndo({
      app: () => map.app(),
      plugin: store,
      session,
      chatTurn: () => this.state,
      chatPicture: () => show.picture(),
      chatRequest: () => this.request,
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
      chatPicture: () => show.picture(),
      chatTurn: () => this.state,
      chatLog: () => this.records,
      chatImageFinder: () => this.imageFinder,
      chatCoverFinder: () => this.covers,
      chatChainRunner: () => this.chain,
      mapChatConversation: () => this.conversation,
      planPreview: () => show.preview(),
      selection: () => show.selection(),
      cardContext: () => map.cards()
    });
    this.records = new ChatRecords(this.recordsPorts());
    this.mapSwitch = new ChatMapSwitch(this.mapSwitchPorts());
    this.rollup = new ChatRollup(this.rollupPorts());
    this.request = new ChatRequest({
      plugin: store,
      session,
      chatTurn: () => this.state,
      runAvailability: () => map.locks(),
      cards: () => map.cards(),
      chatFiles: () => this.files,
      chatLog: () => this.records,
      chatPicture: () => show.picture(),
      chatRollup: () => this.rollup,
      closed,
      refResolved: () => map.refResolved(),
      onScreenSiblingOrder: shown => map.onScreenSiblingOrder(shown),
      bookPlanChatDeps: () => map.book.bookPlanChatDeps(),
      locateCrossMapCard: card => map.maps.locateCrossMapCard(card),
      readChatFile: path => map.readFile(path)
    });
    this.images = new ChatImageWrites(this.imageWritesPorts());
    this.imageFinder = new ChatImageFinder(this.imageFinderPorts());
    this.covers = new ChatCoverFinder(this.coverPorts());
    this.imagesStart = new ChatImagesStart({
      session,
      chatTurn: () => this.state,
      chat: () => show.panel(),
      chatImageFinder: () => this.imageFinder
    });
    this.research = new ChatResearchRun({
      plugin: store,
      session,
      chatTurn: () => this.state,
      runAvailability: () => map.locks(),
      cards: () => map.cards(),
      chatLog: () => this.records,
      chatHighlight: () => show.highlight(),
      chatUndo: () => this.undo,
      selection: () => show.selection(),
      chat: () => show.panel(),
      noteCheck: () => show.noteCheck(),
      closed,
      startMultiResearch: (...args) => host.ai.work.startMultiResearch(...args)
    });
    this.expander = new ChatExpander({
      plugin: store,
      session,
      chatTurn: () => this.state,
      runAvailability: () => map.locks(),
      cards: () => map.cards(),
      outlineAi: () => host.ai.work.outlineAi(),
      chatHighlight: () => show.highlight(),
      chat: () => show.panel(),
      closed,
      render: () => show.render()
    });
    this.combine = new ChatCombine({
      plugin: store,
      session,
      chatTurn: () => this.state,
      runAvailability: () => map.locks(),
      cards: () => map.cards(),
      cardRuns: () => host.ai.work.cardRuns(),
      chatHighlight: () => show.highlight(),
      selectionSynthesis: () => host.ai.work.selectionSynthesis(),
      mergeFlow: () => host.ai.work.mergeFlow(),
      chatExpander: () => this.expander,
      chat: () => show.panel(),
      closed,
      owner: () => host.ai.work.owner(),
      startSynthesis: (...args) => host.ai.work.startSynthesis(...args)
    });
    this.actions = new ChatActionStart({
      session,
      runAvailability: () => map.locks(),
      chatHighlight: () => show.highlight(),
      chatImageStart: () => this.imagesStart,
      chatCovers: () => this.covers,
      chatResearch: () => this.research,
      chatExpander: () => this.expander,
      chatCombine: () => this.combine,
      chat: () => show.panel(),
      notesLoading: () => map.notesLoading(),
      presentation: () => show.presentation(),
      canSelectTopics: () => show.canSelectTopics(),
      onTab: id => map.onTab(id)
    });
  }
  // ---- what goes on -------------------------------------------------------------------------------------------------
  /** A reply, a plan or a pick of the chat is being written to the map. */
  get applying(): boolean {
    return this.conversation.applying;
  }
  set applying(on: boolean) {
    this.conversation.applying = on;
  }
  /** A turn is being prepared, answered or applied: another map in this tab would stop it. */
  get busy(): boolean {
    const { controller, prepAbandon, applying } = this.conversation;
    return !!controller || applying || !!this.host.show.panel()?.isBusy || !!prepAbandon;
  }
  /** An answer is on its way or being written: stopping now loses something, which a message that is not sent yet does not. */
  get answering(): boolean {
    const stage = this.host.show.panel()?.stageKind;
    return (
      this.busy &&
      (this.applying || (this.round?.state.round ?? 1) > 1 || (stage !== "preparing" && stage !== "consent"))
    );
  }
  /** The rounds that go on by themselves, or null. */
  get round(): ChatChainRun | null {
    return this.chain.current ?? null;
  }
  get searchesPictures(): boolean {
    return this.imageFinder.isRunning() || this.covers.isRunning();
  }
  /** The cards of the running turn as far as the AI has written them. */
  get growing(): MapChatConversation["growing"] {
    return this.conversation.growing;
  }
  /** Told each time {@link growing} changes. */
  set onGrowing(changed: MapChatConversation["onGrowing"]) {
    this.conversation.onGrowing = changed;
  }
  /** Changes when the plans shown so far no longer count. */
  get planToken(): number {
    return this.conversation.planToken;
  }
  /** The cards the chat works on, as the AI or the user chose them. */
  get aiTargets(): ChatTurnState["aiTargets"] {
    return this.state.aiTargets;
  }
  set aiTargets(ids: ChatTurnState["aiTargets"]) {
    this.state.aiTargets = ids;
  }

  // ---- a turn ---------------------------------------------------------------------------------------------------------
  /** Sends `text` with nothing attached (a button that asks for the user). */
  sendPlain(text: string): void {
    if (this.host.show.panel()?.isBusy || this.applying || this.host.map.closed()) return;
    this.state.aiTargets = null;
    void this.control.sendMapChat({ text, chips: [], selectedIds: [], button: true });
  }
  /** Writes the actions of an answer to the map as one undo step; a card's own chat and a pick in the chat use it too. */
  apply(...args: Parameters<ChatReplyLoop["applyMapChatActions"]>): ReturnType<ChatReplyLoop["applyMapChatActions"]> {
    return this.replyLoop.applyMapChatActions(...args);
  }
  /** The rest of a reply of another tab, with what its turn had. */
  applyFrom(turn: TurnHandOver, ...args: Parameters<ChatTurns["apply"]>): ReturnType<ChatTurns["apply"]> {
    this.state.takeOver(turn);
    return this.apply(...args);
  }
  /** What was typed while a reply was applied is sent now, or given back. */
  flushSteers(send: boolean): void {
    this.conversation.flushSteers(send);
  }
  /** The user speaks elsewhere: the rounds that go on by themselves and a waiting plan end, as with any new message. */
  takeOver(): void {
    this.chain.interruptChain(this.chain.current, "user_took_over");
    this.conversation.supersedeChatPlan();
  }
  closeReply(...args: Parameters<ChatUndo["closeReply"]>): ReturnType<ChatUndo["closeReply"]> {
    return this.undo.closeReply(...args);
  }

  // ---- the open map ---------------------------------------------------------------------------------------------------
  /** The panel is shown on the open map: a conversation about another map ends, unless it opened this one itself. */
  showMap(id: string): void {
    const { show } = this.host;
    if (this.mapSwitch.mapId !== id) {
      // The picture the chat was about belongs to the map it was on.
      show.picture().clearChatImage();
      show.preview().clear();
      if (this.mapSwitch.carrying) {
        // The conversation opened this map itself (create_map, open_map): it goes along and its running turn goes on.
        this.mapSwitch.mapId = id;
      } else {
        // Another map opened some other way: the conversation belongs to the one it was about.
        this.records.end("aborted", { reason: "map_switch" });
        this.control.abortMapChat();
        this.conversation.planToken++;
        show.preview().clear();
        // The first map of the view has no conversation to leave: a switch turned on before the window was built stays on.
        const keepAutoApply = this.mapSwitch.mapId === "" && this.state.chatAutoApply;
        show.panel()?.reset();
        this.state.resetChatResearch();
        if (keepAutoApply) {
          this.state.chatAutoApply = true;
          show.panel()?.refreshAutoApply();
        }
        this.mapSwitch.mapId = id;
        this.records.start();
      }
    }
    // The map's folder may have been renamed or moved: a record not written yet goes where the map is now.
    this.records.session?.writer?.setTarget(this.records.target());
  }
  /** A note was changed outside VAM. */
  noteModified(path: string): void {
    this.conversation.noteModified(path);
  }
  /** Closing the view loses no turn: the record has every one. */
  saved(): boolean {
    return this.records.saved();
  }
  /** The view closes: the running turn stops and the record takes no new line. */
  close(): void {
    this.state.chatSourceCache = null;
    this.records.end("aborted", { reason: "view_closed" });
    this.records.close();
    this.control.abortMapChat();
  }
  /** A research that ended: what the chat said about these cards follows. */
  cardsResearched(
    ...args: Parameters<ChatResearchRun["cardsResearched"]>
  ): ReturnType<ChatResearchRun["cardsResearched"]> {
    return this.research.cardsResearched(...args);
  }
  /** The final questions of the open map. */
  finalQuestions(): ReturnType<ChatRollup["finalQuestions"]> {
    return this.rollup.finalQuestions();
  }
  /** The book's plan was changed: the record says so. */
  syncChiefEditor(): void {
    this.records.syncChiefEditor();
  }
  addCrossMapCard(
    ...args: Parameters<ChatRequest["addCrossMapCardToChat"]>
  ): ReturnType<ChatRequest["addCrossMapCardToChat"]> {
    return this.request.addCrossMapCardToChat(...args);
  }

  // ---- the two chats --------------------------------------------------------------------------------------------------
  /** What the buttons and switches of the chat panel do to a turn. */
  forPanel(): ChatTurnControls {
    return {
      selectedIds: () => this.control.chatSelectionIds(),
      prewarm: () => this.control.prewarmMapChat(),
      send: () => this.control.sendNewMapChat(),
      stop: () => this.conversation.stopMapChat(),
      steer: () => {
        this.state.typed(this.host.show.panel()?.draft);
        this.conversation.steerMapChat();
      },
      retry: origin => void this.control.sendMapChat(origin),
      runningModel: () => this.chain.current?.choice ?? null,
      resumeChain: message => this.chain.resumeChatChain(message),
      ...this.research.batchActions(),
      imageMode: () => this.control.chatImageMode(),
      improvePrompt: (draft, signal) => this.control.improveChatPrompt(draft, signal),
      replyUndoState: token => this.undo.chatReplyUndoState(token as TransactionEntry),
      undoReply: token => this.undo.undoChatReply(token as TransactionEntry),
      stopWorkOf: work => {
        if (this.chain.runs(work)) this.conversation.stopMapChat();
        this.chain.stopWork(work);
      },
      saveTranscript: turns => this.records.saveTranscript(turns),
      autoApply: () => this.state.chatAutoApply,
      setAutoApply: on => this.state.setChatAutoApply(on),
      newConversation: () => this.control.newChatConversation(),
      resumeSummary: () => this.records.resumeSummary()
    };
  }
  /**
   * What a card's own chat shares with a turn. It asks for itself: every card has a conversation of its own, several of them run at
   * once beside the map chat, and they have no plan, no rounds and no record in the map's conversation.
   */
  forCardChat(): CardChatParts {
    return {
      chatTopicState: (...args) => this.request.chatTopicState(...args),
      chatMapSources: (...args) => this.request.chatMapSources(...args),
      chatExpand: (...args) => this.expander.chatExpand(...args),
      expandEach: (...args) => this.expander.expandEach(...args),
      expandEachOffer: (...args) => this.expander.expandEachOffer(...args),
      errorText: error => this.control.chatErrorText(error)
    };
  }

  // ---- wiring ---------------------------------------------------------------------------------------------------------
  private recordsPorts(): ChatRecordsHost {
    const { map, show } = this.host;
    return {
      app: () => map.app(),
      plugin: () => map.store(),
      map: () => map.session().map,
      path: () => map.session().path,
      closed: () => map.closed(),
      chat: () => show.panel(),
      notes: () => map.session().notes,
      files: () => this.files,
      autoApply: () => this.state.chatAutoApply,
      found: context => this.state.chatFound.get(context),
      flags: {
        startedResearch: () => this.state.chatStartedResearch,
        readsSources: () => this.state.chatReadsSources,
        restore: flag => {
          if (flag === "startedResearch") this.state.chatStartedResearch = true;
          else this.state.chatReadsSources = true;
        },
        typed: texts => {
          for (const text of texts) this.state.typed(text);
        }
      },
      applying: () => this.conversation.applying,
      shownMapId: () => this.mapSwitch.mapId,
      relocate: () => show.relocate()
    };
  }
  private mapSwitchPorts(): ChatMapSwitchHost {
    const { map, show } = this.host;
    return {
      get plugin() {
        return map.store();
      },
      get session() {
        return map.session();
      },
      closed: () => map.closed(),
      chat: () => show.panel(),
      applying: () => this.conversation.applying,
      setApplying: on => (this.conversation.applying = on),
      runningWorkBesideTurn: () => map.maps.runningWorkBesideTurn(),
      openMapInMutation: path => map.maps.openMapInMutation(path),
      renameMapTo: title => map.maps.renameMapTo(title),
      records: () => this.records.session?.writer ?? null,
      recordTarget: () => this.records.target(),
      flushSteers: send => this.conversation.flushSteers(send)
    };
  }
  private rollupPorts(): ChatRollupHost {
    const { map, ai } = this.host;
    return {
      get session() {
        return map.session();
      },
      get runs() {
        return ai.work.cardRuns();
      },
      closed: () => map.closed(),
      chain: () => this.chain.current ?? null,
      selectionIds: () => this.control.chatSelectionIds(),
      planNodes: () => map.cards().subtreePlanNodes(),
      basisRelations: () => map.cards().basisRelations(),
      isFinalQuestion: id => map.cards().isFinalQuestionId(id),
      locked: id => !!map.locks().aiLockReason("write", [id]),
      readSources: signal =>
        map.cards().readMapSourceGroups(signal, this.state.notesRefused ? { ownNotes: false } : {}),
      integrate: (id, signal, groups, alive) => ai.work.integrate(id, signal, groups, alive)
    };
  }
  private imageWritesPorts(): ChatImageWritesHost {
    const { map } = this.host;
    return {
      get app() {
        return map.app();
      },
      get plugin() {
        return map.store();
      },
      get session() {
        return map.session();
      },
      closed: () => map.closed(),
      beginMapTransaction: () => map.write().beginMapTransaction(),
      changeNote: (node, patch, sink) => map.write().noteChange(node, patch, sink, true),
      refreshAfterSavedChange: () => map.write().refreshAfterSavedChange(),
      updateHistoryButtons: () => map.history().updateHistoryButtons(),
      isMerging: nodeId => map.locks().isMerging(nodeId),
      usageMapField: () => map.cards().usageMapField(),
      modelChoice: () => map.locks().chatChoice(),
      canvas: map.canvas
    };
  }
  private imageFinderPorts(): ChatImagePorts {
    const { map, ai, show } = this.host;
    return {
      where: () => {
        const { path, map: open } = map.session();
        return { closed: map.closed(), chat: show.panel(), path, mapId: open?.id };
      },
      readNote: (path, open) => map.store().repo.readNote(path, open),
      modelLabel: model => map.store().modelLabel(model),
      preflight: block => this.images.preflight(block),
      confirmUsage: model => ai.confirmAiUsage(model, async () => undefined),
      searchImages: (words, model, signal, said) => ai.searchImages(words, model, signal, undefined, said),
      probe: (found, signal, minEdge) => this.images.probe(found, signal, minEdge),
      usedImageKeys: () => this.images.keysOfMap(),
      fetchBytes: (url, signal) => this.images.fetchImage(url, signal),
      write: (block, candidate, alive) => this.images.placeNow(block, candidate, alive),
      models: () => this.images.models(),
      canvasPreflight: (block, model) => this.images.canvasRefusal(block) ?? this.images.lookRefusal(model),
      writeCanvas: (block, _candidate, file, alive) => this.images.writeCanvas(block, file, alive),
      lookAtCanvasImage: look => this.images.look(look),
      added: (chat, blocks) => {
        for (const block of blocks) {
          chat.addImages(block);
          if (this.state.chatLastRecord) this.records.session.images.set(block, this.state.chatLastRecord);
        }
        // The cards that could not start are settled now (their record line is written with the others).
        for (const block of blocks)
          if (block.state !== "searching") this.records.session.images.get(block)?.images(block);
      },
      running: (chat, block) => chat.markImagesRunning(block),
      settle: (chat, block, patch) => this.control.settleChatImages(chat, block, patch)
    };
  }
  private coverPorts(): ChatCoverHost {
    const { map, ai, show } = this.host;
    const writes = new ChatCoverWrites({
      get app() {
        return map.app();
      },
      get plugin() {
        return map.store();
      },
      get session() {
        return map.session();
      },
      closed: () => map.closed(),
      resolveLink: (link, from) => map.app().metadataCache.getFirstLinkpathDest(link, from),
      held: node => map.locks().isMerging(node.id) || ai.work.cardRuns().holds(node, "write"),
      updateHistoryButtons: () => map.history().updateHistoryButtons()
    });
    return {
      session: () => map.session(),
      closed: () => map.closed(),
      chat: () => show.panel(),
      sources: () => map.store().coverSources,
      readsUntrusted: () => this.state.chatStartedResearch || this.state.chatReadsSources,
      writes: () => writes,
      frontmatterOf: path => {
        const file = map.app().vault.getAbstractFileByPath(path);
        return file instanceof TFile ? map.app().metadataCache.getFileCache(file)?.frontmatter : null;
      },
      coverShown: path => {
        const { vault, metadataCache } = map.app(),
          file = vault.getAbstractFileByPath(path);
        const cache = file instanceof TFile ? metadataCache.getFileCache(file) : null;
        const cover = resolveCover(cache, link => metadataCache.getFirstLinkpathDest(link, path));
        return !!cover && "path" in cover;
      },
      resolveLink: (link, from) => map.app().metadataCache.getFirstLinkpathDest(link, from),
      locked: id => !!map.locks().aiLockReason("write", [id]),
      onTab: id => map.onTab(id),
      models: () => ({ choice: map.locks().chatChoice(), search: this.images.models().search }),
      modelLabel: model => map.store().modelLabel(model),
      confirmUsage: model => ai.confirmAiUsage(model, async () => undefined),
      searchImages: (words, model, signal, request) => ai.searchImages(words, model, signal, undefined, request),
      readNote: (path, open) => map.store().repo.readNote(path, open),
      usageMapField: () => map.cards().usageMapField(),
      added: (chat, block) => {
        chat.searches.addCovers(block);
        if (this.state.chatLastRecord) this.coverRecords.set(block, this.state.chatLastRecord);
      },
      changed: (chat, block) => {
        chat.searches.refreshCovers(block);
        // The saved conversation keeps the result line only: written when a search ends, not at each of hundreds of covers.
        if (block.state !== "searching") this.coverRecords.get(block)?.relines();
      }
    };
  }
  private writerPorts(): ChatWriterPorts {
    const { map, show } = this.host;
    const session = (): MapSession => map.session();
    return {
      map: () => session().map,
      bookOutline: () => !!show.panel()?.bookOutline,
      path: () => session().path,
      plugin: () => map.store(),
      notes: () => session().notes,
      history: () => session().history,
      onTab: id => map.onTab(id),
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
      topicState: (id, fresh) => this.request.chatTopicState(id, fresh),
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
      noteChange: (node, patch, kept) =>
        map
          .write()
          .noteChange(
            node,
            patch,
            undefined,
            patch.summary !== undefined || patch.detail !== undefined ? true : "lock",
            kept
          ),
      moveTopic: (node, parent) => map.tree().moveTopic(node, parent),
      removeToUnassignedEntry: (node, branch, adopterId) => map.tree().removeToUnassignedEntry(node, branch, adopterId),
      removalHeldBy: (node, branch) => map.tree().removalHeldBy(node, branch),
      chatMoveBefore: (node, parent, before) => map.tree().chatMoveBefore(node, parent, before),
      chatReorderChildren: (parent, ids) => map.tree().chatReorderChildren(parent, ids),
      arrangeAll: target => show.layout().arrangeAll(target),
      setFolded: (id, folded) => map.tree().setFolded(id, folded),
      focusNode: target => show.camera().focusNode(target),
      flushChatRender: () => show.flushRender(),
      readChatFile: path => map.readFile(path),
      chatFileText: path => this.undo.chatFileText(path),
      chatUndoRefusal: () => this.undo.chatUndoRefusal(),
      chatReadableNow: key => this.files.readableNow(key),
      attachedReadOnly: (key, baseline) =>
        this.files.isAttached(key) && !this.state.chatChipPaths.get(baseline)?.has(key) && !map.insideMapFolder(key),
      noteChatOwnFile: (path, text, created) => {
        if (this.files.noteWrite(path, text, created)) this.records.markOwnFilesRecorded(this.state.chatLastRecord);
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
    const { map, ai, show } = this.host;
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
      finalFacts: input => this.rollup.finalFacts(input),
      rollupPlan: changed => this.rollup.plan(changed),
      rollupCard: (id, signal) => this.rollup.card(id, signal),
      rollupModel: () => map.locks().chatChoice().model,
      mapMade: run =>
        ai.work.mapMade?.({ run, record: this.state.chatLastRecord, replyStep: this.state.chatReplyStep }),
      confirmUsage: (model, run) => ai.confirmAiUsage(model, run),
      finalOpen: ids => this.rollup.finalQuestions().some(question => ids.includes(question.id) && question.open),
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
    const { map, ai, show } = this.host;
    const open = (): MapSession["map"] => map.session().map;
    return {
      panel: () => show.panel(),
      closed: () => map.closed(),
      path: () => map.session().path,
      map: open,
      chain: () => this.chain,
      plans: () => this.records.session.plans,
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
      hasFullResearch: id => this.host.map.cards().hasFullResearch(id),
      imageId: () => show.picture().chatImageId,
      modelChoice: () => ai.modelChoice(),
      aiBlocked: () => ai.aiBlocked(),
      usageNoticePending: model => ai.usageNoticePending(model),
      buildRequest: async (message, origin, signal, choice) => {
        if (!origin.button && !origin.chain) this.state.typed(origin.text);
        return {
          ...(await this.request.buildChatRequest(message, show.panel()!, origin, signal, choice)),
          ...map.cards().usageMapField()
        };
      },
      confirmAiUsage: (model, run, hooks) => ai.confirmAiUsage(model, run, hooks),
      rollupRewrites: (run, actions) => this.rollup.rewrites(run, actions),
      briefFallback: request => this.state.chatBriefFallback.get(request.context) ?? "",
      briefAnyCard: request => this.state.chatBriefMayApply.has(request.context),
      beginRecord: (turn, request, origin) => this.records.begin(show.panel()!, turn, request, origin),
      endRecord: (status, fields) => this.records.end(status, fields),
      markLogged: answer => this.records.session.markLogged(answer),
      taskKey: () => ai.taskKey(),
      registerTask: (key, controller) => ai.registerTask(key, controller),
      unregisterTask: key => ai.unregisterTask(key),
      relocate: () => show.relocate(),
      modelLabel: model => map.store().modelLabel(model),
      requestChat: async (...args) => {
        const answer = await ai.requestChat(...args);
        return { ...answer, actions: answer.actions.map(action => atPresentPath(map.app().vault, action)) };
      },
      researchSent: () => this.state.chatResearchSent,
      autoApply: () => this.state.chatAutoApply,
      countCovers: (actions, selected) => this.covers.counted(actions, selected),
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
