import { MapQueue } from "./map-queue";
import { TopicProperties } from "./topic-properties";
import { UiParts } from "./ui-parts";
import { HeaderBar } from "./header-bar";
import { fillMapActions } from "./map-actions-menu";
import { LooseNotes } from "./loose-notes";
import { TopicMove } from "./topic-move";
import { PresentationSession } from "./presentation-session";
import { TopicCreate } from "./topic-create";
import { ChatMapLinks } from "./chat-map-links";
import { MapCamera } from "./map-camera";
import { MapSync } from "./map-sync";
import { MapDiskSync } from "./map-disk-sync";
import { CardBody } from "./card-body";
import { SelectionState } from "./selection-state";
import { CardDrop } from "./card-drop";
import { CardDragDrop } from "./card-drag-drop";
import { EmptyMap } from "./empty-map";
import { CanvasChrome } from "./canvas-chrome";
import { CardBookFace } from "./card-book-face";
import { CardRunFace } from "./card-run-face";
import { ImageDrop } from "./image-drop";
import { ChatSources } from "./chat-sources";
import { MapFiles } from "./map-files";
import { SelectionBar } from "./selection-bar";
import { paintSummary, ResearchPaint } from "./research-paint";
import { SynthesisDialog } from "./synthesis-dialog";
import { type NoteLoadState, NoteLoading } from "./note-loading";
import { CardPaintPass } from "./card-paint-pass";
import { BranchFocus } from "./branch-focus";
import { LevelView } from "./levels/level-view";
import { usesMapCards } from "./levels/map-tools";
import { readingPort } from "./levels/reading-port";
import { RelatedJumps } from "./related-cards/related-jumps";
import { locateCard, type LocatedCard } from "./locate-card";
import { ImageMenu } from "./image-menu";
import { TextMenu } from "./text-menu";
import { outputLanguageForMap } from "../../core/content-language";
import { findAnnotatedImage } from "./canvas-items";
import { readKnowledgeRefs } from "./knowledge-refs";
import { MapExport } from "./map-export-control";
import { focusIsLost } from "./map-focus";
import { MapSearchControl } from "./map-search-control";
import { MapClipboard } from "./map-clipboard";
import { AnalysisTreeBuild } from "./analysis-tree-build";
import { ChatPicture } from "./chat-picture";
import { chatRecordsSwitch } from "./chat-records";
import { TitleSuggest } from "./title-suggest";
import { ResearchRun } from "./research-run";
import { MultiResearch } from "./multi-research";
import { ResearchAllControl } from "./research-all-control";
import { TreeProofControl } from "./tree-proof-control";
import { ResearchBar } from "./research-bar";
import { TreeProofMenu } from "./tree-proof-menu";
import { StructureReviewControl } from "./structure-review-control";
import { MergeFlow } from "./merge-flow";
import { CardTaskContext } from "./card-task-context";
import { CardMarks, toolsMetaCells } from "./card-marks";
import { TreeAlignment } from "./tree-alignment";
import { MapCanvas } from "./map-canvas";
import { TopicChatTurns } from "./topic-chat-turn";
import { TopicChatWindows } from "./topic-chat-window";
import { TopicChatWork } from "./topic-chat-work";
import { MapLayout, pushHintsFor } from "./map-layout";
import { MapWrite } from "./map-write";
import { CanvasItemEdits } from "./canvas-item-edits";
import { TextNodeLayer } from "./text-node-layer";
import { CardCoverLayer } from "./card-cover-layer";
import { IntegratedNode } from "./integrated-node";
import { BookStart, bookReadiness } from "./book-start";
import { CardToolbar, cardToolbars } from "./card-toolbar";
import { CardKeys } from "./card-keys";
import { CardMenu } from "./card-menu";
import { CoverEditor } from "./cover-editor";
import { ImageAnchors } from "./image-anchors";
import { InspectorSections } from "./inspector-sections";
import { ImageActions } from "./image-actions";
import { KnowledgeRefLayer } from "./knowledge-ref-layer";
import { RelationLines } from "./relation-lines";
import { EdgeLayer } from "./edge-layer";
import { PlanBlocks } from "./plan-blocks";
import { OutlineImportRun } from "./outline-import-run";
import { CrossMapPaste } from "./cross-map-paste";
import { CanvasHold } from "./canvas-hold";
import { MapWindow } from "./map-window";
import { CardDragLines } from "./card-drag-lines";
import { ChatWindow } from "./chat-window";
import { ChatControl } from "./chat-controller";
import { modelMenuSource } from "./model-menu";
<<<<<<< /tmp/ours.79062
import { ChatReplyLoop } from "./chat-reply-loop";
import { ChatReplyBatch } from "./chat-reply-batch";
import { ChatReplyLayout } from "./chat-reply-layout";
import { ChatReplyLater } from "./chat-reply-later";
import { ChatExpander } from "./chat-expand";
import { ChatCombine } from "./chat-combine";
import { ChatImagesStart } from "./chat-images-start";
import { ChatActionStart } from "./chat-action-start";
import { ChatResearchRun } from "./chat-research-run";
=======
>>>>>>> /tmp/theirs.79062
import { TopicChatRequest } from "./topic-chat-request";
import { ChatUndo } from "./chat-undo";
import { ChatHighlight } from "./chat-highlight";
<<<<<<< /tmp/ours.79062
import { ChatRequest } from "./chat-request";
import { ChatTurnState } from "./chat-turn-state";
=======
>>>>>>> /tmp/theirs.79062
import { SelectionSynthesisRun } from "./selection-synthesis";
import { NoteWriteRecord } from "./note-write-record";
import { RunAvailability } from "./run-availability";
import { chatSynthesisOptions, integrationUpdateMode, TopicIntegration } from "./topic-integration";
export { chatSynthesisOptions, integrationUpdateMode };
import { collapsedAncestors } from "./map-search";
import { BookBar } from "./book-bar";
import { BookStructurePanel } from "./book-structure-panel";
import { CardRuns } from "./card-runs";
import { type MergeTask } from "./merge-drafts";
import { type TransactionEntry } from "./map-transaction";
import { ChatActionWriter } from "./chat-action-writer";
import { TopicSelection } from "./topic-selection";
import { RelationEditor, type RelationEditorPorts } from "./relation-editor";
import { backgroundResultNotice } from "../../ui/background-run";
import { formatIssuesPatch } from "./note-write-helpers";

export { formatIssuesPatch };
import { paintCardEdge, type CardEdgeEntry, type CardEdgeSide } from "./card-edge-entry";
import { cardIndex } from "./card-index";
export { COVER_MAX_HEIGHT_RATIO, coverFrameRatio } from "./cover-layout";
import { TOPIC_KIND_SHAPES, renderShapeBackground, showsToResearch } from "./topic-kind-shape";
import type VisualAgentMapPlugin from "../../main";
import { t, topicStatusLabel, type ContentLanguage } from "../../i18n";
import {
  FileSystemAdapter,
  ItemView,
  Menu,
  Modal,
  MarkdownView,
  Notice,
  Scope,
  TFile,
  WorkspaceLeaf,
  setIcon
} from "obsidian";
import { ResearchAllRuns } from "./research-all";
import { MapSourcesControl, type MapSourcesControlPorts } from "./map-sources-control";
import { type ExternalScope } from "./external-sources";
import { collectFailure, paintCardError } from "./card-error";
import { UsageControl } from "./usage-panel";
import { sanitizeGeneratedTitle } from "../../core/title-safety";
import { activeTitleSuggestion } from "../../core/title-suggestion";
import { chatRefTitles } from "./chat-action-label";
import { ComparisonCard } from "./chat-comparison-card";
import { pictureObstacles } from "./chat-image-writes";
import { PlanPreview } from "./chat-plan-overlay";
<<<<<<< /tmp/ours.79062
import { ChatRollup } from "./chat-rollup";
import { ChatWriteBatch } from "./chat-write-batch";
import { ChatWriteGate } from "./chat-write-gate";
=======
>>>>>>> /tmp/theirs.79062

import { type DeletedMap, MapFile, type MapFileHost } from "./session/map-file";
import { type Action, MapSession } from "./session/map-session";
import { type StagedEdit } from "./session/staged-edit";
import { KeyboardShortcutsModal } from "../../ui/modals/keyboard-shortcuts-modal";
import { canParent, descendants, analysisRoles, type MapDocument, type MapNode, treeKindOf } from "../../map-model";
import { History } from "../../map-history";
import { DEFAULT_CARD_HEIGHT, layoutOf } from "../../map-layout";
import { anchorContextFor } from "./anchor-context";
import { isManagedMapPath, normalizeMapChatOpen, type Note } from "../../repository";

import { type AuthorInput, type AuthorOutcome } from "./book-pipeline-run";
import {
  applyBookPlanEdit,
  applyBookStructureEdit,
  applyBookThreadEdit,
  replanRun,
  reviewRun,
  type BookPlanChatDeps
} from "./book-plan-chat";
import { bookLanguage } from "../../core/book-pipeline/model";
import { BookChapterReview } from "./book-chapter-review";
import { BookChapterRewrite } from "./book-chapter-rewrite";
import { errorNotice, stylePickerFor, type StylePicker } from "./note-style-picker";
import { targetIs } from "../../ui/preview-utils";
import { hypothesisTagText } from "./hypothesis-label";
import { MapChatPanel, openingScreenHost, type MapChatHost } from "./map-chat";
import { askAiAboutSelectedCard } from "./chat-ask-card";
<<<<<<< /tmp/ours.79062
import { ChatImageFinder } from "./chat-image-finder";
import { planChainOf } from "../../core/map-chat-chain";
import { contentHash } from "../../core/map-chat-context";
import { normalizeVaultPath } from "../../core/map-chat-guard";
import { MapChatFiles } from "../../core/map-chat-files";
import { MapChatConversation, type MapChatConversationPorts } from "./map-chat-conversation";
import { MapChatChainRunner, type MapChatChainPorts } from "./map-chat-chain-run";
=======
>>>>>>> /tmp/theirs.79062
import { clampMapChatWidth } from "../../core/map-chat-layout";
import { sessionFor } from "./clipboard-session";
import { isEditableTarget } from "./editable-target";
import { mapSignature } from "./layout-preview";
import {
  actionsFor,
  CARD_ACTION_REASONS,
  CARD_COMMANDS,
  type CardActionContext,
  type CardActionHost
} from "./card-actions";
import { createCardSearchField } from "../../ui/card-search-field";
import { OutlineAiDraft } from "./outline-ai-draft";
import { type TopicChatRunPorts } from "./topic-chat-run";
import { ResearchStageClock } from "./research-stage-clock";
import { INTERACTIVE_SELECTOR, PanSelect } from "./pan-select";
import { SuggestedInView } from "./suggested-cards/in-view";
import { Summaries } from "./summaries";

import { type BackgroundHooks, NoteCollectionModal } from "./modals";
import { CardFit } from "./card-fit";
import { TopicRemoval } from "./topic-removal";
import { CanvasImageLayer } from "./canvas-image-layer";
import { HistoryTravel } from "./history-travel";
import { SelectTools } from "./select-tools";
import { HeaderLayout, type MapActionItem } from "./header-layout";
import { OutlineImport } from "./outline-import-control";
import { KeyboardNav } from "./keyboard-nav";
import { ResearchStatus } from "./research-status";
import { BackgroundBars } from "./background-bars";
import { LayoutControls } from "./layout-controls";
import { CardTextEdit } from "./card-text-edit";
import { CardResize } from "./card-resize";
import { HoverCard } from "./hover-card";
import { CardStyle } from "./card-style";
import { TopicLinks } from "./topic-links";
import { AiLockControl } from "./ai-lock-control";
export const VIEW_TYPE = "visual-agent-map-view";

// Pointer events on the document that end a card drag whose card did not get them.
const DOC_DRAG_ENDS = ["pointerup", "pointercancel", "lostpointercapture"] as const;
let mapSourcesPanelSeq = 0;
/** Unique ids for the arrowhead `<marker>`s: two map tabs share one document, so an id must belong to one view. */

let mapChatTaskSequence = 0;

/** The map actions the command palette offers (`VisualAgentMapView.mapCommand`). */
export type MapCommandAction =
  | "add-topic"
  | "add-subtopic"
  | "add-sibling"
  | "ai-explore"
  | "rename"
  | "open-details"
  | "toggle-collapse"
  | "focus-branch"
  | "zoom-fit"
  | "zoom-reset"
  | "search"
  | "shortcuts";

export class VisualAgentMapView extends ItemView {
  private sessionState?: MapSession;
  /** The open map's file, document, notes and undo history (session/map-session.ts); the accessors keep the view's reads. */
  private get session(): MapSession {
    return (this.sessionState ??= new MapSession());
  }
  private get map(): MapDocument | null {
    return this.session.map;
  }
  private set map(value: MapDocument | null) {
    this.session.map = value;
  }
  get path(): string {
    return this.session.path;
  }
  private set path(value: string) {
    this.session.path = value;
  }
  private get notes(): Map<string, Note> {
    return this.session.notes;
  }
  private set notes(value: Map<string, Note>) {
    this.session.notes = value;
  }
  private get history(): History<Action> {
    return this.session.history;
  }
  private set history(value: History<Action>) {
    this.session.history = value;
  }
  /** The staged edit of a long chat reply (session.staging), under the name tests use. */
  get chatMapBatch(): StagedEdit | null {
    return this.session.staging;
  }
  set chatMapBatch(value: StagedEdit | null) {
    this.session.staging = value;
  }
  private mapFileState?: MapFile;
  /** Rename, delete and restore of the open map's file (session/map-file.ts). */
  private get mapFile(): MapFile {
    return (this.mapFileState ??= new MapFile(this.mapFileHost()));
  }
  /** The selection rules and state (selected topic, ticked topics, multi-select mode, selected relation line, tab stop). */
  private selection = new TopicSelection();
  /** How many times the map was repainted; a run compares it to repaint once, not twice. */
  private paintCount = 0;
  private readonly mapSourcesControl = new MapSourcesControl(
    `vam-map-sources-panel-${++mapSourcesPanelSeq}`,
    this.mapSourcesControlPorts()
  );
  /** The AI chat window. It lives on the view, so a repaint keeps its messages, draft and chips. */
  private chat: MapChatPanel | null = null;
  /** The automatic continuation of the latest message (see MapChatChainRunner); the runner lives and dies with the view. */
  private readonly chatChainRunner = new MapChatChainRunner(this.chatChainPorts());
  /** The plan flow of the chat (plan card, Apply, Cancel) and its state; the module lives and dies with the view. */
  private readonly mapChatConversation = new MapChatConversation(this.mapChatConversationPorts());
  /** The relation list, both relation editor dialogs and the anchor pick dialog; the module lives and dies with the view. */
  private readonly relationEditor = new RelationEditor(this.relationEditorPorts());
  /** The files the chips of the message being sent carry (their text is sent whole this round, whatever the folder). */
  /** The file ledger of this conversation (what it wrote, what the user dragged in, what it may read back); the record marks are written here by {@link markOwnFilesRecorded}. */
  private chatFiles = new MapChatFiles({
    read: async key => {
      const source = await this.chatSources.readChatFile(key);
      return source ? { path: source.file.path, text: source.text } : null;
    },
    mapFolder: () => normalizeVaultPath(this.plugin.repo.topicRoot(this.path))
  });
  /** Writes the actions of a chat reply one at a time; every read goes back to this view when it happens. */
  private chatWriter = new ChatActionWriter({
    map: () => this.map,
    bookOutline: () => !!this.chat?.bookOutline,
    path: () => this.path,
    plugin: () => this.plugin,
    notes: () => this.notes,
    history: () => this.history,
    isMerging: nodeId => this.runAvailability.isMerging(nodeId),
    relationsEnabled: () => this.cardContext.relationsEnabled(),
    topicKindOf: id => this.cardContext.topicKindOf(id),
    hypothesisLeaningOf: id => this.cardContext.hypothesisLeaningOf(id),
    hypothesisStrengthOf: id => this.cardContext.hypothesisStrengthOf(id),
    mapChange: (change, rebuildDerivedData) => this.mapWrite.mapChange(change, rebuildDerivedData),
    beginMapTransaction: () => this.mapWrite.beginMapTransaction(),
    app: () => this.app,
    aiLockReason: (op, ids, fresh, options) => this.runAvailability.aiLockReason(op, ids, fresh, options),
    canonicalDetailOf: node => this.historyTravel.chatCanonicalDetailOf(node),
    freshNotes: () => this.runAvailability.freshNotes(),
    freshNotesOf: ids => this.runAvailability.freshNotesOf(ids),
    topicState: (id, fresh) => this.chatRequest.chatTopicState(id, fresh),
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
      const batch = this.session.staging;
      return this.topicCreate.addNode(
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
      this.mapWrite.noteChange(
        node,
        patch,
        undefined,
        patch.summary !== undefined || patch.detail !== undefined ? true : "lock"
      ),
    moveTopic: (node, parent) => this.topicMove.moveTopic(node, parent),
    removeToUnassignedEntry: (node, branch, adopterId) =>
      this.topicRemoval.removeToUnassignedEntry(node, branch, adopterId),
    chatMoveBefore: (node, parent, before) => this.topicMove.chatMoveBefore(node, parent, before),
    chatReorderChildren: (parent, ids) => this.topicMove.chatReorderChildren(parent, ids),
    arrangeAll: map => this.mapLayout.arrangeAll(map),
    focusNode: target => this.mapCamera.focusNode(target),
    flushChatRender: () => this.flushChatRender(),
    readChatFile: path => this.chatSources.readChatFile(path),
    chatFileText: path => this.chatUndo.chatFileText(path),
    chatUndoRefusal: () => this.chatUndo.chatUndoRefusal(),
    chatReadableNow: key => this.chatFiles.readableNow(key),
    attachedReadOnly: (key, baseline) =>
      this.chatFiles.isAttached(key) &&
      !this.chatTurn.chatChipPaths.get(baseline)?.has(key) &&
      !this.chatMapLinks.insideChatMapFolder(key),
    noteChatOwnFile: (path, text, created) => {
      if (this.chatFiles.noteWrite(path, text, created))
        this.chatLog.markOwnFilesRecorded(this.chatTurn.chatLastRecord);
    },
    fileOf: path => {
      const file = this.app.vault.getAbstractFileByPath(path);
      return file instanceof TFile ? file : null;
    },
    applyBookPlanEdit: (action, baseline) =>
      this.bookBar.applyingBookPlan(() => applyBookPlanEdit(this.bookPlanChatDeps(), action, baseline)),
    applyBookThreadEdit: (action, baseline) =>
      this.bookBar.applyingBookPlan(() => applyBookThreadEdit(this.bookPlanChatDeps(), action, baseline)),
    applyBookStructureEdit: (action, baseline) =>
      this.bookBar.applyingOwnStructureEdit(() => applyBookStructureEdit(this.bookPlanChatDeps(), action, baseline))
  });
  private bookPlanChatDeps(): BookPlanChatDeps {
    return {
      map: () => this.map,
      readMap: () => this.plugin.repo.readMap(this.path),
      readCard: path => this.plugin.readBookCardForChat(path),
      updateNoteGuarded: (path, patch, options) =>
        this.plugin.repo.updateNoteGuarded(path, patch, { ...options, rejectAiCard: true }),
      language: () => bookLanguage(this.map, this.plugin.settings.language),
      updateNoteRawGuarded: (path, transform, options) =>
        this.plugin.repo.updateNoteRawGuarded(path, transform, { ...options, rejectAiCard: true }),
      editStructure: (ops, expect, opening) => this.plugin.editBookStructureAtReview(this.path, ops, expect, opening)
    };
  }
  private chatBatchState?: ChatWriteBatch;
  /** Held repaints and re-reads of a reply being applied (chat-write-batch.ts). */
  private get chatBatch(): ChatWriteBatch {
    return (this.chatBatchState ??= new ChatWriteBatch({
      view: this,
      plugin: this.plugin,
      render: () => this.render()
    }));
  }
  private chatGateState?: ChatWriteGate;
  /** The data-source guard and the auto-apply backup around one chat write (chat-write-gate.ts). */
  private get chatGate(): ChatWriteGate {
    return (this.chatGateState ??= new ChatWriteGate({
      app: this.app,
      session: this.session,
      writer: this.chatWriter,
      map: () => this.map,
      path: () => this.path,
      cardsOnTab: () => this.treeProof.plain.cards(),
      writebackHooks: () => this.noteRecord.writebackHooks()
    }));
  }
  private comparisonsState?: ComparisonCard;
  /** "Save as a new card" under a chat comparison (chat-comparison-card.ts). */
  get comparisons(): ComparisonCard {
    return (this.comparisonsState ??= new ComparisonCard({
      plugin: this.plugin,
      session: this.session,
      planBlock: anchor => this.chatPlanBlock(anchor),
      isMerging: nodeId => this.runAvailability.isMerging(nodeId),
      topicTitle: id => this.chatMapLinks.chatTopicTitle(id),
      writeNewBranches: (before, target, create) =>
        this.crossMapPaste.writeNewBranches(before, target, copies => create(copies))
    }));
  }
  private chatPictureState?: ChatPicture;
  /** The canvas image the next chat message is about (chat-picture.ts). */
  private get chatPicture(): ChatPicture {
    return (this.chatPictureState ??= new ChatPicture({
      app: () => this.app,
      plugin: () => this.plugin,
      map: () => this.map,
      canvasImageEls: () => this.mapCanvas.canvasImageEls
    }));
  }
<<<<<<< /tmp/ours.79062
  private chatImagesState?: ChatImageWrites;
  /** The writes behind the chat's picture actions (chat-image-writes.ts). */
  private get chatImages(): ChatImageWrites {
    return (this.chatImagesState ??= new ChatImageWrites({
      app: this.app,
      plugin: this.plugin,
      session: this.session,
      closed: () => this.closed,
      beginMapTransaction: () => this.mapWrite.beginMapTransaction(),
      changeNote: (node, patch, sink) => this.mapWrite.noteChange(node, patch, sink, true),
      refreshAfterSavedChange: () => this.mapWrite.refreshAfterSavedChange(),
      updateHistoryButtons: () => this.historyTravel.updateHistoryButtons(),
      isMerging: nodeId => this.runAvailability.isMerging(nodeId),
      usageMapField: () => this.cardContext.usageMapField(),
      modelChoice: () => this.runAvailability.chatChoice(),
      canvas: {
        canEditItems: () => this.canvasItemEdits.canEditCanvasItems(),
        obstacles: map => {
          const roots = this.mapLayout.rootsOf(map);
          return pictureObstacles(map, node => this.mapLayout.topicBox(node, DEFAULT_CARD_HEIGHT, map, roots));
        },
        centre: () => this.mapCanvas.stagePoint(null)
      }
    }));
  }
  /** Picture searches the chat started; the view owns them, so closing it or leaving the map stops them. */
  private chatImageFinder = new ChatImageFinder({
    where: () => ({ closed: this.closed, chat: this.chat, path: this.path, mapId: this.map?.id }),
    readNote: (path, map) => this.plugin.repo.readNote(path, map),
    modelLabel: model => this.plugin.modelLabel(model),
    preflight: block => this.chatImages.preflight(block),
    confirmUsage: model => this.plugin.confirmAiUsage(model, async () => undefined),
    searchImages: (words, model, signal, said) => this.plugin.searchImages(words, model, signal, undefined, said),
    probe: (found, signal, minEdge) => this.chatImages.probe(found, signal, minEdge),
    usedImageKeys: () => this.chatImages.keysOfMap(),
    coverWanted: block => {
      const node = this.chatImages.coverTarget(block);
      return !!node && this.chatImages.hasNoCover(node);
    },
    fetchBytes: url => this.chatImages.fetchImage(url),
    write: (block, candidate, alive, cover) => this.chatImages.placeNow(block, candidate, alive, cover),
    models: () => this.chatImages.models(),
    canvasPreflight: (block, model) => this.chatImages.canvasRefusal(block) ?? this.chatImages.lookRefusal(model),
    writeCanvas: (block, _candidate, file, alive) => this.chatImages.writeCanvas(block, file, alive),
    lookAtCanvasImage: look => this.chatImages.look(look),
    added: (chat, blocks) => {
      for (const block of blocks) {
        chat.addImages(block);
        if (this.chatTurn.chatLastRecord) this.chatLog.session.images.set(block, this.chatTurn.chatLastRecord);
      }
      // The cards that could not start are settled now (their record line is written with the others).
      for (const block of blocks)
        if (block.state !== "searching") this.chatLog.session.images.get(block)?.images(block);
    },
    running: (chat, block) => chat.markImagesRunning(block),
    settle: (chat, block, patch) => this.chatControl.settleChatImages(chat, block, patch)
  });
=======
>>>>>>> /tmp/theirs.79062
  /** While a reply's actions are applied, repaints and the views' re-reads wait and happen once at the end (see ChatWriteBatch). */
  renderHold = 0;
  renderPending = false;
  /** The deleted map kept for undo (owned by the map file; read by the trash notice and tests). */
  get deletedMap(): DeletedMap | null {
    return this.mapFile.deleted;
  }
  set deletedMap(value: DeletedMap | null) {
    this.mapFile.deleted = value;
  }
  private mergeFlowState?: MergeFlow;
  /** Merging topics: the dialog, the AI merge and its failed draft, and the writes (merge-flow.ts). */
  private get mergeFlow(): MergeFlow {
    return (this.mergeFlowState ??= new MergeFlow({
      app: () => this.app,
      plugin: () => this.plugin,
      map: () => this.map,
      path: () => this.path,
      closed: () => this.closed,
      notes: () => this.notes,
      selection: () => this.selection,
      history: () => this.history,
      locks: {
        held: (node, except) => this.cardRuns.holds(node, "merge", except),
        reason: (ids, targetId, fresh) => this.runAvailability.mergeLockReason(ids, targetId, fresh)
      },
      freshNotes: () => this.runAvailability.freshNotes(),
      queue: { enqueue: work => this.mapQueue.enqueue(work), travel: again => this.historyTravel.travel(again) },
      paint: {
        render: () => this.render(),
        refreshPlan: () => this.chat?.refreshPlan(),
        focus: node => this.mapCamera.focusNode(node),
        contentEl: () => this.contentEl,
        progress: task => {
          return this.noteRecord.startTaskProgress(this.noteRecord.taskProgressKey("merge", task.mapPath), task.model);
        }
      },
      style: {
        cached: (language, options) => this.cardContext.mapStyleCached(language, options),
        load: async language => await this.cardContext.mapStyle(language),
        refresh: () => this.cardContext.refreshNoteStyles()
      },
      write: {
        hydrate: () => this.mapWrite.hydrate(),
        hasBookPipeline: () => this.runAvailability.hasBookPipeline(),
        beginMapTransaction: () => this.mapWrite.beginMapTransaction(),
        arrangeBranch: (map, parentId, movedIds, anchor) =>
          this.mapLayout.arrangeBranch(map, parentId, movedIds, anchor)
      },
      sources: {
        topicReferenceGroup: (sources, strength, options) =>
          this.cardContext.topicReferenceGroup(sources, strength, options)
      }
    }));
  }
<<<<<<< /tmp/ours.79062
  private chatLogState?: ChatRecords;
  /** The conversation record files and what is marked in them (chat-records.ts). */
  private get chatLog(): ChatRecords {
    return (this.chatLogState ??= new ChatRecords({
      app: () => this.app,
      plugin: () => this.plugin,
      map: () => this.map,
      path: () => this.path,
      closed: () => this.closed,
      chat: () => this.chat,
      notes: () => this.notes,
      files: () => this.chatFiles,
      autoApply: () => this.chatTurn.chatAutoApply,
      found: context => this.chatTurn.chatFound.get(context),
      flags: {
        startedResearch: () => this.chatTurn.chatStartedResearch,
        readsSources: () => this.chatTurn.chatReadsSources,
        restore: flag => {
          if (flag === "startedResearch") this.chatTurn.chatStartedResearch = true;
          else this.chatTurn.chatReadsSources = true;
        }
      },
      applying: () => this.mapChatConversation.applying,
      shownMapId: () => this.mapSwitch.mapId,
      relocate: () => this.chatWindow.relocateMapChat()
    }));
  }
=======
>>>>>>> /tmp/theirs.79062

  /** Which AI work holds each card (and the starting runs this view owns). */
  readonly cardRuns = new CardRuns({
    plugin: () => this.plugin,
    owner: () => this,
    mapPath: () => this.path,
    mapBatchKey: () => this.runAvailability.multiResearchKey(),
    isMerging: (id, except) => this.runAvailability.isMerging(id, except as MergeTask | undefined)
  });
  private reviewControlState?: StructureReviewControl;
  private titleSuggestState?: TitleSuggest;
  /** The suggested titles of the open map's cards (title-suggest.ts). */
  private get titleSuggest(): TitleSuggest {
    return (this.titleSuggestState ??= new TitleSuggest({
      session: () => this.session,
      plugin: () => this.plugin,
      runAvailability: () => this.runAvailability,
      cardRuns: () => this.cardRuns,
      researchAllRuns: () => this.researchAllRuns,
      reviewControl: () => this.reviewControl,
      mapWrite: () => this.mapWrite,
      closed: () => this.closed,
      presentation: () => this.presentationSession.presentation,
      render: () => this.render(),
      button: (parent, text, action) => this.uiParts.button(parent, text, action),
      whenEditing: (action, ids) => this.whenEditing(action, ids),
      onTab: id => this.treeProof.plain.holds(id),
      outlineImportTarget: () => this.outlineImportRun.outlineImportTarget(),
      captureBackgroundSession: () => this.mapQueue.captureBackgroundSession()
    }));
  }
  /** The title review window and its marks, and the tree proposals (structure-review-control.ts). */
  private get reviewControl(): StructureReviewControl {
    return (this.reviewControlState ??= new StructureReviewControl({
      app: () => this.app,
      plugin: () => this.plugin,
      map: () => this.map,
      closed: () => this.closed,
      describe: id => this.cardContext.describeForReview(id),
      freshNotes: () => this.runAvailability.freshNotes(),
      render: () => this.render(),
      card: id => this.mapCanvas.cardEls.get(id),
      session: () => this.mapQueue.captureBackgroundSession(),
      locks: {
        structure: (suggestion, fresh) => this.topicMove.structureLockReason(suggestion, fresh),
        proposalBlocked: proposal => this.topicMove.treeProposalBlocked(proposal),
        merging: id => this.runAvailability.isMerging(id),
        onTab: id => this.treeProof.plain.holds(id),
        heldByMerge: node => this.cardRuns.holds(node, "merge"),
        bookStructure: () => this.runAvailability.bookLock().structure
      },
      writes: {
        addNode: (parent, title, edit, focus) => this.topicCreate.addNode(parent, title, edit, focus),
        moveTopic: (node, parent) => this.topicMove.moveTopic(node, parent),
        confirmRemove: (node, hooks) => this.topicRemoval.confirmRemoveNode(node, hooks),
        removeInQueue: (node, branch, adopterId) => this.topicRemoval.removeInQueue(node, branch, adopterId),
        openMerge: (ids, done) => this.mergeFlow.openMerge(ids, done),
        importOutline: request => this.outlineImport.importOutline(request)
      }
    }));
  }
  private mapWriteState?: MapWrite;
  /** The open map's writes and reads (map-write.ts). */
  get mapWrite(): MapWrite {
    return (this.mapWriteState ??= new MapWrite({
      session: () => this.session,
      plugin: () => this.plugin,
      treeAlignment: () => this.treeAlignment,
      mapSourcesControl: () => this.mapSourcesControl,
      cardContext: () => this.cardContext,
      app: () => this.app,
      closed: () => this.closed,
      keptViewport: () => this.branchFocusView.keptViewport,
      syncHold: () => this.mapDiskSync.syncHold,
      syncPending: () => this.mapDiskSync.syncPending,
      render: () => this.render(),
      updateHistoryButtons: () => this.historyTravel.updateHistoryButtons(),
      captureViewSession: () => this.mapQueue.captureViewSession()
    }));
  }
  private unsubscribeResearch: (() => void) | null = null;
  private dragFrame: number | null = null;
  /** Evidence links already reported as the wrong way round, so a redraw does not log them again. */
  private canvasHoldState?: CanvasHold;
  /** When the canvas must stay put: drags, presses, Space and pending clicks (canvas-hold.ts). */
  private get canvasHold(): CanvasHold {
    return (this.canvasHoldState ??= new CanvasHold({
      session: () => this.session,
      mapCanvas: () => this.mapCanvas,
      selection: () => this.selection,
      chatHighlight: () => this.chatHighlight,
      contentEl: () => this.contentEl,
      closed: () => this.closed,
      render: () => this.render(),
      alignCardTools: card => this.cardToolbar.alignCardTools(card),
      cardKeyAction: (id, node, event) => this.keyboardNav.cardKeyAction(id, node, event)
    }));
  }
  private mapWindowState?: MapWindow;
  /** The window and document the map listens on (map-window.ts). */
  private get mapWindow(): MapWindow {
    return (this.mapWindowState ??= new MapWindow({
      contentEl: () => this.contentEl,
      canvasHold: () => this.canvasHold,
      cardTextEdit: () => this.cardTextEdit,
      mapCanvas: () => this.mapCanvas,
      onFocus: () => this.onMapWindowFocus()
    }));
  }
  private mapLayoutState?: MapLayout;
  /** Card sizes and arranging (map-layout.ts). */
  private get mapLayout(): MapLayout {
    return (this.mapLayoutState ??= new MapLayout({
      session: () => this.session,
      selection: () => this.selection,
      mapCanvas: () => this.mapCanvas,
      zonesAllowed: () => this.researchAll.areasShown(),
      textAnchoredX: (id, from, to) => this.textNodes.textAnchoredX(id, from, to),
      heights: () => this.cardFit.heights
    }));
  }
  private mapFindState?: MapSearchControl;
  private get mapFind(): MapSearchControl {
    return (this.mapFindState ??= new MapSearchControl({
      contentEl: () => this.contentEl,
      plugin: () => this.plugin,
      session: () => this.session,
      closed: () => this.closed,
      blocked: () => !!this.presentationSession.presentation || this.noteLoading.notesLoading(),
      cardEls: () => this.mapCanvas.cardEls,
      plain: () => this.treeProof.plain,
      announcer: () => this.mapCanvas.announcer,
      enqueue: work => this.mapQueue.enqueue(work),
      focusNode: node => this.mapCamera.focusNode(node, false),
      levels: () => this.levels,
      revealLayout: (map, open) => this.mapCamera.revealLayout(map, open),
      render: () => this.render(),
      mapWindowIsActive: () => this.mapCanvas.mapWindowIsActive(),
      cross: {
        locate: card => void this.locateCrossMapCard(card),
        cite: card => this.chatMapLinks.citeCrossMapCard(card),
        toChat: card => this.chatTurns.request.addCrossMapCardToChat(card)
      }
    }));
  }
  private onMapWindowFocus(): void {
    this.chat?.openingTip.windowFocused();
    if (!this.mapCanvas.focusRestorePending) return;
    this.mapCanvas.focusRestorePending = false;
    // A text editor reopened while the window was inactive never had focus: the field, not the block around it, gets it back.
    const editor = this.textNodes.editingTextId
      ? this.mapCanvas.textEls
          .get(this.textNodes.editingTextId)
          ?.querySelector<HTMLTextAreaElement>(".vam-text-node-input")
      : null;
    const doc = this.contentEl?.ownerDocument;
    if (editor && doc && focusIsLost(doc, this.contentEl)) {
      editor.focus({ preventScroll: true });
      editor.select?.();
      return;
    }
    this.mapCanvas.restoreMapFocus(this.mapCanvas.lastMapFocus);
  }
  closed = false;
  /** The map a state change is opening: a new tab's default map must not race it (see onOpen). */
  private requestedFile: string | null = null;
  private headerTitle = "";
  /** Raised by the header title refresh: the setState it causes asks the workspace to redraw the window title too. */
  private titleRefresh = false;
  /** Token-usage button and panel in the zoom controls; null when the plugin has no usage store. */
  private usageControl: UsageControl | null = null;
  constructor(
    leaf: WorkspaceLeaf,
    private plugin: VisualAgentMapPlugin
  ) {
    super(leaf);
    this.edgeLayerState = this.edgeLayer;
    this.installUndoScope(); // Here: Obsidian pushes view.scope when the leaf becomes active, which can be before onOpen() finishes.
  }
  getViewType(): string {
    return VIEW_TYPE;
  }
  getDisplayText(): string {
    return this.map?.title ?? "Visual Agent Map";
  }
  getIcon(): string {
    return "brain-circuit";
  }
  getState(): Record<string, unknown> {
    return { file: this.path };
  }
  /** A map is on its way to this tab (the tab was opened for it, or a state change is opening it): the default map must not open. */
  private mapOpenPending(): boolean {
    return Boolean(this.requestedFile) || Boolean(this.leaf && this.plugin.pendingTabMaps?.has(this.leaf));
  }
  /** The map this tab shows, or the one a state change has asked it to open and has not finished opening. */
  targetPath(): string | null {
    return this.requestedFile ?? this.path;
  }
  /**
   * Whether replacing this tab's map now would stop something: closing or switching a map aborts these (see
   * {@link MapQueue.dropMapBackground}, abortMapChat and the map-change branch of the chat mount).
   */
  hasRunningWork(): boolean {
    if (this.mapChatConversation?.controller || this.mapChatConversation?.applying) return true;
    // The chat's preparing stage (before its controller exists) is stopped by a map change too.
    if (this.chat?.isBusy || this.mapChatConversation?.prepAbandon) return true;
    return this.hasRunningWorkBesideChatTurn();
  }
  /**
   * {@link hasRunningWork} without the chat turn itself: inside its own turn the chat always counts as running, so a chat
   * open_map asks this to know whether switching would stop anything else.
   */
  private hasRunningWorkBesideChatTurn(): boolean {
    if (this.chatTurns.imageFinder.isRunning()) return true;
    if (this.plugin.topicRuns.synthesis.anyRunning(this)) return true;
    if (this.cardRuns.hasStarting() || this.mergeFlow.mergeDrafts.isRunning()) return true;
    if (this.outlineAi.task) return true;
    const runs = this.plugin.topicRuns,
      batches = this.plugin.expansionCoordinator;
    return (this.map?.nodes ?? []).some(
      node =>
        runs.isBusy(node.path) ||
        this.plugin.quickExpandPending?.has(node.path) ||
        batches.isRunning(node.path) ||
        batches.isQueued(node.path)
    );
  }
  async setState(state: Record<string, unknown>, result: { history: boolean; layout?: boolean }): Promise<void> {
    if (typeof state.file === "string" && state.file !== this.path && this.path && this.hasRunningWork()) {
      // Swapping this tab's map would stop its running work (as in switchToMap): the map opens in a new tab instead. Deferred,
      // so the new tab is made the active leaf after Obsidian's own activation of this one.
      const path = state.file;
      window.setTimeout(() => void this.plugin.openMapInNewTab(path).catch(error => errorNotice(error)), 0);
    } else if (typeof state.file === "string" && state.file !== this.path) {
      this.requestedFile = state.file;
      try {
        await this.openMap(state.file);
      } finally {
        this.requestedFile = null;
      }
      // Another map in the same tab: ask the workspace to redraw the tab and the window title, which names the map.
      result.layout = true;
    }
    if (this.titleRefresh) {
      this.titleRefresh = false;
      result.layout = true;
    }
    await super.setState(state, result);
  }
  /** Keeps the chat's current-note chip and the source-note guess in step with which notes are open and shown. */
  private registerWorkspaceEvents(): void {
    const workspace = this.app.workspace;
    if (typeof workspace?.on !== "function" || typeof this.registerEvent !== "function") return;
    this.registerEvent(
      workspace.on("active-leaf-change", leaf => {
        if (leaf?.view instanceof MarkdownView && leaf.view.file)
          this.chatSources.lastMarkdownPath = leaf.view.file.path;
        this.drawWhenShown();
        this.chat?.refreshNote();
        this.canvasChrome.syncStatusBarClearance();
      })
    );
    // A tab can be shown or hidden, or moved to another window, without the active leaf changing.
    this.registerEvent(
      workspace.on("layout-change", () => {
        this.headerBar.syncReaderToggle();
        this.chat?.refreshNote();
        this.canvasChrome.syncStatusBarClearance();
        this.drawWhenShown();
      })
    );
    // Collapsing or widening a side panel resizes the workspace, and it can hide the note that sat beside the map.
    this.registerEvent(
      workspace.on("resize", () => {
        this.chat?.refreshNote();
        this.headerBar.syncReaderToggle();
      })
    );
    // A deleted or renamed source note, folder or map changes what the data-sources button and panel say.
    const vault = this.app.vault;
    if (typeof vault?.on === "function") {
      this.registerEvent(vault.on("delete", () => this.mapSourcesControl?.refreshMapSourcesUi()));
      this.registerEvent(vault.on("rename", () => this.mapSourcesControl?.refreshMapSourcesUi()));
      // A reference shows what its original is now: any rename or delete, or a save of a file it was read from, reads it again.
      this.registerEvent(vault.on("delete", () => this.knowledgeRefLayer.invalidateKnowledgeRefs()));
      this.registerEvent(vault.on("rename", () => this.knowledgeRefLayer.invalidateKnowledgeRefs()));
      // An original put back (restore, undo of a delete, a sync) makes an unavailable reference usable again without reopening the map.
      this.registerEvent(
        vault.on("create", () => {
          if ([...this.knowledgeRefLayer.refResolved.values()].some(item => !item.ok))
            this.knowledgeRefLayer.invalidateKnowledgeRefs();
        })
      );
      // A chapter note of the open picture book was saved: a review box in it may have been ticked.
      this.registerEvent(
        vault.on("modify", file => {
          this.knowledgeRefLayer.invalidateKnowledgeRefs(file.path);
          this.bookBar.onBookNoteModified(file.path);
          // A target card of the waiting chat plan: Apply greys now (E3-z).
          this.mapChatConversation.noteModified(file.path);
        })
      );
    }
    // A note whose image or `topic-cover` just changed redraws only its own cover.
    const cache = this.app.metadataCache;
    if (typeof cache?.on === "function")
      this.registerEvent(
        cache.on("changed", file => {
          if (this.closed || !this.map) return;
          const node = this.map.nodes.find(item => item.path === file.path);
          const card = node ? this.mapCanvas.cardEls.get(node.id) : undefined;
          if (card && node) this.cardCoverLayer.paintCover(card, node.path);
        })
      );
  }
  async onOpen(): Promise<void> {
    this.closed = false;
    this.mapCanvas.announcer?.remove();
    // Outside contentEl, which every render empties (test doubles without a container simply have no announcer).
    this.mapCanvas.announcer = (this.containerEl as HTMLElement | undefined)?.createDiv({ cls: "vam-sr-only" }) ?? null;
    this.mapCanvas.announcer?.setAttr("role", "status");
    this.mapCanvas.announcer?.setAttr("aria-live", "polite");
    this.mapCanvas.announcer?.setAttr("aria-atomic", "true");
    this.researchStageClock.announcedStages.clear();
    this.unsubscribeResearch?.();
    this.unsubscribeResearch =
      this.plugin.researchProgress?.subscribe(path => this.researchPaint.onResearchProgress(path)) ?? null;
    this.usageControl?.stop();
    this.usageControl = this.plugin.usage ? new UsageControl(this.plugin.usage, () => this.path) : null;
    this.usageControl?.start();
    const epoch = ++this.mapQueue.viewEpoch;
    this.mapQueue.mapOpenEpoch++;
    this.contentEl.addClass("vam-view");
    this.contentEl.tabIndex = 0;
    this.registerWorkspaceEvents();
    // Copy and paste of branches: on the document, popout windows included (decision #29, evidence/clipboard-mime.md).
    this.mapClipboard.bindClipboard();
    // The listener belongs to the element (it goes away with it); a move to another window binds the new document.
    this.contentEl.onWindowMigrated?.(() => {
      this.mapClipboard.bindClipboard();
      this.mapWindow.bind();
    });
    // Presentation keys are taken in the capture phase, before any card or tree key handler can see them.
    this.registerDomEvent(this.contentEl, "keydown", event => this.presentationSession.presentationKey(event), {
      capture: true
    });
    this.registerDomEvent(this.contentEl, "keydown", event => this.onMapKeydown(event));
    this.registerDomEvent(this.contentEl, "focusin", event => this.uiParts.trackMapFocus(event.target));
    this.mapWindow.bind();
    await this.plugin.ready;
    if (this.closed || this.mapQueue.viewEpoch !== epoch) return;
    if (!this.path && !this.mapOpenPending()) {
      if (!this.plugin.repo.workspaceExists()) this.render();
      else {
        const files = await this.plugin.repo.mapFiles();
        if (this.closed || this.mapQueue.viewEpoch !== epoch) return;
        if (files.length) {
          const stale = (): boolean =>
            this.closed || this.mapQueue.viewEpoch !== epoch || this.mapOpenPending() || !!this.path;
          const defaultPath = await this.mapFiles.defaultMap(files, stale);
          if (defaultPath) await this.openMap(defaultPath);
        } else this.render();
      }
    }
    void this.plugin.feedback?.mapOpened();
  }
  /** True while this view has AI work going, also between two calls of it. */
  aiWorking(): boolean {
    const phase = this.chatChainRunner.current?.state.phase;
    const runs = [this.researchAllRuns, this.treeProof.proofRuns];
    return phase === "round" || phase === "waiting" || this.hasRunningWork() || runs.some(run => run.anyRunning);
  }
  cardCount(): number {
    return this.map?.nodes.length ?? 0;
  }
  /** This view is shown with its cards read and nothing laid over it, so an invitation would not cover work. */
  readyForInvitation(): boolean {
    return !this.mapCanvas.hiddenTab() && !this.noteLoading.notesLoading() && !this.presentationSession.presentation;
  }
  private onMapKeydown(event: KeyboardEvent): void {
    // Escape inside the chat window folds the window (the panel handles it); it never clears the map's selection.
    const target = event.target as HTMLElement | null;
    if (target?.closest("input, textarea, select, [contenteditable=true], .vam-map-chat")) return;
    if (this.selectTools.onMapLetterKey(event)) return;
    // Something that already took this Esc (a menu, a dialog), or a menu still open, closes alone; only a bare Esc clears the selection.
    // A menu that this very key just closed is already gone from the page, so its hide is remembered for the rest of the key event.
    if (event.key === "Escape" && (event.defaultPrevented || this.contentEl.ownerDocument.querySelector(".menu")))
      return;
    if (event.key === "Escape" && this.uiParts.menuClosedByKey) {
      // Still claimed: unhandled, Obsidian would activate a sidebar note with this same Esc and focus its editor.
      event.preventDefault();
      event.stopPropagation();
      return;
    }
    // An open search closes first, also when the focus went back to the map; so does a branch an outline reveal opened (no box).
    if (event.key === "Escape" && (this.mapFind.mapSearch || this.mapFind.searchOpen)) {
      event.preventDefault();
      event.stopPropagation();
      this.mapFind.closeMapSearch(false);
      return;
    }
    if (event.key === "Escape" && (this.levels.escape() || this.branchFocusView.exitBranchFocus())) {
      event.preventDefault();
      event.stopPropagation();
      return;
    }
    if (event.key === "Escape" && this.branchFocusView.focusMode) {
      event.preventDefault();
      event.stopPropagation();
      this.branchFocusView.setFocusMode(false);
      return;
    }
    if (event.key === "Escape") {
      const anchor = this.mapCanvas.describeMapFocus(target);
      // A pending cut ends with this Esc as well; the selection is cleared exactly as before.
      if (sessionFor(this.plugin).cancelCut()) this.crossMapPaste.refreshCutMarks();
      this.selectionState.applySelectionChange(this.selection.escape());
      this.chatPicture.clearChatImage();
      // The picture lost its chip, so it must not keep a focus ring either: focus goes to the map itself, as a lost focus does.
      if (target?.classList?.contains("vam-canvas-image") && this.contentEl.ownerDocument.activeElement === target) {
        if (this.contentEl.getAttribute("tabindex") === null) this.contentEl.tabIndex = -1;
        this.contentEl.focus({ preventScroll: true });
      }
      // Claimed here: unhandled, Obsidian answers Esc by activating another leaf and the next key edits that note.
      event.preventDefault();
      event.stopPropagation();
      this.mapCanvas.restoreMapFocus(anchor);
    }
  }
  private installUndoScope(): void {
    const scope = new Scope(this.app.scope);
    const seen = new WeakSet<object>();
    const run =
      (redo: boolean) =>
      (event: KeyboardEvent): boolean => {
        if (!redo && !this.closed && !event.isComposing && this.cardTextEdit.undoNewCardNow(event.target)) return false;
        if (this.closed || event.isComposing || isEditableTarget(event.target)) return true;
        // A presentation is read-only: undo and redo are swallowed, not passed on to Obsidian.
        if (this.presentationSession.presentation) return false;
        // Some hosts match the shifted letter as "Z" as well as "z"; one key press undoes one step.
        if (seen.has(event)) return false;
        seen.add(event);
        this.mapQueue.enqueue(() => this.historyTravel.travel(redo));
        return false;
      };
    scope.register(["Mod"], "z", run(false));
    scope.register(["Mod", "Shift"], "z", run(true));
    scope.register(["Mod", "Shift"], "Z", run(true));
    // F2 renames the focused map card; without one it stays Obsidian's "Rename file" (the view scope is matched first).
    scope.register([], "F2", (event: KeyboardEvent): boolean => {
      if (this.closed || event.isComposing || event.defaultPrevented) return true;
      if (this.presentationSession.presentation) return false;
      if (this.selection.state.multiSelectMode) return true;
      const node = this.levels.focusedCard(this.contentEl.ownerDocument?.activeElement);
      // A card without a read note leaves F2 to Obsidian; while the notes load the key is claimed and does nothing (decision #35).
      const run = node && this.keyboardNav.cardKeyAction("rename", node, event);
      if (run === undefined) return true;
      run?.();
      return false;
    });
    // Mod+Enter adds a subtopic and Shift+Enter a sibling of the focused card. Obsidian binds Mod+Enter to "open link in new tab"
    // before the card ever sees the key, so the view scope claims it while a card has focus.
    const cardKey =
      (sibling: boolean) =>
      (event: KeyboardEvent): boolean => {
        if (this.closed || event.isComposing || event.defaultPrevented) return true;
        // The book lock is asked per card by cardKeyAction below (only the book tree is locked, not a research tree beside it).
        if (this.presentationSession.presentation || this.noteLoading.notesLoading()) return false;
        if (this.selection.state.multiSelectMode) return true;
        const node = this.levels.focusedCard(this.contentEl.ownerDocument?.activeElement);
        const run = node && this.keyboardNav.cardKeyAction(sibling ? "add-sibling" : "add-child", node, event);
        if (!run) return true;
        run();
        return false;
      };
    scope.register(["Mod"], "Enter", cardKey(false));
    scope.register(["Shift"], "Enter", cardKey(true));
    // Mod+F opens the map search only while the keyboard is on the map itself; in an editor, the chat or any field it stays Obsidian's.
    scope.register(["Mod"], "f", (event: KeyboardEvent): boolean => this.mapFind.searchKey(event));
    scope.register([], "Escape", (event: KeyboardEvent): boolean => {
      if (this.closed || !this.keyboardNav.nowhere(event)) return true;
      this.onMapKeydown(event);
      return false;
    });
    this.scope = scope;
  }
  /** The card of this map, or of another one, shown where it is (locate-card.ts); null when it could not. */
  locateCrossMapCard(card: LocatedCard, keepTab = false): Promise<VisualAgentMapView | null> {
    const openHere = keepTab ? null : (path: string): Promise<void> => this.openMapInMutation(path);
    return locateCard({ view: this, plugin: this.plugin, mapId: this.map?.id, openHere }, card);
  }
  async onClose(): Promise<void> {
    this.closed = true;
    this.bookStart.bookStartModal?.close();
    this.bookStart.bookStartModal = null;
    this.chapterReview.drop();
    this.levels.stop();
    this.relatedJumps.close();
    this.chatTurn.chatSourceCache = null;
    this.mapDiskSync.unsyncedPaths = null;
    this.topicChatWindows.closeTopicChatWindow();
    this.cardStyle.styleOpen?.pop.close();
    this.treeProofMenu.treePicker?.pop.close();
    this.selectionBar.batchColorPop?.close(false);
    this.topicChatRequest.topicChatSessions.clear();
    if (this.plugin.repo.isDisposed()) this.topicChatRequest.topicChatRecords?.dispose();
    else this.topicChatRequest.topicChatRecords?.close();
    this.mapFind.closeMapSearch(false);
    this.presentationSession.exitPresentation(false);
    this.researchAll.stopResearchAll();
    this.treeProof.leaveTreeProof();
    this.researchAll.stopPlanning();
    this.canvasHold.clickPan?.stop();
    this.branchFocusView.branchFocus = null;
    this.dropCanvasInteractionModes();
    this.summaries.suspendSummaryEdit?.();
    this.summaries.pendingSummary = null;
    this.summaries.summaryEditDraft = null;
    this.cardCoverLayer.releaseCovers();
    this.mapClipboard.unbindClipboard?.();
    this.mapClipboard.unbindClipboard = null;
    this.mapWindow.release();
    this.canvasChrome.statusBarObserver?.disconnect();
    this.canvasChrome.statusBarObserver = null;
    this.canvasChrome.toolPlacementObserver?.disconnect();
    this.canvasChrome.toolPlacementObserver = null;
    this.canvasChrome.toolPlacementObserved = [];
    this.canvasChrome.statusBarObserved = null;
    this.canvasHold.renderAfterDrag = false;
    this.mapCanvas.announcer?.remove();
    this.mapCanvas.announcer = null;
    this.researchStageClock.announcedStages.clear();
    this.unsubscribeResearch?.();
    this.unsubscribeResearch = null;
    this.usageControl?.stop();
    this.usageControl = null;
    this.researchStageClock.stop();
    if (this.researchPaint.researchRenderTimer !== null) window.clearTimeout(this.researchPaint.researchRenderTimer);
    this.researchPaint.researchRenderTimer = null;
    this.bookBar.bookAuthoring.clear();
    this.hoverPreview.hoverResearch = null;
    this.plugin.releaseOutline(this);
    // The conversation is memory-only (DATA_CONTRACTS): tell the user before it is dropped, unless it was saved as a note
    // or the conversation record has it (switch on, file written, no failed write).
<<<<<<< /tmp/ours.79062
    if (this.chat?.hasUnsavedTurns && !this.chatLog.saved()) new Notice(t("ui.map_chat_unsaved_on_close"));
    this.chatLog.end("aborted", { reason: "view_closed" });
    this.chatLog.close();
    this.chatControl.abortMapChat();
=======
    if (this.chat?.hasUnsavedTurns && !this.chatTurns.records.saved()) new Notice(t("ui.map_chat_unsaved_on_close"));
    this.chatTurns.records.end("aborted", { reason: "view_closed" });
    this.chatTurns.records.close();
    this.chatTurns.control.abortMapChat();
>>>>>>> /tmp/theirs.79062
    this.chat?.dispose();
    this.mapSourcesControl?.dispose();
    this.plugin.topicRuns.synthesis.dropSyntheses(this);
    this.mergeFlow.mergeDrafts.stopAll();
    this.mergeFlow.mergeFailureNotice?.hide();
    this.mapQueue.dropMapBackground();
    this.mapQueue.viewEpoch++;
    this.mapQueue.mapOpenEpoch++;
    this.noteLoading.endNoteLoad();
    this.mapSync.cancelPendingRefresh();
    if (this.hoverPreview.hoverTimer !== null) window.clearTimeout(this.hoverPreview.hoverTimer);
    if (this.cardTextEdit.inlineNameGuardTimer !== null) window.clearTimeout(this.cardTextEdit.inlineNameGuardTimer);
    this.cardTextEdit.inlineNameGuardTimer = null;
    this.hoverPreview.hoverCard?.remove();
    this.canvasHold.dragCleanup?.();
    this.imageAnchors.anchorDragCancel?.(false);
    // Closing the map's view stops its picture-book run (resumable); the run's calls cannot outlive the view that drives them.
    if (this.path) void this.plugin.bookPipelineRuns?.stop(this.path);
    if (this.mapCamera.viewportTimer !== null) await this.mapCamera.flushPendingViewport();
  }
  async refreshFromPlugin(): Promise<void> {
    await this.mapWrite.hydrate();
    // A language change: the chat window's fixed words are set again (the panel itself is kept, with its draft and messages).
    this.chat?.relabel();
    // Only this repaint (a change made in another window) is held back from taking focus; the map's own repaints are not.
    this.externalRefresh = true;
    try {
      this.mapCanvas.renderPreservingFocus();
    } finally {
      this.externalRefresh = false;
    }
  }
  /** True only while refreshFromPlugin repaints (synchronously: every restorer it triggers runs inside that call). */
  private externalRefresh = false;
  syncOutline(): void {
    this.plugin.syncOutline(this.map, this.notes, this);
  }
  /** The path of the map this view shows ("" before one is open). */
  get mapPath(): string {
    return this.path;
  }
  reloadAfterAiRun(): void {
    this.mapDiskSync.reloadAfterAiRun(() => this.researchPaint.scheduleResearchRender());
  }
  private selectToolsState?: SelectTools;
  /** The Drag | Select switch, the S and T keys and the finish-selection tool (select-tools.ts). */
  get selectTools(): SelectTools {
    return (this.selectToolsState ??= new SelectTools({
      session: () => this.session,
      selection: () => this.selection,
      noteLoading: () => this.noteLoading,
      presentation: () => this.presentationSession.presentation,
      closed: () => this.closed,
      applySelectionChange: change => this.selectionState.applySelectionChange(change),
      autoLayout: () => this.layoutControls.autoLayout()
    }));
  }
  private headerLayoutState?: HeaderLayout;
  /** The header's data sources button and the entries a narrow header moves into ⋯ (header-layout.ts). */
  get headerLayout(): HeaderLayout {
    return (this.headerLayoutState ??= new HeaderLayout({
      session: () => this.session,
      contentEl: () => this.contentEl,
      mapSourcesControl: () => this.mapSourcesControl,
      mapFind: () => this.mapFind,
      mapQueue: () => this.mapQueue,
      bookStart: () => this.bookStart,
      researchAllRuns: () => this.researchAllRuns,
      runAvailability: () => this.runAvailability,
      researchAll: () => this.researchAll,
      researchBar: () => this.researchBar,
      treeProof: () => this.treeProof,
      travel: again => this.historyTravel.travel(again),
      openExportMenu: event => this.mapExport.openExportMenu(event)
    }));
  }
  private historyTravelState?: HistoryTravel;
  /** Undo / redo and the end of a chat reply's one undo step (history-travel.ts). */
  get historyTravel(): HistoryTravel {
    return (this.historyTravelState ??= new HistoryTravel({
      looseNotes: () => this.looseNotes,
      session: () => this.session,
      plugin: () => this.plugin,
      mapWrite: () => this.mapWrite,
      cardFit: () => this.cardFit,
      render: () => this.render(),
      chat: () => this.chat,
      contentEl: () => this.contentEl,
      enqueue: work => this.mapQueue.enqueue(work),
      followDone: id => this.researchPaint.followDone(id),
      noteStyles: () => this.cardContext.noteStyles,
      cardContext: () => this.cardContext,
      chatUndo: () => this.chatUndo
    }));
  }
  private noteLoadingState?: NoteLoading;
  /** The cards-before-notes state of a map open (note-loading.ts). */
  get noteLoading(): NoteLoading {
    return (this.noteLoadingState ??= new NoteLoading({
      session: () => this.session,
      plugin: () => this.plugin,
      app: () => this.app,
      chat: () => this.chat,
      contentEl: () => this.contentEl,
      closed: () => this.closed
    }));
  }
  private cardPaintPassState?: CardPaintPass;
  /** One paint over many cards, and the lookups it computes once (card-paint-pass.ts). */
  get cardPaintPass(): CardPaintPass {
    return (this.cardPaintPassState ??= new CardPaintPass({
      session: () => this.session,
      uiParts: () => this.uiParts,
      mapCanvas: () => this.mapCanvas,
      mapLayout: () => this.mapLayout,
      cardMarks: () => this.cardMarks,
      cardCoverLayer: () => this.cardCoverLayer,
      bookStructurePanel: () => this.bookStructurePanel,
      noteLoading: () => this.noteLoading,
      bookStart: () => this.bookStart,
      dragging: () => this.canvasHold.dragging,
      canvasNodes: () => this.keyboardNav.canvasNodes(),
      renderNode: (node, cut) => this.renderNode(node, cut),
      drawEdges: () => this.edgeLayer.drawEdges(),
      fitCards: cards => this.cardFit.fitCards(cards)
    }));
  }
  private levelsState?: LevelView;
  /** 逐層看: the whole map with three levels and one card opened for reading (levels/level-view.ts). */
  get levels(): LevelView {
    return (this.levelsState ??= new LevelView({
      cardKey: (event, el, node) => this.cardKeys.onCardKeydown(event, el, node, this.notes.get(node.id)),
      session: () => this.session,
      plugin: () => this.plugin,
      mapCanvas: () => this.mapCanvas,
      edgeLayer: () => this.edgeLayer,
      mapLayout: () => this.mapLayout,
      canvasNodes: () => this.keyboardNav.canvasNodes(),
      suspended: () => usesMapCards(this),
      plan: () => this.planPreview,
      plain: () => this.treeProof.plain,
      transform: () => this.mapCamera.transform(),
      render: () => this.render(),
      select: node => {
        this.selectionState.selectMapNode(node);
        if (this.plugin.detailsShown() && !this.noteLoading.notesLoading()) this.openDetails(node, "follow");
      },
      reading: on => this.layoutControls.legend.setReading(on),
      ...readingPort(this, this.mapCanvas, this.selection, this.selectionState, this.plugin),
      relatedJumps: () => this.relatedJumps,
      refs: () => this.knowledgeRefLayer,
      suggested: () => this.suggested,
      cardToolbar: () => this.cardToolbar,
      cardMenu: () => this.cardMenu,
      cardTextEdit: () => this.cardTextEdit,
      researchAgain: id => this.researchStatus.researchAgain(id)
    }));
  }
  private suggestedState?: SuggestedInView;
  get suggested(): SuggestedInView {
    return (this.suggestedState ??= new SuggestedInView({
      app: this.app,
      session: () => this.session,
      plugin: () => this.plugin,
      mapQueue: () => this.mapQueue,
      mapWrite: () => this.mapWrite,
      mapLayout: () => this.mapLayout,
      mapCanvas: () => this.mapCanvas,
      edgeLayer: () => this.edgeLayer,
      selection: () => this.selection,
      levels: () => this.levels,
      plain: () => this.treeProof.plain,
      legend: () => this.layoutControls.legend,
      busy: () =>
        !!this.mapFind.searchOpen || !!this.presentationSession.presentation || this.noteLoading.notesLoading(),
      canvasNodes: () => this.keyboardNav.canvasNodes(),
      transform: () => this.mapCamera.transform(),
      openModal: modal => this.uiParts.openMapModal(modal)
    }));
  }
  private relatedJumpsState?: RelatedJumps;
  /** 「相關卡片」 in this view: its list, the jump to a card of another map and the way back (related-cards/related-jumps.ts). */
  get relatedJumps(): RelatedJumps {
    return (this.relatedJumpsState ??= new RelatedJumps({
      session: () => this.session,
      plugin: () => this.plugin,
      levels: () => this.levels,
      mapCanvas: () => this.mapCanvas,
      contentEl: () => this.contentEl,
      render: () => this.render(),
      home: () => this.knowledgeRefLayer.home,
      openCard: card => this.locateCrossMapCard(card)
    }));
  }
  private branchFocusState?: BranchFocus;
  /** One branch shown alone, and focus mode (branch-focus.ts). */
  get branchFocusView(): BranchFocus {
    return (this.branchFocusState ??= new BranchFocus({
      session: () => this.session,
      closed: () => this.closed,
      presentation: () => this.presentationSession.presentation,
      selection: () => this.selection,
      mapCanvas: () => this.mapCanvas,
      uiParts: () => this.uiParts,
      render: () => this.render(),
      fitCards: ids => this.mapCamera.fitCards(ids),
      levelViewport: () => this.levels.keptViewport,
      mapNodeById: id => this.cardPaintPass.mapNodeById(id)
    }));
  }
  private topicLinksState?: TopicLinks;
  /** A topic's links: the card's link button and its menu, and the link section of the topic panel (topic-links.ts). */
  get topicLinks(): TopicLinks {
    return (this.topicLinksState ??= new TopicLinks({
      session: () => this.session,
      contentEl: () => this.contentEl,
      topicProperties: () => this.topicProperties,
      mapQueue: () => this.mapQueue,
      mapWrite: () => this.mapWrite,
      uiParts: () => this.uiParts
    }));
  }
  private aiLockControlState?: AiLockControl;
  /** The AI lock of a topic: the write, the card's lock button and the panel's switch (ai-lock-control.ts). */
  get aiLockControl(): AiLockControl {
    return (this.aiLockControlState ??= new AiLockControl({
      session: () => this.session,
      cardRuns: () => this.cardRuns,
      cardMarks: () => this.cardMarks,
      selection: () => this.selection,
      mapQueue: () => this.mapQueue,
      mapWrite: () => this.mapWrite,
      uiParts: () => this.uiParts
    }));
  }
  private hoverPreviewState?: HoverCard;
  /** The preview beside a card on hover or focus, its timer, and the card's unsaved research preview (hover-card.ts). */
  get hoverPreview(): HoverCard {
    return (this.hoverPreviewState ??= new HoverCard({
      session: () => this.session,
      plugin: () => this.plugin,
      app: () => this.app,
      owner: () => this,
      contentEl: () => this.contentEl,
      mapCanvas: () => this.mapCanvas,
      presentation: () => this.presentationSession.presentation,
      inlineName: () => this.cardTextEdit.inlineName,
      inlineSummary: () => this.cardTextEdit.inlineSummary,
      styleOpen: () => this.cardStyle.styleOpen
    }));
  }
  private cardStyleState?: CardStyle;
  /** The toolbar Style popover and the card it styles (card-style.ts). */
  get cardStyle(): CardStyle {
    return (this.cardStyleState ??= new CardStyle({
      session: () => this.session,
      mapCanvas: () => this.mapCanvas,
      cardMarks: () => this.cardMarks,
      contentEl: () => this.contentEl,
      cardPaintPass: () => this.cardPaintPass,
      runAvailability: () => this.runAvailability,
      mapQueue: () => this.mapQueue,
      topicProperties: () => this.topicProperties,
      anchorOf: id => this.levels.anchorOf(id),
      branchIds: id => this.topicRemoval.branchIds(id),
      whenEditing: (run, ids) => this.whenEditing(run, ids)
    }));
  }
  private layoutControlsState?: LayoutControls;
  /** Tidy, direction and spacing, folding, one branch's own arrangement, and their menu (layout-controls.ts). */
  get layoutControls(): LayoutControls {
    return (this.layoutControlsState ??= new LayoutControls({
      session: () => this.session,
      plugin: () => this.plugin,
      mapLayout: () => this.mapLayout,
      mapWrite: () => this.mapWrite,
      mapQueue: () => this.mapQueue,
      noteLoading: () => this.noteLoading,
      uiParts: () => this.uiParts,
      presentation: () => this.presentationSession.presentation,
      travel: toRedo => this.historyTravel.travel(toRedo),
      updateHistoryButtons: () => this.historyTravel.updateHistoryButtons(),
      flushChatRender: () => this.flushChatRender(),
      camera: () => this.mapCamera,
      plain: () => this.treeProof.plain,
      thirdLevel: () => this.levels.thirdLevel()
    }));
  }
  private imageDropState?: ImageDrop;
  /** Pictures coming in by drop, paste or the file picker, onto the canvas or onto a card (image-drop.ts). */
  get imageDrop(): ImageDrop {
    return (this.imageDropState ??= new ImageDrop({
      session: () => this.session,
      app: () => this.app,
      contentEl: () => this.contentEl,
      mapCanvas: () => this.mapCanvas,
      canvasItemEdits: () => this.canvasItemEdits,
      topicProperties: () => this.topicProperties,
      selection: () => this.selection,
      mapQueue: () => this.mapQueue,
      mapWrite: () => this.mapWrite,
      cardMenuWhileLoading: () => this.cardMenu.cardMenuWhileLoading(),
      onCanvasContextMenu: event => this.onCanvasContextMenu(event)
    }));
  }
  private chatSourcesState?: ChatSources;
  /** Where the chat and the card searches read from: the notes on screen, a note's text and a card's sources (chat-sources.ts). */
  get chatSources(): ChatSources {
    return (this.chatSourcesState ??= new ChatSources({
      session: () => this.session,
      app: () => this.app,
      contentEl: () => this.contentEl,
      ancestorChain: node => this.cardContext.ancestorChain(node),
      isImageRootId: id => this.cardContext.isImageRootId(id)
    }));
  }
  private mapFilesState?: MapFiles;
  /** Switching, adding, duplicating, repairing and starting maps, and the list of archived notes (map-files.ts). */
  get mapFiles(): MapFiles {
    return (this.mapFilesState ??= new MapFiles({
      session: () => this.session,
      app: () => this.app,
      plugin: () => this.plugin,
      contentEl: () => this.contentEl,
      mapQueue: () => this.mapQueue,
      uiParts: () => this.uiParts,
      chat: () => this.chat,
      render: () => this.render(),
      hasRunningWork: () => this.hasRunningWork(),
      openMapInMutation: path => this.openMapInMutation(path),
      startMapTitleEdit: () => this.cardTextEdit.startMapTitleEdit(),
      deleteCurrentMap: () => this.mapFile.confirmDelete(),
      parkFile: (file, collection, state) => this.topicRemoval.parkFile(file, collection, state)
    }));
  }
  private selectionBarState?: SelectionBar;
  /** The bar along the canvas bottom while cards are picked, its Color and Size popovers and its ⋯ menu (selection-bar.ts). */
  get selectionBar(): SelectionBar {
    return (this.selectionBarState ??= new SelectionBar({
      session: () => this.session,
      selection: () => this.selection,
      mapQueue: () => this.mapQueue,
      mapLayout: () => this.mapLayout,
      topicProperties: () => this.topicProperties,
      bookStart: () => this.bookStart,
      uiParts: () => this.uiParts,
      selectionBarEl: () => this.selectionState.selectionBarEl,
      cardActionContext: ids => this.cardActionContext(ids)
    }));
  }
  private researchPaintState?: ResearchPaint;
  /** Draws running research onto the cards already on screen, and the header's research meter (research-paint.ts). */
  get researchPaint(): ResearchPaint {
    return (this.researchPaintState ??= new ResearchPaint({
      session: () => this.session,
      closed: () => this.closed,
      mapCanvas: () => this.mapCanvas,
      noteRecord: () => this.noteRecord,
      researchStageClock: () => this.researchStageClock,
      plugin: () => this.plugin,
      hoverPreview: () => this.hoverPreview,
      cardMarks: () => this.cardMarks,
      cardFit: () => this.cardFit,
      cardContext: () => this.cardContext,
      edgeLayer: () => this.edgeLayer,
      canvasHold: () => this.canvasHold,
      cardCoverLayer: () => this.cardCoverLayer,
      researchRun: () => this.researchAll.meter(),
      owner: () => this
    }));
  }
  private synthesisDialogState?: SynthesisDialog;
  /** The synthesis of a topic's subtopics or of the selected topics: its dialog, run, retry and discard (synthesis-dialog.ts). */
  get synthesisDialog(): SynthesisDialog {
    return (this.synthesisDialogState ??= new SynthesisDialog({
      session: () => this.session,
      owner: () => this,
      plugin: () => this.plugin,
      topicIntegration: () => this.topicIntegration,
      noteRecord: () => this.noteRecord,
      noteLoading: () => this.noteLoading,
      selection: () => this.selection,
      mapQueue: () => this.mapQueue,
      cardContext: () => this.cardContext,
      selectionSynthesis: () => this.selectionSynthesis,
      uiParts: () => this.uiParts,
      render: () => this.render(),
      backgroundHooks: key => this.backgroundHooks(key)
    }));
  }
  private cardDropState?: CardDrop;
  /** Where a dragged card or group lands: the parent under the pointer and the map edit of a free drop (card-drop.ts). */
  get cardDrop(): CardDrop {
    return (this.cardDropState ??= new CardDrop({
      session: () => this.session,
      mapCanvas: () => this.mapCanvas,
      mapLayout: () => this.mapLayout,
      canvasImageLayer: () => this.canvasImageLayer,
      placeDroppedCard: (map, card, position) => this.topicMove.placeDroppedCard(map, card, position),
      droppedAmongSiblings: (map, card, dropped) => this.topicMove.droppedAmongSiblings(map, card, dropped),
      reorderDroppedByRow: (map, moved) => this.topicMove.reorderDroppedByRow(map, moved)
    }));
  }
  private cardDragDropState?: CardDragDrop;
  /** The release of a card drag: put back, add to the chat, change parent, move, or a plain click (card-drag-drop.ts). */
  get cardDragDrop(): CardDragDrop {
    return (this.cardDragDropState ??= new CardDragDrop({
      session: () => this.session,
      plugin: () => this.plugin,
      chat: () => this.chat,
      selection: () => this.selection,
      noteLoading: () => this.noteLoading,
      mapQueue: () => this.mapQueue,
      mapWrite: () => this.mapWrite,
      canvasHold: () => this.canvasHold,
      canvasItemEdits: () => this.canvasItemEdits,
      topicRemoval: () => this.topicRemoval,
      cardDrop: () => this.cardDrop,
      moveBranches: (roots, target, clearSelection) => this.topicMove.moveBranches(roots, target, clearSelection),
      applySelectionChange: change => this.selectionState.applySelectionChange(change),
      openDetails: (node, intent) => this.openDetails(node, intent),
      canSelectTopics: () => this.selectionState.canSelectTopics()
    }));
  }
  private emptyMapState?: EmptyMap;
  /** What an empty map's canvas says and offers: its first-topic buttons, or what the chat is doing (empty-map.ts). */
  get emptyMap(): EmptyMap {
    return (this.emptyMapState ??= new EmptyMap({
      session: () => this.session,
      closed: () => this.closed,
      plugin: () => this.plugin,
      chat: () => this.chat,
      mapChatConversation: () => this.mapChatConversation,
      cardMenu: () => this.cardMenu
    }));
  }
  private canvasChromeState?: CanvasChrome;
  /** Where the things over the canvas sit (tools, sources panel, status-bar clearance) and the gesture hint (canvas-chrome.ts). */
  get canvasChrome(): CanvasChrome {
    return (this.canvasChromeState ??= new CanvasChrome({
      closed: () => this.closed,
      plugin: () => this.plugin,
      contentEl: () => this.contentEl,
      mapCanvas: () => this.mapCanvas,
      mapSourcesControl: () => this.mapSourcesControl,
      chat: () => this.chat,
      selection: () => this.selection,
      canvasInsets: () => this.mapCamera.canvasInsets(),
      recentreReveal: () => this.mapCamera.recentreReveal()
    }));
  }
  private cardBookFaceState?: CardBookFace;
  /** The picture-book part of a card's face: its facts, header labels and "rerun this card" (card-book-face.ts). */
  get cardBookFace(): CardBookFace {
    return (this.cardBookFaceState ??= new CardBookFace({
      session: () => this.session,
      plugin: () => this.plugin,
      cardPaintPass: () => this.cardPaintPass,
      bookStructurePanel: () => this.bookStructurePanel,
      chapterReview: () => this.chapterReview,
      runAvailability: () => this.runAvailability,
      bookBar: () => this.bookBar,
      bookStart: () => this.bookStart,
      researchStageClock: () => this.researchStageClock,
      mapCanvas: () => this.mapCanvas,
      selection: () => this.selection,
      chapterRewrite: () => this.chapterRewrite,
      uiParts: () => this.uiParts,
      openCard: id => this.openDetails(this.cardPaintPass.mapNodeById(id)!)
    }));
  }
  private cardRunFaceState?: CardRunFace;
  /** What a running, queued or failed AI task adds to a card's face: its status, stop, retry and suggestion buttons (card-run-face.ts). */
  get cardRunFace(): CardRunFace {
    return (this.cardRunFaceState ??= new CardRunFace({
      session: () => this.session,
      plugin: () => this.plugin,
      cardPaintPass: () => this.cardPaintPass,
      cardRuns: () => this.cardRuns,
      researchStageClock: () => this.researchStageClock,
      researchStatus: () => this.researchStatus,
      selection: () => this.selection,
      uiParts: () => this.uiParts,
      runOwner: () => this,
      cardShowsSources: (progress, note) => this.researchPaint.cardShowsSources(progress, note),
      retrySynthesis: node => this.synthesisDialog.retrySynthesis(node),
      discardSynthesis: node => this.synthesisDialog.discardSynthesis(node)
    }));
  }
  private mapSyncState?: MapSync;
  /** The open map's file changed, moved or was deleted outside this view's own writes (map-sync.ts). */
  get mapSync(): MapSync {
    return (this.mapSyncState ??= new MapSync({
      session: () => this.session,
      closed: () => this.closed,
      mapQueue: () => this.mapQueue,
      canvasHold: () => this.canvasHold,
      mapCanvas: () => this.mapCanvas,
      plugin: () => this.plugin,
      mapWrite: () => this.mapWrite,
      chapterReview: () => this.chapterReview,
      bookStructurePanel: () => this.bookStructurePanel,
      deletedMap: () => this.deletedMap,
      render: () => this.render()
    }));
  }
  private mapDiskSyncState?: MapDiskSync;
  /** The read-back of the open map after a write (map-disk-sync.ts). */
  get mapDiskSync(): MapDiskSync {
    return (this.mapDiskSyncState ??= new MapDiskSync({
      session: () => this.session,
      closed: () => this.closed,
      mapQueue: () => this.mapQueue,
      chapterReview: () => this.chapterReview,
      plugin: () => this.plugin,
      crossMapPaste: () => this.crossMapPaste,
      mapWrite: () => this.mapWrite,
      mapCanvas: () => this.mapCanvas,
      canvasHold: () => this.canvasHold,
      cardMarks: () => this.cardMarks,
      followCards: drawn => {
        this.researchPaint.follow(drawn, this.contentEl, this.treeProof.levels.plainProgress());
        this.suggested.list.sync();
      },
      render: () => this.render(),
      refreshEach: nodes =>
        this.cardPaintPass.fitTogether(() => nodes.forEach(node => this.refreshCard(node, false, false))),
      running: node => this.cardRuns.holds(node, "paint") || this.researchPaint.isResearchQueued(node),
      renderLater: () => (this.renderWhenShown = true)
    }));
  }
  private cardBodyState?: CardBody;
  /** A card's kind tag and the text under its title (card-body.ts). */
  get cardBody(): CardBody {
    return (this.cardBodyState ??= new CardBody({
      session: () => this.session,
      cardMarks: () => this.cardMarks,
      cardContext: () => this.cardContext,
      researchAll: () => this.researchAll,
      mapLayout: () => this.mapLayout,
      cardPaintPass: () => this.cardPaintPass,
      cardTextEdit: () => this.cardTextEdit,
      hoverPreview: () => this.hoverPreview,
      researchPaint: () => this.researchPaint,
      runAvailability: () => this.runAvailability,
      plainView: () => this.treeProof.plain
    }));
  }
  private selectionStateState?: SelectionState;
  /** What a change of the selection repaints: the touched cards, the selection bar and the outline (selection-state.ts). */
  get selectionState(): SelectionState {
    return (this.selectionStateState ??= new SelectionState({
      session: () => this.session,
      closed: () => this.closed,
      plugin: () => this.plugin,
      selection: () => this.selection,
      keyboardNav: () => this.keyboardNav,
      selectionBar: () => this.selectionBar,
      mapCanvas: () => this.mapCanvas,
      chatPicture: () => this.chatPicture,
      mapFind: () => this.mapFind,
      canvasChrome: () => this.canvasChrome,
      cardToolbar: () => this.cardToolbar,
      chat: () => this.chat,
      relationLines: () => this.relationLines,
      selected: () => this.levels.selected(),
      render: () => this.render()
    }));
  }
  private mapCameraState?: MapCamera;
  /** Where the canvas looks: pan, zoom, fitting and the saved viewport (map-camera.ts). */
  get mapCamera(): MapCamera {
    return (this.mapCameraState ??= new MapCamera({
      session: () => this.session,
      contentEl: () => this.contentEl,
      plugin: () => this.plugin,
      keyboardNav: () => this.keyboardNav,
      canvasHold: () => this.canvasHold,
      cardFit: () => this.cardFit,
      edgeLayer: () => this.edgeLayer,
      topicChatRequest: () => this.topicChatRequest,
      selection: () => this.selection,
      cardToolbar: () => this.cardToolbar,
      noteLoading: () => this.noteLoading,
      branchFocusView: () => this.branchFocusView,
      levels: () => this.levels,
      mapCanvas: () => this.mapCanvas,
      mapLayout: () => this.mapLayout
    }));
  }
  private chatMapLinksState?: ChatMapLinks;
  /** What the chat and the menus do to topics of the open map: cite, locate, impact, pick subtopics (chat-map-links.ts). */
  get chatMapLinks(): ChatMapLinks {
    return (this.chatMapLinksState ??= new ChatMapLinks({
      session: () => this.session,
      closed: () => this.closed,
      plugin: () => this.plugin,
      selection: () => this.selection,
      mapQueue: () => this.mapQueue,
      knowledgeRefLayer: () => this.knowledgeRefLayer,
      mapCamera: () => this.mapCamera,
      mapCanvas: () => this.mapCanvas,
      chat: () => this.chat,
      mapChatConversation: () => this.mapChatConversation,
      chatReplyLoop: () => this.chatReplyLoop,
      summaries: () => this.summaries,
      render: () => this.render()
    }));
  }
  private topicCreateState?: TopicCreate;
  /** Making a topic card: from the menus, the keys and a card's edge (topic-create.ts). */
  get topicCreate(): TopicCreate {
    return (this.topicCreateState ??= new TopicCreate({
      session: () => this.session,
      plugin: () => this.plugin,
      cardTextEdit: () => this.cardTextEdit,
      cardContext: () => this.cardContext,
      selection: () => this.selection,
      mapWrite: () => this.mapWrite,
      mapQueue: () => this.mapQueue,
      mapLayout: () => this.mapLayout,
      mapCamera: () => this.mapCamera,
      mapCanvas: () => this.mapCanvas,
      keyboardNav: () => this.keyboardNav,
      whenEditing: (action, ids) => this.whenEditing(action, ids),
      readingId: () => this.levels.readingId
    }));
  }
  private presentationSessionState?: PresentationSession;
  /** Presentation mode on the open map: its state, its bar and its keys (presentation-session.ts). */
  get presentationSession(): PresentationSession {
    return (this.presentationSessionState ??= new PresentationSession({
      session: () => this.session,
      keyboardNav: () => this.keyboardNav,
      mapCanvas: () => this.mapCanvas,
      closed: () => this.closed,
      noteLoading: () => this.noteLoading,
      selection: () => this.selection,
      selectionState: () => this.selectionState,
      contentEl: () => this.contentEl,
      topicChatWindows: () => this.topicChatWindows,
      hoverPreview: () => this.hoverPreview,
      chat: () => this.chat,
      mapCamera: () => this.mapCamera,
      mapFind: () => this.mapFind,
      keptViewport: () => this.branchFocusView.keptViewport
    }));
  }
  private topicMoveState?: TopicMove;
  /** Moving topics to another parent or place: drag results, chat, keys, the outline and the menus (topic-move.ts). */
  get topicMove(): TopicMove {
    return (this.topicMoveState ??= new TopicMove({
      session: () => this.session,
      plugin: () => this.plugin,
      runAvailability: () => this.runAvailability,
      mapWrite: () => this.mapWrite,
      mapLayout: () => this.mapLayout,
      mapCanvas: () => this.mapCanvas,
      mapCamera: () => this.mapCamera,
      selection: () => this.selection,
      paintSelection: touched => this.selectionState.commitSelection(null, this.selection.state.selected, touched),
      noteLoading: () => this.noteLoading,
      mapQueue: () => this.mapQueue,
      topicRemoval: () => this.topicRemoval,
      crossMapPaste: () => this.crossMapPaste,
      presentationSession: () => this.presentationSession,
      offTab: ids => this.treeProof.plain.refuses(ids)
    }));
  }
  private looseNotesState?: LooseNotes;
  /** The notes of a mind map that are not on the canvas: unassigned and archived ones (loose-notes.ts). */
  get looseNotes(): LooseNotes {
    return (this.looseNotesState ??= new LooseNotes({
      session: () => this.session,
      app: () => this.app,
      plugin: () => this.plugin,
      uiParts: () => this.uiParts,
      mapFiles: () => this.mapFiles,
      mapQueue: () => this.mapQueue,
      topicMove: () => this.topicMove,
      topicRemoval: () => this.topicRemoval,
      crossMapPaste: () => this.crossMapPaste
    }));
  }
  private headerBarState?: HeaderBar;
  /** The buttons of the view's header and map tools (header-bar.ts). */
  get headerBar(): HeaderBar {
    return (this.headerBarState ??= new HeaderBar({
      session: () => this.session,
      app: () => this.app,
      leaf: () => this.leaf,
      contentEl: () => this.contentEl,
      selectTools: () => this.selectTools,
      mapFiles: () => this.mapFiles,
      headerLayout: () => this.headerLayout,
      uiParts: () => this.uiParts,
      mapFind: () => this.mapFind,
      mapQueue: () => this.mapQueue,
      historyTravel: () => this.historyTravel,
      bookStart: () => this.bookStart,
      mapExport: () => this.mapExport,
      researchBar: () => this.researchBar,
      openMapActions: (event, extra) => this.openMapActions(event, extra)
    }));
  }
  private uiPartsState?: UiParts;
  /** The buttons, menus, dialogs and focus return every part of the view shares (ui-parts.ts). */
  get uiParts(): UiParts {
    return (this.uiPartsState ??= new UiParts({
      mapCanvas: () => this.mapCanvas,
      contentEl: () => this.contentEl,
      stylePicker: () => this.stylePicker()
    }));
  }
  private mapQueueState?: MapQueue;
  /** The write queue's gestures and the open map's sessions and epochs (map-queue.ts). */
  get mapQueue(): MapQueue {
    return (this.mapQueueState ??= new MapQueue({
      plugin: () => this.plugin,
      session: () => this.session,
      closed: () => this.closed,
      notesLoading: () => this.noteLoading.notesLoading(),
      outlineAi: () => this.outlineAi,
      reviewControl: () => this.reviewControl,
      chatHighlight: () => this.chatHighlight,
      cardRuns: () => this.cardRuns
    }));
  }
  private outlineAiState?: OutlineAiDraft;
  /** The AI outlines of the open map: the import window's run and the quick outline (outline-ai-draft.ts). */
  private get outlineAi(): OutlineAiDraft {
    return (this.outlineAiState ??= new OutlineAiDraft({
      plugin: this.plugin,
      session: this.session,
      closed: () => this.closed,
      captureSession: () => this.mapQueue.captureBackgroundSession(),
      render: () => this.render(),
      openImport: (prefill, summaries) => this.outlineImport.openOutlineImport(prefill, summaries),
      lockedParent: (id, note) => !!this.runAvailability.aiLockReason("addChild", [id], new Map([[id, note]])),
      usageMapField: () => this.cardContext.usageMapField(),
      contentLanguage: (settings, request) => outputLanguageForMap(this.map, settings.language, request.topic),
      withSources: (request, signal, extra) => this.outlineImportRun.withOutlineSources(request, signal, extra),
      modelFor: runOnce => this.cardContext.modelFor(runOnce),
      place: node => this.outlineImportRun.outlinePlace(node),
      importOutline: request => this.outlineImport.importOutline(request)
    }));
  }
  private outlineImportState?: OutlineImport;
  /** Adding an outline to the open map, or creating a map from one (outline-import-control.ts). */
  get outlineImport(): OutlineImport {
    return (this.outlineImportState ??= new OutlineImport({
      session: () => this.session,
      plugin: () => this.plugin,
      app: () => this.app,
      uiParts: () => this.uiParts,
      mapQueue: () => this.mapQueue,
      outlineImportRun: () => this.outlineImportRun,
      outlineAi: () => this.outlineAi,
      cardContext: () => this.cardContext,
      openMapInMutation: path => this.openMapInMutation(path),
      closed: () => this.closed,
      fitNew: () => this.mapCamera.fitNew()
    }));
  }
  async openMap(path: string): Promise<void> {
    await this.plugin.mutate(() => this.openMapInMutation(path));
  }
  private async openMapInMutation(path: string): Promise<void> {
    const viewEpoch = this.mapQueue.viewEpoch,
      openEpoch = ++this.mapQueue.mapOpenEpoch;
    const isCurrent = () =>
      !this.closed && this.mapQueue.viewEpoch === viewEpoch && this.mapQueue.mapOpenEpoch === openEpoch;
    if (!isCurrent()) return;
    if (path !== this.path) {
      this.treeProofMenu.treePicker?.pop.close();
      // Another map on this screen ends the old map's picture-book run, as closing the view does.
      if (this.path) void this.plugin.bookPipelineRuns?.stop(this.path);
      // 全部研究 and a plan still being made stop with it.
      this.researchAll.stopResearchAll();
      this.treeProof.leaveTreeProof();
      this.researchAll.stopPlanning();
      this.mapFind.closeMapSearch(false);
      this.presentationSession.exitPresentation(false);
      this.branchFocusView.branchFocus = null;
    }
    if (this.mapCamera.viewportTimer !== null) {
      await this.mapCamera.flushPendingViewport();
      if (!isCurrent()) return;
    }
    if (path !== this.path) {
      this.mapCamera.cameraWhenShown = null;
      this.mapSourcesControl.mapSourcesOpen = false;
    }
    let map = await this.plugin.repo.readMap(path);
    const locked = await this.noteLoading.refreshCopyLock(path, isCurrent);
    if (!isCurrent()) return;
    // Another map, or the first one this window shows: its cards are drawn before the notes are read (a slow disk is slow per note).
    const progressive = map.nodes.length > 0 && (this.path !== path || this.paintCount === 0);
    if (this.path !== path) this.plugin.closeStaleDetails();
    if (this.path !== path) this.mapQueue.dropMapBackground();
    if (this.path !== path) {
      this.mergeFlow.dropFailedMergeDraft();
      this.chapterReview.drop();
      this.bookStructurePanel.dropBookOwnerLength();
      this.mapSync.cancelPendingRefresh();
      this.dropCanvasInteractionModes();
      this.imageAnchors.hiddenAnchors.clear();
    }
    this.session.open(path, map);
    this.selection.exitMultiSelect("openMap");
    this.history.clear();
    this.crossMapPaste.restoreCrossProxies();
    this.noteLoading.endNoteLoad();
    let load: NoteLoadState | null = null;
    if (progressive) {
      // Nothing of the map before this one may show or be used while this one is read.
      this.session.useNotes(new Map());
      this.mapSourcesControl?.reset();
      const state: NoteLoadState = {
        epoch: openEpoch,
        read: 0,
        total: map.nodes.length,
        framed: false,
        pending: new Set(),
        frameTimer: null,
        raf: null,
        isCurrent
      };
      load = state;
      this.noteLoading.noteLoad = state;
      // A fast read paints once, as it always did; the cards come early only when the wait is long enough to notice.
      this.noteLoading.drawEarly(state, map.nodes, () => this.render());
    }
    try {
      await this.mapWrite.hydrate(
        isCurrent,
        load
          ? (index, note) => {
              if (this.noteLoading.noteLoad !== load || !isCurrent()) return;
              const node = map.nodes[index];
              if (note && node) this.notes.set(node.id, note);
              load.read++;
              if (load.framed) this.noteLoading.syncLoadStatus();
              if (note && node && load.framed) {
                load.pending.add(node.id);
                this.cardPaintPass.scheduleLoadBatch(load);
              }
            }
          : undefined
      );
      if (!isCurrent()) return;
      if (!locked) await this.recoverInterruptedNotes(isCurrent);
      if (!isCurrent()) return;
      this.noteLoading.endNoteLoad(load);
      this.render();
      if (!locked) void this.chapterReview.reconcile(path, isCurrent);
      this.app.workspace.requestSaveLayout();
    } catch (error) {
      // A read that fails half way must not leave the map looking half read.
      if (load && this.noteLoading.noteLoad === load && isCurrent()) {
        this.noteLoading.endNoteLoad(load);
        this.render();
      }
      throw error;
    } finally {
      this.noteLoading.endNoteLoad(load);
    }
  }
  /**
   * A note still at `status: running` that no task in this plugin instance owns was left by a reload or a closed Obsidian:
   * mark it as an error so the card stops saying "AI running". One of 「把剩下 N 張做完」 is no error: that button tells it. Runs inside the mutation queue, so it does not queue again.
   */
  private async recoverInterruptedNotes(isCurrent: () => boolean): Promise<void> {
    if (!this.map) return;
    const message = t("ui.ai_task_interrupted_by_reload");
    const rest = new Set(this.noteRecord.justDone.restOf(this.map.id, this.map.nodes)?.ids);
    for (const node of [...this.map.nodes]) {
      if (!isCurrent()) return;
      const note = this.notes.get(node.id);
      if (note?.status !== "running" || this.plugin.isNoteTaskBusy(node.path)) continue;
      const was = !rest.has(node.id) ? undefined : note.detail.trim() ? "completed" : "idea";
      try {
        await this.plugin.repo.markInterruptedRun(
          node.path,
          message,
          () => !this.plugin.isNoteTaskBusy(node.path),
          was
        );
        if (!isCurrent()) return;
        const fresh = await this.plugin.repo.readNote(node.path, this.map ?? undefined);
        if (!isCurrent()) return;
        this.notes.set(node.id, fresh);
      } catch (error) {
        console.warn("Visual Agent Map interrupted run", error);
      }
    }
  }
  /** The style folder for the pickers; a plugin without a style store (a test double) has none. */
  private stylePicker(): StylePicker | undefined {
    return stylePickerFor(this.app, this.plugin);
  }
  private analysisTreeState?: AnalysisTreeBuild;
  private get analysisTree(): AnalysisTreeBuild {
    return (this.analysisTreeState ??= new AnalysisTreeBuild({
      app: () => this.app,
      plugin: () => this.plugin,
      map: () => this.map,
      path: () => this.path,
      notes: () => this.notes,
      selection: () => this.selection,
      captureSession: () => this.mapQueue.captureBackgroundSession(),
      usageMapField: () => this.cardContext.usageMapField(),
      writeNewBranches: (before, create, placeTree) =>
        this.crossMapPaste.writeNewBranches(before, null, create, undefined, placeTree),
      contentLanguage: (map, goal) => outputLanguageForMap(map, this.plugin.settings.language, goal),
      cardHeightOf: () => this.mapLayout.cardHeightOf,
      openInNewTab: async path => (await this.plugin.openMapInNewTab(path))?.path === path,
      render: () => this.render(),
      focusNode: node => this.mapCamera.focusNode(node, false)
    }));
  }
  openAnalysisBuild(book = false): void {
    void (book ? this.analysisTree.makeBook() : this.analysisTree.open());
  }
  /** The tab's "More options" menu: export the open map as OPML or FreeMind. Reading only, so a read-only map may use it. */
  override onPaneMenu(menu: Menu, source: string): void {
    super.onPaneMenu(menu, source);
    if (!this.map || !this.path) return;
    menu.addSeparator();
    for (const [format, key] of [
      ["opml", "ui.exchange_export_opml"],
      ["freemind", "ui.exchange_export_freemind"]
    ] as const)
      menu.addItem(item =>
        item
          .setTitle(t(key))
          .setIcon("file-output")
          .onClick(() => this.mapExport.exportExchange(format))
      );
  }
  /** Runs a card-tool action unless a presentation is on (these entries do nothing) or a card it changes stands on a tab (it says why). */
  private whenEditing(action: () => void, ids: readonly string[]): void {
    if (this.presentationSession.presentation || this.noteLoading.notesLoading()) return;
    if (!this.treeProof.plain.refuses(ids)) action();
  }
  private knowledgeRefLayerState?: KnowledgeRefLayer;
  /** The references to other-map cards (knowledge-ref-layer.ts). */
  private get knowledgeRefLayer(): KnowledgeRefLayer {
    return (this.knowledgeRefLayerState ??= new KnowledgeRefLayer({
      offTab: ids => this.treeProof.plain.refuses(ids),
      render: () => this.render(),
      session: () => this.session,
      plugin: () => this.plugin,
      mapCanvas: () => this.mapCanvas,
      mapWrite: () => this.mapWrite,
      mapLayout: () => this.mapLayout,
      runAvailability: () => this.runAvailability,
      closed: () => this.closed,
      presentation: () => this.presentationSession.presentation,
      enqueue: work => this.mapQueue.enqueue(work),
      drawEdges: () => this.edgeLayer.drawEdges(),
      canvasNodes: () => this.keyboardNav.canvasNodes(),
      clipboardReadOnly: () => this.clipboardReadOnly(),
      branches: () => ({
        crossMapPaste: () => this.crossMapPaste,
        noteRecord: () => this.noteRecord,
        selection: () => this.selection,
        levels: () => this.levels,
        relatedJumps: () => this.relatedJumps,
        newMenu: () => this.uiParts.newMenu()
      })
    }));
  }
  private canvasItemEditsState?: CanvasItemEdits;
  /** Edits to the map's free items (canvas-item-edits.ts). */
  private get canvasItemEdits(): CanvasItemEdits {
    return (this.canvasItemEditsState ??= new CanvasItemEdits({
      session: () => this.session,
      mapWrite: () => this.mapWrite,
      selection: () => this.selection,
      chatPicture: () => this.chatPicture,
      mapCanvas: () => this.mapCanvas,
      presentation: () => this.presentationSession.presentation,
      notesLoading: () => this.noteLoading.notesLoading(),
      offTab: ids => this.treeProof.plain.refuses(ids),
      render: () => this.render(),
      pictureFollowers: (map, seeds) => this.canvasImageLayer.pictureFollowers(map, seeds),
      shiftFollowers: (map, follow, dx, dy, done) => this.canvasImageLayer.shiftFollowers(map, follow, dx, dy, done)
    }));
  }
  private canvasImageLayerState?: CanvasImageLayer;
  /** The map's free images on the canvas, and what follows them when dragged (canvas-image-layer.ts). */
  private get canvasImageLayer(): CanvasImageLayer {
    return (this.canvasImageLayerState ??= new CanvasImageLayer({
      session: () => this.session,
      app: () => this.app,
      mapCanvas: () => this.mapCanvas,
      mapLayout: () => this.mapLayout,
      canvasItemEdits: () => this.canvasItemEdits,
      imageAnchors: () => this.imageAnchors,
      textNodes: () => this.textNodes,
      summaries: () => this.summaries,
      planPreview: () => this.planPreview,
      chatPicture: () => this.chatPicture,
      cardDragLines: () => this.cardDragLines,
      enqueue: work => this.mapQueue.enqueue(work),
      render: () => this.render()
    }));
  }
  private imageAnchorsState?: ImageAnchors;
  /** The anchors on annotated images (image-anchors.ts). */
  get imageAnchors(): ImageAnchors {
    return (this.imageAnchorsState ??= new ImageAnchors({
      session: () => this.session,
      plugin: () => this.plugin,
      canvasItemEdits: () => this.canvasItemEdits,
      mapCanvas: () => this.mapCanvas,
      mapWrite: () => this.mapWrite,
      mapLayout: () => this.mapLayout,
      planPreview: () => this.planPreview,
      contentEl: () => this.contentEl,
      enqueue: work => this.mapQueue.enqueue(work),
      render: () => this.render(),
      relationLines: () => this.relationLines
    }));
  }
  private imageMenuState?: ImageMenu;
  /** The right-click menus of a canvas image and of one anchor (image-menu.ts). */
  private get imageMenu(): ImageMenu {
    return (this.imageMenuState ??= new ImageMenu({
      session: () => this.session,
      app: () => this.app,
      canvasItemEdits: () => this.canvasItemEdits,
      uiParts: () => this.uiParts,
      imageAnchors: () => this.imageAnchors,
      imageActions: () => this.imageActions,
      mapQueue: () => this.mapQueue,
      selection: () => this.selection,
      noteLoading: () => this.noteLoading,
      canvasImageLayer: () => this.canvasImageLayer
    }));
  }
  /** A new text block changes the map's structure: refused while a picture-book run locks it (decision #35); existing blocks stay editable. */
  textAddLocked(): boolean {
    return this.runAvailability.bookLock().structure;
  }
  private mapExportState?: MapExport;
  /** Export of the open map and the snapshot the share dialog reads (map-export-control.ts). */
  get mapExport(): MapExport {
    return (this.mapExportState ??= new MapExport({
      session: () => this.session,
      plugin: () => this.plugin,
      app: () => this.app,
      uiParts: () => this.uiParts,
      mapCanvas: () => this.mapCanvas,
      mapLayout: () => this.mapLayout,
      summaries: () => this.summaries,
      mapQueue: () => this.mapQueue,
      outlineImportRun: () => this.outlineImportRun,
      cardCoverLayer: () => this.cardCoverLayer,
      contentEl: () => this.contentEl,
      noteLoading: () => this.noteLoading,
      openShare: () => this.plugin.openShare(this),
      plainView: () => this.treeProof.plain,
      levels: () => this.levels
    }));
  }
  private cardCoverLayerState?: CardCoverLayer;
  private get cardCoverLayer(): CardCoverLayer {
    return (this.cardCoverLayerState ??= new CardCoverLayer({
      session: () => this.session,
      plugin: this.plugin,
      app: () => this.app,
      cardContext: () => this.cardContext,
      mapWrite: () => this.mapWrite,
      markersEditable: node => this.topicProperties.markersEditable(node),
      closed: () => this.closed,
      button: (parent, text, action) => this.uiParts.button(parent, text, action),
      enqueue: work => this.mapQueue.enqueue(work),
      cardFit: () => this.cardFit,
      drawEdges: () => this.edgeLayer.drawEdges(),
      mapCanvas: () => this.mapCanvas,
      updateHistoryButtons: () => this.historyTravel.updateHistoryButtons()
    }));
  }
  private textNodesState?: TextNodeLayer;
  /** The text blocks on the map (text-node-layer.ts). */
  get textNodes(): TextNodeLayer {
    return (this.textNodesState ??= new TextNodeLayer({
      session: () => this.session,
      canvasItemEdits: () => this.canvasItemEdits,
      mapCanvas: () => this.mapCanvas,
      selection: () => this.selection,
      mapLayout: () => this.mapLayout,
      mapWrite: () => this.mapWrite,
      presentation: () => this.presentationSession.presentation,
      textAddLocked: () => this.textAddLocked(),
      enqueue: work => this.mapQueue.enqueue(work),
      drawEdges: () => this.edgeLayer.drawEdges(),
      promoteTextNode: id => this.textMenu.promoteTextNode(id),
      openAddMenu: (event, parent, afterTextId) => this.cardMenu.openAddMenu(event, parent, afterTextId),
      openUnlinkMenu: (id, anchor) => this.textMenu.openUnlinkMenu(id, anchor),
      liveLinks: text => this.edgeLayer.liveLinks(text),
      suppressClicksUntil: time => (this.canvasHold.suppressClickUntil = time)
    }));
  }
  /** Ends map-owned interactions before switching maps or closing; never focus a departing element. */
  private dropCanvasInteractionModes(): void {
    this.textNodes.cancelLinking(false, false);
    this.imageAnchors.cancelPicking(false);
    this.imageAnchors.cancelPlacing(false, false);
    this.topicLinks.closeTopicLinkMenu();
  }
  private textMenuState?: TextMenu;
  /** The unlink menu of a free text block and its promotion to a topic card (text-menu.ts). */
  get textMenu(): TextMenu {
    return (this.textMenuState ??= new TextMenu({
      session: () => this.session,
      plugin: () => this.plugin,
      canvasItemEdits: () => this.canvasItemEdits,
      uiParts: () => this.uiParts,
      mapCanvas: () => this.mapCanvas,
      mapQueue: () => this.mapQueue,
      runAvailability: () => this.runAvailability,
      mapWrite: () => this.mapWrite,
      mapLayout: () => this.mapLayout,
      selection: () => this.selection,
      addNode: (parent, title, edit, focus) => this.topicCreate.addNode(parent, title, edit, focus),
      liveLinks: text => this.edgeLayer.liveLinks(text),
      updateHistoryButtons: () => this.historyTravel.updateHistoryButtons()
    }));
  }
  /** The annotated-image anchors that relate to `nodeId` as the read-only prompt block (research and expand only); "" when there are none. */
  private anchorContextText(nodeId: string, language: ContentLanguage): string {
    const items = this.map?.canvasItems;
    if (!items?.length) return "";
    return anchorContextFor(items, nodeId, id => this.notes.get(id)?.title ?? "", language);
  }
  private summariesState?: Summaries;
  /** Summary brackets and boundaries (summaries.ts). */
  get summaries(): Summaries {
    return (this.summariesState ??= new Summaries({
      session: () => this.session,
      canvasItemEdits: () => this.canvasItemEdits,
      mapCanvas: () => this.mapCanvas,
      mapLayout: () => this.mapLayout,
      mapWrite: () => this.mapWrite,
      selection: () => this.selection,
      presentation: () => this.presentationSession.presentation,
      enqueue: work => this.mapQueue.enqueue(work),
      render: () => this.render(),
      newMenu: nodeId => this.uiParts.newMenu(nodeId),
      reveal: el => this.mapCamera.reveal(el),
      notesLoading: () => this.noteLoading.notesLoading(),
      onTab: id => this.treeProof.plain.holds(id),
      levels: () => this.levels
    }));
  }
  /** The edge "+ Topic card" on a single editable card (V3.3 A6); it sits on the card's edge and never changes its size. */
  private paintCardEdgeEntries(card: HTMLElement, node: MapNode): void {
    if (
      !this.cardTextEdit.cardTextEditable() ||
      this.runAvailability.bookLock([node.id]).structure ||
      !this.plugin.settings ||
      !isManagedMapPath(this.plugin.settings, this.path)
    )
      return;
    const entries: CardEdgeEntry[] = [
      {
        kind: "add",
        label: t("ui.card_edge_add"),
        ariaLabel: t("ui.card_edge_add_label"),
        onClick: () => this.topicCreate.addTopicFromEdge(node)
      }
    ];
    paintCardEdge(card, entries, this.edgeSideOf(node), !this.uiParts.renderingCard);
  }
  /** The side child cards grow toward (read from the layout, never changed); other layouts fall back to the right. */
  private edgeSideOf(node: MapNode): CardEdgeSide {
    // An image root is a bar on its picture, and its parts stand in a ring right beside it: its entry sits above the bar, in the ring margin.
    if (this.mapLayout.imageRootBox(node.id)) return "up";
    const direction = this.map ? this.mapLayout.directionOf(this.map, node.id) : "right";
    return direction === "left" || direction === "down" || direction === "up" ? direction : "right";
  }
  private planPreviewState?: PlanPreview;
  /** The dashed preview of the chat plan waiting for a yes (chat-plan-overlay.ts). */
  private get planPreview(): PlanPreview {
    return (this.planPreviewState ??= new PlanPreview({
      session: this.session,
      planToken: () => this.mapChatConversation.planToken,
      levels: () => this.levels,
      stage: () => this.mapCanvas.stageEl,
      cardEls: () => this.mapCanvas.cardEls,
      imageEls: () => this.mapCanvas.canvasImageEls,
      shownCards: () => this.keyboardNav.canvasNodes(),
      pushHints: map => pushHintsFor(map, this.mapCanvas.cardEls, this.mapCanvas.summaryEls)
    }));
  }
<<<<<<< /tmp/ours.79062
  private chatRollupState?: ChatRollup;
  /** The chat's roll-up of final questions (chat-rollup.ts). */
  private get chatRollup(): ChatRollup {
    return (this.chatRollupState ??= new ChatRollup({
      session: this.session,
      runs: this.cardRuns,
      closed: () => this.closed,
      chain: () => this.chatChainRunner?.current ?? null,
      selectionIds: () => this.chatControl.chatSelectionIds(),
      planNodes: () => this.cardContext.subtreePlanNodes(),
      basisRelations: () => this.cardContext.basisRelations(),
      isFinalQuestion: id => this.cardContext.isFinalQuestionId(id),
      locked: id => !!this.runAvailability.aiLockReason("write", [id]),
      readSources: signal => this.cardContext.readMapSourceGroups(signal),
      integrate: (id, signal, groups, alive) =>
        this.topicIntegration.integrateOne(id, signal, groups, alive, undefined, this.runAvailability.chatChoice())
    }));
  }
  private mapSwitchState?: ChatMapSwitch;
  /** The maps the chat creates, renames and opens, and which map its conversation belongs to (chat-map-switch.ts). */
  private get mapSwitch(): ChatMapSwitch {
    return (this.mapSwitchState ??= new ChatMapSwitch({
      plugin: this.plugin,
      session: this.session,
      closed: () => this.closed,
      chat: () => this.chat,
      applying: () => this.mapChatConversation.applying,
      setApplying: on => (this.mapChatConversation.applying = on),
      runningWorkBesideTurn: () => this.hasRunningWorkBesideChatTurn(),
      openMapInMutation: path => this.openMapInMutation(path),
      renameMapTo: title => this.mapFile.rename(title),
      records: () => this.chatLog.session?.writer ?? null,
      recordTarget: () => this.chatLog.target(),
      flushSteers: send => this.mapChatConversation.flushSteers(send)
    }));
  }
=======
>>>>>>> /tmp/theirs.79062
  private chapterRewriteState?: BookChapterRewrite;
  /** Rewrite one chapter or the chapter pages, and pick a chapter's role: the card menu and the bar's questions (book-chapter-rewrite.ts). */
  private get chapterRewrite(): BookChapterRewrite {
    return (this.chapterRewriteState ??= new BookChapterRewrite({
      app: this.app,
      plugin: this.plugin,
      session: this.session,
      review: this.chapterReview,
      closed: () => this.closed,
      render: () => this.render(),
      hasBookPipeline: () => this.runAvailability.hasBookPipeline(),
      structureOf: order => this.bookStructurePanel.bookStructureOf(order),
      blocked: () => this.bookPipelineBlocked(),
      entry: run => this.bookBar.bookEntry(run),
      rereadCard: id => this.bookBar.rereadBookCard(id),
      barFocus: () => this.bookBar.bookBarFocus,
      focusBar: key => (this.bookBar.bookBarFocus = key)
    }));
  }
  /** The "rewrite this chapter" button in a chapter's note; see BookChapterRewrite.rerunFromNote. */
  rerunBookChapterFromNote(notePath: string): string | null {
    return this.chapterRewrite.rerunFromNote(notePath);
  }
  /** Keyboard and command route of the fold: focus stays on the card through the repaint. */
  private collapseByKey(node: MapNode): void {
    this.whenEditing(() => {
      this.mapCanvas.focusNodeId = node.id;
      this.layoutControls.toggleCollapsed(node);
    }, []);
  }
  private onCanvasContextMenu(event: MouseEvent): void {
    const hit = event.target as Element | null;
    const refEl = hit?.closest?.<HTMLElement>(".vam-knowledge-ref");
    if (refEl) return this.knowledgeRefLayer.openRefMenu(event, refEl.dataset.refId);
    const card = hit?.closest?.<HTMLElement>(".vam-node");
    // While the notes load one card's list still opens, its rows that write greyed with the reason (decision #35, P1.1).
    const loadingCard = this.cardMenu.cardMenuWhileLoading();
    if (card && !hit?.closest?.(INTERACTIVE_SELECTOR) && (this.summaries.canEditSummary() || loadingCard)) {
      const cardId = [...this.mapCanvas.cardEls].find(([, el]) => el === card)?.[0];
      if (cardId) this.cardMenu.openCardMenu(event, cardId, card);
      return;
    }
    const editable = this.canvasItemEdits.canEditCanvasItems();
    const target = event.target as Element | null;
    const imageEl = target?.closest?.<HTMLElement>(".vam-canvas-image");
    // While the notes load or topics are picked the image's menu still opens, its rows that write greyed with the reason
    // (decision #35, V3.3 G04-x); an anchor's menu does not. A presentation opens neither.
    if (imageEl && !this.presentationSession.presentation) {
      const dot = target?.closest?.<HTMLElement>(".vam-anchor[data-anchor-id]");
      const anchorId = dot?.dataset.anchorId;
      if (dot && anchorId && imageEl.dataset.itemId && !this.imageAnchors.placing && !this.imageAnchors.picking) {
        if (editable) this.imageMenu.openAnchorMenu(event, imageEl.dataset.itemId, anchorId, dot);
      } else this.imageMenu.openImageMenu(event, imageEl);
      return;
    }
    if (!editable) return;
    if (
      !target?.closest ||
      target.closest(".vam-node") ||
      target.closest(".vam-summary-text") ||
      target.closest(".vam-canvas-image") ||
      target.closest(".vam-text-node") ||
      target.closest(".vam-knowledge-ref") ||
      target.closest(".vam-boundary-label") ||
      target.closest(INTERACTIVE_SELECTOR)
    )
      return;
    const point = this.mapCanvas.stagePoint({ x: event.clientX, y: event.clientY });
    if (!point) return;
    event.preventDefault();
    const menu = this.uiParts.newMenu();
    menu.addItem(item =>
      item
        .setTitle(t("ui.canvas_image_insert"))
        .setIcon("image-plus")
        .onClick(() => this.imageDrop.openCanvasImagePicker(point))
    );
    if (this.canvasItemEdits.canEditText())
      menu.addItem(item => {
        item.setTitle(t("ui.text_node_add_here")).setIcon("sticky-note");
        // The picture-book lock greys the row and says why (decision #35).
        if (this.textAddLocked()) {
          this.uiParts.drawInDom(menu);
          item.setDisabled(true);
          (item as unknown as { dom?: HTMLElement }).dom?.addClass("vam-menu-has-reason");
          this.uiParts.menuHint(item, t(CARD_ACTION_REASONS.bookLock), "vam-menu-reason");
          return;
        }
        item.onClick(() => this.mapQueue.enqueue(() => this.textNodes.addFreeText(point)));
      });
    if (sessionFor(this.plugin).getReference() && this.knowledgeRefLayer.canEditKnowledgeRefs())
      menu.addItem(item =>
        item
          .setTitle(t("ui.knowledge_ref_paste"))
          .setIcon("clipboard-paste")
          .onClick(() => this.knowledgeRefLayer.pasteKnowledgeRef(this.selection.state.selected ?? null))
      );
    menu.showAtMouseEvent(event);
  }
  // ---- Clipboard: copy and paste of branches inside one map (decisions #25, #29) -----------------------------------
  private outlineImportRunState?: OutlineImportRun;
  /** Adding an outline to the open map, and what an outline request or export takes from it (outline-import-run.ts). */
  private get outlineImportRun(): OutlineImportRun {
    return (this.outlineImportRunState ??= new OutlineImportRun({
      session: () => this.session,
      plugin: this.plugin,
      cardContext: () => this.cardContext,
      selection: () => this.selection,
      runAvailability: () => this.runAvailability,
      mapWrite: () => this.mapWrite,
      mapLayout: () => this.mapLayout,
      researchRun: () => this.researchRun,
      captureSession: () => this.mapQueue.captureBackgroundSession(),
      render: () => this.render(),
      focusNode: (node, center) => this.mapCamera.focusNode(node, center),
      imagePurposeAbove: node => this.chatSources.imagePurposeAbove(node),
      onTab: id => this.treeProof.plain.holds(id)
    }));
  }
  private crossMapPasteState?: CrossMapPaste;
  /** Pasting and copying topics, within this map and across maps (cross-map-paste.ts). */
  private get crossMapPaste(): CrossMapPaste {
    return (this.crossMapPasteState ??= new CrossMapPaste({
      session: () => this.session,
      plugin: this.plugin,
      app: () => this.app,
      selection: () => this.selection,
      runAvailability: () => this.runAvailability,
      mapWrite: () => this.mapWrite,
      mapLayout: () => this.mapLayout,
      clipboardReadOnly: () => this.clipboardReadOnly(),
      offTab: ids => this.treeProof.plain.refuses(ids),
      render: () => this.render(),
      focusNode: (node, persist) => this.mapCamera.focusNode(node, persist),
      moveBranches: (roots, target) => this.topicMove.moveBranches(roots, target),
      paintCutMarks: () => this.paintCutMarks(),
      self: () => this,
      otherViews: () =>
        (this.app.workspace?.getLeavesOfType?.(VIEW_TYPE) ?? [])
          .map(leaf => leaf.view)
          .filter((view): view is VisualAgentMapView => view instanceof VisualAgentMapView && view !== this)
    }));
  }
  private mapClipboardState?: MapClipboard;
  private get mapClipboard(): MapClipboard {
    return (this.mapClipboardState ??= new MapClipboard({
      view: () => this,
      plugin: () => this.plugin,
      map: () => this.map,
      path: () => this.path,
      closed: () => this.closed,
      loading: () => this.noteLoading.notesLoading(),
      readOnly: () => this.clipboardReadOnly(),
      offTab: ids => this.treeProof.plain.refuses(ids),
      isActiveView: () => this.app.workspace?.getActiveViewOfType?.(VisualAgentMapView) === this,
      selection: () => this.selection,
      notes: () => this.notes,
      refreshCutMarks: () => this.crossMapPaste.refreshCutMarks(),
      enqueue: work => this.mapQueue.enqueue(work),
      paste: {
        images: event => this.imageDrop.pasteCanvasImages(event),
        outline: (request, placement) => this.outlineImportRun.importOutlineIntoMap(request, placement),
        branches: (payload, raw) => this.crossMapPaste.pasteBranches(payload, raw)
      }
    }));
  }
  /** True when branches cannot be changed here: presenting, loading, integration mode, AIM, or no saved map. */
  private clipboardReadOnly(): boolean {
    if (this.presentationSession.presentation || this.noteLoading.notesLoading()) return true;
    return this.selection.state.multiSelectMode || this.outlineImportRun.outlineImportTarget().map !== "editable";
  }
  /** Shows the card in the right pane: the user's request, or (`follow`) a selection the pane follows when it is shown. */
  openDetails(node: MapNode, intent: "user" | "follow" = "user"): void {
    void this.plugin
      .openDetails(this.plugin.repo.file(node.path), intent, this.treeProof.openedCard(node.id))
      .catch(error => errorNotice(error));
  }
  /**
   * The map commands of the command palette (they can take a hotkey; main.ts registers CARD_COMMANDS): `checking` answers
   * whether the command applies to this view now. Each runs its card action (card-actions.ts), under the same gates as the
   * card's menus; one that cannot run now is not offered (the palette lists no disabled commands).
   */
  mapCommand(action: MapCommandAction, checking: boolean): boolean {
    const map = this.map;
    if (!map || this.closed) return false;
    const id = CARD_COMMANDS.find(entry => entry.mapAction === action)?.action;
    const selected = map.nodes.find(node => node.id === this.selection.state.selected) ?? null;
    const ctx = { ...this.cardActionContext(selected), surface: "command" as const };
    const entry = actionsFor("command", ctx).find(row => row.action.id === id);
    if (!entry?.availability.ok) return false;
    if (!checking) entry.action.run(ctx);
    return true;
  }
  /** The card action registry's view methods (card-actions.ts), made once. */
  private cardActionHost?: CardActionHost;
  /**
   * What a card action reads now (card-actions.ts): one card, a selection or the right-clicked cards (`ids`), or the map
   * (null). The palette, the card ⋯ and the right-click menu read it (B05–B07); the other entries move to it in B08–B10.
   */
  cardActionContext(target: MapNode | readonly string[] | null): CardActionContext {
    const node = target && "id" in target ? target : null;
    const refsEditable = (): boolean =>
      this.knowledgeRefLayer.canEditKnowledgeRefs() && !(node && this.runAvailability.isMerging(node.id));
    this.cardActionHost ??= {
      addTopic: () => void this.topicCreate.ask(null),
      addChild: card => void this.topicCreate.ask(card),
      addTopicFromEdge: card => this.topicCreate.addTopicFromEdge(card),
      addSibling: card => void this.topicCreate.ask(this.map?.nodes.find(item => item.id === card.parentId) ?? null),
      ...this.treeProof.cardActions,
      research: () => askAiAboutSelectedCard(this.chat, this.plugin),
      openAiMenu: (card, opener) => this.topicChatWindows.cardAi.openMenu(card, opener),
      openStyle: (card, opener) => this.cardStyle.openStyleFor(card, opener),
      openRelated: (card, opener) => this.relatedJumps.openWindow(card, opener),
      rename: card => this.cardTextEdit.startCardTitleEdit(card, { select: true }),
      openNote: (card, newTab) => (newTab ? this.cardMenu.openNoteInTab(card) : this.openDetails(card)),
      addSummaryField: card => this.cardTextEdit.startCardSummaryEdit(card, 0),
      cardSettings: card => this.openNodePanel(card),
      selectSubtopics: card => this.chatMapLinks.selectSubtopics(card),
      addSummary: ids => this.summaries.addSummaryOver(ids),
      tidyBranch: card => this.layoutControls.runTidy(card.id),
      noteStyle: card => void this.topicProperties.chooseTopicStyle(card),
      fillAddMenu: (menu, card) => this.cardMenu.fillAddMenu(menu, card),
      fillBookMenu: (menu, card) => this.chapterRewrite.addMenu(menu, card),
      toggleCollapse: (card, byKey) => (byKey ? this.collapseByKey(card) : this.layoutControls.toggleCollapsed(card)),
      reorderSibling: (card, offset) => this.mapQueue.enqueue(() => this.topicMove.shiftSiblingByKey(card, offset)),
      remove: card => this.topicRemoval.removeByKey(card),
      enterBranchFocus: card => void this.branchFocusView.enterBranchFocus(card.id),
      exitBranchFocus: () => void this.branchFocusView.exitBranchFocus(),
      ...this.knowledgeRefLayer.cardActions,
      impactAnalysis: card => void this.chatMapLinks.showCardImpact(card.id),
      zoomFit: () => this.mapCamera.fit(),
      zoomReset: () => void (this.map && this.mapCamera.zoomBy(1 / this.map.viewport.zoom)),
      search: () => this.mapFind.openMapSearch(),
      shortcuts: () => this.openKeyboardShortcuts(),
      openBatchColor: opener => this.selectionBar.openBatchColor(opener),
      openBatchSize: opener => this.selectionBar.openBatchSize(opener),
      merge: () => this.mergeFlow.openMerge(),
      mergePlain: () => this.mergeFlow.openMerge(undefined, undefined, true),
      multiResearch: () => this.researchStatus.openMultiResearch(),
      chooseParent: copy => this.topicMove.chooseSelectedParent(copy),
      synthesize: () => this.selectionSynthesis.integrateSelected(),
      synthesizeSetup: () => this.synthesisDialog.openSelectionSynthesis(null),
      addFrame: () => this.chatMapLinks.openAddBoundary(),
      setAiLock: (nodes, locked) => this.mapQueue.enqueue(() => this.aiLockControl.setAiLock(nodes, locked)),
      removeSelected: () => this.topicRemoval.removeSelectedNow(),
      finishSelection: () => this.selectionState.applySelectionChange(this.selection.toggleMultiSelect())
    };
    const ids = node ? [node.id] : ((target as readonly string[] | null) ?? []);
    return {
      node,
      ids,
      nodes: this.map?.nodes ?? [],
      presentation: !!this.presentationSession.presentation,
      ...this.treeProof.actionState(node, ids, this.noteLoading.copyLocked ? "copy" : this.noteLoading.notesLoading()),
      multiSelect: this.selection.state.multiSelectMode,
      bookLock: this.runAvailability.bookLock(ids),
      hasViewport: !!this.mapCanvas.viewportEl,
      managedMap: !!this.plugin.settings && isManagedMapPath(this.plugin.settings, this.path),
      emptyCanvas: !!this.map && !this.map.nodes.length && this.emptyMap.emptyCanvasState() === "idle",
      branchFocused: !!this.branchFocusView.branchFocus,
      // A getter: it searches the map, every card's toolbar builds this on each render, and only the right-click menu reads it.
      knowledgeRefs: {
        get editable() {
          return refsEditable();
        },
        copied: !!sessionFor(this.plugin).getReference()
      },
      splitOffered: () => !!node && this.knowledgeRefLayer.split.offered(node),
      analysisRole: id => analysisRoles(this.map?.nodes ?? []).get(id) ?? null,
      note: id => this.notes.get(id),
      isMerging: id => this.runAvailability.isMerging(id),
      aiWriting: id => this.topicRemoval.aiWriting(id),
      titles: ids => ids.map(id => this.notes.get(id)?.title ?? id).join(t("ui.list_separator")),
      stylesEditable: !!node && this.topicProperties.markersEditable(node),
      aimMap: !!this.map?.aim,
      summaryFieldOffered: () => {
        const note = node ? this.notes.get(node.id) : undefined;
        return (
          !!node &&
          !!note &&
          this.cardTextEdit.cardTextEditable() &&
          !this.plugin.researchProgress?.get(node.path)?.preview?.summary &&
          this.cardTextEdit.inlineSummary?.id !== node.id &&
          this.treeProof.plain.lacksSummary(node.id, note.summary)
        );
      },
      relatedOffered: () => !!node && !this.levels.holds(node.id) && this.relatedJumps.offered(node.id),
      bookMenu: () =>
        !!node && (this.chapterRewrite.why(node) !== undefined || !!this.chapterRewrite.roleChoices(node)),
      mergeBlock: () => {
        const check = this.mergeFlow.mergeCheck();
        return check.ok ? null : check.reason;
      },
      multiResearchRunning: () =>
        this.plugin.expansionBatches.get(this.runAvailability.multiResearchKey())?.status === "running",
      host: this.cardActionHost
    };
  }
  openKeyboardShortcuts(): void {
    this.uiParts.openMapModal(new KeyboardShortcutsModal(this.app));
  }
  private openMapActions(event?: MouseEvent, extra?: MapActionItem[]): void {
    const menu = this.uiParts.newMenu();
    fillMapActions(menu, extra, {
      ...this.reviewControl.menuState(),
      present: this.presentationSession.canPresent() ? () => this.presentationSession.startPresentation() : null,
      suggested: this.suggested.opener(),
      outline: () => void this.plugin.activateOutline(this).catch(error => errorNotice(error)),
      focus: () => this.branchFocusView.setFocusMode(true),
      analysis: () => this.openAnalysisBuild(),
      organize: () => this.mapQueue.enqueue(() => this.looseNotes.openOrganizer()),
      repair: () => this.mapQueue.enqueue(() => this.mapFiles.repairMissingTopic()),
      shortcuts: () => this.openKeyboardShortcuts(),
      ...(this.plugin.feedback?.available ? { feedback: () => this.plugin.feedback.report() } : {})
    });
    this.uiParts.showMenuUnder(menu, event);
  }
  private mapFileHost(): MapFileHost {
    return {
      app: this.app,
      plugin: this.plugin,
      session: this.session,
      settlePath: next => {
        if (this.path !== next) {
          this.mapQueue.followTaskPaths(next);
          this.session.moveTo(next);
        }
        this.mapQueue.followedFrom = null;
      },
      // One branch shown alone and 逐層看 are view-only: Map.md keeps the camera from before them.
      savedForm: map => {
        const kept = this.branchFocusView.keptViewport;
        return kept ? { ...map, viewport: { ...kept } } : map;
      },
      dropOpenMap: () => {
        this.mapQueue.dropMapBackground();
        this.session.close();
        this.chapterReview.drop();
      },
      enqueue: work => this.mapQueue.enqueue(work),
      flushViewport: async () => {
        if (this.mapCamera.viewportTimer !== null) await this.mapCamera.flushPendingViewport();
      },
      hydrate: async () => {
        await this.mapWrite.hydrate();
      },
      render: () => this.render(),
      refocus: firstCard =>
        this.mapCanvas.restoreMapFocus(this.mapCanvas.lastMapFocus, firstCard ? this.mapCanvas.firstId : undefined),
      undoOne: () => this.historyTravel.travel(false),
      updateHistoryButtons: () => this.historyTravel.updateHistoryButtons()
    };
  }
  /** Draws again what a hidden tab drew without measures (see paint), then runs the camera move it was asked for, once it can be seen. */
  private drawWhenShown(): void {
    if (this.closed || this.mapCanvas.hiddenTab()) return;
    if (this.renderWhenShown) {
      this.renderWhenShown = false;
      this.render();
    }
    const camera = this.mapCamera.cameraWhenShown;
    this.mapCamera.cameraWhenShown = null;
    camera?.();
  }
  private renderWhenShown = false;
  render(step = false): void {
    if (step) return this.mapCanvas.renderForRun();
    // A batch of chat writes repaints once, when it is done.
    if (this.renderHold > 0 && !this.closed) {
      this.renderPending = true;
      return;
    }
    if (this.mapCanvas.holdWhileComposing() || this.mapCanvas.holdWhileTyping()) return;
    this.mapCanvas.timed(() => this.paint()); // The rest is outside paint(): its tail is pinned by the wiring tests (34, 42).
    this.noteLoading.lockWhileLoading();
    this.cardFit.settleCardHeights();
    this.suggested.list.sync();
    if (this.treeProof.plain.any() || this.map?.plainTabs) void this.treeProof.plain.afterPaint();
    this.chat?.refreshPlan?.(); // A waiting suggestion's Adopt follows the cards (merged or deleted greys it at once).
    this.reviewControl.treeProposalsWindow?.refresh(); // So does the open proposals list (an undo brings its rows back).
  }
  private paint(): void {
    // A hidden tab paints like any other (outline, title, canvas), so its other consumers stay live; its measures are 0, so it paints again when shown.
    if (!this.closed && this.mapCanvas.hiddenTab()) this.renderWhenShown = true;
    // Repainting would replace the dragged card and drop its pointer capture, so wait for the drop (a closed view still ends the drag below).
    if (this.canvasHold.dragging && !this.closed) {
      if (!this.canvasHold.dragStale()) {
        this.canvasHold.renderAfterDrag = true;
        return;
      }
      // The map the drag started on is gone (another map opened, or it was deleted): end the drag and repaint now.
      this.canvasHold.dragCleanup?.();
      this.canvasHold.renderAfterDrag = false;
    }
    this.imageAnchors.anchorDragCancel?.(false);
    this.paintCount++;
    this.emptyMap.emptyMapEl = null;
    // The dragged card is about to be replaced, so its pointer events would never arrive and the drag would stay "on".
    this.canvasHold.dragCleanup?.();
    this.canvasImageLayer.suspendEdits();
    if (this.closed) return;
    this.treeProof.plain.settle();
    this.levels.settle();
    // The outline lists the notes' titles and summaries: it waits for the final paint rather than show a half-read map.
    if (!this.noteLoading.noteLoad) this.plugin.syncOutline(this.map, this.notes, this);
    this.hoverPreview.close();
    const title = this.getDisplayText();
    if (title !== this.headerTitle) {
      this.headerTitle = title;
      window.setTimeout(() => {
        if (this.closed) return;
        this.titleRefresh = true;
        void this.leaf.setViewState({ type: VIEW_TYPE, state: this.getState() });
      }, 0);
    }
    const focusedCard = activeDocument.activeElement?.closest<HTMLElement>(".vam-node");
    if (focusedCard && this.contentEl.contains(focusedCard)) {
      const focused = activeDocument.activeElement;
      if (focused?.classList.contains("vam-card-resize") || focused?.classList.contains("vam-card-resize-y")) {
        if (!this.mapCanvas.focusResizeNodeId) {
          this.mapCanvas.focusResizeNodeId = focusedCard.dataset.nodeId ?? null;
          this.mapCanvas.focusResizeAxis = focused.classList.contains("vam-card-resize-y") ? "height" : "width";
        }
      } else this.mapCanvas.focusNodeId ??= focusedCard.dataset.nodeId ?? null;
    }
    const keepMapFocus = this.mapCanvas.holdMapFocus();
    const restoreChatFocus = this.chatWindow.detachMapChat();
    const topicChatHeld = this.topicChatWindows.detachTopicChat();
    const styleHeld = this.cardStyle.detachStylePopover();
    const pickerHeld = this.treeProofMenu.detachTreePicker();
    const restoreSearch = this.mapFind.holdMapSearch();
    this.mapSourcesControl?.detach();
    // A name being typed survives the repaint as its draft; one whose card is gone is dropped.
    this.cardTextEdit.suspendInlineName?.();
    const naming = this.cardTextEdit.inlineName;
    if (naming?.target === "card" && (naming.left?.() || !this.map?.nodes.some(node => node.id === naming.id)))
      this.cardTextEdit.inlineName = null;
    if (this.cardTextEdit.inlineName?.target === "map" && !this.map) this.cardTextEdit.inlineName = null;
    this.cardTextEdit.inlineNameInput = null;
    this.cardTextEdit.suspendInlineSummary?.();
    if (
      this.cardTextEdit.inlineSummary &&
      !this.map?.nodes.some(node => node.id === this.cardTextEdit.inlineSummary?.id)
    )
      this.cardTextEdit.inlineSummary = null;
    this.cardTextEdit.inlineSummaryInput = null;
    // The link menu's document listener outlives its DOM unless it is explicitly closed.
    this.topicLinks.closeTopicLinkMenu();
    this.contentEl.empty();
    this.contentEl.removeClass?.("is-notes-loading");
    this.contentEl.toggleClass("is-focus-mode", this.branchFocusView.focusMode && !!this.map);
    const toolbar = this.contentEl.createDiv("vam-toolbar");
    // The title ▾ opens the map menu (switch, rename, duplicate, delete); a rename edits the title in place.
    const switcher = toolbar.createDiv({ cls: "vam-map-switcher" });
    const mapName = this.map?.title ?? "Visual Agent Map";
    if (this.map && this.cardTextEdit.inlineName?.target === "map") {
      const field = this.cardTextEdit.createInlineNameInput(
        switcher,
        "vam-map-title-input",
        t("ui.rename_mind_map"),
        value => {
          const name = sanitizeGeneratedTitle(value ?? "").trim();
          if (!name || name === this.map?.title) this.cardTextEdit.renderAfterRelease();
          else
            this.mapQueue.enqueue(async () => {
              try {
                await this.mapFile.rename(name);
              } catch (error) {
                errorNotice(error);
                this.render();
              }
            });
        }
      );
      field.setAttr("size", String(Math.max(8, Math.min(40, [...field.value].length + 2))));
    } else {
      // The title ▾ is the one place to switch, rename, duplicate and delete maps.
      const title = switcher.createEl("button", { cls: "vam-map-title-button" });
      title.setAttr("aria-label", this.map ? t("ui.map_menu") : t("ui.switch_mind_map"));
      title.setAttr("aria-haspopup", this.map ? "menu" : "dialog");
      title.createSpan({ text: mapName, cls: "vam-map-title", attr: { dir: "auto" } });
      setIcon(title.createSpan("vam-map-switcher-icon"), "chevron-down");
      title.addEventListener("click", event => {
        event.stopPropagation();
        if (this.map) this.mapFiles.openMapTitleMenu(event);
        else this.mapFiles.openMapSwitcher();
      });
    }
    this.headerBar.renderNewMapButton(toolbar);
    if (this.map && this.map.nodes.length && !this.noteLoading.notesLoading())
      this.researchPaint.renderResearchProgress(toolbar, this.treeProof.levels.plainProgress());
    const headerActions = toolbar.createDiv("vam-toolbar-actions");
    if (this.map) this.headerBar.renderHeaderActions(headerActions);
    this.bookBar.renderBookPipelineBar(toolbar);
    // Focus mode hides the header; a running book's bar (with its Stop) is the one thing it keeps.
    toolbar.toggleClass("is-focus-empty", this.branchFocusView.focusMode && !toolbar.querySelector(".vam-book-bar"));
    if (!this.map && (this.history.canUndo || this.history.canRedo)) {
      const undo = this.uiParts.button(
        toolbar,
        t("ui.undo"),
        () => this.mapQueue.enqueue(() => this.historyTravel.travel(false)),
        !this.history.canUndo
      );
      undo.dataset.history = "undo";
      const redo = this.uiParts.button(
        toolbar,
        t("ui.redo"),
        () => this.mapQueue.enqueue(() => this.historyTravel.travel(true)),
        !this.history.canRedo
      );
      redo.dataset.history = "redo";
      this.historyTravel.updateHistoryButtons();
    }
    if (this.deletedMap?.deleted)
      this.uiParts.button(toolbar, t("ui.restore_deleted_map"), () =>
        this.mapQueue.enqueue(() => this.mapFile.restoreFromUi())
      );
    const startingSelection = this.cardRuns.startingTasks.get(this.synthesisDialog.selectionTaskKey());
    const selectionTask = this.plugin.topicRuns.synthesis.syntheses(this).selection;
    if (startingSelection && !(selectionTask?.mapPath === this.path && selectionTask.state === "running")) {
      // The dialog hid itself and the run has not produced its task yet: the bar still shows it and offers Stop.
      const state = this.contentEl.createDiv("vam-integration-progress");
      state.setAttr("aria-live", "polite");
      state.createSpan({ text: t("ui.integration_running") });
      this.uiParts.button(state, t("ui.stop_research"), () =>
        this.cardRuns.startingTasks.get(this.synthesisDialog.selectionTaskKey())?.abort()
      );
    }
    if (
      selectionTask &&
      selectionTask.mapPath === this.path &&
      !(startingSelection && selectionTask.state !== "running")
    ) {
      const task = selectionTask,
        state = this.contentEl.createDiv("vam-integration-progress");
      state.setAttr("aria-live", "polite");
      state.createSpan({
        text:
          task.state === "running"
            ? task.progress || t("ui.integration_running")
            : task.state === "applying"
              ? t("ui.integration_running")
              : task.state === "directions"
                ? t("ui.background_synthesis_directions_ready")
                : task.state === "failed"
                  ? task.progress || t("ui.integration_failed")
                  : t("ui.research_stopped_existing_content_was_preserved")
      });
      if (task.state === "running")
        this.researchStageClock.renderTaskProgress(
          state,
          this.contentEl,
          this.noteRecord.taskProgressKey("integration", task.mapPath)
        );
      if (task.state === "running")
        this.uiParts.button(state, t("ui.stop_research"), () => this.plugin.topicRuns.synthesis.stopSelection(this));
      if (task.state === "directions")
        this.uiParts
          .button(state, t("ui.choose_synthesis_direction"), () => this.synthesisDialog.openSelectionSynthesis(task))
          .addClass("vam-badge-new");
      if (task.state === "failed" || task.state === "cancelled") {
        this.uiParts.button(state, t("ui.try_again"), () => this.selectionSynthesis.retrySelectionSynthesis(task));
        this.uiParts.button(state, t("ui.discard_synthesis"), () =>
          this.selectionSynthesis.discardSelectionSynthesis()
        );
      }
    }
    if (!this.map) {
      const empty = this.contentEl.createDiv("vam-empty-state");
      empty.createEl("h2", {
        text: this.plugin.repo.workspaceExists() ? t("ui.no_map_open") : t("ui.agent_workspace_is_missing")
      });
      empty.createEl("p", {
        text: this.plugin.repo.workspaceExists()
          ? t("ui.open_or_create_map_hint")
          : t("ui.the_base_folders_can_be_safely_recreated_existing_notes_will")
      });
      const actions = empty.createDiv("vam-empty-actions");
      if (!this.plugin.repo.workspaceExists()) {
        this.uiParts
          .button(actions, t("ui.reconnect_existing_workspace"), () =>
            this.mapQueue.enqueue(() => this.plugin.offerWorkspaceReconnect())
          )
          .addClass("mod-cta");
        this.uiParts.button(actions, t("ui.repair_agent_workspace"), () =>
          this.mapQueue.enqueue(() => this.plugin.repairWorkspace())
        );
      }
      this.uiParts
        .button(actions, t("ui.create_a_new_mind_map"), () => this.mapFiles.openNewMindMapModal())
        .addClass("mod-cta");
      if (this.deletedMap?.deleted)
        this.uiParts.button(actions, t("ui.restore_deleted_map"), () =>
          this.mapQueue.enqueue(() => this.mapFile.restoreFromUi())
        );
      return;
    }
    this.backgroundBars.renderBackgroundBars(this.contentEl);
    // An empty map has nothing to select: leave topic selection (undo can empty a map while the bar is open).
    if (!this.map.nodes.length) this.selection.exitMultiSelect("emptyMap");
    this.branchFocusView.renderBranchFocusBar(this.contentEl);
    const tools = createDiv("vam-map-tools");
    if (this.map?.aim) this.headerBar.renderHiddenAimMapTools(tools);
    else this.headerBar.renderMapTools(tools);
    const workspace = this.contentEl.createDiv("vam-workspace");
    // The workspace is a row: the chat window (put in first by mountMapChat) and the canvas.
    const canvas = this.canvasChrome.startClear(workspace.createDiv("vam-canvas"));
    this.mapCanvas.viewportEl = this.levels.mark(canvas.createDiv("vam-viewport"));
    if (this.selection.state.multiSelectMode) this.mapCanvas.viewportEl.addClass("is-selecting");
    // A full repaint makes a new viewport, so it takes the several-selected class again (else every selected card shows its row).
    this.cardToolbar.syncToolsVisibility();
    // Canvas controls float over the map instead of stacking a second toolbar above it; the overlay covers the canvas only.
    const overlay = canvas.createDiv("vam-canvas-overlay");
    // Keyboard order is toolbar, then the cards, then the zoom controls (second overlay below): the toolbar comes first in the DOM.
    canvas.insertBefore(overlay, this.mapCanvas.viewportEl);
    if (tools.childElementCount) overlay.appendChild(tools);
    else tools.remove();
    this.mountMapChat(workspace, overlay);
    const bookBarHasFocus = this.bookBar.applyBookBarFocus();
    // The gesture hint goes away once the user has panned or zoomed; select mode keeps its gesture hint inside the selection bar, never over the canvas.
    // In select mode the selection bar (bottom-left) owns that space, so no hint is drawn there.
    // An empty map shows no gesture hint either: there is nothing to pan to or open yet.
    this.canvasChrome.hintEl =
      this.map.nodes.length > 0 && !this.selection.state.multiSelectMode && !this.plugin.settings.canvasHintSeen
        ? overlay.createSpan({
            cls: "vam-hint vam-canvas-hint",
            text: t("ui.drag_empty_space_to_pan_scroll_to_zoom_click_a_node_to_open")
          })
        : null;
    const controls = canvas.createDiv("vam-canvas-overlay vam-canvas-controls");
    this.canvasChrome.canvasControlsEl = controls;
    this.chatHighlight.renderChatAddedHint();
    const zoom = controls.createDiv("vam-zoom-controls");
    // Far left of the zoom controls; absent when the usage store could not be created.
    this.usageControl?.mount(zoom, controls);
    // The hint teaches pan, zoom and opening a card, so using a zoom-control button retires it too.
    this.uiParts.iconButton(zoom, "minus", t("ui.zoom_out"), () => {
      this.canvasChrome.markCanvasHintSeen();
      this.mapCamera.zoomBy(1 / 1.2, this.mapCamera.selectionAnchor() ?? undefined);
    });
    this.uiParts.iconButton(zoom, "plus", t("ui.zoom_in"), () => {
      this.canvasChrome.markCanvasHintSeen();
      this.mapCamera.zoomBy(1.2, this.mapCamera.selectionAnchor() ?? undefined);
    });
    this.uiParts.iconButton(zoom, "maximize", t("ui.show_all"), () => {
      this.canvasChrome.markCanvasHintSeen();
      this.mapCamera.fit();
    });
    // After the zoom buttons: Drag | Select (key S), then Layout (key T tidies the whole map).
    if (this.map.nodes.length) this.selectTools.renderSelectToggle(zoom);
    this.layoutControls.renderLayoutButton(zoom, () => this.researchStatus.trust.openInfo());
    // Presentation and the tools it hides are in the header ⋯ menu; focus mode leaves only this way back.
    if (this.branchFocusView.focusMode)
      this.uiParts
        .iconButton(canvas, "minimize-2", t("ui.exit_focus_mode"), () => this.branchFocusView.setFocusMode(false))
        .addClass("vam-exit-focus");
    this.mapCanvas.stageEl = this.mapCanvas.viewportEl.createDiv("vam-stage");
    // Before any card exists: focus handed back below measures the selected card's tool row, and a card on an untransformed stage
    // reads at scale 1 with no pan, which would throw the map off the canvas.
    this.mapCamera.applyStageTransform();
    this.mapCanvas.stageEl.setAttr("role", "tree");
    this.mapCanvas.stageEl.setAttr("aria-label", this.map.title);
    this.mapCanvas.stageEl.setAttr("aria-multiselectable", String(this.selection.state.multiSelectMode));
    this.cardCoverLayer.releaseCovers();
    this.mapCanvas.cardEls.clear();
    this.mapCanvas.textEls.clear();
    this.mapCanvas.summaryEls.clear();
    this.selectionState.cardChecks.clear();
    this.selectionState.selectionBarEl = null;
    this.edgeLayer.mountZones(this.mapCanvas.stageEl);
    this.mapCanvas.edgesEl = createSvg("svg");
    this.mapCanvas.edgesEl.addClass("vam-edges");
    this.mapCanvas.edgesEl.setAttribute("aria-hidden", "true");
    this.mapCanvas.stageEl.appendChild(this.mapCanvas.edgesEl);
    // A change to the map while the search has branches open drops the temporary view (its places were made for the old map).
    if (this.mapFind.searchOpen && (!this.map || this.mapFind.searchOpen.signature !== mapSignature(this.map)))
      this.mapFind.searchOpen = null;
    const shown = this.keyboardNav.canvasNodes();
    this.selection.prune(new Set([...shown.map(node => node.id), ...this.levels.ids()]));
    if (this.selection.state.multiSelectMode)
      this.selectionState.selectionBarEl = this.selectionBar.renderSelectionBar(canvas);
    this.selection.resetTabStop(shown.map(node => ({ id: node.id, parentId: node.parentId ?? null })));
    this.cardPaintPass.drawCards(cut => {
      for (const node of shown) this.renderNode(node, cut);
      this.levels.hideCards();
    });
    this.canvasImageLayer.renderCanvasItems();
    this.topicRemoval.paintRemovedBranch();
    this.knowledgeRefLayer.paintKnowledgeRefs();
    this.planPreview.paintGhosts();
    // A book bar that just took the keyboard keeps it: the card that held it before this repaint must not take it back.
    if (bookBarHasFocus) this.mapCanvas.focusNodeId = null;
    if (this.mapCanvas.focusNodeId) {
      this.mapCanvas.restoringFocus = true;
      try {
        this.mapCanvas.stageEl
          .querySelector<HTMLElement>(`[data-node-id="${CSS.escape(this.mapCanvas.focusNodeId)}"]`)
          ?.focus({ preventScroll: true });
      } finally {
        this.mapCanvas.restoringFocus = false;
      }
      this.mapCanvas.focusNodeId = null;
    }
    this.canvasHold.keepCanvasOnFieldRestore = false;
    if (this.mapCanvas.focusResizeNodeId) {
      this.mapCanvas.restoringFocus = true;
      try {
        this.mapCanvas.stageEl
          .querySelector<HTMLElement>(
            `[data-node-id="${CSS.escape(this.mapCanvas.focusResizeNodeId)}"] .${this.mapCanvas.focusResizeAxis === "height" ? "vam-card-resize-y" : "vam-card-resize"}`
          )
          ?.focus({ preventScroll: true });
      } finally {
        this.mapCanvas.restoringFocus = false;
      }
      this.mapCanvas.focusResizeNodeId = null;
    }
    if (!this.map.nodes.length) {
      this.emptyMap.emptyMapEl = this.mapCanvas.viewportEl.createDiv("vam-empty");
      this.emptyMap.fillEmptyMap(this.emptyMap.emptyMapEl);
    }
    this.panSelect.setupPan();
    this.imageDrop.setupCanvasImageInput();
    this.mapCamera.applyInitialViewport();
    this.mapCamera.transform();
    this.edgeLayer.drawEdges();
    this.levels.paint();
    restoreChatFocus();
    this.topicChatWindows.remountTopicChat(topicChatHeld, id => this.treeProof.plain.holds(id));
    this.cardStyle.remountStylePopover(styleHeld);
    this.treeProofMenu.remountTreePicker(pickerHeld);
    keepMapFocus();
    this.cardTextEdit.focusInlineName();
    this.cardTextEdit.focusInlineSummary();
    this.canvasChrome.syncStatusBarClearance();
    this.presentationSession.applyPresentationMarks();
    restoreSearch();
  }
  private renderNode(shownNode: MapNode, cut: ReadonlySet<string> = this.cardMarks.cutIds()): void {
    if (!this.mapCanvas.stageEl) return;
    // Every handler below acts on the real node, so nothing written to the map can carry display coordinates.
    const index = this.cardPaintPass.paintCardIndex ?? cardIndex(this.map?.nodes ?? []);
    const node = index.node(shownNode.id) ?? shownNode;
    const analysisRoleMap = this.cardPaintPass.paintAnalysisRoles ?? analysisRoles(this.map?.nodes ?? []);
    const analysisRole = analysisRoleMap.get(node.id);
    // A card whose note is not read yet is drawn from the map alone: the title the cache knows and grey bars for the summary.
    const loading = this.noteLoading.cardLoading(node);
    const note = loading ? undefined : this.notes.get(node.id),
      card = this.mapCanvas.stageEl.createDiv({
        cls: `vam-node${node.id === this.selection.state.selected || this.selection.state.multiSelected.has(node.id) ? " is-selected" : ""}`
      });
    this.mapCanvas.cardEls.set(node.id, card);
    if (loading) {
      card.addClass("vam-node-loading");
      card.setAttr("aria-busy", "true");
    }
    this.cardMarks.paintCut(card, node.id, cut.has(node.id));
    if (this.reviewControl.structureHighlight.has(node.id)) card.addClass("vam-structure-suggested");
    card.setAttr("role", "treeitem");
    card.setAttr("aria-level", String(index.depth(node)));
    card.setAttr(
      "aria-selected",
      String(node.id === this.selection.state.selected || this.selection.state.multiSelected.has(node.id))
    );
    if (node.aimKind) card.setAttr("data-aim-kind", node.aimKind);
    // An old AIM card keeps its AIM shape (data-aim-kind) but takes the ordinary card's colour and style (styles.css, .vam-aim-hidden).
    if (node.aimKind) card.addClass("vam-aim-hidden");
    if (node.aimKind === "conclusion") {
      const background = createSvg("svg");
      background.addClass("vam-conclusion-background");
      background.setAttribute("viewBox", "0 0 100 100");
      background.setAttribute("preserveAspectRatio", "none");
      background.setAttribute("aria-hidden", "true");
      background.setAttribute("focusable", "false");
      const shape = createSvg("polygon");
      shape.setAttribute("points", "25,0.5 75,0.5 99.5,50 75,99.5 25,99.5 0.5,50");
      shape.setAttribute("vector-effect", "non-scaling-stroke");
      background.appendChild(shape);
      card.appendChild(background);
    }
    // The type's SVG shape goes behind the text (an AIM card has none: its kind is always an ordinary topic).
    const kind = this.cardContext.topicKindOf(node.id);
    renderShapeBackground(card, this.cardContext.topicKindOf(node.id));
    card.dataset.nodeId = node.id;
    // Research state drives the card's frame: frontier (idea), running, concluded, or failed.
    const queued = this.researchPaint.isResearchQueued(node);
    const merging = this.runAvailability.isMerging(node.id);
    const active = this.cardRuns.holds(node, "paint");
    card.dataset.status = active ? "running" : queued ? "queued" : loading ? "idea" : (note?.status ?? "error");
    card.style.left = `${shownNode.x}px`;
    card.style.top = `${shownNode.y}px`;
    if (shownNode.width) card.style.width = `${shownNode.width}px`;
    // A fixed-height card grows while its summary is being typed (otherwise the field would cut the text); saving or Esc repaints it at its height.
    const typingSummary = this.cardTextEdit.inlineSummary?.id === node.id;
    if (shownNode.height && !typingSummary) card.style.height = `${shownNode.height}px`;
    // An image root is its picture's title bar: the box comes from the picture and nothing stored on the card counts.
    const roots = this.mapLayout.rootsOf(this.map);
    const rootBox = this.mapLayout.imageRootBox(node.id, this.map, roots);
    const rootImage = rootBox ? roots.get(node.id) : undefined;
    if (rootBox) {
      card.addClass("is-image-root");
      card.style.left = `${rootBox.x}px`;
      card.style.top = `${rootBox.y}px`;
      card.style.width = `${rootBox.w}px`;
      card.style.height = `${rootBox.h}px`;
    }
    card.tabIndex = node.id === this.selection.state.tabStopId ? 0 : -1;
    card.addEventListener("dragover", event => this.imageDrop.onCardDragOver(event, card, node));
    card.addEventListener("dragleave", event => this.imageDrop.onCardDragLeave(event, card));
    card.addEventListener("drop", event => this.imageDrop.onCardDrop(event, card, node));
    const header = card.createDiv("vam-node-header");
    this.cardMarks.labelCard(
      card,
      loading ? this.noteLoading.preReadTitle(node) : (note?.title ?? t("ui.note_missing"))
    );
    if (this.selection.state.multiSelectMode) {
      const select = header.createEl("input", { type: "checkbox" });
      select.checked = this.selection.state.multiSelected.has(node.id);
      select.setAttr("aria-label", note?.title ?? node.path);
      // The card itself is the tab stop; a checkbox per card would add one tab stop per topic.
      select.tabIndex = -1;
      this.selectionState.cardChecks.set(node.id, select);
      select.addEventListener("click", event => {
        event.stopPropagation();
        // The click that ends a drag grabbed by the checkbox is no tick: preventDefault puts the box back as it was.
        if (Date.now() < this.canvasHold.suppressClickUntil) {
          event.preventDefault();
          return;
        }
        this.selectionState.applySelectionChange(this.selection.setChecked(node.id, select.checked));
      });
    }
    const batch = this.plugin.expansionBatches.get(node.path);
    const research = this.plugin.researchProgress?.get(node.path);
    // The selected card's toolbar floats beside the card, so showing it never moves the card's content. Only what must always
    // show (status, stop and review actions, a folded branch's count) stays in the header; every other action, the link count
    // and the model name live here and appear with the selection.
    const tools = card.createDiv("vam-node-tools");
    cardToolbars.set(card, tools);
    if (!this.selection.state.multiSelectMode) this.cardToolbar.paintCardToolbar(tools, node);
    if (note) this.paintCardEdgeEntries(card, node);
    if (research) this.researchStageClock.researchSigs.set(node.path, this.researchStageClock.researchSig(research));
    else this.researchStageClock.researchSigs.delete(node.path);
    const bookCard = this.cardBookFace.bookCardOf(node, note);
    if (!loading) {
      const statusText = this.cardRunFace.paintStatus(header, note, research, merging, active, queued);
      this.cardBookFace.paintBookHeader(header, node, note, bookCard);
      if (note) {
        if (showsToResearch(kind, note.status))
          this.cardMarks.labelCard(card, t("ui.topic_card_label_0_1", note.title, statusText));
        else this.cardMarks.labelCard(card, note.title);
      }
    }
    this.cardBody.paintKind(card, header, node, note, kind, analysisRole);
    // Markers (done, warning, star, priority): decorative symbols in the header, named in the card's accessible name.
    this.cardMarks.paintCardMarkers(card, header, node.id);
    this.cardMarks.paintTreeTag(card, node.id);
    this.topicLinks.paintCardLinks(card, tools, node.id);
    // The topic colour comes last: its attribute and its name part (see paintCardColor).
    this.cardMarks.paintCardColor(card, note);
    this.cardMarks.paintCardStyle(card, note);
    if (header) this.aiLockControl.paintAiLock(card, header, node);
    // Failure reasons are shown on the card, not only in a hover tooltip.
    const errorDetails: string[] = [];
    const technicalDetails: string[] = [];
    collectFailure(this.plugin.topicRuns, node.path, note, errorDetails, technicalDetails);
    this.cardRunFace.paintRuns(node, note, {
      header,
      tools,
      errorDetails,
      technicalDetails,
      research,
      batch,
      merging,
      active,
      queued
    });
    // The link count and model name close the toolbar (after every action button above).
    const meta = toolsMetaCells.get(tools);
    if (meta) tools.appendChild(meta);
    const count = this.cardPaintPass.paintBranchSize?.(node.id) ?? descendants(this.map!.nodes, node.id).size;
    if (count) {
      if (shownNode.collapsed) {
        // A folded branch keeps its count on the card; expanding is a header button.
        const unfold = () => this.whenEditing(() => this.layoutControls.toggleCollapsed(node), []);
        this.uiParts.foldButton(header, count, unfold);
        // The card says so itself: an image root's overview title leaves room for this button (a class, not :has, which the store scan flags).
        if (rootBox) card.addClass("has-fold");
      }
    }
    // The cover frame sits above the title; it adds nothing when the topic has no local image.
    if (note) this.cardCoverLayer.paintCover(card, node.path);
    const shownTitle = loading ? this.noteLoading.preReadTitle(node) : (note?.title ?? node.path);
    const title = card.createEl("h3", { text: shownTitle, cls: "vam-card-title" });
    title.setAttr("title", shownTitle);
    title.setAttr("dir", "auto");
    // The picture's anchor count (and the "show all" button of hidden anchors) close the one-line bar.
    if (rootImage) {
      card.createSpan({ text: this.planPreview.countText(rootImage), cls: "vam-annotated-count" });
      this.imageAnchors.renderShowAllAnchors(card, rootImage);
    }
    // An AI card's star, question line and glyph hang on the title, so they are painted once it exists.
    if (note && !this.levels.holds(node.id) && this.cardTextEdit.namingCard === node.id) {
      // The field takes the heading's place (the heading stays for the card's label and tests that read it, but hidden).
      title.addClass("vam-sr-only");
      this.cardTextEdit.paintCardNameEdit(card, node, note);
    }
    // A researched card whose own findings contradict its claim-title: the suggestion sits between title and summary.
    const titleSuggestion = note && !loading ? activeTitleSuggestion(note) : undefined;
    if (
      note &&
      titleSuggestion &&
      !this.selection.state.multiSelectMode &&
      !this.presentationSession.presentation &&
      !this.noteLoading.notesLoading() &&
      !(this.cardTextEdit.inlineName?.target === "card" && this.cardTextEdit.inlineName.id === node.id) &&
      !research &&
      !active &&
      batch?.status !== "running" &&
      !this.titleSuggest.titleSuggestionLocked(node, note) &&
      !this.titleSuggest.titleSuggestionBusy(node)
    )
      this.titleSuggest.paintTitleSuggestion(card, node, note, titleSuggestion);
    // Double-click on the title opens the inline title field, as F2 does; on the cover picture it opens "Edit card".
    // It is handled on the card: enableDrag captures the pointer on the card, so a real mouse reports the card (not the
    // title or the picture) as the dblclick target.
    if (note && !this.selection.state.multiSelectMode)
      card.addEventListener("dblclick", event => this.cardKeys.onCardDoubleClick(event, card, title, node));
    this.cardBody.paintBody(card, node, note, { research, loading, bookCard });
    paintCardError(card, errorDetails, technicalDetails, this.uiParts, this.plugin.feedback);
    // A real press is handled by enableDrag's pointerup (which then holds back the click that follows), so the switch lives here too.
    this.enableDrag(
      card,
      node,
      (point, wasSelected) =>
        this.topicChatWindows.switchTopicChat(node, point.target) ||
        this.cardTextEdit.openCardTextEditor(point, card, node, wasSelected)
    );
    // Built during a presentation too: the stylesheet hides them and every handler returns early while presenting, so ending it needs no repaint.
    // Left as it was: an old AIM card keeps no resize handles (a source-text test pins this condition).
    if (!this.selection.state.multiSelectMode && !this.map?.aim && !node.aimKind && !rootBox) {
      this.cardResize.attachResizeHandle(card, node);
      this.cardResize.attachHeightHandle(card, node);
      this.cardResize.attachCornerHandle(card, node);
    }
    // Capture: sees presses on the card's own buttons and handles too, which the drag handler leaves alone. The browser focuses what was pressed right after this.
    card.addEventListener(
      "mousedown",
      () => {
        this.canvasHold.pressHoldsCanvas = true;
        window.setTimeout(() => (this.canvasHold.pressHoldsCanvas = false), 0);
      },
      true
    );
    card.addEventListener("keydown", event => this.cardKeys.onCardKeydown(event, card, node, note));
    const aimTopic = (on: boolean): void => {
      if (on) this.relationLines.hoverTopic = node.id;
      else if (this.relationLines.hoverTopic === node.id) this.relationLines.hoverTopic = null;
      else return;
      if (this.relationLines.anchorLinks.size || this.imageAnchors.anchorDots.size)
        this.relationLines.syncRelationClasses();
    };
    const shown = () => this.treeProof.plain.previewNote(node.id, note!);
    const armHover = (): void => {
      if (!note || this.selection.state.multiSelectMode || this.canvasHold.dragging) return;
      this.hoverPreview.schedule(() => {
        if (!this.canvasHold.dragging && card.isConnected) this.hoverPreview.showHoverCard(card, shown());
      });
    };
    card.addEventListener("mouseenter", () => {
      aimTopic(true);
      this.cardToolbar.alignCardToolsOnHover(card);
      armHover();
    });
    // A press closes the preview and no new mouseenter comes while the pointer stays: the click, or moving on, asks again.
    const rearmHover = (event: MouseEvent): void => {
      if (event.buttons || this.hoverPreview.hoverCard || this.hoverPreview.hoverTimer !== null) return;
      if ((event.target as Element).closest("button, input, textarea")) return;
      armHover();
    };
    card.addEventListener("click", event => {
      this.cardKeys.onCardClick(event, card, node);
      rearmHover(event);
    });
    card.addEventListener("mousemove", rearmHover);
    card.addEventListener("mouseleave", () => {
      aimTopic(false);
      this.hoverPreview.hideHoverCardSoon();
    });
    // Keyboard users reach the hover preview by focusing a card; its tools join the tab order only while it is focused.
    const toolButtons = (): HTMLElement[] =>
      Array.from(card.querySelectorAll<HTMLElement>("button, .vam-card-resize, .vam-card-resize-y"));
    card.addEventListener("focusin", event => {
      if (event.target === card) aimTopic(true);
      // The focus a press gives (a tool button, the card) must not re-place the row under the pointer: the click would miss it.
      if (!this.canvasHold.pressHoldsCanvas) this.cardToolbar.alignCardTools(card);
      for (const button of toolButtons()) button.tabIndex = 0;
      if (
        this.mapCanvas.restoringFocus ||
        event.target !== card ||
        !note ||
        this.selection.state.multiSelectMode ||
        !card.matches(":focus-visible")
      )
        return;
      this.hoverPreview.schedule(() => {
        if (card.isConnected && card.matches(":focus")) this.hoverPreview.showHoverCard(card, shown());
      });
    });
    card.addEventListener("focusout", event => {
      if (targetIs(event.relatedTarget, Node) && card.contains(event.relatedTarget)) return;
      aimTopic(false);
      for (const button of toolButtons()) button.tabIndex = -1;
      // A click can open the note beside the map, which takes the focus while the pointer still rests on the card. Focus going
      // to something on the map itself (the style panel, the chat) does close the preview: it would cover it.
      const onMap = targetIs(event.relatedTarget, Node) && this.contentEl.contains(event.relatedTarget);
      if (onMap || !card.matches(":hover")) this.hoverPreview.hideHoverCardSoon();
    });
    // Bottom, left and right need the whole card (the summary, the text column), so the cover is placed once it is built.
    this.cardCoverLayer.arrangeCardCover(card);
    if (shownNode.height && !typingSummary && !rootBox) this.cardFit.ensureClipParts(card);
    // During a paint every card is built first and measured afterwards: measuring each card as it is added would make the
    // browser lay out the whole stage once per card.
    this.cardPaintPass.fitCard(card, this.cardContext.topicKindOf(node.id));
  }
  /** Removes the hover preview at once, so it does not sit over a handle drag. */
  private dropHoverCard(): void {
    this.hoverPreview.clearHoverTimer();
    this.hoverPreview.hoverCard?.remove();
    this.hoverPreview.hoverCard = null;
  }
  hasPath(path: string): boolean {
    return !!this.map?.nodes.some(item => item.path === path);
  }
  /**
   * Brings an outline topic into view: selects its card and centers it. Never writes collapse or the map file.
   * Multi-select keeps its selection; the outline only moves the camera there. False when the map lacks the topic.
   * A card inside a collapsed branch is shown by the same view-only temporary expand a search hit uses (P1.6).
   */
  async revealPath(path: string): Promise<boolean> {
    const node = this.map?.nodes.find(item => item.path === path);
    if (!this.map || !node) return false;
    if (!this.levels.holds(node.id))
      this.mapFind.openForSearch(collapsedAncestors(this.treeProof.plain.folded(this.map.nodes), node.id));
    if (!this.selection.state.multiSelectMode) this.selectionState.applySelectionChange(this.selection.click(node.id));
    // Centering is the camera only: it is not saved, so an outline click never writes the map file.
    this.mapCamera.focusNode(node, false, true);
    // Focus goes back to the map (no scroll), so Esc after a reveal reaches the map's key handler, not a chat control.
    // A view built without a content element or a focusable one (tests) has nothing to focus.
    if (typeof this.contentEl?.focus === "function") this.contentEl.focus({ preventScroll: true });
    // The reader the outline opens beside the map slides in after this: the canvas narrows for a while, so re-centre on resize.
    this.mapCamera.revealResize = { id: node.id, until: Date.now() + 500 };
    return true;
  }
  private refreshCard(node: MapNode, redrawEdges = true, clearStatus = true): void {
    const card = this.mapCanvas.stageEl?.querySelector<HTMLElement>(`[data-node-id="${CSS.escape(node.id)}"]`),
      note = this.notes.get(node.id);
    if (!card || !note) return;
    const title = card.querySelector<HTMLElement>(".vam-card-title");
    const shownTitle = note.title;
    title?.setAttr("title", shownTitle);
    title?.setText(shownTitle);
    // Same summary rule as renderNode: a placeholder summary is not shown.
    let summary = card.querySelector<HTMLElement>(".vam-card-summary");
    const addLine = card.querySelector<HTMLElement>(".vam-card-summary-add");
    const typing = this.cardTextEdit.inlineSummary?.id === node.id;
    const editable = this.cardTextEdit.cardTextEditable();
    if (this.treeProof.plain.lacksSummary(node.id, note.summary)) {
      summary?.remove();
      // The faint "add a summary" line takes the summary's place (and goes again once a summary exists).
      if (!addLine && !typing && editable && title) {
        const line = card.createEl("p", { cls: "vam-card-summary-add", text: t("ui.card_summary_add_hint") });
        title.after(line);
      }
    } else {
      addLine?.remove();
      if (!summary && title && !typing) {
        summary = createEl("p", { cls: "vam-card-summary" });
        title.after(summary);
        this.cardCoverLayer.arrangeCardCover(card);
      }
      paintSummary(summary, this.treeProof.plain.previewNote(node.id, note).summary);
      this.researchPaint.paintPreviewLabel(card, false);
      if (editable) summary?.addClass("is-inline-editable");
    }
    const header = card.querySelector<HTMLElement>(".vam-node-header");
    const status = card.querySelector<HTMLElement>(".vam-node-header > .vam-status:not(.vam-aim-question-status)");
    if (!this.cardRuns.holds(node, "paint") && !this.researchPaint.isResearchQueued(node)) {
      // A running card keeps its running frame and chip until the next full render.
      const label =
        note.status === "completed" ? t("ui.researched") : topicStatusLabel(note.status, this.plugin.settings.language);
      card.dataset.status = note.status;
      if (showsToResearch(this.cardContext.topicKindOf(node.id), note.status))
        this.cardMarks.labelCard(card, t("ui.topic_card_label_0_1", note.title, label));
      else this.cardMarks.labelCard(card, note.title);
      if (note.status === "idea" || note.status === "completed") status?.remove();
      else if (status) {
        status.className = `vam-status vam-status-${note.status}`;
        status.setText(label);
      } else if (header) {
        const chip = header.createSpan({ cls: `vam-status vam-status-${note.status}`, text: label });
        if (header.firstChild && header.firstChild !== chip) header.insertBefore(chip, header.firstChild);
      }
    }
    // The label above was rewritten from the title and status; a typed topic keeps its type (a hypothesis its strength) in the accessible name.
    const kind = this.cardContext.topicKindOf(node.id);
    if (kind !== "topic") {
      const strength = this.cardContext.hypothesisStrengthOf(node.id),
        leaning = this.cardContext.hypothesisLeaningOf(node.id);
      const kindText =
          strength && leaning ? hypothesisTagText(leaning, strength, t) : t(TOPIC_KIND_SHAPES[kind].labelKey),
        named = this.cardMarks.cardName(card);
      if (named && !named.includes(kindText))
        this.cardMarks.labelCard(card, t("ui.topic_card_label_0_1", named, kindText));
    }
    const tools = cardToolbars.get(card);
    if (header) this.cardMarks.paintCardMarkers(card, header, node.id);
    this.cardMarks.paintTreeTag(card, node.id);
    if (tools) this.topicLinks.paintCardLinks(card, tools, node.id);
    this.cardMarks.paintCardColor(card, note);
    this.cardMarks.paintCardStyle(card, note);
    if (header) this.aiLockControl.paintAiLock(card, header, node);
    // A new title or summary changes the text's height, and the shape's padding follows it.
    this.cardPaintPass.fitCard(card, this.cardContext.topicKindOf(node.id));
    if (redrawEdges) this.edgeLayer.drawEdges();
  }
  /** Where an outside folder is judged from: this vault's real location (absent on a vault the plugin cannot locate). */
  private externalScope(): ExternalScope {
    const adapter = this.app.vault.adapter;
    return { vaultBase: adapter instanceof FileSystemAdapter ? adapter.getBasePath() : undefined };
  }
  /**
   * What a Next Step dialog needs to hide itself once AI starts: the card shows running and Stop from `begin` until
   * the provider accepts (`end`), and a result that arrives with the dialog closed is announced by one Notice.
   */
  private backgroundHooks(key: string, node?: MapNode): BackgroundHooks {
    let own: AbortController | undefined;
    const session = this.mapQueue.captureBackgroundSession();
    const currentNode = (): MapNode | undefined =>
      session() && node ? this.map?.nodes.find(item => item.id === node.id) : undefined;
    return {
      begin: controller => {
        if (!session() || controller.signal.aborted) {
          controller.abort();
          return;
        }
        own = controller;
        this.cardRuns.beginStarting(key, controller);
        this.render();
      },
      end: () => {
        const owned = this.cardRuns.endStarting(key, own);
        own = undefined;
        if (owned && session()) this.render();
      },
      completed: () => {
        const current = currentNode();
        if (!current) return;
        const title = this.notes.get(current.id)?.title ?? current.path;
        const view = {
          label: t("ui.background_view"),
          open: () => {
            const current = currentNode();
            if (current) this.openDetails(current);
          }
        };
        backgroundResultNotice(t("ui.background_research_done_0", title), view);
      }
    };
  }
  // ---- Topic chat (the small window next to a card) ------------------------------------------------------------
  private topicChatRequestState?: TopicChatRequest;
  /** Each topic's chat entry, the open window, their records, and what a question of it sends and carries out (topic-chat-request.ts). */
  private get topicChatRequest(): TopicChatRequest {
    return (this.topicChatRequestState ??= new TopicChatRequest({
      app: () => this.app,
      session: () => this.session,
      plugin: () => this.plugin,
      chatRequest: () => this.chatTurns.request,
      cardContext: () => this.cardContext,
      cardRuns: () => this.cardRuns,
      runAvailability: () => this.runAvailability,
      chatExpander: () => this.chatTurns.expander,
      closed: () => this.closed,
      mapLayout: () => this.mapLayout,
      topicChatWork: () => this.topicChatWork,
      startSynthesis: (...args) => this.synthesisDialog.startSynthesis(...args),
      topicChatRunPorts: () => this.topicChatRunPorts()
    }));
  }
  private topicChatWorkState?: TopicChatWork;
  /** The research run and the subtree steps a topic chat task carries out (topic-chat-work.ts). */
  private get topicChatWork(): TopicChatWork {
    return (this.topicChatWorkState ??= new TopicChatWork({
      session: () => this.session,
      plugin: () => this.plugin,
      cardContext: () => this.cardContext,
      cardRuns: () => this.cardRuns,
      runAvailability: () => this.runAvailability,
      topicChatRequest: () => this.topicChatRequest,
      startSynthesis: (...args) => this.synthesisDialog.startSynthesis(...args),
      hydrate: () => this.mapWrite.hydrate(),
      researchRun: () => this.researchRun
    }));
  }
  private treeProofState?: TreeProofControl;
  private get treeProof(): TreeProofControl {
    return (this.treeProofState ??= new TreeProofControl({
      session: () => this.session,
      plugin: () => this.plugin,
      cardContext: () => this.cardContext,
      runAvailability: () => this.runAvailability,
      researchAll: () => this.researchAll,
      cardRuns: () => this.cardRuns,
      noteRecord: () => this.noteRecord,
      mapWrite: () => this.mapWrite,
      treeAlignment: () => this.treeAlignment,
      researchAllRuns: () => this.researchAllRuns,
      plainPorts: () => ({
        mapLayout: this.mapLayout,
        mapCamera: this.mapCamera,
        presentation: !!this.presentationSession.presentation,
        opened: this.mapFind.searchOpen?.expanded ?? new Set(),
        selected: this.selection.state.selected
      }),
      render: step => this.render(step),
      closed: () => this.closed,
      updateHistoryButtons: () => this.historyTravel.updateHistoryButtons(),
      owner: () => this
    }));
  }
  private researchBarState?: ResearchBar;
  get researchBar(): ResearchBar {
    return (this.researchBarState ??= new ResearchBar({
      plugin: () => this.plugin,
      session: () => this.session,
      treeProof: () => this.treeProof,
      researchAll: () => this.researchAll,
      researchAllRuns: () => this.researchAllRuns,
      runAvailability: () => this.runAvailability,
      treeProofMenu: () => this.treeProofMenu,
      cardContext: () => this.cardContext,
      selection: () => this.selection,
      notesLoading: () => this.noteLoading.notesLoading(),
      whenEditing: (action, ids) => this.whenEditing(action, ids),
      contentEl: () => this.contentEl,
      owner: () => this
    }));
  }
  private treeProofMenuState?: TreeProofMenu;
  private get treeProofMenu(): TreeProofMenu {
    return (this.treeProofMenuState ??= new TreeProofMenu({
      session: () => this.session,
      treeProof: () => this.treeProof,
      researchBar: () => this.researchBar,
      mapWrite: () => this.mapWrite,
      mapCanvas: () => this.mapCanvas,
      newMenu: () => this.uiParts.newMenu(),
      contentEl: () => this.contentEl,
      render: () => this.render(),
      closed: () => this.closed
    }));
  }
  private researchAllState?: ResearchAllControl;
  private get researchAll(): ResearchAllControl {
    return (this.researchAllState ??= new ResearchAllControl({
      session: () => this.session,
      plugin: () => this.plugin,
      cardContext: () => this.cardContext,
      runAvailability: () => this.runAvailability,
      reviewControl: () => this.reviewControl,
      cardRuns: () => this.cardRuns,
      researchStatus: () => this.researchStatus,
      planBlocks: () => this.planBlocks,
      mapWrite: () => this.mapWrite,
      topicIntegration: () => this.topicIntegration,
      treeAlignment: () => this.treeAlignment,
      researchAllRuns: () => this.researchAllRuns,
      proofRuns: () => this.treeProof.proofRuns,
      render: () => this.render(),
      closed: () => this.closed
    }));
  }
  private multiResearchState?: MultiResearch;
  private get multiResearch(): MultiResearch {
    return (this.multiResearchState ??= new MultiResearch({
      owner: () => this,
      selection: () => this.selection,
      session: () => this.session,
      plugin: () => this.plugin,
      cardContext: () => this.cardContext,
      runAvailability: () => this.runAvailability,
      reviewControl: () => this.reviewControl,
      topicIntegration: () => this.topicIntegration,
      planBlocks: () => this.planBlocks,
      researchRun: () => this.researchRun,
      treeAlignment: () => this.treeAlignment,
      noteRecord: () => this.noteRecord,
      cardsResearched: (...args) => this.chatTurns.research.cardsResearched(...args),
      render: step => this.render(step),
      closed: () => this.closed
    }));
  }
  private researchRunState?: ResearchRun;
  get researchRun(): ResearchRun {
    return (this.researchRunState ??= new ResearchRun({
      owner: () => this,
      session: () => this.session,
      plugin: () => this.plugin,
      noteRecord: () => this.noteRecord,
      cardContext: () => this.cardContext,
      reviewControl: () => this.reviewControl,
      mapWrite: () => this.mapWrite,
      runAvailability: () => this.runAvailability,
      mapLayout: () => this.mapLayout,
      anchorContextText: (...args) => this.anchorContextText(...args),
      planBlocks: () => this.planBlocks,
      topicIntegration: () => this.topicIntegration,
      render: step => this.render(step),
      closed: () => this.closed
    }));
  }
  private topicChatTurnsState?: TopicChatTurns;
  /** One topic chat request from its start to its told result (topic-chat-turn.ts). */
  private get topicChatTurns(): TopicChatTurns {
    return (this.topicChatTurnsState ??= new TopicChatTurns({
      session: () => this.session,
      plugin: () => this.plugin,
      topicChatRequest: () => this.topicChatRequest,
      topicChatWork: () => this.topicChatWork,
      cardContext: () => this.cardContext,
      cardRuns: () => this.cardRuns,
      runAvailability: () => this.runAvailability,
      chatExpander: () => this.chatTurns.expander,
      closed: () => this.closed,
      backgroundHooks: (key, node) => this.backgroundHooks(key, node),
      startSynthesis: (...args) => this.synthesisDialog.startSynthesis(...args),
      mapWrite: () => this.mapWrite,
      noteRecord: () => this.noteRecord,
      researchAll: () => this.researchAll
    }));
  }
  private topicChatWindowsState?: TopicChatWindows;
  /** The topic chat window of the view: opening, closing, moving it, and what its buttons send (topic-chat-window.ts). */
  get topicChatWindows(): TopicChatWindows {
    return (this.topicChatWindowsState ??= new TopicChatWindows({
      session: () => this.session,
      plugin: () => this.plugin,
      topicChatRequest: () => this.topicChatRequest,
      topicChatTurns: () => this.topicChatTurns,
      runAvailability: () => this.runAvailability,
      cardContext: () => this.cardContext,
      cardRuns: () => this.cardRuns,
      mapCanvas: () => this.mapCanvas,
      mapSourcesControl: () => this.mapSourcesControl,
      closed: () => this.closed,
      notesLoading: () => this.noteLoading.notesLoading(),
      presentation: () => !!this.presentationSession.presentation,
      contentEl: () => this.contentEl,
      chat: () => this.chat,
      chatChainRunner: () => this.chatChainRunner,
      mapChatConversation: () => this.mapChatConversation,
      uiParts: () => this.uiParts,
      hoverPreview: () => this.hoverPreview
    }));
  }
  /** What the topic chat run needs of this view; every port reads the view when called (tests patch it). */
  private topicChatRunPorts(): TopicChatRunPorts {
    return {
      closed: () => this.closed,
      path: () => this.path,
      map: () => this.map,
      taskKey: () => `topic-chat-ask:${++mapChatTaskSequence}`,
      registerTask: (key, controller) => this.plugin.activeTasks?.set(key, controller),
      unregisterTask: key => this.plugin.activeTasks?.delete(key),
      requestChat: (...a) => this.plugin.mapChat.chat(...a),
      buildRequest: (e, n, no, m, s) => this.topicChatRequest.buildTopicChatRequest(e, n, no, m, s),
      applyActions: (...a) => this.chatReplyLoop.applyMapChatActions(...a),
      runAction: (...a) => this.topicChatRequest.runTopicChatAction(...a),
      errorText: e => this.chatControl.chatErrorText(e),
      notice: t => void new Notice(t),
      researchBasis: () => this.runAvailability.researchCallBasis(),
      window: e => this.topicChatRequest.windowFor(e),
      notify: e => this.topicChatRequest.notifyTopicChat(e),
      writeLine: (e, l) => this.topicChatRequest.writeTopicChatLine(e, l),
      followUp: (e, n, s) => this.topicChatWindows.submitTopicChatNow(e, n, "ask", "", s)
    };
  }
  /** Card settings; not while presenting or loading notes, when the map is read-only (P1.2). */
  private openNodePanel(node: MapNode): void {
    if (this.presentationSession.presentation || this.noteLoading.notesLoading()) return;
    const render = (content: HTMLElement, close: () => void, host: HTMLElement): void =>
      this.renderInspector(content, node, close, host);
    this.uiParts.openMapModal(
      new (class extends Modal {
        onOpen(): void {
          this.modalEl.addClass("vam-topic-modal", "vam-review-modal");
          render(this.contentEl, () => this.close(), this.modalEl);
        }
      })(this.app)
    );
  }
  private renderInspector(parent: HTMLElement, node: MapNode, close?: () => void, host?: HTMLElement): void {
    const panel = parent.createDiv("vam-topic-panel"),
      note = this.notes.get(node.id);
    const heading = panel.createDiv("vam-inspector-heading");
    heading.createEl("strong", { text: t("ui.card_settings") });
    // The card settings dialog is titled "Card settings" and the subtitle is just the card's name.
    if (note)
      panel.createEl("p", {
        cls: "vam-inspector-topic",
        text: note.title
      });
    if (!note) {
      panel.createEl("p", { text: t("ui.this_node_s_note_is_missing_relink_an_unassigned_note_or_rem") });
      this.uiParts.button(panel, t("ui.relink_note"), () =>
        this.mapQueue.enqueue(async () => {
          const candidates = await this.plugin.repo.collectionFiles(this.path, "Unassigned");
          new NoteCollectionModal(this.app, t("ui.relink_note"), candidates, [
            {
              label: t("ui.use_this_note"),
              run: file => this.mapQueue.enqueue(() => this.topicRemoval.relinkMissingNode(node, file))
            }
          ]).open();
        })
      );
    }
    // Card settings (V3.3 P1.8): one flat list - a hypothesis's leaning and strength, the cover switch, type, parent,
    // source topics, markers, link, relations (folded), branch layout and AI lock. A locked card says so beside the title.
    // Colour and style live only in the card toolbar's Style popover.
    let repaintStrength: (() => void) | undefined;
    if (note) {
      repaintStrength = this.inspectorSections.renderHypothesisSection(panel, node, close, "strength");
      this.cardCoverLayer.renderCoverSection(panel, node);
      this.inspectorSections.renderHypothesisSection(panel, node, close, "type", () => repaintStrength?.());
    }
    // Choosing a parent moves the topic at once, one undo step (decision 40); the line under the footer says where it went.
    let currentParent = node.parentId ?? null;
    let moveTo = (_parentId: string | null): void => {};
    const titleOf = (id: string): string =>
      this.notes.get(id)?.title ?? this.map?.nodes.find(candidate => candidate.id === id)?.path ?? "";
    const parentLabel = (): string => (currentParent ? titleOf(currentParent) : t("ui.no_parent_root_topic"));
    const relationship = panel.createDiv("vam-inspector-section vam-parent-section");
    relationship.createEl("strong", {
      text: t("ui.parent_topic"),
      cls: "vam-topic-tree-heading vam-section-heading"
    });
    const parentField = createCardSearchField({
      app: this.app,
      parent: relationship,
      placeholder: t("ui.parent_search_placeholder"),
      ariaLabel: t("ui.parent_topic"),
      candidates: () =>
        this.chatSources.cardSearchSources(
          () => true,
          candidate => canParent(this.map!.nodes, node.id, candidate.id)
        ),
      typeFirst: true,
      rootChoice: t("ui.no_parent_root_topic"),
      value: parentLabel(),
      currentId: () => currentParent,
      selectOnFocus: true,
      restoreValue: parentLabel,
      onSelect: item => moveTo(item.id || null)
    });
    relationship.createEl("p", {
      cls: "vam-hint",
      text: t("ui.changing_the_parent_affects_context_for_the_next_ai_task_the")
    });
    if (note) {
      const sourcePaths = this.chatSources.referenceSourcePaths(note, node.path);
      if (sourcePaths.length) {
        const sources = panel.createDiv("vam-reference-sources");
        sources.createEl("strong", { text: t("ui.source_topics") });
        for (const path of sourcePaths) {
          const sourceNode = this.map?.nodes.find(item => item.path === path),
            sourceNote = sourceNode ? this.notes.get(sourceNode.id) : null;
          const file = this.app.vault.getAbstractFileByPath(path);
          this.uiParts.button(
            sources,
            sourceNote?.title ??
              (file instanceof TFile ? file.basename : t("ui.0_moved", path.split("/").at(-1)?.replace(/\.md$/, ""))),
            () => {
              close?.();
              if (sourceNode) {
                this.selection.setSelected(sourceNode.id);
                this.render();
                this.mapCamera.focusNode(sourceNode);
              } else if (file instanceof TFile) void this.plugin.openDetails(file);
            },
            !(sourceNode || file instanceof TFile)
          );
        }
      }
      this.inspectorSections.renderMarkerSection(panel, node);
      this.topicLinks.renderLinkSection(panel, node);
      this.inspectorSections.renderHypothesisSection(panel, node, close, "relations");
    }
    if (this.layoutControls.branchLayoutChoices(node).length)
      this.layoutControls.renderBranchLayoutSection(panel, node);
    // An analysis tree's card has no "Note style…" in its menus; it is set here instead.
    if (note && this.map && treeKindOf(this.map.nodes, node.id) === "analysis") {
      const style = panel.createDiv("vam-inspector-section vam-note-style-section");
      this.uiParts.button(style, t("ui.note_style_menu"), () => void this.topicProperties.chooseTopicStyle(node));
    }
    if (note) {
      this.aiLockControl.renderAiLockSection(panel, node, heading);
    }
    // Removing a card lives in its right-click menu; this dialog only closes.
    const actions = (host ?? panel).createDiv("vam-next-actions");
    const status = actions.createSpan({
      cls: "vam-next-actions-note vam-next-status",
      attr: { "aria-live": "polite" }
    });
    actions
      .createEl("button", { text: t("ui.card_settings_done"), cls: "mod-cta" })
      .addEventListener("click", () => close?.());
    moveTo = parentId => {
      if (parentId === currentParent) {
        parentField.setValue(parentLabel());
        return;
      }
      // A merging card keeps its parent: the field goes back to the one it has.
      if (!this.runAvailability.mergeUnlocked(parentId ? [node.id, parentId] : [node.id])) {
        parentField.setValue(parentLabel());
        return;
      }
      currentParent = parentId;
      parentField.setValue(parentLabel());
      status.setText(
        parentId ? t("ui.moved_under_0", this.notes.get(parentId)?.title ?? "") : t("ui.became_root_topic")
      );
      // The same move as a drag onto a card (moveBranches): one history entry, laid out at once; the selection is kept.
      this.mapQueue.enqueue(async () => {
        const target = parentId ? this.map?.nodes.find(n => n.id === parentId) : null;
        if (target === undefined) return;
        await this.topicMove.moveBranches([node], target, false);
      });
    };
  }
  /** The runner says a card changed sub-step without a saved change (it now finds pictures): repaint the map. */
  refreshBookProgress(): void {
    if (!this.closed && this.runAvailability.hasBookPipeline()) this.render();
  }
  private bookBarInstance?: BookBar;
  /** The map's picture-book bar and what it keeps in memory (book-bar.ts). */
  get bookBar(): BookBar {
    return (this.bookBarInstance ??= new BookBar({
      session: () => this.session,
      plugin: () => this.plugin,
      app: () => this.app,
      chapterReview: () => this.chapterReview,
      chapterRewrite: () => this.chapterRewrite,
      chatLog: () => this.chatTurns.records,
      researchStageClock: () => this.researchStageClock,
      bookStructurePanel: () => this.bookStructurePanel,
      closed: () => this.closed,
      contentEl: () => this.contentEl,
      render: () => this.render(),
      bookStart: () => this.bookStart,
      openShare: saveOnly => this.plugin.openShare(this, saveOnly),
      removeBookTree: (mapPath, runId) => this.topicRemoval.removeBookTree(mapPath, runId),
      canvas: () => ({
        showCards: ids => this.mapCamera.fitCards(ids),
        holding: () => this.canvasHold.dragging || this.cardTextEdit.pointerHeld
      })
    }));
  }
  private bookStructurePanelState?: BookStructurePanel;
  /** The book's structure and length blocks on the book bar (book-structure-panel.ts). */
  private get bookStructurePanel(): BookStructurePanel {
    return (this.bookStructurePanelState ??= new BookStructurePanel({
      session: () => this.session,
      plugin: () => this.plugin,
      runAvailability: () => this.runAvailability,
      closed: () => this.closed,
      render: () => this.render(),
      contentEl: () => this.contentEl,
      focusBar: key => (this.bookBar.bookBarFocus = key)
    }));
  }
  private chapterReviewState?: BookChapterReview;
  /** Which chapters still need a look at gate 2, and the review boxes in their notes (book-chapter-review.ts). */
  private get chapterReview(): BookChapterReview {
    return (this.chapterReviewState ??= new BookChapterReview({
      app: this.app,
      plugin: this.plugin,
      session: this.session,
      closed: () => this.closed,
      timerWindow: () => this.contentEl.ownerDocument?.defaultView ?? window,
      hasBookPipeline: () => this.runAvailability.hasBookPipeline(),
      rereadCard: id => this.bookBar.rereadBookCard(id),
      render: () => this.render()
    }));
  }
  /** The toolbar button and the command: start a picture-book run on this map. */
  startBookPipelineFromUi(options: Parameters<BookStart["startBookPipelineFromUi"]>[0] = {}): Promise<void> {
    return this.bookStart.startBookPipelineFromUi(options);
  }
  bookPipelineBlocked(): boolean {
    return this.bookStart.bookPipelineBlocked();
  }
  runBookAuthor(input: AuthorInput): Promise<AuthorOutcome> {
    return this.bookStart.runBookAuthor(input);
  }
  private readonly researchAllRuns = new ResearchAllRuns();
  private researchStatusState?: ResearchStatus;
  /** The several-topic research dialog, status bar and retries (research-status.ts). */
  get researchStatus(): ResearchStatus {
    return (this.researchStatusState ??= new ResearchStatus({
      session: () => this.session,
      selection: () => this.selection,
      plugin: () => this.plugin,
      runAvailability: () => this.runAvailability,
      cardContext: () => this.cardContext,
      multiResearch: () => this.multiResearch,
      uiParts: () => this.uiParts,
      noteLoading: () => this.noteLoading,
      quickResearch: id => void this.treeProof.levels.card(id),
      closed: () => this.closed,
      render: () => this.render()
    }));
  }
  private backgroundBarsState?: BackgroundBars;
  /** The status bars of work behind the map (background-bars.ts). */
  private get backgroundBars(): BackgroundBars {
    return (this.backgroundBarsState ??= new BackgroundBars({
      session: () => this.session,
      reviewControl: () => this.reviewControl,
      outlineAi: () => this.outlineAi,
      titleSuggest: () => this.titleSuggest,
      mergeFlow: () => this.mergeFlow,
      researchStageClock: () => this.researchStageClock,
      noteRecord: () => this.noteRecord
    }));
  }
  /** Each saved AI card's validity and dependencies, from the last hydrate (map-write.ts). */
  // ---- AI chat window -------------------------------------------------------------------------------------------
  /**
   * Puts the chat window into this repaint. Normally it is the first child of `workspace`, the window left of the canvas. On an
   * empty map with no conversation yet it is the opening screen instead, in the middle of the canvas. The window itself
   * (messages, draft, chips) lives on the view.
   */
  private mountMapChat(workspace: HTMLElement, overlay: HTMLElement): void {
    this.chatWindow.attach(workspace, overlay);
    if (!this.map) return;
    if (!this.chat) {
      this.chat = new MapChatPanel(this.chatHost());
      this.chat.restoreOpen(normalizeMapChatOpen(this.plugin.settings.mapChatOpen));
    }
    if (this.chatTurns.mapSwitch.mapId !== this.map.id) {
      // The picture the chat was about belongs to the map it was on.
      this.chatPicture.clearChatImage();
      this.planPreview.clear();
      if (this.chatTurns.mapSwitch.carrying) {
        // The conversation opened this map itself (create_map, open_map): it goes along and its running turn goes on.
        this.chatTurns.mapSwitch.mapId = this.map.id;
      } else {
        // Another map opened some other way: the conversation belongs to the one it was about.
<<<<<<< /tmp/ours.79062
        this.chatLog.end("aborted", { reason: "map_switch" });
        this.chatControl.abortMapChat();
        this.mapChatConversation.planToken++;
        this.planPreview.clear();
        // The first map of the view has no conversation to leave: a switch turned on before the window was built stays on.
        const keepAutoApply = this.mapSwitch.mapId === "" && this.chatTurn.chatAutoApply;
=======
        this.chatTurns.records.end("aborted", { reason: "map_switch" });
        this.chatTurns.control.abortMapChat();
        this.chatTurns.conversation.planToken++;
        this.planPreview.clear();
        // The first map of the view has no conversation to leave: a switch turned on before the window was built stays on.
        const keepAutoApply = this.chatTurns.mapSwitch.mapId === "" && this.chatTurns.state.chatAutoApply;
>>>>>>> /tmp/theirs.79062
        this.chat.reset();
        this.chatTurn.resetChatResearch();
        if (keepAutoApply) {
          this.chatTurn.chatAutoApply = true;
          this.chat.refreshAutoApply();
        }
        this.chatTurns.mapSwitch.mapId = this.map.id;
        this.chatTurns.records.start();
      }
    }
    // The map's folder may have been renamed or moved: a record not written yet goes where the map is now.
    this.chatTurns.records.session?.writer?.setTarget(this.chatTurns.records.target());
    this.chatWindow.syncChatNarrow();
    this.chatWindow.placeChatPanel();
    // A press on the canvas puts a window that was laid over it back to the edge.
    this.mapCanvas.viewportEl?.addEventListener("pointerdown", () => this.chat?.collapseOverlay());
    workspace.toggleClass("has-map-chat-open", this.chat.isOpen);
    this.chatWindow.focusChatHeroOnce();
  }
  /** Opening screen: the keyboard starts in the message field, once per map, unless it is in another pane. */
  focusChatHero(): void {
    this.chatWindow.focusChatHeroOnce();
  }
  /** Obsidian calls this when the pane's size changes. */
  onResize(): void {
    this.drawWhenShown();
    this.headerLayout.syncHeaderNarrow();
    this.headerBar.syncReaderToggle();
    this.chatWindow.syncChatNarrow();
    this.cardFit.fitKindShapes();
    this.canvasChrome.syncStatusBarClearance();
    this.topicChatRequest.topicChatOpen?.win.reposition();
  }
  /** The command that opens or closes the chat window and leaves the keyboard in its message field. */
  toggleMapChat(): void {
    this.chat?.toggleFromCommand();
  }
  private chatHost(): MapChatHost {
    return {
      ...openingScreenHost(this.plugin, () => this.chat, this.mapFiles),
      startBook: prefill => void this.startBookPipelineFromUi(prefill ? { prefill } : {}),
      hasChapters: () => !!this.map?.nodes.some(node => node.parentId),
      sendUpgrade: text => {
        const chat = this.chat;
        if (!chat || chat.isBusy || this.mapChatConversation.applying || this.closed) return;
        this.chatTurn.aiTargets = null;
        void this.chatControl.sendMapChat({ text, chips: [], selectedIds: [] });
      },
      ...this.chatMapLinks.titleHost(this.treeProof.levels),
      bookReady: () => bookReadiness(this.map),
      comparisonSaveBlock: (comparison, anchor) => this.comparisons.block(comparison, anchor),
      saveComparison: (comparison, anchor) => this.comparisons.save(comparison, anchor),
      selectedIds: () => this.chatControl.chatSelectionIds(),
      deselectTopic: id =>
        this.selectionState.applySelectionChange(this.selection.deselect(id), { keepChatImage: true }),
      prewarm: () => this.chatControl.prewarmMapChat(),
      send: () => this.topicChatWindows.cardAi.send() || this.chatControl.sendNewMapChat(),
      stop: () => this.topicChatWindows.cardAi.stop() || this.mapChatConversation.stopMapChat(),
      steer: () => this.topicChatWindows.cardAi.steer() || this.mapChatConversation.steerMapChat(),
      cardHistory: id => this.topicChatRequest.pastTurns(id),
      models: modelMenuSource(this.plugin),
      runningModel: () => this.chatChainRunner.current?.choice ?? null,
      retry: origin => void this.chatControl.sendMapChat(origin),
      ...(this.plugin.feedback?.available
        ? { reportProblem: message => this.plugin.feedback.report(message.technical ?? message.text) }
        : {}),
<<<<<<< /tmp/ours.79062
      resumeChain: message => this.chatChainRunner.resumeChatChain(message),
      ...this.chatResearch.batchActions(),
=======
      resumeChain: message => this.chatTurns.chain.resumeChatChain(message),
      ...this.chatTurns.research.batchActions(),
>>>>>>> /tmp/theirs.79062
      planReview: () => reviewRun(this.map) !== undefined || replanRun(this.map) !== undefined,
      resolveLink: link => {
        const file = this.app.metadataCache.getFirstLinkpathDest(
          link,
          this.chatSources.sourceMarkdownFile()?.path ?? ""
        );
        return file && file.extension === "md" ? file.path : null;
      },
      activeNotePath: () => this.chatSources.sourceMarkdownFile()?.path ?? null,
      visibleNotePath: () => this.chatSources.visibleMarkdownFile()?.path ?? null,
      openLink: (href, newLeaf) => void this.app.workspace.openLinkText(href, this.path, newLeaf),
      activeElement: () => this.contentEl.ownerDocument?.activeElement ?? null,
      layoutChanged: () => this.chatWindow.layoutChanged(),
      undoMoved: () => this.chatWindow.undoMoved(),
      width: () => this.chatWindow.chatWidth(),
      widths: setWidth => this.chatWindow.chatWidths(setWidth),
      stateChanged: () => this.emptyMap.refreshEmptyMap(),
      image: () => this.chatPicture.chatImage(),
      imageNotice: () => this.chatPicture.chatImageNotice(),
      watchImage: changed => this.chatPicture.watchChatImage(changed),
      imageMode: () => this.chatControl.chatImageMode(),
      setImageMode: mode => {
        if (this.plugin.settings.mapChatImageMode === mode) return;
        this.plugin.settings.mapChatImageMode = mode;
        void this.plugin.saveSettings();
      },
      researchSwitches: () => this.researchBar.switchItems(),
      improvePrompt: (draft, signal) => this.chatControl.improveChatPrompt(draft, signal),
      replyUndoState: token => this.chatUndo.chatReplyUndoState(token as TransactionEntry),
      undoReply: token => this.chatUndo.undoChatReply(token as TransactionEntry),
      setWidth: (width, commit) => {
        if (!commit) return;
        this.plugin.settings.mapChatWidth = clampMapChatWidth(width);
        void this.plugin.saveSettings();
        // The width decides whether the pane has room for the window beside the canvas.
        this.chatWindow.syncChatNarrow();
      },
      canSave: () => (!this.map ? { ok: false, reason: t("ui.map_chat_save_unavailable") } : { ok: true }),
      saveTranscript: turns => this.chatTurns.records.saveTranscript(turns),
      ...chatRecordsSwitch(this.plugin),
<<<<<<< /tmp/ours.79062
      autoApply: () => this.chatTurn.chatAutoApply,
      setAutoApply: on => this.chatTurn.setChatAutoApply(on),
      newConversation: () => this.chatControl.newChatConversation(),
      resumeSummary: () => this.chatLog.resumeSummary(),
=======
      autoApply: () => this.chatTurns.state.chatAutoApply,
      setAutoApply: on => this.chatTurns.state.setChatAutoApply(on),
      newConversation: () => this.chatTurns.control.newChatConversation(),
      resumeSummary: () => this.chatTurns.records.resumeSummary(),
>>>>>>> /tmp/theirs.79062
      locateTopic: id => this.chatMapLinks.locateChatTopic(id)
    };
  }
  // ---- automatic continuation (the chain) ---------------------------------------------------------------------------------
  private chatChainPorts(): MapChatChainPorts {
    return {
<<<<<<< /tmp/ours.79062
      panel: () => this.chat,
      closed: () => this.closed,
      applying: () => this.mapChatConversation.applying,
      notesLoading: () => this.noteLoading.notesLoading(),
      path: () => this.path,
      map: () => this.map,
      selectionIds: () => this.chatControl.chatSelectionIds(),
      imageExists: id => !!findAnnotatedImage(this.map?.canvasItems ?? [], id),
      autoApply: () => this.chatTurn.chatAutoApply,
      researchBasis: () => this.runAvailability.researchCallBasis(),
      lastRecord: () => this.chatTurn.chatLastRecord,
      stopResearch: key => this.plugin.expansionCoordinator.stop(key),
      titleOf: id => this.notes.get(id)?.title ?? id,
      finalFacts: input => this.chatRollup.finalFacts(input),
      rollupPlan: changed => this.chatRollup.plan(changed),
      rollupCard: (id, signal) => this.chatRollup.card(id, signal),
      rollupModel: () => this.runAvailability.chatChoice().model,
      confirmUsage: (model, run) => this.plugin.confirmAiUsage(model, run),
      finalOpen: ids => this.chatRollup.finalQuestions().some(question => ids.includes(question.id) && question.open),
      refresh: async () => {
        await this.mapWrite.hydrate();
      },
      flushSteers: send => this.mapChatConversation.flushSteers(send),
      // Read at call time (a wrapped or replaced sendMapChat is used); the failure notice is the view's.
      send: (...args) => {
        void this.chatControl.sendMapChat(...args).catch(error => errorNotice(error));
=======
      map: {
        session: () => this.session,
        closed: () => this.closed,
        notesLoading: () => this.noteLoading.notesLoading(),
        app: () => this.app,
        store: () => this.plugin,
        write: () => this.mapWrite,
        cards: () => this.cardContext,
        tree: () => ({
          addNode: (...args) => this.topicCreate.addNode(...args),
          moveTopic: (...args) => this.topicMove.moveTopic(...args),
          chatMoveBefore: (...args) => this.topicMove.chatMoveBefore(...args),
          chatReorderChildren: (...args) => this.topicMove.chatReorderChildren(...args),
          removeToUnassignedEntry: (...args) => this.topicRemoval.removeToUnassignedEntry(...args)
        }),
        locks: () => this.runAvailability,
        history: () => this.historyTravel,
        planBlock: anchor => this.chatPlanBlock(anchor),
        readFile: path => this.chatSources.readChatFile(path),
        onTab: id => this.treeProof.plain.holds(id),
        insideMapFolder: key => this.chatMapLinks.insideChatMapFolder(key),
        refResolved: () => this.knowledgeRefLayer.refResolved,
        onScreenSiblingOrder: map => this.mapLayout.onScreenSiblingOrder(map),
        maps: {
          openMapInMutation: path => this.openMapInMutation(path),
          renameMapTo: title => this.mapFile.rename(title),
          runningWorkBesideTurn: () => this.hasRunningWorkBesideChatTurn(),
          locateCrossMapCard: async card => void (await this.locateCrossMapCard(card, true))
        },
        canvas: {
          canEditItems: () => this.canvasItemEdits.canEditCanvasItems(),
          obstacles: map => {
            const roots = this.mapLayout.rootsOf(map);
            return pictureObstacles(map, node => this.mapLayout.topicBox(node, DEFAULT_CARD_HEIGHT, map, roots));
          },
          centre: () => this.mapCanvas.stagePoint(null)
        },
        gate: {
          cardsOnTab: () => this.treeProof.plain.cards(),
          writebackHooks: () => this.noteRecord.writebackHooks()
        },
        book: {
          applyBookPlanEdit: (action, baseline) =>
            this.bookBar.applyingBookPlan(() => applyBookPlanEdit(this.bookPlanChatDeps(), action, baseline)),
          applyBookThreadEdit: (action, baseline) =>
            this.bookBar.applyingBookPlan(() => applyBookThreadEdit(this.bookPlanChatDeps(), action, baseline)),
          applyBookStructureEdit: (action, baseline) =>
            this.bookBar.applyingOwnStructureEdit(() =>
              applyBookStructureEdit(this.bookPlanChatDeps(), action, baseline)
            ),
          bookPlanChatDeps: () => this.bookPlanChatDeps(),
          bookGate1Confirm: () => this.bookStart.bookGate1FromChat(),
          bookProgressAnswer: () => this.bookStart.bookProgressFromChat()
        }
      },
      ai: {
        requestChat: (...args) => this.plugin.mapChat.chat(...args),
        confirmAiUsage: (...args) => this.plugin.confirmAiUsage(...args),
        searchImages: (...args) => this.plugin.searchImages(...args),
        work: {
          cardRuns: () => this.cardRuns,
          outlineAi: () => this.outlineAi,
          selectionSynthesis: () => this.selectionSynthesis,
          mergeFlow: () => this.mergeFlow,
          owner: () => this,
          startSynthesis: (...args) => this.synthesisDialog.startSynthesis(...args),
          startMultiResearch: (...args) => this.multiResearch.startMultiResearch(...args),
          integrate: (id, signal, groups, alive) =>
            this.topicIntegration.integrateOne(id, signal, groups, alive, undefined, this.runAvailability.chatChoice())
        },
        modelChoice: () => this.plugin.currentModelChoice(),
        usageNoticePending: model => this.plugin.usageNoticePending?.(model) ?? false,
        aiBlocked: () => this.plugin.bookAiBlocked?.(() => this.chat?.focusInput()) ?? false,
        taskKey: () => `map-chat-view:${++mapChatTaskSequence}`,
        registerTask: (key, controller) => this.plugin.activeTasks?.set(key, controller),
        unregisterTask: key => this.plugin.activeTasks?.delete(key),
        stopResearch: key => this.plugin.expansionCoordinator.stop(key),
        drafts: () => this.plugin
      },
      show: {
        panel: () => this.chat,
        preview: () => this.planPreview,
        view: this,
        render: () => this.render(),
        flushRender: () => this.flushChatRender(),
        layout: () => this.mapLayout,
        camera: () => this.mapCamera,
        selection: () => this.selection,
        canSelectTopics: () => this.selectionState.canSelectTopics(),
        presentation: () => this.presentationSession.presentation,
        highlight: () => this.chatHighlight,
        picture: () => this.chatPicture,
        relocate: () => this.chatWindow.relocateMapChat(),
        notice: text => {
          new Notice(text);
        },
        failed: error => errorNotice(error),
        refLabel: id => this.knowledgeRefLayer.label(id),
        pickKind: (...args) => this.chatMapLinks.chatPickKind(...args)
>>>>>>> /tmp/theirs.79062
      }
    };
  }
  private mapSourcesControlPorts(): MapSourcesControlPorts {
    return {
      app: () => this.app,
      closed: () => this.closed,
      path: () => this.path,
      mapId: () => this.map?.id,
      epoch: () => this.mapQueue.viewEpoch,
      repo: () => this.plugin.repo,
      announce: text => this.mapCanvas.announcer?.setText(text),
      doc: () => this.contentEl?.ownerDocument,
      enqueue: work => this.mapQueue.enqueue(work),
      button: (parent, action) => this.uiParts.button(parent, "", action),
      placeTools: () => this.canvasChrome.placeMapTools(),
      scope: () => this.externalScope()
    };
  }
  private mapChatConversationPorts(): MapChatConversationPorts {
    return {
      panel: () => this.chat,
      closed: () => this.closed,
      path: () => this.path,
      map: () => this.map,
      chain: () => this.chatChainRunner,
      plans: () => this.chatLog.session.plans,
      showPreview: (...args) => this.planPreview.show(...args),
      clearPreview: () => this.planPreview.clear(),
      applyBlock: anchor => this.chatPlanBlock(anchor),
      mergeBlock: ids => (ids.some(id => this.runAvailability.isMerging(id)) ? t("ui.merge_locked") : null),
      targetStamps: async ids => {
        const stamps: Record<string, string> = {};
        for (const id of ids) {
          const node = this.map?.nodes.find(item => item.id === id);
          if (!node) continue;
          const text = await this.chatUndo.chatFileText(node.path).catch(() => "unreadable");
          stamps[id] = `${node.parentId ?? ""}|${text === null ? "missing" : contentHash(text)}`;
        }
        return stamps;
      },
      endBlock: ids =>
        this.map &&
        ids.some(
          id =>
            !this.map!.nodes.some(node => node.id === id) && !readKnowledgeRefs(this.map!).some(ref => ref.id === id)
        )
          ? t("ui.map_chat_impact_missing")
          : null,
      refTitles: actions => chatRefTitles(actions),
      actionLabel: (action, refTitles, selection) => this.chatReplyLater.chatActionLabel(action, refTitles, selection),
      applyActions: (...args) => this.chatReplyLoop.applyMapChatActions(...args), // read at call time (may be wrapped)
      notesLoading: () => this.noteLoading.notesLoading(),
      selectionIds: () => this.chatControl.chatSelectionIds(),
      imageId: () => this.chatPicture.chatImageId,
      modelChoice: () => this.plugin.currentModelChoice(),
      aiBlocked: () => this.plugin.bookAiBlocked?.(() => this.chat?.focusInput()) ?? false,
      usageNoticePending: model => this.plugin.usageNoticePending?.(model) ?? false,
      buildRequest: async (message, origin, signal, choice) => ({
        ...(await this.chatRequest.buildChatRequest(message, this.chat!, origin, signal, choice)),
        ...this.cardContext.usageMapField()
      }),
      confirmAiUsage: (model, run, hooks) => this.plugin.confirmAiUsage(model, run, hooks),
      rollupRewrites: (run, actions) => this.chatRollup.rewrites(run, actions),
      briefFallback: request => this.chatTurn.chatBriefFallback.get(request.context) ?? "",
      briefAnyCard: request => this.chatTurn.chatBriefMayApply.has(request.context),
      beginRecord: (turn, request, origin) => this.chatLog.begin(this.chat!, turn, request, origin),
      endRecord: (status, fields) => this.chatLog.end(status, fields),
      markLogged: answer => this.chatLog.session.markLogged(answer),
      taskKey: () => `map-chat-view:${++mapChatTaskSequence}`,
      registerTask: (key, controller) => this.plugin.activeTasks?.set(key, controller),
      unregisterTask: key => this.plugin.activeTasks?.delete(key),
      relocate: () => this.chatWindow.relocateMapChat(),
      modelLabel: model => this.plugin.modelLabel(model),
      requestChat: (...args) => this.plugin.mapChat.chat(...args),
      researchSent: () => this.chatTurn.chatResearchSent,
      autoApply: () => this.chatTurn.chatAutoApply,
      planOptions: (run, request) => ({
        ...this.runAvailability.researchCallBasis(),
        imageMode: this.chatControl.chatImageMode(),
        imageAttached: !!request.imageDataUrl,
        chain: planChainOf(run.state),
        autoApply: this.chatTurn.chatAutoApply,
        mapFolder: this.path.slice(0, Math.max(0, this.path.lastIndexOf("/"))),
        readablePaths: this.chatFiles.readablePaths(),
        callsSoFar: run.state.calls,
        chatStartedResearch: this.chatTurn.chatStartedResearch,
        chatReadSources: this.chatTurn.chatReadsSources || request.context.mapSourcesSent === true,
        ...this.chatTurn.firstTurn(request.context),
        trusted: {
          createdIds: run.createdIds,
          researchedIds: new Set(
            [...this.chatTurn.chatResearched].filter(([, info]) => info.status === "succeeded").map(([id]) => id)
          )
        }
      }),
      replyEntry: () => this.chatUndo.chatReplyEntry(),
      markTurn: (origin, request) => this.chatUndo.markChatTurn(origin, request),
      errorText: error => this.chatControl.chatErrorText(error),
      notice: text => {
        new Notice(text);
      },
      bookGate1Confirm: () => this.bookStart.bookGate1FromChat(),
      bookProgressAnswer: () => this.bookStart.bookProgressFromChat(),
      send: (...args) => this.chatControl.sendMapChat(...args)
    };
  }
  /** What the relation editor reads from this view (all lazily: a test may replace a member after the view is built). */
  private relationEditorPorts(): RelationEditorPorts {
    return {
      app: () => this.app,
      map: () => this.map,
      notes: () => this.notes,
      refLabel: id => this.knowledgeRefLayer.label(id),
      selection: () => this.selection,
      relationsEnabled: () => this.cardContext.relationsEnabled(),
      anchorEditable: () => this.relationLines.anchorRelationsEditable(),
      enqueue: work => this.mapQueue.enqueue(work),
      mapChange: (change, rebuildDerivedData) => this.mapWrite.mapChange(change, rebuildDerivedData),
      changeCanvasItems: (id, change) => this.canvasItemEdits.changeCanvasItems(id, change),
      addRelation: (from, to, kind) => this.relationLines.addRelation(from, to, kind),
      removeRelation: link => this.relationLines.removeRelation(link),
      syncRelationClasses: () => this.relationLines.syncRelationClasses(),
      offTab: ids => this.treeProof.plain.refuses(ids),
      button: (parent, text, action, disabled) => this.uiParts.button(parent, text, action, disabled),
      iconButton: (parent, icon, label, action) => this.uiParts.iconButton(parent, icon, label, action),
      bindRelationRow: (row, link, ariaLabel, key) => this.relationLines.bindRelationRow(row, link, ariaLabel, key),
      markerId: () => this.edgeLayer.relationMarkerId,
      marker: (id, barred) => this.relationLines.relationMarker(id, barred),
      cardSearchSources: (include, enabled) => this.chatSources.cardSearchSources(include, enabled),
      startPickingAnchorImage: (topicId, kind) => this.imageAnchors.startPickingAnchorImage(topicId, kind)
    };
  }
  /** The settings switch for conversation records was flipped: the panel shows or hides what depends on it. */
  refreshChatRecordsSwitch(): void {
    this.chat?.refreshNewButton();
  }
  /**
   * The one gate of a plan's Apply (V3.3 E3): the reason it cannot be applied now, or null. Its map is not the open one (stale), or
   * the map is read-only here: presented, or its notes still loading. Read when the card is drawn and again just before the write.
   */
  private chatPlanBlock(anchor: { path: string; id: string | undefined }): string | null {
    if (this.closed || !this.map || this.path !== anchor.path || this.map.id !== anchor.id)
      return t("ui.map_chat_plan_blocked_stale");
    if (this.presentationSession.presentation) return t("ui.map_chat_plan_blocked_presenting");
    if (this.noteLoading.notesLoading()) return t("ui.map_chat_plan_blocked_loading");
    return null;
  }
  /** A repaint a batch is holding back happens now, for the step that needs the cards measured (layout). */
  private flushChatRender(): void {
    if (!this.renderPending || this.closed) return;
    this.renderPending = false;
    this.paint();
    this.noteLoading.lockWhileLoading();
    this.cardFit.settleCardHeights();
  }
  private enableDrag(
    card: HTMLElement,
    node: MapNode,
    onPlainClick?: (
      point: { target: EventTarget | null; clientX: number; clientY: number },
      wasSelected: boolean
    ) => boolean
  ): void {
    card.addEventListener("pointerdown", event => {
      if (
        (event.target as Element).closest("button, .vam-card-title-input, .vam-card-summary-input") ||
        event.button !== 0 ||
        !this.map ||
        this.presentationSession.presentation
      )
        return;
      // In selection mode a card cannot be moved and a plain click still toggles it, but it can be dragged onto the chat.
      const selecting = this.selection.state.multiSelectMode;
      this.hoverPreview.clearHoverTimer();
      this.hoverPreview.hoverCard?.remove();
      this.hoverPreview.hoverCard = null;
      // A previous drag whose release never arrived must not leave its listeners behind.
      this.canvasHold.dragCleanup?.();
      const currentNode = this.map.nodes.find(item => item.id === node.id);
      if (!currentNode) return;
      const wasSelected = this.selection.state.selected === node.id;
      this.canvasHold.dragging = true;
      this.canvasHold.dragOrigin = { id: this.map.id, path: this.path };
      const barBox = this.mapLayout.imageRootBox(node.id);
      const start = { x: event.clientX, y: event.clientY },
        origin = { x: barBox?.x ?? currentNode.x, y: barBox?.y ?? currentNode.y };
      let position = { ...origin },
        moved = false,
        travelled = false;
      // Dragging a picked card in selection mode moves every picked card together.
      const group =
        selecting && this.selection.state.multiSelected.has(node.id)
          ? this.cardDragLines.groupDragMembers(node, card)
          : null;
      const groupOrigins = new Map<string, { x: number; y: number }>();
      for (const id of group?.keys() ?? []) {
        const member = this.map.nodes.find(item => item.id === id);
        if (member) groupOrigins.set(id, { x: member.x, y: member.y });
      }
      let delta = { x: 0, y: 0 };
      // The bar of a picture is dragged as the picture: it, its ring, the lines and the root card itself follow the pointer, and one write moves them.
      const rooted =
        !group && this.canvasItemEdits.canEditCanvasItems() ? this.mapLayout.rootsOf(this.map).get(node.id) : undefined;
      // A bar that cannot move its picture (no edit rights) stays where it is.
      const pinned = !group && !rooted && !!barBox;
      const picture = rooted ? this.mapCanvas.canvasImageEls.get(rooted.id) : undefined;
      const follow = rooted ? this.canvasImageLayer.ringDragPreview({ images: [rooted.id] }) : null;
      const placePicture = (dx: number, dy: number): void => {
        if (!rooted) return;
        if (picture) {
          picture.style.left = `${rooted.x + dx}px`;
          picture.style.top = `${rooted.y + dy}px`;
        }
        follow?.update(dx, dy);
      };
      // Where on the card the pointer grabbed it, in map units, so the pointer's map position can be followed.
      const zoom0 = this.map.viewport.zoom;
      const rect0 = typeof card.getBoundingClientRect === "function" ? card.getBoundingClientRect() : null;
      const grab = rect0 ? { x: (start.x - rect0.left) / zoom0, y: (start.y - rect0.top) / zoom0 } : { x: 0, y: 0 };
      // The card the pointer is over when it can take the dragged branch(es) as children (highlighted), and its element.
      let hover: { node: MapNode; invalid: boolean } | null = null;
      let hoverEl: HTMLElement | null = null;
      const setHover = (next: { node: MapNode; invalid: boolean } | null): void => {
        hover = next;
        const el = next && !next.invalid ? (this.mapCanvas.cardEls.get(next.node.id) ?? null) : null;
        if (el === hoverEl) return;
        hoverEl?.classList.remove("is-reparent-target");
        el?.classList.add("is-reparent-target");
        hoverEl = el;
      };
      const targetAt = (e: PointerEvent): { node: MapNode; invalid: boolean } | null => {
        if (!this.selectionState.canSelectTopics() || !this.map || this.runAvailability.bookLock([node.id]).structure)
          return null;
        const self = this.map.nodes.find(item => item.id === node.id);
        const roots = group ? this.topicRemoval.selectedRoots() : self ? [self] : [];
        const z = this.map.viewport.zoom;
        // The pointer's map position comes from where the stage is on screen now, so a pane that moved or resized since the
        // press (left panel open or closed) cannot offset it; without a measurable stage it follows the press instead.
        const stage =
          typeof this.mapCanvas.stageEl?.getBoundingClientRect === "function"
            ? this.mapCanvas.stageEl.getBoundingClientRect()
            : null;
        const hit = this.cardDrop.reparentTargetAt(
          stage ? (e.clientX - stage.left) / z : origin.x + grab.x + (e.clientX - start.x) / z,
          stage ? (e.clientY - stage.top) / z : origin.y + grab.y + (e.clientY - start.y) / z,
          roots,
          node.id
        );
        // A card of another tree dropped onto a book card would change the book's structure: refused like any book edit.
        return hit && this.runAvailability.bookLock([hit.node.id]).structure ? { ...hit, invalid: true } : hit;
      };
      // Sizes and the far end of each touching edge are read once; a move then only writes.
      let edges = group || rooted ? null : this.cardDragLines.dragEdges(node.id, card);
      // Picked bars (and the roots below picked cards) take their pictures, rings and inner pictures along; without one the picked cards move alone.
      const groupFollow = group ? this.canvasImageLayer.ringDragPreview({ topics: [...group.keys()] }) : null;
      const groupEdges = group && !groupFollow ? this.cardDragLines.groupDragEdges(group) : null;
      const placeGroup = (dx: number, dy: number): void => {
        for (const [id, el] of group ?? []) {
          const from = groupOrigins.get(id);
          if (!from) continue;
          el.style.left = `${from.x + dx}px`;
          el.style.top = `${from.y + dy}px`;
        }
        groupEdges?.update(dx, dy);
        groupFollow?.update(dx, dy);
      };
      card.setPointerCapture(event.pointerId);
      const paint = (): void => {
        this.dragFrame = null;
        if (group) {
          placeGroup(delta.x, delta.y);
          return;
        }
        card.style.left = `${position.x}px`;
        card.style.top = `${position.y}px`;
        edges?.update(position.x, position.y);
        placePicture(position.x - origin.x, position.y - origin.y);
      };
      // A merging card stays where it is; the drop reports why.
      const dragged = group ? [...group.keys()] : [node.id];
      const locked = dragged.some(id => this.treeProof.plain.holds(id) || this.runAvailability.isMerging(id));
      const sayLocked = () => this.treeProof.plain.refuses(dragged) || new Notice(t("ui.merge_locked"));
      // In a timeline a first-level topic is reordered, not placed, so a group holding one cannot move.
      const timelineBlocked =
        !!group &&
        !this.map.aim &&
        layoutOf(this.map).direction === "timeline" &&
        [...group.keys()].some(id => {
          const item = this.map?.nodes.find(n => n.id === id);
          const parent = item?.parentId ? this.map?.nodes.find(n => n.id === item.parentId) : undefined;
          // A topic after a text block is no first-level topic: its drag only changes the place.
          return !!parent && !parent.parentId && !item?.afterTextId;
        });
      let warned = false;
      // Released over the AI chat window the card is a reference to add, not something to move.
      let overChat = false;
      const move = (e: PointerEvent): void => {
        if (this.canvasHold.dragStale()) {
          this.canvasHold.endStaleDrag();
          return;
        }
        overChat =
          Math.hypot(e.clientX - start.x, e.clientY - start.y) > 3 && !!this.chat?.hitTest(e.clientX, e.clientY);
        this.chat?.setDropHighlight(overChat);
        if (selecting) {
          travelled ||= Math.hypot(e.clientX - start.x, e.clientY - start.y) > 3;
          if (!group || !travelled) return;
          // A locked group neither moves nor changes parent; otherwise a card under the pointer is the new parent.
          setHover(locked || overChat ? null : targetAt(e));
          if (locked || (timelineBlocked && !hover)) {
            if (!warned && locked) sayLocked();
            else if (!warned) new Notice(t("ui.group_drag_timeline_top_level"));
            warned = true;
            return;
          }
          if (timelineBlocked) return;
          const zoom = this.map!.viewport.zoom;
          delta = { x: (e.clientX - start.x) / zoom, y: (e.clientY - start.y) / zoom };
          this.dragFrame ??= window.requestAnimationFrame(paint);
          return;
        }
        if (!moved && Math.hypot(e.clientX - start.x, e.clientY - start.y) > 3) {
          moved = true;
          if (!locked && !pinned) {
            this.suggested.list.hold(node.id);
            if (edges) edges = this.cardDragLines.dragEdges(node.id, card);
          }
        }
        if (moved && locked) {
          if (!warned) sayLocked();
          warned = true;
        }
        if (!moved || locked || pinned) return;
        setHover(overChat || rooted ? null : targetAt(e));
        position = {
          x: origin.x + (e.clientX - start.x) / this.map!.viewport.zoom,
          y: origin.y + (e.clientY - start.y) / this.map!.viewport.zoom
        };
        this.dragFrame ??= window.requestAnimationFrame(paint);
      };
      // Esc is a document key while the pointer is down (the card may not hold the focus): it cancels a drag that has begun.
      const doc = this.contentEl?.ownerDocument;
      const win = doc?.defaultView;
      // The release can reach the document and not the card (a lost capture, a release outside the window): it still ends
      // the drag, so the cards never stay at the drag position. Losing the window ends it as a cancel.
      const pointerId = event.pointerId;
      const docEnd = (e: PointerEvent): void => {
        if (e.pointerId === pointerId) finish(e);
      };
      const blur = (): void => finish({ type: "pointercancel" } as PointerEvent);
      const esc = (e: KeyboardEvent): void => {
        if (e.key !== "Escape" || !(moved || travelled)) return;
        e.preventDefault();
        e.stopPropagation();
        // The card goes back where it was (as after a lost pointer); the release that follows saves nothing.
        end(() => drop({ type: "pointercancel" } as PointerEvent, null));
      };
      const settle = (): void => {
        setHover(null);
        this.chat?.setDropHighlight(false);
        this.canvasHold.dragging = false;
        this.canvasHold.dragOrigin = null;
        if (this.dragFrame !== null) window.cancelAnimationFrame(this.dragFrame);
        this.dragFrame = null;
        card.removeEventListener("pointermove", move);
        card.removeEventListener("pointerup", finish);
        card.removeEventListener("pointercancel", finish);
        card.removeEventListener("lostpointercapture", finish);
        doc?.removeEventListener("keydown", esc, true);
        for (const name of DOC_DRAG_ENDS) doc?.removeEventListener(name, docEnd, true);
        win?.removeEventListener("blur", blur);
        this.canvasHold.dragCleanup = null;
      };
      // The drop's own work comes first; a repaint that was asked for during the drag then runs once.
      const end = (work: () => void): void => {
        settle();
        try {
          work();
        } finally {
          this.suggested.dragEnded();
          if (this.canvasHold.renderAfterDrag && !this.canvasHold.dragging) {
            this.canvasHold.renderAfterDrag = false;
            if (!this.closed) this.canvasHold.holdCanvas(() => this.render())();
          }
        }
      };
      const finish = (e: PointerEvent): void => {
        const stale = this.canvasHold.dragStale();
        const landed = hover;
        end(() => {
          if (!stale) drop(e, landed);
        });
      };
      const drop = (e: PointerEvent, landed: { node: MapNode; invalid: boolean } | null): void =>
        this.cardDragDrop.drop(e, landed, {
          node,
          card,
          onPlainClick,
          wasSelected,
          selecting,
          travelled,
          moved,
          overChat,
          locked,
          pinned,
          timelineBlocked,
          rooted,
          group,
          groupOrigins,
          delta,
          origin,
          position,
          edges,
          placeGroup,
          placePicture,
          paint
        });
      this.canvasHold.dragCleanup = settle;
      card.addEventListener("pointermove", move);
      card.addEventListener("pointerup", finish);
      card.addEventListener("pointercancel", finish);
      card.addEventListener("lostpointercapture", finish);
      doc?.addEventListener("keydown", esc, true);
      for (const name of DOC_DRAG_ENDS) doc?.addEventListener(name, docEnd, true);
      win?.addEventListener("blur", blur);
    });
  }
  private edgeLayerState?: EdgeLayer;
  /** The lines and areas on the stage (edge-layer.ts); the constructor makes it, so each view numbers its arrowhead ids when it is made. */
  get edgeLayer(): EdgeLayer {
    return (this.edgeLayerState ??= new EdgeLayer({
      session: () => this.session,
      mapCanvas: () => this.mapCanvas,
      mapLayout: () => this.mapLayout,
      relationLines: () => this.relationLines,
      knowledgeRefLayer: () => this.knowledgeRefLayer,
      cardMarks: () => this.cardMarks,
      runAvailability: () => this.runAvailability,
      treeAlignment: () => this.treeAlignment,
      canvasNodes: () => this.keyboardNav.canvasNodes(),
      relationsEnabled: () => this.cardContext.relationsEnabled(),
      plainTabBar: () => this.treeProof.plainBar,
      levels: () => this.levels,
      treeProofMenu: () => this.treeProofMenu,
      moveTree: (rootId, delta, zones) => this.topicMove.moveTreeByGrip(rootId, delta, zones)
    }));
  }
  private cardDragLinesState?: CardDragLines;
  /** The lines and areas that follow dragged cards (card-drag-lines.ts). */
  private get cardDragLines(): CardDragLines {
    return (this.cardDragLinesState ??= new CardDragLines({
      session: () => this.session,
      selection: () => this.selection,
      textNodes: () => this.textNodes,
      mapLayout: () => this.mapLayout,
      mapCanvas: () => this.mapCanvas,
      relationLines: () => this.relationLines,
      knowledgeRefLayer: () => this.knowledgeRefLayer,
      edgeLayer: () => this.edgeLayer
    }));
  }
  private relationLinesState?: RelationLines;
  /** The relation and anchor lines (relation-lines.ts). */
  private get relationLines(): RelationLines {
    return (this.relationLinesState ??= new RelationLines({
      session: () => this.session,
      canvasItemEdits: () => this.canvasItemEdits,
      imageAnchors: () => this.imageAnchors,
      knowledgeRefLayer: () => this.knowledgeRefLayer,
      mapCanvas: () => this.mapCanvas,
      mapLayout: () => this.mapLayout,
      mapWrite: () => this.mapWrite,
      selection: () => this.selection,
      relationEditor: () => this.relationEditor,
      cardContext: () => this.cardContext,
      shownChanges: () => this.edgeLayer.shownChanges(),
      knowledgeRefLabel: id => this.knowledgeRefLayer.label(id),
      relationMarkerId: () => this.edgeLayer.relationMarkerId
    }));
  }
  private topicIntegrationState?: TopicIntegration;
  /** Integrating the cards under a card: the plan, the directions, the runs and their results (topic-integration.ts). */
  private get topicIntegration(): TopicIntegration {
    return (this.topicIntegrationState ??= new TopicIntegration({
      plugin: () => this.plugin,
      session: () => this.session,
      closed: () => this.closed,
      cards: () => this.cardContext,
      alignment: () => this.treeAlignment,
      chatRollup: () => this.chatTurns.rollup,
      render: () => this.render(),
      hydrate: () => this.mapWrite.hydrate(),
      treeRunActive: () => this.runAvailability.treeRunActive(),
      markMade: (id, previous) => this.noteRecord.markMade(id, previous),
      recordNoteWrite: (...args) => this.noteRecord.recordNoteWrite(...args),
      queueCharts: job => this.noteRecord.queueCharts(job),
      writebackHooks: () => this.noteRecord.writebackHooks(),
      planBlocks: () => this.planBlocks,
      startSynthesis: (...args) => this.synthesisDialog.startSynthesis(...args)
    }));
  }
  private runAvailabilityState?: RunAvailability;
  /** Whether a card or the map may run AI now, what holds it, and which model runs (run-availability.ts). */
  private get runAvailability(): RunAvailability {
    return (this.runAvailabilityState ??= new RunAvailability({
      plugin: () => this.plugin,
      session: () => this.session,
      cards: () => this.cardContext,
      mergeFlow: () => this.mergeFlow,
      researchAllRuns: () => this.researchAllRuns,
      chatChain: () => this.chatChainRunner?.current ?? null
    }));
  }
  private noteRecordState?: NoteWriteRecord;
  /** What follows a note write of this map: the undo step, the notice, the diagrams and the progress line (note-write-record.ts). */
  private get noteRecord(): NoteWriteRecord {
    return (this.noteRecordState ??= new NoteWriteRecord({
      app: () => this.app,
      plugin: () => this.plugin,
      session: () => this.session,
      cards: () => this.cardContext,
      closed: () => this.closed,
      updateHistoryButtons: () => this.historyTravel.updateHistoryButtons(),
      enqueue: work => this.mapQueue.enqueue(work),
      travel: forward => this.historyTravel.travel(forward),
      clearOtherViewHistories: () => {
        for (const view of this.plugin.views()) if (view !== this) view.history.clear();
      }
    }));
  }
  private selectionSynthesisState?: SelectionSynthesisRun;
  /** One synthesis of several selected topics, up to the write (selection-synthesis.ts); saveIntegratedNode writes it here. */
  private get selectionSynthesis(): SelectionSynthesisRun {
    return (this.selectionSynthesisState ??= new SelectionSynthesisRun({
      app: () => this.app,
      plugin: () => this.plugin,
      session: () => this.session,
      selection: () => this.selection,
      cards: () => this.cardContext,
      runAvailability: () => this.runAvailability,
      noteRecord: () => this.noteRecord,
      owner: () => this,
      presentation: () => !!this.presentationSession.presentation,
      notesLoading: () => this.noteLoading.notesLoading(),
      closed: () => this.closed,
      render: () => this.render(),
      openSelectionSynthesis: pending => this.synthesisDialog.openSelectionSynthesis(pending),
      integrateNow: () => this.synthesisDialog.integrateNow(),
      saveIntegratedNode: (...args) => this.integratedNode.saveIntegratedNode(...args)
    }));
  }
<<<<<<< /tmp/ours.79062
  private chatTurnState?: ChatTurnState;
  /** What the map chat's conversation and its current turn remember (chat-turn-state.ts); resetChatResearch clears it. */
  private get chatTurn(): ChatTurnState {
    return (this.chatTurnState ??= new ChatTurnState({
      chatLog: () => this.chatLog,
      chatFiles: () => this.chatFiles
    }));
  }
  private chatRequestState?: ChatRequest;
  /** What one map chat message sends: the outline, the attachments, past cards and map sources (chat-request.ts). */
  private get chatRequest(): ChatRequest {
    return (this.chatRequestState ??= new ChatRequest({
      plugin: () => this.plugin,
      session: () => this.session,
      chatTurn: () => this.chatTurn,
      runAvailability: () => this.runAvailability,
      cards: () => this.cardContext,
      chatFiles: () => this.chatFiles,
      chatLog: () => this.chatLog,
      chatPicture: () => this.chatPicture,
      chatRollup: () => this.chatRollup,
      closed: () => this.closed,
      refResolved: () => this.knowledgeRefLayer.refResolved,
      onScreenSiblingOrder: map => this.mapLayout.onScreenSiblingOrder(map),
      bookPlanChatDeps: () => this.bookPlanChatDeps(),
      locateCrossMapCard: async card => void (await this.locateCrossMapCard(card, true)),
      readChatFile: path => this.chatSources.readChatFile(path)
    }));
  }
  private chatUndoState?: ChatUndo;
  /** A written reply as one undo step, its "Undo this reply" button, and what the turn is told it wrote (chat-undo.ts). */
  private get chatUndo(): ChatUndo {
    return (this.chatUndoState ??= new ChatUndo({
      app: () => this.app,
      plugin: () => this.plugin,
      session: () => this.session,
      chatTurn: () => this.chatTurn,
      chatPicture: () => this.chatPicture,
      chatRequest: () => this.chatRequest,
      chat: () => this.chat,
      applying: () => this.mapChatConversation.applying,
      travelBackTo: step => this.historyTravel.travelBackTo(step),
      closed: () => this.closed,
      readChatFile: path => this.chatSources.readChatFile(path)
    }));
  }
=======
>>>>>>> /tmp/theirs.79062
  private cardMarksState?: CardMarks;
  get cardMarks(): CardMarks {
    return (this.cardMarksState ??= new CardMarks({
      session: () => this.session,
      plugin: () => this.plugin,
      cardContext: () => this.cardContext,
      treeProof: () => this.treeProof,
      mapCanvas: () => this.mapCanvas,
      view: () => this
    }));
  }
  /** A pending cut is marked on the cards of every open map (the paste module calls this on each view). */
  paintCutMarks(): void {
    this.cardMarks.paintCutMarks();
  }
  private keyboardNavState?: KeyboardNav;
  /** The cards on screen and the arrow-key walk between them (keyboard-nav.ts). */
  private get keyboardNav(): KeyboardNav {
    return (this.keyboardNavState ??= new KeyboardNav({
      session: () => this.session,
      mapFind: () => this.mapFind,
      branchFocus: () => this.branchFocusView,
      imageAnchors: () => this.imageAnchors,
      mapLayout: () => this.mapLayout,
      mapCanvas: () => this.mapCanvas,
      selection: () => this.selection,
      madeRoom: nodes => this.suggested.list.display(nodes),
      cardActionContext: target => this.cardActionContext(target),
      containerEl: () => this.containerEl,
      contentEl: () => this.contentEl,
      focusNode: (target, persist) => this.mapCamera.focusNode(target, persist),
      paintCards: ids => this.selectionState.paintCards(ids),
      selectMapNode: node => this.selectionState.selectMapNode(node),
      plain: () => this.treeProof.plain
    }));
  }
  private panSelectState?: PanSelect;
  private get panSelect(): PanSelect {
    return (this.panSelectState ??= new PanSelect({
      session: () => this.session,
      mapCanvas: () => this.mapCanvas,
      selection: () => this.selection,
      relationLines: () => this.relationLines,
      chatPicture: () => this.chatPicture,
      canvasHold: () => this.canvasHold,
      markCanvasHintSeen: () => this.canvasChrome.markCanvasHintSeen(),
      zoomBy: (factor, point) => this.mapCamera.zoomBy(factor, point),
      transform: () => this.mapCamera.transform(),
      saveViewport: () => this.mapCamera.saveViewport(),
      canSelectTopics: () => this.selectionState.canSelectTopics(),
      applySelectionChange: change => this.selectionState.applySelectionChange(change)
    }));
  }
  private cardMenuState?: CardMenu;
  /** A card's ⋯ and right-click lists and the add list (card-menu.ts). */
  private get cardMenu(): CardMenu {
    return (this.cardMenuState ??= new CardMenu({
      session: () => this.session,
      plugin: () => this.plugin,
      cardMarks: () => this.cardMarks,
      uiParts: () => this.uiParts,
      noteLoading: () => this.noteLoading,
      selection: () => this.selection,
      runAvailability: () => this.runAvailability,
      canvasItemEdits: () => this.canvasItemEdits,
      textNodes: () => this.textNodes,
      presentation: () => this.presentationSession.presentation,
      askTopic: (...args) => this.topicCreate.ask(...args),
      cardActionContext: target => this.cardActionContext(target),
      whenEditing: (action, ids) => this.whenEditing(action, ids)
    }));
  }
  private cardKeysState?: CardKeys;
  private get cardKeys(): CardKeys {
    return (this.cardKeysState ??= new CardKeys({
      plugin: () => this.plugin,
      selection: () => this.selection,
      topicChatWindows: () => this.topicChatWindows,
      coverEditor: () => this.coverEditor,
      keyboardNav: () => this.keyboardNav,
      onCardSpaceDown: (event, node) => this.canvasHold.onCardSpaceDown(event, node),
      applySelectionChange: change => this.selectionState.applySelectionChange(change),
      selectMapNode: node => this.selectionState.selectMapNode(node),
      suppressClickUntil: () => this.canvasHold.suppressClickUntil,
      notesLoading: () => this.noteLoading.notesLoading(),
      openDetails: (node, intent) => this.openDetails(node, intent),
      openCardTextEditor: (point, card, node, wasSelected) =>
        this.cardTextEdit.openCardTextEditor(point, card, node, wasSelected),
      startCardTitleEdit: node => this.cardTextEdit.startCardTitleEdit(node)
    }));
  }
  private coverEditorState?: CoverEditor;
  private get coverEditor(): CoverEditor {
    return (this.coverEditorState ??= new CoverEditor({
      app: () => this.app,
      session: () => this.session,
      cardCoverLayer: () => this.cardCoverLayer,
      mapCanvas: () => this.mapCanvas,
      mapQueue: () => this.mapQueue,
      markersEditable: node => this.topicProperties.markersEditable(node),
      applyCardEdit: (...edit) => this.cardCoverLayer.applyCardEdit(...edit)
    }));
  }
  private inspectorSectionsState?: InspectorSections;
  /** The marker and type sections of the card settings panel (inspector-sections.ts). */
  private get inspectorSections(): InspectorSections {
    return (this.inspectorSectionsState ??= new InspectorSections({
      session: () => this.session,
      cardContext: () => this.cardContext,
      cardMarks: () => this.cardMarks,
      mapQueue: () => this.mapQueue,
      relationLines: () => this.relationLines,
      relationEditor: () => this.relationEditor,
      uiParts: () => this.uiParts,
      topicProperties: () => this.topicProperties
    }));
  }
  private imageActionsState?: ImageActions;
  private get imageActions(): ImageActions {
    return (this.imageActionsState ??= new ImageActions({
      session: () => this.session,
      plugin: () => this.plugin,
      canvasItemEdits: () => this.canvasItemEdits,
      chatPicture: () => this.chatPicture,
      chat: () => this.chat,
      runAvailability: () => this.runAvailability,
      mapWrite: () => this.mapWrite,
      mapCanvas: () => this.mapCanvas,
      mapLayout: () => this.mapLayout,
      presentation: () => this.presentationSession.presentation,
      inlineName: () => this.cardTextEdit.inlineName,
      setInlineName: name => {
        this.cardTextEdit.inlineName = name;
      },
      focusInlineName: () => this.cardTextEdit.focusInlineName(),
      fitCards: ids => this.mapCamera.fitCards(ids),
      mapQueue: () => this.mapQueue
    }));
  }
  private cardFitState?: CardFit;
  private get cardFit(): CardFit {
    return (this.cardFitState ??= new CardFit({
      workOn: id => this.treeProof.workOn(id),
      selecting: () => this.selection.state.multiSelectMode,
      session: () => this.session,
      plugin: () => this.plugin,
      mapCanvas: () => this.mapCanvas,
      cardContext: () => this.cardContext,
      cardCoverLayer: () => this.cardCoverLayer,
      mapLayout: () => this.mapLayout,
      mapWrite: () => this.mapWrite,
      cardPaintPass: () => this.cardPaintPass,
      closed: () => this.closed,
      canvasHold: () => this.canvasHold,
      renderHold: () => this.renderHold,
      noteLoading: () => this.noteLoading,
      edgeLayer: () => this.edgeLayer
    }));
  }
  private topicRemovalState?: TopicRemoval;
  private get topicRemoval(): TopicRemoval {
    return (this.topicRemovalState ??= new TopicRemoval({
      app: () => this.app,
      session: () => this.session,
      plugin: () => this.plugin,
      runAvailability: () => this.runAvailability,
      mapWrite: () => this.mapWrite,
      mergeFlow: () => this.mergeFlow,
      crossMapPaste: () => this.crossMapPaste,
      mapLayout: () => this.mapLayout,
      selection: () => this.selection,
      mapCanvas: () => this.mapCanvas,
      mapQueue: () => this.mapQueue,
      closed: () => this.closed,
      render: () => this.render(),
      travel: forward => this.historyTravel.travel(forward),
      aiWriting: card => this.cardRuns.holds(card, "write")
    }));
  }
  private integratedNodeState?: IntegratedNode;
  private get integratedNode(): IntegratedNode {
    return (this.integratedNodeState ??= new IntegratedNode({
      session: () => this.session,
      plugin: () => this.plugin,
      selection: () => this.selection,
      selectionSynthesis: () => this.selectionSynthesis,
      cardContext: () => this.cardContext,
      mapWrite: () => this.mapWrite,
      mapLayout: () => this.mapLayout,
      noteRecord: () => this.noteRecord,
      owner: () => this,
      closed: () => this.closed,
      render: () => this.render(),
      showMade: target => this.mapCamera.showMade(target)
    }));
  }
  private bookStartState?: BookStart;
  private get bookStart(): BookStart {
    return (this.bookStartState ??= new BookStart({
      session: () => this.session,
      plugin: () => this.plugin,
      app: () => this.app,
      bookBar: () => this.bookBar,
      chapterReview: () => this.chapterReview,
      chatChainRunner: () => this.chatChainRunner,
      researchRun: () => this.researchRun,
      runAvailability: () => this.runAvailability,
      closed: () => this.closed,
      render: () => this.render(),
      notesLoading: () => this.noteLoading.notesLoading(),
      bookTrees: () => this.analysisTree,
      openMapModal: modal => this.uiParts.openMapModal(modal)
    }));
  }
  private cardTextEditState?: CardTextEdit;
  private get cardTextEdit(): CardTextEdit {
    return (this.cardTextEditState ??= new CardTextEdit({
      app: () => this.app,
      session: () => this.session,
      canvasHold: () => this.canvasHold,
      chatPicture: () => this.chatPicture,
      closed: () => this.closed,
      contentEl: () => this.contentEl,
      mapCanvas: () => this.mapCanvas,
      mapQueue: () => this.mapQueue,
      mapWrite: () => this.mapWrite,
      noteLoading: () => this.noteLoading,
      presentation: () => this.presentationSession.presentation,
      render: () => this.render(),
      selection: () => this.selection,
      travel: forward => this.historyTravel.travel(forward),
      treeProof: () => this.treeProof
    }));
  }
  private cardResizeState?: CardResize;
  private get cardResize(): CardResize {
    return (this.cardResizeState ??= new CardResize({
      session: () => this.session,
      canvasHold: () => this.canvasHold,
      cardContext: () => this.cardContext,
      cardPaintPass: () => this.cardPaintPass,
      cardTextEdit: () => this.cardTextEdit,
      mapCanvas: () => this.mapCanvas,
      mapLayout: () => this.mapLayout,
      mapQueue: () => this.mapQueue,
      mapWrite: () => this.mapWrite,
      presentation: () => this.presentationSession.presentation,
      dropHoverCard: () => this.dropHoverCard(),
      cardFit: () => this.cardFit
    }));
  }
  private cardToolbarState?: CardToolbar;
  private get cardToolbar(): CardToolbar {
    return (this.cardToolbarState ??= new CardToolbar({
      session: () => this.session,
      selection: () => this.selection,
      uiParts: () => this.uiParts,
      mapCanvas: () => this.mapCanvas,
      cardActionContext: target => this.cardActionContext(target),
      whenEditing: (action, ids) => this.whenEditing(action, ids),
      openCardMoreMenu: (button, node) => this.cardMenu.openCardMoreMenu(button, node),
      contentEl: () => this.contentEl,
      floatingControlRects: () => this.keyboardNav.floatingControlRects(),
      canvasHold: () => this.canvasHold,
      mapCamera: () => this.mapCamera
    }));
  }
  private chatHighlightState?: ChatHighlight;
  /** What the chat marks on the canvas: the cards it works on, the "added N cards" hint and a reply's new branch (chat-highlight.ts). */
  private get chatHighlight(): ChatHighlight {
    return (this.chatHighlightState ??= new ChatHighlight({
      plugin: () => this.plugin,
      session: () => this.session,
      selection: () => this.selection,
      chatTurn: () => this.chatTurn,
      runAvailability: () => this.runAvailability,
      chatChainRunner: () => this.chatChainRunner,
      closed: () => this.closed,
      render: () => this.render(),
      canvasControlsEl: () => this.canvasChrome.canvasControlsEl,
      locateChatTopic: id => this.chatMapLinks.locateChatTopic(id),
      applySelectionChange: change => this.selectionState.applySelectionChange(change)
    }));
  }
<<<<<<< /tmp/ours.79062
  private chatResearchState?: ChatResearchRun;
  private get chatResearch(): ChatResearchRun {
    return (this.chatResearchState ??= new ChatResearchRun({
      plugin: () => this.plugin,
      session: () => this.session,
      chatTurn: () => this.chatTurn,
      runAvailability: () => this.runAvailability,
      cards: () => this.cardContext,
      chatLog: () => this.chatLog,
      chatHighlight: () => this.chatHighlight,
      chatUndo: () => this.chatUndo,
      selection: () => this.selection,
      chat: () => this.chat,
      closed: () => this.closed,
      startMultiResearch: (...args) => this.multiResearch.startMultiResearch(...args)
    }));
  }
  private chatExpanderState?: ChatExpander;
  /** Subtopics added from a chat (chat-expand.ts). */
  private get chatExpander(): ChatExpander {
    return (this.chatExpanderState ??= new ChatExpander({
      plugin: () => this.plugin,
      session: () => this.session,
      chatTurn: () => this.chatTurn,
      runAvailability: () => this.runAvailability,
      cards: () => this.cardContext,
      outlineAi: () => this.outlineAi,
      chatHighlight: () => this.chatHighlight,
      chat: () => this.chat,
      closed: () => this.closed,
      render: () => this.render()
    }));
  }
  private chatCombineState?: ChatCombine;
  /** The chat's integrate and merge actions (chat-combine.ts). */
  private get chatCombine(): ChatCombine {
    return (this.chatCombineState ??= new ChatCombine({
      plugin: () => this.plugin,
      session: () => this.session,
      chatTurn: () => this.chatTurn,
      runAvailability: () => this.runAvailability,
      cards: () => this.cardContext,
      cardRuns: () => this.cardRuns,
      chatHighlight: () => this.chatHighlight,
      selectionSynthesis: () => this.selectionSynthesis,
      mergeFlow: () => this.mergeFlow,
      chatExpander: () => this.chatExpander,
      chat: () => this.chat,
      closed: () => this.closed,
      owner: () => this,
      startSynthesis: (...args) => this.synthesisDialog.startSynthesis(...args)
    }));
  }
  private chatImageStartState?: ChatImagesStart;
  /** The picture searches the chat starts (chat-images-start.ts). */
  private get chatImageStart(): ChatImagesStart {
    return (this.chatImageStartState ??= new ChatImagesStart({
      session: () => this.session,
      chatTurn: () => this.chatTurn,
      chat: () => this.chat,
      chatImageFinder: () => this.chatImageFinder
    }));
  }
  private chatActionsState?: ChatActionStart;
  /** Starting a chat reply's card actions (chat-action-start.ts). */
  private get chatActions(): ChatActionStart {
    return (this.chatActionsState ??= new ChatActionStart({
      session: () => this.session,
      runAvailability: () => this.runAvailability,
      chatHighlight: () => this.chatHighlight,
      chatImageStart: () => this.chatImageStart,
      chatResearch: () => this.chatResearch,
      chatExpander: () => this.chatExpander,
      chatCombine: () => this.chatCombine,
      chat: () => this.chat,
      notesLoading: () => this.noteLoading.notesLoading(),
      presentation: () => this.presentationSession.presentation,
      canSelectTopics: () => this.selectionState.canSelectTopics(),
      onTab: id => this.treeProof.plain.holds(id)
    }));
  }
  private chatReplyLoopState?: ChatReplyLoop;
  /** Applying a chat reply (chat-reply-loop.ts). */
  private get chatReplyLoop(): ChatReplyLoop {
    return (this.chatReplyLoopState ??= new ChatReplyLoop({
      plugin: () => this.plugin,
      session: () => this.session,
      chatTurn: () => this.chatTurn,
      chatFiles: () => this.chatFiles,
      chatBatch: () => this.chatBatch,
      chatLog: () => this.chatLog,
      chatReplyLater: () => this.chatReplyLater,
      chatImageStart: () => this.chatImageStart,
      mapSwitch: () => this.mapSwitch,
      chatGate: () => this.chatGate,
      chatReplyBatch: () => this.chatReplyBatch,
      chatReplyLayout: () => this.chatReplyLayout,
      chatHighlight: () => this.chatHighlight,
      closed: () => this.closed,
      closeReply: (...args) => this.historyTravel.closeChatReply(...args)
    }));
  }
  private chatReplyBatchState?: ChatReplyBatch;
  /** A reply's writes (chat-reply-batch.ts). */
  private get chatReplyBatch(): ChatReplyBatch {
    return (this.chatReplyBatchState ??= new ChatReplyBatch({
      plugin: () => this.plugin,
      session: () => this.session,
      chatBatch: () => this.chatBatch,
      closed: () => this.closed,
      adoptSavedMap: saved => this.mapWrite.adoptSavedMap(saved),
      render: () => this.render(),
      beginMapTransaction: () => this.mapWrite.beginMapTransaction(),
      newCard: (...args) => this.mapWrite.newCard(...args),
      readMadeNotes: (...args) => this.mapWrite.readMadeNotes(...args)
    }));
  }
  private chatReplyLayoutState?: ChatReplyLayout;
  /** Where a reply's cards land (chat-reply-layout.ts). */
  private get chatReplyLayout(): ChatReplyLayout {
    return (this.chatReplyLayoutState ??= new ChatReplyLayout({
      session: () => this.session,
      chatHighlight: () => this.chatHighlight,
      closed: () => this.closed,
      flushChatRender: () => this.flushChatRender(),
      placesLocally: (...args) => this.mapLayout.placesLocally(...args),
      mapChange: (...args) => this.mapWrite.mapChange(...args),
      arrangeAll: (...args) => this.mapLayout.arrangeAll(...args),
      cardHeightOf: () => this.mapLayout.cardHeightOf,
      cardWidthOf: () => this.mapLayout.cardWidthOf,
      cardsGrewLate: (...args) => this.mapLayout.cardsGrewLate(...args),
      placeRingMember: (...args) => this.mapLayout.placeRingMember(...args),
      solveRingsIn: (...args) => this.mapLayout.solveRingsIn(...args),
      camera: () => this.mapCamera,
      arrangeBranchNodes: (...args) => this.mapLayout.arrangeBranchNodes(...args)
    }));
  }
  private chatReplyLaterState?: ChatReplyLater;
  /** A reply's actions after its writes, and its lines (chat-reply-later.ts). */
  private get chatReplyLater(): ChatReplyLater {
    return (this.chatReplyLaterState ??= new ChatReplyLater({
      plugin: () => this.plugin,
      session: () => this.session,
      cardContext: () => this.cardContext,
      mapSwitch: () => this.mapSwitch,
      chatActions: () => this.chatActions,
      chatWriter: () => this.chatWriter,
      chat: () => this.chat,
      chatRequest: () => this.chatRequest,
      runAvailability: () => this.runAvailability,
      closed: () => this.closed,
      chatApplying: () => this.mapChatConversation.applying,
      sendMapChat: (...args) => this.chatControl.sendMapChat(...args),
      chatPickKind: (...args) => this.chatMapLinks.chatPickKind(...args),
      knowledgeRefLabel: (...args) => this.knowledgeRefLayer.label(...args)
    }));
  }
  private chatControlState?: ChatControl;
  /** The map chat's turns (chat-controller.ts). */
  private get chatControl(): ChatControl {
    return (this.chatControlState ??= new ChatControl({
      plugin: () => this.plugin,
      chat: () => this.chat,
      chatPicture: () => this.chatPicture,
      chatTurn: () => this.chatTurn,
      chatLog: () => this.chatLog,
      chatImageFinder: () => this.chatImageFinder,
      chatChainRunner: () => this.chatChainRunner,
      mapChatConversation: () => this.mapChatConversation,
      planPreview: () => this.planPreview,
      selection: () => this.selection,
      cardContext: () => this.cardContext
    }));
  }
=======
>>>>>>> /tmp/theirs.79062
  private chatWindowState?: ChatWindow;
  /** Where the map chat window is (chat-window.ts). */
  private get chatWindow(): ChatWindow {
    return (this.chatWindowState ??= new ChatWindow({
      plugin: () => this.plugin,
      chat: () => this.chat,
      map: () => this.map,
      path: () => this.path,
      blankMapPaths: () => this.mapFiles.blankMapPaths,
      contentEl: () => this.contentEl,
      viewportEl: () => this.mapCanvas.viewportEl,
      closed: () => this.closed,
      followDone: id => this.researchPaint.followDone(id),
      hiddenTab: () => this.mapCanvas.hiddenTab(),
      mapWindowIsActive: () => this.mapCanvas.mapWindowIsActive(),
      placeMapTools: () => this.canvasChrome.placeMapTools()
    }));
  }
  private planBlocksState?: PlanBlocks;
  /** A card note's stored research plan block (plan-blocks.ts). */
  private get planBlocks(): PlanBlocks {
    return (this.planBlocksState ??= new PlanBlocks({
      session: () => this.session,
      plugin: () => this.plugin,
      cardContext: () => this.cardContext,
      runAvailability: () => this.runAvailability,
      closed: () => this.closed
    }));
  }
  private researchStageClockState?: ResearchStageClock;
  /** A running research's stage text, announcement, elapsed seconds and task preview (research-stage-clock.ts). */
  private get researchStageClock(): ResearchStageClock {
    return (this.researchStageClockState ??= new ResearchStageClock({
      session: () => this.session,
      plugin: () => this.plugin,
      mapCanvas: () => this.mapCanvas,
      closed: () => this.closed,
      fillCardPreview: (summary, text) => this.hoverPreview.fillCardPreview(summary, text)
    }));
  }
  private mapCanvasState?: MapCanvas;
  /** The drawn map's elements and keyboard focus (map-canvas.ts). */
  private get mapCanvas(): MapCanvas {
    return (this.mapCanvasState ??= new MapCanvas({
      session: () => this.session,
      selection: () => this.selection,
      chat: () => this.chat,
      contentEl: () => this.contentEl,
      closed: () => this.closed,
      externalRefresh: () => this.externalRefresh,
      editingTextId: () => this.textNodes.editingTextId,
      pointerHeld: () => this.cardTextEdit.pointerHeld,
      render: () => this.render()
    }));
  }
  private treeAlignmentState?: TreeAlignment;
  /** Which cards changed since the cards above them were written, and the supports-lines a research run adds (tree-alignment.ts). */
  get treeAlignment(): TreeAlignment {
    return (this.treeAlignmentState ??= new TreeAlignment({
      app: () => this.app,
      plugin: () => this.plugin,
      map: () => this.map,
      notes: () => this.notes,
      path: () => this.path,
      closed: () => this.closed,
      mapChange: change => this.mapWrite.mapChange(change, false),
      writeHeld: node => this.cardRuns.holds(node, "write"),
      render: () => this.render(),
      runText: path => this.noteRecord.runTexts.get(path),
      subtreePlanNodes: () => this.cardContext.subtreePlanNodes(),
      basisRelations: () => this.cardContext.basisRelations(),
      planNodesOf: (map, notes) => this.cardContext.planNodesOf(map, notes),
      isFinalQuestionOf: (map, notes, id) => this.cardContext.isFinalQuestionOf(map, notes, id)
    }));
  }
  private topicPropertiesState?: TopicProperties;
  /** A topic's type, verdict, markers, colour, styles and the batch colour and size (topic-properties.ts). */
  private get topicProperties(): TopicProperties {
    return (this.topicPropertiesState ??= new TopicProperties({
      offTab: ids => this.treeProof.plain.refuses(ids),
      session: () => this.session,
      plugin: () => this.plugin,
      app: () => this.app,
      cardContext: () => this.cardContext,
      cardMarks: () => this.cardMarks,
      mapWrite: () => this.mapWrite,
      mapQueue: () => this.mapQueue,
      mapCanvas: () => this.mapCanvas,
      mapLayout: () => this.mapLayout,
      selection: () => this.selection,
      presentation: () => !!this.presentationSession.presentation,
      cardActionContext: ids => this.cardActionContext(ids),
      drawCardSize: (ids, change) => this.cardResize.drawCardSize(ids, change),
      inLevels: id => this.levels.holds(id)
    }));
  }
  private cardContextState?: CardTaskContext;
  /** What a card's AI task reads about it: its ancestors, style, language, sources and premises (card-task-context.ts). */
  private get cardContext(): CardTaskContext {
    return (this.cardContextState ??= new CardTaskContext({
      app: () => this.app,
      plugin: () => this.plugin,
      map: () => this.map,
      notes: () => this.notes,
      path: () => this.path,
      mapChange: (change, rebuildDerivedData) => this.mapWrite.mapChange(change, rebuildDerivedData),
      externalScope: () => this.externalScope(),
      imagePurposeAbove: node => this.chatSources.imagePurposeAbove(node),
      chooseTopicStyle: node => this.topicProperties.chooseTopicStyle(node),
      nodeById: id => this.cardPaintPass.mapNodeById(id)
    }));
  }
}

/** Loads a book picture the way the card will (a real image load with no referrer, not an HTTP status); 8 s limit.
 * Needs no map view: an annotation or the editor menu re-finds a picture from a chapter note alone. */
export function probeBookImage(
  url: string,
  signal: AbortSignal
): Promise<{ ok: true } | { ok: false; reason: string }> {
  return new Promise(resolve => {
    const probe = createEl("img");
    probe.referrerPolicy = "no-referrer";
    const finish = (result: { ok: true } | { ok: false; reason: string }): void => {
      window.clearTimeout(timer);
      signal.removeEventListener("abort", onAbort);
      probe.onload = probe.onerror = null;
      if (!result.ok) probe.src = "";
      resolve(result);
    };
    const onAbort = (): void => finish({ ok: false, reason: "aborted" });
    const timer = window.setTimeout(() => finish({ ok: false, reason: "timeout" }), 8_000);
    probe.onload = () => finish(probe.naturalWidth > 0 ? { ok: true } : { ok: false, reason: "empty" });
    probe.onerror = () => finish({ ok: false, reason: "load_failed" });
    if (signal.aborted) return onAbort();
    signal.addEventListener("abort", onAbort, { once: true });
    probe.src = url;
  });
}
