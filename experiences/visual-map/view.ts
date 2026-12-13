import { oneTimeMediaFrom } from "../../core/one-time-media";
import { errorMessage } from "../../core/error-message";
import {
  cardOutputLanguage,
  existingNoteLanguage,
  outputLanguageForMap,
  selectionOutputLanguage
} from "../../core/content-language";
import { unitForLanguage } from "../../core/book-pipeline/length-plan";
import {
  addImage,
  addSummary,
  boundaryBounds,
  checkSummaryMembers,
  cleanText,
  effectiveSummaryRange,
  pruneBoundaries,
  removeLinksTo,
  removeSummary,
  removeSummaryMembers,
  removeTextNode,
  resizeKeepRatio,
  setSummaryMembers,
  setSummaryText,
  treeTextNodes,
  unlinkTextNode,
  addAnchor,
  addAnchorRelation,
  anchorRelationsForTopic,
  ANCHOR_LIMIT,
  convertToAnnotatedImage,
  convertToPlainImage,
  isImage2dAnchor,
  removeAnchor,
  updateAnchor,
  findAnnotatedImage,
  isAnnotatedImage,
  setImageNote,
  IMAGE_MIN_SIZE,
  TEXT_LIMIT,
  type AnnotatedImageItem,
  type BoundaryItem,
  type CanvasItem,
  type ImageItem,
  type SummaryItem,
  type SummaryRefusal,
  type TextItem
} from "./canvas-items";
import { AnchorModal, ImageNoteModal, type AnchorTarget } from "./annotated-image-modals";
import {
  appendKnowledgeRef,
  checkAddKnowledgeRef,
  moveKnowledgeRef,
  readKnowledgeRefs,
  refreshPathHints,
  removeKnowledgeRef,
  referenceOutline,
  rawKnowledgeRefs,
  referenceTitle,
  resolveKnowledgeRefs,
  visibleKnowledgeRefs,
  type KnowledgeRef,
  type RefResolution,
  type ReferenceOutline
} from "./knowledge-refs";
import {
  avoidBracketObstacles,
  bracketGeometry,
  summaryTextBox,
  type BracketRect,
  type BracketResult
} from "./summary-bracket-geometry";
import { attachmentPath, isLinked } from "./attachment-store";
import { imageFilesFrom, imageSize, readImageFile, type ImageFileRefusal } from "./image-input";
import { browserPngEnv, svgToPngBlob, wrapText, type MapScene } from "./map-export";
import { collectExportScene, exportMap, type MapExportPorts } from "./map-export-run";
import { focusIsLost } from "./map-focus";
import type { CorpusCard } from "./cross-map-corpus";
import { MapSearchControl } from "./map-search-control";
import { MapClipboard } from "./map-clipboard";
import { AnalysisTreeBuild } from "./analysis-tree-build";
import { ChatPicture } from "./chat-picture";
import { ChatRecords } from "./chat-records";
import { TitleSuggest } from "./title-suggest";
import { ResearchRun } from "./research-run";
import { MultiResearch } from "./multi-research";
import { StructureReviewControl } from "./structure-review-control";
import { MERGE_DONE_NOTICE_MS, MergeFlow } from "./merge-flow";
import { CardTaskContext } from "./card-task-context";
import { TreeAlignment } from "./tree-alignment";
import { MapCanvas, type AnchorLine } from "./map-canvas";
import { TopicChatTurns } from "./topic-chat-turn";
import { TopicChatWork } from "./topic-chat-work";
import { MapLayout, pushHintsFor, TEXT_NODE_HEIGHT } from "./map-layout";
import { MapWrite } from "./map-write";
import { CanvasItemEdits } from "./canvas-item-edits";
import { TEXT_NODE_WIDTH, TextNodeLayer } from "./text-node-layer";
import { PlanBlocks } from "./plan-blocks";
import { ChatWindow } from "./chat-window";
import { ChatControl } from "./chat-controller";
import { ChatReplyLoop } from "./chat-reply-loop";
import { ChatReplyBatch } from "./chat-reply-batch";
import { ChatReplyLayout } from "./chat-reply-layout";
import { ChatReplyLater } from "./chat-reply-later";
import { ChatExpander } from "./chat-expand";
import { ChatCombine } from "./chat-combine";
import { ChatImagesStart } from "./chat-images-start";
import { ChatActionStart } from "./chat-action-start";
import { LivingRunControl } from "./living-run";
import { ChatResearchRun, researchWebLines, type ResearchWebTally } from "./chat-research-run";
import { TopicChatRequest } from "./topic-chat-request";
import { ChatUndo } from "./chat-undo";
import { ChatHighlight } from "./chat-highlight";
import { ChatRequest } from "./chat-request";
import { ChatTurnState } from "./chat-turn-state";
import { SelectionSynthesisRun } from "./selection-synthesis";
import { NoteWriteRecord, TASK_PROGRESS_PREFIX } from "./note-write-record";
import { RunAvailability } from "./run-availability";
import { chatSynthesisOptions, integrationUpdateMode, TopicIntegration } from "./topic-integration";
export { chatSynthesisOptions, integrationUpdateMode };
import { collapsedAncestors } from "./map-search";
import {
  classifyPresentationKey,
  moveInOrder,
  reconcileCurrent,
  startingId,
  type PresentationAction,
  type PresentationState
} from "./presentation-mode";
import { bookStructure, type BookStructure } from "../../core/book-pipeline/structure";
import { BookBar } from "./book-bar";
import { BookStructurePanel } from "./book-structure-panel";
import { bookReadingOrder, bySiblingAxis, readingOrder } from "./presentation-order";
import { resolveMapTextLanguage, synthesisDefaultName } from "./map-text-language";
import { CardRuns } from "./card-runs";
import { type MergeTask } from "./merge-drafts";
import {
  begin as beginTransaction,
  isTransactionError,
  type Transaction,
  type TransactionEntry
} from "./map-transaction";
import { ChatActionWriter, type ChatRun } from "./chat-action-writer";
import { TopicSelection, type SelectionChange, type SelectionSnapshot } from "./topic-selection";
import {
  anchorLineKey,
  RELATION_NAME_KEY,
  relationIdentity,
  relationPairKey,
  RelationEditor,
  type RelationEditorPorts,
  type RelationListFocus
} from "./relation-editor";
import { backgroundResultNotice, renderBackgroundStatus } from "../../ui/background-run";
import { withThinkingOrigin } from "./thinking-origin";
import { formatIssuesPatch, originBaseline, summaryForPrompt } from "./note-write-helpers";

export { formatIssuesPatch };
import {
  fishboneSpinePathData,
  relationAxisFor,
  pointToBoxLabelPoint,
  pointToBoxPathData,
  pointToBoxStraightLabelPoint,
  pointToBoxStraightPathData,
  relationLabelPoint,
  relationPathData,
  treeEdgePathData,
  type RelationBox
} from "./relation-geometry";
import { TOPIC_MARKERS, markerLabelKey, readTopicMarkers, markerSymbol, type TopicMarker } from "../../topic-markers";
import { normalizeTopicLink, readTopicLinks, TOPIC_LINKS_MAX, type AddTopicLinkResult } from "../../topic-links";
import {
  TOPIC_COLORS,
  TOPIC_STYLES,
  branchNoteIds,
  colorLabelKey,
  readTopicStyle,
  styleLabelKey,
  type TopicColor,
  type TopicStyle
} from "../../topic-colors";
import {
  appendImageEmbed,
  COVER_POSITION_KEY,
  declaredCoverMissing,
  parseCoverPosition,
  resolveCoverWithFrame,
  withCover,
  withCoverOff,
  withCoverLook,
  withCoverOn,
  type CoverFrame,
  type CoverLook,
  type CoverPosition
} from "./card-cover";
import { paintCardEdge, type CardEdgeEntry, type CardEdgeSide } from "./card-edge-entry";
import { keepSubmenuBeside } from "./submenu-beside";
import { cardIndex, type CardIndex } from "./card-index";
import { nextZoomTier } from "./zoom-tier";
import { CoverFrameModal, frameToWrite } from "./cover-frame-editor";
import { arrangeCover, coverFrameRatio, placeCoverFrame, sizeCoverBox } from "./cover-layout";
export { COVER_MAX_HEIGHT_RATIO, coverFrameRatio } from "./cover-layout";
import {
  TOPIC_KIND_SHAPES,
  hasSvgShape,
  kindIconId,
  renderShapeBackground,
  shapeInsets,
  showsToResearch
} from "./topic-kind-shape";
import { randomUUID } from "node:crypto";
import type VisualAgentMapPlugin from "../../main";
import { noteLanguageOf, t, topicStatusLabel, type TranslationKey, type ContentLanguage } from "../../i18n";
import {
  FileSystemAdapter,
  MarkdownRenderer,
  ItemView,
  type Editor,
  Menu,
  type MenuItem,
  Modal,
  MarkdownView,
  Notice,
  Platform,
  Scope,
  TFile,
  type KeymapContext,
  WorkspaceLeaf,
  setIcon
} from "obsidian";
import { documentsSnapshot, type ReferenceGroup } from "../../ai/reference-materials";
import {
  livingCoordinator,
  saveLivingConfig,
  validateLivingStructure,
  livingRemovalConsumers,
  livingCrossCut,
  type LivingConfigSave
} from "./living-node-runtime";
import { livingShownValidity } from "./living-node-freshness";
import { livingHighlight } from "./living-node-map";
import { livingReasonKey } from "./living-node-state";
import {
  planResearchAll,
  splitResearchAll,
  hasResearchedBasis,
  joinChains,
  joinKnowledge,
  ResearchAllRuns,
  researchAllMenu,
  runResearchAll,
  type ResearchAllLeafOutcome,
  type ResearchAllPlanOutcome,
  type ResearchAllPorts,
  type ResearchAllResult
} from "./research-all";
import { supportOf } from "./question-plan";
import { MapSourcesControl, type MapSourcesControlPorts } from "./map-sources-control";
import { type ExternalScope } from "./external-sources";
import { cardFailure } from "../../ai/plain-error";
import { UsageControl } from "./usage-panel";
import type { OutlineMove } from "../../ui/outline-view";
import { NameModal } from "../../ui/modals/name-modal";
import { outlineSourceMaterial } from "../../core/outline-sources";
import type { OutlineGenerateRequest } from "../../core/outline-generation-service";
import { needsReadBack, UnsyncedPaths } from "../../core/sync-scope";
import { chainRebase, type RenamePair } from "../../core/rename-batch";
import { uniqueDefaultName } from "../../core/default-names";
import { titleProblemText } from "../../ui/modals/title-check";
import { sanitizeGeneratedTitle, sanitizeModelTitle } from "../../core/title-safety";
import { activeTitleSuggestion } from "../../core/title-suggestion";
import { ChoiceModal } from "../../ui/modals/choice-modal";
import { chatRefTitles } from "./chat-action-label";
import { ComparisonCard } from "./chat-comparison-card";
import { ChatImageWrites, pictureObstacles } from "./chat-image-writes";
import { ChatMapSwitch } from "./chat-map-switch";
import { PlanPreview } from "./chat-plan-overlay";
import { ChatRollup } from "./chat-rollup";
import { ChatWriteBatch } from "./chat-write-batch";
import { ChatWriteGate } from "./chat-write-gate";
import { followPointerDrag } from "./pointer-drag";
import { type DeletedMap, MapFile, type MapFileHost } from "./session/map-file";
import { type Action, MapSession } from "./session/map-session";
import { noteUndoStep, sameForUndo } from "./note-undo";
import { type PendingCard, type StagedEdit } from "./session/staged-edit";
import { MapSwitcherModal } from "../../ui/modals/map-switcher-modal";
import { KeyboardShortcutsModal, shortcutLabel } from "../../ui/modals/keyboard-shortcuts-modal";
import {
  applyCollapseLevel,
  canParent,
  clone,
  childIndex,
  descendants,
  History,
  inheritModel,
  analysisRoles,
  type MapDocument,
  type MapNode,
  parentIdsForNode,
  removeNodes,
  removeRelationsForTopics,
  relationAllowed,
  retargetRelationsToTopic,
  setTopicRelations,
  supersededAimNodeIds,
  treeKindOf,
  joinCardUndo,
  reverseCardUndo,
  runCardUndo,
  type CardUndoItem,
  type TopicRelation,
  type TopicRelationKind,
  visibleNodes
} from "../../map-model";
import {
  CARD_HEIGHT_MAX,
  CARD_HEIGHT_MIN,
  CARD_HEIGHT_STEP,
  CARD_WIDTH,
  CARD_WIDTH_MAX,
  CARD_WIDTH_MIN,
  CARD_WIDTH_STEP,
  branchSizeResolver,
  clampCardHeight,
  clampCardWidth
} from "../../map-graph";
import {
  arrangeNewTree,
  cardsChangedHeight,
  cardsOverlapAny,
  DEFAULT_CARD_HEIGHT,
  LAYOUT_GAP,
  layoutOf,
  reorderSiblings,
  reorderTopLevel,
  orderSiblings,
  shiftSibling,
  type LayoutKind,
  type LayoutSpacing
} from "../../map-layout";
import { arrangeNewTreeWithRings, ringImagesInTheWay, ringMemberIds } from "../../map-layout-text";
import { ringMembers, ringSide } from "./image-ring";
import {
  applyImageRootConversion,
  dockImageRoots,
  imageRootBar,
  imageRootFollowers,
  imageRootTitle,
  imageRoots,
  planImageRootConversion
} from "./image-root";
import { neighborKey, type NavigationSide } from "../../layouts/navigation";
import { sideFromOffset } from "../../layouts/balanced";
import { allowsBranchLayout, branchDirectionOf, cleanBranchLayouts, type BranchDirection } from "../../layouts/compose";
import { branchDirectionResolver, edgeBoxReader, lineKind, treeDepthResolver } from "./tree-edge-rules";
import { ZONE_PAD, zoneNeighbours, zoneRects, zoneTrees, type Zone, type ZoneTree } from "./tree-zones";
import { inLanguage, NONE } from "../../core/steps/_shared/fragments";
import { anchorContextFor } from "./anchor-context";
import { anchorHiddenTopicIds, anchorTopicIds } from "./anchor-hide";
import { expansionTask, noSummaryYet } from "./steps/fragments";
import {
  isManagedMapPath,
  moveNotePath,
  normalizeMapChatOpen,
  rebaseMapNotePaths,
  type ModelSource,
  type NewNoteInitial,
  type Note,
  type NotePatch,
  type TopicInfo,
  isPlaceholder
} from "../../repository";
import { canonicalDetail, visualReferencesMarkdown } from "../../ai/result-utils";
import { guardInlineHtmlLinks } from "../../ai/markdown-blocks";
import { detailAiHash, summaryAiHash, writtenBy } from "../../core/detail-ai-hash";
import { dedupeImageEmbeds } from "../../core/image-keys";
import { type NoteStyleStore } from "../../ai/note-style-store";
import { type SelectionSynthesisTask } from "./topic-run";
import { BookPipelineRunError, type AuthorInput, type AuthorOutcome } from "./book-pipeline-run";
import {
  applyBookPlanEdit,
  applyBookStructureEdit,
  applyBookThreadEdit,
  replanRun,
  reviewRun,
  type BookPlanChatDeps
} from "./book-plan-chat";
import { BOOK_OPEN_SOURCES_RULE, bookAuthorRequirements, effectiveSettings } from "../../core/book-pipeline/settings";
import { parseBookPlanDecisions } from "../../core/book-pipeline/plan-text";
import {
  BOOK_SETTING_FIELDS,
  bookKindOf,
  type BookSettings,
  readBookPipeline,
  readPipelineStage
} from "../../core/book-pipeline/model";
import type { BookProgressModel, CardLights } from "../../core/book-pipeline/progress";
import {
  bookCardView,
  bookProgressAnswerText,
  bookProgressOf,
  bookRefusalText,
  isBookGate1Waiting,
  renderBookCardLabels,
  renderBookLeftOut,
  drawnMapKey
} from "./book-pipeline-ui";
import { proofIsStale } from "./book-pipeline-review";
import { BookChapterReview } from "./book-chapter-review";
import { BookChapterRewrite } from "./book-chapter-rewrite";
import { INTEGRATION_DEPTHS, integrationCalls, subtreeStats, type IntegrationDepth } from "./subtree-plan";
import {
  errorNotice,
  actionNotice,
  openTopicStyleChooser,
  stylePickerFor,
  type StylePicker
} from "./note-style-picker";
import type { AiResult, Suggestion, TaskContext } from "../../ai/types";
import { type TreeProposal } from "../../core/steps/structure-review/tree-proposals";
import { placeHoverPreview, previewMetrics, shrinkHoverPreview, targetIs } from "../../ui/preview-utils";
import {
  HYPOTHESIS_LEANINGS,
  HYPOTHESIS_STRENGTHS,
  TOPIC_KINDS,
  type HypothesisLeaning,
  type HypothesisStrength,
  type TopicKind
} from "../../note-values";
import { hypothesisTagText, LEANING_LABEL, renderHypothesisTag, STRENGTH_LABEL } from "./hypothesis-label";
import {
  bottomInsetFromRects,
  FLOATING_LAYER_SELECTORS,
  INSET_GAP,
  cardToolsPlacement,
  chooseCardToolsSpot,
  cardToolsSideGap,
  clearToolbar,
  type CanvasInsets,
  anyBoxOffscreen,
  fitViewport,
  focusViewport,
  initialViewport,
  insetFromRects,
  isObscured,
  leftInsetFromRects,
  rectsIntersect,
  type ScreenRect,
  statusBarClearance
} from "./viewport-inset";
import { MapChatPanel, type MapChatHost, type MapChatMessage } from "./map-chat";
import { researchBatchCalls, researchCardCalls } from "../../core/research-calls";
import { ChatImageFinder } from "./chat-image-finder";
import { planChainOf } from "../../core/map-chat-chain";
import { contentHash } from "../../core/map-chat-context";
import { normalizeVaultPath } from "../../core/map-chat-guard";
import { MapChatFiles } from "../../core/map-chat-files";
import { cardRevision } from "../../core/book-pipeline/machine";
import { GateError, applyPause } from "../../core/argument-map/machine";
import { effectiveVerdict, managedNodeIds, readArgumentMap } from "../../core/argument-map/model";
import {
  describeArgumentCard,
  renderArgumentCardBody,
  renderArgumentKind,
  type ArgumentCardView
} from "./argument-card";
import { ArgumentRunError, WORST_CASE_AI_CALLS } from "./argument-run";
import { rerunWithAssumptions } from "./argument-rerun";
import { describeArgumentProgress } from "./argument-progress";
import { arrangeUnarrangedArgumentMap } from "../../core/argument-map/layout";
import { type AiLockReason } from "../../core/ai-lock";
import { buildImpact } from "../../core/map-impact";
import { MapChatRecordWriter } from "./map-chat-record-writer";
import { MapChatConversation, type MapChatConversationPorts } from "./map-chat-conversation";
import {
  MapChatChainRunner,
  type ChatChainRun,
  type ChatResearchOutcome,
  type MapChatChainPorts
} from "./map-chat-chain-run";
import { clampMapChatWidth } from "../../core/map-chat-layout";
import { addOutlineToMap, applyOutlineSummaries, cleanOutlineSummary, createOutlineMap } from "./outline-import";
import { type ClipboardPayload } from "./clipboard";
import { canPasteCut, planPaste, resolveCrossSource } from "./clipboard-paste";
import { sessionFor, type ClipRecord } from "./clipboard-session";
import { isEditableTarget } from "./editable-target";
import { cutSourceProblem, ledgerFor, sameApartFromStamps } from "./cross-map-history";
import { computeTidy, mapSignature, overlayPositions } from "./layout-preview";
import {
  OutlineImportModal,
  type OutlineDraftInputs,
  type OutlineDraftPrefill,
  type OutlineGenerator,
  type OutlineImportRequest,
  type OutlineImportTarget,
  type OutlinePlacement
} from "./outline-import-modal";
import { exportMapWithNotice } from "./outline-exchange-io";
import { MultiResearchModal } from "./multi-research-modal";
import { hasAiCard, isPromptEdge, aiCardsHidden, isAiCard, splitPrompt, type AiCardStatus } from "./prompt-run";
import {
  actionsFor,
  CARD_ACTION_REASONS,
  CARD_COMMANDS,
  CARD_TOOLBAR,
  cardActionKind,
  shortcutKeysFor,
  titleKeyFor,
  type CardAction,
  type CardActionContext,
  type CardActionHost,
  type CardActionId,
  type CardActionRunOptions,
  type CardAvailability
} from "./card-actions";
import {
  BOOK_SUGGEST_TIMEOUT_MS,
  BookSettingsViewModal,
  BookStartModal,
  deletedChapterTitles
} from "./book-pipeline-start-modal";
import { batchPlanModes, planBatchTrees, plannedCardCount, type ResearchPlanSession } from "../../core/research-plan";
import { type StructureSuggestion } from "../../core/structure-review-service";
import { ancestorTrail, createCardSearchField, type CardSearchSource } from "../../ui/card-search-field";
import { TopicTreeModal } from "../../ui/modals/topic-tree-modal";
import type { FieldLinks } from "./research-fields";
import { AiCardEditor } from "./ai-card-editor";
import { OutlineAiDraft } from "./outline-ai-draft";
import { openStylePopover, type StylePopover, type StylePopoverState } from "./style-popover";
import { openTreePicker, pickedFirst, pickableTrees, type TreePicker } from "./tree-picker";
import { openTreeProofPanel, type TreeProofPanel } from "./tree-proof-panel";
import { runTreeProofs, type ProofCard, type TreeProofResult } from "./tree-proof-run";
import {
  openBatchColorPopover,
  openBatchSizePopover,
  type BatchColorPopover,
  type BatchSizeChange
} from "./batch-popover";
import {
  TopicChatWindow,
  type TopicChatChoice,
  type TopicChatHost,
  type TopicChatKind,
  type TopicChatTurn
} from "./topic-chat";
import { TopicChatSteers } from "./topic-chat-steer";
import { type TopicChatEntry, type TopicChatRunPorts } from "./topic-chat-run";
import type { ResearchProgress } from "./research-progress";
import { ResearchStageClock } from "./research-stage-clock";
import { MAX_BATCH_CONCURRENCY, type ExpansionBatchState } from "./expansion-batch";
import { canvasPointerIntent } from "./canvas-gestures";
import { mergeEligibility } from "./merge-topics";

import {
  TaskOptions,
  PartialChildBatchError,
  NextStepModal,
  type BackgroundHooks,
  type SynthesisObserver,
  armDiscard,
  renderProposalList,
  ChildProposalModal,
  NoteCollectionModal,
  TopicPickerModal
} from "./modals";

const BRANCH_DIRECTIONS: BranchDirection[] = ["right", "left", "down", "up"];
const BRANCH_LABEL = {
  right: "ui.layout_direction_right",
  left: "ui.layout_direction_left",
  down: "ui.layout_direction_down",
  up: "ui.layout_direction_up"
} as const;
export const VIEW_TYPE = "visual-agent-map-view";
/** What a cross-map cut adds to writeNewBranches: its own transaction, the source map's part of it, and the success step. */
interface CrossCut {
  /** Reads what must be put back byte for byte if the commit fails; runs before `begin`. */
  snapshot: () => Promise<void>;
  /** After a failed commit that rolled back cleanly: puts back the exact text of what the rollback only restored in value. */
  restore: () => Promise<void>;
  begin: () => Transaction;
  join: (tx: Transaction) => void;
  finish: (entry: TransactionEntry) => Promise<void>;
}
/** The words of the tags 全部校對 puts on the cards (答案已改變 is the result panel's own string). */
const PROOF_TAGS = {
  checking: "ui.tree_proof_tag_checking",
  checked: "ui.tree_proof_tag_checked",
  answer: "ui.tree_proof_answer_changed",
  outdated: "ui.tree_proof_tag_outdated"
} as const;
/** Elements that own their own click: a canvas-level pointer capture must never start from inside one. */
const INTERACTIVE_SELECTOR = [
  "button",
  "a",
  "input",
  "select",
  "textarea",
  '[contenteditable="true"]',
  '[role="button"]'
].join(",");

/** A copy of `node` without any AIM field: what an old AIM map shares. */
/** Sets (or, with undefined, clears) a card's custom width and/or height in place: only the keys present change. */
function applyCardSize(node: MapNode, change: BatchSizeChange): void {
  if ("width" in change) {
    if (change.width === undefined || change.width === CARD_WIDTH) delete node.width;
    else node.width = clampCardWidth(change.width);
  }
  if ("height" in change) {
    const height = change.height === undefined ? undefined : clampCardHeight(change.height);
    if (height === undefined) delete node.height;
    else node.height = height;
  }
}
function withoutAimFields(node: MapNode): MapNode {
  const copy = { ...node };
  delete copy.aimKind;
  delete copy.aimQuestion;
  delete copy.aimConvergesFromNodeIds;
  delete copy.aimDismissedQuestionRequestIds;
  return copy;
}
/** Progress keys for runs that have no card (multi-select synthesis, AI merge); Obsidian file names cannot contain ":". */
/** Alt+arrow: how far a card trades places with its siblings (Up/Left earlier, Down/Right later). */
const ARROW_OFFSETS = new Map<string, -1 | 1>([
  ["ArrowUp", -1],
  ["ArrowLeft", -1],
  ["ArrowDown", 1],
  ["ArrowRight", 1]
]);
// Pointer events on the document that end a card drag whose card did not get them.
const DOC_DRAG_ENDS = ["pointerup", "pointercancel", "lostpointercapture"] as const;
/** How far (px) the pointer moves from a completed click before its tool-row pan runs: past a double-click's jitter. */
const CLICK_PAN_SLOP = 8;
/** Zoom below which a card's tool row is hidden (its counter-scaled size would cover the neighbouring cards). */
const TOOLS_MIN_ZOOM = 0.6;
/** This device's last Share destination for Markdown, PNG and SVG (Obsidian local storage, per vault). */
const EXPORT_TARGET_SLOT = "vam-export-target";
/** The "tidied" Notice (with Undo) stays about 4 seconds. */
const TIDY_DONE_NOTICE_MS = 4000;
/** How long a located card flashes (Locate on a chat result, resume item or the corner hint). */
const CHAT_LOCATE_FLASH_MS = 1200;
/** Unique ids for the hidden card labels; any view may render a card. */
let cardLabelSequence = 0;
const cardLabels = new WeakMap<HTMLElement, HTMLElement>();
/** The extra accessible-name part of a card that is waiting to be moved by a paste ("cut"). */
const cardCutLabels = new WeakMap<HTMLElement, HTMLElement>();
/** The model tag drawn in a card header, so a redraw replaces exactly it. */
/** The cover frame and image drawn on each card, so a redraw can remove them without searching the card. */
const cardCovers = new WeakMap<HTMLElement, { frame: HTMLElement; img: HTMLImageElement; position: CoverPosition }>();
/** A card's "picture not found" placeholder (a declared cover that is missing, or a picture that failed to load). */
const missingCovers = new WeakMap<HTMLElement, HTMLElement>();
/** The dashed placeholder with the same height as a cover frame; the file name says what is missing. Nothing is written. */
function missingCoverFrame(path: string): HTMLElement {
  const name = path.split("/").pop() || path;
  const frame = createDiv({ cls: "vam-card-cover is-missing", text: t("ui.card_cover_missing_0", name) });
  frame.setAttr("title", path);
  return frame;
}
/** What the "Edit card" dialog leaves out of its copy of a card: the tools, the "+", the size handles and the clip parts. */
/** Map-only states a copied card must not carry into the dialog. */
const CARD_EDITOR_STATES = [
  "is-clipped",
  "has-title-suggestion",
  "is-selected",
  "is-drop-target",
  "is-cut",
  "is-marquee-hit",
  "is-marquee-remove",
  "is-presenting",
  "is-search-current",
  "is-search-match",
  "vam-structure-suggested"
];
const CARD_EDITOR_DROP = [
  ".vam-node-tools",
  ".vam-card-resize",
  ".vam-card-resize-y",
  ".vam-card-fade",
  ".vam-card-more",
  ".vam-card-title-suggestion"
].join(", ");
/** Picture shapes (width over height) already seen, by image path, so a redraw sizes the frame at once and nothing jumps. */
const coverShapes = new Map<string, number>();
/** The toolbar's closing cell (link count, model name), made on first use; its place is kept by the caller. */
const toolsMetaCells = new WeakMap<HTMLElement, HTMLElement>();
function toolsMeta(tools: HTMLElement): HTMLElement {
  let meta = toolsMetaCells.get(tools);
  if (!meta) {
    meta = tools.createDiv("vam-node-tools-meta");
    toolsMetaCells.set(tools, meta);
  }
  return meta;
}
/** Each card's toolbar, so a refresh finds it without a selector query. */
const cardToolbars = new WeakMap<HTMLElement, HTMLElement>();
/** The class of each card toolbar button (paintCardTool): the styles and the tests find a button by it. */
const CARD_TOOL_CLASSES: Partial<Record<CardActionId, string>> = {
  research: "vam-ai-explore",
  style: "vam-card-tool-style",
  "open-note": "vam-detail-button",
  "run-stop": "vam-card-tool-run",
  "ai-lock": "vam-card-tool-ai-lock",
  "ai-settings": "vam-card-tool-ai-settings"
};
const cardModelTags = new WeakMap<HTMLElement, HTMLElement>();
/** The marker row drawn in each card header, so a refresh can replace it. */
const cardMarkerRows = new WeakMap<HTMLElement, HTMLElement>();
/** The image-relations mark of a card, kept by reference so a repaint removes it without querying the card's DOM. */
const cardImageRelationMarks = new WeakMap<HTMLElement, HTMLElement>();
/** The link button drawn in each card header, so a refresh can replace it. */
const cardLinkButtons = new WeakMap<HTMLElement, HTMLButtonElement>();
/** The AI lock button of each locked card, so a repaint replaces it instead of adding a second. */
const cardAiLockButtons = new WeakMap<HTMLElement, HTMLButtonElement>();
let mapSourcesPanelSeq = 0;
/** The select tool's inline icon (drawn like the approved mock-up); colour follows `currentColor`. */
function appendSelectSvg(parent: HTMLElement): void {
  const svg = createSvg("svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("aria-hidden", "true");
  svg.setAttribute("focusable", "false");
  const add = (tag: string, attrs: Record<string, string>): void => {
    const el = createSvg(tag as "path");
    for (const [name, value] of Object.entries(attrs)) el.setAttribute(name, value);
    svg.appendChild(el);
  };
  const line = { fill: "none", stroke: "currentColor", "stroke-width": "2" };
  // The multi-select icon of the approved mock-up: a ticked box and a dashed one.
  add("rect", { ...line, "stroke-linejoin": "round", x: "3", y: "3", width: "8", height: "8", rx: "1.5" });
  add("rect", {
    ...line,
    "stroke-linejoin": "round",
    "stroke-dasharray": "3 2",
    x: "13",
    y: "13",
    width: "8",
    height: "8",
    rx: "1.5"
  });
  add("path", { ...line, "stroke-linejoin": "round", d: "M5 7l1.5 1.5L9.5 5" });
  parent.appendChild(svg);
}
/** Path data for the curve from a parent card's right edge to a child card's left edge. */
function edgePathData(x1: number, y1: number, x2: number, y2: number): string {
  const run = x2 - x1;
  const bend = run >= 40 ? run / 2 : run >= 0 ? 60 - run : Math.max(60, -run / 2);
  return `M ${x1} ${y1} C ${x1 + bend} ${y1}, ${x2 - bend} ${y2}, ${x2} ${y2}`;
}
/** The arrowhead of an argument map's tree edge: a small triangle on the parent's right edge, its point toward the parent (mockup `.tip`). */
function argumentTipPath(x: number, y: number): SVGPathElement {
  const tip = createSvg("path");
  tip.setAttribute("d", `M ${x + 1} ${y} L ${x + 8} ${y - 5} L ${x + 8} ${y + 5} Z`);
  tip.addClass("vam-argument-tip");
  return tip;
}
/** Unique ids for the arrowhead `<marker>`s: two map tabs share one document, so an id must belong to one view. */
let relationMarkerSequence = 0;
/** The structure dialog lists the types in the order of spec section 2 (not TOPIC_KINDS order, which the menus keep). */
const KIND_PICKER_ORDER: readonly TopicKind[] = ["topic", "atomic", "hypothesis", "evidence", "conclusion", "action"];
type CardBox = RelationBox;
/** Below this zoom the relation names are hidden; at it they show. */
const RELATION_LABEL_MIN_ZOOM = 0.6;
/** A note shown under an expanded label is cut to this many characters. */
const RELATION_LABEL_NOTE_MAX = 60;
/** A card's distance from its root (a root is 0); only the fishbone edge reads it. */
const BOUNDARY_PAD = 16;
/** A 0-1 position clamped and rounded to the nearest 0.001 (anchor place mode and anchor drag). */
const unitStep = (v: number): number => Math.round(Math.min(1, Math.max(0, v)) * 1000) / 1000;
const boxOf = (card: HTMLElement): CardBox => ({
  x: card.offsetLeft,
  y: card.offsetTop,
  width: card.offsetWidth,
  height: card.offsetHeight
});

/** The narrow edge the laid-over chat window leaves in place, and the gap the tool group keeps from the window. */
const CHAT_RAIL_WIDTH = 28;
const CHAT_TOOLS_GAP = 12;
/** The sources panel hangs this far under the tool group. */
const SOURCES_PANEL_GAP = 6;
/** Under this pane width the header keeps only the title, undo and ⋯ (the rest moves into ⋯). */
const HEADER_NARROW_WIDTH = 480;
let mapChatTaskSequence = 0;

/** The map actions the command palette offers (`VisualAgentMapView.mapCommand`). */
/** One entry a narrow header moves into ⋯ (see narrowHeaderItems). */
interface MapActionItem {
  title: string;
  icon: string;
  action: () => void;
  disabled?: boolean;
  checked?: boolean;
}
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
/** How long a map open reads before the cards are drawn ahead of their notes. */
const NOTE_LOAD_FRAME_DELAY_MS = 150;
/** The state of one map open that reads notes one by one (see VisualAgentMapView.noteLoad). */
interface NoteLoadState {
  epoch: number;
  read: number;
  total: number;
  framed: boolean;
  pending: Set<string>;
  frameTimer: number | null;
  raf: number | null;
  isCurrent: () => boolean;
}
/** The hidden switch: false (the default) shows no way to start or resume hypothesis research; existing argument maps still display. */
function argumentEnabled(plugin: VisualAgentMapPlugin): boolean {
  return plugin.settings?.experimentalArgumentMap === true;
}
/** The one resume action, shared by the progress bar's button and the paused card's button. */
function requestArgumentResume(
  plugin: VisualAgentMapPlugin,
  path: string,
  button: HTMLElement,
  onFailed: () => void
): void {
  (button as HTMLButtonElement).disabled = true;
  plugin.argumentRuns.resume(path).catch((error: unknown) => {
    onFailed();
    (button as HTMLButtonElement).disabled = false;
    if (!(error instanceof ArgumentRunError) || error.code === "busy") return;
    new Notice(
      t(
        error.code === "finished"
          ? "ui.argument_resume_refused_finished"
          : error.code === "legacy"
            ? "ui.argument_resume_refused_legacy"
            : "ui.argument_resume_refused"
      )
    );
  });
}

/** The Prompt chips painted into each card header, so a repaint can remove exactly them. */
const promptChips = new WeakMap<HTMLElement, HTMLElement[]>();

/** The Notice of a picture file that was not taken. */
const IMAGE_REFUSAL_KEY = {
  "too-large": "ui.canvas_image_too_large",
  unreadable: "ui.canvas_image_unreadable",
  refused: "ui.canvas_image_refused"
} as const satisfies Record<ImageFileRefusal, TranslationKey>;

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
  private get path(): string {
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
  private get chatPrepAbandon(): (() => void) | null {
    return this.mapChatConversation?.prepAbandon ?? null;
  }
  private set chatPrepAbandon(value: (() => void) | null) {
    this.mapChatConversation.prepAbandon = value;
  }
  /** The automatic continuation of the latest message (see MapChatChainRunner); the runner lives and dies with the view. */
  private readonly chatChainRunner = new MapChatChainRunner(this.chatChainPorts());
  /** The plan flow of the chat (plan card, Apply, Cancel) and its state; the module lives and dies with the view. */
  private readonly mapChatConversation = new MapChatConversation(this.mapChatConversationPorts());
  /** The relation list, both relation editor dialogs and the anchor pick dialog; the module lives and dies with the view. */
  private readonly relationEditor = new RelationEditor(this.relationEditorPorts());
  // The runner's chain under its old name (the `?.` is for fixtures that never ran the constructor).
  private get chatChain(): ChatChainRun | null {
    return this.chatChainRunner?.current ?? null;
  }
  private set chatChain(run: ChatChainRun | null) {
    this.chatChainRunner.current = run;
  }
  /** The files the chips of the message being sent carry (their text is sent whole this round, whatever the folder). */
  /** The file ledger of this conversation (what it wrote, what the user dragged in, what it may read back); the record marks are written here by {@link markOwnFilesRecorded}. */
  private chatFiles = new MapChatFiles({
    read: async key => {
      const source = await this.readChatFile(key);
      return source ? { path: source.file.path, text: source.text } : null;
    },
    mapFolder: () => normalizeVaultPath(this.plugin.repo.topicRoot(this.path))
  });
  /** Writes the actions of a chat reply one at a time; every read goes back to this view when it happens. */
  private chatWriter = new ChatActionWriter({
    map: () => this.map,
    path: () => this.path,
    plugin: () => this.plugin,
    notes: () => this.notes,
    history: () => this.history,
    isMerging: nodeId => this.runAvailability.isMerging(nodeId),
    relationsEnabled: () => this.relationsEnabled(),
    topicKindOf: id => this.cardContext.topicKindOf(id),
    hypothesisLeaningOf: id => this.cardContext.hypothesisLeaningOf(id),
    hypothesisStrengthOf: id => this.cardContext.hypothesisStrengthOf(id),
    mapChange: (change, rebuildDerivedData) => this.mapWrite.mapChange(change, rebuildDerivedData),
    beginMapTransaction: () => this.mapWrite.beginMapTransaction(),
    app: () => this.app,
    aiLockReason: (op, ids, fresh, options) => this.runAvailability.aiLockReason(op, ids, fresh, options),
    canonicalDetailOf: node => this.chatCanonicalDetailOf(node),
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
      return this.addNode(
        parentNode,
        suggestedTitle,
        rebuildDerivedData,
        focus,
        kind,
        keyboardFocus,
        hypothesisStart,
        undefined,
        undefined,
        { summary, ...(prompt ? { prompt } : {}), refused: () => !!batch?.abandoned }
      );
    },
    createLivingNode: (parent, action, rebuild, current, allowSource) =>
      this.createNode(
        parent,
        sanitizeModelTitle(action.title),
        rebuild,
        false,
        action.topicKind ?? "topic",
        false,
        { leaning: action.leaning, strength: action.strength },
        undefined,
        {
          prompt: action.livingPrompt ?? "",
          current,
          allowSource,
          onSaved: () => {}
        }
      ),
    noteChange: (node, patch) =>
      this.mapWrite.noteChange(
        node,
        patch,
        undefined,
        patch.summary !== undefined || patch.detail !== undefined ? true : "lock"
      ),
    moveTopic: (node, parent) => this.moveTopic(node, parent),
    removeToUnassignedEntry: (node, branch, adopterId) => this.removeToUnassignedEntry(node, branch, adopterId),
    chatMoveBefore: (node, parent, before) => this.chatMoveBefore(node, parent, before),
    chatReorderChildren: (parent, ids) => this.chatReorderChildren(parent, ids),
    arrangeAll: map => this.mapLayout.arrangeAll(map),
    focusNode: target => this.focusNode(target),
    flushChatRender: () => this.flushChatRender(),
    readChatFile: path => this.readChatFile(path),
    chatFileText: path => this.chatUndo.chatFileText(path),
    chatUndoRefusal: () => this.chatUndo.chatUndoRefusal(),
    chatReadableNow: key => this.chatFiles.readableNow(key),
    attachedReadOnly: (key, baseline) =>
      this.chatFiles.isAttached(key) &&
      !this.chatTurn.chatChipPaths.get(baseline)?.has(key) &&
      !this.insideChatMapFolder(key),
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
      language: () => this.plugin.settings.language,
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
      topicTitle: id => this.chatTopicTitle(id),
      writeNewBranches: (before, target, create) => this.writeNewBranches(before, target, copies => create(copies))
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
      updateHistoryButtons: () => this.updateHistoryButtons(),
      isMerging: nodeId => this.runAvailability.isMerging(nodeId),
      usageMapField: () => this.usageMapField(),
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
    searchImages: (query, model, signal) => this.plugin.searchImages(query, model, signal),
    probe: (found, signal, minEdge) => this.chatImages.probe(found, signal, minEdge),
    usedImageKeys: () => this.chatImages.keysOfMap(),
    coverWanted: block => {
      const node = this.chatImages.coverTarget(block);
      return !!node && this.chatImages.hasNoCover(node);
    },
    fetchBytes: url => this.chatImages.fetchImage(url),
    write: (block, candidate, alive, cover) => this.chatImages.placeNow(block, candidate, alive, cover),
    canvasModel: () => this.plugin.treeModelChoice().model,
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
  /** While a reply's actions are applied, repaints and the views' re-reads wait and happen once at the end (see ChatWriteBatch). */
  renderHold = 0;
  renderPending = false;
  syncHold = 0;
  syncPending = false;
  private unsyncedPaths: UnsyncedPaths | null = null;
  /** The path the open map had before a rename during a write moved it (followPath); null once a VAM move claimed it. */
  private followedFrom: string | null = null;
  /** Files changed while VAM was writing that this view has not read back yet (the plugin fills it; see synchronize). */
  get unsynced(): UnsyncedPaths {
    return (this.unsyncedPaths ??= new UnsyncedPaths());
  }
  /** The hint on an empty canvas, which follows the chat while it builds a map. */
  private emptyMapEl: HTMLElement | null = null;
  /** The note the user last had open beside the map; dropped text is assumed to come from it. */
  private lastMarkdownPath: string | null = null;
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
      queue: { enqueue: work => this.enqueue(work), travel: again => this.travel(again) },
      paint: {
        render: () => this.render(),
        refreshPlan: () => this.chat?.refreshPlan(),
        focus: node => this.focusNode(node),
        contentEl: () => this.contentEl,
        progress: task => {
          return this.noteRecord.startTaskProgress(this.noteRecord.taskProgressKey("merge", task.mapPath), task.model);
        }
      },
      style: {
        cached: (language, options) => this.mapStyleCached(language, options),
        load: async language => await this.mapStyle(language),
        refresh: () => this.refreshNoteStyles()
      },
      write: {
        hydrate: () => this.mapWrite.hydrate(),
        hasBookPipeline: () => this.runAvailability.hasBookPipeline(),
        beginMapTransaction: () => this.mapWrite.beginMapTransaction(),
        arrangeBranch: (map, parentId, movedIds, anchor) =>
          this.mapLayout.arrangeBranch(map, parentId, movedIds, anchor)
      },
      sources: {
        topicReferenceGroup: (sources, strength, options) => this.topicReferenceGroup(sources, strength, options),
        readMapSourceGroups: signal => this.readMapSourceGroups(signal)
      }
    }));
  }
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
  // The session's writer and newest turn record, under their old names (the `?.` is for fixtures that never ran the constructor).
  private get chatRecords(): MapChatRecordWriter | null {
    return this.chatLog.session?.writer ?? null;
  }
  private set chatRecords(writer: MapChatRecordWriter | null) {
    this.chatLog.session.writer = writer;
  }

  /**
   * AI actions whose dialog hid itself and whose provider request is not accepted yet, keyed by node path (or
   * `selection:<map path>`). The value is the dialog's controller, so a card or bar Stop pressed before acceptance
   * reaches the run and no request is sent; the entry goes away once the run is accepted or ends.
   */
  /** Which AI work holds each card (and the starting runs this view owns). */
  readonly cardRuns = new CardRuns({
    plugin: () => this.plugin,
    owner: () => this,
    mapPath: () => this.path,
    mapBatchKey: () => this.runAvailability.multiResearchKey(),
    isMerging: (id, except) => this.runAvailability.isMerging(id, except as MergeTask | undefined),
    promptRunning: id => this.livingRun.promptEntryOf(id)?.status === "running"
  });
  /** The toolbar Style popover (B08) and the card it styles; a repaint takes it out and puts it back. */
  private styleOpen: { nodeId: string; mapId: string; pop: StylePopover } | null = null;
  /** The tree picker under 全部研究, with the roots ticked in it (their areas are marked). */
  private treePicker: { mapId: string; pop: TreePicker; picked: ReadonlySet<string> } | null = null;
  /** The selection bar's Color popover (B19b); a new bar (a repaint, a changed selection) closes it. */
  private batchColorPop: BatchColorPopover | null = null;
  /** The selection bar's Size popover (B19c), closed the same way. */
  private batchSizePop: BatchColorPopover | null = null;
  private reviewControlState?: StructureReviewControl;
  private titleSuggestState?: TitleSuggest;
  /** The suggested titles of the open map's cards (title-suggest.ts). */
  private get titleSuggest(): TitleSuggest {
    return (this.titleSuggestState ??= new TitleSuggest({
      session: () => this.session,
      plugin: () => this.plugin,
      app: () => this.app,
      runAvailability: () => this.runAvailability,
      cardRuns: () => this.cardRuns,
      researchAllRuns: () => this.researchAllRuns,
      reviewControl: () => this.reviewControl,
      mapWrite: () => this.mapWrite,
      closed: () => this.closed,
      presentation: () => this.presentation,
      render: () => this.render(),
      button: (parent, text, action) => this.button(parent, text, action),
      whenEditing: action => this.whenEditing(action),
      outlineImportTarget: () => this.outlineImportTarget(),
      captureBackgroundSession: () => this.captureBackgroundSession()
    }));
  }
  /** The AI structure review, its windows and marks, and the tree proposals (structure-review-control.ts). */
  private get reviewControl(): StructureReviewControl {
    return (this.reviewControlState ??= new StructureReviewControl({
      app: () => this.app,
      plugin: () => this.plugin,
      map: () => this.map,
      path: () => this.path,
      closed: () => this.closed,
      describe: id => this.cardContext.describeForReview(id),
      freshNotes: () => this.runAvailability.freshNotes(),
      render: () => this.render(),
      card: id => this.mapCanvas.cardEls.get(id),
      session: () => this.captureBackgroundSession(),
      editable: () => this.outlineImportTarget().map === "editable",
      review: {
        usageMapField: () => this.usageMapField(),
        contentLanguage: (settings, rootQuestion) => outputLanguageForMap(this.map, settings.language, rootQuestion)
      },
      locks: {
        structure: (suggestion, fresh) => this.structureLockReason(suggestion, fresh),
        proposalBlocked: proposal => this.treeProposalBlocked(proposal),
        merging: id => this.runAvailability.isMerging(id),
        heldByMerge: node => this.cardRuns.holds(node, "merge"),
        bookStructure: () => this.runAvailability.bookLock().structure
      },
      writes: {
        addNode: (parent, title, edit, focus) => this.addNode(parent, title, edit, focus),
        moveTopic: (node, parent) => this.moveTopic(node, parent),
        confirmRemove: (node, hooks) => this.confirmRemoveNode(node, hooks),
        removeInQueue: (node, branch, adopterId) => this.removeInQueue(node, branch, adopterId),
        openMerge: (ids, done) => this.mergeFlow.openMerge(ids, done),
        importOutline: request => this.importOutline(request)
      }
    }));
  }
  private disclosureSeq = 0;
  private backgroundEpoch = 0;
  /** The tinted areas behind the trees (one group per tree), drawn under the lines; by root id. */
  private zonesEl: SVGSVGElement | null = null;
  /** Last pointer position over the canvas in client pixels; a pasted picture goes there (D6). */
  private lastCanvasPointer: { x: number; y: number } | null = null;
  private zoomLabel: HTMLElement | null = null;
  private refreshTimer: number | null = null;
  private viewportTimer: number | null = null;
  private mapWriteState?: MapWrite;
  /** The open map's writes and reads (map-write.ts). */
  private get mapWrite(): MapWrite {
    return (this.mapWriteState ??= new MapWrite({
      session: () => this.session,
      plugin: () => this.plugin,
      treeAlignment: () => this.treeAlignment,
      mapSourcesControl: () => this.mapSourcesControl,
      cardContext: () => this.cardContext,
      livingRun: () => this.livingRun,
      runAvailability: () => this.runAvailability,
      app: () => this.app,
      closed: () => this.closed,
      branchFocus: () => this.branchFocus,
      syncHold: () => this.syncHold,
      syncPending: () => this.syncPending,
      render: () => this.render(),
      updateHistoryButtons: () => this.updateHistoryButtons(),
      captureViewSession: () => this.captureViewSession()
    }));
  }
  private hoverTimer: number | null = null;
  /** The open menu of a card's several links, if any. */
  private topicLinkMenu: { menu: HTMLElement; trigger: HTMLElement; cleanup: () => void } | null = null;
  private hoverCard: HTMLElement | null = null;
  /** The unsaved-answer block of the open hover card, repainted as the preview grows. */
  private hoverResearch: { path: string; block: HTMLElement; summary: HTMLElement; detail: HTMLElement } | null = null;
  private unsubscribeResearch: (() => void) | null = null;
  /** The picture-book start card while it is open (closed with the view). */
  private bookStartModal: BookStartModal | null = null;
  private researchRenderTimer: number | null = null;
  private dragging = false;
  // A repaint asked for mid-drag waits here; the drag's settle runs it once.
  private renderAfterDrag = false;
  /** Ends the drag in progress (listeners, pending frame, flag); set only while a card is being dragged. */
  private dragCleanup: (() => void) | null = null;
  /** The map a card drag started on; a drag that outlives it must not write to, or add a reference from, another map. */
  private dragOrigin: { id: string; path: string } | null = null;
  private dragFrame: number | null = null;
  /** A viewport write is already waiting in the queue; it reads the viewport when it runs, so later saves join it. */
  private viewportQueued = false;
  /** The spine of each fishbone head on screen, keyed by the head's node id; a drag recomputes it. */
  private spineEls = new Map<string, SVGPathElement>();
  /** Evidence and prerequisite links on screen, keyed `from\0to\0kind`; a drag moves them with their cards. */
  private relationEls = new Map<string, SVGPathElement>();
  /** The wide transparent path over each relation line (the only part that takes the pointer) and the name shown at its midpoint. */
  private relationHitEls = new Map<string, SVGPathElement>();
  private relationLabelEls = new Map<string, SVGTextElement>();
  /** The canvas-coloured inner line of a "derives from" double line, per relation key; it moves with the outer line. */
  private relationGapEls = new Map<string, SVGPathElement>();
  private relationData = new Map<string, TopicRelation>();
  /** Labels whose text was written since the last redraw, and which of them show the expanded text. */
  private relationPainted = new Set<string>();
  private relationExpanded = new Set<string>();
  /** Where each label sits, so expanding or collapsing its text keeps it in place. */
  private relationLabelAt = new Map<string, { x: number; y: number }>();
  /** The relation line the user picked (key `from\0to\0kind`); view state only, never written to the file. */
  /** The line under the pointer (shows its name) and the line of a panel row under the pointer (acts like a selection). */
  private hoverRelation: string | null = null;
  private previewRelation: string | null = null;
  /**
   * The anchor lines drawn now, by key `anchor:<imageId>:<anchorId>:<topicId>` (also a key of `relationEls`; no NUL in it,
   * so the topic-relation code that splits a key on NUL never matches one). View state only, rebuilt by `drawRelations`.
   */
  private anchorLinks = new Map<string, AnchorLine>();
  /** The anchor under the pointer or focus (`imageId NUL anchorId`): its lines are highlighted like a selected topic's. */
  private hoverAnchor: string | null = null;
  /** Anchors clicked to hide their topics (`imageId NUL anchorId`). View state only: never saved, cleared when another map opens. */
  private hiddenAnchors = new Set<string>();
  /** Set when an anchor drag ends, so the click that follows the release does not toggle the anchor. */
  private anchorClickSuppressed = false;
  /** The topic card under the pointer or keyboard focus: its anchor lines are emphasised like a selected topic's. View state only. */
  private hoverTopic: string | null = null;
  /** The drawn anchor dots (`imageId NUL anchorId`), so a repaint can mark the ones whose lines are emphasised. */
  private anchorDots = new Map<string, HTMLElement>();
  /** Ends the running anchor drag; `restore` puts its dot and lines back (false when the dot is already gone). */
  private anchorDragCancel: ((restore: boolean) => void) | null = null;
  /** The anchor that gets the keyboard focus on the next paint (set when a drag settles). */
  private focusAnchorRef: string | null = null;
  /** Cards currently carrying `is-relation-end`, so a repaint only touches the cards that change. */
  private relationEndIds = new Set<string>();
  /** Ids of this view's two arrowheads (plain, and with a bar for "contradicts"); unique per view so two open maps never share (or lose) one. */
  private readonly relationMarkerId = `vam-relation-arrow-${++relationMarkerSequence}`;
  private readonly relationBarMarkerId = `${this.relationMarkerId}-bar`;
  /** Evidence links already reported as the wrong way round, so a redraw does not log them again. */
  private suppressClickUntil = 0;
  /** Space held down: a drag pans the map even while selecting topics. */
  private spaceHeld = false;
  /** The card a plain Space press on it will fold or unfold when the key comes up (no pan started meanwhile). */
  private spacePendingNodeId: string | null = null;
  private mapLayoutState?: MapLayout;
  /** Card sizes and arranging (map-layout.ts). */
  private get mapLayout(): MapLayout {
    return (this.mapLayoutState ??= new MapLayout({
      session: () => this.session,
      selection: () => this.selection,
      mapCanvas: () => this.mapCanvas,
      zonesAllowed: () => this.zonesAllowed(),
      textAnchoredX: (id, from, to) => this.textNodes.textAnchoredX(id, from, to)
    }));
  }
  /** What the references on this map resolved to the last time they were read (memory only; never saved). */
  private refResolved = new Map<string, RefResolution>();
  private refLayerEl: HTMLElement | null = null;
  /** The drawn references that resolved (an unavailable or orphan one is not here): a relation line may end at one (V3.3 P4.4). */
  private readonly refEls = new Map<string, HTMLElement>();
  /** Every drawn reference card (loading, unavailable or resolved) with its parent card, and the connector line drawn to it (F01-x). */
  private readonly refCardEls = new Map<string, { el: HTMLElement; parentId: string }>();
  private readonly refConnectorEls = new Map<string, SVGPathElement>();
  private refResolveSeq = 0;
  private shareRefTitles = new Map<string, string | null>();
  private refResolveTimer: number | null = null;
  /** The anchor place mode: which image, where the crosshair is (0-1) and what to do when a spot is chosen. */
  private placing: { imageId: string; x: number; y: number; done: (at: { x: number; y: number }) => void } | null =
    null;
  private endPlacingListeners: (() => void) | null = null;
  /** The pick mode started from a topic's "Point on an image…": only an annotated image can be clicked; Esc or a click elsewhere leaves. */
  private picking: { topicId: string; kind: TopicRelationKind } | null = null;
  private endPickingListeners: (() => void) | null = null;
  /** Images that already got the "no note yet" reminder at their first anchor (memory only). */
  private noteReminded = new Set<string>();
  private anchorTipSeq = 0;
  /** A summary bracket being created: nothing is written until it has text, so Esc or an empty text leaves no trace (Critical Path). */
  private pendingSummary: { id: string; members: string[] } | null = null;
  private editingSummaryId: string | null = null;
  /** Detaches the open bracket editor without saving and returns its draft, so a repaint can reopen it. */
  private suspendSummaryEdit: (() => { id: string; value: string }) | null = null;
  private summaryEditDraft: { id: string; value: string } | null = null;
  /** The name being typed in place: the map title (id "") or a card title. It outlives a repaint. */
  private inlineName: {
    target: "map" | "card";
    id: string;
    draft: string;
    fresh: boolean;
    created: boolean;
    /** For a new topic: the history step that made it. Esc in its name field takes exactly this step back. */
    createdStep?: TransactionEntry;
    /** Where the caret goes on the next focus (a click in the text puts it there); cleared by typing. */
    caret?: number | null;
  } | null = null;
  /** The card summary being typed in place. `original` is what the card showed when the edit opened (blank for a placeholder). */
  private inlineSummary: { id: string; draft: string; original: string; caret?: number | null } | null = null;
  private suspendInlineSummary: (() => void) | null = null;
  private inlineSummaryInput: HTMLTextAreaElement | null = null;
  /** Ends the live in-place name field without saving (a repaint is about to replace it); the draft stays in `inlineName`. */
  private suspendInlineName: (() => void) | null = null;
  private inlineNameInput: HTMLInputElement | null = null;
  /** Ends the live name field as Enter (true) or Esc (false) would. */
  private finishInlineName: ((save: boolean) => void) | null = null;
  /**
   * Keys typed after a new topic is asked for but before its name field exists (the note and Map.md are written first):
   * the text goes into the field when it is built, Enter or Esc ends it once the add has landed (V3.3 B29).
   */
  private earlyName: { text: string; end: "save" | "cancel" | null } | null = null;
  /** Drops the links of every free text block to the removed cards, in the same map edit (decision #2); no `canvasItems` appears out of nothing. */
  private dropTextLinks(map: MapDocument, ids: Iterable<string>): void {
    if (!map.canvasItems?.length) return;
    const gone = new Set(ids);
    // Summary brackets lose these members (and go when empty or when their parent is removed) in the same edit, so one undo restores both.
    map.canvasItems = removeSummaryMembers(removeLinksTo(map.canvasItems, gone), gone);
    if (!map.canvasItems.length) delete map.canvasItems;
  }
  /** True when the branch root leaves a parent that grows in the way `target` grows (balanced: on the same side), so a batch move can carry that branch whole. */
  private growsLikeTarget(map: MapDocument, root: MapNode, target: MapNode): boolean {
    const way = branchDirectionResolver(
      map.nodes,
      layoutOf(map).direction,
      undefined,
      this.mapLayout.ringDirections(map)
    );
    const byId = new Map(map.nodes.map(node => [node.id, node]));
    const side = (child: MapNode, parent: MapNode | undefined) => (parent ? Math.sign(child.x - parent.x) : 0);
    const balanced = layoutOf(map).direction === "balanced";
    const targetSide = side(target, target.parentId ? byId.get(target.parentId) : undefined);
    const from = root.parentId ? byId.get(root.parentId) : undefined;
    const grows = way(target.id);
    if (!from || way(from.id) !== grows) return false;
    if (balanced) return targetSide !== 0 && side(root, from) === targetSide;
    // Any other layout: the branch root must also sit on the side the target grows (a branch hand-placed on the other side of its parent is laid out again).
    if (grows === "right") return root.x > from.x;
    if (grows === "left") return root.x < from.x;
    if (grows === "down") return root.y > from.y;
    if (grows === "up") return root.y < from.y;
    return true;
  }
  /** A branch became a top-level tree: it is laid out below the rest; a text block with followers inside it goes with it, as it would in Auto layout. */
  private arrangeTree(map: MapDocument, rootId: string, ids: Set<string>): void {
    const out = arrangeNewTreeWithRings(
      map.nodes,
      map.canvasItems ?? [],
      rootId,
      ids,
      this.mapLayout.cardHeightOf,
      layoutOf(map),
      this.mapLayout.textWidthOf
    );
    map.nodes = out.nodes;
    if (map.canvasItems) map.canvasItems = out.items;
  }
  /** While set, `fit` frames only these cards (a reply's ring), not the whole map. */
  private fitOnly: ReadonlySet<string> | undefined;
  /** Frames only `ids` (a reply's ring and what grew from it). */
  private fitCards(ids: ReadonlySet<string>): void {
    this.fitOnly = ids;
    try {
      this.fit();
    } finally {
      this.fitOnly = undefined;
    }
  }
  /** The map's child index while a paint draws its cards; null otherwise. */
  private paintBranchSize: ((id: string) => number) | null = null;
  /** The map's child lists for the paint in progress (the detail line counts a card's direct sub-topics). */
  private paintChildren: Map<string, MapNode[]> | null = null;
  /** The map's nodes by id and their depths while a paint draws its cards; null otherwise. */
  /** Which cards stand in an analysis tree, built once per paint; empty when the map has none. */
  private paintAnalysisRoles: ReadonlyMap<string, "root" | "member"> | null = null;
  private paintCardIndex: CardIndex | null = null;
  /** The book structure computed once for a whole paint (every card asks for its place); null outside a paint. */
  private paintBookStructure: { value: BookStructure | undefined } | null = null;
  /** The book's progress model for the paint in progress (built once, not once per card); null outside a paint. */
  private paintBookModel: { value: BookProgressModel | undefined } | null = null;
  /** The map node with this id: from the paint's index while a paint draws its cards, else a search of the map. */
  private mapNodeById(id: string | undefined): MapNode | undefined {
    if (id === undefined) return undefined;
    return this.paintCardIndex ? this.paintCardIndex.node(id) : this.map?.nodes.find(item => item.id === id);
  }
  /** Card measurements waiting for the paint to finish building every card; null outside a paint. */
  private pendingCardFits: Array<() => void> | null = null;
  private cardChecks = new Map<string, HTMLInputElement>();
  private mapFindState?: MapSearchControl;
  private get mapFind(): MapSearchControl {
    return (this.mapFindState ??= new MapSearchControl({
      contentEl: () => this.contentEl,
      plugin: () => this.plugin,
      map: () => this.map,
      closed: () => this.closed,
      blocked: () => !!this.presentation || this.notesLoading(),
      cardEls: () => this.mapCanvas.cardEls,
      notes: () => this.notes,
      announcer: () => this.mapCanvas.announcer,
      enqueue: work => this.enqueue(work),
      focusNode: node => this.focusNode(node, false),
      revealLayout: (map, open) => this.revealLayout(map, open),
      render: () => this.render(),
      mapWindowIsActive: () => this.mapCanvas.mapWindowIsActive(),
      cross: {
        locate: card => void this.locateCrossMapCard(card),
        cite: card => this.citeCrossMapCard(card),
        toChat: card => this.chatRequest.addCrossMapCardToChat(card)
      }
    }));
  }
  private openMapSearch(): void {
    this.mapFind.openMapSearch();
  }
  private holdMapSearch(): () => void {
    return this.mapFind.holdMapSearch();
  }
  private closeMapSearch(restoreFocus: boolean): void {
    this.mapFind.closeMapSearch(restoreFocus);
  }
  /** Where the cards stand with `open` unfolded for the search, on a copy of the map. */
  private revealLayout(map: MapDocument, open: Set<string>): Map<string, { x: number; y: number }> {
    const before = new Set(visibleNodes(map.nodes).map(node => node.id));
    return computeTidy(map, copy => {
      for (const node of copy.nodes) if (open.has(node.id)) node.collapsed = false;
      // The same placement as unfolding by hand: stored places stay, only what the revealed cards cover is pushed.
      if (!this.mapLayout.placesLocally(copy)) return this.mapLayout.arrangeAll(copy);
      const revealed = new Set(
        visibleNodes(copy.nodes)
          .map(node => node.id)
          .filter(id => !before.has(id))
      );
      if (!revealed.size) return;
      this.mapLayout.pushFrom(copy, revealed);
      if (cardsOverlapAny(copy.nodes, revealed, this.mapLayout.cardHeightOf, this.mapLayout.cardWidthOf))
        this.mapLayout.arrangeAll(copy);
    }).positions;
  }
  /** Presentation mode: null while not presenting. Lives in memory only; Map.md is never written by it. */
  private presentation: PresentationState | null = null;
  /** Focus mode: the header and the canvas controls are hidden, one exit button stays; Esc or that button ends it. */
  private focusMode = false;
  /** One branch shown alone (view-only): what to put back on leaving. Never written to Map.md. */
  private branchFocus: {
    id: string;
    viewport: { x: number; y: number; zoom: number };
    selection: SelectionSnapshot;
    scroll: { left: number; top: number };
  } | null = null;
  private presentationBarEl: HTMLElement | null = null;
  /** Lazy-loads card cover images; owned by this view, disconnected on every redraw and on close. */
  private coverObserver: IntersectionObserver | null = null;
  private coverGeneration = 0;
  private coverPending = new WeakSet<HTMLImageElement>();
  private selectionBarEl: HTMLElement | null = null;
  private hintEl: HTMLElement | null = null;
  /** The canvas corner (zoom controls) of the last render: the "added N cards" hint is drawn there. */
  private canvasControlsEl: HTMLElement | null = null;
  private statusBarObserver: ResizeObserver | null = null;
  private statusBarObserved: Element | null = null;
  /** While a card renders, its buttons stay out of the tab order until that card is focused. */
  private renderingCard = false;
  /** True only while a repaint opens a card title/summary field or hands focus back from one: the tool row must not pan the canvas then. */
  private keepCanvasOnFieldRestore = false;
  private onMapWindowFocus(): void {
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
  /** A menu of this view hid a moment ago (cleared on the next task): the Esc that closed it must not also clear the selection. */
  private menuClosedByKey = false;
  private closed = false;
  /** The map a state change is opening: a new tab's default map must not race it (see onOpen). */
  private requestedFile: string | null = null;
  private viewEpoch = 0;
  /** Whether `map` is a usable argument map: its arrangement is fixed by the flow, so the layout controls are off (like AIM's). */
  private argumentLive(map: MapDocument | null | undefined = this.map): boolean {
    return !!map && map.argumentMap !== undefined && readArgumentMap(map).kind === "usable";
  }
  private mapOpenEpoch = 0;
  /**
   * Set while opening a map reads its notes one by one: the cards are drawn from the map file alone, a card whose note is not
   * read yet shows grey bars, and nothing is written. null in every other moment (including the fast open that paints once).
   */
  private noteLoad: NoteLoadState | null = null;
  private notesLoading(): boolean {
    return !!this.noteLoad;
  }
  /** A card whose note is not read yet, or a note left at "running" by a closed Obsidian that nobody runs (recovery has not run yet). */
  private cardLoading(node: MapNode): boolean {
    if (!this.noteLoad) return false;
    const note = this.notes.get(node.id);
    return !note || (note.status === "running" && !this.plugin.isNoteTaskBusy(node.path));
  }
  /** The title shown before the note is read: first level-1 heading, else frontmatter title, else the file name (as the note's own title is chosen). */
  private preReadTitle(node: MapNode): string {
    const base = node.path.split("/").pop()?.replace(/\.md$/i, "") || node.path;
    try {
      const file = this.app.vault.getAbstractFileByPath(node.path);
      if (!(file instanceof TFile)) return base;
      const cache = this.app.metadataCache.getFileCache(file);
      const heading = cache?.headings?.find(item => item.level === 1)?.heading?.trim();
      const fmTitle: unknown = cache?.frontmatter?.title;
      return heading || (typeof fmTitle === "string" && fmTitle.trim() ? fmTitle.trim() : base);
    } catch {
      return base;
    }
  }
  /** Stops the loading state of `load` (or of whatever is current): its delayed frame and its next batch never run. */
  private endNoteLoad(load: unknown = this.noteLoad): void {
    const current = this.noteLoad;
    if (!current || current !== load) return;
    if (current.frameTimer !== null) window.clearTimeout(current.frameTimer);
    if (current.raf !== null) window.cancelAnimationFrame(current.raf);
    this.noteLoad = null;
    this.removeLoadStatus();
    // A plan waiting for Apply was greyed "notes still loading": redraw it now that they are loaded.
    this.chat?.refreshPlan();
  }
  private scheduleLoadBatch(load: NoteLoadState): void {
    if (load.raf !== null) return;
    load.raf = window.requestAnimationFrame(() => {
      load.raf = null;
      if (this.noteLoad !== load || !load.isCurrent() || !load.framed) return;
      // A drag keeps its card: the batch waits for the next frame, the drop repaints anyway.
      if (this.dragging) {
        this.scheduleLoadBatch(load);
        return;
      }
      this.rebuildLoadedCards(load);
    });
  }
  /**
   * Draws cards with the paint-wide lookups computed once (every card shows its branch size, its index, its analysis role, the
   * book's structure and model), then runs the size fits the cards asked for once they are all in place.
   */
  private drawCards(draw: (cut: ReturnType<VisualAgentMapView["cutIds"]>) => void): void {
    const map = this.map;
    const fits: Array<() => void> = [];
    this.renderingCard = true;
    this.paintChildren = map ? childIndex(map.nodes) : null;
    this.paintBranchSize = this.paintChildren ? branchSizeResolver(this.paintChildren) : null;
    this.paintCardIndex = map ? cardIndex(map.nodes) : null;
    this.paintAnalysisRoles = map ? analysisRoles(map.nodes) : null;
    this.mapLayout.paintRoots = this.mapLayout.rootsOf(map);
    this.paintBookStructure = { value: this.bookStructurePanel.bookStructureNow() };
    this.paintBookModel = { value: this.bookModel() };
    this.pendingCardFits = fits;
    try {
      const cut = this.cutIds();
      this.withPaintMarks(() => draw(cut));
    } finally {
      this.renderingCard = false;
      this.paintBranchSize = null;
      this.paintChildren = null;
      this.paintCardIndex = null;
      this.paintAnalysisRoles = null;
      this.mapLayout.paintRoots = null;
      this.paintBookStructure = null;
      this.paintBookModel = null;
      this.pendingCardFits = null;
    }
    for (const fit of fits) fit();
  }
  /** Redraws only the cards whose notes arrived since the last batch, in place, then the lines once. */
  private rebuildLoadedCards(load: NoteLoadState): void {
    const ids = [...load.pending];
    load.pending.clear();
    if (!this.map || !ids.length) return;
    const shown = new Map(this.canvasNodes().map(node => [node.id, node]));
    this.drawCards(cut => {
      for (const id of ids) {
        const node = shown.get(id),
          old = this.mapCanvas.cardEls.get(id);
        if (!node || !old?.isConnected) continue;
        const hadFocus = activeDocument.activeElement === old;
        this.renderNode(node, cut);
        const fresh = this.mapCanvas.cardEls.get(id);
        if (fresh && fresh !== old) {
          this.releaseCardCover(old);
          old.replaceWith(fresh);
          if (hadFocus) fresh.focus({ preventScroll: true });
        }
      }
    });
    this.drawEdges();
    // The rebuilt cards come with live buttons: lock them like the first frame's.
    this.lockWhileLoading();
  }
  /** Reading: only look and move (pan, zoom, drag a card, select) are left; every button but the map switcher and the zoom row is off. */
  private lockWhileLoading(): void {
    if (!this.noteLoad) return;
    const keep = [
      ".vam-map-chat",
      ".vam-map-title-button",
      ".vam-map-switch-button",
      ".vam-new-map",
      ".vam-zoom-controls",
      // A card's ⋯ opens while reading: every row that writes is greyed with the reason (decision #35).
      ".vam-card-tool-more"
    ].join(", ");
    const lock = (host: ParentNode | null | undefined): void => {
      for (const button of Array.from(host?.querySelectorAll?.<HTMLButtonElement>("button") ?? []))
        if (!button.closest?.(keep) || button.classList?.contains("vam-layout-button")) button.disabled = true;
    };
    lock(this.contentEl);
    this.contentEl.addClass?.("is-notes-loading");
    this.syncLoadStatus();
  }
  private loadStatusEl: HTMLElement | null = null;
  /** The small "N / M" line at the bottom left while notes are read and the cards are drawn; it is recreated after a repaint. */
  private syncLoadStatus(): void {
    const load = this.noteLoad;
    if (!load?.framed || this.closed) {
      this.removeLoadStatus();
      return;
    }
    let el = this.loadStatusEl;
    if (!el?.isConnected) {
      const host = this.contentEl.querySelector?.<HTMLElement>(".vam-canvas") ?? this.contentEl;
      el = host.createDiv({ cls: "vam-map-load-status" });
      el.setAttr("role", "status");
      this.loadStatusEl = el;
    }
    el.setText(t("ui.map_notes_loading_0_1", load.read, load.total));
    this.liftLoadStatus(el);
  }
  /** On a narrow canvas the zoom controls would cover the line: it then sits just above them (both stay at the canvas bottom otherwise). */
  private liftLoadStatus(el: HTMLElement): void {
    const zoom = this.contentEl.querySelector?.<HTMLElement>(".vam-zoom-controls");
    // Measured at the bottom, so a lifted line is put down first (else it would flip back and forth).
    el.removeClass?.("is-lifted");
    const own = el.getBoundingClientRect?.();
    const box = zoom?.getBoundingClientRect?.();
    const clash =
      !!own && !!box && own.left < box.right && own.right > box.left && own.top < box.bottom && own.bottom > box.top;
    el.toggleClass?.("is-lifted", clash);
    el.style?.setProperty?.("--vam-load-lift", clash ? `${Math.ceil(box.height) + 4}px` : "0px");
  }
  private removeLoadStatus(): void {
    this.loadStatusEl?.remove();
    this.loadStatusEl = null;
  }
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
    // Once, here: Obsidian pushes view.scope when the leaf becomes active, which can be before onOpen() finishes.
    this.installUndoScope();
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
   * {@link dropMapBackground}, abortMapChat and the map-change branch of the chat mount).
   */
  hasRunningWork(): boolean {
    if (this.mapChatConversation?.controller || this.mapChatConversation?.applying) return true;
    // The chat's preparing stage (before its controller exists) is stopped by a map change too.
    if (this.chat?.isBusy || this.chatPrepAbandon) return true;
    return this.hasRunningWorkBesideChatTurn();
  }
  /**
   * {@link hasRunningWork} without the chat turn itself: inside its own turn the chat always counts as running, so a chat
   * open_map asks this to know whether switching would stop anything else.
   */
  private hasRunningWorkBesideChatTurn(): boolean {
    if (this.chatImageFinder.isRunning()) return true;
    for (const task of this.plugin.topicRuns.syntheses(this).topics.values()) if (task.state === "running") return true;
    if (this.cardRuns.hasStarting() || this.mergeFlow.mergeDrafts.isRunning()) return true;
    if (this.reviewControl.structureReviewTask || this.outlineAi.task) return true;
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
        if (leaf?.view instanceof MarkdownView && leaf.view.file) this.lastMarkdownPath = leaf.view.file.path;
        this.drawWhenShown();
        this.chat?.refreshNote();
        this.syncStatusBarClearance();
      })
    );
    // A tab can be shown or hidden, or moved to another window, without the active leaf changing.
    this.registerEvent(
      workspace.on("layout-change", () => {
        this.syncReaderToggle();
        this.chat?.refreshNote();
        this.syncStatusBarClearance();
        this.drawWhenShown();
      })
    );
    // Collapsing or widening a side panel resizes the workspace, and it can hide the note that sat beside the map.
    this.registerEvent(
      workspace.on("resize", () => {
        this.chat?.refreshNote();
        this.syncReaderToggle();
        this.aiCards.makeRoom();
      })
    );
    // A deleted or renamed source note, folder or map changes what the data-sources button and panel say.
    const vault = this.app.vault;
    if (typeof vault?.on === "function") {
      this.registerEvent(vault.on("delete", () => this.mapSourcesControl?.refreshMapSourcesUi()));
      this.registerEvent(vault.on("rename", () => this.mapSourcesControl?.refreshMapSourcesUi()));
      // A reference shows what its original is now: any rename or delete, or a save of a file it was read from, reads it again.
      this.registerEvent(vault.on("delete", () => this.invalidateKnowledgeRefs()));
      this.registerEvent(vault.on("rename", () => this.invalidateKnowledgeRefs()));
      // An original put back (restore, undo of a delete, a sync) makes an unavailable reference usable again without reopening the map.
      this.registerEvent(
        vault.on("create", () => {
          if ([...this.refResolved.values()].some(item => !item.ok)) this.invalidateKnowledgeRefs();
        })
      );
      // A chapter note of the open picture book was saved: a review box in it may have been ticked.
      this.registerEvent(
        vault.on("modify", file => {
          this.invalidateKnowledgeRefs(file.path);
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
          if (card && node) this.paintCover(card, node.path);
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
    this.unsubscribeResearch = this.plugin.researchProgress?.subscribe(path => this.onResearchProgress(path)) ?? null;
    this.usageControl?.stop();
    this.usageControl = this.plugin.usage ? new UsageControl(this.plugin.usage, () => this.path) : null;
    this.usageControl?.start();
    const epoch = ++this.viewEpoch;
    this.mapOpenEpoch++;
    this.contentEl.addClass("vam-view");
    this.contentEl.tabIndex = 0;
    this.registerWorkspaceEvents();
    // Space-drag pans while selecting topics; typing a space in a field never arms it.
    this.registerDomEvent(this.contentEl.win ?? window, "keydown", event => {
      if (
        event.code === "Space" &&
        !(
          targetIs(event.target, HTMLElement) && event.target.closest("input, textarea, select, [contenteditable=true]")
        )
      )
        this.spaceHeld = true;
    });
    this.registerDomEvent(this.contentEl.win ?? window, "keyup", event => {
      if (event.code === "Space") {
        this.spaceHeld = false;
        this.onSpaceKeyUp();
      }
    });
    this.registerDomEvent(this.contentEl.win ?? window, "blur", () => this.onWindowBlur());
    this.registerDomEvent(this.contentEl.ownerDocument?.defaultView ?? window, "focus", () => this.onMapWindowFocus());
    // Copy and paste of branches: on the document, popout windows included (decision #29, evidence/clipboard-mime.md).
    this.mapClipboard.bindClipboard();
    // The listener belongs to the element (it goes away with it); a move to another window binds the new document.
    this.contentEl.onWindowMigrated?.(() => this.mapClipboard.bindClipboard());
    // Presentation keys are taken in the capture phase, before any card or tree key handler can see them.
    this.registerDomEvent(this.contentEl, "keydown", event => this.presentationKey(event), { capture: true });
    this.registerDomEvent(this.contentEl, "keydown", event => this.onMapKeydown(event));
    this.registerDomEvent(this.contentEl, "focusin", event => this.trackMapFocus(event.target));
    this.bindPressTracking(this.contentEl.ownerDocument ?? activeDocument);
    await this.plugin.ready;
    if (this.closed || this.viewEpoch !== epoch) return;
    if (!this.path && !this.mapOpenPending()) {
      if (!this.plugin.repo.workspaceExists()) this.render();
      else {
        const files = await this.plugin.repo.mapFiles();
        if (this.closed || this.viewEpoch !== epoch) return;
        if (files.length) {
          let defaultPath = files[0].path;
          for (const file of files) {
            let candidate: MapDocument;
            try {
              candidate = await this.plugin.repo.readMap(file.path);
            } catch {
              continue;
            }
            if (this.closed || this.viewEpoch !== epoch) return;
            if (this.mapOpenPending()) return;
            if (!candidate.aim) {
              defaultPath = file.path;
              break;
            }
          }
          if (this.mapOpenPending() || this.path) return;
          await this.openMap(defaultPath);
        } else this.render();
      }
    }
  }
  private onMapKeydown(event: KeyboardEvent): void {
    // Escape inside the chat window folds the window (the panel handles it); it never clears the map's selection.
    const target = event.target as HTMLElement | null;
    if (target?.closest("input, textarea, select, [contenteditable=true], .vam-map-chat")) return;
    if (this.onMapLetterKey(event)) return;
    // Something that already took this Esc (a menu, a dialog), or a menu still open, closes alone; only a bare Esc clears the selection.
    // A menu that this very key just closed is already gone from the page, so its hide is remembered for the rest of the key event.
    if (event.key === "Escape" && (event.defaultPrevented || this.contentEl.ownerDocument.querySelector(".menu")))
      return;
    if (event.key === "Escape" && this.menuClosedByKey) {
      // Still claimed: unhandled, Obsidian would activate a sidebar note with this same Esc and focus its editor.
      event.preventDefault();
      event.stopPropagation();
      return;
    }
    // A branch an outline reveal opened for the view (no search box) folds back first; with a search box Esc is the box's.
    if (event.key === "Escape" && !this.mapFind.mapSearch && this.mapFind.searchOpen) {
      event.preventDefault();
      event.stopPropagation();
      this.closeMapSearch(false);
      return;
    }
    if (event.key === "Escape" && this.branchFocus) {
      event.preventDefault();
      event.stopPropagation();
      this.exitBranchFocus();
      return;
    }
    if (event.key === "Escape" && this.focusMode) {
      event.preventDefault();
      event.stopPropagation();
      this.setFocusMode(false);
      return;
    }
    if (event.key === "Escape") {
      const anchor = this.mapCanvas.describeMapFocus(target);
      // A pending cut ends with this Esc as well; the selection is cleared exactly as before.
      if (sessionFor(this.plugin).cancelCut()) this.refreshCutMarks();
      this.applySelectionChange(this.selection.escape());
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
  /**
   * Mod+Z / Mod+Shift+Z while this view is the active pane, wherever focus is inside it. A text field keeps its own
   * undo (the handler passes the key through), and IME composition is never touched.
   */
  /**
   * Undo while a just-made card's name field still holds the default name: the field has nothing of its own to undo, so the
   * key takes the whole card away (one step). Returns true when it did.
   */
  private undoNewCardNow(target: unknown): boolean {
    const edit = this.inlineName;
    const field = (target as Element | null)?.closest?.(".vam-card-title-input");
    if (!field || edit?.target !== "card" || !edit.created || !this.history.canUndo) return false;
    if (edit.draft !== this.notes.get(edit.id)?.title) return false;
    this.suspendInlineName?.();
    this.inlineName = null;
    this.enqueue(() => this.travel(false));
    return true;
  }
  private installUndoScope(): void {
    const scope = new Scope(this.app.scope);
    const seen = new WeakSet<object>();
    const run =
      (redo: boolean) =>
      (event: KeyboardEvent): boolean => {
        if (!redo && !this.closed && !event.isComposing && this.undoNewCardNow(event.target)) return false;
        if (this.closed || event.isComposing || isEditableTarget(event.target)) return true;
        // A presentation is read-only: undo and redo are swallowed, not passed on to Obsidian.
        if (this.presentation) return false;
        // Some hosts match the shifted letter as "Z" as well as "z"; one key press undoes one step.
        if (seen.has(event)) return false;
        seen.add(event);
        this.enqueue(() => this.travel(redo));
        return false;
      };
    scope.register(["Mod"], "z", run(false));
    scope.register(["Mod", "Shift"], "z", run(true));
    scope.register(["Mod", "Shift"], "Z", run(true));
    // F2 renames the focused map card. Obsidian binds F2 to "Rename file" at the app scope, so the view scope (which is
    // matched first) claims it only while a card has focus and otherwise lets the default command run.
    scope.register([], "F2", (event: KeyboardEvent): boolean => {
      if (this.closed || event.isComposing || event.defaultPrevented) return true;
      if (this.presentation) return false;
      if (this.selection.state.multiSelectMode) return true;
      const active = this.contentEl.ownerDocument?.activeElement;
      const entry = active ? [...this.mapCanvas.cardEls.entries()].find(([, card]) => card === active) : undefined;
      const node = entry && this.map?.nodes.find(item => item.id === entry[0]);
      // The card action list's Rename (cardKeyAction); a card without a read note leaves F2 to Obsidian. While the notes
      // load it renames nothing yet still claims the key, so Obsidian does not rename the file (decision #35).
      const run = node && this.cardKeyAction("rename", node, event);
      if (run === undefined) return true;
      run?.();
      return false;
    });
    // Mod+Enter adds a subtopic and Shift+Enter a sibling of the focused card. Obsidian binds Mod+Enter to "open link in
    // new tab" and preventDefaults it at window capture before the card ever sees the key, so the view scope claims it
    // while a card has focus and otherwise lets the default command run.
    const cardKey =
      (sibling: boolean) =>
      (event: KeyboardEvent): boolean => {
        if (this.closed || event.isComposing || event.defaultPrevented) return true;
        if (this.presentation || this.notesLoading() || this.runAvailability.bookLock().structure) return false;
        if (this.selection.state.multiSelectMode) return true;
        const active = this.contentEl.ownerDocument?.activeElement;
        const entry = active ? [...this.mapCanvas.cardEls.entries()].find(([, card]) => card === active) : undefined;
        const node = entry && this.map?.nodes.find(item => item.id === entry[0]);
        // The card action list's Add subtopic / Add sibling (cardKeyAction); one that cannot run leaves the key alone.
        const run = node && this.cardKeyAction(sibling ? "add-sibling" : "add-child", node, event);
        if (!run) return true;
        run();
        return false;
      };
    scope.register(["Mod"], "Enter", cardKey(false));
    scope.register(["Shift"], "Enter", cardKey(true));
    // Mod+F opens the map search only while the keyboard is on the map itself; in an editor, the chat or any field it stays Obsidian's.
    scope.register(["Mod"], "f", (event: KeyboardEvent): boolean => this.mapFind.searchKey(event));
    // Mod+W closes the map tab, and a view's onClose cannot refuse: while the editor holds an unsaved draft the key asks
    // Save / Discard / Keep editing first (living-node.md section 3) and the tab stays. A handler bound to a concrete key
    // ends the search whatever it returns (Scope.handleKey), so the key would never reach Obsidian's "Close tab". This
    // catch-all (registered last, after the concrete keys) answers undefined for every other key, which passes it on. The
    // context holds Obsidian's normalized modifiers (Meta on macOS, Ctrl elsewhere), never "Mod".
    scope.register(null, null, (event: KeyboardEvent, context: KeymapContext) => {
      if (context.modifiers !== (Platform.isMacOS ? "Meta" : "Ctrl") || context.key?.toLowerCase() !== "w")
        return undefined;
      const open = this.aiCards.current;
      if (this.closed || event.isComposing || !open?.win.hasDraft()) return undefined;
      open.win.requestClose();
      return false;
    });
    this.scope = scope;
  }
  /**
   * Locate: the card of this map, or of another one, shown with the camera only (no layout, no collapse, no Map.md write). Another
   * map follows switchToMap: a tab that has it open shows it; while this tab has running work it opens in a new tab; else this tab.
   */
  async locateCrossMapCard(card: CorpusCard): Promise<void> {
    const here = this.map;
    if (!here || this.closed) return;
    try {
      let target: VisualAgentMapView | null | "this" = null;
      if (card.mapId === here.id) target = "this";
      else {
        const open = this.plugin.findMapLeaf(card.mapPath);
        if (open) {
          await this.plugin.showLeaf(open);
          target = open.view instanceof VisualAgentMapView ? open.view : null;
        } else if (this.hasRunningWork()) target = await this.plugin.openMapInNewTab(card.mapPath);
        else {
          await this.plugin.mutate(() => this.openMapInMutation(card.mapPath));
          target = !this.closed && this.path === card.mapPath ? "this" : null;
        }
      }
      if (!target || !(await (target === "this" ? this : target).revealPath(card.notePath)))
        new Notice(t("ui.map_search_locate_failed"));
    } catch (error) {
      errorNotice(error);
    }
  }
  /** Cite: a read-only reference to the card under the selected card (the root when none is selected), through the one addKnowledgeRef entry. */
  citeCrossMapCard(card: Pick<CorpusCard, "mapId" | "mapPath" | "nodeId">): void {
    const map = this.map;
    if (!map) return;
    const selected = this.selection.state.selected;
    const parentId =
      (selected && map.nodes.some(node => node.id === selected) ? selected : undefined) ??
      map.nodes.find(node => node.parentId === null)?.id;
    if (!parentId) {
      new Notice(t("ui.knowledge_ref_need_card"));
      return;
    }
    const target = { mapId: card.mapId, nodeId: card.nodeId, mapPath: card.mapPath };
    this.enqueue(() => this.addKnowledgeRef(target, parentId));
  }
  /** The topics a presentation visits: the reading order of what is drawn (folded branches are one stop, not their descendants). */
  /** The selection a presentation session keeps (the presentation state stores a plain array). */
  private stashSelection(): { selected: string | null; multiSelected: string[] } {
    const stash = this.selection.stash();
    return { selected: stash.selected, multiSelected: [...stash.multiSelected] };
  }
  private presentationOrder(): string[] {
    if (!this.map) return [];
    const shown = new Set(this.canvasNodes().map(node => node.id));
    const direction = layoutOf(this.map).direction;
    const vertical = ["down", "up"].includes(direction);
    return readingOrder(
      this.map.nodes.filter(node => shown.has(node.id)),
      {
        siblingAxis: vertical ? "x" : "y",
        // A balanced map reads its right half, then its left half: the picture book's order (bookReadingOrder).
        balanced: direction === "balanced",
        textNodes: treeTextNodes(
          this.map.canvasItems ?? [],
          this.map.nodes.map(node => node.id)
        ).attached.flatMap(text =>
          text.parentId !== undefined && shown.has(text.parentId) && this.mapCanvas.textEls.has(text.id)
            ? [{ id: text.id, parentId: text.parentId, x: text.x, y: text.y }]
            : []
        )
      }
    );
  }
  /** The start button is on only when there is something to show and the map is not in select mode. */
  private canPresent(): boolean {
    return (
      !!this.map &&
      !this.closed &&
      !this.notesLoading() &&
      !this.selection.state.multiSelectMode &&
      this.canvasNodes().length > 0
    );
  }
  private startPresentation(): void {
    if (this.presentation || !this.map || !this.canPresent()) return;
    const order = this.presentationOrder();
    const first = startingId(order, this.selection.state.selected);
    if (first === null) return;
    const active = (this.contentEl.ownerDocument?.activeElement ?? null) as HTMLElement | null;
    const card = active
      ? [...this.mapCanvas.cardEls.entries()].find(([, el]) => el === active || el.contains(active))
      : undefined;
    this.closeMapSearch(false);
    // The small window closes (a task it started keeps running and tells its result by Notice).
    this.closeTopicChatWindow();
    this.clearHoverTimer();
    this.hoverCard?.remove();
    this.hoverCard = null;
    this.presentation = {
      order,
      currentId: first,
      viewport: { ...this.map.viewport },
      ...this.stashSelection(),
      returnNodeId: card ? card[0] : null,
      returnEl: card ? null : active
    };
    this.applyPresentationMarks(true);
    // A waiting plan cannot be applied while the map is presented: its Apply greys and says why.
    this.chat?.refreshPlan();
  }
  /** One key of a presentation. Everything it does is in memory: the camera follows, nothing is saved. */
  private stepPresentation(action: PresentationAction): void {
    const session = this.presentation;
    if (!session) return;
    if (action === "exit") {
      this.exitPresentation(true);
      return;
    }
    if (action === "block") return;
    const move = moveInOrder(session.order, session.currentId, action);
    if (!move) return;
    if (move.kind === "edge") {
      this.mapCanvas.announcer?.setText(t(move.edge === "first" ? "ui.presentation_first" : "ui.presentation_last"));
      return;
    }
    session.currentId = move.id;
    this.applyPresentationMarks(true);
  }
  /** Capture-phase keydown: a presentation takes its keys and the read-only ones, and nothing reaches the cards. */
  private presentationKey(event: KeyboardEvent): void {
    if (!this.presentation || this.closed) return;
    const target = event.target as HTMLElement | null;
    const inBar = !!target?.closest?.(".vam-presentation-bar");
    if (!inBar && target && (isEditableTarget(target) || target.closest?.(".vam-map-chat"))) return;
    // On the bar's own button Enter and Space click it.
    if (inBar && (event.key === "Enter" || event.key === " ")) return;
    const action = classifyPresentationKey(event);
    if (!action) return;
    event.preventDefault();
    event.stopPropagation();
    this.stepPresentation(action);
  }
  /**
   * Called at the end of every paint and after each step: re-reads the order (a repaint may have removed the current
   * topic), marks the current card, draws the bar, centres the card and keeps DOM focus on it.
   * `announce` speaks the position; a plain repaint speaks only when the topic changed under it.
   */
  private applyPresentationMarks(announce = false): void {
    const session = this.presentation;
    if (!session || !this.map) return;
    const order = this.presentationOrder();
    const currentId = reconcileCurrent(session.order, order, session.currentId);
    if (currentId === null) {
      this.exitPresentation(this.mapCanvas.cardEls.size > 0);
      return;
    }
    if (currentId !== session.currentId) announce = true;
    session.order = order;
    session.currentId = currentId;
    this.contentEl.dataset.presenting = "true";
    if (this.mapCanvas.stageEl) this.mapCanvas.stageEl.dataset.presenting = "true";
    for (const [id, card] of this.mapCanvas.cardEls) card.toggleClass("is-presenting", id === currentId);
    for (const [id, el] of this.mapCanvas.textEls) el.toggleClass("is-presenting", id === currentId);
    this.presentationBarEl?.remove();
    this.presentationBarEl = null;
    const overlay = this.contentEl.querySelector?.<HTMLElement>(".vam-canvas-overlay");
    const index = order.indexOf(currentId);
    if (overlay) {
      const bar = overlay.createDiv({ cls: "vam-presentation-bar", attr: { role: "group" } });
      bar.createSpan({ cls: "vam-presentation-count", text: t("ui.presentation_count_0_1", index + 1, order.length) });
      const exit = bar.createEl("button", {
        cls: "vam-presentation-exit",
        text: t("ui.presentation_exit"),
        attr: { type: "button" }
      });
      exit.addEventListener("click", event => {
        event.stopPropagation();
        this.exitPresentation(true);
      });
      this.presentationBarEl = bar;
    }
    const target = this.map.nodes.find(node => node.id === currentId);
    if (target) this.focusNode(target, false);
    const textStop = (this.map.canvasItems ?? []).find(
      (item): item is TextItem => item.kind === "text" && item.id === currentId
    );
    if (textStop) {
      this.focusNode(
        {
          id: textStop.id,
          path: "",
          parentId: textStop.parentId ?? null,
          x: textStop.x,
          y: textStop.y,
          collapsed: false
        },
        false
      );
      const el = this.mapCanvas.textEls.get(currentId);
      const active = this.contentEl.ownerDocument?.activeElement ?? null;
      if (el && (announce || !active || !this.contentEl.contains(active)) && active !== el)
        el.focus({ preventScroll: true });
      if (announce)
        this.mapCanvas.announcer?.setText(
          t(
            "ui.presentation_position_0_1_2",
            index + 1,
            order.length,
            t("ui.text_node_label", textStop.text.slice(0, 60))
          )
        );
      return;
    }
    const card = this.mapCanvas.cardEls.get(currentId);
    const active = this.contentEl.ownerDocument?.activeElement ?? null;
    const lost = !active || active === this.contentEl || !this.contentEl.contains(active);
    if (card && (announce || lost) && active !== card) card.focus({ preventScroll: true });
    const title = this.notes.get(currentId)?.title ?? "";
    // A write-back can rename the current card under the presentation: read the new title, once.
    if (session.spokenTitle !== undefined && session.spokenTitle !== title) announce = true;
    session.spokenTitle = title;
    if (announce)
      this.mapCanvas.announcer?.setText(t("ui.presentation_position_0_1_2", index + 1, order.length, title));
  }
  /**
   * Leaves the presentation. `restore` puts back the viewport (in memory, never saved), the selection and the focus;
   * switching maps or closing the view passes false because nothing of the old map is worth restoring.
   */
  private exitPresentation(restore = true): void {
    const session = this.presentation;
    if (!session) return;
    this.presentation = null;
    delete this.contentEl.dataset.presenting;
    if (this.mapCanvas.stageEl) delete this.mapCanvas.stageEl.dataset.presenting;
    this.presentationBarEl?.remove();
    this.presentationBarEl = null;
    for (const card of this.mapCanvas.cardEls.values()) card.toggleClass("is-presenting", false);
    this.chat?.refreshPlan();
    if (!restore || this.closed || !this.map) return;
    const ids = new Set(this.map.nodes.map(node => node.id));
    const previous = this.selection.state.selected,
      touched = [...this.selection.state.multiSelected];
    this.selection.restore(session, ids);
    const restored = this.selection.state;
    this.commitSelection(previous, restored.selected, [...touched, ...restored.multiSelected]);
    if (!this.map) return;
    this.map.viewport = { ...session.viewport };
    this.transform();
    const card = session.returnNodeId ? this.mapCanvas.cardEls.get(session.returnNodeId) : undefined;
    const back =
      card ?? (session.returnEl?.isConnected && this.contentEl.contains(session.returnEl) ? session.returnEl : null);
    (back ?? this.contentEl).focus({ preventScroll: true });
    this.mapCanvas.announcer?.setText(t("ui.presentation_exited"));
  }
  /**
   * A name field in place of a title. Enter or leaving the field saves, Esc drops what was typed; Enter while an input method is
   * composing only picks the text. A repaint suspends it (`suspendInlineName`) and the same field is built again from the draft.
   * `done` gets the typed text, or null for Esc.
   */
  private createInlineNameInput(
    parent: HTMLElement,
    cls: string,
    label: string,
    done: (value: string | null) => void
  ): HTMLInputElement {
    const state = this.inlineName!;
    const input = parent.createEl("input", {
      cls,
      attr: { type: "text", dir: "auto", ...(label ? { "aria-label": label } : {}) }
    });
    input.value = state.draft;
    let live = true;
    const release = (): void => {
      live = false;
      this.suspendInlineName = null;
      this.finishInlineName = null;
    };
    this.suspendInlineName = () => {
      if (!live) return;
      state.draft = input.value;
      release();
    };
    const finish = (save: boolean): void => {
      if (!live) return;
      const value = input.value;
      release();
      this.inlineName = null;
      this.inlineNameInput = null;
      done(save ? value : null);
    };
    this.finishInlineName = finish;
    if (state.created && this.earlyName) {
      if (this.earlyName.text) {
        input.value = state.draft = this.earlyName.text;
        state.fresh = false;
        state.caret = undefined;
      }
      // From here on the keys go to the field itself.
      this.earlyName = null;
    }
    input.addEventListener("input", () => {
      state.draft = input.value;
      state.fresh = false;
      state.caret = undefined;
    });
    // Placing the caret by hand also ends "select everything on focus"; a repaint must not undo the click.
    input.addEventListener("mousedown", () => {
      state.fresh = false;
    });
    input.addEventListener("keydown", event => {
      // The field owns its keys: shortcuts, arrows and Delete must not reach the canvas.
      event.stopPropagation();
      if (event.isComposing) return;
      if (event.key === "Enter") {
        event.preventDefault();
        finish(true);
      } else if (event.key === "Escape") {
        event.preventDefault();
        finish(false);
      }
    });
    input.addEventListener("blur", () => finish(true));
    this.inlineNameInput = input;
    return input;
  }
  /** B28-x: how long a name field may stay without focus or without being visible before it is closed like a blur. 300 ms covers the two focus calls of an add plus a repaint, yet is short enough that the next "+" click is not felt as dead. */
  private static readonly INLINE_NAME_FOCUS_GRACE_MS = 300;
  private inlineNameGuardTimer: number | null = null;
  /** Checked once, a grace period after the field is shown (never per frame): a field that is hidden or never got focus would keep `inlineName.created` set and block every later add. */
  private guardInlineNameFocus(input: HTMLInputElement): void {
    if (this.inlineNameGuardTimer !== null) window.clearTimeout(this.inlineNameGuardTimer);
    this.inlineNameGuardTimer = window.setTimeout(() => {
      this.inlineNameGuardTimer = null;
      if (this.closed || this.inlineNameInput !== input || !this.inlineName) return;
      const active = input.ownerDocument?.activeElement;
      const unfocused = active !== undefined && active !== input;
      const hidden = !input.isConnected || input.checkVisibility?.({ visibilityProperty: true }) === false;
      if (unfocused || hidden) this.finishInlineName?.(true);
    }, VisualAgentMapView.INLINE_NAME_FOCUS_GRACE_MS);
  }
  /** After a repaint: the live name field takes focus (all text selected the first time, so typing replaces the default). */
  private focusInlineName(): void {
    const input = this.inlineNameInput;
    if (!input || !input.isConnected || !this.inlineName) return;
    this.guardInlineNameFocus(input);
    this.mapCanvas.restoringFocus = true;
    this.keepCanvasOnFieldRestore = true;
    try {
      input.focus({ preventScroll: true });
      // `fresh` lasts until the user types or clicks in the field: a repaint or the second focus after addNode
      // must not collapse the selection to the caret (F21).
      if (this.inlineName.fresh) input.select?.();
      else {
        const at = Math.min(this.inlineName.caret ?? input.value.length, input.value.length);
        input.setSelectionRange?.(at, at);
      }
    } finally {
      this.mapCanvas.restoringFocus = false;
      this.keepCanvasOnFieldRestore = false;
    }
  }
  /** After a repaint: the live summary field takes focus with the caret where the click was (or at the end). */
  private focusInlineSummary(): void {
    const area = this.inlineSummaryInput;
    if (!area || !area.isConnected || !this.inlineSummary) return;
    this.mapCanvas.restoringFocus = true;
    this.keepCanvasOnFieldRestore = true;
    try {
      area.focus({ preventScroll: true });
      const at = Math.min(this.inlineSummary.caret ?? area.value.length, area.value.length);
      area.setSelectionRange?.(at, at);
      this.growSummaryInput(area);
    } finally {
      this.mapCanvas.restoringFocus = false;
      this.keepCanvasOnFieldRestore = false;
    }
  }
  private growSummaryInput(area: HTMLTextAreaElement): void {
    area.setCssProps({ "--vam-summary-height": "auto" });
    area.setCssProps({ "--vam-summary-height": `${area.scrollHeight}px` });
  }
  /** Shows only `id` and its branch (by its own collapsed flags). Viewport, selection and scroll come back on leaving; nothing is written. */
  enterBranchFocus(id: string): boolean {
    if (!this.map || this.closed || this.presentation || !this.map.nodes.some(node => node.id === id)) return false;
    const branch = new Set([id, ...descendants(this.map.nodes, id)]);
    const saved = this.branchFocus;
    this.branchFocus = {
      id,
      viewport: saved?.viewport ?? { ...this.map.viewport },
      selection: saved?.selection ?? this.selection.stash(),
      scroll: saved?.scroll ?? {
        left: this.mapCanvas.viewportEl?.scrollLeft ?? 0,
        top: this.mapCanvas.viewportEl?.scrollTop ?? 0
      }
    };
    this.selection.restore(this.branchFocus.selection, branch);
    this.render();
    this.fitCards(branch);
    // From the command palette the keyboard is left on the page body, where the map's Esc is not heard: give it to the map.
    this.restoreMapFocusSoon(id);
    return true;
  }
  exitBranchFocus(): boolean {
    const saved = this.branchFocus;
    if (!saved || !this.map) return false;
    this.branchFocus = null;
    this.map.viewport = { ...saved.viewport };
    this.selection.restore(saved.selection, new Set(this.map.nodes.map(node => node.id)));
    this.render();
    this.mapCanvas.viewportEl?.scrollTo?.(saved.scroll.left, saved.scroll.top);
    return true;
  }
  /** The bar over the canvas while one branch is shown alone. */
  private renderBranchFocusBar(parent: HTMLElement): void {
    const focus = this.branchFocus;
    if (!focus) return;
    const node = this.mapNodeById(focus.id);
    if (!node) {
      this.branchFocus = null;
      return;
    }
    const names: string[] = [];
    const seen = new Set<string>();
    for (
      let item: MapNode | undefined = node;
      item && !seen.has(item.id);
      item = this.mapNodeById(item.parentId ?? "")
    ) {
      seen.add(item.id);
      names.unshift(this.notes.get(item.id)?.title ?? item.id);
    }
    const bar = parent.createDiv("vam-branch-focus");
    bar.createSpan({ cls: "vam-branch-focus-label", text: t("ui.branch_focus_label", names.join(" › ")) });
    this.button(bar, t("ui.exit_branch_focus"), () => this.exitBranchFocus());
    bar.createSpan({ cls: "vam-branch-focus-key", text: "Esc" });
  }
  private setFocusMode(on: boolean): void {
    if (this.focusMode === on) return;
    this.focusMode = on;
    this.render();
  }
  /** The map title becomes a field; Enter saves, Esc leaves the name as it was. */
  private startMapTitleEdit(): void {
    if (!this.map || this.inlineName || this.presentation) return;
    this.inlineName = { target: "map", id: "", draft: this.map.title, fresh: true, created: false };
    this.render();
  }
  /**
   * Names an edit field for assistive tech without `aria-label`: Obsidian turns every aria-label into a hover tooltip, and
   * on a field sitting right over the key hint it would cover the hint. A hidden label element carries the same text.
   */
  private nameEditField(card: HTMLElement, field: HTMLElement, id: string, label: string): void {
    const text = card.createSpan({ cls: "vam-sr-only", text: label });
    text.id = id;
    field.setAttr("aria-labelledby", id);
  }
  /** Esc in a new topic's name field: the step that made the topic is undone (as Undo would), so nothing is left behind. */
  private discardNewTopic(step: TransactionEntry, parentId: string | null): void {
    // The keyboard goes back to the parent card, so the next key (F2, arrows) still has somewhere to land.
    const handBackFocus = (): void => {
      if (!parentId) return;
      this.mapCanvas.focusNodeId = parentId;
      this.keepCanvasOnFieldRestore = true; // the repaint that hands focus back must not pan (consumed by render)
    };
    if (this.history.undoEntry !== step) {
      // Something else was recorded since the topic was made: it stays (no silent undo of another change).
      handBackFocus();
      this.render();
      return;
    }
    this.enqueue(async () => {
      await this.travel(false);
      // A conflict window may have come up instead of the undo: then the topic stays as it was.
      if (this.history.redoEntry !== step) return;
      // Undo parks the new note in Unassigned; the cancelled topic leaves no note behind, and redo must not bring it back.
      this.history.dropRedo();
      for (const path of step.createdParkPaths?.() ?? []) {
        const file = this.app.vault.getAbstractFileByPath(path);
        if (file instanceof TFile) await this.app.fileManager.trashFile(file);
      }
      handBackFocus();
      this.render();
    });
  }
  /** Draws the card title's field in place of the title text. */
  private paintCardNameEdit(card: HTMLElement, node: MapNode, note: Note): HTMLInputElement {
    const edit = this.inlineName;
    const input = this.createInlineNameInput(card, "vam-card-title-input", "", value => {
      // Esc on a topic that this field's own add just made: the add is cancelled, so no card and no note are left.
      if (value === null && edit?.created && edit.createdStep) {
        this.discardNewTopic(edit.createdStep, node.parentId ?? null);
        return;
      }
      // A new topic left with a blank name (Enter or leaving, V3.3 P1.3) is cancelled the same way: no card, no note.
      if (value !== null && !value.trim() && edit?.created && edit.createdStep) {
        this.discardNewTopic(edit.createdStep, node.parentId ?? null);
        return;
      }
      // A title that would break the note is refused, not rewritten: the field stays open with the typed text and says why.
      const problem = titleProblemText(value ?? "");
      if (problem) {
        this.inlineName = {
          target: "card",
          id: node.id,
          draft: value ?? "",
          fresh: false,
          created: edit?.created ?? false,
          createdStep: edit?.createdStep,
          caret: null
        };
        new Notice(problem);
        this.renderAfterRelease();
        return;
      }
      const name = (value ?? "").trim();
      if (!name || name === note.title) this.renderAfterRelease();
      else
        this.enqueue(async () => {
          await this.mapWrite.noteChange(node, { title: name });
        });
    });
    this.nameEditField(card, input, `vam-edit-label-${node.id}`, t("ui.rename_topic"));
    return input;
  }
  /** True while a card's title or summary may be typed in place: not presenting, not picking cards, not in a live AIM run. */
  private cardTextEditable(): boolean {
    return !this.closed && !this.notesLoading() && !this.presentation && !this.selection.state.multiSelectMode;
  }
  /** The caret offset inside `el`'s text at a screen point, or null when the browser cannot say. */
  private caretOffsetAt(el: Element, x: number, y: number): number | null {
    const doc = el.ownerDocument as
      | (Document & {
          caretPositionFromPoint?: (x: number, y: number) => { offsetNode: Node; offset: number } | null;
        })
      | null;
    if (!doc || !Number.isFinite(x) || !Number.isFinite(y)) return null;
    try {
      const position = doc.caretPositionFromPoint?.(x, y);
      const node = position?.offsetNode;
      const offset = position?.offset ?? 0;
      if (!node || !el.contains(node)) return null;
      const measure = doc.createRange();
      measure.selectNodeContents(el);
      measure.setEnd(node, offset);
      return measure.toString().length;
    } catch {
      return null;
    }
  }
  /** The card title becomes a field in place (F2, a click on the title, the command). Enter or leaving saves, Esc cancels. */
  private startCardTitleEdit(node: MapNode, at: { caret?: number | null; select?: boolean } = {}): void {
    const note = this.notes.get(node.id);
    if (!note || !this.cardTextEditable() || this.inlineName) return;
    // The field opens where the user is looking: a click's held tool-row pan must not move it away.
    this.clickPan?.stop();
    this.suspendInlineSummary?.();
    this.inlineSummary = null;
    this.inlineName = {
      target: "card",
      id: node.id,
      draft: note.title,
      fresh: !!at.select,
      created: false,
      caret: at.caret ?? null
    };
    this.render();
  }
  /** A pointer button is down (set from the document in onOpen): a repaint now would replace the pressed control before its click. */
  private pointerHeld = false;
  private renderWhenReleased = false;
  /** Repaints now, or, while a button is down, once the click that press makes is over (the pressed control must survive until then). */
  private renderAfterRelease(): void {
    if (this.pointerHeld) this.renderWhenReleased = true;
    else this.render();
  }
  /** Follows the pointer button on the document (capture) so a repaint can wait for the click that a press makes. */
  private bindPressTracking(pressDoc: Document): void {
    this.registerDomEvent(pressDoc, "pointerdown", () => this.onPointerPress(true), { capture: true });
    for (const name of ["pointerup", "pointercancel"] as const)
      this.registerDomEvent(pressDoc, name, () => this.onPointerPress(false), { capture: true });
  }
  private onPointerPress(down: boolean): void {
    this.pointerHeld = down;
    if (down || !this.renderWhenReleased) return;
    this.renderWhenReleased = false;
    window.setTimeout(() => {
      if (!this.closed && !this.pointerHeld) this.render();
    }, 0);
  }
  /** The card summary becomes a multi-line field in place, showing the whole text. Enter or leaving saves. */
  private startCardSummaryEdit(node: MapNode, caret: number | null = null): void {
    const note = this.notes.get(node.id);
    if (!note || !this.cardTextEditable() || this.inlineSummary || this.inlineName) return;
    this.clickPan?.stop();
    const original = isPlaceholder(note.summary) ? "" : note.summary;
    this.inlineSummary = { id: node.id, draft: original, original, caret };
    this.render();
  }
  /** Draws the card summary's field in place of the summary text. */
  private paintCardSummaryEdit(card: HTMLElement, node: MapNode): HTMLTextAreaElement {
    const state = this.inlineSummary!;
    const area = card.createEl("textarea", {
      cls: "vam-card-summary-input",
      attr: { dir: "auto", rows: "1" }
    });
    this.nameEditField(card, area, `vam-edit-label-${node.id}`, t("ui.card_edit_summary_label"));
    area.value = state.draft;
    let live = true;
    const release = (): void => {
      live = false;
      this.suspendInlineSummary = null;
    };
    this.suspendInlineSummary = () => {
      if (!live) return;
      state.draft = area.value;
      release();
    };
    const finish = (save: boolean, keepFocus = false): void => {
      if (!live) return;
      const value = area.value.trim();
      release();
      this.inlineSummary = null;
      this.inlineSummaryInput = null;
      // Enter or Esc hands the keyboard back to the card (leaving by click or Tab goes where the user went).
      if (keepFocus) {
        this.mapCanvas.focusNodeId = node.id;
        this.keepCanvasOnFieldRestore = true; // the repaint that hands focus back must not pan (consumed by render)
      }
      if (!save || value === state.original.trim()) this.renderAfterRelease();
      else
        this.enqueue(async () => {
          await this.mapWrite.noteChange(node, { summary: value });
        });
    };
    area.addEventListener("input", () => {
      state.draft = area.value;
      state.caret = undefined;
      this.growSummaryInput(area);
    });
    area.addEventListener("keydown", event => {
      // The field owns its keys: shortcuts, arrows and Delete must not reach the canvas.
      event.stopPropagation();
      if (event.isComposing) return;
      if (event.key === "Enter" && !event.shiftKey) {
        event.preventDefault();
        finish(true, true);
      } else if (event.key === "Escape") {
        event.preventDefault();
        finish(false, true);
      }
    });
    area.addEventListener("blur", () => finish(true));
    this.inlineSummaryInput = area;
    return area;
  }
  /**
   * A plain click on a card (no drag, no modifier): a click on the summary text turns it into a field. The title is not
   * edited by a click (a click selects the card); double-click, Enter or F2 edits it.
   * The point is checked against the boxes because enableDrag captures the pointer, so the target is often the card.
   * The add-summary line (faint, shown while the card is selected) only counts when the card was already selected
   * before this press. Returns true when an editor opened.
   */
  private openCardTextEditor(
    point: { target: EventTarget | null; clientX: number; clientY: number },
    card: HTMLElement,
    node: MapNode,
    wasSelected: boolean
  ): boolean {
    if (!this.cardTextEditable() || !this.notes.has(node.id)) return false;
    const target = point.target as Element | null;
    if (target?.closest?.("button, input, textarea")) return false;
    const hit = (el: HTMLElement | null): boolean => {
      if (!el || !el.isConnected) return false;
      if (target === el || el.contains?.(target)) return true;
      if (!Number.isFinite(point.clientX) || !Number.isFinite(point.clientY)) return false;
      const box = el.getBoundingClientRect();
      return (
        point.clientX >= box.left &&
        point.clientX <= box.right &&
        point.clientY >= box.top &&
        point.clientY <= box.bottom
      );
    };
    // Looked up now, not when the card was drawn: a refresh can swap the summary line for the add-summary line.
    const summary = card.querySelector<HTMLElement>(".vam-card-summary.is-inline-editable");
    const add = wasSelected ? card.querySelector<HTMLElement>(".vam-card-summary-add") : null;
    if (summary && hit(summary)) {
      this.startCardSummaryEdit(node, this.caretOffsetAt(summary, point.clientX, point.clientY));
    } else if (add && hit(add)) {
      this.startCardSummaryEdit(node, 0);
    } else return false;
    // Opening a card's text is choosing that card: the editor's repaint can hand focus back to a picture (which selects it
    // again), so the picture ends here, after the repaint.
    this.chatPicture.clearChatImage();
    return true;
  }
  async onClose(): Promise<void> {
    this.closed = true;
    this.bookStartModal?.close();
    this.bookStartModal = null;
    this.chapterReview.drop();
    this.chatTurn.chatSourceCache = null;
    this.unsyncedPaths = null;
    this.closeTopicChatWindow();
    this.closeAiCardPopover();
    this.styleOpen?.pop.close();
    this.treePicker?.pop.close();
    this.batchColorPop?.close(false);
    this.topicChatRequest.topicChatSessions.clear();
    if (this.plugin.repo.isDisposed()) this.topicChatRequest.topicChatRecords?.dispose();
    else this.topicChatRequest.topicChatRecords?.close();
    this.closeMapSearch(false);
    this.exitPresentation(false);
    this.stopResearchAll();
    this.leaveTreeProof();
    this.stopPlanning();
    this.clickPan?.stop();
    this.branchFocus = null;
    // A run-all batch stops with its view: nothing it has in flight is written afterwards.
    this.livingRun.leavePromptBatches();
    this.dropCanvasInteractionModes();
    this.suspendSummaryEdit?.();
    this.pendingSummary = null;
    this.summaryEditDraft = null;
    this.releaseCovers();
    this.mapClipboard.unbindClipboard?.();
    this.mapClipboard.unbindClipboard = null;
    this.statusBarObserver?.disconnect();
    this.statusBarObserver = null;
    this.toolPlacementObserver?.disconnect();
    this.toolPlacementObserver = null;
    this.toolPlacementObserved = [];
    this.statusBarObserved = null;
    this.renderAfterDrag = false;
    this.mapCanvas.announcer?.remove();
    this.mapCanvas.announcer = null;
    this.researchStageClock.announcedStages.clear();
    this.unsubscribeResearch?.();
    this.unsubscribeResearch = null;
    this.usageControl?.stop();
    this.usageControl = null;
    this.researchStageClock.stop();
    if (this.researchRenderTimer !== null) window.clearTimeout(this.researchRenderTimer);
    this.researchRenderTimer = null;
    this.bookBar.bookAuthoring.clear();
    this.hoverResearch = null;
    this.plugin.releaseOutline(this);
    // The conversation is memory-only (DATA_CONTRACTS): tell the user before it is dropped, unless it was saved as a note
    // or the conversation record has it (switch on, file written, no failed write).
    if (this.chat?.hasUnsavedTurns && !this.chatLog.saved()) new Notice(t("ui.map_chat_unsaved_on_close"));
    this.chatLog.end("aborted", { reason: "view_closed" });
    this.chatLog.close();
    this.chatControl.abortMapChat();
    this.chat?.dispose();
    this.mapSourcesControl?.dispose();
    this.plugin.topicRuns.dropSyntheses(this);
    this.mergeFlow.mergeDrafts.stopAll();
    this.mergeFlow.mergeFailureNotice?.hide();
    this.dropMapBackground();
    this.viewEpoch++;
    this.mapOpenEpoch++;
    this.endNoteLoad();
    this.cancelPendingRefresh();
    if (this.hoverTimer !== null) window.clearTimeout(this.hoverTimer);
    if (this.inlineNameGuardTimer !== null) window.clearTimeout(this.inlineNameGuardTimer);
    this.inlineNameGuardTimer = null;
    this.hoverCard?.remove();
    this.dragCleanup?.();
    this.anchorDragCancel?.(false);
    // Closing the map's view stops its picture-book run (resumable); the run's calls cannot outlive the view that drives them.
    if (this.path) void this.plugin.bookPipelineRuns?.stop(this.path);
    if (this.viewportTimer !== null) await this.flushPendingViewport();
  }
  async refreshFromPlugin(): Promise<void> {
    await this.mapWrite.hydrate();
    // A language change: the chat window's fixed words are set again (the panel itself is kept, with its draft and messages).
    this.chat?.relabel();
    this.aiCards.current?.win.relabel();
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
  private firstCardId(): string | undefined {
    for (const id of this.mapCanvas.cardEls.keys()) return id;
    return undefined;
  }
  /** Focus moved inside the map: remember the control, so a dialog or menu that closes onto a removed opener can send it back. */
  private trackMapFocus(target: EventTarget | null): void {
    const anchor = this.mapCanvas.describeMapFocus(target as Element | null);
    if (anchor) this.mapCanvas.lastMapFocus = anchor;
  }
  /** After a dialog or menu closed: Obsidian puts focus back on the opener, which a repaint may have removed. Checked twice, as the host restores late. */
  private restoreMapFocusSoon(fallbackNodeId?: string): void {
    const run = (): void => this.mapCanvas.restoreMapFocus(this.mapCanvas.lastMapFocus, fallbackNodeId);
    window.setTimeout(run, 0);
    window.setTimeout(run, 120);
  }
  /** Opens a dialog from the map; when it closes, focus returns to the map if the repaint it caused removed its opener. */
  private openMapModal<M extends Modal>(modal: M): M {
    const hostOnClose = (modal as { onClose?: () => void }).onClose;
    modal.onClose = (): void => {
      hostOnClose?.call(modal);
      this.restoreMapFocusSoon();
    };
    modal.open();
    return modal;
  }
  /** Every menu this view opens: Esc that closes it must not also clear the selection, and focus returns to the map. */
  private newMenu(nodeId?: string): Menu {
    const menu = new Menu();
    this.restoreFocusOnMenuHide(menu, nodeId);
    return menu;
  }
  /** A menu that lists topic types is drawn by Obsidian, not the system: a native menu shows no icons, and the shapes are the point. */
  private drawInDom(menu: Menu): void {
    (menu as Partial<Pick<Menu, "setUseNativeMenu">>).setUseNativeMenu?.(false);
  }
  private restoreFocusOnMenuHide(menu: Menu, nodeId?: string): void {
    (menu as unknown as { onHide?: (callback: () => void) => void }).onHide?.(() => {
      this.menuClosedByKey = true;
      window.setTimeout(() => (this.menuClosedByKey = false), 0);
      this.restoreMapFocusSoon(nodeId);
    });
  }
  syncOutline(): void {
    this.plugin.syncOutline(this.map, this.notes, this);
  }
  /** Another view changed a note by AI: this view's undo steps no longer match it. */
  clearUndoHistory(): void {
    this.history.clear();
  }
  /** The path of the map this view shows ("" before one is open). */
  get mapPath(): string {
    return this.path;
  }
  /** An AI run settled: reload and redraw once the queue is free. */
  reloadAfterAiRun(): void {
    this.enqueue(async () => {
      await this.mapWrite.hydrate();
      this.render();
    });
  }
  private enqueue(work: () => Promise<void>): void {
    void this.plugin.mutate(work).catch(() => {});
  }
  /** Captures this open of a map, not a mutable map object that can be refreshed in place. */
  private aiCardsState?: AiCardEditor;
  /** The AI card setup window (ai-card-editor.ts). */
  private get aiCards(): AiCardEditor {
    return (this.aiCardsState ??= new AiCardEditor({
      view: this,
      plugin: this.plugin,
      session: this.session,
      cardEl: id => this.mapCanvas.cardEls.get(id),
      closed: () => this.closed,
      hidden: () => this.mapCanvas.hiddenTab(),
      captureSession: () => this.captureMapSession(),
      transaction: () => this.mapWrite.beginMapTransaction(),
      refresh: () => this.mapWrite.refreshAfterSavedChange(),
      createCard: (parent, name, afterTextId, living) =>
        this.createNode(parent, name, true, true, "topic", false, {}, afterTextId, living),
      language: (map, note) => cardOutputLanguage(map, this.plugin.settings.language, note.title),
      mapSources: signal => this.readLivingMapSourceReport(signal),
      recordCommit: (path, before, after) => this.livingRun.recordLivingCommit(path, before, after),
      restoreFocus: id => this.restoreMapFocusSoon(id),
      chatReposition: () => this.topicChatRequest.topicChatOpen?.win.reposition()
    }));
  }
  /** Keep editing in the center; the right-hand leaf is for reading only. */
  private openAiCardPopover(node: MapNode | null, parent: MapNode | null = null, afterTextId?: string): void {
    if (
      aiCardsHidden() ||
      this.closed ||
      !this.map ||
      this.notesLoading() ||
      this.presentation ||
      this.runAvailability.bookLock().ai
    )
      return;
    if (node ? this.runAvailability.aiLockReason("write", [node.id]) : false) {
      new Notice(t("ui.ai_locked_notice"));
      return;
    }
    this.aiCards.open(node, parent, afterTextId);
  }
  private closeAiCardPopover(): void {
    this.aiCards.close();
  }
  private outlineAiState?: OutlineAiDraft;
  /** The AI outlines of the open map: the import window's run and the quick outline (outline-ai-draft.ts). */
  private get outlineAi(): OutlineAiDraft {
    return (this.outlineAiState ??= new OutlineAiDraft({
      plugin: this.plugin,
      session: this.session,
      closed: () => this.closed,
      captureSession: () => this.captureBackgroundSession(),
      render: () => this.render(),
      openImport: (prefill, summaries) => this.openOutlineImport(prefill, summaries),
      lockedParent: (id, note) => !!this.runAvailability.aiLockReason("addChild", [id], new Map([[id, note]])),
      usageMapField: () => this.usageMapField(),
      contentLanguage: (settings, request) => outputLanguageForMap(this.map, settings.language, request.topic),
      withSources: (request, signal, extra) => this.withOutlineSources(request, signal, extra),
      modelFor: (note, path, runOnce) => this.modelFor(note, path, runOnce),
      place: node => this.outlinePlace(node),
      importOutline: request => this.importOutline(request)
    }));
  }
  /** The import window's AI outline generator (OutlineAiDraft). */
  private outlineGenerator(initialTopic?: string, prefill?: OutlineDraftPrefill): OutlineGenerator {
    return this.outlineAi.outlineGenerator(initialTopic, prefill);
  }
  private captureMapSession(): () => boolean {
    const path = this.path,
      epoch = this.mapOpenEpoch;
    return () => !this.closed && this.path === path && this.mapOpenEpoch === epoch && !!this.map;
  }
  /** A queued gesture must still belong to the map where the user made it when it reaches the mutation queue. */
  private enqueueMapSession(work: () => Promise<void>, isCurrent = this.captureMapSession()): void {
    this.enqueue(async () => {
      if (isCurrent()) await work();
    });
  }
  /**
   * A card dropped while notes are still being read is written after the read (the queue holds it). By then the view may be
   * closed or showing another map, and the card is not where the drop saw it: the write is dropped, never applied to the wrong map.
   */
  private enqueueDrop(work: () => Promise<void>): void {
    if (!this.notesLoading()) {
      this.enqueue(work);
      return;
    }
    this.enqueueMapSession(work);
  }
  private captureViewSession(): () => boolean {
    const path = this.path;
    const viewEpoch = this.viewEpoch;
    const mapOpenEpoch = this.mapOpenEpoch;
    return () =>
      !this.closed && this.path === path && this.viewEpoch === viewEpoch && this.mapOpenEpoch === mapOpenEpoch;
  }

  /** Logical background session; a reload of the same map does not replace it. */
  private captureBackgroundSession(): () => boolean {
    const epoch = this.backgroundEpoch,
      id = this.map?.id;
    return () => !this.closed && this.backgroundEpoch === epoch && this.map?.id === id;
  }
  /** A rename or move keeps the open map's background work: the view-owned tasks follow the new path. */
  private followTaskPaths(next: string): void {
    this.outlineAi.followPath(next);
    if (this.reviewControl.structureReviewTask) this.reviewControl.structureReviewTask.mapPath = next;
  }
  /** Background AI work that belongs to the open map, not accepted plugin-owned topic runs. */
  private dropMapBackground(): void {
    this.backgroundEpoch++;
    this.chatHighlight.clearChatHighlight();
    const review = this.reviewControl.structureReviewTask;
    const reviewWindow = this.reviewControl.structureReviewWindow;
    const proposalsWindow = this.reviewControl.treeProposalsWindow;
    this.reviewControl.structureReviewTask = null;
    this.reviewControl.structureReviewWindow = null;
    this.reviewControl.treeProposalsWindow = null;
    const starting = this.cardRuns.takeStarting();
    this.outlineAi.drop();
    for (const controller of starting) controller.abort();
    review?.controller.abort();
    reviewWindow?.close();
    proposalsWindow?.close();
    this.reviewControl.highlightStructure([]);
  }
  async openMap(path: string): Promise<void> {
    await this.plugin.mutate(() => this.openMapInMutation(path));
  }
  private async openMapInMutation(path: string): Promise<void> {
    const viewEpoch = this.viewEpoch,
      openEpoch = ++this.mapOpenEpoch;
    const isCurrent = () => !this.closed && this.viewEpoch === viewEpoch && this.mapOpenEpoch === openEpoch;
    if (!isCurrent()) return;
    if (path !== this.path) {
      this.closeAiCardPopover();
      this.treePicker?.pop.close();
      this.livingRun.leavePromptBatches();
      // Another map on this screen ends the old map's picture-book run, as closing the view does.
      if (this.path) void this.plugin.bookPipelineRuns?.stop(this.path);
      // 全部研究 and a plan still being made stop with it.
      this.stopResearchAll();
      this.leaveTreeProof();
      this.stopPlanning();
      this.closeMapSearch(false);
      this.exitPresentation(false);
      this.branchFocus = null;
    }
    if (this.viewportTimer !== null) {
      await this.flushPendingViewport();
      if (!isCurrent()) return;
    }
    if (path !== this.path) {
      this.cameraWhenShown = null;
      this.mapSourcesControl.mapSourcesOpen = false;
    }
    let map = await this.plugin.repo.readMap(path);
    if (!isCurrent()) return;
    // A usable argument map whose cards are still stacked (the flow placed them) is arranged once, here, with no provider call.
    const argumentOnOpen = map.argumentMap === undefined ? null : readArgumentMap(map);
    const arranged =
      argumentOnOpen?.kind === "usable" ? arrangeUnarrangedArgumentMap(map.nodes, argumentOnOpen.data) : null;
    if (arranged) {
      map.nodes = arranged;
      await this.plugin.repo.saveMap(path, map);
      if (!isCurrent()) return;
    }
    // Another map, or the first one this window shows: the cards are drawn before the notes are read (a slow disk or a busy
    // machine can take a second per note). Opening the map already on screen keeps its cards until the read ends, as before.
    const progressive = map.nodes.length > 0 && (this.path !== path || this.paintCount === 0);
    if (this.path !== path) this.plugin.closeStaleDetails();
    if (this.path !== path) this.dropMapBackground();
    if (this.path !== path) {
      this.mergeFlow.dropFailedMergeDraft();
      this.chapterReview.drop();
      this.bookStructurePanel.dropBookOwnerLength();
      this.cancelPendingRefresh();
      this.dropCanvasInteractionModes();
      this.hiddenAnchors.clear();
    }
    this.session.open(path, map);
    this.selection.exitMultiSelect("openMap");
    this.history.clear();
    this.restoreCrossProxies();
    this.endNoteLoad();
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
      this.noteLoad = state;
      // A fast read paints once, as it always did; the cards come early only when the wait is long enough to notice.
      state.frameTimer = window.setTimeout(() => {
        state.frameTimer = null;
        if (this.noteLoad !== state || !isCurrent()) return;
        state.framed = true;
        this.render();
      }, NOTE_LOAD_FRAME_DELAY_MS);
    }
    try {
      await this.mapWrite.hydrate(
        isCurrent,
        load
          ? (index, note) => {
              if (this.noteLoad !== load || !isCurrent()) return;
              const node = map.nodes[index];
              if (note && node) this.notes.set(node.id, note);
              load.read++;
              if (load.framed) this.syncLoadStatus();
              if (note && node && load.framed) {
                load.pending.add(node.id);
                this.scheduleLoadBatch(load);
              }
            }
          : undefined
      );
      if (!isCurrent()) return;
      await this.recoverInterruptedNotes(isCurrent);
      if (!isCurrent()) return;
      await this.recoverArgumentRun(isCurrent);
      if (!isCurrent()) return;
      this.endNoteLoad(load);
      this.render();
      void this.chapterReview.reconcile(path, isCurrent);
      this.app.workspace.requestSaveLayout();
    } catch (error) {
      // A read that fails half way must not leave the map looking half read.
      if (load && this.noteLoad === load && isCurrent()) {
        this.endNoteLoad(load);
        this.render();
      }
      throw error;
    } finally {
      this.endNoteLoad(load);
    }
  }
  /**
   * A note still at `status: running` that no task in this plugin instance owns was left by a reload or a closed Obsidian:
   * mark it as an error so the card stops saying "AI running". Runs inside the mutation queue, so it does not queue again.
   */
  private async recoverInterruptedNotes(isCurrent: () => boolean): Promise<void> {
    if (!this.map) return;
    const message = t("ui.ai_task_interrupted_by_reload");
    for (const node of [...this.map.nodes]) {
      if (!isCurrent()) return;
      const note = this.notes.get(node.id);
      if (note?.status !== "running" || this.plugin.isNoteTaskBusy(node.path)) continue;
      try {
        await this.plugin.repo.markInterruptedRun(node.path, message, () => !this.plugin.isNoteTaskBusy(node.path));
        if (!isCurrent()) return;
        const fresh = await this.plugin.repo.readNote(node.path, this.map ?? undefined);
        if (!isCurrent()) return;
        this.notes.set(node.id, fresh);
      } catch (error) {
        console.warn("Visual Agent Map interrupted run", error);
      }
    }
  }
  /**
   * A hypothesis-research run left `running` by a reload has no owner: it is paused in this same mutation (items back to pending, no
   * provider call), like an interrupted note. A map without the `argumentMap` key never reaches the write.
   */
  private async recoverArgumentRun(isCurrent: () => boolean): Promise<void> {
    const map = this.map;
    if (!map || map.argumentMap === undefined) return;
    const read = readArgumentMap(map);
    if (read.kind !== "usable" || read.data.run.status !== "running" || this.plugin.argumentRuns.isRunning(this.path))
      return;
    try {
      const updated = await this.plugin.repo.updateMap(this.path, doc => {
        const current = readArgumentMap(doc);
        if (current.kind !== "usable" || current.data.run.status !== "running") return;
        try {
          doc.argumentMap = applyPause(current.data, "interrupted");
        } catch (error) {
          if (!(error instanceof GateError)) throw error; // a finished run is left as it is
        }
      });
      if (isCurrent() && this.map === map) map.argumentMap = updated.argumentMap;
    } catch (error) {
      console.warn("Visual Agent Map argument run recovery", error);
    }
  }
  /** The repair and edit-templates links beside a dialog's model and template fields. */
  private fieldLinks(): FieldLinks {
    return {
      repair: model => this.plugin.repairConnection(model),
      styles: this.stylePicker()
    };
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
      captureSession: () => this.captureBackgroundSession(),
      usageMapField: () => this.usageMapField(),
      writeNewBranches: (before, create, placeTree) =>
        this.writeNewBranches(before, null, copies => create(copies), undefined, placeTree),
      contentLanguage: (map, goal) => outputLanguageForMap(map, this.plugin.settings.language, goal),
      cardHeightOf: () => this.mapLayout.cardHeightOf,
      openInNewTab: async path => (await this.plugin.openMapInNewTab(path))?.path === path,
      render: () => this.render(),
      focusNode: node => this.focusNode(node, false)
    }));
  }
  openAnalysisBuild(): void {
    this.analysisTree.open();
  }
  /** Adds an outline to the open map: under the selected topic, else as a new tree. A new map starts from + New mind map. */
  openOutlineImport(prefill?: OutlineDraftPrefill, summaries?: ReadonlyMap<string, string[]>): void {
    const target = prefill ? this.reopenedImportTarget(prefill.inputs) : this.outlineImportTarget();
    if (target.map !== "editable") {
      new Notice(t("ui.outline_import_placement_no_map"));
      return;
    }
    const placement = prefill ? prefill.inputs.placement : target.selected ? "under" : "tree";
    const session = this.captureBackgroundSession();
    this.openMapModal(
      new OutlineImportModal(
        this.app,
        request => {
          if (!session()) return Promise.reject(new Error(t("ui.outline_import_placement_no_map")));
          return this.importOutline(
            summaries?.size ? { ...request, nodes: applyOutlineSummaries(request.nodes, summaries) } : request
          );
        },
        this.runAvailability.modelChoices(),
        target,
        placement,
        this.outlineGenerator(prefill ? prefill.inputs.topic : target.selected?.title, prefill),
        this.fieldLinks(),
        parentId => this.outlineModelLabel(parentId),
        this.plugin.settings.autoShortResearch === true
      )
    );
  }
  /**
   * What the outline window's default model entry means at a position: new topics under a topic with a manual upper
   * topic follow that model, everything else follows the current model.
   */
  private async outlineModelLabel(parentId: string | null): Promise<string> {
    const parent = parentId ? this.map?.nodes.find(node => node.id === parentId) : undefined;
    const tree = this.plugin.treeModelChoice();
    const resolved = parent
      ? await this.plugin.repo.resolveTopicModel(parent.path, this.map ?? undefined, undefined, tree)
      : { ...tree, origin: "current" as const };
    return t(
      resolved.origin === "override" ? "ui.follow_parent_topic_0" : "ui.follow_current_model_0",
      this.plugin.modelLabel(resolved.model)
    );
  }
  /** The import target a reopened window keeps: its selected topic while that topic is still on the map. */
  private reopenedImportTarget(inputs: OutlineDraftInputs): OutlineImportTarget {
    const current = this.outlineImportTarget();
    const selected = inputs.target.selected;
    if (current.map !== "editable" || !selected) return current;
    const node = this.map?.nodes.find(item => item.id === selected.id);
    return node
      ? { map: "editable", selected: { id: node.id, title: this.notes.get(node.id)?.title ?? node.path } }
      : { map: "editable" };
  }
  /** The status bars for background AI work on the open map: structure review and AI outline generation. */
  /** Which button of the progress bar was pressed last, on which map: the focus waits for the other button to appear (see keepArgumentBarFocus). */
  private argumentBarPressed: { path: string; action: "stop" | "resume" } | null = null;
  /**
   * The hypothesis research progress bar, derived on every paint from the saved run state and whether this session drives the run
   * (nothing else is stored). A map without a usable argument key gets no element at all. Only fixed words and counts the program
   * computes are shown, never text from the model.
   */
  private renderArgumentRunBar(parent: HTMLElement): void {
    const map = this.map;
    if (!map || map.argumentMap === undefined) return;
    const read = readArgumentMap(map);
    if (read.kind !== "usable") return;
    const path = this.path;
    const view = describeArgumentProgress(read.data, this.plugin.argumentRuns.isRunning(path), t);
    const bar = parent.createDiv({
      cls: "vam-argument-bar",
      attr: {
        role: "region",
        "aria-label": t("ui.argument_bar_label"),
        "data-state": view.tone,
        tabindex: "-1"
      }
    });
    const status = bar.createSpan({
      cls: "vam-argument-bar-status",
      attr: { role: "status", "aria-live": "polite" }
    });
    status.createEl("b", { text: view.title });
    if (view.detail) status.createSpan({ text: view.detail });
    if (view.count) bar.createSpan({ cls: "vam-argument-bar-count", text: view.count });
    bar.createSpan({ cls: "vam-argument-bar-spacer" });
    if (view.action === "stop") {
      const stop = bar.createEl("button", { text: t("ui.argument_bar_stop"), attr: { type: "button" } });
      stop.addEventListener("click", () => {
        stop.disabled = true;
        this.argumentBarPressed = { path, action: "stop" };
        void this.plugin.argumentRuns.stop(path);
      });
    } else if (view.action === "resume" && argumentEnabled(this.plugin)) {
      const resume = bar.createEl("button", {
        text: t("ui.argument_bar_resume"),
        cls: "mod-cta",
        attr: { type: "button" }
      });
      resume.addEventListener("click", () => {
        this.argumentBarPressed = { path, action: "resume" };
        requestArgumentResume(this.plugin, path, resume, () => (this.argumentBarPressed = null));
      });
    }
    this.argumentBarShown = view.action;
    // A press on another map is forgotten; the focus itself is moved by keepArgumentBarFocus, which sees where it was before the repaint.
    if (this.argumentBarPressed && this.argumentBarPressed.path !== path) this.argumentBarPressed = null;
  }
  /** The action the last painted bar offered, so the focus code can tell when a pressed button has been swapped for the other one. */
  private argumentBarShown: "stop" | "resume" | null = null;
  /**
   * Call before a repaint; call the returned function after it. The repaint empties the content, so the focus is read before it:
   * - it was on the bar (or on the pressed button that fell to the page): it goes to the new bar's button, else to the bar;
   * - it is parked on the page after a press and the bar now offers the other button: it goes to that button;
   * - it was anywhere else: it is left alone, and the pending press is forgotten.
   */
  private keepArgumentBarFocus(): () => void {
    const doc = this.contentEl?.ownerDocument;
    const active = doc?.activeElement ?? null;
    const bar = this.contentEl?.querySelector?.<HTMLElement>(".vam-argument-bar");
    const inBar = !!bar && !!active && !!bar.contains?.(active);
    const onPage = !active || active === doc?.body || active.isConnected === false;
    if (this.argumentBarPressed && (this.argumentBarPressed.path !== this.path || (!inBar && !onPage)))
      this.argumentBarPressed = null;
    const pressed = this.argumentBarPressed;
    if (!inBar && !pressed) return () => {};
    return () => {
      const next = this.contentEl?.querySelector?.<HTMLElement>(".vam-argument-bar");
      if (!next) return;
      const swapped = !!pressed && this.argumentBarShown !== pressed.action;
      if (swapped && this.argumentBarPressed === pressed) this.argumentBarPressed = null;
      if (inBar || swapped) (next.querySelector?.<HTMLElement>("button") ?? next).focus();
    };
  }
  private renderBackgroundBars(parent: HTMLElement): void {
    const review = this.reviewControl.structureReviewTask;
    if (review && review.mapPath === this.path) {
      const running = review.state === "running";
      const count = review.result?.suggestions.length ?? 0;
      renderBackgroundStatus(parent, {
        title: t(review.scopeId ? "ui.structure_review_branch" : "ui.structure_review_map"),
        value: running
          ? t("ui.structure_review_running")
          : review.state === "done"
            ? t("ui.structure_review_ready_0", count)
            : (review.message ?? ""),
        running,
        ...(running ? { onStop: () => this.reviewControl.stopStructureReview(review) } : {}),
        ...(review.state === "done" && review.result
          ? {
              review: {
                label: t("ui.structure_review_view_0", count),
                open: () => this.reviewControl.reopenStructureReview(review)
              }
            }
          : {}),
        onDismiss: () => {
          if (this.closed || this.reviewControl.structureReviewTask !== review || review.mapPath !== this.path) return;
          this.reviewControl.structureReviewTask = null;
          this.render();
        }
      });
    }
    const proposals = this.reviewControl.treeProposalsOfMap().length;
    if (proposals)
      renderBackgroundStatus(parent, {
        title: t("ui.tree_proposals_bar_0", proposals),
        value: "",
        running: false,
        review: { label: t("ui.tree_proposals_view"), open: () => this.reviewControl.openTreeProposals() }
      });
    this.outlineAi.renderBar(parent);
    this.titleSuggest.renderBar(parent);
    const merge = this.mergeFlow.mergeDrafts.tasks.get(this.path);
    if (merge) {
      const names = merge.sources.map(source => this.notes.get(source.id)?.title ?? source.path);
      renderBackgroundStatus(parent, {
        title: t("ui.merge_bar_title"),
        value: names.join(t("ui.list_separator")),
        running: true,
        ...(merge.state === "running"
          ? {
              onStop: () => this.mergeFlow.mergeDrafts.stop(merge),
              stopLabel: t("ui.merge_stop"),
              detail: bar =>
                this.researchStageClock.renderTaskProgress(
                  bar,
                  parent,
                  this.noteRecord.taskProgressKey("merge", merge.mapPath)
                )
            }
          : {})
      });
    }
  }
  /** Where the card sits, for an expansion: the titles above it, the titles beside it and the map's final question (none of them when empty). */
  private outlinePlace(node: MapNode): { path?: string[]; siblings?: string[]; finalQuestion?: string } {
    const nodes = this.map?.nodes ?? [];
    const titleOf = (item: MapNode): string => this.notes.get(item.id)?.title ?? "";
    const path = this.ancestorChain(node).map(titleOf).filter(Boolean);
    const siblings = nodes
      .filter(item => item.parentId === node.parentId && item.id !== node.id)
      .map(titleOf)
      .filter(Boolean);
    const asked =
      this.map?.bookPipeline === undefined
        ? nodes.find(item => item.parentId === null && item.id !== node.id && this.isFinalQuestionId(item.id))
        : undefined;
    const note = asked
      ? this.notes.get(asked.id)
      : this.map?.bookPipeline === undefined
        ? this.imagePurposeAbove(node)
        : undefined;
    return {
      ...(path.length ? { path } : {}),
      ...(siblings.length ? { siblings } : {}),
      ...(note ? { finalQuestion: `${note.title}: ${note.prompt}` } : {})
    };
  }
  private treeProposalBlocked(proposal: TreeProposal): boolean {
    const { targetId } = proposal;
    switch (proposal.kind) {
      case "move":
        return !!this.runAvailability.aiLockReason("move", [targetId], undefined, { to: proposal.newParentId ?? null });
      case "merge": {
        const ids = [targetId, proposal.mergeIntoId ?? ""];
        const eligible = mergeEligibility({
          ids,
          nodes: this.map?.nodes ?? [],
          hasNote: () => true,
          busy: () => false
        });
        return !eligible.ok || !!this.runAvailability.mergeLockReason(ids, eligible.targetId);
      }
      default:
        return !!this.runAvailability.aiLockReason("addChild", [targetId]);
    }
  }
  /** Why a structure suggestion may not be applied (AI lock), or null: what it adds, moves or removes, and where. */
  private structureLockReason(suggestion: StructureSuggestion, fresh?: ReadonlyMap<string, Note>): AiLockReason | null {
    switch (suggestion.kind) {
      case "strengthen":
        return this.runAvailability.aiLockReason("addChild", [suggestion.targetId], fresh);
      case "move":
        return this.runAvailability.aiLockReason("move", [suggestion.targetId], fresh, {
          to: suggestion.newParentId ?? null
        });
      case "reduce":
        return this.runAvailability.aiLockReason("remove", [suggestion.targetId], fresh);
      default:
        return (
          this.runAvailability.aiLockReason("remove", [suggestion.targetId], fresh) ??
          (suggestion.mergeIntoId
            ? this.runAvailability.aiLockReason("addChild", [suggestion.mergeIntoId], fresh)
            : null)
        );
    }
  }
  /** Moves one topic and its branch under a new parent, in one undo step. */
  private async moveTopic(node: MapNode, parent: MapNode): Promise<void> {
    if (!this.runAvailability.mergeUnlocked([node.id, parent.id])) return;
    await this.mapWrite.mapChange(map => {
      if (!canParent(map.nodes, node.id, parent.id)) throw new Error(t("ui.circular_links_are_not_allowed"));
      // The siblings first take the order on screen, so the moved topic's place among them in the map's order is what is seen.
      map.nodes = this.mapLayout.onScreenSiblingOrder(map);
      const moving = map.nodes.find(item => item.id === node.id)!;
      const oldParentId = moving.parentId;
      moving.parentId = parent.id;
      // A move is explicit: the topic no longer follows a text block (moving it onto its own topic makes it a direct child).
      delete moving.afterTextId;
      map.nodes.find(item => item.id === parent.id)!.collapsed = false;
      // The order is decided before the layout: the topic comes last among the new parent's direct children (text-follower
      // groups and every other card keep their places), the place the arrangement gives it below them.
      map.nodes = this.moveLastAmongSiblings(map.nodes, parent.id, node.id);
      const movedIds = new Set([node.id, ...descendants(map.nodes, node.id)]);
      this.closeGapAt(map, oldParentId, parent.id, movedIds);
      this.mapLayout.arrangeBranch(map, parent.id, movedIds, undefined);
    });
  }
  /** `id` placed after the other direct children of `parentId` (not text followers) in the map's order; the rest keep their places. */
  private moveLastAmongSiblings(nodes: MapNode[], parentId: string, id: string): MapNode[] {
    const kids = nodes.filter(item => item.parentId === parentId && !item.afterTextId).map(item => item.id);
    return orderSiblings(nodes, parentId, [...kids.filter(kid => kid !== id), id]);
  }
  /**
   * A card left `oldParentId`: that branch is laid out again so the place it left closes up. Only that branch moves; the rest of
   * the map, and a branch the card moved within, stay as they are. Nothing when there was no parent, the parent still is the
   * parent, or its branch is folded. `moved` (the card that left and its own branch) still sits where it was, so it must not
   * count as an obstacle: left in, the old children are pushed below it and the hole only gets bigger.
   */
  private closeGapAt(
    map: MapDocument,
    oldParentId: string | null,
    newParentId: string,
    moved: ReadonlySet<string>
  ): void {
    if (!oldParentId || oldParentId === newParentId) return;
    const old = map.nodes.find(item => item.id === oldParentId);
    if (!old || old.collapsed) return;
    const stayers = new Set([...descendants(map.nodes, oldParentId)].filter(id => !moved.has(id)));
    const rest: MapDocument = { ...map, nodes: map.nodes.filter(item => !moved.has(item.id)) };
    this.mapLayout.arrangeBranch(rest, oldParentId, stayers, undefined);
    const placed = new Map(rest.nodes.map(item => [item.id, item]));
    map.nodes = map.nodes.map(item => placed.get(item.id) ?? item);
    if (rest.canvasItems) map.canvasItems = rest.canvasItems;
  }
  /**
   * move_topic with `beforeId`: the card goes under `parent` (or stays there) right in front of `before`, in one undoable Map.md
   * change. The children of `parent` change places in the map's order, which every arrangement follows; then the branch is
   * laid out again in that order. A first-level topic of a timeline map is laid out as a dragged one is: the whole map again.
   * False (nothing written) when `before` is no longer a child of `parent` on the map being edited.
   */
  private async chatMoveBefore(node: MapNode, parent: MapNode, before: MapNode): Promise<boolean> {
    if (!this.runAvailability.mergeUnlocked([node.id, parent.id])) return false;
    const box = { placed: false };
    await this.mapWrite.mapChange(map => {
      const moving = map.nodes.find(item => item.id === node.id);
      const target = map.nodes.find(item => item.id === parent.id);
      const next = map.nodes.find(item => item.id === before.id);
      if (
        !moving ||
        !target ||
        next?.parentId !== parent.id ||
        next.afterTextId ||
        !canParent(map.nodes, node.id, parent.id)
      )
        return;
      // The children of the new parent first take the order on screen (what the model was told), so the reorder keeps what was seen.
      map.nodes = this.mapLayout.onScreenSiblingOrder(map);
      const oldParentId = map.nodes.find(item => item.id === node.id)?.parentId ?? null;
      moving.parentId = parent.id;
      delete moving.afterTextId;
      target.collapsed = false;
      map.nodes = reorderSiblings(map.nodes, parent.id, node.id, before.id);
      box.placed = true;
      this.closeGapAt(map, oldParentId, parent.id, new Set([node.id, ...descendants(map.nodes, node.id)]));
      if (!map.aim && layoutOf(map).direction === "timeline" && !target.parentId) this.mapLayout.arrangeAll(map);
      else this.mapLayout.arrangeBranch(map, parent.id, new Set(descendants(map.nodes, parent.id)), undefined);
    });
    return box.placed;
  }
  /**
   * reorder_topics: the listed children of `parent` take the given order among their siblings, in one undoable Map.md change,
   * then the branch is laid out again in that order (a first-level topic of a timeline map: the whole map, as a drag does).
   * Nothing is written when they already are in that order.
   */
  private async chatReorderChildren(parent: MapNode, ids: string[]): Promise<void> {
    await this.mapWrite.mapChange(map => {
      // The children first take the order on screen (what the model was told), so the reorder keeps what was seen.
      const aligned = this.mapLayout.onScreenSiblingOrder(map);
      const next = orderSiblings(aligned, parent.id, ids);
      if (next === aligned) return;
      map.nodes = next;
      if (!map.aim && layoutOf(map).direction === "timeline" && !parent.parentId) this.mapLayout.arrangeAll(map);
      else this.mapLayout.arrangeBranch(map, parent.id, new Set(descendants(map.nodes, parent.id)), undefined);
    });
  }
  /**
   * A card dropped on empty canvas takes the place it was dropped at. The arrangements lay siblings out in array order, so it
   * takes that place among its siblings there too; otherwise "Auto layout" would put it straight back.
   */
  private placeDroppedCard(map: MapDocument, card: MapNode, position: { x: number; y: number }): void {
    const before = { x: card.x, y: card.y };
    card.x = Math.round(position.x);
    card.y = Math.round(position.y);
    if (!card.parentId || map.aim) return;
    if (this.droppedAmongSiblings(map, card)) map.nodes = this.mapLayout.onScreenSiblingOrder(map, card.parentId);
    else this.reorderDroppedByRow(map, new Map([[card.id, before]]));
  }
  /**
   * A balanced, radial, timeline or fishbone map lays siblings out in array order while the picture book reads them by y
   * (bookReadingOrder), so a card dropped past a sibling moves to its place in the array too, or Auto layout would put it back.
   * `moved` holds the dropped cards (one, or a picked group) with where each was before. Only those cards move; the others keep
   * their order, and dropped cards that land in the same gap keep their on-screen order. A drop that crosses no sibling changes
   * nothing. In a balanced root the siblings are those on the card's own side (`sideFromOffset`, as bookReadingOrder).
   */
  private reorderDroppedByRow(map: MapDocument, moved: ReadonlyMap<string, { x: number; y: number }>): void {
    const rings = ringMemberIds(map.nodes, map.canvasItems ?? []);
    const byKey = new Map<string, MapNode[]>();
    for (const id of moved.keys()) {
      const card = map.nodes.find(item => item.id === id);
      if (!card?.parentId || rings.has(card.id)) continue;
      if (!["balanced", "radial", "timeline", "fishbone"].includes(this.mapLayout.directionOf(map, card.id))) continue;
      const key = `${card.parentId}\u0000${card.afterTextId ?? ""}`;
      const list = byKey.get(key);
      if (list) list.push(card);
      else byKey.set(key, [card]);
    }
    const byRow = bySiblingAxis("y");
    for (const cards of byKey.values()) {
      const { parentId, afterTextId } = cards[0];
      const parent = map.nodes.find(item => item.id === parentId);
      if (!parent) continue;
      const split = this.mapLayout.directionOf(map, cards[0].id) === "balanced" && !parent.parentId && !afterTextId;
      const halfAt = (x: number): string =>
        split ? (sideFromOffset(x - parent.x) ?? (x < parent.x ? "left" : "right")) : "";
      const dropped = new Set(cards.map(card => card.id));
      const siblings = map.nodes.filter(item => item.parentId === parentId && item.afterTextId === afterTextId);
      const rowOf = (half: string) =>
        siblings.filter(item => !dropped.has(item.id) && halfAt(item.x) === half).sort(byRow);
      const belowAt = (at: { x: number; y: number }) => rowOf(halfAt(at.x)).filter(item => byRow(item, at) < 0).length;
      const crossed = cards.some(card => {
        const before = moved.get(card.id)!;
        return halfAt(before.x) !== halfAt(card.x) || belowAt(before) !== belowAt(card);
      });
      if (!crossed) continue;
      const placed = cards.filter(card => rowOf(halfAt(card.x)).length).sort(byRow);
      const ids = siblings.filter(item => !placed.includes(item)).map(item => item.id);
      const lastAfter = new Map<string, string>();
      for (const card of placed) {
        const half = halfAt(card.x);
        const row = rowOf(half);
        const next = row[belowAt(card)];
        if (next) {
          ids.splice(ids.indexOf(next.id), 0, card.id);
          continue;
        }
        ids.splice(ids.indexOf(lastAfter.get(half) ?? row[row.length - 1].id) + 1, 0, card.id);
        lastAfter.set(half, card.id);
      }
      map.nodes = orderSiblings(map.nodes, parentId!, ids);
    }
  }
  /**
   * Whether a dropped card sits in its siblings' lane: close to their column (right/left maps) or row (down/up maps), and
   * between them or within one card of the first or last. Anywhere else is empty canvas, where a drop only moves the card.
   */
  private droppedAmongSiblings(map: MapDocument, card: MapNode, dropped?: ReadonlySet<string>): boolean {
    // A ring card is placed by hand: dropping it only moves it.
    if (ringMemberIds(map.nodes, map.canvasItems ?? []).has(card.id)) return false;
    // In a group drop the lane is that of the siblings left in place, not of the other dropped cards.
    const others = map.nodes.filter(
      item =>
        item.parentId === card.parentId &&
        item.afterTextId === card.afterTextId &&
        item.id !== card.id &&
        !dropped?.has(item.id)
    );
    if (!others.length) return false;
    const direction = this.mapLayout.directionOf(map, card.id) as LayoutKind;
    const vertical = direction === "down" || direction === "up";
    if (!vertical && direction !== "right" && direction !== "left") return false;
    const along = (item: MapNode): number => (vertical ? item.x : item.y);
    const across = (item: MapNode): number => (vertical ? item.y : item.x);
    const reach = vertical ? 300 : DEFAULT_CARD_HEIGHT;
    const lane = vertical ? DEFAULT_CARD_HEIGHT : 300;
    const first = Math.min(...others.map(along)) - reach;
    const last = Math.max(...others.map(along)) + reach;
    return (
      along(card) >= first && along(card) <= last && others.some(item => Math.abs(across(item) - across(card)) < lane)
    );
  }
  /**
   * Alt+Up/Down (Left/Right): the card trades places with the sibling before or after it, and the branch is laid out again in
   * that order. One undo step. Nothing is written when the card is already first or last.
   */
  /** `focusCard` false: the caller (the outline) keeps the keyboard focus, so the repaint does not move it to the canvas card. */
  private async shiftSiblingByKey(node: MapNode, offset: -1 | 1, focusCard = true): Promise<void> {
    const map = this.map;
    if (!map || !node.parentId || map.aim) return;
    const aligned = this.mapLayout.onScreenSiblingOrder(map);
    if (shiftSibling(aligned, node.id, offset) === aligned) return;
    if (!this.runAvailability.mergeUnlocked([node.id, node.parentId])) return;
    const parentId = node.parentId;
    if (focusCard) this.mapCanvas.focusNodeId = node.id;
    try {
      await this.mapWrite.mapChange(change => {
        const next = shiftSibling(this.mapLayout.onScreenSiblingOrder(change), node.id, offset);
        change.nodes = next;
        const parent = change.nodes.find(item => item.id === parentId);
        if (layoutOf(change).direction === "timeline" && parent && !parent.parentId) this.mapLayout.arrangeAll(change);
        else this.mapLayout.arrangeBranch(change, parentId, new Set(descendants(change.nodes, parentId)), undefined);
      });
    } finally {
      this.mapCanvas.focusNodeId = null;
    }
  }
  /** The side option on "+ Topic": one topic by default, or a pasted outline for several at once. */
  /**
   * The "+" of a card and the toolbar's "+ Topic": a list of what to add (the six topic types and a text block). One pick makes
   * it; Enter takes the first row, "Topic". Esc closes the list and adds nothing.
   */
  private openAddMenu(event: MouseEvent, parent: MapNode | null, afterTextId?: string): void {
    if (this.presentation || this.runAvailability.bookLock().structure) return;
    const menu = this.newMenu();
    this.drawInDom(menu);
    this.fillAddMenu(menu, parent, afterTextId);
    menu.showAtMouseEvent(event);
    // Enter on a freshly opened list takes its first row.
    (menu as unknown as { select?: (index: number) => void }).select?.(0);
  }
  /** The add list's rows: the six topic types and, where text may follow, a text block. */
  private fillAddMenu(menu: Menu, parent: MapNode | null, afterTextId?: string): void {
    for (const kind of TOPIC_KINDS)
      menu.addItem(item =>
        item
          .setTitle(t(TOPIC_KIND_SHAPES[kind].labelKey))
          .setIcon(kindIconId(kind))
          .onClick(() =>
            this.whenEditing(() =>
              this.enqueue(() =>
                afterTextId
                  ? this.addNode(parent, undefined, true, true, kind, false, {}, afterTextId)
                  : this.addNode(parent, undefined, true, true, kind)
              )
            )
          )
      );
    menu.addSeparator();
    if (!aiCardsHidden() && !this.runAvailability.bookLock().ai)
      menu.addItem(item => {
        item
          .setTitle(t("ui.ai_card"))
          .setIcon("star")
          .onClick(() => this.whenEditing(() => this.openAiCardPopover(null, parent, afterTextId)));
        (item as unknown as { dom?: HTMLElement }).dom?.createSpan?.({
          cls: "vam-menu-hint",
          text: t("ui.ai_card_hint")
        });
      });
    // Text after a text block is not offered: only topics follow a block.
    if (this.canvasItemEdits.canEditText() && !afterTextId)
      menu.addItem(item =>
        item
          .setTitle(t("ui.text_node_add"))
          .setIcon("text-cursor-input")
          .onClick(() => this.whenEditing(() => this.textNodes.addTextNodeUnder(parent)))
      );
  }
  /** True when the topic note's frontmatter has `topic-cover: none` (read from the metadata cache only). */
  private topicCoverOff(node: MapNode): boolean {
    const file = this.app.vault.getAbstractFileByPath(node.path);
    const value: unknown =
      file instanceof TFile ? this.app.metadataCache.getFileCache(file)?.frontmatter?.["topic-cover"] : null;
    return typeof value === "string" && value.trim().toLowerCase() === "none";
  }
  /**
   * Turns a topic's card cover off (`topic-cover: none`) or back on (the key is removed) in one undoable step: the note
   * rewrite and Map.md (viewport only). Undo writes the old note text back, so the frontmatter is identical to before.
   */
  private async changeTopicCover(node: MapNode): Promise<TransactionEntry | null> {
    if (!this.map || !this.markersEditable(node)) return null;
    const off = this.topicCoverOff(node);
    const viewport = clone(this.map.viewport);
    const entry = await this.mapWrite
      .beginMapTransaction()
      .rewriteNote(node.path, async (path, _attachment, scoped) => {
        const file = this.app.vault.getAbstractFileByPath(path);
        if (!(file instanceof TFile)) throw new Error(path);
        await scoped.app.vault.process(file, content => (off ? withCoverOn(content) : withCoverOff(content)));
      })
      .editMap(this.path, map => {
        map.viewport = clone(viewport);
      })
      .commit({ deferRebuild: true, label: t("ui.topic_cover") });
    this.history.push(entry);
    await this.mapWrite.refreshAfterSavedChange();
    return entry;
  }
  /**
   * Writes (or, with null or a whole-picture frame, removes) `topic-cover-frame`, and with `look` the picture size, in one
   * undoable step, the same way changeTopicCover writes. With `width`, the card width goes into Map.md in that same step. The picture file is never touched; undo writes the old note
   * text back.
   */
  private async changeTopicCoverFrame(
    node: MapNode,
    frame: CoverFrame | null,
    look: Omit<CoverLook, "frame"> = {},
    width?: number,
    text: Pick<NotePatch, "title" | "summary"> = {}
  ): Promise<TransactionEntry | null> {
    if (!this.map || !this.markersEditable(node)) return null;
    const write: CoverLook = { ...look, frame: frameToWrite(frame) };
    const viewport = clone(this.map.viewport);
    const entry = await this.mapWrite
      .beginMapTransaction()
      .rewriteNote(node.path, async (path, _attachment, scoped) => {
        const file = this.app.vault.getAbstractFileByPath(path);
        if (!(file instanceof TFile)) throw new Error(path);
        await scoped.app.vault.process(file, content => withCoverLook(content, write));
        if (Object.keys(text).length) {
          const current = await scoped.readNote(path, this.map ?? undefined);
          if (Object.keys(text).some(key => current[key as "title" | "summary"] !== text[key as "title" | "summary"])) {
            await scoped.updateNote(path, text);
            this.plugin.topicRuns.stopTask(path);
          }
        }
      })
      .editMap(this.path, map => {
        map.viewport = clone(viewport);
        // The card width is the map's own setting (as dragging the card edge): written in this same step, one undo.
        const target = width === undefined ? undefined : map.nodes.find(item => item.id === node.id);
        if (target && width !== undefined) {
          if (width === CARD_WIDTH) delete target.width;
          else target.width = clampCardWidth(width);
        }
      })
      .commit({ deferRebuild: true, label: t("ui.topic_cover_frame_title") });
    this.history.push(entry);
    await this.mapWrite.refreshAfterSavedChange();
    return entry;
  }
  /** The topic's cover picture (resource path) and its valid frame; null when it has no picture or the cover is off. */
  private coverPictureOf(
    node: MapNode
  ): { src: string; path: string; frame: CoverFrame | null; size: number; position: CoverPosition } | null {
    try {
      const file = this.app.vault.getAbstractFileByPath(node.path);
      if (!(file instanceof TFile)) return null;
      const cover = resolveCoverWithFrame(this.app.metadataCache.getFileCache(file), link =>
        this.app.metadataCache.getFirstLinkpathDest(link, node.path)
      );
      if (!cover || !("path" in cover)) return null;
      const image = this.app.vault.getAbstractFileByPath(cover.path);
      const src = image instanceof TFile ? this.app.vault.getResourcePath?.(image) : undefined;
      return src ? { src, path: cover.path, frame: cover.frame, size: cover.size, position: cover.position } : null;
    } catch {
      return null;
    }
  }
  /**
   * A card's double-click: on the cover picture it opens "Edit card", on the title it edits the title in place. The point is
   * checked against both boxes because enableDrag captures the pointer on the card, so the target is often the card.
   */
  private onCardDoubleClick(event: MouseEvent, card: HTMLElement, title: HTMLElement, node: MapNode): void {
    const target = event.target as Element | null;
    if (target?.closest?.("button")) return;
    const within = (el: Element | null): boolean => {
      if (!el) return false;
      if (target === el) return true;
      const box = el.getBoundingClientRect();
      return (
        event.clientX >= box.left &&
        event.clientX <= box.right &&
        event.clientY >= box.top &&
        event.clientY <= box.bottom
      );
    };
    if (target?.closest?.(".vam-card-cover") || within(card.querySelector(".vam-card-cover"))) {
      if (this.openCoverFrameEditor(node)) event.preventDefault();
      return;
    }
    if (target !== title && !within(title)) return;
    event.preventDefault();
    this.startCardTitleEdit(node);
  }
  /** Opens the "Edit card" dialog for the topic's card. Only Apply writes (one undo step); Cancel and close do not. */
  private openCoverFrameEditor(node: MapNode): CoverFrameModal | null {
    if (!this.markersEditable(node)) return null;
    const picture = this.coverPictureOf(node);
    if (!picture) return null;
    const modal = new CoverFrameModal(this.app, {
      src: picture.src,
      initial: picture.frame,
      size: picture.size,
      position: picture.position,
      width: node.width,
      shape: coverShapes.get(picture.path) ?? null,
      card: () => this.cardForEditor(node),
      onApply: ({ frame, width, title, summary, ...look }) =>
        new Promise<void>(done =>
          this.enqueue(async () => {
            try {
              await this.applyCardEdit(node, frame, look, width, { title, summary });
            } finally {
              done();
            }
          })
        )
    });
    modal.open();
    return modal;
  }
  /**
   * Apply of the "Edit card" dialog: the cover/size/position/width write, then a changed title or summary through
   * noteChange (the same path as the map's rename and a summary write: validation, preview follow, undo bookkeeping).
   * Everything pushed is folded into ONE undo step.
   */
  private async applyCardEdit(
    node: MapNode,
    frame: CoverFrame | null,
    look: Omit<CoverLook, "frame">,
    width: number | undefined,
    text: { title?: string; summary?: string }
  ): Promise<void> {
    const patch: Pick<NotePatch, "title" | "summary"> = {};
    // An empty title is never written (the dialog refuses it too); the old title stays.
    if (text.title?.trim() && !titleProblemText(text.title)) patch.title = text.title.trim();
    if (text.summary !== undefined) patch.summary = text.summary;
    // Both changes belong to the same transaction and share its exact write journal.
    await this.changeTopicCoverFrame(node, frame, look, width, patch);
    this.updateHistoryButtons();
  }
  /**
   * A detached copy of the topic's card for the "Edit card" dialog, so the dialog shows the card exactly as the map does
   * (its width, fonts, wrapping, colour and shape). Copies carry no listeners; the tools, handles and the clip parts are
   * dropped, and the card is shown at its natural height (a set height would hide the cover being edited).
   */
  private cardForEditor(node: MapNode): HTMLElement {
    const live = this.mapCanvas.cardEls?.get(node.id);
    if (live && typeof live.cloneNode === "function") {
      const card = live.cloneNode(true) as HTMLElement;
      for (const extra of Array.from(card.querySelectorAll(CARD_EDITOR_DROP))) extra.remove();
      for (const name of Array.from(card.getAttributeNames?.() ?? []))
        if (["id", "tabindex", "role", "data-node-id"].includes(name) || name.startsWith("aria-"))
          card.removeAttribute(name);
      card.removeClass(...CARD_EDITOR_STATES);
      // The title and summary are typed in place, so they hold the saved text (not a streaming preview or extras).
      const note = this.notes?.get(node.id);
      const title = card.querySelector<HTMLElement>(".vam-card-title");
      if (note && title) title.setText(note.title);
      const summary = card.querySelector<HTMLElement>(".vam-card-summary");
      if (note && summary) {
        if (isPlaceholder(note.summary)) summary.remove();
        else {
          summary.removeClass("is-preview");
          summary.setText(note.summary);
          summary.removeAttribute("title");
        }
      }
      card.querySelector(".vam-status-preview")?.remove();
      for (const property of ["left", "top", "height", "transform"]) card.style.removeProperty(property);
      return card;
    }
    const note = this.notes?.get(node.id);
    const card = createDiv({ cls: "vam-node" });
    if (node.width) card.style.width = `${node.width}px`;
    card.createEl("h3", { cls: "vam-card-title", text: note?.title ?? node.path });
    if (note && !isPlaceholder(note.summary)) card.createEl("p", { cls: "vam-card-summary", text: note.summary });
    return card;
  }
  /** Collapse or expand every branch in one undoable change, then fit the map. `shownLevels` as in applyCollapseLevel. */
  private collapseTo(shownLevels: number | null): void {
    this.enqueue(async () => {
      if (!this.map) return;
      const preview = clone(this.map.nodes);
      applyCollapseLevel(preview, shownLevels);
      const changed = preview.some((node, index) => !!node.collapsed !== !!this.map!.nodes[index]?.collapsed);
      if (changed) {
        await this.mapWrite.mapChange(map => {
          applyCollapseLevel(map.nodes, shownLevels);
          this.mapLayout.arrangeAll(map);
        });
        if (this.history.undoEntry) this.history.undoEntry.label = t("ui.collapse_levels");
        this.updateHistoryButtons();
      }
      this.fit();
    });
  }
  /** "Tidy map": applies at once (one undo step) and says what moved, with an Undo button. */
  private autoLayout(): void {
    this.runTidy();
  }
  private tidyArrange(map: MapDocument, branchId?: string): void {
    if (branchId) this.mapLayout.arrangeBranch(map, branchId, descendants(map.nodes, branchId));
    else this.mapLayout.arrangeAll(map);
  }
  /**
   * Tidy the whole map or one branch in one undo step. What moves is worked out when the write's turn comes, so a map that
   * changed meanwhile is judged as it is then. Nothing moves: a Notice and no write, no history step.
   */
  private runTidy(branchId?: string): void {
    if (!this.map || this.presentation || this.notesLoading()) return;
    this.enqueueMapSession(async () => {
      const map = this.map;
      if (!map) return;
      const moved = computeTidy(map, copy => this.tidyArrange(copy, branchId));
      if (moved.positions.size === 0) {
        new Notice(t("ui.tidy_nothing_to_move"));
        return;
      }
      const previous = this.history.undoEntry;
      await this.mapWrite.mapChange(copy => this.tidyArrange(copy, branchId), false);
      const entry = this.history.undoEntry;
      const notes: string[] = [];
      if (map.canvasItems?.some(item => item.kind === "summary")) notes.push(t("ui.tidy_bracket_limit"));
      if (branchId && ["radial", "timeline", "fishbone"].includes(layoutOf(map).direction))
        notes.push(t("ui.tidy_whole_only"));
      const message = [t("ui.tidy_done", moved.count || moved.positions.size), ...notes].join(" ");
      if (!entry || entry === previous) {
        new Notice(message, TIDY_DONE_NOTICE_MS);
        return;
      }
      const stillHere = this.captureMapSession();
      // Undo only while this tidy is still the newest step of this same map; anything else just closes the Notice.
      actionNotice(
        message,
        t("ui.undo"),
        () => {
          // Re-checked inside the queue: a write queued before this click may have run first.
          if (stillHere())
            this.enqueueMapSession(async () => {
              if (this.history.undoEntry === entry) await this.travel(false);
            }, stillHere);
        },
        TIDY_DONE_NOTICE_MS
      );
    });
  }
  /**
   * Stores the map's arrangement and spacing and re-arranges the whole map in one undo step. A right map at standard
   * spacing leaves no `layout` field; a standard spacing is never stored.
   */
  private setLayout(patch: { direction?: LayoutKind; spacing?: LayoutSpacing }): void {
    this.enqueue(async () => {
      if (!this.map || this.argumentLive()) return;
      const before = layoutOf(this.map);
      const direction = patch.direction ?? before.direction;
      const spacing = patch.spacing ?? before.spacing ?? "standard";
      await this.mapWrite.mapChange(map => {
        if (direction === "right" && spacing === "standard") delete map.layout;
        else map.layout = spacing === "standard" ? { direction } : { direction, spacing };
        // A branch layout that points against the new direction would be dropped on the next parse; drop it now.
        cleanBranchLayouts(map.nodes, direction);
        // A new balanced map deals the topics out again instead of keeping the sides they stand on.
        this.mapLayout.arrangeAll(map, { reset: direction === "balanced" && before.direction !== "balanced" });
        // A balanced map decides each topic's side while arranging, so check once more with the new sides.
        if (direction === "balanced") cleanBranchLayouts(map.nodes, direction);
      }, false);
      this.fit();
    });
  }
  /** The zoom cluster's Layout menu: collapse or expand levels, then re-arrange the whole map. */
  private openLayoutMenu(event?: MouseEvent): void {
    const menu = this.newMenu();
    this.fillLayoutMenu(menu);
    this.showMenuUnder(menu, event);
  }
  /** A menu entry that opens a submenu; a menu without submenus (tests) lists the entries right after it instead. */
  private addSubmenu(menu: Menu, title: string, icon: string, fill: (into: Menu) => void): void {
    let sub: Menu | undefined;
    menu.addItem(item => {
      item.setTitle(title).setIcon(icon);
      sub = (item as unknown as { setSubmenu?: () => Menu }).setSubmenu?.();
      if (sub) keepSubmenuBeside(sub, menu);
    });
    if (sub) fill(sub);
    else fill(menu);
  }
  /** Layout: "Tidy map" first (key T), then direction, spacing and expand / collapse, each a submenu. */
  private fillLayoutMenu(menu: Menu): void {
    menu.addItem(item => {
      item
        .setTitle(t("ui.tidy_map"))
        .setIcon("workflow")
        .onClick(() => this.autoLayout());
      this.menuHint(item, "T");
    });
    menu.addItem(item =>
      item
        .setTitle(t("ui.tidy_on_fold"))
        .setIcon("refresh-cw")
        .setChecked(this.plugin.settings.autoTidyOnFold)
        .onClick(() => {
          this.plugin.settings.autoTidyOnFold = !this.plugin.settings.autoTidyOnFold;
          void this.plugin.saveSettings();
        })
    );
    menu.addSeparator();
    // An AIM map always grows to the right, and so does an argument map.
    if (this.map && !this.map.aim && !this.argumentLive()) {
      const current = layoutOf(this.map);
      const directions: { direction: LayoutKind; title: string; icon: string }[] = [
        { direction: "right", title: t("ui.layout_direction_right"), icon: "arrow-right" },
        { direction: "left", title: t("ui.layout_direction_left"), icon: "arrow-left" },
        { direction: "down", title: t("ui.layout_direction_down"), icon: "arrow-down" },
        { direction: "up", title: t("ui.layout_direction_up"), icon: "arrow-up" },
        { direction: "balanced", title: t("ui.layout_direction_balanced"), icon: "move-horizontal" },
        { direction: "radial", title: t("ui.layout_direction_radial"), icon: "orbit" },
        { direction: "timeline", title: t("ui.layout_direction_timeline"), icon: "git-commit-horizontal" },
        { direction: "fishbone", title: t("ui.layout_direction_fishbone"), icon: "fish" }
      ];
      this.addSubmenu(menu, t("ui.layout_direction"), "move-horizontal", into => {
        for (const choice of directions)
          into.addItem(item =>
            item
              .setTitle(choice.title)
              .setIcon(choice.icon)
              .setChecked(choice.direction === current.direction)
              .onClick(() => this.setLayout({ direction: choice.direction }))
          );
      });
      const spacings: { spacing: LayoutSpacing; title: string }[] = [
        { spacing: "compact", title: t("ui.layout_spacing_compact") },
        { spacing: "standard", title: t("ui.layout_spacing_standard") },
        { spacing: "spacious", title: t("ui.layout_spacing_spacious") }
      ];
      this.addSubmenu(menu, t("ui.layout_spacing"), "move-vertical", into => {
        for (const choice of spacings)
          into.addItem(item =>
            item
              .setTitle(choice.title)
              .setIcon("move-vertical")
              .setChecked(choice.spacing === (current.spacing ?? "standard"))
              .onClick(() => this.setLayout({ spacing: choice.spacing }))
          );
      });
    }
    const choices: { title: string; icon: string; levels: number | null }[] = [
      { title: t("ui.collapse_all"), icon: "chevrons-down-up", levels: 0 },
      { title: t("ui.expand_all"), icon: "chevrons-up-down", levels: null },
      ...[1, 2, 3].map(level => ({ title: t("ui.expand_to_level_0", level), icon: "list-tree", levels: level }))
    ];
    this.addSubmenu(menu, t("ui.layout_levels"), "list-tree", into => {
      for (const choice of choices)
        into.addItem(item =>
          item
            .setTitle(choice.title)
            .setIcon(choice.icon)
            .onClick(() => this.collapseTo(choice.levels))
        );
    });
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
          .onClick(() => this.exportExchange(format))
      );
  }
  /** Writes the open map as OPML or FreeMind next to its Map.md. */
  private exportExchange(format: "opml" | "freemind"): void {
    const map = this.map;
    if (!map || !this.path) return;
    const mapPath = this.path;
    void this.referenceOutlineOf(map).then(references =>
      exportMapWithNotice(this.app.vault, { mapPath, map, notes: this.notes, format, references })
    );
  }
  /** The reference lines an outline export adds, titles read now; nothing is written back to the map. */
  private async referenceOutlineOf(map: MapDocument): Promise<ReferenceOutline> {
    const refs = visibleKnowledgeRefs(map);
    const titles = new Map<string, string | null>();
    if (refs.length) {
      try {
        const found = await resolveKnowledgeRefs(refs, this.plugin.repo.knowledgeRefIO());
        for (const ref of refs) titles.set(ref.id, referenceTitle(found.get(ref.id)));
      } catch {
        // Unreadable: every reference is written as unavailable.
      }
    }
    return referenceOutline(map, titles, {
      prefix: t("ui.knowledge_ref_export_prefix"),
      unavailable: t("ui.knowledge_ref_export_unavailable")
    });
  }
  /** Whether the open map can take an imported outline, and the selected topic for "under the selected topic". */
  private outlineImportTarget(): OutlineImportTarget {
    if (!this.map || !isManagedMapPath(this.plugin.settings, this.path)) return { map: "none" };
    const node = this.map.nodes.find(item => item.id === this.selection.state.selected);
    if (!node) return { map: "editable" };
    return { map: "editable", selected: { id: node.id, title: this.notes.get(node.id)?.title ?? node.path } };
  }
  async importOutline(request: OutlineImportRequest): Promise<void> {
    const placement = request.placement ?? { kind: "new" };
    if (placement.kind !== "new") return this.importOutlineIntoMap(request, placement);
    // A model chosen for the shallow research becomes the new topics' model, so later work on them uses it too.
    const currentModel = this.plugin.currentModelChoice().model;
    const model = (request.shallowResearch && request.model) || currentModel;
    await this.noteStyles.refresh();
    const importStyle = this.noteStyles.runStyle({
      choice: { style: request.noteStyle },
      kind: "topic",
      outputLanguage: this.plugin.settings.language
    });
    // One operation, one Notice: the shallow research that follows shares this gate.
    const noticeGate = { shown: false };
    this.noticeBlockIssues(importStyle.issues, noticeGate);
    const { template } = importStyle;
    let result: Awaited<ReturnType<typeof createOutlineMap>>;
    try {
      result = await createOutlineMap(
        this.plugin.repo,
        model,
        request.nodes,
        request.source,
        undefined,
        template,
        Boolean(request.shallowResearch && request.model && request.model !== currentModel)
      );
    } catch (error) {
      // Once the map folder exists the import window must close, so a retry cannot create a second map.
      if (!(error as { mapCreated?: unknown } | null)?.mapCreated) throw error;
      errorNotice(error);
      return;
    }
    // From here on the map exists: failures only notify and never reject, so the import window closes.
    let opened = true;
    // The view that shows the new map: this one when it had no map, else a new tab (the shallow research below runs there).
    let newTabView: VisualAgentMapView | null = null;
    try {
      let inNewTab = false as boolean;
      await this.plugin.mutate(async () => {
        // A style chosen in the window shaped the root note and the research only: nothing is written to the map (#44).
        // Notes and Map.md were written directly; derive their Reference Links (map, parent, children) like any map change.
        await this.plugin.rebuildDerivedData();
        if (this.map) {
          inNewTab = true;
          return;
        }
        await this.openMapInMutation(result.mapPath);
        if (!this.closed && this.path === result.mapPath) this.fit();
      });
      if (inNewTab) {
        const view = await this.plugin.openMapInNewTab(result.mapPath);
        if (!view || view.path !== result.mapPath) opened = false;
        else {
          newTabView = view;
          if (!view.closed && view.path === result.mapPath) view.fit();
        }
      }
    } catch {
      opened = false; // mutate() has already shown the Notice.
    }
    if (result.failure) new Notice(t("ui.outline_import_partial", result.created, result.total, result.failure));
    if (result.failure || !opened || !request.shallowResearch || result.nodes.length < 2) return;
    const root = result.nodes.find(node => node.parentId === null);
    if (!root) return;
    const target: VisualAgentMapView = newTabView ?? this;
    const children = result.nodes.filter(node => node.parentId !== null);
    // The import window closes once the topics exist: the research runs in the background (Stop is on the batch badge)
    // and an error becomes a Notice instead of keeping the window waiting.
    void this.plugin
      .confirmAiUsage(model, () =>
        target.researchRun.startShallowResearch(
          root,
          children,
          {
            ...this.runAvailability.modeOptions(),
            referenceGroups: [],
            // The style no longer becomes the new map's default (#44), so the research carries it.
            ...(request.noteStyle ? { noteStyle: request.noteStyle } : {})
          },
          noticeGate
        )
      )
      .catch(error => errorNotice(error));
  }
  /** Adds the outline to the open map, as a new top-level tree or under the selected topic; existing nodes stay put. */
  private async importOutlineIntoMap(
    request: OutlineImportRequest,
    placement: Exclude<OutlinePlacement, { kind: "new" }>
  ): Promise<void> {
    const settings = this.plugin.settings;
    const repo = this.plugin.repo;
    // One operation, one Notice: the shallow research that follows shares this gate.
    const noticeGate = { shown: false };
    const session = this.captureBackgroundSession();
    // Checked against the map as it is when the work runs; a rejection keeps the import window open.
    const target = (): { map: MapDocument; path: string; parent: MapNode | null } => {
      const where = this.outlineImportTarget();
      if (!session() || !this.map || where.map !== "editable") throw new Error(t("ui.outline_import_placement_no_map"));
      if (placement.kind === "tree") return { map: this.map, path: this.path, parent: null };
      const parent = this.map.nodes.find(node => node.id === placement.parentId);
      if (!parent) throw new Error(t("ui.outline_import_selected_missing"));
      return { map: this.map, path: this.path, parent };
    };
    target();
    // Filled inside the queued work (an object, so the compiler does not narrow it away).
    const state: {
      rejection?: Error;
      result?: Awaited<ReturnType<typeof addOutlineToMap>>;
      saveFailed?: boolean;
    } = {};
    const currentModel = this.plugin.currentModelChoice().model;
    let model = currentModel;
    let written = true;
    try {
      await this.plugin.mutate(async () => {
        let current;
        try {
          current = target();
          request.guard?.();
        } catch (error) {
          state.rejection = error instanceof Error ? error : new Error(String(error));
          return;
        }
        const { map, path, parent } = current;
        // AI lock: an outline from the AI may not add children under a locked topic; a user outline is the user's edit.
        if (
          request.aiGenerated &&
          parent &&
          this.runAvailability.aiLockReason(
            "addChild",
            [parent.id],
            new Map([[parent.id, await repo.readNote(parent.path, map)]])
          )
        ) {
          const skippedCount = request.nodes.length;
          new Notice(t("ui.ai_locked_outline_skipped_0", skippedCount));
          state.rejection = new Error(t("ui.ai_locked_outline_skipped_0", skippedCount));
          return;
        }
        // A model chosen for the shallow research becomes the new topics' model; otherwise they inherit like new children.
        const baseModel = parent
          ? inheritModel((await repo.readNote(parent.path, map)).model, currentModel)
          : currentModel;
        model = (request.shallowResearch && request.model) || baseModel;
        // A style chosen here shapes the root note's sections and the research for this import only: it is not recorded on
        // a new topic and an import never changes this map's default (#44).
        await this.noteStyles.refresh();
        const template = (
          await this.mapStyle(settings.language, {
            style: request.noteStyle,
            notify: true,
            gate: noticeGate
          })
        ).template;
        if (!session()) {
          state.rejection = new Error(t("ui.outline_import_placement_no_map"));
          return;
        }
        const result = await addOutlineToMap(
          repo,
          map,
          path,
          model,
          request.nodes,
          request.source,
          parent?.id ?? null,
          template,
          undefined,
          Boolean(request.shallowResearch && request.model && request.model !== baseModel)
        );
        state.result = result;
        const created = result.created;
        if (!created.length && !result.failure) return;
        for (const node of created) {
          try {
            this.notes.set(node.id, await repo.readNote(node.path, { ...map, nodes: [...map.nodes, ...created] }));
          } catch {
            // The note exists; the view reloads it on the next hydrate.
          }
        }
        // The notes were made outside the transaction (D-2026-10-319, D-2026-10-320): any failure puts the vault back as it was.
        // A note the saved Map.md still holds is kept (the map must not point at a missing file); the rest go to the trash.
        const rollBack = async (error: unknown): Promise<void> => {
          const cause = error instanceof Error ? error : new Error(String(error));
          let referenced: Set<string> | null = null;
          if (created.length) {
            try {
              referenced = new Set((await repo.readMap(path)).nodes.map(node => node.id));
            } catch {
              // Map.md cannot be read: nothing is trashed.
            }
          }
          const kept: string[] = [];
          for (const node of [...created].reverse()) {
            const file = repo.app.vault.getAbstractFileByPath(node.path);
            if (!referenced || referenced.has(node.id)) {
              kept.unshift(node.path);
              continue;
            }
            if (!(file instanceof TFile)) {
              this.notes.delete(node.id);
              continue;
            }
            try {
              await repo.app.fileManager.trashFile(file);
              this.notes.delete(node.id);
            } catch {
              kept.unshift(node.path);
            }
          }
          this.render();
          if (!kept.length) {
            state.rejection = cause;
            return;
          }
          // Notes remain: the window closes so a retry cannot create a second set.
          state.saveFailed = true;
          new Notice(t("ui.outline_import_map_save_failed", `${errorMessage(cause)} (${kept.join(", ")})`));
        };
        if (result.failure) return rollBack(new Error(result.failure));
        const top = created[0];
        const ids = new Set(created.map(node => node.id));
        // Created notes, the Map.md edit and the derived data are one transaction; undo parks the notes in Unassigned.
        const tx = this.mapWrite.beginMapTransaction();
        for (const node of created) tx.create(node.path, repo.topicFolder(path, "Unassigned"), map.id);
        const viewport = clone(map.viewport);
        const opened = this.map;
        let after!: MapDocument;
        try {
          const entry = await tx
            .editMap(path, next => {
              // Map.md on disk may hold an older viewport: the edit starts from the one on screen.
              next.viewport = clone(viewport);
              next.nodes.push(...created);
              // The map may have been swapped for the file version by the conflict window: without the parent there,
              // the outline becomes a new tree rather than a node pointing at a missing parent.
              const owner = parent ? next.nodes.find(node => node.id === parent.id && !ids.has(node.id)) : undefined;
              const outlineTop = next.nodes.find(node => node.id === top.id)!;
              if (owner) {
                owner.collapsed = false;
                this.mapLayout.arrangeBranch(next, owner.id, ids, undefined);
              } else {
                outlineTop.parentId = null;
                next.nodes = arrangeNewTree(next.nodes, top.id, ids, this.mapLayout.cardHeightOf, layoutOf(next));
              }
              after = clone(next);
            })
            .commit();
          this.history.push(entry);
          // A conflict window replaces this.map: the viewport on screen wins over the one in the file version.
          if (this.map && (this.map !== opened || JSON.stringify(after.viewport) !== JSON.stringify(viewport)))
            this.map.viewport = clone(after.viewport);
        } catch (error) {
          await rollBack(error);
          return;
        }
        const placed = this.map?.nodes.find(node => node.id === top.id);
        if (placed) {
          this.selection.setSelected(placed.id);
          this.render();
          this.focusNode(placed, false);
        }
      });
    } catch {
      written = false; // mutate() has already shown the Notice.
    }
    if (state.rejection) throw state.rejection;
    const outcome = state.result;
    if (!outcome) return;
    // The result notice says where the topics went and how many there are.
    if (!state.saveFailed && written && outcome.created.length) {
      const where =
        placement.kind === "tree"
          ? t("ui.outline_import_placement_tree")
          : this.notes.get(placement.parentId)?.title
            ? t("ui.outline_import_placement_under_named", this.notes.get(placement.parentId)?.title ?? "")
            : t("ui.outline_import_placement_under");
      new Notice(t("ui.outline_import_done_0_1", outcome.created.length, where));
    }
    if (state.saveFailed || !written || !request.shallowResearch || !outcome.created.length) return;
    // An outline with several top headings, or one without a root of its own (quick explore drops the topic's root),
    // is researched under the parent.
    const owner = placement.kind === "under" ? placement.parentId : null;
    const several =
      owner !== null && (!!request.researchEveryTopic || request.nodes.filter(node => node.parent === null).length > 1);
    const top = this.map?.nodes.find(node => node.id === (several ? owner : outcome.created[0].id));
    if (!top) return;
    // Every other created topic descends from the outline's top topic; the top topic and an "under" parent are not researched.
    const ids = new Set((several ? outcome.created : outcome.created.slice(1)).map(node => node.id));
    const children = (this.map?.nodes ?? []).filter(node => ids.has(node.id));
    if (!children.length) return;
    // The import window closes once the topics exist; the research runs in the background (Stop is on the batch badge).
    void this.plugin
      .confirmAiUsage(model, () =>
        this.researchRun.startShallowResearch(
          top,
          children,
          {
            ...this.runAvailability.modeOptions(),
            referenceGroups: [],
            ...request.researchOptions,
            ...(request.noteStyle ? { noteStyle: request.noteStyle } : {})
          },
          noticeGate
        )
      )
      .catch(error => errorNotice(error));
  }
  /** "New map": an untitled empty map opens at once (no name is asked); the first message names it, the title renames it. */
  private openNewMindMapModal(): void {
    let created = "";
    void this.plugin
      .mutate(async () => {
        const titles = (await this.plugin.repo.topics()).map(topic => topic.title);
        const title = uniqueDefaultName(t("ui.untitled_mind_map"), titles);
        const mapPath = await this.plugin.repo.createMap(title);
        // With a map open the new one gets its own tab (after this mutation), so this tab's work is not stopped.
        if (this.map) created = mapPath;
        else await this.openMapInMutation(mapPath);
      })
      .then(() => (created ? this.plugin.openMapInNewTab(created) : undefined))
      .catch(error => errorNotice(error));
  }
  private cancelPendingRefresh(): void {
    if (this.refreshTimer !== null) window.clearTimeout(this.refreshTimer);
    this.refreshTimer = null;
  }
  changed(file: TFile): void {
    if (this.closed || (file.path !== this.path && !this.map?.nodes.some(node => node.path === file.path))) return;
    this.cancelPendingRefresh();
    const path = this.path,
      epoch = this.mapOpenEpoch;
    const isCurrent = () => !this.closed && this.path === path && this.mapOpenEpoch === epoch;
    const timer = window.setTimeout(() => {
      if (this.refreshTimer !== timer) return;
      this.refreshTimer = null;
      if (!isCurrent()) return;
      if (this.dragging) {
        this.changed(file);
        return;
      }
      // The chat field is a text field too, but it is where the user waits for the map to change: only an IME
      // composition in it holds the repaint back.
      if (this.mapCanvas.typingInField()) {
        this.changed(file);
        return;
      }
      this.enqueue(async () => {
        if (!isCurrent()) return;
        if (file.path === path) {
          const map = await this.plugin.repo.readMap(path);
          if (!isCurrent()) return;
          this.session.adopt(map);
          this.history.clear();
          await this.plugin.rebuildDerivedData();
        }
        if (!isCurrent()) return;
        await this.mapWrite.hydrate(isCurrent);
        if (isCurrent()) this.render();
      });
    }, 400);
    this.refreshTimer = timer;
  }
  /**
   * After "Organize workspace folders" or a file-explorer rename moved maps: follow the open map to its new path (the
   * next synchronize reloads it).
   */
  relocate(moved: Map<string, string>): void {
    const next = moved.get(this.path);
    // The rename event may already have moved the view (followPath, while VAM was writing): the steps still clear.
    if (!next && ![...moved.values()].includes(this.path)) return;
    if (next && next !== this.path) {
      this.followTaskPaths(next);
      this.session.moveTo(next);
    }
    this.followedFrom = null;
    this.history.clear();
  }
  /**
   * A rename event while VAM is writing: only the open map's path follows, so the read-back at the end of the write finds
   * it. The undo history is left to whoever moved it: a VAM rename keeps it, relocate clears it, and a move nobody
   * claimed by the end of the write (one made outside VAM) clears it in synchronize.
   */
  followPath(oldPath: string, newPath: string): void {
    if (this.path !== oldPath || newPath === oldPath) return;
    this.followedFrom ??= oldPath;
    this.followTaskPaths(newPath);
    this.session.moveTo(newPath);
  }
  /**
   * A batch of rename events (perf ticket 10), in event order: the open map's note paths follow every move in memory;
   * the plugin then reads back what changed through synchronize. `outside` says the batch holds a move made outside
   * VAM, which clears the undo steps as each outside rename did before (they may name a path or a source list that
   * moved); VAM's own renames keep them. The map's own path already followed when the event arrived.
   */
  renamed(pairs: readonly RenamePair[], outside: boolean): void {
    if (!this.map) return;
    const rebase = chainRebase(pairs);
    rebaseMapNotePaths(this.map, rebase);
    // A reply's staged cards live on this.map; the map they started from follows the same moves, or a card another tab
    // parked in Unassigned/ meanwhile looks changed by the reply when the batch is written.
    if (this.session.staging?.base) rebaseMapNotePaths(this.session.staging.base, rebase);
    if (outside) this.history.clear();
  }
  deleted(file: TFile): void {
    if (file.path === this.path) {
      this.dropMapBackground();
      this.session.close();
      this.chapterReview.drop();
      this.bookStructurePanel.dropBookOwnerLength();
      if (this.deletedMap?.path !== file.path) this.history.clear();
      this.render();
    } else this.changed(file);
  }
  private iconButton(
    parent: HTMLElement,
    icon: string,
    label: string,
    action: (event: MouseEvent) => void
  ): HTMLButtonElement {
    const button = parent.createEl("button", { cls: "clickable-icon vam-icon-button" });
    if (this.renderingCard) button.tabIndex = -1;
    button.setAttr("aria-label", label);
    button.dataset.icon = icon;
    setIcon(button, icon);
    button.addEventListener("click", event => {
      event.stopPropagation();
      action(event);
    });
    return button;
  }
  /** "Switch mind map": a searchable list (type to filter) whose rows say how the maps differ. */
  private openMapSwitcher(): void {
    this.enqueue(async () => {
      const items = await this.plugin.repo.mapSwitcherItems();
      this.openMapModal(new MapSwitcherModal(this.app, items, this.path, item => this.switchToMap(item.mapPath)));
    });
  }
  /**
   * Choosing a map in the switcher: a map that is open in another tab is shown there; while this tab has running work the map
   * opens in a new tab (swapping would stop that work); otherwise it replaces this tab's map.
   */
  private switchToMap(path: string): void {
    const open = path === this.path ? undefined : this.plugin.findMapLeaf(path);
    // Deferred: the switcher is still closing and would take the focus back from the pane it is about to show.
    if (open) window.setTimeout(() => void this.plugin.showLeaf(open), 0);
    else if (path !== this.path && this.hasRunningWork())
      void this.plugin.openMapInNewTab(path).catch(error => errorNotice(error));
    else this.enqueue(() => this.openMapInMutation(path));
  }
  /** The title ▾ menu: switch, rename, duplicate and delete maps. Adding a map is the header button beside it. */
  private openMapTitleMenu(event?: MouseEvent): void {
    const menu = this.newMenu();
    const add = (title: string, icon: string, action: () => void, warning = false): void => {
      menu.addItem(item => {
        item.setTitle(title).setIcon(icon).onClick(action);
        if (warning) item.setWarning(true);
      });
    };
    add(t("ui.switch_mind_map"), "chevrons-up-down", () => this.openMapSwitcher());
    if (this.map) {
      menu.addSeparator();
      add(t("ui.rename_current_mind_map"), "pencil", () => this.startMapTitleEdit());
      if (!this.map.aim && isManagedMapPath(this.plugin.settings, this.path))
        add(t("ui.duplicate_current_mind_map"), "copy", () => this.duplicateCurrentMap());
      menu.addSeparator();
      add(t("ui.delete_current_mind_map"), "trash-2", () => this.deleteCurrentMap(), true);
    }
    this.showMenuUnder(menu, event);
  }
  private onResearchProgress(path: string): void {
    if (this.closed || !this.map || !this.mapCanvas.stageEl) return;
    if (path.startsWith(TASK_PROGRESS_PREFIX)) {
      const kind =
        path === this.noteRecord.taskProgressKey("integration")
          ? "integration"
          : path === this.noteRecord.taskProgressKey("merge")
            ? "merge"
            : null;
      if (!kind) return;
      this.researchStageClock.paintTaskPreview(path);
      // The labels end in punctuation ("Merging:", "…") that the "{0}: {1}" announcement would double.
      this.researchStageClock.announceStage(
        path,
        t(kind === "integration" ? "ui.integration_running" : "ui.merge_bar_title").replace(/\s*[:：…]+\s*$/u, "")
      );
      if (
        this.researchStageClock.researchSig(this.plugin.researchProgress.get(path)) !==
        (this.researchStageClock.researchSigs.get(path) ?? "")
      )
        this.scheduleResearchRender();
      return;
    }
    if (!this.map.nodes.some(node => node.path === path)) return;
    this.paintHoverResearch();
    this.paintCardPreview(path);
    this.paintCardSources(path);
    this.researchStageClock.announceResearchStage(path);
    const progress = this.plugin.researchProgress.get(path);
    const sig = this.researchStageClock.researchSig(progress);
    const drawn = this.researchStageClock.researchSigs.get(path) ?? "";
    if (sig !== drawn && !this.paintCardStage(path, progress, drawn, sig)) this.scheduleResearchRender();
  }
  /**
   * A stage or query change inside a running research only changes the chip text, so the card is patched in place
   * instead of redrawing the map. Returns false when the full redraw is still needed (begin, end, slow, resend, charts,
   * or no chip to patch).
   */
  private paintCardStage(path: string, progress: ResearchProgress | undefined, drawn: string, sig: string): boolean {
    if (!progress || !drawn || !sig) return false;
    // The query may hold "|": take the stage from the front and slow/resend from the back.
    const flags = (value: string): string => value.split("|").slice(-2).join("|");
    const stageOf = (value: string): string => value.split("|")[0];
    if (flags(drawn) !== flags(sig) || stageOf(drawn) === "charts" || stageOf(sig) === "charts") return false;
    const node = this.map?.nodes.find(item => item.path === path);
    const card = node && this.mapCanvas.cardEls?.get(node.id);
    if (!node || !card) return true; // not drawn (collapsed): nothing to repaint
    const stageEl = card.querySelector<HTMLElement>(".vam-research-stage");
    if (!stageEl) return false;
    const oldText = stageEl.textContent ?? "";
    const before = card.offsetHeight; // before the chip text changes: the header may wrap to another height
    // A card that lists its searches shows the query there, not in the chip.
    const text = this.researchStageClock.researchStageText(progress, !card.querySelector(".vam-card-sources"));
    stageEl.setText(text);
    stageEl.setAttr("title", text);
    const label = cardLabels.get(card);
    const named = label?.textContent;
    if (label && named && oldText) {
      const at = named.lastIndexOf(oldText);
      if (at >= 0) this.labelCard(card, named.slice(0, at) + text + named.slice(at + oldText.length));
    }
    this.fitKindShape(card, this.cardContext.topicKindOf(node.id));
    if (card.offsetHeight !== before) {
      this.drawEdges();
      this.settleCardHeights();
    }
    this.researchStageClock.researchSigs.set(path, sig);
    return true;
  }
  private scheduleResearchRender(): void {
    if (this.researchRenderTimer !== null) return;
    this.researchRenderTimer = window.setTimeout(() => {
      this.researchRenderTimer = null;
      if (this.closed) return;
      // Like AIM progress: never interrupt a drag or an open input; try again shortly instead.
      const typing = this.mapCanvas.typingInField();
      if (this.dragging || typing) this.scheduleResearchRender();
      else this.mapCanvas.renderPreservingFocus();
    }, 150);
  }
  /**
   * Marks a summary as the unsaved preview: plain text (never Markdown), not a live region. `label` adds the inline
   * "not saved yet" label; a card leaves it out because its header says so (paintPreviewLabel).
   */
  private fillCardPreview(summary: HTMLElement, text: string, label = true): void {
    summary.addClass("is-preview");
    summary.empty();
    if (label) summary.createSpan({ cls: "vam-card-preview-label", text: t("ui.research_preview_label") });
    summary.createSpan({ cls: "vam-card-preview-text", text });
    summary.title = text;
  }
  /**
   * Streams the summary preview into the card itself. Text only: no render, nothing is saved. Once the preview is gone
   * (Stop, stale, failure, a retraction) the stored summary comes back; success is drawn by the note refresh.
   */
  /**
   * Whether a card lists the searches and pages of its running research: only before the answer preview arrives, and only
   * on a card with no summary of its own to show (a stored summary stays as it is).
   */
  private cardShowsSources(
    progress: ResearchProgress | undefined,
    note: Note | undefined
  ): progress is ResearchProgress {
    return (
      !!progress &&
      progress.stage !== "charts" &&
      !progress.preview?.summary &&
      !!(progress.sources?.length || (progress.stage === "searching" && progress.query)) &&
      (!note ||
        !(note.livingNode?.summary || note.summary).trim() ||
        isPlaceholder(note.livingNode?.summary || note.summary))
    );
  }
  /** The searches (the one running last) and pages of a research: up to three lines, else a count and the latest two. */
  private fillCardSources(list: HTMLElement, progress: ResearchProgress): void {
    list.empty();
    const items = [...(progress.sources ?? [])];
    const running = progress.stage === "searching" && progress.query;
    if (running && !items.some(item => item.kind === "search" && item.text === progress.query))
      items.push({ kind: "search", text: progress.query! });
    const shown = items.length > 3 ? items.slice(-2) : items;
    if (items.length > 3) {
      const searches = items.filter(item => item.kind === "search").length;
      list.createEl("li", {
        cls: "vam-card-sources-count",
        text: t("ui.research_sources_count_0_1", searches, items.length - searches)
      });
    }
    shown.forEach((item, index) => {
      const line = list.createEl("li", { cls: `vam-card-source is-${item.kind}` });
      if (index === shown.length - 1 && progress.stage !== "writing") line.addClass("is-current");
      setIcon(line.createSpan({ cls: "vam-card-source-icon" }), item.kind === "search" ? "search" : "file-text");
      line.createSpan({ cls: "vam-card-source-text", text: item.text, attr: { title: item.text } });
    });
  }
  /** Adds, refreshes or removes a card's source list in place as its research reports searches and pages. */
  private paintCardSources(path: string): void {
    const node = this.map?.nodes.find(item => item.path === path);
    const card = node && this.mapCanvas.cardEls.get(node.id);
    if (!node || !card) return;
    const progress = this.plugin.researchProgress?.get(path);
    let list = card.querySelector<HTMLElement>(".vam-card-sources");
    if (!this.cardShowsSources(progress, this.notes.get(node.id))) {
      if (!list) return;
      list.remove();
      this.fitKindShape(card, this.cardContext.shapeKindOf(node.id));
      return;
    }
    if (!list) {
      const title = card.querySelector<HTMLElement>(".vam-card-title");
      if (!title) return;
      card.querySelector(".vam-card-loading-bars")?.remove();
      list = card.createEl("ul", { cls: "vam-card-sources" });
      (card.querySelector(".vam-ai-question") ?? title).after(list);
    }
    this.fillCardSources(list, progress);
    this.fitKindShape(card, this.cardContext.shapeKindOf(node.id));
  }
  private paintCardPreview(path: string): void {
    const node = this.map?.nodes.find(item => item.path === path);
    const card = node && this.mapCanvas.cardEls.get(node.id);
    if (!node || !card) return;
    const title = card.querySelector<HTMLElement>(".vam-card-title");
    let summary = card.querySelector<HTMLElement>(".vam-card-summary");
    const text = this.plugin.researchProgress?.get(path)?.preview?.summary;
    if (text) {
      if (!summary && title) {
        summary = card.createEl("p", { cls: "vam-card-summary" });
        (card.querySelector(".vam-ai-question") ?? title).after(summary);
        this.arrangeCardCover(card);
      }
      if (!summary) return;
      this.paintPreviewLabel(card, true);
      if (!summary.hasClass("is-preview")) this.fillCardPreview(summary, text, false);
      else {
        summary.querySelector<HTMLElement>(".vam-card-preview-text")?.setText(text);
        summary.title = text;
      }
      this.fitKindShape(card, this.cardContext.shapeKindOf(node.id));
      return;
    }
    this.paintPreviewLabel(card, false);
    if (!summary?.hasClass("is-preview")) return;
    const note = this.notes.get(node.id);
    if (!note || isPlaceholder(note.summary)) summary.remove();
    else {
      summary.removeClass("is-preview");
      summary.setText(note.summary);
      summary.title = note.summary;
    }
    this.fitKindShape(card, this.cardContext.shapeKindOf(node.id));
  }
  /** The header's grey "Preview · not saved yet" label while a card streams an unsaved summary (V3.3 P1.2). */
  private paintPreviewLabel(card: HTMLElement, on: boolean): void {
    const header = card.querySelector<HTMLElement>(".vam-node-header");
    const old = header?.querySelector<HTMLElement>(".vam-status-preview");
    if (!header || on === !!old) return;
    if (old) {
      old.remove();
      return;
    }
    const label = header.createSpan({ cls: "vam-status vam-status-preview", text: t("ui.card_state_preview") });
    const check = header.querySelector<HTMLElement>(":scope > input");
    if (check) check.after(label);
    else header.prepend(label);
  }
  /** Plain text only (never Markdown): the answer being written, which nothing has saved yet. */
  private paintHoverResearch(): void {
    const hover = this.hoverResearch;
    if (!hover || !this.hoverCard) return;
    const preview = this.plugin.researchProgress?.get(hover.path)?.preview;
    hover.block.hidden = !preview;
    hover.summary.setText(preview?.summary ?? "");
    hover.detail.setText(preview?.detailTail ?? "");
    hover.detail.hidden = !preview?.detailTail;
  }
  /** Researched topics, plus Living Node cards whose result is current and valid; a card that needs a rerun does not count. */
  private researchedCount(): number {
    return (this.map?.nodes ?? []).filter(node => {
      const note = this.notes.get(node.id);
      if (note?.status === "completed") return true;
      return (
        !!note &&
        isAiCard(note) &&
        livingShownValidity(this.livingRun.livingValidity.get(node.id), note.livingNode?.damaged) === "valid"
      );
    }).length;
  }
  private renderResearchProgress(parent: HTMLElement): void {
    const nodes = this.map?.nodes ?? [];
    const done = this.researchedCount();
    const progress = parent.createDiv("vam-research-progress");
    progress.setAttr("role", "progressbar");
    progress.setAttr("aria-valuemin", "0");
    progress.setAttr("aria-valuemax", String(nodes.length));
    progress.setAttr("aria-valuenow", String(done));
    progress.setAttr("aria-label", t("ui.research_progress_0_of_1", done, nodes.length));
    progress.createSpan({
      cls: "vam-research-progress-label",
      text: t("ui.research_progress_0_of_1", done, nodes.length)
    });
    const fill = progress.createDiv("vam-research-progress-track").createDiv("vam-research-progress-fill");
    fill.style.width = `${nodes.length ? (done / nodes.length) * 100 : 0}%`;
    const running = nodes.filter(
      node => this.plugin.topicRuns.isBusy(node.path) || this.plugin.quickExpandPending?.has(node.path)
    ).length;
    if (running) progress.createSpan({ cls: "vam-status vam-status-running", text: t("ui.researching_0", running) });
  }
  /** The toolbar's ghost 「▶ 全部執行」: disabled without an AI card; while it runs a progress ring and "n / N", a press stops it. */
  private renderRunAllButton(parent: HTMLElement): void {
    if (aiCardsHidden()) return;
    const state = this.livingRun.shownPromptBatch();
    const button = parent.createEl("button", { cls: "vam-run-all", attr: { type: "button" } });
    if (state) {
      // Cards of a round run side by side, so n is the cards already finished, not "the one working now".
      const done = Math.min(state.finished, state.total);
      const known = !!state.planned && state.total > 0;
      const ring = createSvg("svg");
      ring.setAttribute("viewBox", "0 0 20 20");
      ring.addClass("vam-run-all-ring");
      const track = createSvg("circle");
      track.setAttribute("cx", "10");
      track.setAttribute("cy", "10");
      track.setAttribute("r", "8");
      track.addClass("vam-run-all-track");
      const arc = createSvg("circle");
      arc.setAttribute("cx", "10");
      arc.setAttribute("cy", "10");
      arc.setAttribute("r", "8");
      arc.setAttribute("pathLength", "100");
      arc.setAttribute("stroke-dasharray", `${known ? Math.round((state.finished / state.total) * 100) : 0} 100`);
      arc.addClass("vam-run-all-arc");
      ring.appendChild(track);
      ring.appendChild(arc);
      button.appendChild(ring);
      // "n / N" only once the round is planned and has cards to process.
      if (known) button.createSpan({ cls: "vam-run-all-count", text: `${done} / ${state.total}` });
      button.addClass("is-running");
      button.setAttr("aria-label", t("ui.ai_run_all_stop"));
      button.setAttr("title", t("ui.ai_run_all_stop"));
      button.addEventListener("click", () => this.livingRun.stopPromptBatch());
      return;
    }
    setIcon(button.createSpan("vam-run-all-icon"), "play");
    button.createSpan({ text: t("ui.ai_run_all") });
    const hasCard =
      !!this.map && !this.notesLoading() && hasAiCard(this.map.nodes, id => this.livingRun.promptNoteOf(id));
    if (!this.livingRun.canRunPrompts()) {
      button.disabled = true;
      button.setAttr("aria-disabled", "true");
      if (!hasCard && !this.notesLoading()) {
        button.setAttr("title", t("ui.ai_run_all_empty"));
        button.setAttr("aria-label", t("ui.ai_run_all_empty"));
      }
      return;
    }
    button.setAttr("aria-label", t("ui.ai_run_all"));
    button.addEventListener("click", () => this.whenEditing(() => this.livingRun.startPromptRun()));
  }
  /**
   * The toolbar's 「⚗ 全部研究」 beside 全部執行 (owner 2026-12-03, moved out of ⋯): it starts the run at once (no web choice: the AI
   * decides); while it runs it is 「■ 停止全部研究」.
   */
  private renderResearchAllButton(parent: HTMLElement): void {
    if (!this.map) return;
    const proofing = this.proofRuns.isRunning(this.treeProofKey());
    const running = proofing || this.researchAllRuns.isRunning(this.runAvailability.researchAllKey());
    const button = parent.createEl("button", { cls: "vam-research-all vam-header-wide", attr: { type: "button" } });
    // While 全部校對 runs this key is its progress, and a press stops it.
    const label = proofing
      ? this.proof?.total
        ? t("ui.tree_proof_running_0_1", this.proof.done, this.proof.total)
        : t("ui.tree_proof_running")
      : t(running ? "ui.research_all_stop" : "ui.research_all");
    setIcon(button.createSpan("vam-run-all-icon"), running ? "square" : "flask-conical");
    // The word hides in a pane under 900px (only the icon stays, the toolbar keeps one row); the name stays for the tooltip.
    button.createSpan({ cls: "vam-research-all-label", text: label });
    button.setAttr("aria-label", label);
    button.setAttr("title", label);
    if (running) button.addClass("is-running");
    if (!running && this.zonesAllowed()) {
      // The arrow beside it opens 全部校對 (with the number of cards the user changed).
      const more = this.iconButton(parent, "chevron-down", t("ui.tree_proof_more"), event =>
        this.openTreeProofMenu(event, more)
      );
      more.addClass("vam-research-all-more");
      more.addClass("vam-header-wide");
    }
    button.addEventListener("click", () => {
      if (this.proofRuns.isRunning(this.treeProofKey())) {
        this.stopTreeProof();
        return;
      }
      // Looked at again on the press: the run may have ended since the header was drawn.
      if (researchAllMenu(this.researchAllRuns.isRunning(this.runAvailability.researchAllKey()))[0]?.kind === "stop") {
        this.stopResearchAll();
        return;
      }
      this.pressResearchAll(button);
    });
  }
  /**
   * 全部研究 pressed: one tree (or none to choose from) starts at once; two or more open the picker under `anchor`. `proof`: the same
   * steps for 全部校對 (it is not offered where the trees get no areas).
   */
  private pressResearchAll(anchor: HTMLElement, proof = false): void {
    if (!this.map || (proof && (!this.zonesAllowed() || this.treeProofBlocked()))) return;
    this.treePicker?.pop.close();
    const trees = pickableTrees(
      this.subtreePlanNodes(),
      id => this.isQuestionRootId(id),
      id => this.isFinalQuestionId(id)
    );
    const start = (roots?: readonly string[]): void =>
      void (proof ? this.startTreeProof(roots) : this.startResearchAll(roots));
    if (trees.length < 2) {
      start();
      return;
    }
    const host = this.contentEl.querySelector?.<HTMLElement>(".vam-canvas-overlay") ?? this.contentEl;
    const mapId = this.map.id;
    const { selected, multiSelected } = this.selection.state;
    const picked = pickedFirst(
      this.subtreePlanNodes(),
      trees,
      multiSelected.size ? multiSelected : selected ? [selected] : []
    );
    const pop = openTreePicker(host, anchor, {
      title: t(proof ? "ui.tree_proof_pick_title" : "ui.research_all_pick_title"),
      buttonText: t(proof ? "ui.tree_proof_pick_start" : "ui.research_all_pick_start"),
      trees,
      picked,
      onStart: roots => start(roots),
      onPick: roots => {
        if (this.treePicker?.pop !== pop) return;
        this.treePicker = { mapId, pop, picked: new Set(roots) };
        this.markPickedZones();
      },
      onClose: () => {
        if (this.treePicker?.pop !== pop) return;
        this.treePicker = null;
        pop.el.ownerDocument?.removeEventListener("pointerdown", outside, true);
        this.markPickedZones();
      }
    });
    const outside = (event: PointerEvent): void => {
      const target = event.target as Node | null;
      if (
        target &&
        !pop.el.contains(target) &&
        !anchor.contains(target) &&
        !this.researchAllButtons().some(b => b.contains(target))
      )
        pop.close();
    };
    pop.el.ownerDocument?.addEventListener("pointerdown", outside, true);
    this.treePicker = { mapId, pop, picked: new Set(picked) };
    this.markPickedZones();
    this.placeTreePicker();
  }
  /** The toolbar's 全部研究 button and ⋯ (a click on them is not "outside" the picker). */
  private researchAllButtons(): HTMLElement[] {
    const found: HTMLElement[] = [];
    this.contentEl
      .querySelectorAll?.<HTMLElement>(".vam-research-all, .vam-research-all-more, .vam-map-actions-button")
      .forEach(el => found.push(el));
    return found;
  }
  /** Puts the picker just under the visible one of the toolbar's 全部研究 button and ⋯, inside its host. */
  private placeTreePicker(): void {
    const open = this.treePicker;
    if (!open) return;
    const anchor = this.researchAllButtons().find(b => b.getBoundingClientRect().width > 0);
    if (anchor) open.pop.setAnchor(anchor);
    const box = anchor?.getBoundingClientRect();
    const area = open.pop.el.parentElement?.getBoundingClientRect?.();
    if (!box || !area) return;
    const width = open.pop.el.offsetWidth || 0;
    open.pop.el.style.left = `${Math.max(0, Math.round(Math.min(box.left - area.left, area.width - width)))}px`;
    open.pop.el.style.top = `${Math.round(box.bottom - area.top + 4)}px`;
  }
  /** The control of the result panel that had the focus when a repaint took the panel out of the page. */
  private proofHeld: HTMLElement | null = null;
  /** Before a repaint: takes the picker out of the page; returns the control inside it that held the focus. */
  private detachTreePicker(): HTMLElement | null {
    const panel = this.proof?.panel;
    const active = this.contentEl?.ownerDocument?.activeElement ?? null;
    // The result panel holds the focus (Esc closes it): the focus goes back to it after the repaint.
    this.proofHeld = panel && active && panel.el.contains(active) ? (active as HTMLElement) : null;
    panel?.el.remove();
    const open = this.treePicker;
    if (!open) return null;
    const held = active && open.pop.el.contains(active) ? (active as HTMLElement) : null;
    open.pop.el.remove();
    return held;
  }
  /** After a repaint: puts the picker back under its button, or closes it when the map changed. */
  private remountTreePicker(held: HTMLElement | null): void {
    const open = this.treePicker;
    const panel = this.proof?.panel;
    if (panel) {
      this.contentEl?.querySelector?.<HTMLElement>(".vam-canvas-overlay")?.appendChild(panel.el);
      this.proofHeld?.focus();
    }
    this.proofHeld = null;
    if (!open) return;
    const overlay = this.contentEl?.querySelector?.<HTMLElement>(".vam-canvas-overlay");
    if (!this.map || this.map.id !== open.mapId || !overlay) {
      open.pop.close();
      return;
    }
    overlay.appendChild(open.pop.el);
    this.placeTreePicker();
    held?.focus();
  }
  /** Marks the areas of the trees ticked in the open picker (none marked when it is closed). */
  private markPickedZones(): void {
    const picked = this.treePicker?.picked;
    for (const [rootId, els] of this.mapCanvas.zoneEls)
      els.rect.parentElement?.classList.toggle("is-picked", !!picked?.has(rootId));
  }
  /** Runs a card-tool action unless a presentation is on: a presentation is read-only, so these entries do nothing. */
  private whenEditing(action: () => void): void {
    if (this.presentation || this.notesLoading()) return;
    action();
  }
  private button(parent: HTMLElement, text: string, action: () => void, disabled = false): HTMLButtonElement {
    const button = parent.createEl("button", { text });
    if (this.renderingCard) button.tabIndex = -1;
    button.disabled = disabled;
    button.addEventListener("click", event => {
      event.stopPropagation();
      action();
    });
    return button;
  }
  /**
   * Removes a topic (or its branch) to Unassigned in one undo step; `adopterId` first takes over its children (merge). It runs in the
   * plugin's write queue like the right-click removal, so a book run's state write (also queued) never reads Map.md before the removal
   * and saves it after (which put the removed card back on the map while its note sat in Unassigned). Callers already in the queue use
   * {@link removeInQueue}.
   */
  removeToUnassigned(node: MapNode, branch: boolean, adopterId?: string): Promise<void> {
    return this.plugin.mutate(() => this.removeInQueue(node, branch, adopterId));
  }
  /** {@link removeToUnassigned} for a caller that already holds the write queue. */
  private async removeInQueue(node: MapNode, branch: boolean, adopterId?: string): Promise<void> {
    await this.removeToUnassignedEntry(node, branch, adopterId);
  }
  /** The same, handing back the undo step it pushed (undefined when nothing was removed). */
  private async removeToUnassignedEntry(
    node: MapNode,
    branch: boolean,
    adopterId?: string
  ): Promise<TransactionEntry | undefined> {
    // Already gone (a second press queued before the first removal landed): no write, no undo step, no notice.
    if (!this.map?.nodes.some(item => item.id === node.id)) return;
    const before = clone(this.map),
      ids = branch ? new Set([node.id, ...descendants(before.nodes, node.id)]) : new Set([node.id]);
    if (!this.runAvailability.mergeUnlocked(adopterId ? [...ids, adopterId] : ids)) return;
    const consumers = await livingRemovalConsumers(this.app, this.plugin.repo, before, ids);
    const removed = before.nodes.filter(item => ids.has(item.id)),
      parkFolder = this.plugin.repo.topicFolder(this.path, "Unassigned");
    const tx = this.mapWrite.beginMapTransaction();
    // A card whose note file is already gone is only taken off the map: there is nothing to park.
    for (const item of removed)
      if (this.app.vault.getAbstractFileByPath(item.path)) tx.park(item.path, parkFolder, before.id, "unassigned");
    const entry = await tx
      .editMap(this.path, map => {
        const adopted = new Set<string>();
        if (adopterId)
          for (const item of map.nodes)
            if (item.parentId === node.id) {
              item.parentId = adopterId;
              adopted.add(item.id);
              for (const id of descendants(map.nodes, item.id)) adopted.add(id);
            }
        map.nodes = removeNodes(map.nodes, node.id, branch);
        if (adopterId) {
          removeRelationsForTopics(
            map,
            [...ids].filter(id => id !== node.id)
          );
          this.takeRetargetDrops(retargetRelationsToTopic(map, [node.id], adopterId));
        } else removeRelationsForTopics(map, ids);
        this.dropTextLinks(map, ids);
        if (adopterId && adopted.size) {
          const adopter = map.nodes.find(item => item.id === adopterId);
          if (adopter) adopter.collapsed = false;
          this.mapLayout.arrangeBranch(map, adopterId, adopted, undefined);
        }
      })
      .commit();
    this.selection.afterRemove();
    this.history.push(entry);
    if (adopterId) this.mergeFlow.noticeDroppedCycles();
    await this.mapWrite.refreshAfterSavedChange();
    this.noticeLivingRemoval(consumers);
    return entry;
  }
  /** A card and everything below it. */
  private branchIds(id: string): string[] {
    return [id, ...(this.map ? descendants(this.map.nodes, id) : [])];
  }
  /** The run of key removals the showing Notice reports; a removal inside it replaces that Notice. */
  private removalRun: { notice: Notice; entries: Action[]; titles: string[]; until: number } | null = null;
  /**
   * The Undo notice of a removal by key. While the last one still shows and nothing else entered the history since,
   * the new removal joins it: one Notice with the count and "Undo all", which undoes the whole run (approved mockup,
   * 2026-11-08, option A). Mod+Z still undoes one card at a time.
   */
  private removalNotice(title: string, previous: Action | undefined): void {
    const entry = this.history.undoEntry;
    if (!entry || entry === previous) return;
    const prior = this.removalRun;
    const joins = !!prior && prior.until > Date.now() && prior.entries.at(-1) === previous;
    prior?.notice.hide();
    const entries = joins ? [...prior.entries, entry] : [entry],
      titles = joins ? [...prior.titles, title] : [title];
    const names = titles.slice(0, 3).join(t("ui.list_separator")) + (titles.length > 3 ? "…" : "");
    const message =
      entries.length === 1
        ? t("ui.removed_0_undo_available", title)
        : t("ui.removed_0_cards_1_undo_available", String(entries.length), names);
    const notice = backgroundResultNotice(
      message,
      {
        label: entries.length === 1 ? t("ui.undo") : t("ui.undo_all"),
        open: () => {
          if (this.removalRun?.notice === notice) this.removalRun = null;
          if (this.closed || this.history.undoEntry !== entries.at(-1)) return;
          // Newest first; stops at the first step that is no longer on top (an outside change or a failed undo).
          this.enqueue(async () => {
            for (const step of [...entries].reverse()) {
              if (this.history.undoEntry !== step) return;
              await this.travel(false);
            }
          });
        }
      },
      MERGE_DONE_NOTICE_MS
    );
    this.removalRun = { notice, entries, titles, until: Date.now() + MERGE_DONE_NOTICE_MS };
  }
  /** A removal that hands its links to another card records what was dropped, like a merge does. */
  private takeRetargetDrops(result: { droppedCycles: number; droppedSamePair: number }): void {
    this.mergeFlow.takeRetargetDrops(result);
  }
  private selectedRoots(): MapNode[] {
    if (!this.map) return [];
    return this.map.nodes.filter(
      node =>
        this.selection.state.multiSelected.has(node.id) &&
        !this.map!.nodes.some(
          parent =>
            this.selection.state.multiSelected.has(parent.id) && descendants(this.map!.nodes, parent.id).has(node.id)
        )
    );
  }
  private confirmRemoveSelected(): void {
    if (!this.runAvailability.mergeUnlocked(this.selectedRoots().flatMap(root => this.branchIds(root.id)))) return;
    new ChoiceModal(
      this.app,
      t("ui.remove_selected_topics"),
      t("ui.selected_branches_leave_the_map_their_notes_move_to_unassign"),
      [{ label: t("ui.confirm_removal"), warning: true, action: () => this.enqueue(() => this.removeSelected()) }]
    ).open();
  }
  /**
   * Delete or Backspace on a focused card. A leaf leaves the map at once with an Undo notice (it only moves to
   * Unassigned); a card with subtopics asks first, exactly like the remove tool.
   */
  private removeByKey(node: MapNode): void {
    const map = this.map;
    if (!map) return;
    if (map.nodes.some(item => item.parentId === node.id)) {
      this.confirmRemoveNode(node);
      return;
    }
    if (!this.runAvailability.mergeUnlocked([node.id])) return;
    const title = this.notes.get(node.id)?.title ?? node.path;
    // Focus moves to the next sibling, else the previous one, else the parent, so the keyboard user stays in the tree.
    const siblings = map.nodes.filter(item => (item.parentId ?? null) === (node.parentId ?? null));
    const at = siblings.findIndex(item => item.id === node.id);
    const next = siblings[at + 1] ?? siblings[at - 1] ?? map.nodes.find(item => item.id === node.parentId);
    this.enqueue(async () => {
      const previous = this.history.undoEntry;
      this.mapCanvas.focusNodeId = next?.id ?? null;
      try {
        await this.removeInQueue(node, false);
      } finally {
        this.mapCanvas.focusNodeId = null;
      }
      this.removalNotice(title, previous);
    });
  }
  /** The delete confirmation. `hooks` lets a caller run the chosen removal itself and hear about a cancel. */
  private confirmRemoveNode(
    node: MapNode,
    hooks: { run?: (work: () => Promise<void>) => void; dismissed?: () => void } = {}
  ): void {
    // Refused at the door: the dialog does not open for a card that is merging (or has merging cards in its branch).
    if (!this.runAvailability.mergeUnlocked(this.branchIds(node.id))) {
      hooks.dismissed?.();
      return;
    }
    const run = hooks.run ?? ((work: () => Promise<void>) => this.enqueue(work));
    new ChoiceModal(
      this.app,
      t("ui.remove_from_map"),
      t("ui.the_note_will_move_to_this_topic_s_unassigned_folder_you_can"),
      [
        {
          label: t("ui.remove_only_this_node_children_become_roots"),
          warning: true,
          action: () => run(() => this.removeInQueue(node, false))
        },
        {
          label: t("ui.remove_entire_branch"),
          warning: true,
          action: () => run(() => this.removeInQueue(node, true))
        }
      ],
      hooks.dismissed
    ).open();
  }
  /** True when this map's references may be changed here: the branch-edit gate (not AIM, not picking, not loading). */
  private canEditKnowledgeRefs(): boolean {
    if (!this.plugin?.settings) return false;
    return !this.presentation && !this.map?.aim && !this.clipboardReadOnly();
  }
  /**
   * A change in the vault: what the references resolved to is dropped (only the ones read from `path`, when it is given) and read
   * again once. Nothing is written; the next paint shows the original as it is now.
   */
  private invalidateKnowledgeRefs(path?: string): void {
    if (this.closed || !this.map || !this.refResolved.size) return;
    if (path !== undefined) {
      const used = [...this.refResolved.values()].some(
        item => item.ok && (item.mapPath === path || item.notePath === path)
      );
      if (!used) return;
    }
    this.refResolved = new Map();
    this.scheduleKnowledgeRefResolve();
  }
  private scheduleKnowledgeRefResolve(): void {
    if (this.refResolveTimer !== null) return;
    this.refResolveTimer = window.setTimeout(() => {
      this.refResolveTimer = null;
      void this.resolveKnowledgeRefsNow();
    }, 0);
  }
  /** Reads every visible reference of the open map against the vault now; repaints the reference layer when it is done. */
  private async resolveKnowledgeRefsNow(): Promise<void> {
    const map = this.map;
    if (!map || this.closed) return;
    const refs = visibleKnowledgeRefs(map);
    const seq = ++this.refResolveSeq;
    if (!refs.length) {
      this.refResolved = new Map();
      return;
    }
    let found: Map<string, RefResolution>;
    try {
      found = await resolveKnowledgeRefs(refs, this.plugin.repo.knowledgeRefIO());
    } catch {
      found = new Map(refs.map(ref => [ref.id, { ok: false, reason: "missing" }]));
    }
    if (this.closed || seq !== this.refResolveSeq || this.map?.id !== map.id) return;
    this.refResolved = found;
    this.paintKnowledgeRefs();
    // The connector to a reference, and a relation line to one, are redrawn once the reference has resolved.
    this.drawEdges();
  }
  /**
   * Draws the references of the open map in a layer after the cards. They are not cards of the map: they live in
   * `map.knowledgeRefs`, hang at an offset from their parent card, and show what the original says only while it is usable.
   */
  private paintKnowledgeRefs(): void {
    this.refLayerEl?.remove();
    this.refLayerEl = null;
    this.refEls.clear();
    this.refCardEls.clear();
    const stage = this.mapCanvas.stageEl,
      map = this.map;
    if (!stage || !map) return;
    const refs = visibleKnowledgeRefs(map);
    if (!refs.length) return;
    const shown = new Map(this.canvasNodes().map(node => [node.id, node]));
    const layer = stage.createDiv("vam-knowledge-refs");
    layer.setAttr("role", "group");
    layer.setAttr("aria-label", t("ui.knowledge_ref_group"));
    this.refLayerEl = layer;
    const editable = this.canEditKnowledgeRefs();
    let missing = false;
    for (const ref of refs) {
      const parent = shown.get(ref.parentId);
      if (!parent) continue;
      const found = this.refResolved.get(ref.id);
      if (!found) missing = true;
      const el = layer.createDiv("vam-knowledge-ref");
      el.dataset.refId = ref.id;
      this.refCardEls.set(ref.id, { el, parentId: ref.parentId });
      if (found?.ok) this.refEls.set(ref.id, el);
      el.setAttr("role", "note");
      el.tabIndex = 0;
      el.style.left = `${parent.x + ref.x}px`;
      el.style.top = `${parent.y + ref.y}px`;
      if (!found) el.addClass("is-loading");
      else if (!found.ok) el.addClass("is-unavailable");
      // The title and the map name come from other files: they only ever go in through setText and setAttr.
      el.createDiv({
        cls: "vam-knowledge-ref-source",
        text: found?.ok ? t("ui.knowledge_ref_from_0", found.mapTitle) : ""
      });
      const body = el.createDiv("vam-knowledge-ref-title");
      if (!found) body.setText(t("ui.knowledge_ref_loading"));
      else if (found.ok) body.setText(found.title);
      else body.setText(t("ui.knowledge_ref_unavailable"));
      el.setAttr(
        "aria-label",
        found?.ok ? t("ui.knowledge_ref_aria_0", found.title) : t("ui.knowledge_ref_aria_unavailable")
      );
      if (found?.ok) {
        el.addEventListener("click", () => void this.openKnowledgeRef(ref));
      } else if (found && editable) {
        const remove = el.createEl("button", {
          cls: "vam-knowledge-ref-remove",
          text: t("ui.knowledge_ref_remove"),
          attr: { type: "button" }
        });
        remove.addEventListener("click", event => {
          event.stopPropagation();
          this.enqueue(() => this.removeKnowledgeRefById(ref.id));
        });
      }
      el.addEventListener("keydown", event => {
        if (event.target !== el || event.isComposing || event.ctrlKey || event.metaKey || event.altKey) return;
        if (event.key === "Enter" && found?.ok) {
          event.preventDefault();
          event.stopPropagation();
          void this.openKnowledgeRef(ref);
          return;
        }
        if (!editable) return;
        if (event.key === "Delete" || event.key === "Backspace") {
          event.preventDefault();
          event.stopPropagation();
          this.enqueue(() => this.removeKnowledgeRefById(ref.id));
          return;
        }
        const step = event.shiftKey ? 50 : 10,
          arrow = (
            { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] } as Record<
              string,
              [number, number]
            >
          )[event.key];
        if (!arrow) return;
        event.preventDefault();
        event.stopPropagation();
        this.enqueue(() => this.moveKnowledgeRefBy(ref.id, arrow[0], arrow[1]));
      });
      if (editable) this.enableKnowledgeRefDrag(el, ref);
    }
    if (missing) this.scheduleKnowledgeRefResolve();
  }
  /** A drag of a reference: the offset from its parent card is written as one undo step. A press that does not move opens it. */
  private enableKnowledgeRefDrag(el: HTMLElement, ref: KnowledgeRef): void {
    el.addEventListener("pointerdown", event => {
      if (event.button !== 0 || !this.map || (event.target as Element).closest("button")) return;
      const start = { x: event.clientX, y: event.clientY },
        zoom = this.map.viewport.zoom || 1,
        from = { left: el.style.left, top: el.style.top };
      const origin = { x: parseFloat(from.left), y: parseFloat(from.top) };
      let dx = 0,
        dy = 0;
      el.setPointerCapture?.(event.pointerId);
      const move = (e: PointerEvent): void => {
        dx = (e.clientX - start.x) / zoom;
        dy = (e.clientY - start.y) / zoom;
        el.style.left = `${origin.x + dx}px`;
        el.style.top = `${origin.y + dy}px`;
        this.placeRefConnector(ref.id);
      };
      followPointerDrag(el, {
        move,
        release: (): void => {
          if (Math.hypot(dx, dy) < 1) return;
          event.stopPropagation();
          el.addClass("is-dragged"); // the click that follows a drag must not open it
          window.setTimeout(() => el.removeClass("is-dragged"), 0);
          this.enqueue(() => this.moveKnowledgeRefBy(ref.id, Math.round(dx), Math.round(dy)));
        },
        cancel: (): void => {
          el.style.left = from.left;
          el.style.top = from.top;
          this.placeRefConnector(ref.id);
        }
      });
    });
    el.addEventListener(
      "click",
      event => {
        if (el.hasClass("is-dragged")) event.stopImmediatePropagation();
      },
      true
    );
  }
  /** Moves a reference by an offset: one undo step, written through the map transaction; refused while cards are locked. */
  private async moveKnowledgeRefBy(id: string, dx: number, dy: number): Promise<void> {
    const map = this.map;
    const ref = map ? readKnowledgeRefs(map).find(item => item.id === id) : undefined;
    if (!map || !ref || !this.canEditKnowledgeRefs() || !this.runAvailability.mergeUnlocked([ref.parentId])) return;
    await this.mapWrite.mapChange(change => {
      const current = readKnowledgeRefs(change).find(item => item.id === id);
      if (current) moveKnowledgeRef(change, id, current.x + dx, current.y + dy);
    }, false);
  }
  /** The paths each resolved reference was read from, in memory only: written to a map file only inside a reference transaction. */
  private knownRefPaths(): Map<string, string> {
    return new Map(
      [...this.refResolved].flatMap(([id, item]) => (item.ok ? [[id, item.mapPath] as [string, string]] : []))
    );
  }
  private async removeKnowledgeRefById(id: string): Promise<void> {
    const map = this.map;
    const ref = map ? readKnowledgeRefs(map).find(item => item.id === id) : undefined;
    if (!map || !ref || !this.canEditKnowledgeRefs() || !this.runAvailability.mergeUnlocked([ref.parentId])) return;
    const paths = this.knownRefPaths();
    await this.mapWrite.mapChange(change => {
      if (removeKnowledgeRef(change, id)) refreshPathHints(change, paths);
    }, false);
  }
  /** Re-reads the original now (with its text) and shows it in a read-only window; says why when it cannot be used. */
  private async openKnowledgeRef(ref: KnowledgeRef): Promise<void> {
    const result = (await resolveKnowledgeRefs([ref], this.plugin.repo.knowledgeRefIO(), { withBody: true })).get(
      ref.id
    );
    if (this.closed) return;
    if (!result?.ok) {
      new Notice(t(result?.reason === "ambiguous" ? "ui.knowledge_ref_ambiguous" : "ui.knowledge_ref_unusable"));
      this.invalidateKnowledgeRefs();
      return;
    }
    new (class extends Modal {
      onOpen(): void {
        this.modalEl.addClass("vam-topic-modal", "vam-knowledge-ref-modal");
        this.contentEl.createEl("h3", { text: result.title });
        this.contentEl.createDiv({
          cls: "vam-knowledge-ref-source",
          text: t("ui.knowledge_ref_from_0", result.mapTitle)
        });
        this.contentEl.createEl("p", { cls: "vam-knowledge-ref-hint", text: t("ui.knowledge_ref_modal_hint") });
        if (result.summary) this.contentEl.createEl("p", { cls: "vam-knowledge-ref-summary", text: result.summary });
        if (result.detail) this.contentEl.createDiv({ cls: "vam-knowledge-ref-detail", text: result.detail });
      }
    })(this.app).open();
  }
  /** "Copy as reference": only the identity of this card is remembered (in memory); the clipboard text is not used. */
  private copyAsKnowledgeRef(node: MapNode): void {
    const map = this.map;
    if (!map) return;
    sessionFor(this.plugin).recordReference({ mapId: map.id, nodeId: node.id, mapPath: this.path });
    new Notice(t("ui.knowledge_ref_copied"));
  }
  /** The one entry for adding a reference under `parentId` (the menu paste today; the cross-map search later). */
  private async addKnowledgeRef(
    target: { mapId: string; nodeId: string; mapPath: string },
    parentId: string
  ): Promise<void> {
    const map = this.map;
    if (!map) return;
    if (this.clipboardReadOnly()) {
      new Notice(t("ui.clipboard_paste_readonly"));
      return;
    }
    if (!this.canEditKnowledgeRefs()) return;
    if (!this.runAvailability.mergeUnlocked([parentId])) return;
    const check = checkAddKnowledgeRef(map, { mapId: target.mapId, nodeId: target.nodeId, parentId });
    if (check === "self") {
      new Notice(t("ui.knowledge_ref_self"));
      return;
    }
    if (check === "duplicate") {
      new Notice(t("ui.knowledge_ref_duplicate"));
      return;
    }
    if (check !== "ok") return;
    // The remembered card is read again now: a card that cannot be used is not referenced.
    const probe = (
      await resolveKnowledgeRefs(
        [{ id: "probe", mapId: target.mapId, nodeId: target.nodeId, pathHint: target.mapPath }],
        this.plugin.repo.knowledgeRefIO()
      )
    ).get("probe");
    if (this.closed || !this.map || this.map.id !== map.id) return;
    if (!probe?.ok) {
      new Notice(t(probe?.reason === "ambiguous" ? "ui.knowledge_ref_ambiguous" : "ui.knowledge_ref_unusable"));
      return;
    }
    const shown = this.canvasNodes();
    const parent = shown.find(node => node.id === parentId);
    const siblings = visibleKnowledgeRefs(map).filter(ref => ref.parentId === parentId).length;
    // Right of the parent card; when it already has child cards, in their column just below the lowest one.
    const kids = parent ? shown.filter(node => node.parentId === parentId) : [];
    const below = kids.length
      ? {
          x: Math.min(...kids.map(kid => kid.x)) - parent!.x,
          y:
            Math.max(...kids.map(kid => kid.y + (this.mapLayout.cardHeightOf(kid.id) ?? DEFAULT_CARD_HEIGHT))) -
            parent!.y +
            24
        }
      : null;
    const at = {
      x: below?.x ?? (parent ? this.mapLayout.topicBox(parent).w : CARD_WIDTH) + 40,
      y: (below?.y ?? 0) + siblings * 90
    };
    if (parent) {
      // Then down, past whatever card or reference it would cover (a reference counts as 260×60, its widest).
      const byId = new Map(shown.map(node => [node.id, node]));
      const roots = this.mapLayout.rootsOf(map);
      const boxes = [
        ...shown.map(node => this.mapLayout.topicBox(node, DEFAULT_CARD_HEIGHT, map, roots)),
        ...visibleKnowledgeRefs(map).flatMap(item => {
          const owner = byId.get(item.parentId);
          return owner ? [{ x: owner.x + item.x, y: owner.y + item.y, w: 260, h: 60 }] : [];
        })
      ];
      for (let step = 0; step <= boxes.length; step++) {
        const x = parent.x + at.x,
          y = parent.y + at.y;
        const hit = boxes.find(box => x < box.x + box.w && box.x < x + 260 && y < box.y + box.h && box.y < y + 60);
        if (!hit) break;
        at.y = hit.y + hit.h + 24 - parent.y;
      }
    }
    const ref: KnowledgeRef = {
      id: `ref-${crypto.randomUUID()}`,
      mapId: target.mapId,
      nodeId: target.nodeId,
      parentId,
      x: at.x,
      y: at.y,
      pathHint: probe.mapPath,
      ...(probe.revision ? { revision: probe.revision } : {})
    };
    const paths = this.knownRefPaths();
    paths.set(ref.id, probe.mapPath);
    await this.mapWrite.mapChange(change => {
      if (checkAddKnowledgeRef(change, { mapId: ref.mapId, nodeId: ref.nodeId, parentId }) !== "ok") return;
      appendKnowledgeRef(change, ref);
      refreshPathHints(change, paths);
    }, false);
    this.refResolved.set(ref.id, probe);
    this.paintKnowledgeRefs();
    this.drawEdges();
  }
  /** "Paste reference" under a card: uses only what "Copy as reference" remembered. */
  private pasteKnowledgeRef(parentId: string | null): void {
    const target = sessionFor(this.plugin).getReference();
    if (!target) return;
    if (!parentId) {
      new Notice(t("ui.knowledge_ref_need_card"));
      return;
    }
    this.enqueue(() => this.addKnowledgeRef(target, parentId));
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
      presentation: () => this.presentation,
      notesLoading: () => this.notesLoading(),
      pictureFollowers: (map, seeds) => this.pictureFollowers(map, seeds),
      shiftFollowers: (map, follow, dx, dy, done) => this.shiftFollowers(map, follow, dx, dy, done)
    }));
  }
  /**
   * Draws the map's free images in one layer at the end of the stage, so Tab reaches them after the topic cards and
   * they paint behind the cards. A file that cannot be found shows a named placeholder; the item stays in the map.
   */
  private renderCanvasItems(): void {
    // A repaint replaces the dragged dot, so its events would never arrive: drop the drag without writing.
    this.anchorDragCancel?.(false);
    const stage = this.mapCanvas.stageEl,
      items = this.map?.canvasItems ?? [];
    if (!stage || (!items?.length && !this.pendingSummary)) {
      if (this.textNodes.linkingTextId) this.textNodes.cancelLinking(false); // the block it was waiting for is gone
      if (this.placing) this.cancelPlacing(false);
      if (this.picking) this.cancelPicking(false);
      if (this.suspendSummaryEdit) this.suspendSummaryEdit();
      this.summaryEditDraft = null;
      return;
    }
    const editable = this.canvasItemEdits.canEditCanvasItems();
    if (this.picking && !editable) this.cancelPicking(false);
    const layer = items.some(item => item.kind === "image" || isAnnotatedImage(item))
      ? stage.createDiv("vam-canvas-items")
      : null;
    layer?.setAttr("role", "group");
    layer?.setAttr("aria-label", t("ui.canvas_images_group"));
    this.mapCanvas.canvasImageEls = new Map();
    const rooted = this.map ? imageRoots(items, this.map.nodes) : null;
    for (const item of items) {
      if ((item.kind !== "image" && !isAnnotatedImage(item)) || !layer) continue;
      const image = item as ImageItem | AnnotatedImageItem,
        annotated = isAnnotatedImage(image) ? image : null,
        name = image.path.split("/").pop() ?? image.path,
        // The note and the file name are untrusted: they only ever go in through setText and setAttr.
        label = annotated ? this.planPreview.label(annotated, name) : t("ui.canvas_image_label", name),
        el = layer.createDiv(annotated ? "vam-canvas-image is-annotated" : "vam-canvas-image");
      el.dataset.itemId = image.id;
      this.mapCanvas.canvasImageEls.set(image.id, el);
      // An annotated image holds focusable anchors, which an `img` role would flatten to presentation: it is a group.
      el.setAttr("role", annotated ? "group" : "img");
      el.setAttr("aria-label", label);
      el.tabIndex = 0;
      el.style.left = `${image.x}px`;
      el.style.top = `${image.y}px`;
      el.style.width = `${image.w}px`;
      el.style.height = `${image.h}px`;
      const file = this.app.vault.getAbstractFileByPath(image.path);
      const source = file instanceof TFile ? this.app.vault.getResourcePath?.(file) : undefined;
      // A picture with a root topic has its title bar in the root's card (renderNode); only one without keeps this bar.
      if (annotated && !rooted?.has(annotated.id)) this.renderAnnotatedBar(el, annotated, name);
      let picture: HTMLElement | null = null;
      const placeholder = (): void => {
        // An annotated image keeps its title bar (and handle) when the picture is missing.
        if (annotated) picture?.remove();
        else el.empty();
        el.addClass("is-missing");
        el.createSpan({ text: name });
      };
      if (!source) placeholder();
      else {
        const img = el.createEl("img", { attr: { src: source, alt: "", draggable: "false" } });
        picture = img;
        img.addEventListener("error", placeholder);
      }
      if (annotated) this.renderAnchors(el, annotated, editable);
      // The outline is the chip's twin: it follows the picture selection of the chat, not the keyboard focus (a picture that kept
      // focus after Esc has no chip, so it has no outline; a press or focus on it selects it again).
      el.toggleClass("is-selected", this.chatPicture.chatImageId === image.id);
      el.addEventListener("focus", () => this.chatPicture.pickChatImage(image.id));
      // click, not pointerdown: a read-only picture (selection mode, AIM) takes no pointerdown of its own.
      el.addEventListener("click", () => this.chatPicture.pickChatImage(image.id));
      if (!editable) continue;
      const handle = el.createDiv("vam-canvas-image-handle");
      handle.setAttr("aria-hidden", "true");
      this.enableCanvasItemDrag(el, handle, image);
      el.addEventListener("keydown", event => {
        if (event.target !== el) return; // keys of an anchor are the anchor's own
        if (event.isComposing || event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return;
        if (event.key === "Enter" && annotated) {
          event.preventDefault();
          event.stopPropagation();
          this.startPlacingAnchor(image.id);
          return;
        }
        if (event.key !== "Delete" && event.key !== "Backspace") return;
        event.preventDefault();
        event.stopPropagation();
        this.enqueue(() => this.canvasItemEdits.removeCanvasItem(image.id));
      });
      if (this.mapCanvas.focusItemId === image.id) {
        this.mapCanvas.focusItemId = null;
        el.focus({ preventScroll: true });
      }
    }
    if (this.placing) {
      if (editable && this.mapCanvas.canvasImageEls.has(this.placing.imageId)) this.bindPlacing(stage);
      else this.cancelPlacing(false);
    }
    this.textNodes.renderTextNodes(stage, items);
    this.renderBoundaries(stage, items, editable);
    this.renderSummaries(stage, items);
    this.mapCanvas.focusItemId = null;
    this.focusAnchorRef = null;
  }
  /** The anchors of one annotated image. Only anchors with a 2D position are drawn; the others stay in the data untouched. */
  private renderAnchors(el: HTMLElement, image: AnnotatedImageItem, editable: boolean): void {
    for (const anchor of image.anchors) {
      if (!isImage2dAnchor(anchor)) continue;
      const links = (image.relations ?? []).filter(r => r.from === anchor.id || r.to === anchor.id).length;
      const ref = `${image.id}\u0000${anchor.id}`;
      const topicsHidden = links > 0 && !!this.hiddenAnchors?.has(ref);
      const dot = el.createEl("button", {
        cls: links ? (topicsHidden ? "vam-anchor is-linked is-topics-hidden" : "vam-anchor is-linked") : "vam-anchor",
        attr: { type: "button" }
      });
      // A linked anchor is a toggle: a click hides or shows the topics it links to.
      if (links) dot.setAttr("aria-pressed", topicsHidden ? "true" : "false");
      dot.dataset.anchorId = anchor.id;
      this.anchorDots.set(`${image.id}\u0000${anchor.id}`, dot);
      dot.tabIndex = 0;
      // Only numbers reach the style: the position is clamped 0-1 by the data layer.
      dot.style.left = `${Math.round(anchor.at.x * 1e6) / 1e4}%`;
      dot.style.top = `${Math.round(anchor.at.y * 1e6) / 1e4}%`;
      const hiddenCount = topicsHidden
        ? anchorHiddenTopicIds(this.map?.canvasItems ?? [], this.map?.nodes ?? [], new Set([ref])).size
        : 0;
      const state = topicsHidden
        ? t("ui.anchor_topics_hidden", hiddenCount)
        : links
          ? t("ui.anchor_links", links)
          : t("ui.anchor_unlinked");
      // The note is untrusted: only setAttr / text reach the page.
      dot.setAttr(
        "aria-label",
        t("ui.anchor_aria_0_1", anchor.note ? t("ui.anchor_label", anchor.note) : t("ui.anchor_label_empty"), state)
      );
      const tip = dot.createSpan("vam-anchor-tip");
      tip.id = `vam-anchor-tip-${++this.anchorTipSeq}`;
      tip.setAttr("id", tip.id);
      tip.setAttr("role", "tooltip");
      if (anchor.note) tip.createSpan({ text: anchor.note, cls: "vam-anchor-tip-note" });
      // The tooltip says what a click does; the label does not (aria-pressed already says it is a toggle).
      tip.createSpan({
        text: links && !topicsHidden ? `${state}${t("ui.anchor_click_to_hide")}` : state,
        cls: "vam-anchor-tip-links"
      });
      dot.setAttr("aria-describedby", tip.id);
      // A click on an anchor never selects or drags the image.
      dot.addEventListener("pointerdown", event => event.stopPropagation());
      dot.addEventListener("click", event => {
        event.stopPropagation();
        if (this.anchorClickSuppressed) {
          this.anchorClickSuppressed = false;
          return;
        }
        if (links) this.toggleAnchorTopics(image.id, anchor.id);
      });
      // Pointing at or focusing an anchor highlights the lines that leave it, like selecting a topic does for its own.
      const mark = (on: boolean): void => {
        if (on) this.hoverAnchor = ref;
        else if (this.hoverAnchor === ref) this.hoverAnchor = null;
        else return;
        this.syncRelationClasses();
      };
      for (const [name, on] of [
        ["pointerenter", true],
        ["pointerleave", false],
        ["focus", true],
        ["blur", false]
      ] as const)
        dot.addEventListener(name, () => mark(on));
      if (this.focusAnchorRef === ref) {
        this.focusAnchorRef = null;
        dot.focus({ preventScroll: true });
      }
      if (!editable) continue;
      dot.addClass("is-draggable");
      this.enableAnchorDrag(dot, el, image, anchor.id, anchor.at, ref);
      dot.addEventListener("keydown", event => {
        if (event.isComposing || event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return;
        if (event.key === "Enter") {
          event.preventDefault();
          event.stopPropagation();
          this.editAnchorDialog(image.id, anchor.id);
        } else if (event.key === "Delete" || event.key === "Backspace") {
          event.preventDefault();
          event.stopPropagation();
          void this.deleteAnchor(image.id, anchor.id);
        }
      });
    }
    this.planPreview.paintImage(el, image, image.note || (image.path.split("/").pop() ?? image.path));
  }
  /**
   * Drags an existing anchor with the mouse. The dot and the lines that leave it follow the pointer on screen only; Map.md is
   * written once on release (one undo step). Esc, pointercancel, lostpointercapture, a repaint or closing the view drop the
   * drag without writing. A press that moves less than 3px is a click.
   */
  private enableAnchorDrag(
    dot: HTMLElement,
    el: HTMLElement,
    image: AnnotatedImageItem,
    anchorId: string,
    origin: { x: number; y: number },
    ref: string
  ): void {
    dot.addEventListener("pointerdown", event => {
      // Ctrl+click is the Mac right click: it opens the anchor menu, so it must not arm a drag.
      if (event.button !== 0 || event.ctrlKey || !this.canvasItemEdits.canEditCanvasItems() || this.placing) return;
      event.preventDefault();
      // preventDefault keeps the browser from focusing the button, so a plain click still leaves it focused for Enter / Delete.
      dot.focus({ preventScroll: true });
      // The focus event can repaint synchronously and replace this dot; capturing the pointer on a detached element throws.
      if (dot.isConnected === false) return;
      this.anchorDragCancel?.(true);
      const start = { x: event.clientX, y: event.clientY },
        doc = this.contentEl?.ownerDocument;
      let active = false,
        to = { x: origin.x, y: origin.y };
      const lines = (): [string, AnchorLine][] =>
        [...this.anchorLinks].filter(([, line]) => line.imageId === image.id && line.anchorId === anchorId);
      const paint = (at: { x: number; y: number }): void => {
        dot.style.left = `${Math.round(at.x * 1e6) / 1e4}%`;
        dot.style.top = `${Math.round(at.y * 1e6) / 1e4}%`;
        for (const [key, line] of lines()) {
          const end = this.lineEndEl(line.topicId);
          if (end)
            this.placeAnchorLine(
              key,
              { ...line, point: { x: image.x + at.x * image.w, y: image.y + at.y * image.h } },
              boxOf(end)
            );
        }
      };
      const move = (e: PointerEvent): void => {
        if (!active && Math.hypot(e.clientX - start.x, e.clientY - start.y) < 3) return;
        const rect = el.getBoundingClientRect();
        if (!(rect.width > 0 && rect.height > 0)) return;
        if (!active) {
          active = true;
          dot.addClass("is-dragging");
          // The lines of this anchor take the same emphasis as when it is pointed at.
          this.hoverAnchor = ref;
          this.syncRelationClasses();
        }
        const clamp = (n: number): number => Math.min(1, Math.max(0, n));
        to = { x: clamp((e.clientX - rect.left) / rect.width), y: clamp((e.clientY - rect.top) / rect.height) };
        paint(to);
      };
      const settle = (): void => {
        if (this.anchorDragCancel === cancelRef) this.anchorDragCancel = null;
        doc?.removeEventListener("keydown", esc, true);
        dot.removeClass("is-dragging");
      };
      const dropped = (restore: boolean): void => {
        settle();
        if (restore && active) paint(origin);
        // The repaint that dropped this drag must not inherit its line emphasis.
        if (!restore && this.hoverAnchor === ref) this.hoverAnchor = null;
      };
      const cancelRef = (restore: boolean): void => {
        if (stop()) dropped(restore);
      };
      const esc = (e: KeyboardEvent): void => {
        if (e.key !== "Escape" || !active) return;
        e.preventDefault();
        e.stopPropagation();
        cancelRef(true);
      };
      const release = (): void => {
        const at = { x: unitStep(to.x), y: unitStep(to.y) };
        const write =
          active &&
          dot.isConnected !== false &&
          this.canvasItemEdits.canEditCanvasItems() &&
          (at.x !== origin.x || at.y !== origin.y);
        settle();
        // A drag is no click: the click event that follows this release must not hide or show the anchor's topics.
        if (active) this.anchorClickSuppressed = true;
        if (!write) {
          if (active) paint(origin);
          return;
        }
        this.focusAnchorRef = ref;
        dot.focus({ preventScroll: true });
        this.enqueue(() =>
          this.canvasItemEdits.changeCanvasItems(image.id, items => updateAnchor(items, image.id, anchorId, { at }))
        );
      };
      dot.setPointerCapture?.(event.pointerId);
      const stop = followPointerDrag(dot, { move, release, cancel: () => dropped(dot.isConnected !== false) });
      // Set only once stop exists: an outside cancel (a repaint, another dot's drag) calls it.
      this.anchorDragCancel = cancelRef;
      doc?.addEventListener("keydown", esc, true);
    });
  }
  /** Deletes an anchor with its relations as one undo step; the focus returns to the image. */
  private async deleteAnchor(imageId: string, anchorId: string): Promise<void> {
    if (!this.canvasItemEdits.canEditCanvasItems()) return;
    this.mapCanvas.focusItemId = imageId;
    await this.plugin.mutate(() =>
      this.canvasItemEdits.changeCanvasItems(imageId, items => removeAnchor(items, imageId, anchorId))
    );
  }
  private editAnchorDialog(imageId: string, anchorId: string): void {
    if (!this.canvasItemEdits.canEditCanvasItems()) return;
    const anchor = findAnnotatedImage(this.map?.canvasItems ?? [], imageId)?.anchors.find(a => a.id === anchorId);
    if (!anchor) return;
    new AnchorModal(
      this.app,
      "edit",
      anchor.note ?? "",
      note => {
        this.mapCanvas.focusItemId = imageId;
        this.enqueue(() =>
          this.canvasItemEdits.changeCanvasItems(imageId, items => updateAnchor(items, imageId, anchorId, { note }))
        );
      },
      () => this.mapCanvas.canvasImageEls.get(imageId)?.focus?.({ preventScroll: true })
    ).open();
  }
  // ---- Anchor place mode: a crosshair on the image, moved by the arrow keys or the mouse --------------------------------
  /**
   * Enters the place mode on an annotated image (menu, Enter on the image, and later a topic's "point on an image").
   * `done` gets the chosen spot (0-1); the default opens the "New anchor" dialog.
   */
  startPlacingAnchor(
    imageId: string,
    done: (at: { x: number; y: number }) => void = at => this.newAnchorDialog(imageId, at)
  ): void {
    const stage = this.mapCanvas.stageEl;
    if (!stage || !this.canvasItemEdits.canEditCanvasItems() || !this.mapCanvas.canvasImageEls.has(imageId)) return;
    if (!findAnnotatedImage(this.map?.canvasItems ?? [], imageId)) return;
    this.cancelPlacing(false);
    this.placing = { imageId, x: 0.5, y: 0.5, done };
    this.bindPlacing(stage);
    this.mapCanvas.canvasImageEls.get(imageId)?.focus?.({ preventScroll: true });
  }
  /** Puts the place-mode listeners and marks on the current stage (a repaint makes a new one). */
  private bindPlacing(stage: HTMLElement): void {
    this.endPlacingListeners?.();
    const placing = this.placing,
      imageEl = placing ? this.mapCanvas.canvasImageEls.get(placing.imageId) : undefined;
    if (!placing || !imageEl) return;
    const cross = imageEl.createDiv("vam-anchor-crosshair");
    cross.setAttr("aria-hidden", "true");
    const paint = (): void => {
      cross.style.left = `${Math.round(placing.x * 1e6) / 1e4}%`;
      cross.style.top = `${Math.round(placing.y * 1e6) / 1e4}%`;
    };
    paint();
    const hint = this.contentEl.createDiv("vam-place-hint");
    hint.setAttr("role", "status");
    hint.setText(t("ui.anchor_place_hint"));
    stage.addClass("is-placing");
    const inside = (target: EventTarget | null): boolean => target === imageEl || !!imageEl.contains?.(target as Node);
    const clamp = unitStep;
    const key = (event: Event): void => {
      const e = event as KeyboardEvent;
      if (e.isComposing) return;
      const step = e.shiftKey ? 0.1 : 0.02,
        move: Record<string, [number, number]> = {
          ArrowLeft: [-step, 0],
          ArrowRight: [step, 0],
          ArrowUp: [0, -step],
          ArrowDown: [0, step]
        };
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        this.cancelPlacing(true);
      } else if (e.key === "Enter") {
        e.preventDefault();
        e.stopPropagation();
        this.finishPlacing({ x: placing.x, y: placing.y });
      } else if (move[e.key]) {
        e.preventDefault();
        e.stopPropagation();
        placing.x = clamp(placing.x + move[e.key][0]);
        placing.y = clamp(placing.y + move[e.key][1]);
        paint();
      }
    };
    const down = (event: Event): void => {
      if (inside(event.target)) event.stopPropagation(); // no drag starts in the place mode
    };
    const click = (event: Event): void => {
      const e = event as MouseEvent;
      if (!inside(e.target)) {
        this.cancelPlacing(true);
        return;
      }
      const box = imageEl.getBoundingClientRect();
      e.preventDefault();
      e.stopPropagation();
      if (!(box.width > 0) || !(box.height > 0) || !Number.isFinite(e.clientX) || !Number.isFinite(e.clientY)) return;
      this.finishPlacing({
        x: clamp((e.clientX - box.left) / box.width),
        y: clamp((e.clientY - box.top) / box.height)
      });
    };
    const viewport = this.mapCanvas.viewportEl;
    const blank = (event: Event): void => {
      if (event.target === viewport) this.cancelPlacing(true);
    };
    viewport?.addEventListener("click", blank, true);
    stage.addEventListener("pointerdown", down, true);
    stage.addEventListener("click", click, true);
    stage.addEventListener("keydown", key, true);
    this.endPlacingListeners = () => {
      stage.removeEventListener("pointerdown", down, true);
      stage.removeEventListener("click", click, true);
      stage.removeEventListener("keydown", key, true);
      viewport?.removeEventListener("click", blank, true);
      stage.removeClass("is-placing");
      cross.remove();
      hint.remove();
      this.endPlacingListeners = null;
    };
  }
  // ---- Pick mode from a topic: "Point on an image… > Place a new point" ------------------------------------------------
  /**
   * Enters the pick mode for the topic `topicId`: only an annotated image can be clicked. A click on one starts the place mode
   * (P3b) and its result is the anchor plus the relation (kind `kind`, anchor -> topic) in one undo step. A plain image only
   * gives a Notice (never converted); Esc or a click anywhere else leaves the mode and writes nothing.
   */
  private startPickingAnchorImage(topicId: string, kind: TopicRelationKind): void {
    if (!this.anchorRelationsEditable() || !this.contentEl) return;
    this.cancelPicking(false);
    this.cancelPlacing(false);
    this.picking = { topicId, kind };
    const root = this.contentEl;
    const hint = root.createDiv("vam-place-hint");
    hint.setAttr("role", "status");
    hint.createSpan({ text: t("ui.anchor_pick_mode_hint"), cls: "vam-place-hint-main" });
    hint.createSpan({ text: t("ui.anchor_pick_mode_esc"), cls: "vam-place-hint-esc" });
    const imageIdOf = (target: EventTarget | null): string | null => {
      for (const [id, el] of this.mapCanvas.canvasImageEls)
        if (el === target || el.contains?.(target as Node)) return id;
      return null;
    };
    const down = (event: Event): void => {
      if (imageIdOf(event.target)) event.stopPropagation(); // no drag starts in the pick mode
    };
    const click = (event: Event): void => {
      const target = event.target;
      if (target === hint || hint.contains?.(target as Node)) return;
      const id = imageIdOf(target);
      if (!id) {
        this.cancelPicking(true);
        return;
      }
      event.preventDefault();
      event.stopPropagation();
      const picked = this.picking;
      if (!picked) return;
      if (!findAnnotatedImage(this.map?.canvasItems ?? [], id)) {
        new Notice(t("ui.anchor_pick_plain_image"));
        return;
      }
      this.cancelPicking(false);
      this.startPlacingAnchor(id, at => {
        this.mapCanvas.focusItemId = id;
        this.enqueue(() =>
          this.commitAnchor(id, at, "", { kind: "existing", topicId: picked.topicId, relationKind: picked.kind })
        );
      });
    };
    const key = (event: Event): void => {
      if ((event as KeyboardEvent).key !== "Escape") return;
      event.preventDefault();
      event.stopPropagation();
      this.cancelPicking(true);
    };
    root.addEventListener("pointerdown", down, true);
    root.addEventListener("click", click, true);
    root.addEventListener("keydown", key, true);
    this.endPickingListeners = () => {
      root.removeEventListener("pointerdown", down, true);
      root.removeEventListener("click", click, true);
      root.removeEventListener("keydown", key, true);
      hint.remove();
      this.endPickingListeners = null;
    };
    this.mapCanvas.announcer?.setText(t("ui.anchor_pick_mode_hint"));
    // Closing the panel dialog gives the focus back to something that is gone; Esc needs it inside the view.
    window.setTimeout(() => {
      if (!this.picking) return;
      for (const [id, el] of this.mapCanvas.canvasImageEls)
        if (findAnnotatedImage(this.map?.canvasItems ?? [], id)) {
          el.focus?.({ preventScroll: true });
          break;
        }
    }, 0);
  }
  /** Leaves the pick mode without writing anything; `announce` tells a screen reader it was cancelled. */
  private cancelPicking(announce: boolean): void {
    const was = this.picking;
    this.endPickingListeners?.();
    this.picking = null;
    if (was && announce) this.mapCanvas.announcer?.setText(t("ui.anchor_pick_cancelled"));
  }
  /** Leaves the place mode without writing anything; `announce` tells a screen reader it was cancelled. */
  private cancelPlacing(announce: boolean, restoreFocus = true): void {
    const placing = this.placing;
    this.endPlacingListeners?.();
    this.placing = null;
    if (!placing) return;
    if (announce) this.mapCanvas.announcer?.setText(t("ui.anchor_place_cancelled"));
    if (restoreFocus) this.mapCanvas.canvasImageEls.get(placing.imageId)?.focus?.({ preventScroll: true });
  }
  private finishPlacing(at: { x: number; y: number }): void {
    const placing = this.placing;
    this.endPlacingListeners?.();
    this.placing = null;
    placing?.done(at);
  }
  /** The "New anchor" dialog after a spot is chosen; Cancel (or closing it) leaves the map exactly as it was. */
  private newAnchorDialog(imageId: string, at: { x: number; y: number }): void {
    if (!this.canvasItemEdits.canEditCanvasItems()) return;
    new AnchorModal(
      this.app,
      "new",
      "",
      (note, target) => this.submitAnchor(imageId, at, note, target),
      () => this.mapCanvas.canvasImageEls.get(imageId)?.focus?.({ preventScroll: true })
    ).open();
  }
  private submitAnchor(imageId: string, at: { x: number; y: number }, note: string, target: AnchorTarget): void {
    this.mapCanvas.focusItemId = imageId;
    if (target === "pick") {
      const parentTitle = (id: string | null): string => (id ? (this.notes.get(id)?.title ?? "") : "");
      const topics = (this.map?.nodes ?? []).map(node => ({
        id: node.id,
        title: this.notes.get(node.id)?.title ?? node.id,
        mapPath: this.path,
        root: parentTitle(node.parentId)
      }));
      // Closing the picker without choosing places nothing.
      new TopicPickerModal(this.app, t("ui.anchor_pick_title"), topics, topic =>
        this.enqueue(() => this.commitAnchor(imageId, at, note, { kind: "existing", topicId: topic.id }))
      ).open();
      return;
    }
    this.enqueue(() => this.commitAnchor(imageId, at, note, { kind: target === "new" ? "new" : "none" }));
  }
  /**
   * Writes the anchor (and, for a new topic, the topic with a "related" relation anchor -> topic) as one undo step.
   * The new topic is a top-level topic that joins the image's ring (`ring: true`) and takes the note as its title; a topic
   * that already exists is linked as it is (no `ring`, not moved).
   */
  private async commitAnchor(
    imageId: string,
    at: { x: number; y: number },
    note: string,
    target: { kind: "none" } | { kind: "new" } | { kind: "existing"; topicId: string; relationKind?: TopicRelationKind }
  ): Promise<void> {
    if (!this.map || !this.canvasItemEdits.canEditCanvasItems()) return;
    const current = findAnnotatedImage(this.map.canvasItems ?? [], imageId);
    if (!current) return;
    if (current.anchors.length >= ANCHOR_LIMIT) {
      new Notice(t("ui.anchor_limit", ANCHOR_LIMIT));
      return;
    }
    if (target.kind === "existing" && !this.map.nodes.some(node => node.id === target.topicId)) return;
    const taken = new Set([...this.map.nodes.map(node => node.id), ...current.anchors.map(a => a.id)]);
    let anchorId: string;
    do anchorId = `anc-${randomUUID().slice(0, 8)}`;
    while (taken.has(anchorId));
    let node: MapNode | null = null;
    if (target.kind === "new") {
      node = await this.createAnchorTopic(note);
      if (!node) return;
    }
    const topicId = node?.id ?? (target.kind === "existing" ? target.topicId : null);
    const firstWithoutNote = current.anchors.length === 0 && !current.note;
    const added = node;
    // The ring is placed again once the card is drawn and measured; both writes are one undo step.
    const mark = this.history.mark();
    await this.mapWrite.mapChangeSnapshots(
      map => {
        if (added) {
          // A picture with a root takes its new part under the root; without one the topic stays top-level, as before.
          const rootId = imageRoots(map.canvasItems ?? [], map.nodes).get(imageId);
          const root = rootId === undefined ? undefined : map.nodes.find(n => n.id === rootId);
          if (root) {
            added.parentId = root.id;
            root.collapsed = false;
          }
          map.nodes.push(added);
        }
        let items = addAnchor(map.canvasItems ?? [], imageId, {
          id: anchorId,
          at: { kind: "image-2d", x: at.x, y: at.y },
          ...(note.trim() ? { note } : {})
        });
        if (topicId)
          items = addAnchorRelation(items, imageId, {
            kind: (target.kind === "existing" && target.relationKind) || "related",
            from: anchorId,
            to: topicId,
            ...(added ? { ring: true as const } : {})
          });
        map.canvasItems = items;
        if (added) this.mapLayout.placeRingMember(map, imageId, added.id);
      },
      !!added,
      added ? [added.path] : []
    );
    if (added && this.map && this.mapLayout.ringTidyNeeded(new Set([added.id]))) {
      // The first placement used a guessed height; with the card measured it may be in the way.
      await this.mapWrite.mapChange(map => {
        this.mapLayout.tidyAfterResize(map, new Set([added.id]));
      }, false);
      this.history.collapseSince(mark);
    }
    if (firstWithoutNote && !this.noteReminded.has(imageId)) {
      this.noteReminded.add(imageId);
      new Notice(t("ui.anchor_no_note_notice"));
    }
  }
  /** A topic for a new anchor: a top-level topic (it joins the picture's ring), named after the anchor note (or the default new-topic name). */
  private async createAnchorTopic(note: string): Promise<MapNode | null> {
    if (!this.map) return null;
    if (!isManagedMapPath(this.plugin.settings, this.path)) {
      new Notice(t("ui.legacy_map_view_only"));
      return null;
    }
    const map = this.map,
      parent = map.nodes.find(n => !n.parentId) ?? null;
    // The model and settings still come from the map's first top-level topic (the new topic is not its child).
    const model = parent
      ? (await this.plugin.repo.resolveTopicModel(parent.path, map)).model
      : this.plugin.currentModelChoice().model;
    const defaultName = uniqueDefaultName(
      t("ui.new_topic"),
      map.nodes.map(item => this.notes.get(item.id)?.title ?? "")
    );
    const node = await this.plugin.repo.createNote(
      sanitizeGeneratedTitle(note.trim()).trim() || defaultName,
      model,
      map,
      this.path,
      parent ? "inherited" : "workspace",
      { researchMode: "research" }
    );
    // Top level; the ring puts it in place when the write is made.
    node.parentId = null;
    node.x = 80;
    node.y = 80;
    this.notes.set(node.id, await this.plugin.repo.readNote(node.path, { ...map, nodes: [...map.nodes, node] }));
    return node;
  }
  /** The title bar above an annotated image: pill with the map-pin icon, the one-line note, the anchor count. */
  private renderAnnotatedBar(el: HTMLElement, image: AnnotatedImageItem, name: string): void {
    const bar = el.createDiv("vam-annotated-bar");
    const pill = bar.createSpan("vam-annotated-pill");
    setIcon(pill.createSpan("vam-annotated-pill-icon"), "map-pin");
    pill.createSpan({ text: t("ui.annotated_image_pill") });
    bar.createSpan({ text: image.note || name, cls: "vam-annotated-note" });
    bar.createSpan({ text: this.planPreview.countText(image), cls: "vam-annotated-count" });
    this.renderShowAllAnchors(bar, image);
  }
  /** The "show all" button of a picture whose anchors are hidden, in its title bar (the old bar, or the root card's). */
  private renderShowAllAnchors(bar: HTMLElement, image: AnnotatedImageItem): void {
    if (!this.hiddenAnchors?.size) return;
    const hidden = anchorHiddenTopicIds(
      this.map?.canvasItems ?? [],
      this.map?.nodes ?? [],
      this.hiddenAnchors,
      image.id
    );
    if (!hidden.size) return;
    const all = bar.createEl("button", {
      cls: "vam-annotated-showall",
      text: t("ui.anchor_show_all", hidden.size),
      attr: { type: "button" }
    });
    all.addEventListener("pointerdown", event => event.stopPropagation());
    all.addEventListener("click", event => {
      event.stopPropagation();
      for (const anchor of image.anchors) this.hiddenAnchors.delete(`${image.id}\u0000${anchor.id}`);
      this.render();
    });
  }
  /** Hides the topics one anchor links to (with their branches), or shows them again; a view state, nothing is written. */
  private toggleAnchorTopics(imageId: string, anchorId: string): void {
    if (!anchorTopicIds(this.map?.canvasItems ?? [], imageId, anchorId).length) return;
    const ref = `${imageId}\u0000${anchorId}`;
    const hide = !this.hiddenAnchors.has(ref);
    if (hide) this.hiddenAnchors.add(ref);
    else this.hiddenAnchors.delete(ref);
    this.focusAnchorRef = ref;
    this.render();
    this.mapCanvas.announcer?.setText(t(hide ? "ui.anchor_hid_topics" : "ui.anchor_showed_topics"));
  }
  /** The right-click / Shift+F10 / Menu-key menu of one anchor: edit it, or delete only it (with its relations, one undo step). */
  private openAnchorMenu(event: MouseEvent, imageId: string, anchorId: string, dot: HTMLElement): void {
    if (!this.canvasItemEdits.canEditCanvasItems()) return;
    event.preventDefault();
    const menu = this.newMenu();
    menu.addItem(item =>
      item
        .setTitle(t("ui.anchor_menu_edit"))
        .setIcon("pencil")
        .onClick(() => this.editAnchorDialog(imageId, anchorId))
    );
    menu.addSeparator();
    menu.addItem(item =>
      item
        .setTitle(t("ui.anchor_menu_delete"))
        .setIcon("trash-2")
        .setWarning(true)
        .onClick(() => void this.deleteAnchor(imageId, anchorId))
    );
    // The Menu key and Shift+F10 send a contextmenu event at (0, 0): put the menu beside the anchor.
    if (event.clientX === 0 && event.clientY === 0) {
      const box = dot.getBoundingClientRect();
      menu.showAtPosition({ x: box.left, y: box.bottom });
    } else menu.showAtMouseEvent(event);
  }
  /**
   * The right-click / Shift+F10 / Menu-key menu of one image. A plain image offers conversion; an annotated image its own
   * actions. P3b adds "Place anchor" at the marked spot.
   */
  private openImageMenu(event: MouseEvent, el: HTMLElement): void {
    const id = el.dataset.itemId,
      image = (this.map?.canvasItems ?? []).find(
        (item): item is ImageItem | AnnotatedImageItem =>
          (item.kind === "image" || isAnnotatedImage(item)) && (item as { id?: unknown }).id === id
      );
    if (!id || !image) return;
    event.preventDefault();
    const menu = this.newMenu(),
      annotated = isAnnotatedImage(image) ? image : null;
    // Loading or topic selection (decision #35): a row that writes is greyed, its reason on the next line, and has no click.
    const off = this.notesLoading()
      ? t(CARD_ACTION_REASONS.readOnly)
      : this.selection.state.multiSelectMode
        ? t(CARD_ACTION_REASONS.multiSelect)
        : "";
    const writes = (item: MenuItem, run: () => void): void => {
      if (!off) {
        item.onClick(run);
        return;
      }
      item.setDisabled(true);
      (item as unknown as { dom?: HTMLElement }).dom?.addClass("vam-menu-has-reason");
      this.menuHint(item, off, "vam-menu-reason");
    };
    // P5.3 Image exploration comes first, from the card action list.
    this.addCardActions(menu, "context", { image: { id, annotated: !!annotated } });
    menu.addSeparator();
    if (annotated) {
      menu.addItem(item =>
        writes(item.setTitle(t("ui.annotated_image_place_anchor")).setIcon("map-pin"), () =>
          this.startPlacingAnchor(id)
        )
      );
      menu.addItem(item =>
        writes(item.setTitle(t("ui.annotated_image_edit_note")).setIcon("pencil"), () => this.editImageNote(annotated))
      );
      if (this.canMakeImageRoot(id))
        menu.addItem(item =>
          writes(item.setTitle(t("ui.annotated_image_make_root")).setIcon("network"), () =>
            this.enqueue(() => this.makeImageRoot(id))
          )
        );
      const anchors = annotated.anchors.length;
      const make = (window as { createFragment?: typeof createFragment }).createFragment;
      menu.addItem(item => {
        // With anchors the entry is disabled and a second, muted line says why (loading and selection say theirs instead).
        const first = t("ui.annotated_image_convert_back"),
          why = anchors && !off ? t("ui.annotated_image_convert_back_blocked", anchors) : "";
        item
          .setTitle(
            why && make
              ? make(frag => {
                  frag.createSpan({ text: first });
                  frag.createSpan({ text: why, cls: "vam-menu-subtitle" });
                })
              : why
                ? `${first} (${why})`
                : first
          )
          .setIcon("image")
          .setDisabled(anchors > 0);
        writes(item, () => this.enqueue(() => this.convertImageBack(id)));
      });
      menu.addSeparator();
      menu.addItem(item =>
        writes(item.setTitle(t("ui.annotated_image_delete")).setIcon("trash-2").setWarning(true), () =>
          this.enqueue(() => this.canvasItemEdits.removeCanvasItem(id))
        )
      );
    } else {
      menu.addItem(item =>
        writes(item.setTitle(t("ui.annotated_image_convert")).setIcon("map-pin"), () => this.convertImageDialog(id))
      );
      menu.addItem(item =>
        item
          .setTitle(t("ui.annotated_image_open_original"))
          .setIcon("external-link")
          .onClick(() => this.openImageOriginal(image.path))
      );
      menu.addSeparator();
      menu.addItem(item =>
        writes(item.setTitle(t("ui.annotated_image_delete_plain")).setIcon("trash-2").setWarning(true), () =>
          this.enqueue(() => this.canvasItemEdits.removeCanvasItem(id))
        )
      );
    }
    // The Menu key and Shift+F10 send a contextmenu event at (0, 0): put the menu beside the image.
    if (event.clientX === 0 && event.clientY === 0) {
      const box = el.getBoundingClientRect();
      menu.showAtPosition({ x: box.left, y: box.bottom });
    } else menu.showAtMouseEvent(event);
  }
  /**
   * P5.3 Image exploration: an annotated image becomes the map chat's picture at once. A plain image is converted first, only
   * after the user agrees: Cancel writes nothing and gives the chat no picture.
   */
  private exploreImage(id: string): void {
    const image = (this.map?.canvasItems ?? []).find(item => (item as { id?: unknown }).id === id);
    if (!image) return;
    if (isAnnotatedImage(image)) return this.showImageInChat(id);
    if (image.kind !== "image" || !this.canvasItemEdits.canEditCanvasItems()) return;
    new ImageNoteModal(this.app, "explore", "", note =>
      this.enqueue(async () => {
        await this.canvasItemEdits.changeCanvasItems(id, items => convertToAnnotatedImage(items, id, note));
        if (findAnnotatedImage(this.map?.canvasItems ?? [], id)) this.showImageInChat(id);
      })
    ).open();
  }
  /** Makes `id` the chat's picture and opens the map chat at its message field. */
  private showImageInChat(id: string): void {
    this.chatPicture.setChatImage(id);
    const chat = this.chat;
    if (!chat) return;
    if (chat.isHero) chat.focusInput();
    else chat.setOpen(true, true);
  }
  private convertImageDialog(id: string): void {
    if (!this.canvasItemEdits.canEditCanvasItems()) return;
    new ImageNoteModal(this.app, "convert", "", note =>
      this.enqueue(() => this.canvasItemEdits.changeCanvasItems(id, items => convertToAnnotatedImage(items, id, note)))
    ).open();
  }
  /** A map that lets a picture become a root topic: an ordinary managed map, not an AIM or argument map, not presenting, not locked by a picture-book run. */
  private imageRootAllowed(): boolean {
    const map = this.map;
    return (
      !!map &&
      !this.presentation &&
      !map.aim &&
      map.argumentMap === undefined &&
      // A reply being staged changes the map in memory and its flush compares Map.md with its start: no picture write goes in between.
      !this.session.staging?.on &&
      !this.runAvailability.bookLock().structure &&
      isManagedMapPath(this.plugin.settings, this.path)
    );
  }
  /** Whether the menu offers "make this picture the root topic": the map allows it and the picture can convert (see {@link planImageRootConversion}). */
  private canMakeImageRoot(imageId: string): boolean {
    const map = this.map;
    return (
      !!map &&
      this.imageRootAllowed() &&
      planImageRootConversion(map.canvasItems ?? [], map.nodes, imageId).kind !== "none"
    );
  }
  /**
   * Makes the picture's parts hang under a root topic, as one undo step: several parentless ring parts get a new root (its note is
   * made in the same step), parts under one parent make that parent the root (no new card). The root's title is the picture's
   * note, or the map's name for a web-search note, and its name field opens at once. No AI call. A failure leaves neither a note
   * nor a changed map. Planned again inside the write, where nothing else can change the map.
   */
  private async makeImageRoot(imageId: string): Promise<void> {
    const map = this.map;
    if (!map || !this.imageRootAllowed() || !this.canvasItemEdits.canEditCanvasItems()) return;
    const plan = planImageRootConversion(map.canvasItems ?? [], map.nodes, imageId);
    if (plan.kind === "none") return;
    const mapPath = this.path,
      mapId = map.id;
    let card: PendingCard | null = null;
    if (plan.kind === "create") {
      const image = findAnnotatedImage(map.canvasItems ?? [], imageId);
      const model = await this.imageRootModel(map);
      if (!image || !this.map || this.path !== mapPath || this.map.id !== mapId) return;
      const title =
        sanitizeGeneratedTitle(imageRootTitle(image.note, map.title)).trim() ||
        uniqueDefaultName(
          t("ui.new_topic"),
          map.nodes.map(item => this.notes.get(item.id)?.title ?? "")
        );
      const parent = map.nodes.find(n => !n.parentId) ?? null;
      const modelSource: ModelSource = parent ? "inherited" : "workspace";
      const initial: NewNoteInitial = { researchMode: "research" };
      const shown = this.plugin.repo.previewNote(title, model, map, mapPath, modelSource, initial, new Set());
      card = { node: shown.node, title, model, modelSource, initial };
      this.notes.set(
        shown.node.id,
        await this.plugin.repo.noteFromContent(shown.node.path, shown.content, {
          ...map,
          nodes: [...map.nodes, shown.node]
        })
      );
      this.inlineName = { target: "card", id: shown.node.id, draft: title, fresh: true, created: true };
    }
    const made = card;
    try {
      await this.mapWrite.mapChangeSnapshots(
        written => {
          if (written.id !== mapId) throw new Error("changed-target");
          const fresh = planImageRootConversion(written.canvasItems ?? [], written.nodes, imageId);
          if (fresh.kind !== plan.kind) throw new Error("changed-target");
          if (made) written.nodes.push(made.node);
          const out = applyImageRootConversion(written.canvasItems ?? [], written.nodes, fresh, made?.node.id);
          written.canvasItems = out.items;
          written.nodes = out.nodes;
          // The parts already stand around the picture; only the root card goes onto it. Parts that hang under an existing
          // parent are placed only when they are in the way, and the picture grows only when the ring does not fit without.
          const only = new Set([imageId]);
          if (fresh.kind === "adopt") this.settleAdoptedRing(written, only);
          else written.nodes = dockImageRoots(written.nodes, written.canvasItems ?? [], only);
        },
        true,
        [],
        undefined,
        undefined,
        made ? [made] : []
      );
    } catch (error) {
      // A failure after the write (the derived-data rebuild) leaves the root saved: its note and name field stay.
      if (made && !this.map?.nodes.some(n => n.id === made.node.id)) {
        this.notes.delete(made.node.id);
        if (this.inlineName?.id === made.node.id) this.inlineName = null;
      }
      throw error;
    }
    if (made && this.inlineName?.id === made.node.id) {
      this.inlineName.createdStep = this.history.undoEntry;
      this.focusInlineName();
    }
    // An existing parent became the root: its parts were laid out again and may stand outside the view.
    if (plan.kind === "adopt" && this.map?.id === mapId && this.path === mapPath) this.showImageRing(imageId);
  }
  /** Brings a picture, its root bar and its parts into view, with the same framing a reply's ring gets (`fitCards`); the view stays where it is when all of them are already visible. */
  private showImageRing(imageId: string): void {
    const map = this.map;
    const image = map ? findAnnotatedImage(map.canvasItems ?? [], imageId) : undefined;
    const rootId = image?.topicId;
    if (!map || !image || rootId === undefined || !this.mapCanvas.viewportEl) return;
    const ids = new Set(map.nodes.filter(node => node.id === rootId || node.parentId === rootId).map(node => node.id));
    const roots = this.mapLayout.rootsOf(map);
    const boxes = [
      { x: image.x, y: image.y, w: image.w, h: image.h },
      ...map.nodes
        .filter(node => ids.has(node.id))
        .map(node => this.mapLayout.topicBox(node, DEFAULT_CARD_HEIGHT, map, roots))
    ];
    const size = { width: this.mapCanvas.viewportEl.clientWidth, height: this.mapCanvas.viewportEl.clientHeight };
    if (anyBoxOffscreen(boxes, map.viewport, size)) this.fitCards(ids);
  }
  /** After a parent became a picture's root: dock its card; solve the ring only if its parts are in the way, enlarging the picture only if the ring is still in the way at its own size. */
  private settleAdoptedRing(map: MapDocument, only: ReadonlySet<string>): void {
    map.nodes = dockImageRoots(map.nodes, map.canvasItems ?? [], only);
    const inTheWay = (): boolean =>
      ringImagesInTheWay(
        map.nodes,
        map.canvasItems ?? [],
        this.mapLayout.cardHeightOf,
        this.mapLayout.textWidthOf,
        { images: only },
        supersededAimNodeIds(map)
      ).size > 0;
    if (!inTheWay()) return;
    const { nodes, canvasItems } = map;
    this.mapLayout.solveRingsIn(map, { imageIds: only });
    if (!inTheWay()) return;
    map.nodes = nodes;
    map.canvasItems = canvasItems;
    this.mapLayout.solveRingsIn(map, { imageIds: only, enlarge: true });
  }
  /** The model a new root note starts with: that of the map's first top-level topic, as for a topic made by an anchor. */
  private async imageRootModel(map: MapDocument): Promise<string> {
    const parent = map.nodes.find(n => !n.parentId) ?? null;
    return parent
      ? (await this.plugin.repo.resolveTopicModel(parent.path, map)).model
      : this.plugin.currentModelChoice().model;
  }
  private editImageNote(image: AnnotatedImageItem): void {
    if (!this.canvasItemEdits.canEditCanvasItems()) return;
    new ImageNoteModal(this.app, "edit", image.note ?? "", note =>
      this.enqueue(() => this.canvasItemEdits.changeCanvasItems(image.id, items => setImageNote(items, image.id, note)))
    ).open();
  }
  /** Only an annotated image with no anchors goes back; the data layer refuses otherwise and the map stays as it is. */
  private async convertImageBack(id: string): Promise<void> {
    const current = findAnnotatedImage(this.map?.canvasItems ?? [], id);
    if (!current || current.anchors.length) return;
    await this.canvasItemEdits.changeCanvasItems(id, items => convertToPlainImage(items, id) ?? [...items]);
  }
  private openImageOriginal(path: string): void {
    const file = this.app.vault.getAbstractFileByPath(path);
    if (!(file instanceof TFile)) {
      new Notice(t("ui.the_file_was_moved_or_deleted_you_can_remove_this_node_from"));
      return;
    }
    void this.app.workspace
      .getLeaf("tab")
      .openFile(file)
      .catch(error => new Notice(error instanceof Error ? error.message : String(error)));
  }
  /** A new text block changes the map's structure: refused while a picture-book run locks it (decision #35); existing blocks stay editable. */
  textAddLocked(): boolean {
    return this.runAvailability.bookLock().structure;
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
      presentation: () => this.presentation,
      textAddLocked: () => this.textAddLocked(),
      enqueue: work => this.enqueue(work),
      drawEdges: () => this.drawEdges(),
      promoteTextNode: id => this.promoteTextNode(id),
      openAddMenu: (event, parent, afterTextId) => this.openAddMenu(event, parent, afterTextId),
      openUnlinkMenu: (id, anchor) => this.openUnlinkMenu(id, anchor),
      liveLinks: text => this.liveLinks(text),
      suppressClicksUntil: time => (this.suppressClickUntil = time)
    }));
  }
  /** The cards a free text block still links to (a link whose card is gone is skipped here and cleaned on the next write). */
  private liveLinks(
    text: TextItem,
    alive: ReadonlySet<string> = new Set((this.map?.nodes ?? []).map(node => node.id))
  ): string[] {
    return (text.links ?? []).filter(id => alive.has(id));
  }
  /** Ends map-owned interactions before switching maps or closing; never focus a departing element. */
  private dropCanvasInteractionModes(): void {
    this.textNodes.cancelLinking(false, false);
    this.cancelPicking(false);
    this.cancelPlacing(false, false);
    this.closeTopicLinkMenu();
  }
  /** Lists the connected cards of a free block under its button; choosing one removes that connection (one undo step). */
  private openUnlinkMenu(id: string, anchor: HTMLElement): void {
    const text = (this.map?.canvasItems ?? []).find((item): item is TextItem => item.kind === "text" && item.id === id);
    if (!text || !this.canvasItemEdits.canEditText()) return;
    const menu = this.newMenu();
    for (const cardId of this.liveLinks(text)) {
      const title = this.notes.get(cardId)?.title ?? cardId;
      menu.addItem(item =>
        item
          .setTitle(t("ui.text_unlink_item", title))
          .setIcon("unlink")
          .onClick(() => {
            this.mapCanvas.focusItemId = id;
            this.enqueue(async () => {
              await this.canvasItemEdits.changeCanvasItems(id, items => unlinkTextNode(items, id, cardId));
              this.mapCanvas.announcer?.setText(t("ui.text_link_removed"));
            });
          })
      );
    }
    const rect = anchor.getBoundingClientRect();
    menu.showAtPosition({ x: rect.left, y: rect.bottom });
  }
  /**
   * Turns a text node into a topic card (decision #2): the first line (at most 80 characters) is the title, the whole text the
   * Current Summary, the card hangs under the same topic (a free node becomes a top-level card at its own place) and the text
   * item goes away. Built from the normal add-subtopic flow; the whole thing is one undo step.
   */
  private async promoteTextNode(id: string): Promise<void> {
    if (!this.map || !this.canvasItemEdits.canEditText()) return;
    const text = (this.map.canvasItems ?? []).find((item): item is TextItem => item.kind === "text" && item.id === id);
    if (!text) return;
    const parent = this.map.nodes.find(node => node.id === text.parentId) ?? null;
    const title = text.text
      .split(/\r?\n/)
      .map(line => line.trim())
      .find(Boolean);
    if (!title) return;
    // The topics after the block become the new card's children: none of them may be a card that is mid-merge.
    const followerIds = this.map.nodes.filter(node => node.afterTextId === id).map(node => node.id);
    if (followerIds.length && !this.runAvailability.mergeUnlocked(followerIds)) return;
    const historyMark = this.history.mark();
    try {
      const before = new Set(this.map.nodes.map(node => node.id));
      await this.addNode(parent, [...title].slice(0, 80).join(""), false, false);
      const child = this.map.nodes.find(node => !before.has(node.id));
      if (!child) return;
      await this.mapWrite.noteChange(child, { summary: text.text });
      // The text node (and its focus) is gone after this repaint: focus lands on the new card, not on body.
      this.mapCanvas.focusNodeId = child.id;
      await this.mapWrite.mapChange(map => {
        map.canvasItems = removeTextNode(map.canvasItems ?? [], id);
        if (!map.canvasItems.length) delete map.canvasItems;
        const created = map.nodes.find(node => node.id === child.id);
        if (!created) return;
        // The topics that followed the block hang under the new card now (they follow nothing any more).
        const adopted = new Set<string>([created.id]);
        for (const node of map.nodes)
          if (node.afterTextId === id) {
            node.parentId = created.id;
            delete node.afterTextId;
            adopted.add(node.id);
            for (const below of descendants(map.nodes, node.id)) adopted.add(below);
          }
        if (parent) this.mapLayout.arrangeBranch(map, parent.id, adopted);
        else {
          created.x = text.x;
          created.y = text.y;
        }
      }, false);
      await this.plugin.rebuildDerivedData();
      this.selection.setSelected(child.id);
      this.mapCanvas.announcer?.setText(t("ui.text_node_promoted"));
    } finally {
      this.mapCanvas.focusNodeId = null;
      this.history.collapseSince(historyMark);
      this.updateHistoryButtons();
    }
  }
  /** The annotated-image anchors that relate to `nodeId` as the read-only prompt block (research and expand only); "" when there are none. */
  private anchorContextText(nodeId: string, language: ContentLanguage): string {
    const items = this.map?.canvasItems;
    if (!items?.length) return "";
    return anchorContextFor(items, nodeId, id => this.notes.get(id)?.title ?? "", language);
  }
  private anchorContextField(nodeId: string, language: ContentLanguage): { anchorContext?: string } {
    const text = this.anchorContextText(nodeId, language);
    return text ? { anchorContext: text } : {};
  }
  /** Rects of the drawn cards that are not in `members`: a frame keeps its padding off them (ticket 31). */
  private otherCardRects(members: readonly string[]): { x: number; y: number; w: number; h: number }[] {
    const own = new Set(members);
    const rects: { x: number; y: number; w: number; h: number }[] = [];
    for (const [id, card] of this.mapCanvas.cardEls) {
      if (own.has(id)) continue;
      const b = boxOf(card);
      rects.push({ x: b.x, y: b.y, w: b.width, h: b.height });
    }
    return rects;
  }
  /**
   * Frames (ticket 43). Each frame is measured from the cards drawn right now (`boundaryBounds` over `cardEls`), so a new
   * layout or a moved card is followed without writing anything; a frame whose members are all absent is not drawn (D8).
   * The layer comes after the image layer, so Tab reaches the frames last, and is painted behind the images (CSS z-index).
   * The label is text only. Only the label chip takes the pointer; the frame area stays click-through.
   */
  private renderBoundaries(stage: HTMLElement, items: readonly CanvasItem[], editable: boolean): void {
    const boundaries = items.filter((item): item is BoundaryItem => item.kind === "boundary");
    if (!boundaries.length) return;
    const rectOf = (id: string): { x: number; y: number; w: number; h: number } | null => {
      const card = this.mapCanvas.cardEls.get(id);
      if (!card) return null;
      const box = boxOf(card);
      return { x: box.x, y: box.y, w: box.width, h: box.height };
    };
    let layer: HTMLElement | null = null;
    for (const boundary of boundaries) {
      const box = boundaryBounds(boundary.members, rectOf, BOUNDARY_PAD, this.otherCardRects(boundary.members));
      if (!box) continue;
      if (!layer) {
        layer = stage.createDiv("vam-boundaries");
        layer.setAttr("role", "group");
        layer.setAttr("aria-label", t("ui.canvas_boundaries_group"));
      }
      const label = boundary.label ?? "",
        el = layer.createDiv("vam-boundary");
      el.dataset.itemId = boundary.id;
      el.setAttr("role", "group");
      el.setAttr("aria-label", label ? t("ui.canvas_boundary_label", label) : t("ui.canvas_boundary_default"));
      el.tabIndex = 0;
      el.style.left = `${box.x}px`;
      el.style.top = `${box.y}px`;
      el.style.width = `${box.w}px`;
      el.style.height = `${box.h}px`;
      const chip = el.createSpan({ cls: "vam-boundary-label", text: label });
      if (!label) chip.addClass("is-empty");
      el.addEventListener("focus", () => el.addClass("is-selected"));
      el.addEventListener("blur", () => el.removeClass("is-selected"));
      chip.addEventListener("pointerdown", event => {
        if (event.button === 0) el.focus({ preventScroll: true });
      });
      if (!editable) continue;
      chip.addEventListener("dblclick", event => {
        event.stopPropagation();
        this.editBoundaryLabel(boundary.id);
      });
      chip.addEventListener("contextmenu", event => {
        event.preventDefault();
        event.stopPropagation();
        const menu = this.newMenu();
        menu.addItem(item =>
          item
            .setTitle(t("ui.canvas_boundary_edit"))
            .setIcon("pencil")
            .onClick(() => this.editBoundaryLabel(boundary.id))
        );
        menu.addItem(item =>
          item
            .setTitle(t("ui.canvas_boundary_remove"))
            .setIcon("trash")
            .onClick(() => this.enqueue(() => this.canvasItemEdits.removeCanvasItem(boundary.id)))
        );
        menu.showAtMouseEvent(event);
      });
      el.addEventListener("keydown", event => {
        if (event.isComposing || event.ctrlKey || event.metaKey || event.altKey) return;
        if (!event.shiftKey && (event.key === "Delete" || event.key === "Backspace")) {
          event.preventDefault();
          event.stopPropagation();
          this.enqueue(() => this.canvasItemEdits.removeCanvasItem(boundary.id));
        } else if (!event.shiftKey && (event.key === "Enter" || event.key === "F2")) {
          event.preventDefault();
          event.stopPropagation();
          this.editBoundaryLabel(boundary.id);
        }
      });
      if (this.mapCanvas.focusItemId === boundary.id) {
        this.mapCanvas.focusItemId = null;
        el.focus({ preventScroll: true });
      }
    }
  }
  // ---- Summary brackets (summary-bracket plan, decisions #1, #2, #4) -------------------------------------------------
  /** Brackets change on a map the user may edit (topic selection mode included, where they are created), never while presenting. */
  private canEditSummary(): boolean {
    return !!this.map && !this.notesLoading() && !this.presentation;
  }
  /** The rectangles of the cards drawn for a run of siblings and everything shown under them; null when none is drawn (folded away). */
  private summaryGeometry(parentId: string, range: readonly string[], text?: string): BracketResult | null {
    if (!this.map || !range.length) return null;
    const nodes = this.map.nodes,
      children = new Map<string, string[]>();
    for (const node of nodes)
      if (node.parentId) children.set(node.parentId, [...(children.get(node.parentId) ?? []), node.id]);
    const rectOf = (id: string): BracketRect | null => {
      const card = this.mapCanvas.cardEls.get(id);
      if (!card) return null;
      const box = boxOf(card);
      return { x: box.x, y: box.y, w: box.width, h: box.height };
    };
    const rangeRects: BracketRect[] = [],
      all: BracketRect[] = [],
      members = new Set<string>();
    for (const id of range) {
      const own = rectOf(id);
      if (!own) continue;
      rangeRects.push(own);
      const stack = [id],
        seen = new Set<string>();
      while (stack.length) {
        const current = stack.pop()!;
        if (seen.has(current)) continue;
        seen.add(current);
        members.add(current);
        const rect = rectOf(current);
        if (rect) all.push(rect);
        stack.push(...(children.get(current) ?? []));
      }
    }
    if (!rangeRects.length) return null;
    const parentCard = rectOf(parentId),
      direction = this.mapLayout.directionOf(this.map, range[0]);
    const geometry = bracketGeometry(direction, all, parentCard, rangeRects);
    if (!geometry.ok || text === undefined) return geometry;
    // The layout does not make room for a bracket, so its text steps outward past the cards that are not part of the run.
    const obstacles: BracketRect[] = [];
    for (const id of this.mapCanvas.cardEls.keys()) {
      if (members.has(id)) continue;
      const rect = rectOf(id);
      if (rect) obstacles.push(rect);
    }
    const lines = wrapText(text, 200 - 12).length || 1;
    return {
      ...geometry,
      label: avoidBracketObstacles(geometry.side, geometry.label, { w: 200, h: lines * 18 + 4 }, obstacles)
    };
  }
  /** Whether these topics can be bracketed now; a refusal carries the i18n key that says why (shown, announced, and the button's title). */
  private summaryEntryCheck(
    ids: readonly string[]
  ): { ok: true; parentId: string; members: string[] } | { ok: false; reason: TranslationKey } {
    if (!this.map || !this.canEditSummary()) return { ok: false, reason: "ui.summary_unavailable" };
    if (!ids.length) return { ok: false, reason: "ui.summary_select_first" };
    const check = checkSummaryMembers(ids, this.map.nodes);
    if (!check.ok) return { ok: false, reason: this.summaryRefusalKey(check.reason) };
    const geometry = this.summaryGeometry(check.parentId, check.members);
    if (geometry && !geometry.ok) {
      if (geometry.reason === "unsupported") return { ok: false, reason: "ui.summary_layout_unsupported" };
      if (geometry.reason === "cross-side") return { ok: false, reason: "ui.summary_cross_side" };
    }
    return check;
  }
  private summaryRefusalKey(reason: SummaryRefusal): TranslationKey {
    switch (reason) {
      case "root":
        return "ui.summary_refused_root";
      case "cross-parent":
        return "ui.summary_refused_cross_parent";
      case "not-adjacent":
        return "ui.summary_refused_not_adjacent";
      case "too-many":
        return "ui.summary_refused_too_many";
      default:
        return "ui.summary_refused_unknown";
    }
  }
  /** The topics a summary entry acts on: the multi-selection, or the one selected topic. */
  private summaryTargets(): string[] {
    return this.selection.state.multiSelected.size
      ? [...this.selection.state.multiSelected]
      : this.selection.state.selected
        ? [this.selection.state.selected]
        : [];
  }
  /** Entry for the toolbar, command and context menu: starts a bracket over the topics and opens its text editor (nothing is written yet). */
  addSummaryOver(ids: readonly string[] = this.summaryTargets()): void {
    const check = this.summaryEntryCheck(ids);
    if (!check.ok) {
      this.mapCanvas.announcer?.setText(t(check.reason));
      new Notice(t(check.reason));
      return;
    }
    if (this.suspendSummaryEdit) this.suspendSummaryEdit();
    this.summaryEditDraft = null;
    this.pendingSummary = { id: `sum-${randomUUID().slice(0, 8)}`, members: check.members };
    this.render();
  }
  /**
   * Draws the brackets: a brace beyond the outer edge of the framed subtrees and the text beyond the brace. Measured from the cards
   * drawn now, so layout changes, moves and folding are followed without writing anything; a bracket whose cards are all hidden
   * (or whose arrangement cannot draw it) is not drawn but kept. Text goes in through textContent only.
   */
  private renderSummaries(stage: HTMLElement, items: readonly CanvasItem[]): void {
    if (this.suspendSummaryEdit) this.summaryEditDraft = this.suspendSummaryEdit();
    const map = this.map;
    const entries: { summary: SummaryItem; isNew: boolean }[] = items
      .filter((item): item is SummaryItem => item.kind === "summary")
      .map(summary => ({ summary, isNew: false }));
    if (this.pendingSummary) {
      const check = map ? checkSummaryMembers(this.pendingSummary.members, map.nodes) : null;
      if (check?.ok && this.canEditSummary())
        entries.push({
          summary: {
            id: this.pendingSummary.id,
            kind: "summary",
            parentId: check.parentId,
            members: check.members,
            text: ""
          },
          isNew: true
        });
      else {
        // The cards it framed are gone (or the map can no longer be edited): nothing half-written is left.
        this.pendingSummary = null;
        this.summaryEditDraft = null;
      }
    }
    if (!map || !entries.length) {
      this.summaryEditDraft = null;
      return;
    }
    const editable = this.canEditSummary();
    const layer = stage.createDiv("vam-summaries");
    layer.setAttr("role", "group");
    layer.setAttr("aria-label", t("ui.summaries_group"));
    for (const { summary, isNew } of entries) {
      const range = effectiveSummaryRange(summary, map.nodes),
        geometry = this.summaryGeometry(summary.parentId, range, summary.text);
      if (!geometry?.ok) continue;
      const el = layer.createDiv(`vam-summary is-side-${geometry.side}`);
      el.dataset.itemId = summary.id;
      el.setAttr("role", "group");
      el.setAttr("aria-label", isNew ? t("ui.summary_new_label") : t("ui.summary_label", summary.text.slice(0, 60)));
      el.tabIndex = 0;
      const svg = createSvg("svg");
      svg.addClass("vam-summary-brace");
      svg.setAttribute("aria-hidden", "true");
      svg.setAttribute("focusable", "false");
      const path = createSvg("path");
      path.setAttribute("d", geometry.path);
      path.setAttribute("fill", "none");
      svg.appendChild(path);
      el.appendChild(svg);
      const label = el.createDiv({ cls: "vam-summary-text", text: summary.text });
      label.style.left = `${geometry.label.x}px`;
      label.style.top = `${geometry.label.y}px`;
      this.mapCanvas.summaryEls.set(summary.id, el);
      el.addEventListener("focus", () => el.addClass("is-selected"));
      el.addEventListener("blur", () => el.removeClass("is-selected"));
      label.addEventListener("pointerdown", event => {
        if (event.button === 0 && !this.editingSummaryId) el.focus({ preventScroll: true });
      });
      if (!editable || isNew) continue;
      label.addEventListener("dblclick", event => {
        event.stopPropagation();
        this.startSummaryEdit(summary.id);
      });
      label.addEventListener("contextmenu", event => {
        event.preventDefault();
        event.stopPropagation();
        const menu = this.newMenu();
        menu.addItem(item =>
          item
            .setTitle(t("ui.summary_edit"))
            .setIcon("pencil")
            .onClick(() => this.startSummaryEdit(summary.id))
        );
        menu.addItem(item =>
          item
            .setTitle(t("ui.summary_use_selection"))
            .setIcon("brackets")
            .onClick(() => this.enqueue(() => this.changeSummaryRange(summary.id)))
        );
        menu.addItem(item =>
          item
            .setTitle(t("ui.summary_remove"))
            .setIcon("trash")
            .onClick(() => this.enqueue(() => this.removeSummaryItem(summary.id)))
        );
        menu.showAtMouseEvent(event);
      });
      el.addEventListener("keydown", event => {
        if (event.target !== el || event.isComposing || event.ctrlKey || event.metaKey || event.altKey) return;
        if (!event.shiftKey && (event.key === "Delete" || event.key === "Backspace")) {
          event.preventDefault();
          event.stopPropagation();
          this.enqueue(() => this.removeSummaryItem(summary.id));
        } else if (!event.shiftKey && (event.key === "Enter" || event.key === "F2")) {
          event.preventDefault();
          event.stopPropagation();
          this.startSummaryEdit(summary.id);
        }
      });
    }
    const draft = this.summaryEditDraft;
    this.summaryEditDraft = null;
    const pending = this.pendingSummary?.id ?? null;
    if (draft && this.mapCanvas.summaryEls.has(draft.id)) {
      this.mapCanvas.focusItemId = null;
      this.mapCanvas.focusNodeId = null; // the editor owns focus; paint must not hand it back to a card (that blur would commit and close)
      this.mapCanvas.focusResizeNodeId = null;
      this.startSummaryEdit(draft.id, draft.value);
    } else if (pending && this.mapCanvas.summaryEls.has(pending)) {
      this.mapCanvas.focusItemId = null;
      this.mapCanvas.focusNodeId = null;
      this.mapCanvas.focusResizeNodeId = null;
      this.startSummaryEdit(pending);
    } else if (this.mapCanvas.focusItemId && this.mapCanvas.summaryEls.has(this.mapCanvas.focusItemId)) {
      this.mapCanvas.summaryEls.get(this.mapCanvas.focusItemId)?.focus({ preventScroll: true });
      this.mapCanvas.focusItemId = null;
    }
  }
  /**
   * Opens the text editor in place of a bracket's text: Cmd/Ctrl+Enter or leaving it saves, Esc cancels. For a bracket still being
   * created, an empty text or Esc writes nothing; for a stored one an empty text removes it (one undo step each).
   */
  private startSummaryEdit(id: string, draft?: string): void {
    const el = this.mapCanvas.summaryEls.get(id);
    const stored = (this.map?.canvasItems ?? []).find(
      (item): item is SummaryItem => item.kind === "summary" && item.id === id
    );
    const isNew = !stored && this.pendingSummary?.id === id;
    if (!el || (!stored && !isNew) || !this.canEditSummary() || this.editingSummaryId) return;
    this.editingSummaryId = id;
    const body = el.querySelector<HTMLElement>(".vam-summary-text");
    body?.addClass("vam-sr-only");
    const input = el.createEl("textarea", {
      cls: "vam-summary-input",
      attr: { rows: "3", maxlength: String(TEXT_LIMIT), "aria-label": t("ui.summary_edit_label") }
    });
    // Same place as the text; the shape of the side decides which edge sits on the anchor.
    input.style.left = body?.style.left ?? "0px";
    input.style.top = body?.style.top ?? "0px";
    input.value = draft ?? stored?.text ?? "";
    let done = false;
    const close = (): void => {
      done = true;
      this.editingSummaryId = null;
      this.suspendSummaryEdit = null;
      input.remove();
      body?.removeClass("vam-sr-only");
    };
    this.suspendSummaryEdit = () => {
      done = true;
      this.editingSummaryId = null;
      this.suspendSummaryEdit = null;
      return { id, value: input.value };
    };
    const commit = (): void => {
      if (done) return;
      const value = input.value;
      close();
      const members = this.pendingSummary?.members ?? [];
      if (isNew) this.pendingSummary = null;
      this.enqueue(() => this.saveSummaryItem(id, value, isNew ? members : null));
    };
    const cancel = (): void => {
      close();
      if (isNew) {
        const first = this.pendingSummary?.members[0] ?? null;
        this.pendingSummary = null;
        this.mapCanvas.focusNodeId = first;
        this.render();
        this.mapCanvas.focusNodeId = null;
      } else el.focus({ preventScroll: true });
    };
    input.addEventListener("keydown", event => {
      // The field owns its keys: Delete, arrows and shortcuts must not reach the canvas.
      event.stopPropagation();
      if (event.isComposing) return;
      if (event.key === "Escape") {
        event.preventDefault();
        cancel();
      } else if (event.key === "Enter" && (event.ctrlKey || event.metaKey)) {
        event.preventDefault();
        commit();
      }
    });
    input.addEventListener("blur", commit);
    input.focus({ preventScroll: true });
    input.select?.();
  }
  /** Writes a new bracket (`members` given) or new text for a stored one, as one undo step; empty text writes nothing / removes. */
  private async saveSummaryItem(id: string, value: string, members: readonly string[] | null): Promise<void> {
    if (!this.map) return;
    if (members) {
      if (cleanText(value) === null) {
        this.render();
        return;
      }
      this.mapCanvas.focusItemId = id;
      try {
        await this.mapWrite.mapChange(map => {
          const result = addSummary(map.canvasItems ?? [], { id, members, text: value }, map.nodes);
          if (!result.ok) throw new Error(t(this.summaryRefusalKey(result.reason)));
          map.canvasItems = result.items;
        }, false);
        this.mapCanvas.announcer?.setText(t("ui.summary_added"));
      } catch (error) {
        this.mapCanvas.focusItemId = null;
        this.render();
        new Notice(error instanceof Error ? error.message : String(error));
      }
      return;
    }
    const current = (this.map.canvasItems ?? []).find(
      (item): item is SummaryItem => item.kind === "summary" && item.id === id
    );
    if (!current) return;
    this.mapCanvas.focusItemId = id;
    if (cleanText(value) === null) {
      this.mapCanvas.focusItemId = null;
      await this.canvasItemEdits.changeCanvasItems(id, items => removeSummary(items, id));
      this.mapCanvas.announcer?.setText(t("ui.summary_removed"));
    } else if (cleanText(value) !== current.text)
      await this.canvasItemEdits.changeCanvasItems(id, items => setSummaryText(items, id, value));
  }
  private async removeSummaryItem(id: string): Promise<void> {
    this.mapCanvas.focusItemId = null;
    await this.canvasItemEdits.changeCanvasItems(id, items => removeSummary(items, id));
    this.mapCanvas.announcer?.setText(t("ui.summary_removed"));
  }
  /** Replaces a bracket's range with the selected topics (same rules as creating one); one undo step. */
  private async changeSummaryRange(id: string): Promise<void> {
    if (!this.map) return;
    const check = this.summaryEntryCheck(this.summaryTargets());
    if (!check.ok) {
      this.mapCanvas.announcer?.setText(t(check.reason));
      new Notice(t(check.reason));
      return;
    }
    this.mapCanvas.focusItemId = id;
    // Written with mapChange, not changeCanvasItems: that one refuses while topics are being picked, which is when this is used.
    try {
      await this.mapWrite.mapChange(map => {
        const result = setSummaryMembers(map.canvasItems ?? [], id, check.members, map.nodes);
        if (!result.ok) throw new Error(t(this.summaryRefusalKey(result.reason)));
        map.canvasItems = result.items;
      }, false);
    } catch (error) {
      this.mapCanvas.focusItemId = null;
      this.render();
      const message = error instanceof Error ? error.message : String(error);
      this.mapCanvas.announcer?.setText(message);
      new Notice(message);
      return;
    }
    this.mapCanvas.announcer?.setText(t("ui.summary_range_changed"));
  }
  /** Asks for a frame's label (blank is allowed) and writes it as one undo step. */
  private editBoundaryLabel(id: string): void {
    const current = (this.map?.canvasItems ?? []).find(
      (item): item is BoundaryItem => item.kind === "boundary" && (item as BoundaryItem).id === id
    );
    if (!current || !this.canvasItemEdits.canEditCanvasItems()) return;
    new NameModal(
      this.app,
      t("ui.canvas_boundary_name"),
      current.label ?? "",
      label => {
        this.mapCanvas.focusItemId = id;
        this.enqueue(() => this.renameBoundary(id, label));
      },
      { allowEmpty: true }
    ).open();
  }
  /** Sets or clears (blank) a frame's label. */
  private async renameBoundary(id: string, label: string): Promise<void> {
    const text = label.trim();
    await this.canvasItemEdits.changeCanvasItems(id, items =>
      items.map(item => {
        if (item.kind !== "boundary" || (item as BoundaryItem).id !== id) return item;
        const { label: _old, ...rest } = item as BoundaryItem;
        return text ? { ...rest, label: text } : rest;
      })
    );
  }
  /** Frames the given topics (ids that are cards of this map, deduplicated) with an optional label; one undo step. Returns the new id. */
  private async addBoundary(ids: readonly string[], label: string): Promise<string | null> {
    if (!this.map) return null;
    const known = new Set(this.map.nodes.map(node => node.id)),
      members = [...new Set(ids)].filter(id => known.has(id));
    if (!members.length) return null;
    const id = `frame-${randomUUID().slice(0, 8)}`,
      text = label.trim();
    this.mapCanvas.focusItemId = id;
    const frame: BoundaryItem = { id, kind: "boundary", members, ...(text ? { label: text } : {}) };
    await this.mapWrite.mapChange(map => {
      const alive = map.nodes.map(node => node.id);
      map.canvasItems = [...pruneBoundaries(map.canvasItems ?? [], alive), frame];
    }, false);
    return id;
  }
  /** The selection bar's "Add frame": asks for the optional label, then frames the selected topics. */
  private openAddBoundary(): void {
    const ids = [...this.selection.state.multiSelected];
    if (!this.map || !ids.length) return;
    new NameModal(
      this.app,
      t("ui.canvas_boundary_name"),
      "",
      label => this.enqueue(async () => void (await this.addBoundary(ids, label))),
      { allowEmpty: true }
    ).open();
  }
  /** One gesture, one pointerup, one undo step: the image follows the pointer on screen and Map.md is written on release. */
  private enableCanvasItemDrag(el: HTMLElement, handle: HTMLElement, image: ImageItem | AnnotatedImageItem): void {
    const begin = (event: PointerEvent, resize: boolean): void => {
      if (event.button !== 0 || !this.map || this.placing) return;
      event.stopPropagation();
      event.preventDefault();
      el.focus({ preventScroll: true });
      const start = { x: event.clientX, y: event.clientY },
        zoom = this.map.viewport.zoom || 1,
        from = { x: image.x, y: image.y, w: image.w, h: image.h };
      let dx = 0,
        dy = 0,
        width = from.w;
      // A picture with a ring takes its cards, branches, text blocks and lines along on screen.
      const ring = !resize && isAnnotatedImage(image) ? this.ringDragPreview({ images: [image.id] }) : null;
      // The root's bar is as wide as the picture, also while the picture is being resized.
      const rootId =
        isAnnotatedImage(image) && this.map
          ? imageRoots(this.map.canvasItems ?? [], this.map.nodes).get(image.id)
          : undefined;
      const rootEl = resize && rootId !== undefined ? this.mapCanvas.cardEls.get(rootId) : undefined;
      // Its own parent line and the lines to its parts follow the picture's size.
      const rootLines =
        rootEl && rootId !== undefined && isAnnotatedImage(image)
          ? this.groupDragEdges(new Map([[rootId, rootEl]]), undefined, image)
          : null;
      // The lines from its anchors to their cards follow the size too (a picture with a root or without one).
      const anchorLines = resize && isAnnotatedImage(image) ? this.resizeAnchorLines(image) : null;
      el.setPointerCapture?.(event.pointerId);
      const move = (e: PointerEvent): void => {
        dx = (e.clientX - start.x) / zoom;
        dy = (e.clientY - start.y) / zoom;
        if (resize) {
          const ratio = from.h / from.w;
          width = Math.max(from.w + dx, IMAGE_MIN_SIZE, IMAGE_MIN_SIZE / ratio);
          el.style.width = `${width}px`;
          el.style.height = `${width * ratio}px`;
          if (rootEl) rootEl.style.width = `${width}px`;
          rootLines?.update(0, 0, width);
          anchorLines?.update(width);
        } else {
          el.style.left = `${from.x + dx}px`;
          el.style.top = `${from.y + dy}px`;
          ring?.update(dx, dy);
        }
      };
      const restore = (): void => {
        el.style.left = `${from.x}px`;
        el.style.top = `${from.y}px`;
        el.style.width = `${from.w}px`;
        el.style.height = `${from.h}px`;
        if (rootEl) rootEl.style.width = `${from.w}px`;
        rootLines?.update(0, 0);
        anchorLines?.update(from.w);
        ring?.update(0, 0);
        if (ring) this.syncDependencyHighlight();
      };
      followPointerDrag(el, {
        move,
        release: (): void => {
          this.mapCanvas.focusItemId = image.id;
          if (resize && Math.abs(width - from.w) >= 1) this.enqueue(() => this.resizeCanvasItem(image.id, width));
          else if (!resize && Math.hypot(dx, dy) >= 1)
            this.enqueue(() => this.canvasItemEdits.moveCanvasItem(image.id, Math.round(dx), Math.round(dy)));
          else restore();
        },
        cancel: (): void => {
          restore();
        }
      });
    };
    el.addEventListener("pointerdown", event => {
      if (event.target === handle) return;
      begin(event, false);
    });
    handle.addEventListener("pointerdown", event => begin(event, true));
  }
  /** While a picture is resized: puts the anchor lines at the anchors of the picture's live width (`update(from.w)` puts them back). Null when it has none drawn. */
  private resizeAnchorLines(image: AnnotatedImageItem): { update: (width: number) => void } | null {
    const lines = [...this.anchorLinks]
      .filter(([, line]) => line.imageId === image.id)
      .flatMap(([key, line]) => {
        const el = this.lineEndEl(line.topicId);
        return el ? [{ key, line, box: boxOf(el) }] : [];
      });
    if (!lines.length) return null;
    return {
      update: width => {
        const scale = width / image.w;
        for (const { key, line, box } of lines) {
          const point = {
            x: image.x + (line.point.x - image.x) * scale,
            y: image.y + (line.point.y - image.y) * scale
          };
          this.placeAnchorLine(
            key,
            {
              ...line,
              point,
              ...(line.image ? { image: { ...line.image, w: image.w * scale, h: image.h * scale } } : {})
            },
            box
          );
        }
      }
    };
  }
  /**
   * What follows the dragged things on screen: the cards of their pictures' rings and branches (an inner picture and its ring too, at any
   * depth), the pictures, the text blocks under them, the tree edges and the anchor lines. `seeds` are a picture, or the picked cards of a
   * group. `update(0, 0)` puts everything back. Null when nothing but the seeds moves (a map without a root or ring: the caller moves its own).
   */
  private ringDragPreview(seeds: {
    topics?: readonly string[];
    images?: readonly string[];
  }): { update: (dx: number, dy: number) => void } | null {
    const map = this.map;
    if (!map) return null;
    const follow = this.pictureFollowers(map, seeds);
    const seedTopics = new Set(seeds.topics ?? []);
    if (follow.images.size <= (seeds.images?.length ?? 0) && [...follow.topics].every(id => seedTopics.has(id)))
      return null;
    const moving = follow.topics;
    const stay = this.textsStay(map, follow.images, seedTopics);
    const group = new Map<string, HTMLElement>();
    const origins = new Map<string, { x: number; y: number }>();
    const roots = this.mapLayout.rootsOf(map);
    for (const node of map.nodes) {
      const el = moving.has(node.id) ? this.mapCanvas.cardEls.get(node.id) : undefined;
      if (!el) continue;
      group.set(node.id, el);
      const box = this.mapLayout.imageRootBox(node.id, map, roots);
      origins.set(node.id, { x: box?.x ?? node.x, y: box?.y ?? node.y });
    }
    const texts: { el: HTMLElement; x: number; y: number }[] = [];
    const pictures: { el: HTMLElement; x: number; y: number }[] = [];
    for (const item of map.canvasItems ?? []) {
      if (
        item.kind === "text" &&
        moving.has((item as TextItem).parentId as string) &&
        !stay.has((item as TextItem).parentId as string)
      ) {
        const el = this.mapCanvas.textEls.get((item as TextItem).id);
        if (el) texts.push({ el, x: (item as TextItem).x, y: (item as TextItem).y });
      } else if (isAnnotatedImage(item) && follow.images.has(item.id)) {
        const el = this.mapCanvas.canvasImageEls.get(item.id);
        if (el) pictures.push({ el, x: item.x, y: item.y });
      }
    }
    const edges = this.groupDragEdges(group, follow.images);
    return {
      update: (dx, dy) => {
        for (const [id, el] of group) {
          const from = origins.get(id)!;
          el.style.left = `${from.x + dx}px`;
          el.style.top = `${from.y + dy}px`;
        }
        for (const text of texts) {
          text.el.style.left = `${text.x + dx}px`;
          text.el.style.top = `${text.y + dy}px`;
        }
        for (const picture of pictures) {
          picture.el.style.left = `${picture.x + dx}px`;
          picture.el.style.top = `${picture.y + dy}px`;
        }
        edges.update(dx, dy);
      }
    };
  }
  /**
   * What moves with the given topics and pictures (see {@link imageRootFollowers}): a picture takes its root, ring and every branch
   * below them, an inner picture included at any depth; a topic that is a picture's root takes the picture. A plain card moves alone.
   */
  private pictureFollowers(
    map: MapDocument,
    seeds: { topics?: Iterable<string>; images?: Iterable<string> }
  ): { topics: Set<string>; images: Set<string> } {
    const items = map.canvasItems ?? [];
    const roots = imageRoots(items, map.nodes);
    const members = new Map<string, string[]>();
    for (const member of ringMembers(items, map.nodes)) {
      const list = members.get(member.imageId);
      if (list) list.push(member.topicId);
      else members.set(member.imageId, [member.topicId]);
    }
    const pictures = items
      .filter(isAnnotatedImage)
      .map(item => ({ id: item.id, root: roots.get(item.id), members: members.get(item.id) }));
    return imageRootFollowers(pictures, id => descendants(map.nodes, id), seeds);
  }
  /** The dragged topics whose text blocks stay put: a picked card that no picture carries (a card moves alone; a part moving with its picture takes its blocks). */
  private textsStay(map: MapDocument, images: ReadonlySet<string>, seedTopics: ReadonlySet<string>): Set<string> {
    const carried = images.size ? this.pictureFollowers(map, { images }).topics : new Set<string>();
    return new Set([...seedTopics].filter(id => !carried.has(id)));
  }
  /**
   * Moves what `follow` names by (dx, dy) on the map itself: the topics, the pictures, the text blocks under the topics, then docks the
   * roots on their pictures. `done` are the topics, pictures and blocks the caller has moved already, so nothing moves twice.
   */
  private shiftFollowers(
    map: MapDocument,
    follow: { topics: ReadonlySet<string>; images: ReadonlySet<string> },
    dx: number,
    dy: number,
    done: { topics?: ReadonlySet<string>; images?: ReadonlySet<string>; texts?: ReadonlySet<string> } = {}
  ): void {
    if (!follow.topics.size && !follow.images.size) return;
    map.nodes = map.nodes.map(node =>
      follow.topics.has(node.id) && !done.topics?.has(node.id) ? { ...node, x: node.x + dx, y: node.y + dy } : node
    );
    map.canvasItems = (map.canvasItems ?? []).map(item => {
      if (isAnnotatedImage(item) && follow.images.has(item.id) && !done.images?.has(item.id))
        return { ...item, x: item.x + dx, y: item.y + dy };
      const parent = item.kind === "text" ? ((item as TextItem).parentId as string) : undefined;
      return parent !== undefined && follow.topics.has(parent) && !done.texts?.has(parent)
        ? { ...(item as TextItem), x: (item as TextItem).x + dx, y: (item as TextItem).y + dy }
        : item;
    });
    map.nodes = dockImageRoots(map.nodes, map.canvasItems, new Set(follow.images));
  }
  /** Resizes an image to `width`, keeping its ratio; a ring the new size leaves a card in the way of is solved again. */
  private async resizeCanvasItem(id: string, width: number): Promise<void> {
    await this.canvasItemEdits.changeCanvasItems(
      id,
      items => resizeKeepRatio(items, id, width),
      map => {
        this.mapLayout.tidyAfterResize(map, new Set(), new Set([id]));
        map.nodes = dockImageRoots(map.nodes, map.canvasItems ?? [], new Set([id]));
      }
    );
  }
  // ---- Adding free images: drop, paste, "Insert image…" (ticket 30, decisions D5, D6, D11) ---------------------------
  /** Registers the three entries on the canvas; AIM maps and topic selection mode get none (D11). */
  private setupCanvasImageInput(): void {
    const viewport = this.mapCanvas.viewportEl;
    if (!viewport) return;
    // V3.3 G04-y: the right-click is bound in every state, or the image menu (rows greyed with a reason) never opens while
    // several topics are picked or the notes load. Without edit rights only the image's own menu answers; the rest stays shut.
    // Safe only while openImageMenu greys its writing rows in every state where canEditCanvasItems() is false: a new
    // condition there must also set the image menu's `off` reason.
    // V3.3 G04-z: a card answers too while the notes load (its ⋯ list opens then, writing rows greyed); in topic selection
    // the card has no ⋯, so it gets no menu either.
    viewport.addEventListener("contextmenu", event => {
      const target = event.target as Element | null;
      if (
        this.canvasItemEdits.canEditCanvasItems() ||
        target?.closest?.(".vam-canvas-image") ||
        (this.cardMenuWhileLoading() && target?.closest?.(".vam-node"))
      )
        this.onCanvasContextMenu(event);
    });
    if (!this.canvasItemEdits.canEditCanvasItems()) return;
    viewport.addEventListener("dragover", event => this.onCanvasDragOver(event));
    viewport.addEventListener("dragleave", event => this.onCanvasDragLeave(event));
    viewport.addEventListener("drop", event => this.onCanvasDrop(event));
    viewport.addEventListener("dragstart", () => {
      this.internalDrag = true;
    });
    viewport.addEventListener("dragend", () => {
      this.internalDrag = false;
    });
    // A drag whose dragend never arrived (its source was redrawn mid-drag) must not block files dragged in later: the
    // browser sends no pointer events during a drag, so the next one proves it is over.
    for (const name of ["pointerdown", "pointermove"] as const)
      viewport.addEventListener(name, () => {
        this.internalDrag = false;
      });
    viewport.addEventListener("pointermove", event => this.onCanvasPointerMove(event));
  }
  private onCanvasPointerMove(event: { clientX: number; clientY: number }): void {
    this.lastCanvasPointer = { x: event.clientX, y: event.clientY };
  }
  /** True while a drag that started inside this view (for example a card's own cover image) is under way. */
  private internalDrag = false;
  private hasFiles(event: DragEvent): boolean {
    if (this.internalDrag) return false;
    const transfer = event.dataTransfer;
    return !!transfer && ((transfer.files?.length ?? 0) > 0 || Array.from(transfer.types ?? []).includes("Files"));
  }
  private onCanvasDragOver(event: DragEvent): void {
    if (!this.canvasItemEdits.canEditCanvasItems() || !this.hasFiles(event)) return;
    event.preventDefault();
    if (event.dataTransfer) event.dataTransfer.dropEffect = "copy";
    this.mapCanvas.viewportEl?.addClass("is-image-drop");
  }
  /** The dashed canvas hint goes away when the drag leaves the canvas (not when it only moves onto a child). */
  private onCanvasDragLeave(event: DragEvent): void {
    const into = event.relatedTarget as Node | null;
    if (into && this.mapCanvas.viewportEl?.contains(into)) return;
    this.mapCanvas.viewportEl?.removeClass("is-image-drop");
  }
  private onCanvasDrop(event: DragEvent): void {
    this.mapCanvas.viewportEl?.removeClass("is-image-drop");
    const internal = this.internalDrag;
    this.internalDrag = false;
    if (internal || !this.canvasItemEdits.canEditCanvasItems() || !this.hasFiles(event)) return;
    // Any file dropped here stays inside the map: the browser must not open or navigate to it.
    event.preventDefault();
    event.stopPropagation();
    const all = Array.from(event.dataTransfer?.files ?? []),
      images = imageFilesFrom({ files: all });
    const point = this.mapCanvas.stagePoint({ x: event.clientX, y: event.clientY });
    for (const other of all.filter(item => !images.includes(item)))
      new Notice(t("ui.canvas_image_refused", other.name || "?"));
    if (images.length && point) this.queueCanvasImages(images, point);
  }
  // ---- Pictures on a card: drop and paste (ticket 32, decisions D5, D6) --------------------------------------------
  /** A card takes a dropped picture only on an ordinary editable map (the same rule as the panel's cover switch). */
  private cardAcceptsImages(node: MapNode): boolean {
    return this.canvasItemEdits.canEditCanvasItems() && this.markersEditable(node);
  }
  private onCardDragOver(event: DragEvent, card: HTMLElement, node: MapNode): void {
    if (!this.cardAcceptsImages(node) || !this.hasFiles(event)) return;
    event.preventDefault();
    // The card owns this drag: the canvas hint steps aside and its handler does not also take the file.
    event.stopPropagation();
    if (event.dataTransfer) event.dataTransfer.dropEffect = "copy";
    this.mapCanvas.viewportEl?.removeClass("is-image-drop");
    card.addClass("is-drop-target");
  }
  private onCardDragLeave(event: DragEvent, card: HTMLElement): void {
    const into = event.relatedTarget as Node | null;
    if (into && card.contains(into)) return;
    card.removeClass("is-drop-target");
  }
  private onCardDrop(event: DragEvent, card: HTMLElement, node: MapNode): void {
    card.removeClass("is-drop-target");
    // An internal drag's flag stays up here so the drop bubbles on to the canvas handler, which ignores it and ends it.
    if (!this.cardAcceptsImages(node) || !this.hasFiles(event)) return;
    event.preventDefault();
    event.stopPropagation();
    const all = Array.from(event.dataTransfer?.files ?? []),
      images = imageFilesFrom({ files: all });
    for (const other of all.filter(item => !images.includes(item)))
      new Notice(t("ui.canvas_image_refused", other.name || "?"));
    if (images.length) this.enqueueMapSession(() => this.attachCardImages(node, images));
  }
  /**
   * Puts each picture on a topic's card: the file is stored beside the note, `![[…]]` is appended to the note's
   * `## User Notes` section (created when missing) and the first picture also becomes `topic-cover`. One transaction
   * per picture (attachment, note rewrite and Map.md together), so one undo step each. Undo writes the old note text
   * back and keeps the file; redo writes the same text again. A switched or closed map drops the result unwritten.
   */
  private async attachCardImages(node: MapNode, files: File[]): Promise<void> {
    if (!this.map || !this.cardAcceptsImages(node)) return;
    const isCurrent = this.captureMapSession();
    let first = true;
    for (const file of files) {
      const read = await readImageFile(
        file,
        isCurrent,
        (reason, label) => new Notice(t(IMAGE_REFUSAL_KEY[reason], label))
      );
      if (read === "stop") return;
      if (!read) continue;
      const { data, name } = read;
      const setCover = first;
      try {
        // Last check before anything is written: from here the transaction owns the file and its rollback.
        if (!isCurrent() || !this.map) return;
        const viewport = clone(this.map.viewport);
        const entry = await this.mapWrite
          .beginMapTransaction()
          .createAttachment("image", { name, data, sourcePath: node.path })
          .rewriteNote(node.path, async (target, attachment, scoped) => {
            const note = this.app.vault.getAbstractFileByPath(target);
            if (!(note instanceof TFile)) throw new Error(target);
            const link = attachment("image");
            await scoped.app.vault.process(note, content => {
              const withEmbed = appendImageEmbed(content, link);
              return setCover ? withCover(withEmbed, link) : withEmbed;
            });
          })
          .editMap(this.path, map => {
            map.viewport = clone(viewport);
          })
          .commit({ deferRebuild: true, label: t("ui.topic_cover") });
        this.history.push(entry);
        first = false;
        await this.mapWrite.refreshAfterSavedChange();
      } catch (error) {
        errorNotice(error);
      }
    }
  }
  /**
   * The selected card's toolbar, from the card action list (card-actions.ts CARD_TOOLBAR, B08): an ordinary card "AI explore |
   * Style | Note | ⋯", an AI card "Run or Stop | Lock | AI explore | Settings | Note | ⋯". A button the moment refuses for
   * loading or a picture-book lock is not drawn (read-only leaves Note alone); another refusal says why on click. Every
   * button has a text label.
   */
  private paintCardToolbar(tools: HTMLElement, node: MapNode): CardActionContext {
    const ctx = { ...this.cardActionContext(node), surface: "toolbar" as const };
    for (const entry of actionsFor("toolbar", ctx))
      this.paintCardTool(tools, node, ctx, entry.action, entry.availability);
    // ⋯ opens while the notes load too: its rows that write are greyed with the reason (decision #35, P1.1).
    const more = this.button(tools, "⋯", () => {});
    more.addEventListener("click", () => this.openCardMoreMenu(more, node));
    more.addClass("vam-card-tool", "vam-card-tool-more");
    more.setAttr("aria-label", t("ui.card_tool_more"));
    more.setAttr("aria-haspopup", "menu");
    return ctx;
  }
  /** One toolbar button for `action`, or nothing when it is not drawn now; returns the button. */
  private paintCardTool(
    tools: HTMLElement,
    node: MapNode,
    ctx: CardActionContext,
    action: CardAction,
    availability: CardAvailability
  ): HTMLButtonElement | null {
    const stop = action.id === "stop-run-all" || (action.id === "run-stop" && ctx.aiRunning(node.id));
    // A Stop shows only when it works; Note only reads. Neither goes through whenEditing.
    const plain = stop || action.id === "open-note";
    if (
      !availability.ok &&
      (stop ||
        availability.reasonKey === CARD_ACTION_REASONS.readOnly ||
        availability.reasonKey === CARD_ACTION_REASONS.bookLock)
    )
      return null;
    const cls = stop ? "vam-card-tool-stop" : CARD_TOOL_CLASSES[action.id];
    const button = this.button(tools, t(titleKeyFor(action, "toolbar", ctx)), () => {});
    button.addClass("vam-card-tool", cls ?? `vam-card-tool-${action.id}`);
    const run = (event: MouseEvent): void => {
      const now = { ...this.cardActionContext(node), surface: "toolbar" as const };
      const state = action.available(now);
      if (!state.ok) new Notice(t(state.reasonKey, ...(state.reasonArgs ?? [])));
      else action.run(now, { opener: button, newTab: event.metaKey || event.ctrlKey });
    };
    button.addEventListener("click", event => (plain ? run(event) : this.whenEditing(() => run(event))));
    if (action.id === "open-note") button.setAttr("aria-label", t("ui.card_tool_note_label"));
    if (action.id === "style") button.setAttr("aria-haspopup", "dialog");
    if (action.id === "ai-lock") button.setAttr("aria-pressed", String(ctx.note(node.id)?.aiLocked === true));
    return button;
  }
  /**
   * The AI card's first toolbar button again (Run, its Stop, or Run all's Stop) after its state changed: the old one goes,
   * the new one comes first. Not while picking topics (no toolbar) or before the toolbar is drawn.
   */
  private repaintRunTool(tools: HTMLElement, node: MapNode, painted?: CardActionContext): void {
    for (const child of Array.from(tools.children))
      if (child.classList.contains("vam-card-tool-run") || child.classList.contains("vam-card-tool-stop"))
        child.remove();
    if (this.selection.state.multiSelectMode) return;
    const ctx = { ...(painted ?? this.cardActionContext(node)), surface: "toolbar" as const };
    const first = actionsFor("toolbar", ctx).filter(
      entry => entry.action.id === "stop-run-all" || entry.action.id === "run-stop"
    );
    for (const entry of first.reverse()) {
      const button = this.paintCardTool(tools, node, ctx, entry.action, entry.availability);
      if (button) tools.prepend(button);
    }
  }
  /** The card's toolbar Style button (the popover's anchor), if the card is drawn with one. */
  private styleToolOf(id: string): HTMLElement | null {
    const card = this.mapCanvas.cardEls.get(id);
    return (card && cardToolbars.get(card)?.querySelector<HTMLElement>(".vam-card-tool-style")) ?? null;
  }
  /** What the Style popover shows pressed for the card, as saved. */
  private styleStateOf(id: string): StylePopoverState {
    return {
      color: TOPIC_COLORS.find(color => color === this.notes.get(id)?.color) ?? null,
      styles: this.styleOf(id),
      hasBranch: !!this.map && branchNoteIds(this.map.nodes, id).length > 1
    };
  }
  /**
   * The toolbar Style popover (style-popover.ts) for the card, under its Style button. Each choice is one write and one undo
   * step through changeTopicColor or changeTopicStyle, after whenEditing and mergeUnlocked (the whole branch when the box
   * is ticked; not the picture-book locks, decision #62); a refused choice puts the saved state back.
   */
  private openStyleFor(node: MapNode, opener?: HTMLElement): void {
    this.styleOpen?.pop.close();
    if (!this.map) return;
    const anchor = opener ?? this.styleToolOf(node.id) ?? this.mapCanvas.cardEls.get(node.id);
    if (!anchor) return;
    const host = this.contentEl.querySelector?.<HTMLElement>(".vam-canvas-overlay") ?? this.contentEl;
    const id = node.id;
    const write = (branch: boolean, change: (live: MapNode) => Promise<void>): void => {
      let queued = false;
      this.whenEditing(() => {
        const live = this.mapNodeById(id);
        if (!live || !this.runAvailability.mergeUnlocked(branch ? this.branchIds(id) : [id])) return;
        queued = true;
        this.enqueue(async () => {
          await change(live);
          if (this.styleOpen?.pop === pop) pop.update(this.styleStateOf(id));
        });
      });
      if (!queued) pop.update(this.styleStateOf(id));
    };
    const pop = openStylePopover(host, anchor, this.styleStateOf(id), {
      onColor: (color, branch) => write(branch, live => this.changeTopicColor(live, color, branch)),
      onStyles: (styles, branch) => write(branch, live => this.changeTopicStyle(live, styles, branch)),
      onClose: () => {
        if (this.styleOpen?.pop !== pop) return;
        this.styleOpen = null;
        pop.el.ownerDocument?.removeEventListener("pointerdown", outside, true);
        // A repaint replaced the button the popover opened from; the focus goes to the card's new one.
        if (!anchor.isConnected) this.styleToolOf(id)?.focus();
      }
    });
    const outside = (event: PointerEvent): void => {
      const target = event.target as Node | null;
      if (target && !pop.el.contains(target) && !this.styleToolOf(id)?.contains(target)) pop.close();
    };
    pop.el.ownerDocument?.addEventListener("pointerdown", outside, true);
    this.styleOpen = { nodeId: id, mapId: this.map.id, pop };
    this.placeStylePopover();
  }
  /** Puts the Style popover just under its card's Style button (or the card), inside its host. */
  private placeStylePopover(): void {
    const open = this.styleOpen;
    if (!open) return;
    const anchor = this.styleToolOf(open.nodeId) ?? this.mapCanvas.cardEls.get(open.nodeId);
    const box = anchor?.getBoundingClientRect?.();
    const area = open.pop.el.parentElement?.getBoundingClientRect?.();
    if (!box || !area) return;
    open.pop.el.style.left = `${Math.round(box.left - area.left)}px`;
    open.pop.el.style.top = `${Math.round(box.bottom - area.top + 4)}px`;
  }
  /** Before a repaint: takes the Style popover out of the page; returns the control inside it that held the focus. */
  private detachStylePopover(): HTMLElement | null {
    const open = this.styleOpen;
    if (!open) return null;
    const active = this.contentEl?.ownerDocument?.activeElement ?? null;
    // Not instanceof HTMLElement: a popout window has its own HTMLElement.
    const held = active && open.pop.el.contains(active) ? (active as HTMLElement) : null;
    open.pop.el.remove();
    return held;
  }
  /** After a repaint: puts the popover back under its card, or closes it when the card or the map is gone or cannot be styled. */
  private remountStylePopover(held: HTMLElement | null): void {
    const open = this.styleOpen;
    if (!open) return;
    const overlay = this.contentEl?.querySelector?.<HTMLElement>(".vam-canvas-overlay");
    if (!this.map || this.map.id !== open.mapId || !this.mapCanvas.cardEls.get(open.nodeId) || !overlay) {
      open.pop.close();
      return;
    }
    overlay.appendChild(open.pop.el);
    this.placeStylePopover();
    held?.focus();
  }
  /** The edge "+ Topic card" on a single editable card (V3.3 A6); it sits on the card's edge and never changes its size. */
  private paintCardEdgeEntries(card: HTMLElement, node: MapNode): void {
    if (
      !this.cardTextEditable() ||
      this.runAvailability.bookLock().structure ||
      !this.plugin.settings ||
      !isManagedMapPath(this.plugin.settings, this.path)
    )
      return;
    const entries: CardEdgeEntry[] = [
      {
        kind: "add",
        label: t("ui.card_edge_add"),
        ariaLabel: t("ui.card_edge_add_label"),
        onClick: () => this.addTopicFromEdge(node)
      }
    ];
    // The AI card entry opens the usual setup popover; the card is made only when it is saved (V3.3 A7).
    if (!aiCardsHidden() && !this.runAvailability.bookLock().ai)
      entries.push({
        kind: "ai",
        label: t("ui.card_edge_ai"),
        ariaLabel: t("ui.card_edge_ai_label"),
        onClick: () => this.whenEditing(() => this.openAiCardPopover(null, node))
      });
    paintCardEdge(card, entries, this.edgeSideOf(node), !this.renderingCard);
  }
  /** The side child cards grow toward (read from the layout, never changed); other layouts fall back to the right. */
  private edgeSideOf(node: MapNode): CardEdgeSide {
    // An image root is a bar on its picture, and its parts stand in a ring right beside it: its entry sits above the bar, in the ring margin.
    if (this.mapLayout.imageRootBox(node.id)) return "up";
    const direction = this.map ? this.mapLayout.directionOf(this.map, node.id) : "right";
    return direction === "left" || direction === "down" || direction === "up" ? direction : "right";
  }
  /** True from the click on an edge entry until its topic is made: a second click (or an old button) adds nothing. */
  private edgeAddPending = false;
  private addTopicFromEdge(node: MapNode): void {
    if (this.edgeAddPending || this.inlineName?.created) return;
    this.whenEditing(() => {
      this.edgeAddPending = true;
      this.enqueue(async () => {
        try {
          await this.addNode(node);
        } finally {
          this.edgeAddPending = false;
        }
      });
    });
  }
  /** The toolbar's ⋯: the card's actions that are not on its toolbar (card-actions.ts ruleMoreSet), in the list's order. */
  private openCardMoreMenu(button: HTMLElement, node: MapNode): void {
    if (!this.map || this.presentation) return;
    const menu = this.newMenu(node.id);
    this.drawInDom(menu);
    this.addCardActions(menu, "more", node);
    const box = button.getBoundingClientRect();
    menu.showAtPosition({ x: box.left, y: box.bottom });
  }
  /** A menu row's key or click hint, drawn after its title (an Obsidian-drawn menu only); a reason goes on its own line. */
  private menuHint(item: MenuItem, text: string, cls = "vam-menu-hint"): void {
    (item as unknown as { dom?: HTMLElement }).dom?.createSpan({ cls, text });
  }
  /**
   * A card's right-click actions (card-actions.ts ruleContextSet): its toolbar's, a separator, then its ⋯ list. Remove (the
   * list's last) only when the caller asks for it.
   */
  private addCardMenuActions(menu: Menu, node: MapNode, withRemove = false): void {
    if (!this.map) return;
    this.addCardActions(menu, "context", node, withRemove ? [] : ["remove"]);
  }
  /**
   * The card actions `surface` offers for `node` (or for a canvas image, P5.3), in order: a separator after the toolbar's part
   * and between groups. One that cannot run now stays, greyed, with its reason on the next line; a click checks again before it runs.
   */
  private addCardActions(
    menu: Menu,
    surface: "more" | "context",
    node: MapNode | { image: { id: string; annotated: boolean } },
    skip: readonly CardActionId[] = []
  ): void {
    const contextNow = (): CardActionContext =>
      "image" in node ? { ...this.cardActionContext(null), image: node.image } : this.cardActionContext(node);
    const ctx = { ...contextNow(), surface };
    const kind = cardActionKind(ctx);
    const toolbar: readonly CardActionId[] = kind === "card" || kind === "ai-card" ? CARD_TOOLBAR[kind] : [];
    let section: number | "toolbar" | null = null;
    for (const { action, availability } of actionsFor(surface, ctx)) {
      if (skip.includes(action.id)) continue;
      const next = toolbar.includes(action.id) ? "toolbar" : action.group;
      if (section !== null && next !== section) menu.addSeparator();
      section = next;
      // The picture book draws its own row and submenu (book-chapter-rewrite.ts); greyed, it is a plain row with the reason.
      if (action.id === "book" && availability.ok) {
        action.run(ctx, { menu });
        continue;
      }
      const run = (newTab: boolean, target?: Menu): void =>
        this.whenEditing(() => {
          const now = { ...contextNow(), surface };
          if (action.available(now).ok) action.run(now, { newTab, menu: target });
        });
      let sub: Menu | undefined;
      menu.addItem(item => {
        item.setTitle(t(titleKeyFor(action, surface, ctx))).setIcon(action.iconFor?.(ctx) ?? action.icon);
        if (action.warning) item.setWarning(true);
        if (!availability.ok) {
          item.setDisabled(true);
          (item as unknown as { dom?: HTMLElement }).dom?.addClass("vam-menu-has-reason");
          this.menuHint(item, t(availability.reasonKey, ...(availability.reasonArgs ?? [])), "vam-menu-reason");
          return;
        }
        if (action.id === "add-other") {
          sub = (item as unknown as { setSubmenu?: () => Menu }).setSubmenu?.();
          if (sub) keepSubmenuBeside(sub, menu);
          return;
        }
        item.onClick(event => run(!!event && (event.metaKey || event.ctrlKey)));
        const keys = shortcutKeysFor(action);
        if (action.id === "open-note") this.menuHint(item, t("ui.card_menu_open_note_hint", shortcutLabel("Mod")));
        else if (keys?.length) this.menuHint(item, shortcutLabel(keys[0]));
      });
      // The other topic types fill its submenu (or this menu, where submenus are not drawn); choosing one adds the topic.
      if (action.id === "add-other" && availability.ok) action.run(ctx, { menu: sub ?? menu });
    }
  }
  private planPreviewState?: PlanPreview;
  /** The dashed preview of the chat plan waiting for a yes (chat-plan-overlay.ts). */
  private get planPreview(): PlanPreview {
    return (this.planPreviewState ??= new PlanPreview({
      session: this.session,
      planToken: () => this.mapChatConversation.planToken,
      stage: () => this.mapCanvas.stageEl,
      cardEls: () => this.mapCanvas.cardEls,
      imageEls: () => this.mapCanvas.canvasImageEls,
      shownCards: () => this.canvasNodes(),
      pushHints: map => pushHintsFor(map, this.mapCanvas.cardEls, this.mapCanvas.summaryEls)
    }));
  }
  private chatRollupState?: ChatRollup;
  /** The chat's roll-up of final questions (chat-rollup.ts). */
  private get chatRollup(): ChatRollup {
    return (this.chatRollupState ??= new ChatRollup({
      session: this.session,
      runs: this.cardRuns,
      closed: () => this.closed,
      chain: () => this.chatChain,
      selectionIds: () => this.chatControl.chatSelectionIds(),
      planNodes: () => this.subtreePlanNodes(),
      basisRelations: () => this.basisRelations(),
      isFinalQuestion: id => this.isFinalQuestionId(id),
      locked: id => !!this.runAvailability.aiLockReason("write", [id]),
      readSources: signal => this.readMapSourceGroups(signal),
      integrate: (id, signal, groups, alive) => this.topicIntegration.integrateOne(id, signal, groups, alive)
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
      renameMapTo: title => this.renameMapTo(title),
      records: () => this.chatRecords,
      recordTarget: () => this.chatLog.target(),
      flushSteers: send => this.flushSteers(send)
    }));
  }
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
  /** Opens the topic note in a new main-area tab (the details sidebar is the other way to read it). */
  private openNoteInTab(node: MapNode): void {
    const file = this.app.vault.getAbstractFileByPath(node.path);
    if (!(file instanceof TFile)) {
      new Notice(t("ui.the_file_was_moved_or_deleted_you_can_remove_this_node_from"));
      return;
    }
    void this.app.workspace
      .getLeaf("tab")
      .openFile(file)
      .catch(error => new Notice(error instanceof Error ? error.message : String(error)));
  }
  /** Folds or unfolds a card's branch: the card's fold tool and its menu entry. */
  private toggleCollapsed(node: MapNode): void {
    // The Layout menu's "tidy after fold" switch: the whole map is re-arranged and the camera centres on this card.
    const tidy = this.plugin.settings.autoTidyOnFold;
    this.enqueue(async () => {
      const mark = this.history.mark();
      try {
        await this.mapWrite.mapChange(map => {
          const n = map.nodes.find(item => item.id === node.id);
          if (!n) return;
          // The layout takes the card at the height it last had in its new state (one pass, no second tidy).
          const pinned =
            tidy && this.mapLayout.heightsSeenMap === map.id
              ? this.mapLayout.heightsKnown.get(this.mapLayout.foldKey(n.id, !n.collapsed))
              : undefined;
          this.mapLayout.heightPin = pinned ? { id: n.id, height: pinned } : null;
          n.collapsed = !n.collapsed;
          // Folding moves nothing; unfolding keeps the revealed cards where they were stored and pushes only what they cover.
          if (tidy || !this.mapLayout.placesLocally(map)) this.mapLayout.arrangeAll(map);
          else if (!n.collapsed) {
            const revealed = new Set<string>();
            const reveal = (id: string): void => {
              for (const child of map.nodes) {
                if (child.parentId !== id || revealed.has(child.id)) continue;
                revealed.add(child.id);
                if (!child.collapsed) reveal(child.id);
              }
            };
            reveal(n.id);
            if (revealed.size) {
              this.mapLayout.pushFrom(map, revealed);
              // A card still covered after the push (a revealed card over its own neighbour) falls back to the whole layout.
              if (cardsOverlapAny(map.nodes, revealed, this.mapLayout.cardHeightOf, this.mapLayout.cardWidthOf))
                this.mapLayout.arrangeAll(map);
            }
          }
          this.mapLayout.heightPin = null;
        });
      } finally {
        this.mapLayout.heightPin = null;
      }
      if (!tidy || !this.map) return;
      // Cards just unfolded were laid out with guessed heights; drawn now, the map is laid out again with the real ones, in the
      // same undo step as the fold.
      this.flushChatRender();
      if (computeTidy(this.map, copy => this.mapLayout.arrangeAll(copy)).positions.size) {
        await this.mapWrite.mapChange(map => this.mapLayout.arrangeAll(map), false);
        this.history.collapseSince(mark);
      }
      const placed = this.map?.nodes.find(item => item.id === node.id);
      if (placed) this.focusNode(placed, true, true);
    });
  }
  /** Keyboard and command route of the fold: focus stays on the card through the repaint. */
  private collapseByKey(node: MapNode): void {
    this.whenEditing(() => {
      this.mapCanvas.focusNodeId = node.id;
      this.toggleCollapsed(node);
    });
  }
  /** Space down on a focused card: a plain press arms a fold that the key-up carries out unless a pan began. */
  private onCardSpaceDown(event: KeyboardEvent, node: MapNode): boolean {
    if (event.code !== "Space" || event.ctrlKey || event.metaKey || event.altKey || event.shiftKey || event.isComposing)
      return false;
    // The fold is the card action list's (cardKeyAction): offered only with subtopics, refused in selection mode, while
    // the notes load and while presenting.
    if (!this.cardKeyAction("toggle-collapse", node, event)) return false;
    event.preventDefault();
    if (!event.repeat) this.spacePendingNodeId = node.id;
    return true;
  }
  private onWindowBlur(): void {
    this.spaceHeld = false;
    this.spacePendingNodeId = null;
  }
  private onSpaceKeyUp(): void {
    const id = this.spacePendingNodeId;
    this.spacePendingNodeId = null;
    const node = id ? this.map?.nodes.find(item => item.id === id) : undefined;
    if (node) this.cardKeyAction("toggle-collapse", node)?.();
  }
  /** True while the notes load on a map shown for editing: a card's list still opens, its writing rows greyed (the toolbar draws no ⋯ in topic selection, so no menu there). */
  private cardMenuWhileLoading(): boolean {
    return !!this.map && !this.presentation && this.notesLoading() && !this.selection.state.multiSelectMode;
  }
  private onCanvasContextMenu(event: MouseEvent): void {
    const hit = event.target as Element | null;
    const refEl = hit?.closest?.<HTMLElement>(".vam-knowledge-ref");
    if (refEl) {
      const refId = refEl.dataset.refId,
        ref = this.map ? readKnowledgeRefs(this.map).find(item => item.id === refId) : undefined;
      if (!ref) return;
      event.preventDefault();
      const menu = this.newMenu();
      const found = this.refResolved.get(ref.id);
      if (found?.ok)
        menu.addItem(item =>
          item
            .setTitle(t("ui.knowledge_ref_open"))
            .setIcon("external-link")
            .onClick(() => void this.openKnowledgeRef(ref))
        );
      if (this.canEditKnowledgeRefs())
        menu.addItem(item =>
          item
            .setTitle(t("ui.knowledge_ref_remove"))
            .setIcon("trash-2")
            .setWarning(true)
            .onClick(() => this.enqueue(() => this.removeKnowledgeRefById(ref.id)))
        );
      menu.showAtMouseEvent(event);
      return;
    }
    const card = hit?.closest?.<HTMLElement>(".vam-node");
    // While the notes load one card's list still opens, its rows that write greyed with the reason (decision #35, P1.1).
    const loadingCard = this.cardMenuWhileLoading();
    if (card && !hit?.closest?.(INTERACTIVE_SELECTOR) && (this.canEditSummary() || loadingCard)) {
      const cardId = [...this.mapCanvas.cardEls].find(([, el]) => el === card)?.[0];
      if (cardId) {
        event.preventDefault();
        // Loading: only the card's own list, never the selection's rows.
        const ids =
          !loadingCard && this.selection.state.multiSelected.has(cardId)
            ? [...this.selection.state.multiSelected]
            : [cardId];
        const menu = this.newMenu(cardId);
        // One topic outside topic selection: the card's whole list (its toolbar's, then its ⋯ list, Remove last), drawn by
        // Obsidian so a greyed row can show its reason.
        const topic = ids.length === 1 ? this.map?.nodes.find(item => item.id === cardId) : undefined;
        const single = topic && !this.selection.state.multiSelectMode ? topic : undefined;
        if (single) {
          this.drawInDom(menu);
          this.addCardMenuActions(menu, single, true);
        }
        // A selection of cards keeps these here.
        if (!single)
          menu.addItem(item =>
            item
              .setTitle(t("ui.summary_add"))
              .setIcon("brackets")
              .onClick(() => this.addSummaryOver(ids))
          );
        // One topic only; the AIM conclusion cards have their own style row in the settings.
        if (topic && !single)
          menu.addItem(item =>
            item
              .setTitle(t("ui.note_style_menu"))
              .setIcon("palette")
              .onClick(() => void this.chooseTopicStyle(topic))
          );
        // The Menu key and Shift+F10 send a contextmenu event at (0, 0): put the menu beside the card, where a keyboard user is.
        if (event.clientX === 0 && event.clientY === 0) {
          const box = card.getBoundingClientRect();
          menu.showAtPosition({ x: box.left, y: box.bottom });
        } else menu.showAtMouseEvent(event);
      }
      return;
    }
    const editable = this.canvasItemEdits.canEditCanvasItems();
    const target = event.target as Element | null;
    const imageEl = target?.closest?.<HTMLElement>(".vam-canvas-image");
    // While the notes load or topics are picked the image's menu still opens, its rows that write greyed with the reason
    // (decision #35, V3.3 G04-x); an anchor's menu does not. A presentation opens neither.
    if (imageEl && !this.presentation) {
      const dot = target?.closest?.<HTMLElement>(".vam-anchor[data-anchor-id]");
      const anchorId = dot?.dataset.anchorId;
      if (dot && anchorId && imageEl.dataset.itemId && !this.placing && !this.picking) {
        if (editable) this.openAnchorMenu(event, imageEl.dataset.itemId, anchorId, dot);
      } else this.openImageMenu(event, imageEl);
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
    const menu = this.newMenu();
    menu.addItem(item =>
      item
        .setTitle(t("ui.canvas_image_insert"))
        .setIcon("image-plus")
        .onClick(() => this.openCanvasImagePicker(point))
    );
    if (this.canvasItemEdits.canEditText())
      menu.addItem(item => {
        item.setTitle(t("ui.text_node_add_here")).setIcon("sticky-note");
        // The picture-book lock greys the row and says why (decision #35).
        if (this.textAddLocked()) {
          this.drawInDom(menu);
          item.setDisabled(true);
          (item as unknown as { dom?: HTMLElement }).dom?.addClass("vam-menu-has-reason");
          this.menuHint(item, t(CARD_ACTION_REASONS.bookLock), "vam-menu-reason");
          return;
        }
        item.onClick(() => this.enqueue(() => this.textNodes.addFreeText(point)));
      });
    if (sessionFor(this.plugin).getReference() && this.canEditKnowledgeRefs())
      menu.addItem(item =>
        item
          .setTitle(t("ui.knowledge_ref_paste"))
          .setIcon("clipboard-paste")
          .onClick(() => this.pasteKnowledgeRef(this.selection.state.selected ?? null))
      );
    menu.showAtMouseEvent(event);
  }
  /** The system file picker, images only; the chosen files take the same path as a drop. */
  private openCanvasImagePicker(point: { x: number; y: number }): void {
    const isCurrent = this.captureMapSession();
    const input = this.contentEl.createEl("input", {
      cls: "vam-sr-only",
      attr: { type: "file", accept: "image/*", multiple: "" }
    });
    input.addEventListener("change", () => {
      const chosen = Array.from(input.files ?? []);
      input.remove();
      if (chosen.length && isCurrent()) this.queueCanvasImages(chosen, point);
    });
    input.click();
  }
  /**
   * Paste (D6): called after the private format was ruled out. Image files with no selected topic become free images
   * at the last pointer position (the viewport centre when there is none). With a selected topic the picture belongs
   * on the card (ticket 32, P5): nothing is consumed here, so plain text still reaches the clipboard group.
   * Returns true when it took the event.
   */
  private pasteCanvasImages(event: ClipboardEvent): boolean {
    if (!this.canvasItemEdits.canEditCanvasItems()) return false;
    const images = imageFilesFrom({ files: Array.from(event.clipboardData?.files ?? []) });
    if (!images.length) return false;
    // A selected topic (the one the panel shows) takes the picture on its card; other selections leave it alone.
    // Clipboard text next to the picture (a spreadsheet range, say) still goes to the outline in the clipboard group.
    const target = this.map?.nodes.find(item => item.id === this.selection.state.selected);
    if (target && this.cardAcceptsImages(target) && !event.clipboardData?.getData("text/plain")) {
      event.preventDefault();
      this.enqueueMapSession(() => this.attachCardImages(target, images));
      return true;
    }
    if (this.selection.state.selected || this.selection.state.multiSelected.size) return false;
    const point = this.mapCanvas.stagePoint(this.lastCanvasPointer);
    if (!point) return false;
    event.preventDefault();
    this.queueCanvasImages(images, point);
    return true;
  }
  /** Fences the gesture on this map and this open of it, then queues the writes. */
  private queueCanvasImages(files: File[], point: { x: number; y: number }): void {
    this.enqueueMapSession(() => this.insertCanvasImages(files, point));
  }
  /**
   * Reads each file, lets `acceptImage` decide, and only then writes: the attachment and the new canvas item in one
   * transaction (one undo step per picture). The fence compares the map path and open epoch taken before the read;
   * a switched or closed map drops the result without writing anything. A refusal or failure is a Notice.
   */
  private async insertCanvasImages(files: File[], point: { x: number; y: number }): Promise<void> {
    if (!this.canvasItemEdits.canEditCanvasItems()) return;
    const isCurrent = this.captureMapSession();
    let offset = 0;
    for (const file of files) {
      const read = await readImageFile(
        file,
        isCurrent,
        (reason, label) => new Notice(t(IMAGE_REFUSAL_KEY[reason], label))
      );
      if (read === "stop") return;
      if (!read) continue;
      const { data, name } = read;
      const natural = imageSize(data) ?? { width: 240, height: 160 },
        scale = Math.min(1, 320 / Math.max(natural.width, natural.height)),
        w = Math.max(IMAGE_MIN_SIZE, Math.round(natural.width * scale)),
        h = Math.max(IMAGE_MIN_SIZE, Math.round(natural.height * scale)),
        id = `img-${randomUUID().slice(0, 8)}`,
        x = point.x + offset,
        y = point.y + offset;
      try {
        // Last check before anything is written: from here the transaction owns the file and its rollback.
        if (!isCurrent()) return;
        this.mapCanvas.focusItemId = id;
        await this.mapWrite.mapChangeSnapshots(
          (map, attachment) => {
            map.canvasItems = addImage(map.canvasItems ?? [], { id, path: attachment("image"), x, y, w, h });
          },
          false,
          [],
          { name, data }
        );
        offset += 24;
      } catch (error) {
        this.mapCanvas.focusItemId = null;
        errorNotice(error);
      }
    }
  }
  private async removeSelected(): Promise<void> {
    if (!this.map) return;
    const before = clone(this.map),
      ids = new Set<string>();
    const roots = this.selectedRoots();
    for (const root of roots) {
      const branchIds = new Set([root.id, ...descendants(before.nodes, root.id)]);
      for (const id of branchIds) ids.add(id);
    }
    if (!this.runAvailability.mergeUnlocked(ids)) return;
    const consumers = await livingRemovalConsumers(this.app, this.plugin.repo, before, ids);
    const removed = before.nodes.filter(node => ids.has(node.id)),
      parkFolder = this.plugin.repo.topicFolder(this.path, "Unassigned"),
      viewport = clone(this.map.viewport);
    const tx = this.mapWrite.beginMapTransaction();
    for (const node of removed) tx.park(node.path, parkFolder, before.id, "unassigned");
    let entry: TransactionEntry;
    try {
      entry = await tx
        .editMap(this.path, map => {
          // Map.md on disk may hold an older viewport: the edit starts from the one on screen.
          map.viewport = clone(viewport);
          map.nodes = map.nodes.filter(node => !ids.has(node.id));
          removeRelationsForTopics(map, ids);
          this.dropTextLinks(map, ids);
        })
        .commit();
    } catch (error) {
      this.render();
      if (isTransactionError(error, "rollback-failed"))
        throw Object.assign(
          new AggregateError(
            (error as Partial<AggregateError>).errors ?? [error],
            t("error.batch_remove_rollback_failed")
          ),
          { kind: "rollback-failed" as const }
        );
      throw error;
    }
    this.selection.afterRemove();
    this.history.push(entry);
    await this.mapWrite.refreshAfterSavedChange();
    this.noticeLivingRemoval(consumers);
  }
  private noticeLivingRemoval(consumers: readonly string[]): void {
    if (!consumers.length) return;
    const names = consumers
      .slice(0, 5)
      .map(id => this.notes.get(id)?.title ?? id)
      .join(", ");
    const remaining = consumers.length > 5 ? ` (+${consumers.length - 5})` : "";
    new Notice(t("ui.living_node_removed_source_0", names + remaining));
  }
  private chooseSelectedParent(copyNodes: boolean): void {
    if (!this.map) return;
    const roots = this.selectedRoots();
    if (!this.runAvailability.mergeUnlocked(roots.flatMap(root => this.branchIds(root.id)))) return;
    new TopicTreeModal(
      this.app,
      copyNodes ? t("ui.copy_to") : t("ui.move_to"),
      t("ui.choose_a_new_parent_topic"),
      this.map.nodes,
      target => this.notes.get(target.id)?.title ?? target.path,
      target => copyNodes || roots.every(root => canParent(this.map!.nodes, root.id, target.id)),
      target =>
        this.enqueue(() => (copyNodes ? this.copySelected(target) : this.moveBranches(this.selectedRoots(), target)))
    ).open();
  }
  /**
   * Moves the branches under `roots` below `target` (null = to the top level), as one history entry. Each branch keeps
   * its own descendants; the moved branches are laid out once, in the same entry. With `before` (a child of `target`) the
   * moved topics are placed right in front of it instead of last.
   */
  private async moveBranches(
    roots: MapNode[],
    target: MapNode | null,
    clearSelection = true,
    before?: MapNode
  ): Promise<void> {
    if (!this.map) return;
    if (!this.runAvailability.mergeUnlocked([...(target ? [target.id] : []), ...roots.map(root => root.id)])) return;
    await this.mapWrite.mapChange(map => {
      const moved = new Set<string>();
      const branchOf = new Map<string, Set<string>>();
      // The siblings take the order on screen first; each moved topic then comes last among the new parent's children (before the layout).
      if (target) {
        map.nodes = this.mapLayout.onScreenSiblingOrder(map);
        // The moved branches go under the target in the order they have on screen: by their place along the target's sibling axis (the selection lists them in the saved order, which may differ, also across old parents).
        if (roots.length > 1) {
          const vertical = ["down", "up"].includes(this.mapLayout.directionOf(map, target.id));
          const along = (root: MapNode) => {
            const node = map.nodes.find(item => item.id === root.id)!;
            return vertical ? node.x : node.y;
          };
          roots = [...roots].sort((a, b) => along(a) - along(b));
        }
      }
      // Decided per branch before the move: it leaves a parent that grows the way the target grows (and on the same side in a balanced map).
      const carried = new Set(
        target && roots.length > 1 ? roots.filter(root => this.growsLikeTarget(map, root, target)).map(r => r.id) : []
      );
      for (const root of roots) {
        if (target && !canParent(map.nodes, root.id, target.id))
          throw new Error(t("ui.circular_links_are_not_allowed"));
        const moving = map.nodes.find(item => item.id === root.id)!;
        moving.parentId = target?.id ?? null;
        delete moving.afterTextId;
        if (target) map.nodes = this.moveLastAmongSiblings(map.nodes, target.id, root.id);
        if (target && before) map.nodes = reorderSiblings(map.nodes, target.id, root.id, before.id);
        const branch = new Set([root.id, ...descendants(map.nodes, root.id)]);
        branchOf.set(root.id, branch);
        for (const id of branch) moved.add(id);
      }
      if (target) {
        map.nodes.find(node => node.id === target.id)!.collapsed = false;
        // One layout for the moved branches under the target, in the same history entry as the move.
        if (roots.length > 1 && !before && this.mapLayout.placesLocally(map)) {
          // A batch move keeps the branches' distances to each other: the top branch is laid out, the rest shift by the same offset, then only overlaps are pushed apart.
          // The lead comes from the branches that grow like the target (the others are laid out again, so their offset must not move the carried ones); with none, from all.
          const leads = roots.filter(root => carried.has(root.id));
          const lead = (leads.length ? leads : roots)
            .map(root => map.nodes.find(item => item.id === root.id)!)
            .reduce((a, b) => (b.y < a.y ? b : a));
          const start = new Map(
            map.nodes.filter(node => moved.has(node.id)).map(node => [node.id, { x: node.x, y: node.y }])
          );
          const first = start.get(lead.id)!;
          const leadCarried = carried.has(lead.id);
          const everyone = leadCarried
            ? new Map(map.nodes.map(node => [node.id, { x: node.x, y: node.y }]))
            : undefined;
          const items = leadCarried && map.canvasItems ? clone(map.canvasItems) : undefined;
          // The other moved roots are not laid out yet: set aside, so their old places are not "the previous sibling" the lead is put below (it would land far from the target, ahead of its true order).
          const asideIds = new Set(roots.filter(root => root.id !== lead.id).map(root => root.id));
          const setParent = (parentId: string | null) => {
            map.nodes = map.nodes.map(node => (asideIds.has(node.id) ? { ...node, parentId } : node));
          };
          setParent(null);
          try {
            this.mapLayout.arrangeBranch(map, target.id, branchOf.get(lead.id)!, undefined);
          } finally {
            setParent(target.id);
          }
          const placed = map.nodes.find(node => node.id === lead.id)!;
          const dx = placed.x - first.x,
            dy = placed.y - first.y;
          // A lead that grows like the target is carried whole (its hand-placed inner offsets stay): the layout only gave the offset, so what it pushed is put back and only real overlaps are pushed below.
          if (everyone) {
            for (const node of map.nodes) {
              const home = everyone.get(node.id);
              if (home) Object.assign(node, home);
            }
            if (items) map.canvasItems = items;
          }
          // Only branches that are carried (or the lead, already arranged) shift and push; a branch of another way is left for the arrangement below.
          const left = new Set(
            roots
              .filter(root => !carried.has(root.id) && root.id !== lead.id)
              .flatMap(root => [...branchOf.get(root.id)!])
          );
          const rest = new Set(
            [...moved].filter(id => !left.has(id) && (leadCarried || !branchOf.get(lead.id)!.has(id)))
          );
          for (const node of map.nodes) {
            const was = rest.has(node.id) ? start.get(node.id) : undefined;
            if (was) Object.assign(node, { x: was.x + dx, y: was.y + dy });
          }
          this.mapLayout.pushFrom(map, rest);
          // A branch that grows another way than the target is arranged under it (it may be re-arranged).
          for (const root of roots)
            if (root.id !== lead.id && !carried.has(root.id))
              this.mapLayout.arrangeBranch(map, target.id, branchOf.get(root.id)!, undefined);
        } else this.mapLayout.arrangeBranch(map, target.id, moved, undefined);
      } else {
        for (const root of roots) this.arrangeTree(map, root.id, branchOf.get(root.id)!);
      }
    });
    this.selection.afterMove(clearSelection);
    this.render();
  }
  /**
   * The topic outline's only way to move a topic: a drop next to a row or under it (`target`, `place`), or Alt+Up/Down (`shift`).
   * Returns the reason in words when the move is refused (nothing is written then), null otherwise. The write is moveBranches
   * (one history entry) or the canvas's Alt+arrow sibling shift; no other reparent code.
   */
  async outlineMove(id: string, to: OutlineMove): Promise<string | null> {
    const map = this.map;
    const node = map?.nodes.find(item => item.id === id);
    if (!map || !node) return null;
    if (this.presentation || this.notesLoading() || this.runAvailability.bookLock().structure || map.aim)
      return t("ui.outline_move_readonly");
    const merging = (ids: string[]): string | null =>
      ids.some(item => this.runAvailability.isMerging(item)) ? t("ui.merge_locked") : null;
    if ("shift" in to) {
      if (!node.parentId) return null;
      const reason = merging([node.id, node.parentId]);
      if (reason) return reason;
      this.enqueue(() => this.shiftSiblingByKey(node, to.shift, false));
      return null;
    }
    const target = map.nodes.find(item => item.id === to.target);
    const parent = to.place === "into" ? target : map.nodes.find(item => item.id === target?.parentId);
    if (!target || !parent || (to.place !== "into" && (target.id === id || target.afterTextId))) return null;
    if (!canParent(map.nodes, id, parent.id)) return t("ui.circular_links_are_not_allowed");
    const reason = merging([parent.id, node.id]);
    if (reason) return reason;
    let before: MapNode | undefined;
    if (to.place !== "into") {
      const siblings = this.mapLayout
        .onScreenSiblingOrder(map)
        .filter(item => item.parentId === parent.id && !item.afterTextId);
      const others = siblings.filter(item => item.id !== id);
      const at = others.findIndex(item => item.id === target.id);
      before = to.place === "before" ? target : others[at + 1];
      if (node.parentId === parent.id && !node.afterTextId) {
        const slot = before ? others.indexOf(before) : others.length;
        const next = [...others.slice(0, slot), node, ...others.slice(slot)];
        if (next.every((item, index) => item.id === siblings[index].id)) return null;
      }
    }
    this.enqueue(() => this.moveBranches([node], parent, false, before));
    return null;
  }
  private async copySelected(target: MapNode): Promise<void> {
    await this.copyBranches(this.selectedRoots(), target, {});
  }
  /**
   * Duplicates the branches under `roots` below `target` (null = as new top-level trees), as one transaction. Copy to…
   * gives each copy the "copy" suffix; a paste keeps the title (`keepTitle`) and may add relations between copied
   * topics, given by the original ids. Returns the new top topics.
   */
  private async copyBranches(
    roots: MapNode[],
    target: MapNode | null,
    options: {
      keepTitle?: boolean;
      relations?: readonly { kind: TopicRelationKind; from: string; to: string; description?: string }[];
    }
  ): Promise<MapNode[]> {
    if (!this.map) return [];
    const before = clone(this.map);
    if (
      !this.runAvailability.mergeUnlocked([
        ...(target ? [target.id] : []),
        ...roots.flatMap(root => [root.id, ...descendants(before.nodes, root.id)])
      ])
    )
      return [];
    const repo = this.plugin.repo,
      replacement = new Map<string, string>();
    return this.writeNewBranches(before, target, async (copies, pairs, relations) => {
      for (const root of roots) {
        const branch: MapNode[] = [];
        const append = (node: MapNode): void => {
          branch.push(node);
          for (const child of before.nodes.filter(item => item.parentId === node.id)) append(child);
        };
        append(root);
        for (const original of branch) {
          const copy = await repo.duplicateNote(
            original.path,
            before,
            this.path,
            options.keepTitle ? { keepTitle: true } : {}
          );
          replacement.set(original.id, copy.id);
          copy.parentId =
            original.id === root.id
              ? (target?.id ?? null)
              : (replacement.get(original.parentId!) ?? target?.id ?? null);
          copy.x = (target ? target.x + 340 : 80) + (original.x - root.x);
          copy.y = (target ? target.y : 80) + roots.indexOf(root) * 220 + (original.y - root.y);
          copies.push(copy);
          pairs.push({ from: original.path, to: copy.path });
        }
      }
      for (const link of options.relations ?? []) {
        const from = replacement.get(link.from),
          to = replacement.get(link.to);
        if (from && to)
          relations.push({
            kind: link.kind,
            from,
            to,
            ...(link.description !== undefined ? { description: link.description } : {})
          });
      }
    });
  }
  /**
   * Writes new notes (made by `create`, which pushes each one into `copies` as soon as it exists) together with the
   * Map.md edit as one transaction and one history step. A failure parks the notes in Unassigned (never deletes them).
   */
  private async writeNewBranches(
    before: MapDocument,
    target: MapNode | null,
    create: (
      copies: MapNode[],
      pairs: Array<{ from: string; to: string }>,
      relations: TopicRelation[]
    ) => Promise<void>,
    cross?: CrossCut,
    /** Places new top-level trees itself (an analysis tree grows down from its root); the default arranges them by the map's layout. */
    placeTree?: (nodes: MapNode[], copies: MapNode[], map: MapDocument) => MapNode[]
  ): Promise<MapNode[]> {
    const viewport = clone(before.viewport);
    const copies: MapNode[] = [],
      pairs: Array<{ from: string; to: string }> = [],
      newRelations: TopicRelation[] = [],
      repo = this.plugin.repo,
      parkFolder = repo.topicFolder(this.path, "Unassigned");
    let entry: TransactionEntry;
    try {
      await cross?.snapshot();
      await create(copies, pairs, newRelations);
      // Only the new copies are written, before the transaction; a failure parks them like any other.
      if (pairs.length) await repo.rewriteCopiedNoteLinks(pairs);
      // The rebuild after the paste covers the new copies and the target parent (its child list) only: no other note of
      // the map or the vault is rewritten (B27; storage-data: a note without a reason to change stays byte-identical).
      const tx = cross
        ? cross.begin()
        : this.mapWrite.beginMapTransaction({
            roots: [],
            paths: [...copies.map(copy => copy.path), ...(target ? [target.path] : [])]
          });
      for (const copy of copies) tx.create(copy.path, parkFolder, before.id);
      cross?.join(tx);
      entry = await tx
        .editMap(this.path, map => {
          map.viewport = clone(viewport);
          const found = target ? map.nodes.find(node => node.id === target.id) : null;
          if (target && !found) throw new Error(t("ui.outline_import_selected_missing"));
          map.nodes.push(...copies);
          if (found) {
            found.collapsed = false;
            this.mapLayout.arrangeBranch(map, found.id, new Set(copies.map(copy => copy.id)), undefined);
          } else if (placeTree) map.nodes = placeTree(map.nodes, copies, map);
          else
            for (const top of copies.filter(copy => copy.parentId === null))
              map.nodes = arrangeNewTree(
                map.nodes,
                top.id,
                new Set([top.id, ...descendants(copies, top.id)]),
                this.mapLayout.cardHeightOf,
                layoutOf(map)
              );
          for (const link of newRelations) {
            if (!relationAllowed(map.topicRelations ?? [], link)) continue;
            setTopicRelations(map, [...(map.topicRelations ?? []), link]);
          }
        })
        .commit();
    } catch (error) {
      this.render();
      // A rollback that did not fail is complete in value; the source notes also get their exact bytes back. A failure
      // here loses nothing (the values are already back), so it is not reported as a failed rollback.
      if (cross && !isTransactionError(error, "rollback-failed")) await cross.restore().catch(() => {});
      // The copies are created outside the transaction: park them (never delete them) and rebuild.
      let parkFailure: { error: unknown } | undefined;
      try {
        const parkedPaths: string[] = [];
        for (const copy of copies) {
          if (!this.app.vault.getAbstractFileByPath(copy.path)) continue;
          const parked = await repo.moveUnique(copy.path, parkFolder);
          parkedPaths.push(parked);
          await repo.setLifecycle(parked, before.id, "", "unassigned");
        }
        // Only the parked copies are rebuilt: a failed write must not rewrite any other note.
        if (parkedPaths.length) await this.plugin.rebuildDerivedData({ roots: [], paths: parkedPaths });
      } catch (parkError) {
        parkFailure = { error: parkError };
      }
      if (parkFailure || isTransactionError(error, "rollback-failed")) {
        const earlier: unknown[] = isTransactionError(error, "rollback-failed")
          ? ((error as Partial<AggregateError>).errors ?? [error])
          : [error];
        throw Object.assign(
          new AggregateError(
            parkFailure ? [...earlier, parkFailure.error] : earlier,
            t("error.batch_copy_rollback_failed")
          ),
          { kind: "rollback-failed" as const }
        );
      }
      throw error;
    }
    if (cross) await cross.finish(entry);
    else this.history.push(this.copyEntry(entry));
    this.selection.afterPaste();
    await this.mapWrite.refreshAfterSavedChange();
    return copies.filter(copy => copy.parentId === (target?.id ?? null));
  }
  // ---- Clipboard: copy and paste of branches inside one map (decisions #25, #29) -----------------------------------
  private mapClipboardState?: MapClipboard;
  private get mapClipboard(): MapClipboard {
    return (this.mapClipboardState ??= new MapClipboard({
      view: () => this,
      plugin: () => this.plugin,
      map: () => this.map,
      path: () => this.path,
      closed: () => this.closed,
      loading: () => this.notesLoading(),
      readOnly: () => this.clipboardReadOnly(),
      isActiveView: () => this.app.workspace?.getActiveViewOfType?.(VisualAgentMapView) === this,
      selection: () => this.selection,
      notes: () => this.notes,
      refreshCutMarks: () => this.refreshCutMarks(),
      enqueue: work => this.enqueue(work),
      paste: {
        images: event => this.pasteCanvasImages(event),
        outline: (request, placement) => this.importOutlineIntoMap(request, placement),
        branches: (payload, raw) => this.pasteBranches(payload, raw)
      }
    }));
  }
  /** True when branches cannot be changed here: integration mode, AIM, or no saved map. */
  private clipboardReadOnly(): boolean {
    return this.notesLoading() || this.selection.state.multiSelectMode || this.outlineImportTarget().map !== "editable";
  }
  /**
   * Pastes under the selected topic (or as new top-level trees). When the clipboard string is exactly what this plugin
   * wrote and its source is still this map, the source notes are duplicated (D2); otherwise only the payload's
   * whitelisted fields make new notes.
   */
  private async pasteBranches(payload: ClipboardPayload, raw: string): Promise<void> {
    const map = this.map;
    if (!map || this.clipboardReadOnly()) {
      new Notice(t("ui.clipboard_paste_readonly"));
      return;
    }
    const target = map.nodes.find(node => node.id === this.selection.state.selected) ?? null;
    const record = sessionFor(this.plugin).match(raw);
    let tops: MapNode[] = [];
    const source = record && record.sourceMapPath === this.path && record.sourceMapId === map.id ? record : null;
    const nodeIds = source?.nodeIds ?? [];
    const ids = new Set(nodeIds);
    const byId = new Map(map.nodes.map(node => [node.id, node] as const));
    // The source must still be the same tree: every copied topic exists and keeps the parent the payload recorded.
    const intact =
      source !== null &&
      nodeIds.length === payload.nodes.length &&
      payload.nodes.every((clip, index) => {
        const node = byId.get(nodeIds[index]);
        if (!node) return false;
        if (clip.parent === null) return !node.parentId || !ids.has(node.parentId);
        return node.parentId === nodeIds[payload.nodes.findIndex(item => item.id === clip.parent)];
      });
    if (record?.mode === "cut" && source && !intact) {
      // The source changed after the cut: it is not moved, and the mark goes away; the payload is pasted as a copy.
      sessionFor(this.plugin).cancelCut();
      this.refreshCutMarks();
    }
    // A Living Node cut transfers the original files and IDs. Ordinary unrelated cuts keep the existing D8 behavior.
    if (record?.mode === "cut" && !source && record.sourceMapPath !== this.path) {
      const accepted = await this.acceptCrossCut(payload, record);
      if (!accepted) return;
      const sourceMap = await this.plugin.repo.readMap(record.sourceMapPath);
      const living = await livingCrossCut(
        this.app,
        this.plugin.repo,
        sourceMap,
        map,
        new Set(record.nodeIds),
        target?.id
      );
      if (living.preserveIdentity) {
        tops = await this.moveLivingAcrossMaps(accepted, target, payload, record);
        if (tops.length) this.noticeLivingRemoval(living.affected);
      } else {
        tops = await this.copyFromOtherMap(
          accepted,
          target,
          payload,
          record.nodeIds,
          this.crossCutOf(payload, record, accepted.branch, undefined, target?.id)
        );
      }
      const landed = this.map?.nodes.find(node => node.id === tops[0]?.id);
      if (landed) {
        this.selection.setSelected(landed.id);
        this.render();
        this.focusNode(landed, false);
      }
      return;
    }
    // A copy made in another map: its notes are duplicated into this one, the source map is only read (D2, D3).
    const cross =
      record?.mode === "copy" && !source && record.sourceMapPath !== this.path
        ? await this.crossSourceOf(payload, record)
        : null;
    if (cross && record) {
      tops = await this.copyFromOtherMap(cross, target, payload, record.nodeIds);
    } else if (source && intact) {
      const roots = payload.nodes
        .map((clip, index) => (clip.parent === null ? byId.get(nodeIds[index]) : undefined))
        .filter((node): node is MapNode => !!node);
      if (record?.mode === "cut") {
        const check = canPasteCut(
          map.nodes,
          roots.map(root => root.id),
          target?.id ?? null
        );
        if (!check.ok) {
          new Notice(t(check.reason === "into-own-branch" ? "ui.clipboard_cut_into_own" : "ui.clipboard_cut_missing"));
          // A refused paste is a failed cut check: the pending cut and its dashed marks go with the refusal (FLOWS).
          sessionFor(this.plugin).cancelCut();
          this.refreshCutMarks();
          return;
        }
        await this.moveBranches(roots, target);
        sessionFor(this.plugin).cancelCut();
        this.refreshCutMarks();
        const moved = this.map?.nodes.find(node => node.id === roots[0].id);
        if (moved) {
          this.selection.setSelected(moved.id);
          this.render();
          this.focusNode(moved, false);
        }
        return;
      }
      const original = (clipId: string): string => nodeIds[payload.nodes.findIndex(item => item.id === clipId)];
      tops = await this.copyBranches(roots, target, {
        keepTitle: true,
        relations: payload.relations.map(link => ({
          kind: link.kind,
          from: original(link.from),
          to: original(link.to),
          ...(link.description !== undefined ? { description: link.description } : {})
        }))
      });
    } else {
      const plan = planPaste(payload);
      if (!plan.ok) {
        new Notice(t("ui.clipboard_paste_invalid"));
        return;
      }
      const repo = this.plugin.repo,
        settings = this.plugin.settings,
        before = clone(map),
        model = target
          ? inheritModel((await repo.readNote(target.path, map)).model, settings.cliModel)
          : settings.cliModel;
      tops = await this.writeNewBranches(before, target, async (copies, _pairs, relations) => {
        for (const item of plan.items) {
          const node = await repo.createNote(
            item.title,
            model,
            before,
            this.path,
            target || item.parent !== null ? "inherited" : "workspace",
            {
              topicKind: item.kind,
              detail: item.body,
              ...(item.kind === "hypothesis"
                ? {
                    ...(item.leaning ? { hypothesisLeaning: item.leaning } : {}),
                    ...(item.strength ? { hypothesisStrength: item.strength } : {})
                  }
                : {})
            }
          );
          node.parentId = item.parent === null ? (target?.id ?? null) : copies[item.parent].id;
          copies.push(node);
        }
        for (const link of plan.relations)
          relations.push({
            kind: link.kind,
            from: copies[link.from].id,
            to: copies[link.to].id,
            ...(link.description !== undefined ? { description: link.description } : {})
          });
      });
    }
    const placed = this.map?.nodes.find(node => node.id === tops[0]?.id);
    if (placed) {
      this.selection.setSelected(placed.id);
      this.render();
      this.focusNode(placed, false);
    }
  }
  /** The recorded source of a copy made in another map, when that map still holds exactly those topics and notes; else null. */
  private async crossSourceOf(
    payload: ClipboardPayload,
    record: { sourceMapPath: string; sourceMapId: string; nodeIds: readonly string[]; notePaths: readonly string[] }
  ): Promise<{ branch: MapNode[]; roots: MapNode[] } | null> {
    try {
      const sourceMap = await this.plugin.repo.readMap(record.sourceMapPath);
      const found = resolveCrossSource(payload, record, sourceMap);
      if (!found || found.branch.some(node => !this.app.vault.getAbstractFileByPath(node.path))) return null;
      return found;
    } catch {
      return null;
    }
  }
  /**
   * Duplicates topics of another map under `target` (null = new top-level trees) as one transaction of this map. The
   * source notes are only read; links in the copies are rewritten from the source note's place by writeNewBranches.
   */
  private async copyFromOtherMap(
    source: { branch: MapNode[]; roots: MapNode[] },
    target: MapNode | null,
    payload: ClipboardPayload,
    nodeIds: readonly string[],
    cross?: CrossCut
  ): Promise<MapNode[]> {
    if (!this.map) return [];
    const before = clone(this.map);
    if (!this.runAvailability.mergeUnlocked(target ? [target.id] : [])) return [];
    const repo = this.plugin.repo,
      replacement = new Map<string, string>(),
      rootOf = new Map<string, MapNode>();
    return this.writeNewBranches(
      before,
      target,
      async (copies, pairs, relations) => {
        for (const original of source.branch) {
          const root = source.roots.includes(original) ? original : (rootOf.get(original.parentId!) ?? original);
          rootOf.set(original.id, root);
          const copy = await repo.duplicateNote(original.path, before, this.path, { keepTitle: true });
          replacement.set(original.id, copy.id);
          copy.parentId = source.roots.includes(original)
            ? (target?.id ?? null)
            : (replacement.get(original.parentId!) ?? target?.id ?? null);
          copy.x = (target ? target.x + 340 : 80) + (original.x - root.x);
          copy.y = (target ? target.y : 80) + source.roots.indexOf(root) * 220 + (original.y - root.y);
          copies.push(copy);
          pairs.push({ from: original.path, to: copy.path });
        }
        for (const link of payload.relations) {
          const from = replacement.get(nodeIds[payload.nodes.findIndex(item => item.id === link.from)]),
            to = replacement.get(nodeIds[payload.nodes.findIndex(item => item.id === link.to)]);
          if (from && to)
            relations.push({
              kind: link.kind,
              from,
              to,
              ...(link.description !== undefined ? { description: link.description } : {})
            });
        }
      },
      cross
    );
  }
  /**
   * A cut made in another map: decides, before anything is written, whether its branches can still be cut out of the
   * source map. Returns the branches found there, or null after saying why (the cut mark stays unless the source is
   * gone, so the paste can be retried).
   */
  private async acceptCrossCut(
    payload: ClipboardPayload,
    record: ClipRecord
  ): Promise<{ branch: MapNode[]; roots: MapNode[] } | null> {
    const session = sessionFor(this.plugin),
      from = record.sourceMapPath;
    const refuse = (key: TranslationKey, drop = false): null => {
      if (drop && session.cancelCut()) this.refreshCutMarks();
      new Notice(t(key));
      return null;
    };
    if (!this.app.vault.getAbstractFileByPath(from)) return refuse("ui.clipboard_cut_missing", true);
    // The source map may be open in another view: its pending save goes out first, and an open conflict window stops the cut.
    for (const view of this.plugin.views()) {
      if (view === this || view.path !== from) continue;
      if (view.mapWrite.conflictOpen) return refuse("ui.clipboard_cut_cross_busy");
      await view.flushPendingViewport();
    }
    let sourceMap: MapDocument;
    try {
      sourceMap = await this.plugin.repo.readMap(from);
    } catch {
      return refuse("ui.clipboard_cut_missing", true);
    }
    const found = resolveCrossSource(payload, record, sourceMap);
    const problem = cutSourceProblem(sourceMap, record, found);
    if (problem === "gone") return refuse("ui.clipboard_cut_missing", true);
    if (problem === "changed" || !found) return refuse("ui.clipboard_cut_cross_changed");
    if (
      found.branch.some(
        node => this.plugin.topicRuns.isBusy(node.path) || livingCoordinator(this.plugin).busy(node.path)
      )
    )
      return refuse("ui.merge_locked");
    return found;
  }
  /** Move original notes as one cross-map transaction, so Undo/Redo can restore
   * the exact stable node IDs and content rather than a duplicated snapshot. */
  private async moveLivingAcrossMaps(
    source: { branch: MapNode[]; roots: MapNode[] },
    target: MapNode | null,
    payload: ClipboardPayload,
    record: ClipRecord
  ): Promise<MapNode[]> {
    if (!this.map || !this.runAvailability.mergeUnlocked(target ? [target.id] : [])) return [];
    const destination = clone(this.map);
    const graph = (map: MapDocument): string =>
      JSON.stringify(map.nodes.map(node => [node.id, node.path, node.parentId]));
    const ids = new Set(source.branch.map(node => node.id));
    const roots = new Set(source.roots.map(node => node.id));
    const cross = this.crossCutOf(payload, record, source.branch, destination.id, target?.id);
    await cross.snapshot();
    const tx = cross.begin();
    cross.join(tx);
    const tops: MapNode[] = [];
    try {
      const entry = await tx
        .editMap(this.path, (map, resolve) => {
          if (
            map.id !== destination.id ||
            graph(map) !== graph(destination) ||
            map.nodes.some(node => ids.has(node.id))
          )
            throw new Error("ambiguous-card-identity");
          const parent = target ? map.nodes.find(node => node.id === target.id) : null;
          if (target && !parent) throw new Error(t("ui.outline_import_selected_missing"));
          const moved = source.branch.map(original => {
            const node = { ...clone(original), path: resolve(original.path) };
            if (roots.has(node.id)) node.parentId = parent?.id ?? null;
            delete node.afterTextId;
            return node;
          });
          tops.splice(0, tops.length, ...moved.filter(node => roots.has(node.id)));
          map.nodes.push(...moved);
          for (const relation of payload.relations) {
            const from = record.nodeIds[payload.nodes.findIndex(item => item.id === relation.from)];
            const to = record.nodeIds[payload.nodes.findIndex(item => item.id === relation.to)];
            if (!ids.has(from) || !ids.has(to)) continue;
            const link: TopicRelation = {
              kind: relation.kind,
              from,
              to,
              ...(relation.description !== undefined ? { description: relation.description } : {})
            };
            if (relationAllowed(map.topicRelations ?? [], link))
              setTopicRelations(map, [...(map.topicRelations ?? []), link]);
          }
          if (parent) {
            parent.collapsed = false;
            this.mapLayout.arrangeBranch(map, parent.id, ids, undefined);
          } else {
            for (const top of tops)
              map.nodes = arrangeNewTree(
                map.nodes,
                top.id,
                new Set([top.id, ...descendants(moved, top.id)]),
                this.mapLayout.cardHeightOf,
                layoutOf(map)
              );
          }
        })
        .commit();
      await cross.finish(entry);
    } catch (error) {
      if (!isTransactionError(error, "rollback-failed")) await cross.restore().catch(() => {});
      throw error;
    }
    this.selection.afterPaste();
    await this.mapWrite.refreshAfterSavedChange();
    return tops;
  }
  /** The source side of a cross-map cut: re-check before writing; transfer or park originals. */
  private crossCutOf(
    payload: ClipboardPayload,
    record: ClipRecord,
    branch: MapNode[],
    destinationId?: string,
    destinationParentId?: string
  ): CrossCut {
    const plugin = this.plugin,
      repo = plugin.repo,
      from = record.sourceMapPath,
      into = this.path,
      id = crypto.randomUUID(),
      removed = new Set(branch.map(node => node.id)),
      texts = new Map<string, string>();
    // Set by the source map's edit; a retried edit overwrites it, so the Notice counts one run.
    let droppedImageRelations = 0;
    const assertSource = (sourceMap: MapDocument): void => {
      const problem = cutSourceProblem(sourceMap, record, resolveCrossSource(payload, record, sourceMap));
      if (problem)
        throw new Error(t(problem === "gone" ? "ui.clipboard_cut_missing" : "ui.clipboard_cut_cross_changed"));
    };
    return {
      snapshot: async () => {
        for (const node of branch) texts.set(node.path, await this.app.vault.read(repo.file(node.path)));
      },
      restore: async () => {
        for (const [path, text] of texts) {
          if (!this.app.vault.getAbstractFileByPath(path)) continue;
          // Putting a parked note back rewrites its `updated:` stamp and front matter order; anything else is left alone.
          // The check runs on the text `process` hands over, so an edit made after any earlier read is never overwritten.
          await this.plugin.repo.app.vault.process(repo.file(path), current =>
            current !== text && sameApartFromStamps(current, text) ? text : current
          );
        }
      },
      begin: () =>
        this.beginCrossTransaction(from, async () => {
          const sourceMap = await repo.readMap(from);
          assertSource(sourceMap);
          if (branch.some(node => plugin.topicRuns.isBusy(node.path) || livingCoordinator(plugin).busy(node.path)))
            throw new Error(t("ui.merge_locked"));
          const destination = await repo.readMap(into);
          if (destinationId && destination.id !== destinationId) throw new Error("changed-target-identity");
          const checked = await livingCrossCut(this.app, repo, sourceMap, destination, removed, destinationParentId);
          if (checked.preserveIdentity !== Boolean(destinationId)) throw new Error("changed-source-identity");
        }),
      join: tx => {
        const parkFolder = repo.topicFolder(from, "Unassigned");
        for (const node of branch) {
          if (destinationId) tx.unpark(node.path, repo.topicFolder(into, "Notes"), destinationId, destinationId);
          else tx.park(node.path, parkFolder, record.sourceMapId, "unassigned");
        }
        tx.editMap(from, map => {
          // The transaction hands over Map.md as it reads it at commit: a change made since the checks stops here.
          assertSource(map);
          map.nodes = map.nodes.filter(node => !removed.has(node.id));
          droppedImageRelations = removeRelationsForTopics(map, removed).droppedAnchorRelations;
          this.dropTextLinks(map, removed);
        });
      },
      finish: async entry => {
        if (droppedImageRelations > 0)
          new Notice(t("ui.cross_cut_dropped_image_relations_0", String(droppedImageRelations)));
        ledgerFor(plugin).push({
          id,
          paths: [from, into],
          entry: { undo: () => entry.undo(), redo: () => entry.redo() }
        });
        this.history.push(this.crossMapEntry(id));
        if (sessionFor(plugin).cancelCut()) this.refreshCutMarks();
        try {
          this.mapWrite.adoptSavedMap(await repo.readMap(into));
        } catch {
          /* The saved change is reloaded by refreshAfterSavedChange. */
        }
      }
    };
  }
  /**
   * A transaction over two maps that holds no view: the entry outlives the views, so every view of a map is found
   * through the plugin when it is needed. `verify` runs on the source map after its open view settled any conflict and
   * before anything is written.
   */
  private beginCrossTransaction(sourcePath: string, verify: () => Promise<void>): Transaction {
    const plugin = this.plugin;
    return beginTransaction({
      repo: plugin.repo,
      rebuildDerivedData: scoped => plugin.rebuildDerivedData(undefined, scoped),
      refreshNotes: (paths, scoped) => plugin.rebuildDerivedData(paths, scoped),
      validateStructure: (before, after) => validateLivingStructure(plugin.repo.app, plugin.repo, before, after),
      onApplied: () => {},
      checkConflict: async mapPath => {
        // The source map is judged first, so a cut that cannot go ahead never opens a conflict window in its view.
        if (mapPath === sourcePath) await verify();
        for (const view of plugin.views())
          if (view.path === mapPath && (await view.mapWrite.resolveMapConflict())) await view.mapWrite.persist();
      }
    });
  }
  /** History proxy of a change that touched two maps: undo and redo go through the plugin's ledger, which runs each once. */
  private crossMapEntry(id: string): Action {
    return {
      label: t("ui.clipboard_cut_cross_history"),
      undo: () => this.runCrossMap(id, "undo"),
      redo: () => this.runCrossMap(id, "redo")
    };
  }
  private async runCrossMap(id: string, direction: "undo" | "redo"): Promise<void> {
    const result = await ledgerFor(this.plugin).run(id, direction);
    if (result.ran) {
      // The other map's view reloads when the write queue ends; this view adopts its own map now.
      if (this.path) this.mapWrite.adoptSavedMap(await this.plugin.repo.readMap(this.path));
      return;
    }
    if (result.reason === "failed" || result.reason === "broken") {
      if (result.error === undefined) throw new Error(t("ui.cross_map_undo_broken"));
      if (isTransactionError(result.error, "stale") || isTransactionError(result.error, "guard"))
        throw new Error(t("ui.cross_map_undo_refused"));
      // Thrown as it is: a failed rollback keeps its `rollback-failed` kind and its messages (errors cross realms in tests).
      throw result.error as Error;
    }
    // Another view already ran it (or it is gone): nothing to do, and this view's proxy goes away. `travel` has already
    // moved the proxy to the other stack; take it out of that one too, so it cannot be pressed again.
    if (result.reason === "wrong-state" || result.reason === "unknown") {
      const mark = this.history.mark();
      if (direction === "undo") {
        this.history.redo();
        this.history.discardSince(mark);
      } else {
        this.history.discardSince({ ...mark, length: mark.length - 1 });
      }
    }
  }
  /** After this view's history was cleared: puts back a proxy for each cross-map change of this map that is still applied. */
  private restoreCrossProxies(): void {
    if (!this.path) return;
    for (const item of ledgerFor(this.plugin).entriesFor(this.path))
      if (item.status === "applied") this.history.push(this.crossMapEntry(item.id));
  }
  /** One history step for a copy: the commit's entry, with its own message when undo cannot be fully restored. */
  private copyEntry(entry: TransactionEntry): TransactionEntry {
    return {
      ...entry,
      undo: async scope => {
        try {
          await entry.undo(scope);
        } catch (error) {
          if (isTransactionError(error, "rollback-failed"))
            throw Object.assign(
              new AggregateError(
                (error as Partial<AggregateError>).errors ?? [error],
                t("error.copy_rollback_restore_failed")
              ),
              { kind: "rollback-failed" as const }
            );
          throw error;
        }
      }
    };
  }
  private async claimToCurrent(file: TFile): Promise<void> {
    if (!this.map) return;
    const id = crypto.randomUUID(),
      original = file.path;
    const entry = await this.mapWrite
      .beginMapTransaction()
      .unpark(original, this.plugin.repo.topicFolder(this.path, "Notes"), this.map.id, this.map.id)
      .editMap(this.path, (map, resolve) => {
        map.nodes.push({
          id,
          path: resolve(original),
          parentId: null,
          x: 80,
          y: Math.max(-100, ...map.nodes.map(item => item.y)) + 240,
          collapsed: false
        });
      })
      .commit();
    this.selection.setSelected(id);
    this.history.push(entry);
    await this.mapWrite.refreshAfterSavedChange();
    const node = this.map?.nodes.find(item => item.id === id);
    if (node) this.focusNode(node);
  }
  private async relinkMissingNode(node: MapNode, file: TFile): Promise<void> {
    if (!this.map) return;
    const original = file.path;
    const entry = await this.mapWrite
      .beginMapTransaction()
      .unpark(original, this.plugin.repo.topicFolder(this.path, "Notes"), this.map.id, this.map.id)
      .editMap(this.path, (map, resolve) => {
        const replacement = map.nodes.find(item => item.id === node.id);
        if (!replacement) throw new Error(t("ui.the_node_to_relink_was_not_found"));
        rebaseMapNotePaths(map, moveNotePath(replacement.path, resolve(original)));
      })
      .commit();
    this.history.push(entry);
    await this.mapWrite.refreshAfterSavedChange();
  }
  private async parkFile(
    file: TFile,
    collection: "Unassigned" | "Archive",
    state: "unassigned" | "archived"
  ): Promise<void> {
    if (!this.map) return;
    const entry = await this.mapWrite
      .beginMapTransaction()
      .park(file.path, this.plugin.repo.topicFolder(this.path, collection), this.map.id, state)
      .commit();
    this.history.push(entry);
    await this.mapWrite.refreshAfterSavedChange();
  }
  private async transferToTopic(file: TFile, topic: TopicInfo): Promise<void> {
    const entry = await this.mapWrite.beginMapTransaction().transfer(file.path, topic, "unassigned").commit();
    this.history.push(entry);
    await this.mapWrite.refreshAfterSavedChange();
  }
  private async transferAndAdd(file: TFile, topic: TopicInfo): Promise<void> {
    const original = file.path;
    const entry = await this.mapWrite
      .beginMapTransaction()
      .transfer(original, topic, "add")
      .editMap(topic.mapPath, (map, resolve) => {
        map.nodes.push({
          id: crypto.randomUUID(),
          path: resolve(original),
          parentId: null,
          x: 80,
          y: Math.max(-100, ...map.nodes.map(item => item.y)) + 240,
          collapsed: false
        });
      })
      .commit();
    this.history.push(entry);
    await this.mapWrite.refreshAfterSavedChange();
  }
  /** Shows the card in the right pane: the user's request, or (`follow`) a selection the pane follows when it is shown. */
  private openDetails(node: MapNode, intent: "user" | "follow" = "user"): void {
    void this.plugin
      .openDetails(this.plugin.repo.file(node.path), undefined, intent, this.notes.get(node.id)?.aiCard)
      .catch(error => new Notice(error instanceof Error ? error.message : String(error)));
  }
  private async travel(redo: boolean): Promise<void> {
    // Undo and redo replace Map.md like any change: an outside edit goes through the same conflict window first.
    // The flag only counts for this click: a value left by another path must not show the notice.
    this.mapWrite.adoptedHeldMap = false;
    if (
      this.map &&
      this.path &&
      (redo ? this.history.canRedo : this.history.canUndo) &&
      (await this.mapWrite.resolveMapConflict())
    ) {
      await this.mapWrite.persist();
      await this.mapWrite.hydrate();
      this.render();
      return;
    }
    if (this.mapWrite.adoptedHeldMap) {
      // The step this click would have undone or redone is gone with the history: say so instead of doing nothing.
      this.mapWrite.adoptedHeldMap = false;
      await this.mapWrite.hydrate();
      this.render();
      new Notice(t("ui.map_chat_history_reset_by_other_tab"));
      return;
    }
    const action = redo ? this.history.redo() : this.history.undo();
    if (!action) return;
    try {
      await (redo ? action.redo() : action.undo());
      await this.mapWrite.hydrate();
      this.render();
      // A run's step goes on without the cards that changed since: say which stay as they are.
      const kept = (action as { skipped?: string[] }).skipped;
      if (kept?.length) new Notice(t("ui.history_kept_cards_0", [...new Set(kept)].join(t("ui.proof_join"))));
    } catch (error) {
      if (redo) this.history.undo();
      else this.history.redo();
      throw error;
    }
  }
  private updateHistoryButtons(): void {
    // A reply's "Undo this reply" button follows redo / undo done by hand too.
    this.chat?.refreshReplyUndo();
    const undo = this.contentEl?.querySelector<HTMLButtonElement>("[data-history=undo]"),
      redo = this.contentEl?.querySelector<HTMLButtonElement>("[data-history=redo]");
    const label = (button: HTMLButtonElement, text: string): void => {
      if (button.dataset.icon) button.setAttr("aria-label", text);
      else button.setText(text);
    };
    if (undo) {
      undo.disabled = !this.history.canUndo;
      label(undo, this.history.undoEntry?.label ? t("ui.undo_0", this.history.undoEntry.label) : t("ui.undo"));
    }
    if (redo) {
      redo.disabled = !this.history.canRedo;
      label(redo, this.history.redoEntry?.label ? t("ui.redo_0", this.history.redoEntry.label) : t("ui.redo"));
    }
  }
  /**
   * Reads the map back after a write. With `scope` (the end of a plugin write) only when a file this view collected since
   * its last read-back is its Map.md or one of its notes; `scope.seq` is the plugin's event number when the read-back
   * started. Without it, always.
   */
  async synchronize(scope?: { seq: number }): Promise<void> {
    if (this.followedFrom) {
      // Moved during the write by a rename no VAM step claimed (an outside one): the undo steps name the old paths. A
      // move rolled back to where it started changed nothing.
      if (this.followedFrom !== this.path) this.history.clear();
      this.followedFrom = null;
    }
    // A batch of chat writes reads the map back once, when it is done.
    if (this.syncHold > 0) {
      this.syncPending = true;
      return;
    }
    if (!this.path || !this.map || this.closed) return;
    const current = this.captureViewSession();
    const map = this.map;
    const path = this.path;
    const snapshot = this.unsynced.snapshot(),
      seq = scope?.seq ?? 0;
    if (
      scope &&
      !needsReadBack(
        snapshot,
        this.path,
        this.map.nodes.map(node => node.path)
      )
    ) {
      // Nothing of this map changed: what was collected is done with (a later change to Map.md reads every note anyway).
      this.unsynced.settle(snapshot, [], seq);
      return;
    }
    if (!(this.app.vault.getAbstractFileByPath(this.path) instanceof TFile)) {
      this.dropMapBackground();
      this.session.close();
      this.chapterReview.drop();
      this.history.clear();
      this.render();
      return;
    }
    // Map.md is read once here; its goal and sources go to hydrate instead of being read again.
    const { map: disk, ...meta } = await this.plugin.repo.readMapMeta(path);
    if (!current() || this.map !== map) return;
    const structureChanged = drawnMapKey(disk) !== drawnMapKey(map);
    if (structureChanged) {
      disk.viewport = map.viewport;
      this.session.adopt(disk);
      this.history.clear();
      this.restoreCrossProxies();
    } else if (JSON.stringify(disk.bookPipeline) !== JSON.stringify(map.bookPipeline)) {
      // A runner write of only the book's bookkeeping: the data is taken in place, with no redraw (the cards would flicker).
      map.bookPipeline = disk.bookPipeline;
      this.history.clear();
    }
    const before = JSON.stringify(Array.from(this.notes));
    const hydrationMap = this.map;
    const read = await this.mapWrite.hydrate(current, undefined, meta);
    if (!current() || this.map !== hydrationMap) return;
    // A note or ancestor whose read threw stays collected and is read again at the end of the next write. (Tests that
    // replace hydrate return nothing: nothing failed.)
    this.unsynced.settle(snapshot, (read as typeof read | undefined)?.failedPaths ?? [], seq);
    if (structureChanged || before !== JSON.stringify(Array.from(this.notes))) {
      // The chat field is a text field too, but it is where the user waits for the map to change: only an IME
      // composition in it counts as editing (same rule as changed()).
      const editing = this.mapCanvas.typingInField();
      if ((!editing || structureChanged) && !this.dragging) this.render();
      else {
        // Cards are refreshed without redrawing the edges each time (a redraw reads every card's layout); once at the end.
        this.livingRun.aiStatusMemo.clear();
        const nodes = this.map.nodes;
        this.withPaintMarks(() => {
          for (const node of nodes) this.refreshCard(node, false, false);
        });
        this.drawEdges();
      }
    }
    this.focusArgumentRootOnce();
  }
  /** The header's export and share button (AIM and integration mode included, decision D11; sharing is not offered for AIM). */
  private addExportButton(parent: HTMLElement): HTMLButtonElement {
    const button = parent.createEl("button", { cls: "vam-share-button", text: t("ui.share") });
    button.setAttr("aria-label", t("ui.export_or_share_map"));
    button.setAttr("aria-haspopup", "menu");
    button.addEventListener("click", event => {
      event.stopPropagation();
      this.openExportMenu(event);
    });
    return button;
  }
  /** Where Markdown, PNG and SVG go: the last choice on this device (vault by default). */
  private exportTarget(): "vault" | "download" {
    try {
      return (this.app as { loadLocalStorage?(key: string): unknown }).loadLocalStorage?.(EXPORT_TARGET_SLOT) ===
        "download"
        ? "download"
        : "vault";
    } catch {
      return "vault";
    }
  }
  private setExportTarget(target: "vault" | "download"): void {
    try {
      (this.app as { saveLocalStorage?(key: string, data: unknown): void }).saveLocalStorage?.(
        EXPORT_TARGET_SLOT,
        target
      );
    } catch {
      // Not saved on this device: the menu just shows the default again next time.
    }
  }
  /** Share: four formats, then the one remembered destination (vault or download) for the file formats. */
  private openExportMenu(event: MouseEvent): void {
    const menu = this.newMenu();
    const target = this.exportTarget();
    const add = (title: string, icon: string, format: "png" | "svg" | "md"): void => {
      menu.addItem(item =>
        item
          .setTitle(title)
          .setIcon(icon)
          .onClick(() => void this.exportMap(format, this.exportTarget()))
      );
    };
    add(t("ui.share_markdown"), "file-text", "md");
    add(t("ui.share_png"), "image", "png");
    add(t("ui.share_svg"), "pen-tool", "svg");
    // The one place for export and sharing (the command palette's "Share map as HTML" opens the same dialog).
    if (this.map)
      menu.addItem(item =>
        item
          .setTitle(t("ui.share_html"))
          .setIcon("globe")
          .onClick(() => void this.plugin.openShare(this))
      );
    menu.addSeparator();
    for (const [choice, label, icon] of [
      ["vault", t("ui.share_to_vault"), "vault"],
      ["download", t("ui.share_to_download"), "download"]
    ] as const)
      menu.addItem(item => {
        item
          .setTitle(label)
          .setIcon(icon)
          .onClick(() => this.setExportTarget(choice));
        item.setChecked(target === choice);
        (item as unknown as { dom?: HTMLElement }).dom?.addClass?.("vam-share-target");
      });
    this.showMenuUnder(menu, event);
  }
  /** The cover image file of a topic, resolved from the metadata cache exactly as the card resolves it. */
  private exportCoverPath(notePath: string): { path: string; frame: CoverFrame | null } | null {
    const file = this.app.vault.getAbstractFileByPath(notePath);
    if (!(file instanceof TFile)) return null;
    const cover = resolveCoverWithFrame(this.app.metadataCache.getFileCache(file), link =>
      this.app.metadataCache.getFirstLinkpathDest(link, notePath)
    );
    return cover && "path" in cover ? cover : null;
  }
  /** Not private: only the tests call this wrapper, which the compiler would flag as unused. */
  collectExportScene(
    isCurrent: () => boolean
  ): Promise<{ scene: MapScene; refuse?: undefined } | { scene?: undefined; refuse: "embedded" | "empty" } | null> {
    return collectExportScene(this.mapExportSource(), isCurrent);
  }
  private async pngBlob(svg: string, width: number, height: number, scale: number): Promise<Blob> {
    return svgToPngBlob(svg, width, height, scale, browserPngEnv(window.URL));
  }
  private exportMap(format: "png" | "svg" | "md", target: "vault" | "download"): Promise<void> {
    return exportMap(this.mapExportSource(), format, target);
  }
  private mapExportSource(): MapExportPorts {
    return {
      map: () => this.map,
      noteTitle: id => this.notes.get(id)?.title,
      cards: () => this.mapCanvas.cardEls,
      layoutHeight: id => this.mapLayout.layoutCardHeightOf(id),
      texts: () => this.mapCanvas.textEls.values(),
      edges: () => Array.from(this.mapCanvas.edgesEl?.children ?? []),
      styleRoot: () => this.mapCanvas.viewportEl ?? this.contentEl,
      frameBox: members =>
        boundaryBounds(
          members,
          id => {
            const card = this.mapCanvas.cardEls.get(id);
            if (!card) return null;
            const b = boxOf(card);
            return { x: b.x, y: b.y, w: b.width, h: b.height };
          },
          BOUNDARY_PAD,
          this.otherCardRects(members)
        ),
      summaryGeometry: (parentId, range, text) => this.summaryGeometry(parentId, range, text),
      coverOf: notePath => this.exportCoverPath(notePath),
      imageReader: path => {
        const file = this.app.vault.getAbstractFileByPath(path);
        return file instanceof TFile ? () => this.app.vault.readBinary(file) : null;
      },
      path: () => this.path,
      fence: () => this.captureMapSession(),
      outlineNodes: map => this.mapLayout.onScreenSiblingOrder(map),
      referenceOutline: map => this.referenceOutlineOf(map),
      outlineSummary: id => {
        const summary = this.notes.get(id)?.summary ?? "";
        return isPlaceholder(summary) ? "" : summary;
      },
      png: (svg, width, height, scale) => this.pngBlob(svg, width, height, scale),
      host: () => this.contentEl,
      attachmentPath: (name, mapPath) => attachmentPath(this.app, name, mapPath),
      createBinary: (path, data) => this.app.vault.createBinary(path, data),
      notice: text => {
        new Notice(text);
      }
    };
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
      this.canEditKnowledgeRefs() && !(node && this.runAvailability.isMerging(node.id));
    this.cardActionHost ??= {
      stopRunAll: card => this.livingRun.stopPromptBatch(card?.id),
      addTopic: () => this.enqueue(() => this.addNode(null)),
      addChild: card => this.enqueue(() => this.addNode(card)),
      addTopicFromEdge: card => this.addTopicFromEdge(card),
      setupAiCard: parent => this.openAiCardPopover(null, parent),
      addSibling: card =>
        this.enqueue(() => this.addNode(this.map?.nodes.find(item => item.id === card.parentId) ?? null)),
      research: (card, opener) => this.openTopicChatWithReadiness(card, opener),
      openStyle: (card, opener) => this.openStyleFor(card, opener),
      stopAi: card => this.cardRuns.stop(card.path),
      rename: card => this.startCardTitleEdit(card, { select: true }),
      openNote: (card, newTab) => (newTab ? this.openNoteInTab(card) : this.openDetails(card)),
      addSummaryField: card => this.startCardSummaryEdit(card, 0),
      cardSettings: card => this.openNodePanel(card, "structure"),
      runCard: card => this.livingRun.startPromptRun([card.id]),
      editAiCard: card => this.openAiCardPopover(card),
      selectSubtopics: card => this.selectSubtopics(card),
      addSummary: ids => this.addSummaryOver(ids),
      tidyBranch: card => this.runTidy(card.id),
      noteStyle: card => void this.chooseTopicStyle(card),
      fillAddMenu: (menu, card) => this.fillAddMenu(menu, card),
      fillBookMenu: (menu, card) => this.chapterRewrite.addMenu(menu, card),
      toggleCollapse: (card, byKey) => (byKey ? this.collapseByKey(card) : this.toggleCollapsed(card)),
      reorderSibling: (card, offset) => this.enqueue(() => this.shiftSiblingByKey(card, offset)),
      remove: card => this.removeByKey(card),
      enterBranchFocus: card => void this.enterBranchFocus(card.id),
      exitBranchFocus: () => void this.exitBranchFocus(),
      copyKnowledgeRef: card => this.copyAsKnowledgeRef(card),
      pasteKnowledgeRef: card => this.pasteKnowledgeRef(card.id),
      impactAnalysis: card => void this.showCardImpact(card.id),
      zoomFit: () => this.fit(),
      zoomReset: () => {
        if (this.map) this.zoomBy(1 / this.map.viewport.zoom);
      },
      search: () => this.openMapSearch(),
      shortcuts: () => this.openKeyboardShortcuts(),
      openBatchColor: opener => this.openBatchColor(opener),
      openBatchSize: opener => this.openBatchSize(opener),
      merge: () => this.mergeFlow.openMerge(),
      multiResearch: () => this.openMultiResearch(),
      chooseParent: copy => this.chooseSelectedParent(copy),
      synthesize: () => this.selectionSynthesis.integrateSelected(),
      addFrame: () => this.openAddBoundary(),
      setAiLock: (nodes, locked) => this.enqueue(() => this.setAiLock(nodes, locked)),
      removeSelected: () => this.confirmRemoveSelected(),
      finishSelection: () => this.applySelectionChange(this.selection.toggleMultiSelect()),
      exploreImage: id => this.exploreImage(id)
    };
    return {
      node,
      ids: node ? [node.id] : ((target as readonly string[] | null) ?? []),
      nodes: this.map?.nodes ?? [],
      presentation: !!this.presentation,
      readOnly: this.notesLoading(),
      multiSelect: this.selection.state.multiSelectMode,
      bookLock: this.runAvailability.bookLock(),
      hasViewport: !!this.mapCanvas.viewportEl,
      managedMap: !!this.plugin.settings && isManagedMapPath(this.plugin.settings, this.path),
      emptyCanvas: !!this.map && !this.map.nodes.length && this.emptyCanvasState() === "idle",
      branchFocused: !!this.branchFocus,
      // A getter: canEditKnowledgeRefs looks the selection up in the map, and only the right-click's reference entries read it
      // (every card's toolbar builds this context on each render).
      knowledgeRefs: {
        get editable() {
          return refsEditable();
        },
        copied: !!sessionFor(this.plugin).getReference()
      },
      analysisRole: id => analysisRoles(this.map?.nodes ?? []).get(id) ?? null,
      note: id => this.notes.get(id),
      isMerging: id => this.runAvailability.isMerging(id),
      titles: ids => ids.map(id => this.notes.get(id)?.title ?? id).join(t("ui.list_separator")),
      isArgumentCard: id => this.cardContext.isArgumentCard(id),
      stylesEditable: !!node && this.markersEditable(node),
      aimMap: !!this.map?.aim,
      aiRunning: id => this.livingRun.aiStatusOf(id) === "running",
      summaryFieldOffered: () => {
        const note = node ? this.notes.get(node.id) : undefined;
        return (
          !!node &&
          !!note &&
          !this.argumentCardView(node.id) &&
          this.cardTextEditable() &&
          !this.plugin.researchProgress?.get(node.path)?.preview?.summary &&
          this.inlineSummary?.id !== node.id &&
          isPlaceholder(note.summary)
        );
      },
      bookMenu: () =>
        !!node && (this.chapterRewrite.why(node) !== undefined || !!this.chapterRewrite.roleChoices(node)),
      mergeBlock: () => {
        const check = this.mergeFlow.mergeCheck();
        return check.ok ? null : check.reason;
      },
      multiResearchRunning: () =>
        this.plugin.expansionBatches.get(this.runAvailability.multiResearchKey())?.status === "running",
      // paintPromptState's Stop condition.
      runAllWorking: id =>
        this.livingRun.aiStatusOf(id) === "running" &&
        this.runAvailability.promptRunning() &&
        this.livingRun.promptEntryOf(id)?.status === "running",
      host: this.cardActionHost
    };
  }
  openKeyboardShortcuts(): void {
    this.openMapModal(new KeyboardShortcutsModal(this.app));
  }
  /** The header's "More mind map actions": an Obsidian menu under the button, each entry a verb. */
  private openMapActions(event?: MouseEvent, extra?: MapActionItem[]): void {
    const menu = this.newMenu();
    const add = (title: string, icon: string, action: () => void, warning = false): void => {
      menu.addItem(item => {
        item.setTitle(title).setIcon(icon).onClick(action);
        if (warning) item.setWarning(true);
      });
    };
    // A narrow header: the tools it hid come first.
    if (extra?.length) {
      for (const entry of extra)
        menu.addItem(item => {
          item.setTitle(entry.title).setIcon(entry.icon).onClick(entry.action);
          if (entry.disabled) item.setDisabled(true);
          if (entry.checked !== undefined) item.setChecked(entry.checked);
        });
      menu.addSeparator();
    }
    // Three groups (view | AI | upkeep), a separator between them. Layout and select-several live at the bottom right of the canvas.
    if (this.map) {
      if (this.canPresent()) add(t("ui.presentation_start"), "presentation", () => this.startPresentation());
      add(t("ui.open_topic_outline"), "list-tree", () => {
        void this.plugin.activateOutline(this).catch(error => new Notice(String(error)));
      });
      add(t("ui.focus_mode"), "maximize-2", () => this.setFocusMode(true));
      menu.addSeparator();
      add(t("ui.analysis_build_title"), "network", () => this.openAnalysisBuild());
      menu.addSeparator();
      add(t("ui.organize"), "folder-tree", () => this.enqueue(() => this.openOrganizer()));
    }
    add(t("ui.repair_missing_mind_map"), "wrench", () => this.enqueue(() => this.repairMissingTopic()));
    add(t("ui.keyboard_shortcuts"), "keyboard", () => this.openKeyboardShortcuts());
    this.showMenuUnder(menu, event);
  }
  /** A header button's menu opens under the button (also from the keyboard, whose click has no pointer position). */
  private showMenuUnder(menu: Menu, event?: MouseEvent): void {
    const anchor = (event?.currentTarget ?? null) as HTMLElement | null;
    const box = typeof anchor?.getBoundingClientRect === "function" ? anchor.getBoundingClientRect() : null;
    if (box) menu.showAtPosition({ x: box.left, y: box.bottom });
    else if (event) menu.showAtMouseEvent(event);
    else {
      const rect = this.contentEl?.getBoundingClientRect?.();
      menu.showAtPosition({ x: rect?.right ?? 0, y: rect?.top ?? 0 });
    }
  }
  /** "Duplicate current mind map": copies the map and its notes into a new, independent map named "<title> copy" (or " 1", " 2" when taken) and opens it. */
  private duplicateCurrentMap(): void {
    if (!this.map) return;
    const source = this.path;
    let copy = "";
    void this.plugin
      .mutate(async () => {
        if (!this.map || this.path !== source) return;
        try {
          const titles = (await this.plugin.repo.topics()).map(topic => topic.title);
          const title = uniqueDefaultName(t("ui.duplicate_map_title", this.map.title), titles);
          copy = await this.plugin.repo.duplicateMap(source, title);
        } catch (error) {
          errorNotice(error);
        }
      })
      // Outside the mutation: the new tab opens its map through mutate.
      .then(() => (copy ? this.plugin.openMapInNewTab(copy) : undefined))
      .catch(error => errorNotice(error));
  }
  private renameMapTo(title: string): Promise<void> {
    return this.mapFile.rename(title);
  }
  private deleteCurrentMap(): void {
    this.mapFile.confirmDelete();
  }
  /** Also called by tests that undo a delete step by step. */
  restoreDeletedMap(): Promise<void> {
    return this.mapFile.restore();
  }
  private restoreDeletedMapFromUi(): Promise<void> {
    return this.mapFile.restoreFromUi();
  }
  private mapFileHost(): MapFileHost {
    return {
      app: this.app,
      plugin: this.plugin,
      session: this.session,
      settlePath: next => {
        if (this.path !== next) {
          this.followTaskPaths(next);
          this.session.moveTo(next);
        }
        this.followedFrom = null;
      },
      // One branch shown alone is view-only: Map.md keeps the camera from before the focus.
      savedForm: map => (this.branchFocus ? { ...map, viewport: { ...this.branchFocus.viewport } } : map),
      dropOpenMap: () => {
        this.dropMapBackground();
        this.session.close();
        this.chapterReview.drop();
      },
      enqueue: work => this.enqueue(work),
      flushViewport: async () => {
        if (this.viewportTimer !== null) await this.flushPendingViewport();
      },
      hydrate: async () => {
        await this.mapWrite.hydrate();
      },
      render: () => this.render(),
      refocus: firstCard =>
        this.mapCanvas.restoreMapFocus(this.mapCanvas.lastMapFocus, firstCard ? this.firstCardId() : undefined),
      undoOne: () => this.travel(false),
      updateHistoryButtons: () => this.updateHistoryButtons()
    };
  }
  private async openOrganizer(): Promise<void> {
    if (!this.map) return;
    const [unassigned, archived] = await Promise.all([
      this.plugin.repo.collectionFiles(this.path, "Unassigned"),
      this.plugin.repo.collectionFiles(this.path, "Archive")
    ]);
    this.openMapModal(
      new ChoiceModal(this.app, t("ui.organize_notes"), t("ui.manage_notes_that_are_currently_outside_the_mind_map"), [
        {
          label: t("ui.unassigned_0", unassigned.length),
          description: t("ui.add_to_the_current_map_archive_or_move_to_another_topic"),
          action: () => this.openUnassigned(unassigned)
        },
        {
          label: t("ui.archived_0", archived.length),
          description: t("ui.view_archived_notes_or_move_them_back_to_unassigned"),
          action: () => this.openArchive(archived)
        }
      ])
    );
  }
  private openUnassigned(files: TFile[]): void {
    this.openMapModal(
      new NoteCollectionModal(this.app, t("ui.unassigned_notes"), files, [
        { label: t("ui.add_to_mind_map"), run: file => this.enqueue(() => this.claimToCurrent(file)) },
        { label: t("ui.archive"), run: file => this.enqueue(() => this.parkFile(file, "Archive", "archived")) },
        {
          label: t("ui.move_to_another_topic"),
          run: file =>
            this.enqueue(async () => {
              const topics = (await this.plugin.repo.topics()).filter(topic => topic.id !== this.map?.id);
              new TopicPickerModal(this.app, t("ui.move_to_another_topic"), topics, topic =>
                this.enqueue(() => this.transferToTopic(file, topic))
              ).open();
            })
        },
        {
          label: t("ui.move_and_add_to_another_topic"),
          run: file =>
            this.enqueue(async () => {
              const topics = (await this.plugin.repo.topics()).filter(topic => topic.id !== this.map?.id);
              new TopicPickerModal(this.app, t("ui.move_and_add_to_another_mind_map"), topics, topic =>
                this.enqueue(() => this.transferAndAdd(file, topic))
              ).open();
            })
        }
      ])
    );
  }
  private openArchive(files: TFile[]): void {
    this.openMapModal(
      new NoteCollectionModal(this.app, t("ui.archived_notes"), files, [
        { label: t("ui.unarchive"), run: file => this.enqueue(() => this.parkFile(file, "Unassigned", "unassigned")) }
      ])
    );
  }
  /** Draws again what a hidden tab drew without measures (see paint), then runs the camera move it was asked for, once it can be seen. */
  private drawWhenShown(): void {
    if (this.closed || this.mapCanvas.hiddenTab()) return;
    if (this.renderWhenShown) {
      this.renderWhenShown = false;
      this.render();
    }
    const camera = this.cameraWhenShown;
    this.cameraWhenShown = null;
    camera?.();
  }
  private renderWhenShown = false;
  /** The last camera move (fit, focus) asked of a hidden tab: its pane measures 0, so it waits for drawWhenShown. */
  private cameraWhenShown: (() => void) | null = null;
  private holdCamera(move: () => void): boolean {
    if (!this.mapCanvas.hiddenTab()) return false;
    this.cameraWhenShown = move;
    return true;
  }
  private render(): void {
    // A batch of chat writes repaints once, when it is done.
    if (this.renderHold > 0 && !this.closed) {
      this.renderPending = true;
      return;
    }
    this.paint();
    // Outside paint(): the paint tail is pinned by the view.ts wiring tests (34, 42).
    this.lockWhileLoading();
    this.settleCardHeights();
    // A waiting suggestion's Adopt follows the cards and references on the map (a card merged or deleted greys it at once).
    this.chat?.refreshPlan?.();
  }
  private paint(): void {
    // A hidden tab paints like any other (outline, title, canvas), so its other consumers stay live; its measures are 0, so it paints again when shown.
    if (!this.closed && this.mapCanvas.hiddenTab()) this.renderWhenShown = true;
    // Repainting would replace the dragged card and drop its pointer capture, so wait for the drop (a closed view still ends the drag below).
    if (this.dragging && !this.closed) {
      if (!this.dragStale()) {
        this.renderAfterDrag = true;
        return;
      }
      // The map the drag started on is gone (another map opened, or it was deleted): end the drag and repaint now.
      this.dragCleanup?.();
      this.renderAfterDrag = false;
    }
    this.anchorDragCancel?.(false);
    this.livingRun.aiStatusMemo.clear();
    this.paintCount++;
    this.emptyMapEl = null;
    // The dragged card is about to be replaced, so its pointer events would never arrive and the drag would stay "on".
    this.dragCleanup?.();
    // A repaint replaces the text editor's textarea: keep what was typed and reopen it afterwards (not a blur commit).
    if (this.textNodes.suspendTextEdit) this.textNodes.textEditDraft = this.textNodes.suspendTextEdit();
    if (this.closed) return;
    // The outline lists the notes' titles and summaries: it waits for the final paint rather than show a half-read map.
    if (!this.noteLoad) this.plugin.syncOutline(this.map, this.notes, this);
    if (this.hoverTimer !== null) {
      window.clearTimeout(this.hoverTimer);
      this.hoverTimer = null;
    }
    this.hoverCard?.remove();
    this.hoverCard = null;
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
    const restoreArgumentFocus = this.keepArgumentBarFocus();
    const restoreChatFocus = this.chatWindow.detachMapChat();
    const topicChatHeld = this.detachTopicChat();
    const aiCardHeld = this.aiCards.detach();
    const styleHeld = this.detachStylePopover();
    const pickerHeld = this.detachTreePicker();
    const restoreSearch = this.holdMapSearch();
    this.mapSourcesControl?.detach();
    // A name being typed survives the repaint as its draft; one whose card is gone is dropped.
    this.suspendInlineName?.();
    if (this.inlineName?.target === "card" && !this.map?.nodes.some(node => node.id === this.inlineName?.id))
      this.inlineName = null;
    if (this.inlineName?.target === "map" && !this.map) this.inlineName = null;
    this.inlineNameInput = null;
    this.suspendInlineSummary?.();
    if (this.inlineSummary && !this.map?.nodes.some(node => node.id === this.inlineSummary?.id))
      this.inlineSummary = null;
    this.inlineSummaryInput = null;
    // The link menu's document listener outlives its DOM unless it is explicitly closed.
    this.closeTopicLinkMenu();
    this.contentEl.empty();
    this.contentEl.removeClass?.("is-notes-loading");
    this.contentEl.toggleClass("is-focus-mode", this.focusMode && !!this.map);
    const toolbar = this.contentEl.createDiv("vam-toolbar");
    // The title ▾ opens the map menu (switch, rename, duplicate, delete); a rename edits the title in place.
    const switcher = toolbar.createDiv({ cls: "vam-map-switcher" });
    const mapName = this.map?.title ?? "Visual Agent Map";
    if (this.map && this.inlineName?.target === "map") {
      const field = this.createInlineNameInput(switcher, "vam-map-title-input", t("ui.rename_mind_map"), value => {
        const name = sanitizeGeneratedTitle(value ?? "").trim();
        if (!name || name === this.map?.title) this.renderAfterRelease();
        else
          this.enqueue(async () => {
            try {
              await this.renameMapTo(name);
            } catch (error) {
              errorNotice(error);
              this.render();
            }
          });
      });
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
        if (this.map) this.openMapTitleMenu(event);
        else this.openMapSwitcher();
      });
    }
    this.renderNewMapButton(toolbar);
    // A picture book shows its own progress bar (running, stopped or done): the "researched x / y" meter is hidden while it is there.
    if (this.map && this.map.nodes.length && !this.notesLoading() && !this.bookBar.showsBookBar())
      this.renderResearchProgress(toolbar);
    const headerActions = toolbar.createDiv("vam-toolbar-actions");
    if (this.map) this.renderHeaderActions(headerActions);
    this.bookBar.renderBookPipelineBar(toolbar);
    // Focus mode hides the header; a running book's bar (with its Stop) is the one thing it keeps.
    toolbar.toggleClass("is-focus-empty", this.focusMode && !toolbar.querySelector(".vam-book-bar"));
    // The one line an old AIM map shows: AIM was removed, the map is an ordinary map now (no button, nothing to resume).
    if (this.map?.aim)
      this.contentEl.createDiv({
        cls: "vam-aim-attribution",
        text: t("ui.aim_removed_notice"),
        attr: { role: "note" }
      });
    if (!this.map && (this.history.canUndo || this.history.canRedo)) {
      const undo = this.button(
        toolbar,
        t("ui.undo"),
        () => this.enqueue(() => this.travel(false)),
        !this.history.canUndo
      );
      undo.dataset.history = "undo";
      const redo = this.button(
        toolbar,
        t("ui.redo"),
        () => this.enqueue(() => this.travel(true)),
        !this.history.canRedo
      );
      redo.dataset.history = "redo";
      this.updateHistoryButtons();
    }
    if (this.deletedMap?.deleted)
      this.button(toolbar, t("ui.restore_deleted_map"), () => this.enqueue(() => this.restoreDeletedMapFromUi()));
    const startingSelection = this.cardRuns.startingTasks.get(this.selectionTaskKey());
    const selectionTask = this.plugin.topicRuns.syntheses(this).selection;
    if (startingSelection && !(selectionTask?.mapPath === this.path && selectionTask.state === "running")) {
      // The dialog hid itself and the run has not produced its task yet: the bar still shows it and offers Stop.
      const state = this.contentEl.createDiv("vam-integration-progress");
      state.setAttr("aria-live", "polite");
      state.createSpan({ text: t("ui.integration_running") });
      this.button(state, t("ui.stop_research"), () =>
        this.cardRuns.startingTasks.get(this.selectionTaskKey())?.abort()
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
                ? t("ui.choose_synthesis_direction")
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
        this.button(state, t("ui.stop_research"), () => this.plugin.topicRuns.stopSelection(this));
      if (task.state === "directions")
        this.button(state, t("ui.choose_synthesis_direction"), () => this.openSelectionSynthesis(task)).addClass(
          "vam-badge-new"
        );
      if (task.state === "failed" || task.state === "cancelled") {
        this.button(state, t("ui.try_again"), () => this.selectionSynthesis.retrySelectionSynthesis(task));
        this.button(state, t("ui.discard_synthesis"), () => this.selectionSynthesis.discardSelectionSynthesis());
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
        this.button(actions, t("ui.reconnect_existing_workspace"), () =>
          this.enqueue(() => this.plugin.offerWorkspaceReconnect())
        ).addClass("mod-cta");
        this.button(actions, t("ui.repair_agent_workspace"), () => this.enqueue(() => this.plugin.repairWorkspace()));
      }
      this.button(actions, t("ui.create_a_new_mind_map"), () => this.openNewMindMapModal()).addClass("mod-cta");
      if (this.deletedMap?.deleted)
        this.button(actions, t("ui.restore_deleted_map"), () => this.enqueue(() => this.restoreDeletedMapFromUi()));
      return;
    }
    this.renderMultiResearchStatus(this.contentEl);
    this.renderBackgroundBars(this.contentEl);
    this.renderArgumentRunBar(this.contentEl);
    // An empty map has nothing to select: leave topic selection (undo can empty a map while the bar is open).
    if (!this.map.nodes.length) {
      this.selection.exitMultiSelect("emptyMap");
    }
    this.renderBranchFocusBar(this.contentEl);
    const tools = createDiv("vam-map-tools");
    if (this.map?.aim) this.renderHiddenAimMapTools(tools);
    else this.renderMapTools(tools);
    const workspace = this.contentEl.createDiv("vam-workspace");
    // The workspace is a row: the chat window (put in first by mountMapChat) and the canvas.
    const canvas = workspace.createDiv("vam-canvas");
    this.mapCanvas.viewportEl = canvas.createDiv("vam-viewport");
    if (this.selection.state.multiSelectMode) this.mapCanvas.viewportEl.addClass("is-selecting");
    // A full repaint makes a new viewport, so it takes the several-selected class again (else every selected card shows its row).
    this.syncToolsVisibility();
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
    this.hintEl =
      this.map.nodes.length > 0 && !this.selection.state.multiSelectMode && !this.plugin.settings.canvasHintSeen
        ? overlay.createSpan({
            cls: "vam-hint vam-canvas-hint",
            text: t("ui.drag_empty_space_to_pan_scroll_to_zoom_click_a_node_to_open")
          })
        : null;
    const controls = canvas.createDiv("vam-canvas-overlay vam-canvas-controls");
    this.canvasControlsEl = controls;
    this.chatHighlight.renderChatAddedHint();
    const zoom = controls.createDiv("vam-zoom-controls");
    // Far left of the zoom controls; absent when the usage store could not be created.
    this.usageControl?.mount(zoom, controls);
    // The hint teaches pan, zoom and opening a card, so using a zoom-control button retires it too.
    this.iconButton(zoom, "minus", t("ui.zoom_out"), () => {
      this.markCanvasHintSeen();
      this.zoomBy(1 / 1.2, this.selectionAnchor() ?? undefined);
    });
    const zoomReset = zoom.createEl("button", {
      text: `${Math.round(this.map.viewport.zoom * 100)}%`,
      cls: "vam-zoom",
      attr: { "aria-label": t("ui.zoom_level_0_reset", `${Math.round(this.map.viewport.zoom * 100)}%`) }
    });
    zoomReset.addEventListener("click", event => {
      event.stopPropagation();
      this.markCanvasHintSeen();
      if (this.map) this.resetZoom();
    });
    this.zoomLabel = zoomReset;
    this.iconButton(zoom, "plus", t("ui.zoom_in"), () => {
      this.markCanvasHintSeen();
      this.zoomBy(1.2, this.selectionAnchor() ?? undefined);
    });
    this.iconButton(zoom, "maximize", t("ui.show_all"), () => {
      this.markCanvasHintSeen();
      this.fit();
    });
    // After the zoom buttons: Drag | Select (key S), then Layout (key T tidies the whole map).
    if (this.map.nodes.length) this.renderSelectToggle(zoom);
    this.renderLayoutButton(zoom);
    // Presentation and the tools it hides are in the header ⋯ menu; focus mode leaves only this way back.
    if (this.focusMode)
      this.iconButton(canvas, "minimize-2", t("ui.exit_focus_mode"), () => this.setFocusMode(false)).addClass(
        "vam-exit-focus"
      );
    this.mapCanvas.stageEl = this.mapCanvas.viewportEl.createDiv("vam-stage");
    // Before any card exists: focus handed back below measures the selected card's tool row, and a card on an untransformed stage
    // reads at scale 1 with no pan, which would throw the map off the canvas.
    this.applyStageTransform();
    this.mapCanvas.stageEl.setAttr("role", "tree");
    this.mapCanvas.stageEl.setAttr("aria-label", this.map.title);
    this.mapCanvas.stageEl.setAttr("aria-multiselectable", String(this.selection.state.multiSelectMode));
    this.releaseCovers();
    this.mapCanvas.cardEls.clear();
    this.mapCanvas.textEls.clear();
    this.mapCanvas.summaryEls.clear();
    this.cardChecks.clear();
    this.selectionBarEl = null;
    this.zonesEl = createSvg("svg");
    this.zonesEl.addClass("vam-tree-zones");
    this.zonesEl.setAttribute("aria-hidden", "true");
    this.mapCanvas.zoneEls.clear();
    this.mapCanvas.stageEl.appendChild(this.zonesEl);
    this.mapCanvas.edgesEl = createSvg("svg");
    this.mapCanvas.edgesEl.addClass("vam-edges");
    this.mapCanvas.edgesEl.setAttribute("aria-hidden", "true");
    this.mapCanvas.stageEl.appendChild(this.mapCanvas.edgesEl);
    // A change to the map while the search has branches open drops the temporary view (its places were made for the old map).
    if (this.mapFind.searchOpen && (!this.map || this.mapFind.searchOpen.signature !== mapSignature(this.map)))
      this.mapFind.searchOpen = null;
    const shown = this.canvasNodes();
    this.selection.prune(new Set(shown.map(node => node.id)));
    if (this.selection.state.multiSelectMode) this.selectionBarEl = this.renderSelectionBar(canvas);
    this.selection.resetTabStop(shown.map(node => ({ id: node.id, parentId: node.parentId ?? null })));
    this.drawCards(cut => {
      for (const node of shown) this.renderNode(node, cut);
    });
    this.renderCanvasItems();
    this.paintKnowledgeRefs();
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
    this.keepCanvasOnFieldRestore = false;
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
      this.emptyMapEl = this.mapCanvas.viewportEl.createDiv("vam-empty");
      this.fillEmptyMap(this.emptyMapEl);
    }
    this.setupPan();
    this.setupCanvasImageInput();
    this.applyInitialViewport();
    this.transform();
    this.drawEdges();
    restoreArgumentFocus();
    restoreChatFocus();
    this.remountTopicChat(topicChatHeld);
    this.aiCards.remount(aiCardHeld);
    this.remountStylePopover(styleHeld);
    this.remountTreePicker(pickerHeld);
    keepMapFocus();
    this.focusInlineName();
    this.focusInlineSummary();
    this.syncStatusBarClearance();
    this.applyPresentationMarks();
    restoreSearch();
  }
  /** What the empty canvas says: the usual hint, or (while the chat builds the map, or waits for a plan) what is happening. */
  private emptyCanvasState(): "idle" | "building" | "consent" | "plan" {
    const chat = this.chat;
    if (!chat) return "idle";
    // The usage notice is open (or about to open, while the request is prepared): nothing is built until the user agrees.
    if (
      chat.awaitingConsent ||
      (chat.isBusy &&
        chat.stageKind === "preparing" &&
        this.plugin.usageNoticePending?.(this.plugin.treeModelChoice().model))
    )
      return "consent";
    if (chat.isBusy || this.mapChatConversation.applying) return "building";
    return chat.pendingPlan() ? "plan" : "idle";
  }
  private fillEmptyMap(box: HTMLElement): void {
    if (!this.map) return;
    const state = this.emptyCanvasState();
    box.toggleClass("is-building", state === "building");
    box.toggleClass("is-waiting", state === "plan" || state === "consent");
    box.toggleClass("is-add-first", state === "idle");
    if (state === "building") {
      // Three faint card outlines, no motion: the map is on its way.
      box.createSpan({ text: t("ui.map_chat_canvas_building") });
      const skeleton = box.createDiv({ cls: "vam-chat-skeleton", attr: { "aria-hidden": "true" } });
      for (let card = 0; card < 3; card++) skeleton.createDiv("vam-chat-skeleton-card");
      return;
    }
    if (state === "plan") {
      box.createSpan({ text: t("ui.map_chat_canvas_plan") });
      return;
    }
    if (state === "consent") {
      box.createSpan({ text: t("ui.map_chat_canvas_consent") });
      return;
    }
    // The toolbar no longer adds topics, so the empty canvas carries the one button for it, in the top-left corner: a picture
    // placed in the middle of the canvas must stay uncovered.
    const add = box.createEl("button", { cls: "mod-cta vam-empty-add", text: t("ui.add_first_topic") });
    // The AI root opens the AI card setup with no parent; the card is made only when it is saved (V3.3 A7).
    if (
      !aiCardsHidden() &&
      this.cardTextEditable() &&
      !this.runAvailability.bookLock().ai &&
      isManagedMapPath(this.plugin.settings, this.path)
    ) {
      const ai = box.createEl("button", { cls: "vam-empty-add-ai", text: t("ui.empty_add_ai_root") });
      ai.setAttr("aria-label", t("ui.empty_add_ai_root_label"));
      ai.addEventListener("click", event => {
        event.stopPropagation();
        this.whenEditing(() => this.openAiCardPopover(null, null));
      });
    }
    box.createDiv({ text: t("ui.this_mind_map_has_no_topics_click_topic_to_create_the_first") });
    add.addEventListener("click", event => {
      event.stopPropagation();
      // The menu opens under the button, also when the click came from the keyboard.
      const rect = add.getBoundingClientRect?.();
      const at =
        rect && typeof MouseEvent === "function"
          ? new MouseEvent("click", { clientX: rect.left, clientY: rect.bottom })
          : event;
      this.openAddMenu(at, null);
    });
  }
  /**
   * The floating tools over the canvas: once the map has topics, one faint "Select several topics" icon that opens into its
   * label on hover or keyboard focus (and stays open while selecting). Adding a topic is not here: the card "+", the context
   * menus, the keys and the command palette do it, and an empty map has its own button (fillEmptyMap). An empty map has nothing
   * to select, so the control is left out rather than disabled. An AIM map has none.
   */
  private renderMapTools(tools: HTMLElement): void {
    if (!this.map || this.map.aim) return;
    this.renderSelectTool(tools);
  }
  /**
   * The header holds the tools for the whole map: data sources, search, undo, redo, book, share, run all, ⋯ and the reader
   * toggle. Undo and redo stay where they were (they are how a mistake is taken back). A narrow pane (is-header-narrow) shows
   * only the title, undo and ⋯; the rest (`vam-header-wide`) moves to the top of ⋯.
   */
  /** Adding a map sits beside the title, one click away; a narrow pane keeps only the plus (the label stays as the tooltip). */
  private renderNewMapButton(toolbar: HTMLElement): void {
    const button = toolbar.createEl("button", { cls: "vam-new-map-button" });
    button.setAttr("aria-label", t("ui.new_map"));
    setIcon(button.createSpan("vam-new-map-icon"), "plus");
    button.createSpan({ text: t("ui.new_map"), cls: "vam-new-map-label" });
    button.addEventListener("click", () => this.openNewMindMapModal());
  }
  private renderHeaderActions(headerActions: HTMLElement): void {
    this.renderHeaderSources(headerActions);
    this.iconButton(headerActions, "search", t("ui.command_map_search"), () => this.openMapSearch()).addClass(
      "vam-header-wide"
    );
    const undo = this.iconButton(headerActions, "undo-2", t("ui.undo"), () => this.enqueue(() => this.travel(false)));
    undo.disabled = !this.history.canUndo;
    undo.dataset.history = "undo";
    const redo = this.iconButton(headerActions, "redo-2", t("ui.redo"), () => this.enqueue(() => this.travel(true)));
    redo.disabled = !this.history.canRedo;
    redo.dataset.history = "redo";
    redo.addClass("vam-header-wide");
    this.updateHistoryButtons();
    const bookButton = headerActions.createEl("button", { cls: "mod-cta vam-book-button", text: t("ui.book_button") });
    bookButton.addClass("vam-header-wide");
    bookButton.setAttr("title", t("ui.book_button_title"));
    bookButton.addEventListener("click", () => void this.startBookPipelineFromUi());
    this.addExportButton(headerActions).addClass("vam-header-wide");
    this.renderRunAllButton(headerActions);
    headerActions.querySelector(".vam-run-all")?.addClass("vam-header-wide");
    this.renderResearchAllButton(headerActions);
    this.iconButton(headerActions, "more-vertical", t("ui.more_mind_map_actions"), event =>
      this.openMapActions(event, this.headerNarrow() ? this.narrowHeaderItems(headerActions, event) : undefined)
    ).addClass("vam-map-actions-button");
    this.renderReaderToggle(headerActions);
  }
  /** The data sources button (and the panel hanging under it); an empty map and an old AIM map have none. */
  private renderHeaderSources(parent: HTMLElement): void {
    if (!this.map || this.map.aim || !this.map.nodes.length) return;
    // The wrapper stays in a narrow header (only its button hides), so the panel opened from ⋯ still has its place.
    this.mapSourcesControl?.renderMapSourcesControl(parent.createDiv("vam-header-sources"));
  }
  /** The reader toggle folds and unfolds Obsidian's right sidebar (its width stays Obsidian's); a popout window has none. */
  private renderReaderToggle(parent: HTMLElement): void {
    const workspace = this.app.workspace;
    const split = workspace?.rightSplit;
    if (!split || this.leaf?.getRoot?.() !== workspace.rootSplit) return;
    const button = this.iconButton(parent, "panel-right", t("ui.reader_toggle"), () => {
      if (split.collapsed) split.expand();
      else split.collapse();
      this.syncReaderToggle();
    });
    button.addClass("vam-reader-toggle", "vam-header-wide");
    this.syncReaderToggle();
  }
  /** aria-pressed follows the right sidebar: after a press, and when it is folded elsewhere (layout change, resize). */
  private syncReaderToggle(): void {
    const button = this.contentEl?.querySelector?.<HTMLButtonElement>(".vam-reader-toggle");
    const split = this.app.workspace?.rightSplit;
    if (button && split) button.setAttr("aria-pressed", String(!split.collapsed));
  }
  private headerNarrow(): boolean {
    return !!this.contentEl?.hasClass?.("is-header-narrow");
  }
  /** A pane under HEADER_NARROW_WIDTH keeps title, undo and ⋯ in the header; a hidden pane (width 0) keeps its state. */
  private syncHeaderNarrow(): void {
    const width = this.contentEl?.getBoundingClientRect?.().width ?? 0;
    if (width > 0) this.contentEl.toggleClass("is-header-narrow", width < HEADER_NARROW_WIDTH);
  }
  /** What a narrow header hid, in header order, for the top of ⋯. Entries act as their buttons do. */
  private narrowHeaderItems(header: HTMLElement, event: MouseEvent): MapActionItem[] {
    const items: MapActionItem[] = [];
    const sources = header.querySelector<HTMLButtonElement>(".vam-sources-button");
    if (sources) items.push({ title: t("ui.map_sources_button"), icon: "files", action: () => sources.click() });
    items.push({ title: t("ui.command_map_search"), icon: "search", action: () => this.openMapSearch() });
    items.push({
      title: t("ui.redo"),
      icon: "redo-2",
      disabled: !this.history.canRedo,
      action: () => this.enqueue(() => this.travel(true))
    });
    items.push({ title: t("ui.book_button"), icon: "book-open", action: () => void this.startBookPipelineFromUi() });
    items.push({ title: t("ui.export_or_share_map"), icon: "share-2", action: () => this.openExportMenu(event) });
    const runAll = header.querySelector<HTMLButtonElement>(".vam-run-all");
    if (runAll) {
      const running = runAll.hasClass("is-running");
      items.push({
        title: t(running ? "ui.ai_run_all_stop" : "ui.ai_run_all"),
        icon: running ? "square" : "play",
        disabled: runAll.disabled,
        action: () => runAll.click()
      });
    }
    // 全部研究 hides with the header: its choices go straight into ⋯ (no second menu).
    if (header.querySelector(".vam-research-all"))
      for (const entry of researchAllMenu(this.researchAllRuns.isRunning(this.runAvailability.researchAllKey())))
        items.push(
          entry.kind === "stop"
            ? { title: t("ui.research_all_stop"), icon: "square", action: () => this.stopResearchAll() }
            : {
                title: t("ui.research_all"),
                icon: "flask-conical",
                action: () =>
                  this.pressResearchAll(header.querySelector<HTMLElement>(".vam-map-actions-button") ?? header)
              }
        );
    if (
      header.querySelector(".vam-research-all") &&
      this.zonesAllowed() &&
      !this.proofRuns.isRunning(this.treeProofKey())
    )
      items.push({
        title: this.treeProofLabel(),
        icon: "check-check",
        action: () =>
          this.pressResearchAll(header.querySelector<HTMLElement>(".vam-map-actions-button") ?? header, true)
      });
    const reader = header.querySelector<HTMLButtonElement>(".vam-reader-toggle");
    if (reader)
      items.push({
        title: t("ui.reader_toggle"),
        icon: "panel-right",
        checked: reader.getAttr("aria-pressed") === "true",
        action: () => reader.click()
      });
    return items;
  }
  /**
   * The tools on an old AIM map (AIM was removed): the select tool only, no goal or sources control. A separate method so
   * renderMapTools keeps its AIM guard (a source-text test pins that guard).
   */
  private renderHiddenAimMapTools(tools: HTMLElement): void {
    if (!this.map) return;
    this.renderSelectTool(tools);
    // No goal control: goal grading is off for an AIM map (see renderMapTools).
  }
  /** Drag | Select, a two-segment switch beside the zoom buttons. Pressing the segment that is not on is pressing S. */
  private renderSelectToggle(zoom: HTMLElement): void {
    const selecting = this.selection.state.multiSelectMode;
    zoom.createSpan({ cls: "vam-controls-sep", attr: { "aria-hidden": "true" } });
    const group = zoom.createDiv({
      cls: "vam-select-toggle",
      attr: { role: "group", "aria-label": t("ui.select_toggle") }
    });
    const segment = (on: boolean, text: string, key?: string): void => {
      const button = group.createEl("button", {
        cls: "vam-select-toggle-segment",
        attr: { "aria-pressed": String(on) }
      });
      if (on) button.addClass("is-active");
      button.createSpan({ text });
      if (key) button.createSpan({ cls: "vam-select-toggle-key", text: key });
      button.addEventListener("click", event => {
        event.stopPropagation();
        if (!on) this.toggleSelectMode();
      });
    };
    segment(!selecting, t("ui.select_toggle_drag"));
    segment(selecting, t("ui.select_toggle_select"), "S");
  }
  /** The S key and the Drag | Select switch: topic selection on or off. A map with no cards has nothing to select. */
  private toggleSelectMode(): void {
    if (!this.map?.nodes.length) return;
    this.applySelectionChange(this.selection.toggleMultiSelect());
  }
  /** "Layout" at the bottom right: Tidy map (key T) first, then direction, spacing and expand / collapse. */
  private renderLayoutButton(zoom: HTMLElement): void {
    zoom.createSpan({ cls: "vam-controls-sep", attr: { "aria-hidden": "true" } });
    const button = zoom.createEl("button", {
      cls: "vam-layout-button",
      text: t("ui.layout"),
      attr: { "aria-label": t("ui.layout_button_tip"), title: t("ui.layout_button_tip"), "aria-haspopup": "menu" }
    });
    button.addEventListener("click", event => {
      event.stopPropagation();
      this.openLayoutMenu(event);
    });
  }
  /**
   * S switches topic selection, T tidies the whole map. Only a bare letter: not with a modifier, not while composing, not in a
   * text field or the chat, not in a presentation. Returns true when the key was taken.
   */
  private onMapLetterKey(event: KeyboardEvent): boolean {
    if (event.ctrlKey || event.metaKey || event.altKey || event.isComposing || event.repeat) return false;
    if (event.key.length !== 1 || !/^[st]$/i.test(event.key)) return false;
    if (this.presentation || this.closed || !this.map || this.notesLoading()) return false;
    if (isEditableTarget(event.target) || (event.target as Element | null)?.closest?.(".vam-map-chat")) return false;
    const select = event.key.toLowerCase() === "s";
    if (select && !this.map.nodes.length) return false;
    event.preventDefault();
    if (select) this.toggleSelectMode();
    else this.autoLayout();
    return true;
  }
  /** The one toolbar control: an icon-only button; the name shows as the aria-label tooltip. */
  private renderSelectTool(tools: HTMLElement): void {
    const selecting = this.selection.state.multiSelectMode;
    // Starting a selection is in the header ⋯ menu; the canvas keeps only the way to finish it.
    if (!this.map?.nodes.length || !selecting) return;
    tools.addClass("vam-tools-mini");
    tools.toggleClass("is-open", selecting);
    const label = selecting ? t("ui.finish_topic_selection") : t("ui.select_topics");
    const integrate = tools.createEl("button", { cls: "vam-tools-select" });
    integrate.setAttr("aria-label", label);
    integrate.setAttr("aria-pressed", String(selecting));
    if (selecting) integrate.addClass("is-active");
    const icon = integrate.createSpan("vam-tools-select-icon");
    icon.setAttr("aria-hidden", "true");
    appendSelectSvg(icon);
    integrate.addEventListener("click", event => {
      event.stopPropagation();
      this.applySelectionChange(this.selection.toggleMultiSelect());
    });
  }
  /** The chat started or ended something: an empty canvas follows it. */
  private refreshEmptyMap(): void {
    const box = this.emptyMapEl;
    if (!box || this.closed || !this.map || this.map.nodes.length) return;
    box.empty();
    this.fillEmptyMap(box);
  }
  private renderNode(shownNode: MapNode, cut: ReadonlySet<string> = this.cutIds()): void {
    if (!this.mapCanvas.stageEl) return;
    // Every handler below acts on the real node, so nothing written to the map can carry display coordinates.
    const index = this.paintCardIndex ?? cardIndex(this.map?.nodes ?? []);
    const node = index.node(shownNode.id) ?? shownNode;
    const analysisRoleMap = this.paintAnalysisRoles ?? analysisRoles(this.map?.nodes ?? []);
    const analysisRole = analysisRoleMap.get(node.id);
    // A card whose note is not read yet is drawn from the map alone: the title the cache knows and grey bars for the summary.
    const loading = this.cardLoading(node);
    const note = loading ? undefined : this.notes.get(node.id),
      card = this.mapCanvas.stageEl.createDiv({
        cls: `vam-node${node.id === this.selection.state.selected || this.selection.state.multiSelected.has(node.id) ? " is-selected" : ""}`
      });
    this.mapCanvas.cardEls.set(node.id, card);
    if (loading) {
      card.addClass("vam-node-loading");
      card.setAttr("aria-busy", "true");
    }
    this.paintCut(card, node.id, cut.has(node.id));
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
    renderShapeBackground(card, this.cardContext.shapeKindOf(node.id));
    card.dataset.nodeId = node.id;
    // Research state drives the card's frame: frontier (idea), running, concluded, or failed.
    const queued = this.isResearchQueued(node);
    const merging = this.runAvailability.isMerging(node.id);
    const active = this.cardRuns.holds(node, "paint");
    card.dataset.status = active ? "running" : queued ? "queued" : loading ? "idea" : (note?.status ?? "error");
    card.style.left = `${shownNode.x}px`;
    card.style.top = `${shownNode.y}px`;
    if (shownNode.width) card.style.width = `${shownNode.width}px`;
    // A fixed-height card grows while its summary is being typed (otherwise the field would cut the text); saving or Esc repaints it at its height.
    const typingSummary = this.inlineSummary?.id === node.id;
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
    card.addEventListener("dragover", event => this.onCardDragOver(event, card, node));
    card.addEventListener("dragleave", event => this.onCardDragLeave(event, card));
    card.addEventListener("drop", event => this.onCardDrop(event, card, node));
    const header = card.createDiv("vam-node-header");
    // An argument map's managed card says what the flow's state says (never the note body); any other card is null here.
    const argumentView = loading ? null : this.argumentCardView(node.id);
    this.labelCard(card, loading ? this.preReadTitle(node) : (note?.title ?? t("ui.note_missing")));
    if (this.selection.state.multiSelectMode) {
      const select = header.createEl("input", { type: "checkbox" });
      select.checked = this.selection.state.multiSelected.has(node.id);
      select.setAttr("aria-label", note?.title ?? node.path);
      // The card itself is the tab stop; a checkbox per card would add one tab stop per topic.
      select.tabIndex = -1;
      this.cardChecks.set(node.id, select);
      select.addEventListener("click", event => {
        event.stopPropagation();
        // The click that ends a drag grabbed by the checkbox is no tick: preventDefault puts the box back as it was.
        if (Date.now() < this.suppressClickUntil) {
          event.preventDefault();
          return;
        }
        this.applySelectionChange(this.selection.setChecked(node.id, select.checked));
      });
    }
    const batch = this.plugin.expansionBatches.get(node.path);
    const research = this.plugin.researchProgress?.get(node.path);
    // The selected card's toolbar floats beside the card, so showing it never moves the card's content. Only what must always
    // show (status, stop and review actions, a folded branch's count) stays in the header; every other action, the link count
    // and the model name live here and appear with the selection.
    const tools = card.createDiv("vam-node-tools");
    cardToolbars.set(card, tools);
    // The context the toolbar was drawn from also draws the AI card's first button below (paintPromptState), in this render.
    const toolbarContext = this.selection.state.multiSelectMode ? undefined : this.paintCardToolbar(tools, node);
    if (note) this.paintCardEdgeEntries(card, node);
    if (research) this.researchStageClock.researchSigs.set(node.path, this.researchStageClock.researchSig(research));
    else this.researchStageClock.researchSigs.delete(node.path);
    // Once the owner accepted the book (phase done) the proof marks go away; same phase source as BookChapterRewrite.why.
    const bookDone =
      !!note &&
      this.runAvailability.hasBookPipeline() &&
      (() => {
        const read = this.map ? readBookPipeline(this.map) : undefined;
        if (read?.kind !== "usable") return false;
        return (this.plugin.getBookPipelineProgress(this.path ?? "")?.phase ?? read.data.phase) === "done";
      })();
    const bookStale = (() => {
      const read = note && this.map && this.runAvailability.hasBookPipeline() ? readBookPipeline(this.map) : undefined;
      if (read?.kind !== "usable") return false;
      return proofIsStale(
        note ?? { prompt: "", detail: "" },
        readPipelineStage(note?.pipelineStage) ?? "pending",
        node.id,
        read.data.runId,
        cardRevision(read.data, node.id)
      );
    })();
    const bookPlace =
      note && this.runAvailability.hasBookPipeline()
        ? (this.paintBookStructure
            ? this.paintBookStructure.value
            : this.bookStructurePanel.bookStructureNow()
          )?.placeOf(node.id)
        : undefined;
    const bookRerunning =
      !!note &&
      !!this.path &&
      this.runAvailability.hasBookPipeline() &&
      this.plugin.getBookPipelineProgress(this.path)?.rerun?.nodeId === node.id;
    const bookCard = bookCardView(
      note ?? {},
      bookDone,
      bookStale,
      this.chapterReview.isResolved(node.id),
      bookPlace,
      bookRerunning
    );
    if (!loading) {
      const statusText = research
        ? this.researchStageClock.researchStageText(research, !this.cardShowsSources(research, note))
        : merging
          ? t("ui.merging")
          : active
            ? t("ui.ai_running")
            : queued
              ? t("ui.research_queued")
              : note?.status === "completed"
                ? t("ui.researched")
                : note
                  ? topicStatusLabel(note.status, this.plugin.settings.language)
                  : t("ui.note_missing");
      // An unresearched topic (idea, not running or queued) has nothing to say, so it earns no pill; researched, running,
      // queued, error and the rest do. Screen readers hear the status through the card label either way.
      // An AI card says its state with one glyph by its name (paintPromptState), never a pill.
      if (isAiCard(note)) {
        /* nothing here */
      } else if (research) {
        const chip = header.createSpan({ cls: "vam-status vam-status-running" });
        // Not a live region: this card is rebuilt on every render. Stage changes go through the view's announcer.
        const stageEl = chip.createSpan({ cls: "vam-research-stage", text: statusText });
        stageEl.setAttr("title", statusText);
        const elapsedEl = chip.createSpan({
          cls: "vam-research-elapsed",
          text: this.researchStageClock.researchElapsedText(research.startedAt)
        });
        elapsedEl.setAttr("aria-hidden", "true");
        this.researchStageClock.trackResearchElapsed(elapsedEl, research.startedAt);
        if (research.slow)
          header.createSpan({ cls: "vam-status vam-research-slow", text: t("ui.research_slow_waiting") });
      } else if (!note || (note.status !== "idea" && note.status !== "completed") || active || queued) {
        const chip = header.createSpan({
          cls: `vam-status vam-status-${active ? "running" : queued ? "queued" : (note?.status ?? "error")}`,
          text: statusText
        });
        if (active) chip.setAttr("role", "status");
      }
      // Picture-book labels: only on a map that has a usable `bookPipeline`; any other map draws nothing new.
      if (note && this.runAvailability.hasBookPipeline()) {
        // The step this card is in right now (memory only): the label says it, the clock runs from when the step began.
        const working = this.bookBar.bookWorkingStep(node.id, node.path);
        const lights = this.bookLightsOf(node.id);
        // An author call this view runs itself is not in the runner's record: its writing light blinks too (the runner's own jobs
        // are in the model already, and only while a drive runs).
        const card =
          lights &&
          working &&
          !working.rerun &&
          this.bookBar.bookAuthoring.has(node.path) &&
          lights.write.state !== "run"
            ? { ...lights, write: { state: "run" as const, startedAt: working.startedAt } }
            : lights;
        renderBookCardLabels(
          header,
          bookCard,
          working
            ? {
                step: working.step,
                ...(working.rerun ? { rerun: true } : {}),
                track: element => {
                  element.setText(this.researchStageClock.researchElapsedText(working.startedAt));
                  this.researchStageClock.trackResearchElapsed(element, working.startedAt);
                }
              }
            : undefined,
          card
            ? {
                card,
                track: (element, startedAt) => {
                  element.setText(this.researchStageClock.researchElapsedText(startedAt));
                  this.researchStageClock.trackResearchElapsed(element, startedAt);
                }
              }
            : undefined
        );
        const left = this.bookBar.bookLeftOut(node.id);
        if (left) renderBookLeftOut(header, left, left.into ? this.notes.get(left.into)?.title : undefined);
        // The card the run works on right now stands out on the map; a card no longer in the book fades (owner 2026-12-09).
        if (working) this.mapCanvas.cardEls.get(node.id)?.addClass("vam-book-working");
        if (left) this.mapCanvas.cardEls.get(node.id)?.addClass("vam-book-out");
      }
      // A picture-book card at gate 2 or when done: "rerun this card" always shown in the card header (the right-click item stays).
      const rerunWhy = this.selection.state.multiSelectMode ? undefined : this.chapterRewrite.why(node, true);
      if (rerunWhy !== undefined) {
        const rerun = this.button(header, "", () => this.chapterRewrite.rerun(node));
        rerun.addClass("vam-node-rerun");
        setIcon(rerun.createSpan({ cls: "vam-node-rerun-icon" }), "refresh-cw");
        rerun.createSpan({ text: t("ui.book_panel_rerun_card") });
        const rerunName = t("ui.book_panel_rerun_card_0", note?.title ?? node.path);
        rerun.setAttr("aria-label", rerunName);
        rerun.setAttr("title", rerunName);
        if (rerunWhy) {
          rerun.disabled = true;
          rerun.setAttr("title", rerunWhy);
          rerun.setAttr("aria-description", rerunWhy);
        }
      }
      if (note) {
        if (showsToResearch(kind, note.status))
          this.labelCard(card, t("ui.topic_card_label_0_1", note.title, statusText));
        else this.labelCard(card, note.title);
      }
    }
    // A hypothesis: quiet "Hypothesis · strength" tag; every non-ordinary type sets `data-topic-kind` and is named in the card's accessible name.
    if (argumentView) {
      // The flow's cards carry their own role and kind line, not a type tag, so no type shape or colour rule matches them.
      card.dataset.argumentRole = argumentView.role;
      renderArgumentKind(header, argumentView);
      this.labelCard(card, t("ui.topic_card_label_0_1", this.argumentTitleOf(argumentView, note), argumentView.label));
    } else if (kind !== "topic") {
      card.dataset.topicKind = kind;
      const strength = this.cardContext.hypothesisStrengthOf(node.id),
        leaning = this.cardContext.hypothesisLeaningOf(node.id);
      const kindText =
        strength && leaning ? hypothesisTagText(leaning, strength, t) : t(TOPIC_KIND_SHAPES[kind].labelKey);
      if (strength && leaning) renderHypothesisTag(header, leaning, strength, kindText);
      // The other typed cards name their type in the same quiet tag, coloured by the type's hue (decision 35); an ordinary topic shows none.
      else header.createSpan({ cls: "vam-hypothesis-tag vam-kind-tag", text: kindText });
      const named = cardLabels.get(card)?.textContent;
      if (named) this.labelCard(card, t("ui.topic_card_label_0_1", named, kindText));
    }
    // The tree's name is written on the area behind it, which assistive technology does not read: the root's accessible name carries it.
    if (!node.parentId && this.zonesAllowed() && !this.mapLayout.rootsOf().has(node.id)) {
      const hasChildren = (this.paintChildren?.get(node.id)?.length ?? 0) > 0;
      const named = cardLabels.get(card)?.textContent;
      if (named && (analysisRole || hasChildren))
        this.labelCard(
          card,
          t("ui.topic_card_label_0_1", named, t(analysisRole ? "ui.tree_kind_analysis" : "ui.tree_kind_topdown"))
        );
    }
    // Markers (done, warning, star, priority): decorative symbols in the header, named in the card's accessible name.
    this.paintCardMarkers(card, header, node.id);
    this.paintTreeTag(card, node.id);
    this.paintCardLinks(card, tools, node.id);
    // The model tag follows the link count in the toolbar's meta cell (see paintModelTag).
    this.paintModelTag(card, tools, note);
    // The topic colour comes last: its attribute and its name part (see paintCardColor).
    this.paintCardColor(card, note);
    this.paintCardStyle(card, note);
    if (header) this.paintAiLock(card, header, node);
    // Failure reasons are shown on the card, not only in a hover tooltip.
    const errorDetails: string[] = [];
    if (note?.detailFormatIssues?.length) {
      const issue = header.createSpan({ cls: "vam-status vam-status-error", text: t("ui.detail_format_unmet") });
      issue.setAttr("title", note.detailFormatIssues.join("\n"));
      errorDetails.push(...note.detailFormatIssues);
    }
    const technicalDetails: string[] = [];
    if (note?.status === "error" && note.lastError && !isAiCard(note)) {
      const failure = cardFailure(note.lastError);
      errorDetails.push(failure.text);
      if (failure.technical) technicalDetails.push(failure.technical);
    }
    if (batch) {
      const currentNode = batch.currentPath ? this.map?.nodes.find(item => item.path === batch.currentPath) : undefined;
      const currentTitle = currentNode ? this.notes.get(currentNode.id)?.title : undefined;
      const label = this.batchProgressLabel(
        t("ui.shallow_research_counts", batch.succeeded, batch.total),
        batch,
        currentTitle ? t("ui.shallow_research_current", currentTitle) : undefined
      );
      // A batch that finished without a failure says nothing: the card face carries no success label.
      if (batch.status === "running" || batch.failures.length)
        header.createSpan({
          cls: `vam-status vam-status-${batch.status === "running" ? "running" : "error"}`,
          text: label
        });
      if (batch.status === "running")
        this.button(header, t("ui.stop_research"), () => this.plugin.expansionCoordinator.stop(node.path)).addClass(
          "vam-node-stop"
        );
      if (batch.failures.length) {
        const failure = header.createSpan({
          cls: "vam-status vam-status-error",
          text: `${batch.failures.length} ${t("ui.failed")}`
        });
        failure.setAttr("title", batch.failures.join("\n"));
        for (const raw of batch.failures) {
          const failure = cardFailure(raw);
          errorDetails.push(failure.text);
          if (failure.technical) technicalDetails.push(failure.technical);
        }
      }
      this.renderRetryFailedButton(tools, node.path, batch);
    }
    const parentNode = node.parentId ? this.mapNodeById(node.parentId) : undefined;
    const batchChild = !!parentNode && !!this.plugin.expansionCoordinator?.isRunning(parentNode.path);
    const stop = this.cardRuns.headerStop(node, batchChild);
    if (stop) this.button(header, t(stop.label), stop.abort).addClass("vam-node-stop");
    if (research?.slow && research.resend)
      this.button(header, t("ui.research_resend"), () => this.plugin.researchProgress.get(node.path)?.resend?.());
    if (research?.stage === "charts")
      this.button(header, t("ui.stop_adding_charts"), () => this.plugin.abortChartJobs(node.path)).addClass(
        "vam-node-stop"
      );
    const pendingCount = this.plugin.topicRuns.pending(node.path)?.length ?? 0;
    if (pendingCount && !this.selection.state.multiSelectMode)
      this.button(tools, t("ui.view_0_expansion_suggestions", pendingCount), () =>
        this.openNodePanel(node, "proposals")
      ).addClass("vam-badge-new");
    // A research that failed with a provider error (quota, login, unavailable model) offers one retry on the other provider.
    if (
      note?.status === "error" &&
      !this.selection.state.multiSelectMode &&
      !active &&
      !queued &&
      !research &&
      !merging
    )
      this.renderOtherProviderButton(tools, [node]);
    const synthesis = this.plugin.topicRuns.syntheses(this).topics.get(node.path);
    if (synthesis && synthesis.mapPath === this.path && !this.selection.state.multiSelectMode) {
      if (synthesis.state === "running") {
        if (synthesis.progress) header.createSpan({ cls: "vam-status vam-status-running", text: synthesis.progress });
        this.button(header, t("ui.stop_research"), () => this.plugin.topicRuns.stopSynthesis(this, node.path)).addClass(
          "vam-node-stop"
        );
      } else if (synthesis.state !== "directions") {
        header.createSpan({
          cls: "vam-status vam-status-error",
          text: synthesis.state === "cancelled" ? t("ui.ai_task_cancelled") : t("ui.failed"),
          attr: { title: synthesis.progress }
        });
        this.button(tools, t("ui.try_again"), () => this.retrySynthesis(node));
        this.button(tools, t("ui.discard_synthesis"), () => this.discardSynthesis(node));
      }
    }
    // The link count and model name close the toolbar (after every action button above).
    const meta = toolsMetaCells.get(tools);
    if (meta) tools.appendChild(meta);
    const count = this.paintBranchSize?.(node.id) ?? descendants(this.map!.nodes, node.id).size;
    if (count) {
      if (node.collapsed) {
        // A folded branch keeps its count on the card; expanding is a header button.
        const collapse = this.button(header, t("ui.expand_0", count), () =>
          this.whenEditing(() => this.toggleCollapsed(node))
        );
        collapse.addClass("vam-collapse-button", "is-collapsed");
        collapse.setAttr("aria-expanded", "false");
        // The card says so itself: an image root's overview title leaves room for this button (a class, not :has, which the store scan flags).
        if (rootBox) card.addClass("has-fold");
      }
    }
    // The cover frame sits above the title; it adds nothing when the topic has no local image.
    if (note) this.paintCover(card, node.path);
    const shownTitle = loading
      ? this.preReadTitle(node)
      : argumentView
        ? this.argumentTitleOf(argumentView, note)
        : (note?.title ?? node.path);
    const title = card.createEl("h3", { text: shownTitle, cls: "vam-card-title" });
    title.setAttr("title", shownTitle);
    title.setAttr("dir", "auto");
    // The picture's anchor count (and the "show all" button of hidden anchors) close the one-line bar.
    if (rootImage) {
      card.createSpan({ text: this.planPreview.countText(rootImage), cls: "vam-annotated-count" });
      this.renderShowAllAnchors(card, rootImage);
    }
    // An AI card's star, question line and glyph hang on the title, so they are painted once it exists.
    if (header) this.paintPromptState(card, header, node, note, toolbarContext);
    if (note && this.inlineName?.target === "card" && this.inlineName.id === node.id) {
      // The field takes the heading's place (the heading stays for the card's label and tests that read it, but hidden).
      title.addClass("vam-sr-only");
      this.paintCardNameEdit(card, node, note);
    }
    // A researched card whose own findings contradict its claim-title: the suggestion sits between title and summary.
    const titleSuggestion = note && !loading && !argumentView ? activeTitleSuggestion(note) : undefined;
    if (
      note &&
      titleSuggestion &&
      !this.selection.state.multiSelectMode &&
      !this.presentation &&
      !this.notesLoading() &&
      !(this.inlineName?.target === "card" && this.inlineName.id === node.id) &&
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
      card.addEventListener("dblclick", event => this.onCardDoubleClick(event, card, title, node));
    // An unresearched topic's placeholder summary repeats its status, so the frontier card stays quiet.
    // While a run streams its answer, the unsaved summary preview takes the place of the stored summary.
    // The summary text (and, for a card with none, the faint "add a summary" line) opens its field on a plain click.
    const textEditable = !!note && this.cardTextEditable();
    if (argumentView)
      renderArgumentCardBody(
        card,
        argumentEnabled(this.plugin) ? argumentView : { ...argumentView, action: undefined, resume: undefined },
        () => void this.rerunFromDefinitions(node.id),
        button => {
          this.argumentBarPressed = { path: this.path, action: "resume" };
          requestArgumentResume(this.plugin, this.path, button, () => (this.argumentBarPressed = null));
        }
      );
    else if (textEditable && this.inlineSummary?.id === node.id) this.paintCardSummaryEdit(card, node);
    else if (research?.preview?.summary) {
      this.fillCardPreview(card.createEl("p", { cls: "vam-card-summary" }), research.preview.summary, false);
      this.paintPreviewLabel(card, true);
    } else if (this.cardShowsSources(research, note)) {
      this.fillCardSources(card.createEl("ul", { cls: "vam-card-sources" }), research);
    } else if (loading) {
      const bars = card.createDiv({ cls: "vam-card-loading-bars" });
      bars.setAttr("aria-hidden", "true");
      bars.createSpan({ cls: "vam-loading-bar" });
      bars.createSpan({ cls: "vam-loading-bar" });
    } else if (note && bookCard.points && this.runAvailability.hasBookPipeline()) {
      // A planned card shows its content headings instead of the summary (the note keeps both).
      const list = card.createEl("ul", { cls: "vam-card-summary vam-book-points" });
      for (const point of bookCard.points) list.createEl("li", { text: point });
    } else if (!note || !isPlaceholder(note.livingNode?.summary || note.summary)) {
      const summaryText = card.createEl("p", {
        cls: "vam-card-summary",
        text:
          note?.livingNode?.summary ||
          note?.summary ||
          t("ui.the_file_was_moved_or_deleted_you_can_remove_this_node_from"),
        attr: {
          title:
            note?.livingNode?.summary ||
            note?.summary ||
            t("ui.the_file_was_moved_or_deleted_you_can_remove_this_node_from")
        }
      });
      if (textEditable) summaryText.addClass("is-inline-editable");
      // Screen-only prefix ("this chapter will cover" / "what it covers"); the note's summary is not changed.
      if (note && bookCard.summaryPrefix && this.runAvailability.hasBookPipeline())
        summaryText.insertBefore(
          summaryText.createSpan({ cls: "vam-book-summary-prefix", text: bookCard.summaryPrefix }),
          summaryText.firstChild
        );
    }
    if (note && bookCard.issueText && this.runAvailability.hasBookPipeline())
      card.createEl("p", { cls: "vam-card-book-issue", text: bookCard.issueText });
    // Shown (by the stylesheet) only while the card is selected.
    if (
      !argumentView &&
      textEditable &&
      !research?.preview?.summary &&
      this.inlineSummary?.id !== node.id &&
      isPlaceholder(note.summary)
    )
      card.createEl("p", { cls: "vam-card-summary-add", text: t("ui.card_summary_add_hint") });
    else if (this.inlineSummary?.id === node.id && !textEditable) this.inlineSummary = null;
    this.paintCardImageRelations(card, node.id);
    // Built for every card and shown by the stylesheet only in the detail zoom tier, so a zoom change repaints nothing.
    card.createEl("p", {
      cls: "vam-card-detail-line",
      text: t(
        "ui.card_detail_line_0_1_2",
        this.linksOf(node.id).length,
        t(TOPIC_KIND_SHAPES[kind].labelKey),
        this.paintChildren?.get(node.id)?.length ?? 0
      )
    });
    if (errorDetails.length) {
      const error = card.createEl("p", { cls: "vam-card-error", text: errorDetails[0] });
      error.setAttr("title", errorDetails.join("\n"));
      if (technicalDetails.length) {
        const more = card.createEl("details", { cls: "vam-card-error-details" });
        more.createEl("summary", { text: t("ui.technical_details") });
        more.createEl("pre", { text: technicalDetails.join("\n\n") });
        this.button(more, t("ui.copy_technical_details"), () => {
          void navigator.clipboard?.writeText(technicalDetails.join("\n\n"));
        });
      }
    }
    // A real press is handled by enableDrag's pointerup (which then holds back the click that follows), so the switch lives here too.
    this.enableDrag(
      card,
      node,
      (point, wasSelected) =>
        this.switchTopicChat(node, point.target) || this.openCardTextEditor(point, card, node, wasSelected)
    );
    // Built during a presentation too: the stylesheet hides them and every handler returns early while presenting, so ending it needs no repaint.
    // Left as it was: an old AIM card keeps no resize handles (a source-text test pins this condition).
    if (!this.selection.state.multiSelectMode && !this.map?.aim && !node.aimKind && !rootBox) {
      this.attachResizeHandle(card, node);
      this.attachHeightHandle(card, node);
      this.attachCornerHandle(card, node);
    }
    // Capture: sees presses on the card's own buttons and handles too, which the drag handler leaves alone. The browser focuses what was pressed right after this.
    card.addEventListener(
      "mousedown",
      () => {
        this.pressHoldsCanvas = true;
        window.setTimeout(() => (this.pressHoldsCanvas = false), 0);
      },
      true
    );
    card.addEventListener("keydown", event => this.onCardKeydown(event, card, node, note));
    const aimTopic = (on: boolean): void => {
      if (on) this.hoverTopic = node.id;
      else if (this.hoverTopic === node.id) this.hoverTopic = null;
      else return;
      if (this.anchorLinks.size || this.anchorDots.size) this.syncRelationClasses();
    };
    const armHover = (): void => {
      if (!note || this.selection.state.multiSelectMode || this.dragging) return;
      this.clearHoverTimer();
      this.hoverTimer = window.setTimeout(() => {
        this.hoverTimer = null;
        if (!this.dragging && card.isConnected) this.showHoverCard(card, note);
      }, 700);
    };
    card.addEventListener("mouseenter", () => {
      aimTopic(true);
      this.alignCardToolsOnHover(card);
      armHover();
    });
    // A press closes the preview and no new mouseenter comes while the pointer stays: the click, or moving on, asks again.
    const rearmHover = (event: MouseEvent): void => {
      if (event.buttons || this.hoverCard || this.hoverTimer !== null) return;
      if ((event.target as Element).closest("button, input, textarea")) return;
      armHover();
    };
    card.addEventListener("click", event => {
      this.onCardClick(event, card, node);
      rearmHover(event);
    });
    card.addEventListener("mousemove", rearmHover);
    card.addEventListener("mouseleave", () => {
      aimTopic(false);
      this.hideHoverCardSoon();
    });
    // Keyboard users reach the hover preview by focusing a card; its tools join the tab order only while it is focused.
    const toolButtons = (): HTMLElement[] =>
      Array.from(card.querySelectorAll<HTMLElement>("button, .vam-card-resize, .vam-card-resize-y"));
    card.addEventListener("focusin", event => {
      if (event.target === card) aimTopic(true);
      // The focus a press gives (a tool button, the card) must not re-place the row under the pointer: the click would miss it.
      if (!this.pressHoldsCanvas) this.alignCardTools(card);
      for (const button of toolButtons()) button.tabIndex = 0;
      if (
        this.mapCanvas.restoringFocus ||
        event.target !== card ||
        !note ||
        this.selection.state.multiSelectMode ||
        !card.matches(":focus-visible")
      )
        return;
      this.clearHoverTimer();
      this.hoverTimer = window.setTimeout(() => {
        this.hoverTimer = null;
        if (card.isConnected && card.matches(":focus")) this.showHoverCard(card, note);
      }, 700);
    });
    card.addEventListener("focusout", event => {
      if (targetIs(event.relatedTarget, Node) && card.contains(event.relatedTarget)) return;
      aimTopic(false);
      for (const button of toolButtons()) button.tabIndex = -1;
      // A click can open the note beside the map, which takes the focus while the pointer still rests on the card. Focus going
      // to something on the map itself (the style panel, the chat) does close the preview: it would cover it.
      const onMap = targetIs(event.relatedTarget, Node) && this.contentEl.contains(event.relatedTarget);
      if (onMap || !card.matches(":hover")) this.hideHoverCardSoon();
    });
    // Bottom, left and right need the whole card (the summary, the text column), so the cover is placed once it is built.
    this.arrangeCardCover(card);
    if (shownNode.height && !typingSummary && !rootBox) this.ensureClipParts(card);
    // During a paint every card is built first and measured afterwards: measuring each card as it is added would make the
    // browser lay out the whole stage once per card.
    const shapeKind = this.cardContext.shapeKindOf(node.id);
    if (this.pendingCardFits) this.pendingCardFits.push(() => this.fitKindShape(card, shapeKind));
    else this.fitKindShape(card, shapeKind);
  }
  /**
   * A map key's card action (V3.3 B10): the action `id` for `node` from the card action list, under the gates its menus
   * use. undefined: the action is not offered for this card; null: it cannot run now (a merging card says why, once per
   * press); otherwise the run, which re-reads the moment.
   */
  private cardKeyAction(
    id: CardActionId,
    node: MapNode,
    event?: KeyboardEvent,
    options?: CardActionRunOptions
  ): (() => void) | null | undefined {
    const entry = actionsFor("key", this.cardActionContext(node)).find(row => row.action.id === id);
    if (!entry) return undefined;
    if (!entry.availability.ok) {
      if (entry.availability.reasonKey === CARD_ACTION_REASONS.merging && !event?.repeat)
        new Notice(t("ui.merge_locked"));
      return null;
    }
    return () => entry.action.run({ ...this.cardActionContext(node), surface: "key" }, options);
  }
  /**
   * Keyboard handling for a focused card: sibling move, tree walk, delete, add, rename and select. The card actions run
   * through the card action list (cardKeyAction); one that cannot run now leaves the key alone. A key typed in a field
   * inside the card (target) or during IME composition is never taken.
   */
  private onCardKeydown(event: KeyboardEvent, card: HTMLElement, node: MapNode, note: Note | undefined): void {
    if (event.target !== card) return;
    // Alt+arrow puts the card before or after its sibling (plain arrows walk the tree).
    if (event.altKey && !event.ctrlKey && !event.metaKey && !event.shiftKey && ARROW_OFFSETS.has(event.key)) {
      const run =
        !event.isComposing &&
        this.cardKeyAction("reorder-sibling", node, event, { offset: ARROW_OFFSETS.get(event.key)! });
      if (!run) return;
      event.preventDefault();
      run();
      return;
    }
    const target = this.keyboardNeighbor(node, event.key);
    if (target) {
      event.preventDefault();
      this.moveKeyboardFocus(target);
      return;
    }
    if (this.onCardSpaceDown(event, node)) return;
    const plain = !event.ctrlKey && !event.metaKey && !event.altKey;
    if (event.isComposing) return;
    if (plain && !event.shiftKey && (event.key === "Delete" || event.key === "Backspace")) {
      const run = this.cardKeyAction("remove", node, event);
      if (!run) return;
      event.preventDefault();
      // A held key repeats while the card is still on screen (it leaves only after the save and repaint).
      if (!event.repeat) run();
      return;
    }
    // Tab stays native: it walks into the card's tools, which have no other keyboard route (collapse, links, AI).
    const add =
      event.key === "Enter" && (event.ctrlKey || event.metaKey) && !event.altKey && !event.shiftKey
        ? "add-child"
        : event.key === "Enter" && event.shiftKey && plain
          ? "add-sibling"
          : null;
    // In selection mode Enter (with any of these) ticks the card below.
    if (add && !this.selection.state.multiSelectMode) {
      if (event.defaultPrevented) return; // the view scope already added the topic
      const run = this.cardKeyAction(add, node, event);
      if (!run) return;
      event.preventDefault();
      run();
      return;
    }
    if (event.key === "F2") {
      if (event.defaultPrevented) return; // the view scope already handled this F2
      const run = this.cardKeyAction("rename", node, event);
      if (!run) return;
      event.preventDefault();
      run();
      return;
    }
    if (event.key === "Enter") {
      if (this.selection.state.multiSelectMode) {
        this.applySelectionChange(this.selection.toggleByEnter(node.id));
      } else {
        // Enter selects the card and edits its title, as double-click does (the toolbar's Note opens the details).
        this.selectMapNode(node);
        const run = note && this.cardKeyAction("rename", node, event);
        if (!run) return;
        event.preventDefault();
        run();
      }
    }
  }
  /**
   * Sizes an SVG-shaped card's padding so its text sits inside the shape: the side padding comes from the width, then the
   * text block is measured and the top and bottom padding follow its height. The card then grows with its text, and
   * dragging, arranging and the relation lines read its real height. A card that is not laid out yet (a hidden pane) is
   * left with the stylesheet's fallback padding and fitted by the next resize.
   */
  private fitKindShape(card: HTMLElement, kind: TopicKind): void {
    this.fitKindShapeBody(card, kind);
    this.refreshCardHeightState(card);
  }
  /**
   * Called after every fit (so after every render and text change, when the card is laid out): a card with a set height is
   * marked .is-clipped while its content does not fit (the fade and the ellipsis show), and a card without one tells the
   * height handle its real height, which only exists once it is laid out.
   */
  private refreshCardHeightState(card: HTMLElement): void {
    const node = this.mapNodeById(card.dataset?.nodeId);
    if (!node) return;
    // A card that loses its height is rebuilt by the repaint, so only a set height has a state to refresh here.
    if (node.height && card.style.height !== "") this.measureClipped(card);
    else if (card.offsetHeight && !node.height)
      card
        .querySelector<HTMLElement>(".vam-card-resize-y")
        ?.setAttribute("aria-valuenow", String(clampCardHeight(card.offsetHeight)));
  }
  /**
   * Whether a fixed-height card cuts its content. The clipped layout shrinks the content to fit, so the check runs with
   * the class off (the card then overflows by the hidden part) and puts it back when it does.
   */
  private measureClipped(card: HTMLElement): boolean {
    card.toggleClass("is-clipped", false);
    const clipped = this.overflows(card);
    card.toggleClass("is-clipped", clipped);
    return clipped;
  }
  private overflows(card: HTMLElement): boolean {
    return card.scrollHeight > card.clientHeight + 1;
  }
  /** measureClipped over many cards without interleaving: all classes off, then all reads (one layout), then all classes on. */
  private measureClippedBatch(cards: HTMLElement[]): void {
    for (const card of cards) card.toggleClass("is-clipped", false);
    const clipped = cards.map(card => this.overflows(card));
    cards.forEach((card, i) => card.toggleClass("is-clipped", clipped[i]));
  }
  private markClipped(card: HTMLElement, fixed: boolean): void {
    if (fixed) this.measureClipped(card);
    else card.toggleClass("is-clipped", false);
  }
  /** The fade and the ellipsis of a fixed-height card are real elements (the card's ::after is the running scan line). */
  private ensureClipParts(card: HTMLElement): void {
    if (card.querySelector(":scope > .vam-card-fade")) return;
    card.createSpan({ cls: "vam-card-fade", attr: { "aria-hidden": "true" } });
    card.createSpan({ cls: "vam-card-more", text: "…", attr: { "aria-hidden": "true" } });
  }
  private fitKindShapeBody(card: HTMLElement, kind: TopicKind): void {
    if (!hasSvgShape(kind)) return;
    const width = card.offsetWidth;
    if (!width) return;
    // A set height must not feed the measure below: the padding follows the text's natural height.
    const fixedHeight = card.style.height;
    if (fixedHeight) card.style.removeProperty("height");
    try {
      this.fitKindShapePadding(card, kind, width);
    } finally {
      if (fixedHeight) card.style.height = fixedHeight;
    }
  }
  private fitKindShapePadding(card: HTMLElement, kind: TopicKind, width: number): void {
    const sides = shapeInsets(kind, { width, height: 0 });
    card.style.padding = `0 ${sides.right}px 0 ${sides.left}px`;
    const height = card.clientHeight;
    const insets = shapeInsets(kind, { width, height });
    card.style.padding = `${insets.top}px ${insets.right}px ${insets.bottom}px ${insets.left}px`;
  }
  private fitKindShapes(): void {
    if (!this.mapCanvas.stageEl) return;
    for (const node of this.map?.nodes ?? []) {
      const card = this.mapCanvas.cardEls.get(node.id);
      if (card) this.fitKindShape(card, this.cardContext.shapeKindOf(node.id));
    }
  }
  /** What the canvas draws: visible nodes minus interim AIM results already superseded by their run's conclusion. */
  private canvasNodes(): MapNode[] {
    if (!this.map) return [];
    const superseded = supersededAimNodeIds(this.map);
    const open = this.mapFind.searchOpen;
    const shown = visibleNodes(this.map.nodes, {
      ...(this.branchFocus ? { rootId: this.branchFocus.id } : {}),
      ...(open ? { expand: open.expanded } : {})
    });
    // Topics hidden by a clicked anchor (and their branches) are left out; the other cards keep their places.
    const byAnchor = this.hiddenAnchors?.size
      ? anchorHiddenTopicIds(this.map.canvasItems ?? [], this.map.nodes, this.hiddenAnchors)
      : null;
    const nodes =
      superseded.size || byAnchor?.size
        ? shown.filter(node => !superseded.has(node.id) && !byAnchor?.has(node.id))
        : shown;
    // A view only: these copies carry display positions and must never be written back to the map.
    const placed = open?.positions.size ? overlayPositions(nodes, open.positions) : nodes;
    return placed;
  }
  /** Arrow keys walk the tree: left to the parent, right to the first child, up/down among siblings. */
  private keyboardNeighbor(node: MapNode, key: string): MapNode | undefined {
    const target = this.displayedNeighbor(node, key);
    // The walk follows the displayed order; hand back the real node so nothing downstream sees display coordinates.
    return target && (this.map?.nodes.find(item => item.id === target.id) ?? target);
  }
  private displayedNeighbor(node: MapNode, key: string): MapNode | undefined {
    if (!this.map || !["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"].includes(key)) return undefined;
    const shown = this.canvasNodes();
    // From a picture's root bar each arrow goes to the nearest part of its own ring that way; only with none there does the usual walk leave the ring.
    const barPart = this.imageRootPartToward(node, key, shown);
    if (barPart) return barPart;
    const byY = bySiblingAxis("y");
    const byX = bySiblingAxis("x");
    // Cards in a branch with its own arrangement follow that arrangement's keys; timeline, radial and fishbone follow the right map's.
    const direction = this.mapLayout.directionOf(this.map, node.id) as LayoutKind;
    const byId = new Map(shown.map(item => [item.id, item]));
    // In a balanced map a card's half is the half of its first-level topic; the root has none.
    const sideOf = (card: MapNode): NavigationSide => {
      if (!card.parentId) return "root";
      let top = card;
      for (let guard = 0; top.parentId && guard < 10000; guard++) {
        const up = byId.get(top.parentId);
        if (!up?.parentId) break;
        top = up;
      }
      const root = byId.get(top.parentId ?? "");
      return root && top.x < root.x ? "left" : "right";
    };
    const move = neighborKey(direction, key, direction === "balanced" ? sideOf(node) : undefined);
    const vertical = direction === "down" || direction === "up";
    const order = vertical ? byX : byY;
    const kids = shown.filter(item => item.parentId === node.id).sort(order);
    if (move === "parent") return shown.find(item => item.id === node.parentId);
    if (move === "child") return kids[0];
    if (move === "child-left" || move === "child-right") {
      const root = byId.get(node.id) ?? node;
      return shown
        .filter(item => item.parentId === node.id && item.x < root.x === (move === "child-left"))
        .sort(byY)[0];
    }
    // The cards around a picture form one cycle of their own (clockwise); the other top-level topics do not walk into it.
    const ringMine = ringMembers(this.map.canvasItems ?? [], this.map.nodes);
    if (ringMine.some(member => member.topicId === node.id)) {
      if (move === "sibling-" || move === "sibling+") return this.ringCycleNeighbor(node, key, shown, ringMine);
    }
    let siblings = shown.filter(item => (item.parentId ?? null) === (node.parentId ?? null));
    if (!node.parentId && ringMine.length) {
      const around = new Set(ringMine.map(member => member.topicId));
      siblings = siblings.filter(item => !around.has(item.id));
    }
    // A balanced root keeps each half's topics in their own walk.
    if (direction === "balanced" && node.parentId && !byId.get(node.parentId)?.parentId) {
      const mine = sideOf(node);
      siblings = siblings.filter(item => sideOf(item) === mine);
    }
    siblings.sort(order);
    const index = siblings.findIndex(item => item.id === node.id);
    return move === "sibling-" ? siblings[index - 1] : move === "sibling+" ? siblings[index + 1] : undefined;
  }
  /**
   * Arrow keys around an image root. From the bar: the part standing on that side of the PICTURE (left, right, above, below, as
   * the ring places it) that is nearest the middle of that side. From a part: the arrow pointing at the picture goes to the bar.
   * Undefined for any other card, or when no part stands on that side (the usual walk applies).
   */
  private imageRootPartToward(node: MapNode, key: string, shown: readonly MapNode[]): MapNode | undefined {
    const roots = this.mapLayout.rootsOf(this.map);
    const side = (card: MapNode, image: { x: number; y: number; w: number; h: number }) => {
      const box = this.mapLayout.topicBox(card, DEFAULT_CARD_HEIGHT, this.map, roots);
      return { side: ringSide(image, box), box };
    };
    const SIDE = { ArrowLeft: "left", ArrowRight: "right", ArrowUp: "top", ArrowDown: "bottom" } as const;
    const TOWARD = { left: "ArrowRight", right: "ArrowLeft", top: "ArrowDown", bottom: "ArrowUp" } as const;
    const image = roots.get(node.id);
    if (!image) {
      const parentImage = node.parentId ? roots.get(node.parentId) : undefined;
      const parent = parentImage && shown.find(item => item.id === node.parentId);
      return parent && parentImage && TOWARD[side(node, parentImage).side] === key ? parent : undefined;
    }
    const wanted = SIDE[key as keyof typeof SIDE];
    const horizontal = wanted === "left" || wanted === "right";
    const middle = horizontal ? image.y + image.h / 2 : image.x + image.w / 2;
    let best: MapNode | undefined;
    let bestDistance = Infinity;
    for (const part of shown) {
      if (part.parentId !== node.id) continue;
      const { side: at, box } = side(part, image);
      if (at !== wanted) continue;
      const distance = Math.abs((horizontal ? box.y + box.h / 2 : box.x + box.w / 2) - middle);
      if (distance < bestDistance) {
        best = part;
        bestDistance = distance;
      }
    }
    return best;
  }
  /**
   * The next ring card for an arrow key: the cards of one picture are walked clockwise (top row left to right, right column
   * downwards, bottom row right to left, left column upwards) and the walk wraps, so every card is reached once from any card.
   * The key that goes forward on a card is the one that points the way the walk runs there (right on the top row, left on the
   * bottom row, down on the right column, up on the left column); the opposite key goes back.
   */
  private ringCycleNeighbor(
    node: MapNode,
    key: string,
    shown: readonly MapNode[],
    members: readonly { imageId: string; topicId: string }[]
  ): MapNode | undefined {
    const mine = members.find(member => member.topicId === node.id);
    const image = mine && findAnnotatedImage(this.map?.canvasItems ?? [], mine.imageId);
    if (!mine || !image) return undefined;
    const picture = { x: image.x, y: image.y, w: image.w, h: image.h };
    const SIDES = ["top", "right", "bottom", "left"] as const;
    const FORWARD = { top: "ArrowRight", right: "ArrowDown", bottom: "ArrowLeft", left: "ArrowUp" } as const;
    const stand = (card: MapNode): { side: (typeof SIDES)[number]; along: number } => {
      const rect = {
        x: card.x,
        y: card.y,
        w: card.width ?? CARD_WIDTH,
        h: this.mapLayout.cardHeightOf(card.id) ?? card.height ?? DEFAULT_CARD_HEIGHT
      };
      const side = ringSide(picture, rect);
      const cx = rect.x + rect.w / 2,
        cy = rect.y + rect.h / 2;
      return { side, along: side === "top" ? cx : side === "right" ? cy : side === "bottom" ? -cx : -cy };
    };
    const cards = shown
      .filter(card => members.some(member => member.imageId === mine.imageId && member.topicId === card.id))
      .map(card => ({ card, ...stand(card) }))
      .sort(
        (a, b) => SIDES.indexOf(a.side) - SIDES.indexOf(b.side) || a.along - b.along || (a.card.id < b.card.id ? -1 : 1)
      );
    const index = cards.findIndex(item => item.card.id === node.id);
    if (index < 0 || cards.length < 2) return undefined;
    const forward = key === FORWARD[cards[index].side];
    return cards[(index + (forward ? 1 : cards.length - 1)) % cards.length].card;
  }
  private moveKeyboardFocus(target: MapNode): void {
    const card =
      this.mapCanvas.cardEls.get(target.id) ??
      this.mapCanvas.stageEl?.querySelector<HTMLElement>(`[data-node-id="${CSS.escape(target.id)}"]`);
    const view = this.mapCanvas.viewportEl?.getBoundingClientRect(),
      rect = card?.getBoundingClientRect();
    // Off the canvas, or under the toolbar / zoom controls / hint, counts as not seen: the camera follows.
    if (view && rect && isObscured(rect, view, this.floatingControlRects())) this.focusNode(target, false);
    if (this.selection.state.multiSelectMode) {
      // Topic selection mode: moving focus must not clear the topics already ticked.
      this.paintCards(this.selection.moveTabStop(target.id).touched);
    } else {
      // A full render (AIM) rebuilds every card and restores focus to focusNodeId, so name the target first.
      this.mapCanvas.focusNodeId = target.id;
      try {
        this.selectMapNode(target);
      } finally {
        this.mapCanvas.focusNodeId = null;
      }
    }
    (this.mapCanvas.cardEls.get(target.id) ?? card)?.focus({ preventScroll: true });
  }
  /** Screen rectangles of the floating layers that cover part of the canvas (FLOATING_LAYER_SELECTORS). */
  private floatingControlRects(): { left: number; top: number; right: number; bottom: number }[] {
    const rects = [];
    for (const selector of FLOATING_LAYER_SELECTORS) {
      const el = (this.containerEl ?? this.contentEl)?.querySelector?.<HTMLElement>(selector);
      const rect = el?.getBoundingClientRect?.();
      if (rect && rect.right > rect.left && rect.bottom > rect.top) rects.push(rect);
    }
    return rects;
  }
  /** The tab stop when nothing moved it: the selected card, else the first root, else the first card. */
  defaultTabStop(shown: MapNode[]): string | null {
    return (
      (this.selection.state.selected && shown.some(node => node.id === this.selection.state.selected)
        ? this.selection.state.selected
        : null) ??
      shown.find(node => !node.parentId)?.id ??
      shown[0]?.id ??
      null
    );
  }
  /** Fits the row for a pointer entering the card without moving the canvas: hovering is not navigating. */
  private alignCardToolsOnHover(card: HTMLElement): void {
    this.hoverHoldsCanvas = true;
    try {
      this.alignCardTools(card);
    } finally {
      this.hoverHoldsCanvas = false;
    }
  }
  private hoverHoldsCanvas = false;
  /** A press on a card or anything inside it (a tool button, a resize handle) holds the canvas through the focus the browser gives it in the same task. */
  private pressHoldsCanvas = false;
  /** Counts drop work in flight: the repaint and focus restore after a drop leave the canvas where the user put it. */
  private dropHoldsCanvas = 0;
  /**
   * The tool-row pan a completed click asked for, held until the gesture is over: the pointer moving away from where it
   * clicked runs it, a key press drops it (keyboard focus pans by itself). A press in the meantime (a second click of a
   * double-click, a tool button) keeps it held, so nothing moves under that press, and asks again from where it is released.
   */
  private clickPan: { stop: () => void } | null = null;
  private holdClickPan(id: string, at: { clientX: number; clientY: number }): void {
    this.clickPan?.stop();
    const doc = this.contentEl?.ownerDocument;
    if (typeof doc?.addEventListener !== "function") return;
    let from = { x: at.clientX, y: at.clientY },
      pressed = false;
    const move = (e: PointerEvent): void => {
      if (pressed || Math.hypot(e.clientX - from.x, e.clientY - from.y) <= CLICK_PAN_SLOP) return;
      stop();
      const card = this.mapCanvas.cardEls.get(id);
      const { selected, multiSelected } = this.selection.state;
      if (card?.isConnected && (selected === id || multiSelected.has(id))) this.alignCardTools(card);
    };
    const down = (): void => void (pressed = true);
    const up = (e: PointerEvent): void => {
      pressed = false;
      from = { x: e.clientX, y: e.clientY };
    };
    const stop = (): void => {
      doc.removeEventListener("pointermove", move, true);
      doc.removeEventListener("pointerdown", down, true);
      doc.removeEventListener("pointerup", up, true);
      doc.removeEventListener("pointercancel", up, true);
      doc.removeEventListener("keydown", stop, true);
      if (this.clickPan === pending) this.clickPan = null;
    };
    const pending = { stop };
    this.clickPan = pending;
    doc.addEventListener("pointermove", move, true);
    doc.addEventListener("pointerdown", down, true);
    doc.addEventListener("pointerup", up, true);
    doc.addEventListener("pointercancel", up, true);
    doc.addEventListener("keydown", stop, true);
  }
  /** Wraps work so every focus restore it triggers (its render) leaves the viewport alone; works for sync and async work. */
  private holdCanvas<T>(work: () => T): () => T {
    return () => {
      this.dropHoldsCanvas++;
      let result: T;
      try {
        result = work();
      } catch (error) {
        this.dropHoldsCanvas--;
        throw error;
      }
      if (typeof (result as { finally?: unknown } | undefined)?.finally === "function")
        return (result as unknown as Promise<unknown>).finally(() => void this.dropHoldsCanvas--) as T;
      this.dropHoldsCanvas--;
      return result;
    };
  }
  /**
   * The one place that says the tool-row fit must not pan the canvas: hover, a press (and its focusin), a drag, a framing action,
   * a field repaint restoring focus, or a selection that must not move the picture. Keyboard focus pans; a completed click's
   * selection pans once its gesture is over (holdClickPan).
   */
  private canvasHeld(): boolean {
    return (
      this.hoverHoldsCanvas ||
      this.pressHoldsCanvas ||
      !!this.clickPan ||
      this.dropHoldsCanvas > 0 ||
      this.dragging ||
      this.framingViewport ||
      this.keepCanvasOnFieldRestore ||
      this.chatHighlight.keepCanvasOnSelect
    );
  }
  /**
   * Hangs the card's tool row from the card's left edge when, right-aligned, its left end would be under the chat window
   * or past the canvas edge (a row wider than a card on the left edge); a row wider than the visible canvas wraps. Measured,
   * so it follows panning and zooming.
   */
  private alignCardTools(card: HTMLElement): void {
    if (!this.mapCanvas.viewportEl) return;
    const tools = card.querySelector<HTMLElement>(":scope > .vam-node-tools");
    if (!tools) return;
    const cardRect = card.getBoundingClientRect(),
      zoom = this.map?.viewport.zoom || 1;
    const chat = this.contentEl.querySelector<HTMLElement>(".vam-map-chat.is-overlay");
    const visibleLeft = Math.max(
      this.mapCanvas.viewportEl.getBoundingClientRect().left,
      chat ? chat.getBoundingClientRect().right : 0
    );
    // Measured in its natural single row: forget what an earlier fit did first.
    tools.toggleClass("is-wrapped", false);
    tools.style.removeProperty("max-width");
    tools.style.removeProperty("margin-left");
    const canvasRect = this.mapCanvas.viewportEl.getBoundingClientRect();
    const visible = { left: visibleLeft, right: canvasRect.right };
    const place = cardToolsPlacement(cardRect, tools.getBoundingClientRect().width, visible, 10 * zoom);
    tools.toggleClass("is-align-left", place.side === "left");
    if (place.maxWidth !== null) {
      tools.toggleClass("is-wrapped", true);
      // The row is drawn at `zoom * toolsScale` on screen (the stylesheet counter-scales it below 100%); max-width is in its own units.
      tools.style.maxWidth = `${place.maxWidth / (zoom * Math.max(1, 1 / zoom))}px`;
    }
    if (place.shift) tools.style.marginLeft = `${place.shift / zoom}px`;
    this.placeCardTools(card, tools, cardRect, place, zoom, canvasRect, visibleLeft);
  }
  /**
   * Puts the selected card's tool row on a side where it covers no other card (above, below, then beside), and pans the
   * canvas when the row or the card would sit under a floating control or past the canvas edge. Measured, so it follows
   * panning and zooming. A host that cannot measure (no card rectangles) keeps the row above the card.
   */
  private placeCardTools(
    card: HTMLElement,
    tools: HTMLElement,
    cardRect: DOMRect,
    place: { side: "left" | "right"; shift: number },
    zoom: number,
    canvasRect: DOMRect,
    visibleLeft: number
  ): void {
    for (const name of ["is-below", "is-side-left", "is-side-right"]) tools.toggleClass(name, false);
    tools.style.removeProperty("--vam-tools-inset");
    tools.style.removeProperty("translate");
    tools.style.removeProperty("--vam-tools-gap");
    if (cardRect.top === undefined || cardRect.bottom === undefined || !this.mapCanvas.cardEls) return;
    const box = tools.getBoundingClientRect();
    const width = box.width,
      height = box.height || 32;
    if (!(width > 0)) return;
    const gap = 10 * zoom;
    const rowRight = place.side === "left" ? undefined : cardRect.right - gap;
    const rowLeft = place.side === "left" ? cardRect.left + gap + place.shift : rowRight! - width;
    const others: ScreenRect[] = [];
    for (const other of this.mapCanvas.cardEls.values()) {
      if (other === card || !other.isConnected) continue;
      const rect = other.getBoundingClientRect?.();
      if (rect && rect.right > rect.left && rect.bottom > rect.top) others.push(rect);
    }
    // The edge entries (V3.3 A6/B28) sit outside the card on the side children grow toward; the row keeps off them.
    const edge = card.querySelector<HTMLElement>(":scope > .vam-card-edge")?.getBoundingClientRect();
    const titleBox = card.querySelector<HTMLElement>(":scope > .vam-card-title")?.getBoundingClientRect();
    const spot = chooseCardToolsSpot({
      card: cardRect,
      row: { left: rowLeft, right: rowLeft + width },
      size: { width, height },
      others,
      controls: this.floatingControlRects(),
      visible: { left: visibleLeft, right: canvasRect.right, top: canvasRect.top, bottom: canvasRect.bottom },
      rightGap: cardToolsSideGap("right", zoom) * zoom,
      avoid: edge && edge.right > edge.left && edge.bottom > edge.top ? [edge] : [],
      title: titleBox && titleBox.right > titleBox.left && titleBox.bottom > titleBox.top ? titleBox : undefined
    });
    // Panning moves every card alike, so the side and inset chosen here stay right. In memory only, like keyboard navigation.
    if (spot.side === "bottom") tools.toggleClass("is-below", true);
    if (spot.side === "left" || spot.side === "right") {
      tools.toggleClass("is-align-left", false);
      tools.toggleClass(spot.side === "left" ? "is-side-left" : "is-side-right", true);
      tools.style.removeProperty("margin-left");
      tools.style.setProperty("--vam-tools-gap", `${cardToolsSideGap(spot.side, zoom)}px`);
    }
    if (spot.inset) tools.style.setProperty("--vam-tools-inset", `${spot.inset / zoom}px`);
    // `translate` moves the row in card units before the counter-scale, so it does not disturb the reveal transform.
    if (spot.slide) tools.style.setProperty("translate", `${spot.slide / zoom}px 0`);
    // A framing action (Show all) is mid-way: its viewport is the answer, so the row stays where it fits instead of moving the canvas.
    // Likewise a repaint putting focus back (opening or closing a card's title/summary field redraws the card, which is taller
    // or shorter by the field and its hint): the user did not navigate, so the canvas must stay where it is.
    if ((spot.pan.dx || spot.pan.dy) && this.map && !this.canvasHeld()) {
      this.map.viewport = {
        ...this.map.viewport,
        x: this.map.viewport.x + spot.pan.dx,
        y: this.map.viewport.y + spot.pan.dy
      };
      this.transform();
    }
  }
  /** Repaints only the named cards from the current selection state (class, aria-selected, roving tabindex, checkbox). */
  private paintCards(ids: Iterable<string | null>): void {
    for (const id of new Set(ids)) {
      const card = id ? this.mapCanvas.cardEls.get(id) : undefined;
      if (!id || !card) continue;
      const on = id === this.selection.state.selected || this.selection.state.multiSelected.has(id);
      card.toggleClass("is-selected", on);
      if (on) this.alignCardTools(card);
      card.setAttr("aria-selected", String(on));
      card.tabIndex = id === this.selection.state.tabStopId ? 0 : -1;
      const check = this.cardChecks.get(id);
      if (check) check.checked = this.selection.state.multiSelected.has(id);
    }
    this.syncToolsVisibility();
    this.chat?.refreshSelection();
    this.syncRelationClasses();
    this.syncDependencyHighlight();
  }
  /** With several cards selected only the hovered or focused card shows its tool row (see styles.css). */
  private syncToolsVisibility(): void {
    const { selected, multiSelected } = this.selection.state;
    const total = new Set([...multiSelected, ...(selected ? [selected] : [])]).size;
    this.mapCanvas.viewportEl?.toggleClass("is-multi-selected", total > 1);
  }
  /**
   * Moves the selection without rebuilding the map: only the previous and next cards, the changed multi-select
   * cards and the two tab stops are repainted, and the selection bar is refreshed in selection mode.
   */
  applySelectionState(prevId: string | null, nextId: string | null, touched: Iterable<string> = []): void {
    // Picking, clearing or extending the topic selection ends a line selection.
    const shown = (this.map ? this.canvasNodes() : []).map(node => ({ id: node.id, parentId: node.parentId ?? null }));
    const stops: Array<string | null> = [];
    const relation = this.selection.state.selectedRelation;
    if (relation) this.selection.deselectRelation(relation);
    stops.push(...this.selection.resetTabStop(shown).touched);
    this.paintCards([prevId, nextId, ...stops, ...touched]);
    if (this.selection.state.multiSelectMode && this.selectionBarEl?.isConnected) {
      const workspace = this.selectionBarEl.parentElement;
      if (workspace) {
        const bar = this.renderSelectionBar(workspace);
        this.selectionBarEl.replaceWith(bar);
        this.selectionBarEl = bar;
      }
    }
    this.syncOutlineActive(nextId);
  }
  /** The outline highlights the selected topic; with no selection it falls back to the opened note. */
  private syncOutlineActive(nextId: string | null): void {
    const selected = nextId ? this.map?.nodes.find(node => node.id === nextId)?.path : undefined;
    this.plugin.setOutlineActive(selected ?? this.app?.workspace?.getActiveFile?.()?.path ?? "");
  }
  /** Selection changed: repaint in place, or render fully where selection also drives other chrome (AIM). */
  private commitSelection(prevId: string | null, nextId: string | null, touched: Iterable<string> = []): void {
    if (this.map?.aim || !this.mapCanvas.cardEls.size) {
      this.render();
      this.syncOutlineActive(nextId);
      return;
    }
    this.applySelectionState(prevId, nextId, touched);
  }
  /** Mode changed: render the whole map. Only the selection changed: repaint the touched cards, bar and outline. */
  applySelectionChange(change: SelectionChange, options: { keepChatImage?: boolean } = {}): void {
    // Choosing a card ends the picture selection of the chat (D7); taking a card out of the selection (a chip's ×) does not.
    if (change.touched.length && !options.keepChatImage) this.chatPicture.clearChatImage();
    // Every way of choosing a card (pointer release, click, keys) ends here: an outline reveal's opening folds back unless it holds the new pick.
    const picked = this.selection.state.selected;
    const pickedNode = change.touched.length && picked ? this.map?.nodes.find(item => item.id === picked) : undefined;
    if (pickedNode) this.mapFind.foldRevealUnless(pickedNode);
    if (change.multiSelectModeChanged) {
      if (!this.closed) this.render();
      return;
    }
    this.commitSelection(null, this.selection.state.selected, change.touched);
  }
  private clearHoverTimer(): void {
    if (this.hoverTimer !== null) window.clearTimeout(this.hoverTimer);
    this.hoverTimer = null;
  }
  /** A topic waiting in a batch (multi-topic or shallow research) for a free slot; it is not running yet. */
  private isResearchQueued(node: MapNode): boolean {
    return !this.plugin.topicRuns.isBusy(node.path) && !!this.plugin.expansionCoordinator?.isQueued(node.path);
  }
  /** What the flow says on a managed card of a usable argument map, or null (an ordinary card, or a map without the key). */
  private argumentCardView(id: string): ArgumentCardView | null {
    if (!this.map || this.map.argumentMap === undefined) return null;
    const read = readArgumentMap(this.map);
    if (read.kind !== "usable" || !managedNodeIds(this.map).has(id)) return null;
    return describeArgumentCard(read.data, id, t);
  }
  /**
   * The definitions card's "re-run" button: reads the table of the card's note (the owner may have edited it), and starts a NEW map with
   * those items; an unreadable table only shows a notice. The map on screen is never written. There is no confirm window (decision 46).
   */
  private rerunning = false;
  private async rerunFromDefinitions(cardId: string): Promise<void> {
    const map = this.map;
    if (!argumentEnabled(this.plugin) || this.rerunning || this.closed || !map || map.argumentMap === undefined) return;
    const read = readArgumentMap(map);
    if (read.kind !== "usable" || read.data.situation.assumptions?.id !== cardId) return;
    const definitions = map.nodes.find(node => node.id === cardId);
    const root = map.nodes.find(node => node.id === read.data.roles.proposition);
    if (!definitions || !root) return;
    const rootNote = this.notes.get(root.id);
    const proposition =
      rootNote?.summary && !isPlaceholder(rootNote.summary) ? rootNote.summary : (rootNote?.title ?? "");
    this.rerunning = true;
    try {
      const result = await rerunWithAssumptions({
        readDefinitions: async () => (await this.plugin.repo.readNote(definitions.path, map)).detail,
        proposition: () => proposition,
        createMap: async () => {
          let created = "";
          await this.plugin.mutate(async () => {
            created = await this.plugin.repo.createMap(
              [...proposition.trim()].slice(0, 40).join("") || t("ui.untitled_mind_map")
            );
          });
          return created;
        },
        start: (mapPath, claim, presetAssumptions, presetQuestionType) =>
          this.plugin.argumentRuns
            .start(mapPath, claim, { presetAssumptions, presetQuestionType })
            .catch((error: unknown) => {
              if (error instanceof ArgumentRunError) new Notice(t("ui.argument_start_refused"));
            })
      });
      if (result.kind === "unreadable") new Notice(t("ui.argument_rerun_unreadable"));
      else await this.plugin.openMapInNewTab(result.mapPath);
    } catch (error) {
      errorNotice(error);
    } finally {
      this.rerunning = false;
    }
  }
  /** The heading of a managed card: its note's title, the note's summary (a concluded conclusion only), or the flow's own text. */
  private argumentTitleOf(view: ArgumentCardView, note: Note | undefined): string {
    if (view.titleFrom === "text") return view.title ?? "";
    if (view.titleFrom === "summary")
      return note?.summary && !isPlaceholder(note.summary) ? note.summary : (note?.title ?? "");
    return note?.title ?? "";
  }
  /** The verdict of a hypothesis of an argument map (the user's, else the AI's, else undecided); undefined on any other map. */
  private argumentVerdictOf(id: string): HypothesisLeaning | undefined {
    const read = this.map ? readArgumentMap(this.map) : null;
    const entry = read?.kind === "usable" ? read.data.hypotheses.find(item => item.id === id) : undefined;
    return entry ? effectiveVerdict(entry) : undefined;
  }
  /** The markers to show for a topic: only whitelisted ids, in the fixed order (an AIM card shows them too). */
  private markersOf(id: string): TopicMarker[] {
    const raw = this.notes.get(id)?.markers;
    return raw ? readTopicMarkers({ "topic-markers": raw }) : [];
  }
  /** "Markers: Done, Star" in the language of the UI, or "" when the topic has none. */
  private markersText(markers: readonly TopicMarker[]): string {
    return markers.length
      ? t("share.viewer_markers_0", markers.map(id => t(markerLabelKey(id))).join(t("ui.list_separator")))
      : "";
  }
  /** A cover changed the card's height: refit its shape and clip state, and redraw the lines that end on it. */
  private afterCoverSized(card: HTMLElement): void {
    const id = card.dataset?.nodeId;
    if (!id || !this.map) return;
    this.fitKindShape(card, this.cardContext.shapeKindOf(id));
    this.drawEdges();
    // A picture that was still on its way at the map's first look is part of opening: its height is recorded, nothing moves.
    if (this.openingCovers?.delete(id) && this.mapLayout.heightsSeenMap === this.map.id)
      this.mapLayout.heightsSeen.set(id, card.offsetHeight);
    this.settleCardHeights();
  }
  /** Cards whose cover picture had not arrived when the map was first looked at (see afterCoverSized). */
  private openingCovers = new Set<string>();
  private settling = false;
  /**
   * A layout runs before a card is drawn at its final size: a cover's picture arrives later, a diamond's padding is fitted after
   * the card is built. A card that ended up taller than it was and now covers another gets the map laid out again with the real
   * heights; when nothing is covered nothing moves. The first paint of a map only records heights, and so does a cover picture that
   * arrives for that first paint (opening or restoring a map never moves a card, so Map.md is not rewritten on every start).
   */
  private settleCardHeights(): void {
    if (!this.map || this.closed || !this.mapCanvas.cardEls || this.mapCanvas.hiddenTab()) return;
    // Notes are still being read: cards are not at their final size, so nothing is recorded or tidied. The final paint is this map's first look.
    if (this.noteLoad) return;
    // B12-x: cards painted while in the detail tier get the normal height they had (a no-op when none is new).
    if (this.mapCanvas.zoomTier !== "normal") this.holdDetailHeights(false);
    // A zoom tier (overview / detail) changes card heights on purpose: that is never a reason to push a neighbour. Looked at again at normal zoom.
    if (this.mapCanvas.zoomTier === "overview" || this.mapCanvas.zoomTier === "detail") return;
    // A chat reply or an active drag has not finished placing its cards. Preserve the previous heights until it is done.
    if (this.renderHold > 0 || this.history.grouping || this.dragging) return;
    const now = new Map<string, number>();
    for (const [id, card] of this.mapCanvas.cardEls) now.set(id, card.offsetHeight);
    const first = this.mapLayout.heightsSeenMap !== this.map.id;
    const previous = this.mapLayout.heightsSeen;
    const grew = cardsChangedHeight(first ? new Map() : previous, now);
    this.mapLayout.heightsSeenMap = this.map.id;
    this.mapLayout.heightsSeen = now;
    // Remembered past a fold: a card unfolded again is laid out at the height it had, not a guess.
    if (first) this.mapLayout.heightsKnown = new Map();
    for (const [id, height] of now) if (height) this.mapLayout.heightsKnown.set(this.mapLayout.foldKey(id), height);
    if (first) {
      this.openingCovers = new Set();
      for (const [id, card] of this.mapCanvas.cardEls)
        if (cardCovers.get(card) && !cardCovers.get(card)!.frame.hasClass("is-sized")) this.openingCovers.add(id);
    }
    if (!grew.size) return;
    if (this.settling) {
      // A write is already waiting: these cards join it (or the one after it) instead of being lost as already seen.
      for (const id of grew) this.settleLater.add(id);
      return;
    }
    this.queueSettle(new Set(grew), previous);
  }
  /** Cards that grew while a settle write was waiting (see settleCardHeights). */
  private settleLater = new Set<string>();
  private queueSettle(grew: Set<string>, previous: Map<string, number>): void {
    if (!this.map) return;
    if (
      !cardsOverlapAny(this.map.nodes, grew, this.mapLayout.cardHeightOf, this.mapLayout.cardWidthOf) &&
      !this.mapLayout.ringTidyNeeded(grew)
    )
      return;
    this.settling = true;
    const mapId = this.map.id;
    // One write at a time with every other Map.md write: it waits in the plugin queue. With no step of the
    // user's or the AI's behind it (opening, a cover arriving) it is an undo step of its own.
    void this.plugin
      .mutate(async () => {
        if (!this.map || this.closed || this.map.id !== mapId) return;
        // A reply began while this waited: it lays out its own cards; look again at the next render.
        if (this.renderHold > 0 || this.history.grouping) {
          this.mapLayout.heightsSeen = previous;
          this.settleLater.clear();
          return;
        }
        for (const id of this.settleLater) grew.add(id);
        this.settleLater.clear();
        // What was seen may be stale after the wait (another job moved cards): write only for an overlap that is still there.
        if (
          !cardsOverlapAny(this.map.nodes, grew, this.mapLayout.cardHeightOf, this.mapLayout.cardWidthOf) &&
          !this.mapLayout.ringTidyNeeded(grew)
        )
          return;
        // With "tidy map after fold / unfold" on, a card that grew late (a cover picture) tidies the whole map too.
        await this.mapWrite.mapChange(
          map =>
            this.plugin.settings.autoTidyOnFold
              ? this.mapLayout.arrangeAll(map)
              : this.mapLayout.tidyAfterResize(map, grew),
          false
        );
      })
      .catch(() => {
        // Only the tidy-up failed; the user can lay the map out by hand.
      })
      .finally(() => {
        this.settling = false;
        if (!this.settleLater.size || this.map?.id !== mapId) return;
        const later = new Set(this.settleLater);
        this.settleLater.clear();
        this.queueSettle(later, this.mapLayout.heightsSeen);
      });
  }
  /** Stops lazy loading for every cover; the next paint makes a fresh observer. */
  private releaseCovers(): void {
    this.coverGeneration++;
    this.coverObserver?.disconnect();
    this.coverObserver = null;
    this.coverPending = new WeakSet();
  }
  /**
   * Cover pictures that finished loading, by source (one per card that shows it): a redraw moves them into the new cards
   * instead of loading them again.
   */
  private loadedCovers?: Map<string, Set<HTMLImageElement>>;
  private releaseCardCover(card: HTMLElement): void {
    const cover = cardCovers.get(card);
    if (!cover) return;
    this.coverPending.delete(cover.img);
    this.coverObserver?.unobserve(cover.img);
    cardCovers.delete(card);
  }
  /**
   * Puts a fixed-height cover frame before the card's title when the note's metadata names a local image (frontmatter
   * `topic-cover`, else the first embed). Reads only the metadata cache, never the network or the note body. A missing,
   * remote or unreadable cover adds nothing. The image gets its `src` when the frame scrolls into view. Safe to call again.
   */
  private paintCover(card: HTMLElement, notePath: string): void {
    const old = cardCovers.get(card);
    if (old) {
      this.releaseCardCover(card);
      old.frame.remove();
    }
    missingCovers.get(card)?.remove();
    missingCovers.delete(card);
    const placed = this.paintCoverFrame(card, notePath);
    // Every way out puts the card back in order: no cover undoes a side layout, a cover goes where its position says.
    arrangeCover(card, placed?.frame ?? null, placed?.position ?? "top");
  }
  private paintCoverFrame(card: HTMLElement, notePath: string): { frame: HTMLElement; position: CoverPosition } | null {
    let source: string | undefined;
    let imagePath = "";
    let mask: CoverFrame | null = null;
    let size = 1;
    let position: CoverPosition = "top";
    try {
      const file = this.app.vault.getAbstractFileByPath(notePath);
      if (!(file instanceof TFile)) return null;
      const cache = this.app.metadataCache.getFileCache(file);
      const resolve = (link: string) => this.app.metadataCache.getFirstLinkpathDest(link, notePath);
      // A declared cover whose file is gone keeps its place as a placeholder, so the card does not jump or hide the problem.
      const missing = declaredCoverMissing(cache, resolve);
      if (missing) {
        const frame = missingCoverFrame(missing);
        missingCovers.set(card, frame);
        return { frame, position: parseCoverPosition(cache?.frontmatter?.[COVER_POSITION_KEY]) };
      }
      const cover = resolveCoverWithFrame(cache, resolve);
      if (!cover || !("path" in cover)) return null;
      const image = this.app.vault.getAbstractFileByPath(cover.path);
      source = image instanceof TFile ? this.app.vault.getResourcePath?.(image) : undefined;
      imagePath = cover.path;
      mask = cover.frame;
      size = cover.size;
      position = cover.position;
    } catch {
      return null;
    }
    if (!source) return null;
    const frame = createDiv({ cls: "vam-card-cover" });
    // A frame (mask) puts the picture inside a window that shows only the framed region; the file itself is never changed.
    const windowEl = mask ? frame.createDiv({ cls: "vam-card-cover-window" }) : null;
    if (mask) frame.addClass("is-framed");
    // The picture size (k) makes the whole box narrower; the mask is the same region of the picture at any size.
    sizeCoverBox(frame, size, position === "left" || position === "right");
    const known = coverShapes.get(imagePath);
    // A redraw (a runner write, a progress step) would rebuild a picture already on screen and blank it while it loads lazily
    // again: the decoded picture of the card that just left the page moves into the new frame instead.
    const loaded = [...(this.loadedCovers?.get(source) ?? [])].find(item => !item.isConnected);
    if (loaded) {
      (windowEl ?? frame).appendChild(loaded);
      if (known) placeCoverFrame({ frame, window: windowEl, img: loaded }, known, mask);
      cardCovers.set(card, { frame, img: loaded, position });
      return { frame, position };
    }
    const img = (windowEl ?? frame).createEl("img", {
      attr: { alt: "", "data-src": source, loading: "lazy", decoding: "async", draggable: "false" }
    });
    const parts = { frame, window: windowEl, img };
    // Until the picture's shape is known the frame keeps its 96 px placeholder (CSS); a known shape sizes it at once.
    if (known) placeCoverFrame(parts, known, mask);
    const generation = this.coverGeneration;
    const current = (): boolean =>
      !this.closed && generation === this.coverGeneration && cardCovers.get(card)?.img === img;
    // A file that cannot be decoded turns into the "picture not found" placeholder in the same place.
    img.addEventListener("error", () => {
      if (!current()) return;
      this.releaseCardCover(card);
      frame.remove();
      const placeholder = missingCoverFrame(imagePath);
      missingCovers.set(card, placeholder);
      arrangeCover(card, placeholder, position);
    });
    // The real shape arrives with the picture: size the frame once, then lay the card out and redraw the lines once.
    img.addEventListener("load", () => {
      if (!current()) return;
      const loadedCovers = (this.loadedCovers ??= new Map<string, Set<HTMLImageElement>>());
      loadedCovers.set(source, (loadedCovers.get(source) ?? new Set()).add(img));
      const shape = coverFrameRatio(img.naturalWidth, img.naturalHeight) && img.naturalWidth / img.naturalHeight;
      if (!shape || frame.hasClass("is-sized")) return;
      coverShapes.set(imagePath, shape);
      placeCoverFrame(parts, shape, mask);
      this.afterCoverSized(card);
    });
    cardCovers.set(card, { frame, img, position });
    if (typeof IntersectionObserver !== "function") {
      img.setAttr("src", source);
      return { frame, position };
    }
    this.coverObserver ??= new IntersectionObserver(entries => {
      if (this.closed || generation !== this.coverGeneration) return;
      for (const entry of entries) {
        if (!entry.isIntersecting) continue;
        const target = entry.target as HTMLImageElement;
        if (!this.coverPending.delete(target)) continue;
        const real = target.getAttribute("data-src");
        if (real) target.setAttr("src", real);
        this.coverObserver?.unobserve(target);
      }
    });
    this.coverPending.add(img);
    this.coverObserver.observe(img);
    return { frame, position };
  }
  /** Puts the card's cover where its position says (after the card is built, or after its text changed). */
  private arrangeCardCover(card: HTMLElement): void {
    const cover = cardCovers.get(card);
    arrangeCover(card, cover?.frame ?? null, cover?.position ?? "top");
  }
  /**
   * A quiet tag with the model name on a card whose model is its own (set by hand, or inherited from a manual ancestor).
   * Never for a card that follows the current model, so switching the current model changes no tag. Safe to call again.
   */
  private paintModelTag(card: HTMLElement, tools: HTMLElement, note: Note | undefined): void {
    const old = cardModelTags.get(tools);
    cardModelTags.delete(tools);
    const previous = card.dataset.modelText ?? "";
    // The accessible name is the card label (aria-labelledby), so the model part is merged into it and replaced on a redraw.
    let named = cardLabels.get(card)?.textContent;
    if (named && previous && named.includes(previous)) {
      const stripped = named.replace(t("ui.topic_card_label_0_1", "", previous), "");
      named = stripped === named ? named.replace(previous, "") : stripped;
    }
    if (note?.modelOverride) {
      const label = this.plugin.modelLabel(note.model),
        text = t("ui.card_model_override_0", label),
        tag = toolsMeta(tools).createSpan({ cls: "vam-node-model-tag", text: label });
      // The card name already carries the text, so the tag itself is hidden from screen readers (no second reading).
      tag.setAttr("aria-hidden", "true");
      tag.setAttr("title", text);
      // In place on a redraw; otherwise last in the meta cell, after the link count.
      if (old) old.replaceWith(tag);
      cardModelTags.set(tools, tag);
      card.dataset.modelText = text;
      if (named) this.labelCard(card, t("ui.topic_card_label_0_1", named, text));
    } else {
      old?.remove();
      delete card.dataset.modelText;
      if (named) this.labelCard(card, named);
    }
  }
  /**
   * Draws the marker symbols in the card header (aria-hidden: decoration) and adds their names to the card's accessible
   * name. Safe to call again: the old symbols and the old name part are replaced.
   */
  /**
   * "N image relations" at the foot of a topic card: a map-pin icon and muted text, only when an anchor of some annotated
   * image is related to the topic (and never on an AIM map). The text is a count, so it is plain text and nothing else.
   */
  private paintCardImageRelations(card: HTMLElement, id: string): void {
    cardImageRelationMarks.get(card)?.remove();
    cardImageRelationMarks.delete(card);
    if (!this.map || !this.relationsEnabled()) return;
    const count = anchorRelationsForTopic(this.map.canvasItems ?? [], id).length;
    if (!count) return;
    const text = t("ui.card_image_relations_0", count),
      mark = card.createDiv({ cls: "vam-image-relations-mark" });
    cardImageRelationMarks.set(card, mark);
    mark.setAttr("aria-label", text);
    const icon = mark.createSpan({ cls: "vam-image-relations-mark-icon" });
    icon.setAttr("aria-hidden", "true");
    setIcon(icon, "map-pin");
    mark.createSpan({ cls: "vam-image-relations-mark-text", text });
  }
  private paintCardMarkers(card: HTMLElement, header: HTMLElement, id: string): void {
    const old = cardMarkerRows.get(card);
    cardMarkerRows.delete(card);
    const markers = this.markersOf(id),
      text = this.markersText(markers),
      previous = card.dataset.markerText ?? "";
    let named = cardLabels.get(card)?.textContent;
    if (named && previous && named.includes(previous)) {
      const stripped = named.replace(t("ui.topic_card_label_0_1", "", previous), "");
      named = stripped === named ? named.replace(previous, "") : stripped;
    }
    if (markers.length) {
      // After the type tag on a first draw; a redraw puts the new row where the old one was.
      const kindTag = old ? null : header.querySelector(".vam-hypothesis-tag");
      const row = header.createSpan("vam-card-markers vam-hypothesis-tag");
      if (old) old.replaceWith(row);
      else if (kindTag) kindTag.after(row);
      row.setAttr("aria-hidden", "true");
      cardMarkerRows.set(card, row);
      for (const marker of markers) {
        const mark = row.createSpan({ cls: "vam-marker", text: markerSymbol(marker) });
        mark.dataset.marker = marker;
      }
      card.dataset.markerText = text;
    } else {
      old?.remove();
      delete card.dataset.markerText;
    }
    if (named) this.labelCard(card, text ? t("ui.topic_card_label_0_1", named, text) : named);
  }
  /** The marks of the paint pass that is running (read once for all its cards), or null outside one. */
  private paintMarks: { changed: Set<string>; affected: Set<string> } | null = null;
  /** Runs a loop that paints cards with the marks read once: each card would otherwise rebuild the basis and the key to read them. */
  private withPaintMarks(paint: () => void): void {
    this.paintMarks = this.shownChanges();
    try {
      paint();
    } finally {
      this.paintMarks = null;
    }
  }
  /**
   * 有變動 / 受影響: a pill above the card (aria-hidden) and the same words in the card's accessible name, replaced in place on a
   * redraw. An affected card also gets the yellow look through `data-tree-change`. Nothing shows while a whole-map run goes.
   * Later tags (校對中, 已校對, 答案已改變, 可能過時) are added to `tags` here.
   */
  private paintTreeTag(card: HTMLElement, id: string): void {
    card.querySelector(":scope > .vam-change-tag")?.remove();
    const previous = card.dataset.treeChangeText ?? "";
    let named = cardLabels.get(card)?.textContent;
    if (named && previous && named.includes(previous)) {
      const stripped = named.replace(t("ui.topic_card_label_0_1", "", previous), "");
      named = stripped === named ? named.replace(previous, "") : stripped;
    }
    card.querySelector(":scope > .vam-proof-tag")?.remove();
    const proofMark = this.proof?.path === this.path ? this.proof.tags.get(id) : undefined;
    if (proofMark)
      card.createSpan({
        cls: `vam-proof-tag is-${proofMark}`,
        text: t(PROOF_TAGS[proofMark])
      });
    const { changed, affected } = this.paintMarks ?? this.shownChanges();
    const kind = changed.has(id) ? "changed" : affected.has(id) ? "affected" : null;
    if (kind) {
      const text = t(kind === "changed" ? "ui.tree_change_changed" : "ui.tree_change_affected");
      card.dataset.treeChange = kind;
      card.dataset.treeChangeText = text;
      card.createSpan({ cls: `vam-change-tag is-${kind}`, text }).setAttr("aria-hidden", "true");
      if (named) this.labelCard(card, t("ui.topic_card_label_0_1", named, text));
    } else {
      delete card.dataset.treeChange;
      delete card.dataset.treeChangeText;
      if (named) this.labelCard(card, named);
    }
  }
  /**
   * Sets `data-topic-color` (only a whitelisted id; the value is never copied from the note as it is) and adds "Color: Red"
   * to the card's accessible name, like the marker and model parts: the old part is taken out first, so a redraw replaces
   * it in place and never doubles it. An AIM card has its own look and shows no topic colour. Safe to call again.
   */
  private paintCardColor(card: HTMLElement, note: Note | undefined): void {
    const previous = card.dataset.colorText ?? "";
    let named = cardLabels.get(card)?.textContent;
    if (named && previous && named.includes(previous)) {
      const stripped = named.replace(t("ui.topic_card_label_0_1", "", previous), "");
      named = stripped === named ? named.replace(previous, "") : stripped;
    }
    const id = TOPIC_COLORS.find(color => color === note?.color);
    if (id) {
      const text = t("share.viewer_color_0", t(colorLabelKey(id)));
      card.dataset.topicColor = id;
      card.dataset.colorText = text;
      if (named) this.labelCard(card, t("ui.topic_card_label_0_1", named, text));
    } else {
      delete card.dataset.topicColor;
      delete card.dataset.colorText;
      if (named) this.labelCard(card, named);
    }
  }
  /**
   * Sets the whitelisted `data-topic-style-*` attributes (bold, size small or large, border thick) and adds "Style: Bold, ..."
   * to the card's accessible name, replacing the old part in place so a redraw never doubles it. Only whitelisted tokens
   * are written, never the note's own text. An AIM card shows no topic style. Safe to call again.
   */
  private paintCardStyle(card: HTMLElement, note: Note | undefined): void {
    const previous = card.dataset.styleText ?? "";
    let named = cardLabels.get(card)?.textContent;
    if (named && previous && named.includes(previous)) {
      const stripped = named.replace(t("ui.topic_card_label_0_1", "", previous), "");
      named = stripped === named ? named.replace(previous, "") : stripped;
    }
    const ids = TOPIC_STYLES.filter(id => note?.style?.includes(id));
    const flag = (name: "topicStyleBold" | "topicStyleBorder", value: string | undefined): void => {
      if (value) card.dataset[name] = value;
      else delete card.dataset[name];
    };
    flag("topicStyleBold", ids.includes("bold") ? "true" : undefined);
    flag("topicStyleBorder", ids.includes("border-thick") ? "thick" : undefined);
    const size = ids.includes("text-small") ? "small" : ids.includes("text-large") ? "large" : undefined;
    if (size) card.dataset.topicStyleSize = size;
    else delete card.dataset.topicStyleSize;
    if (ids.length) {
      const text = t("ui.topic_style_aria_0", ids.map(id => t(styleLabelKey(id))).join(", "));
      card.dataset.styleText = text;
      if (named) this.labelCard(card, t("ui.topic_card_label_0_1", named, text));
    } else {
      delete card.dataset.styleText;
      if (named) this.labelCard(card, named);
    }
  }
  /** Names a card for assistive tech without Obsidian showing `aria-label` as a hover tooltip beside the preview. */
  private labelCard(card: HTMLElement, text: string): void {
    let label = cardLabels.get(card);
    if (!label) {
      label = card.createSpan({ cls: "vam-card-label" });
      label.id = `vam-card-label-${++cardLabelSequence}`;
      cardLabels.set(card, label);
    }
    label.textContent = text;
    const cut = cardCutLabels.get(card);
    card.setAttr("aria-labelledby", cut ? `${label.id} ${cut.id}` : label.id);
  }
  /** Marks or unmarks a card as cut: a dashed outline and a hidden "Cut" part of its accessible name. */
  private paintCut(card: HTMLElement, id: string, cut = this.cutIds().has(id)): void {
    const existing = cardCutLabels.get(card);
    if (cut && !existing) {
      card.addClass("is-cut");
      const part = card.createSpan({ cls: "vam-card-label", text: t("ui.clipboard_cut_mark") });
      part.id = `vam-card-cut-${++cardLabelSequence}`;
      cardCutLabels.set(card, part);
      const label = cardLabels.get(card);
      if (label) card.setAttr("aria-labelledby", `${label.id} ${part.id}`);
    } else if (!cut && existing) {
      card.removeClass("is-cut");
      existing.remove();
      cardCutLabels.delete(card);
      const label = cardLabels.get(card);
      if (label) card.setAttr("aria-labelledby", label.id);
    }
  }
  /** The topics of a pending cut that belongs to this map. */
  private cutIds(): Set<string> {
    const record = sessionFor(this.plugin).get();
    return record?.mode === "cut" && record.sourceMapPath === this.path ? new Set(record.nodeIds) : new Set();
  }
  private paintCutMarks(): void {
    const cut = this.cutIds();
    for (const [id, card] of this.mapCanvas.cardEls) this.paintCut(card, id, cut.has(id));
  }
  /** Repaints the cut marks of this view and of every other map view, in the main window and in popout windows. */
  private refreshCutMarks(): void {
    this.paintCutMarks();
    for (const leaf of this.app.workspace?.getLeavesOfType?.(VIEW_TYPE) ?? []) {
      const view = leaf.view;
      if (view instanceof VisualAgentMapView && view !== this) view.paintCutMarks();
    }
  }
  /**
   * Before a share snapshot: ring members' covers are lazy placeholders (96 px) until they scroll into view, so a height read now
   * is wrong. Loads them (waits for load, error or about 3 seconds), then waits for the write queue so a tidy the loading caused
   * is on the map before it is copied. Never throws; shareSnapshot leaves out ring heights that are still unmeasured.
   */
  async prepareShare(timeoutMs = 3000): Promise<void> {
    if (!this.map || this.notesLoading()) return;
    // The titles of the references are read now (share time) and only the titles; nothing is written back to the map.
    this.shareRefTitles = new Map();
    const shareRefs = visibleKnowledgeRefs(this.map);
    if (shareRefs.length) {
      try {
        const found = await resolveKnowledgeRefs(shareRefs, this.plugin.repo.knowledgeRefIO());
        for (const ref of shareRefs) this.shareRefTitles.set(ref.id, referenceTitle(found.get(ref.id)));
      } catch {
        for (const ref of shareRefs) this.shareRefTitles.set(ref.id, null);
      }
    }
    const waits: Promise<void>[] = [];
    const finish: Array<() => void> = [];
    for (const id of ringMemberIds(this.map.nodes, this.map.canvasItems ?? [])) {
      const card = this.mapCanvas.cardEls.get(id);
      const cover = card ? cardCovers.get(card) : undefined;
      if (!cover || cover.frame.classList.contains("is-sized")) continue;
      const img = cover.img;
      this.coverPending.delete(img);
      this.coverObserver?.unobserve(img);
      waits.push(
        new Promise<void>(resolve => {
          const done = () => {
            img.removeEventListener("load", done);
            img.removeEventListener("error", done);
            resolve();
          };
          finish.push(done);
          img.addEventListener("load", done);
          img.addEventListener("error", done);
          // A lazy image off screen never loads, whatever its src: without this the wait always runs out.
          img.loading = "eager";
          const real = img.getAttribute("data-src");
          if (real && !img.getAttribute("src")) img.setAttribute("src", real);
          else if (img.complete && img.naturalWidth) done();
        })
      );
    }
    if (waits.length) {
      let timer: number | undefined;
      await Promise.race([
        Promise.all(waits),
        new Promise<void>(resolve => {
          timer = window.setTimeout(resolve, timeoutMs);
        })
      ]);
      window.clearTimeout(timer);
      // A timed-out image may never emit another event. Release every wait listener even then.
      for (const done of finish) done();
    }
    try {
      await this.plugin.mutate(async () => undefined, { sync: false });
    } catch {
      // The queue logs its own failures; the snapshot is still taken.
    }
  }
  /** What the share dialog may read: a snapshot of the open map, or the reason it cannot be shared. */
  shareSnapshot():
    | {
        map: MapDocument;
        notes: Map<string, Note>;
        covers: Map<string, string>;
        coverLooks: Map<string, { frame: CoverFrame | null; size: number; position: CoverPosition }>;
        ringHeights?: Map<string, number>;
        refTitles?: Map<string, string | null>;
        mapPath: string;
      }
    | "none"
    | "empty" {
    if (!this.map || !this.path || this.notesLoading()) return "none";
    if (!this.map.nodes.length) return "empty";
    const copy = JSON.parse(JSON.stringify(this.map)) as MapDocument;
    if (copy.aim) {
      // An old AIM map shares like any map (AIM was removed): without its interim results and without any AIM data.
      const superseded = supersededAimNodeIds(copy);
      delete copy.aim;
      copy.nodes = copy.nodes.filter(node => !superseded.has(node.id)).map(node => withoutAimFields(node));
    }
    const covers = new Map<string, string>();
    const coverLooks = new Map<string, { frame: CoverFrame | null; size: number; position: CoverPosition }>();
    for (const node of copy.nodes) {
      const cover = this.coverPictureOf(node);
      if (!cover) continue;
      covers.set(node.id, cover.path);
      coverLooks.set(node.id, { frame: cover.frame, size: cover.size, position: cover.position });
    }
    // Ring members' rendered heights: the viewer solves the ring with the sizes the map saw.
    // A member whose cover has no size yet (still a placeholder) would give a wrong height: then no height is written at all.
    const ringHeights = new Map<string, number>();
    let ringMeasured = true;
    for (const id of ringMemberIds(copy.nodes, copy.canvasItems ?? [])) {
      const card = this.mapCanvas.cardEls.get(id);
      const cover = card ? cardCovers.get(card) : undefined;
      if (cover && !cover.frame.classList.contains("is-sized")) ringMeasured = false;
      const height = this.mapLayout.layoutCardHeightOf(id);
      if (height) ringHeights.set(id, height);
    }
    if (!ringMeasured) ringHeights.clear();
    return {
      map: copy,
      notes: new Map(this.notes),
      covers,
      coverLooks,
      ...(ringHeights.size ? { ringHeights } : {}),
      ...(this.shareRefTitles?.size ? { refTitles: new Map(this.shareRefTitles) } : {}),
      mapPath: this.path
    };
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
    this.mapFind.openForSearch(collapsedAncestors(this.map.nodes, node.id));
    if (!this.selection.state.multiSelectMode) this.applySelectionChange(this.selection.click(node.id));
    // Centering is the camera only: it is not saved, so an outline click never writes the map file.
    this.focusNode(node, false, true);
    // Focus goes back to the map (no scroll), so Esc after a reveal reaches the map's key handler, not a chat control.
    // A view built without a content element or a focusable one (tests) has nothing to focus.
    if (typeof this.contentEl?.focus === "function") this.contentEl.focus({ preventScroll: true });
    // The reader the outline opens beside the map slides in after this: the canvas narrows for a while, so re-centre on resize.
    this.revealResize = { id: node.id, until: Date.now() + 500 };
    return true;
  }
  /** The card an outline reveal just centred, re-centred while the canvas or its insets change until `until` (ms). */
  private revealResize: { id: string; until: number } | null = null;
  private selectMapNode(node: MapNode): void {
    // Opening a card is one of the things the canvas hint teaches; mark it first so the repaint does not draw the hint again.
    if (this.hintEl) this.markCanvasHintSeen();
    // Clicking a card that is already chosen touches nothing, so applySelectionChange cannot tell: the picture ends here.
    this.chatPicture.clearChatImage();
    this.applySelectionChange(this.selection.selectIfChanged(node.id));
  }
  private hideHoverCardSoon(): void {
    this.clearHoverTimer();
    this.hoverTimer = window.setTimeout(() => {
      this.hoverCard?.remove();
      this.hoverCard = null;
      this.hoverTimer = null;
    }, 220);
  }
  private showHoverCard(card: HTMLElement, note: Note): void {
    if (this.presentation) return;
    // A card being typed in has no preview: it would float over the neighbours and the field's own hint.
    if (this.inlineName || this.inlineSummary) return;
    // Nor while the style panel is open: the preview would cover its choices.
    if (this.styleOpen) return;
    // The card is placed against the canvas, not the whole row: the chat window beside it is not part of the map.
    const workspace = this.contentEl.querySelector<HTMLElement>(".vam-canvas");
    if (!workspace) return;
    this.hoverCard?.remove();
    const size = previewMetrics(this.plugin.settings.previewScale);
    const preview = workspace.createDiv("vam-hover-card");
    this.hoverCard = preview;
    preview.style.maxHeight = `${size.height}px`;
    preview.style.setProperty("--vam-hover-image-max", size.image);
    preview.style.setProperty("--vam-hover-title-size", size.title);
    preview.style.setProperty("--vam-hover-body-size", size.body);
    preview.style.setProperty("--vam-hover-label-size", size.labelSize);
    preview.style.setProperty("--vam-hover-table-size", size.table);
    preview.style.setProperty("--vam-hover-line-height", size.line);
    preview.style.setProperty("--vam-hover-padding", size.padding);
    preview.addEventListener("mouseenter", () => this.clearHoverTimer());
    preview.addEventListener("mouseleave", () => this.hideHoverCardSoon());
    preview.createEl("strong", { text: note.title });
    const path = this.map?.nodes.find(node => node.id === card.dataset.nodeId)?.path ?? "";
    // Only while a run is in flight on this topic (its block is hidden until there is something to show).
    this.hoverResearch = null;
    if (this.plugin.researchProgress?.get(path)) {
      const research = preview.createDiv("vam-hover-research-preview");
      research.createDiv({ cls: "vam-hover-label", text: t("ui.research_preview_label") });
      this.hoverResearch = {
        path,
        block: research,
        summary: research.createDiv("vam-hover-research-summary"),
        detail: research.createDiv("vam-hover-research-detail")
      };
      this.paintHoverResearch();
    }
    const content = preview.createDiv("vam-hover-markdown");
    void MarkdownRenderer.render(this.app, note.preview || t("ui.no_preview_content_yet"), content, path, this);
    const host = workspace.getBoundingClientRect(),
      rect = card.getBoundingClientRect();
    const availableWidth = Math.max(180, host.width - 24);
    const width = Math.min(size.max, Math.max(Math.min(size.min, availableWidth), availableWidth));
    const visibleHeight = Math.min(size.height, Math.max(180, host.height - 24));
    // The first side of the card that clears it (right, left, below, above); with none, the preview is not shown at all.
    const local = (box: DOMRect): { left: number; top: number; right: number; bottom: number } => ({
      left: box.left - host.left,
      top: box.top - host.top,
      right: box.right - host.left,
      bottom: box.bottom - host.top
    });
    // The hovered card's own tool row stays uncovered; so do the tools and resize handles of a selected card beside it.
    const tools = card.querySelector<HTMLElement>(".vam-node-tools")?.getBoundingClientRect();
    const selected = [...this.mapCanvas.cardEls.values()]
      .filter(other => other !== card && other.classList.contains("is-selected"))
      .flatMap(other => [other, other.querySelector<HTMLElement>(".vam-node-tools")])
      .flatMap(el => (el ? [local(el.getBoundingClientRect())] : []));
    const placement = { keepClear: tools && tools.width > 0 ? [local(tools)] : [], avoid: selected };
    // No full-size side clear (a narrow pane with a large preview size): the preview is made narrower or lower to fit.
    const spot = placeHoverPreview(host, local(rect), { width, height: visibleHeight }, 12, placement);
    const fitted = spot
      ? { ...spot, width, height: visibleHeight }
      : shrinkHoverPreview(host, local(rect), { width, height: visibleHeight }, 12, placement);
    if (!fitted) {
      preview.remove();
      this.hoverCard = null;
      this.hoverResearch = null;
      return;
    }
    preview.style.width = `${fitted.width}px`;
    preview.style.maxHeight = `${fitted.height}px`;
    preview.style.left = `${fitted.left}px`;
    preview.style.top = `${fitted.top}px`;
  }
  private refreshCard(node: MapNode, redrawEdges = true, clearStatus = true): void {
    const card = this.mapCanvas.stageEl?.querySelector<HTMLElement>(`[data-node-id="${CSS.escape(node.id)}"]`),
      note = this.notes.get(node.id);
    if (!card || !note) return;
    const title = card.querySelector<HTMLElement>(".vam-card-title");
    // A managed argument card keeps what renderNode drew: its heading and body come from the flow's state, not the note's summary.
    const argumentView = this.argumentCardView(node.id);
    const shownTitle = argumentView ? this.argumentTitleOf(argumentView, note) : note.title;
    title?.setAttr("title", shownTitle);
    title?.setText(shownTitle);
    // Same summary rule as renderNode: a placeholder summary is not shown.
    let summary = card.querySelector<HTMLElement>(".vam-card-summary");
    const addLine = card.querySelector<HTMLElement>(".vam-card-summary-add");
    const typing = this.inlineSummary?.id === node.id;
    const editable = this.cardTextEditable();
    if (argumentView) {
      summary?.remove();
      addLine?.remove();
    } else if (isPlaceholder(note.livingNode?.summary || note.summary)) {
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
        this.arrangeCardCover(card);
      }
      summary?.setText(note.livingNode?.summary || note.summary);
      summary?.setAttr("title", note.livingNode?.summary || note.summary);
      summary?.removeClass("is-preview");
      this.paintPreviewLabel(card, false);
      if (editable) summary?.addClass("is-inline-editable");
    }
    const header = card.querySelector<HTMLElement>(".vam-node-header");
    const status = card.querySelector<HTMLElement>(".vam-node-header > .vam-status:not(.vam-aim-question-status)");
    if (
      !this.runAvailability.isMerging(node.id) &&
      !this.plugin.topicRuns.isBusy(node.path) &&
      !this.plugin.quickExpandPending?.has(node.path) &&
      !this.isResearchQueued(node)
    ) {
      // A running card keeps its running frame and chip until the next full render.
      const label =
        note.status === "completed" ? t("ui.researched") : topicStatusLabel(note.status, this.plugin.settings.language);
      card.dataset.status = note.status;
      if (showsToResearch(this.cardContext.topicKindOf(node.id), note.status))
        this.labelCard(card, t("ui.topic_card_label_0_1", note.title, label));
      else this.labelCard(card, note.title);
      if (note.status === "idea" || note.status === "completed" || isAiCard(note)) status?.remove();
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
    if (argumentView) {
      this.labelCard(card, t("ui.topic_card_label_0_1", shownTitle, argumentView.label));
    } else if (kind !== "topic") {
      const strength = this.cardContext.hypothesisStrengthOf(node.id),
        leaning = this.cardContext.hypothesisLeaningOf(node.id);
      const kindText =
          strength && leaning ? hypothesisTagText(leaning, strength, t) : t(TOPIC_KIND_SHAPES[kind].labelKey),
        named = cardLabels.get(card)?.textContent;
      if (named && !named.includes(kindText)) this.labelCard(card, t("ui.topic_card_label_0_1", named, kindText));
    }
    const tools = cardToolbars.get(card);
    if (header) this.paintCardMarkers(card, header, node.id);
    this.paintTreeTag(card, node.id);
    if (tools) {
      this.paintCardLinks(card, tools, node.id);
      this.paintModelTag(card, tools, note);
    }
    if (header) {
      if (clearStatus) this.livingRun.aiStatusMemo.clear();
      this.paintPromptState(card, header, node, note);
    }
    this.paintCardColor(card, note);
    this.paintCardStyle(card, note);
    if (header) this.paintAiLock(card, header, node);
    // A new title or summary changes the text's height, and the shape's padding follows it.
    this.fitKindShape(card, this.cardContext.shapeKindOf(node.id));
    if (redrawEdges) this.drawEdges();
  }
  /** Where an outside folder is judged from: this vault's real location (absent on a vault the plugin cannot locate). */
  private externalScope(): ExternalScope {
    const adapter = this.app.vault.adapter;
    return { vaultBase: adapter instanceof FileSystemAdapter ? adapter.getBasePath() : undefined };
  }
  /**
   * The outline request with the map's data sources in its own untrusted block. The sources go in as they are when the whole
   * request fits the outline budget, else condensed once; still too big refuses before any request. A stop is rethrown; a
   * failed read gives no sources and the request continues as it was.
   */
  private async withOutlineSources(
    request: OutlineGenerateRequest,
    signal: AbortSignal,
    /** Sent beside the map's sources (a chat turn's attachments), in the same untrusted block. */
    extraGroups: ReferenceGroup[] = []
  ): Promise<OutlineGenerateRequest> {
    const session = this.captureBackgroundSession();
    const check = (): void => {
      if (!session() || signal.aborted) throw new DOMException("Aborted", "AbortError");
    };
    const groups = [...(await this.readMapSourceGroups(signal)), ...extraGroups];
    check();
    const sourceMaterial = await outlineSourceMaterial(request, groups, () => {
      check();
      return this.plugin.aiTasks.condenseReferences(
        {
          title: this.map?.title ?? "",
          summary: "",
          rules: "",
          detail: "",
          task: "",
          ancestors: "",
          referenceGroups: groups,
          mode: "task",
          researchMode: "local",
          researchDepth: "fast",
          visualMode: "off",
          ...this.usageMapField()
        },
        request.model,
        request.reasoning,
        signal
      );
    });
    check();
    return sourceMaterial ? { ...request, sourceMaterial } : request;
  }
  /**
   * What a Next Step dialog needs to hide itself once AI starts: the card shows running and Stop from `begin` until
   * the provider accepts (`end`), and a result that arrives with the dialog closed is announced by one Notice.
   */
  private backgroundHooks(key: string, node?: MapNode): BackgroundHooks {
    let own: AbortController | undefined;
    const session = this.captureBackgroundSession();
    const currentNode = (): MapNode | undefined =>
      session() && node ? this.map?.nodes.find(item => item.id === node.id) : undefined;
    return {
      begin: (controller, kind) => {
        if (!session() || controller.signal.aborted) {
          controller.abort();
          return;
        }
        own = controller;
        this.cardRuns.beginStarting(key, controller, kind === "expand");
        this.render();
      },
      end: () => {
        const owned = this.cardRuns.endStarting(key, own);
        own = undefined;
        if (owned && session()) this.render();
      },
      completed: kind => {
        const current = currentNode();
        if (!current) return;
        const title = this.notes.get(current.id)?.title ?? current.path;
        if (kind === "research") {
          const view = {
            label: t("ui.background_view"),
            open: () => {
              const current = currentNode();
              if (current) this.openDetails(current);
            }
          };
          backgroundResultNotice(t("ui.background_research_done_0", title), view);
        } else {
          const count = this.plugin.topicRuns.pending(current.path)?.length ?? 0;
          backgroundResultNotice(t("ui.background_expand_ready_0", title), {
            label: t("ui.view_0_expansion_suggestions", count),
            open: () => {
              const current = currentNode();
              if (current) this.openNodePanel(current, "proposals");
            }
          });
        }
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
      chatRequest: () => this.chatRequest,
      cardContext: () => this.cardContext,
      cardRuns: () => this.cardRuns,
      runAvailability: () => this.runAvailability,
      chatExpander: () => this.chatExpander,
      closed: () => this.closed,
      mapLayout: () => this.mapLayout,
      topicChatWork: () => this.topicChatWork,
      startSynthesis: (...args) => this.startSynthesis(...args),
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
      planBlocks: () => this.planBlocks,
      topicIntegration: () => this.topicIntegration,
      topicChatRequest: () => this.topicChatRequest,
      startSynthesis: (...args) => this.startSynthesis(...args),
      hydrate: () => this.mapWrite.hydrate(),
      runAgent: (...args) => this.researchRun.runAgent(...args)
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
      render: () => this.render(),
      closed: () => this.closed
    }));
  }
  private researchRunState?: ResearchRun;
  private get researchRun(): ResearchRun {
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
      batchSources: (...args) => this.multiResearch.batchSources(...args),
      render: () => this.render(),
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
      chatExpander: () => this.chatExpander,
      closed: () => this.closed,
      backgroundHooks: (key, node) => this.backgroundHooks(key, node),
      startSynthesis: (...args) => this.startSynthesis(...args),
      mapWrite: () => this.mapWrite
    }));
  }
  private onCardClick(event: MouseEvent, card: HTMLElement, node: MapNode): void {
    if (Date.now() < this.suppressClickUntil) return;
    if ((event.target as Element).closest("button")) return;
    // Outside selection mode, Cmd/Ctrl+click is handled on pointerup (enableDrag); inside it a click just toggles.
    if ((event.metaKey || event.ctrlKey) && !this.selection.state.multiSelectMode) return;
    if (this.selection.state.multiSelectMode) {
      this.applySelectionChange(this.selection.toggleByClick(node.id));
      return;
    }
    // A click selects; an already open details sidebar follows the selection, a closed one stays closed.
    const wasSelected = this.selection.state.selected === node.id;
    this.selectMapNode(node);
    if (this.plugin.detailsShown() && !this.notesLoading()) this.openDetails(node, "follow");
    // A click that moved the open topic chat to this card is done; the card text editor would take the input focus from it.
    if (!this.switchTopicChat(node, event.target)) this.openCardTextEditor(event, card, node, wasSelected);
  }
  /** A plain click on another card moves the open chat window to it (the old topic's task and draft stay with its entry). True when it moved. */
  private switchTopicChat(node: MapNode, target: EventTarget | null): boolean {
    // A click inside an editing field only moves its caret: no switch, no blur.
    if ((target as Element | null)?.closest?.("input, textarea, button")) return false;
    const open = this.topicChatRequest.topicChatOpen;
    if (!open || !this.map || open.entry.mapId !== this.map.id || open.entry.nodeId === node.id) return false;
    if (this.runAvailability.aiLockReason("write", [node.id])) return false;
    this.openTopicChat(node);
    return this.topicChatRequest.topicChatOpen?.entry.nodeId === node.id;
  }
  /** Opens the topic's chat next to its card; one window at a time (opening another closes this one, its task goes on). */
  // A blocked provider says why on every entry (the palette command too), not only when a message is sent.
  // It checks the card's own model (its pin or an ancestor's), the one a sent message runs, not only the default.
  private openTopicChatWithReadiness(card: MapNode, opener?: { focus(): void; isConnected?: boolean } | null): void {
    this.openTopicChat(card, opener);
    if (this.topicChatRequest.topicChatOpen?.entry.nodeId === card.id)
      void this.plugin.repo
        .readNote(card.path, this.map ?? undefined)
        .then(note => this.plugin.aiReadyForModel(note.model));
  }

  private openTopicChat(node: MapNode, opener?: { focus(): void; isConnected?: boolean } | null): void {
    if (this.closed || !this.map || this.notesLoading() || this.presentation || this.runAvailability.bookLock().ai)
      return;
    if (this.runAvailability.aiLockReason("write", [node.id])) {
      new Notice(t("ui.ai_locked_notice"));
      return;
    }
    if (
      this.topicChatRequest.topicChatOpen?.entry.nodeId === node.id &&
      this.topicChatRequest.topicChatOpen.entry.mapId === this.map.id
    )
      return;
    const overlay = this.contentEl?.querySelector?.<HTMLElement>(".vam-canvas-overlay");
    if (!overlay) return;
    this.closeTopicChatWindow();
    const entry = this.topicChatRequest.topicChatEntry(node);
    // Closing gives the focus back to the control that opened the chat; when it is gone (a menu or command has none, a repaint
    // replaced the card) the card of the topic takes it, so the focus never falls to the page body.
    const focusBack = {
      focus: (): void => {
        if (opener && opener.isConnected !== false) opener.focus();
        else this.mapCanvas.cardEls.get(node.id)?.focus?.({ preventScroll: true });
      }
    };
    const win = new TopicChatWindow(this.topicChatHost(entry), focusBack, overlay);
    this.topicChatRequest.topicChatOpen = { entry, win };
    win.mount(overlay);
  }

  private closeTopicChatWindow(): void {
    const open = this.topicChatRequest.topicChatOpen;
    this.topicChatRequest.topicChatOpen = null;
    open?.win.destroy();
  }
  /** Before a repaint: takes the window out of the page; true when it held the focus. */
  private detachTopicChat(): boolean {
    const open = this.topicChatRequest.topicChatOpen;
    if (!open) return false;
    const active = this.contentEl?.ownerDocument?.activeElement ?? null;
    const held = !!active && !!open.win.el.contains?.(active);
    open.win.el.remove();
    return held;
  }
  /** After a repaint: puts the window back next to its card, or closes it when its card or map is gone. */
  private remountTopicChat(held: boolean): void {
    const open = this.topicChatRequest.topicChatOpen;
    if (!open) return;
    const map = this.map;
    if (!map || map.id !== open.entry.mapId || !map.nodes.some(n => n.id === open.entry.nodeId)) {
      this.closeTopicChatWindow();
      return;
    }
    const overlay = this.contentEl?.querySelector?.<HTMLElement>(".vam-canvas-overlay");
    if (overlay) open.win.mount(overlay, held);
  }
  private topicChatHost(entry: TopicChatEntry): TopicChatHost {
    const node = (): MapNode | undefined => this.map?.nodes.find(item => item.id === entry.nodeId);
    return {
      topicTitle: () => this.notes.get(entry.nodeId)?.title ?? node()?.path ?? "",
      mapSourceCount: () => this.mapSourcesControl?.sourceCount ?? 0,
      anchor: () => {
        const card = this.mapCanvas.cardEls.get(entry.nodeId);
        const overlay = this.contentEl?.querySelector?.<HTMLElement>(".vam-canvas-overlay");
        if (!card?.getBoundingClientRect || !overlay?.getBoundingClientRect) return null;
        const controls =
          this.contentEl?.querySelector?.<HTMLElement>(".vam-zoom-controls")?.getBoundingClientRect?.() ?? null;
        // The open AI card editor sits in the same overlay: the chat keeps clear of where it really is.
        const avoid = this.aiCards.current?.win.el.getBoundingClientRect?.() ?? null;
        return { card: card.getBoundingClientRect(), area: overlay.getBoundingClientRect(), controls, avoid };
      },
      session: () => entry.session,
      subscribe: changed => {
        entry.watchers.add(changed);
        return () => {
          entry.watchers.delete(changed);
        };
      },
      setDraft: (kind, text) => {
        entry.session.draftKind = kind;
        entry.session.draftText = text;
      },
      submit: (kind, text) => {
        const target = node();
        return target ? this.submitTopicChat(entry, target, kind, text) : Promise.resolve(false);
      },
      steer: text => {
        // Only while this entry's task runs (the window asks only then). In the gap after the reply the steers are closed: queued.
        if (!entry.session.running || !entry.steers) return false;
        entry.steers.add(text);
        return true;
      },
      canStop: () => entry.session.running && !!entry.controller && !entry.controller.signal.aborted && !entry.steerEnd,
      stop: () => {
        if (entry.session.running && !entry.steerEnd) entry.controller?.abort();
      },
      close: () => {
        if (this.topicChatRequest.topicChatOpen?.entry === entry) this.closeTopicChatWindow();
      },
      chooseDepth: depth => {
        const choice = entry.session.choice;
        if (!choice || !INTEGRATION_DEPTHS.includes(depth)) return;
        choice.selected = depth;
        this.topicChatRequest.notifyTopicChat(entry);
      },
      confirmChoice: () => {
        const target = node();
        const choice = entry.session.choice;
        if (!target || !choice || entry.submitting) return Promise.resolve(false);
        entry.submitting = true;
        return this.submitTopicChatNow(entry, target, "synthesize", choice.text, undefined, choice.selected).finally(
          () => {
            entry.submitting = false;
          }
        );
      },
      cancelChoice: () => {
        if (!entry.session.choice) return;
        // Nothing ran and nothing was written (no record line): the card goes and one sentence says so.
        entry.session.choice = null;
        entry.session.turns.push({ role: "ai", text: t("ui.topic_chat_choice_cancelled") });
        this.topicChatRequest.notifyTopicChat(entry);
      },
      showOtherWays: () => {
        const other = entry.session.otherWays;
        if (!other || entry.session.running || entry.session.choice) return;
        // The quick way already ran: the card opens on the next way. Its asking line is a new one (not yet in the log).
        entry.session.otherWays = null;
        entry.session.choice = {
          ...other,
          selected: "bottom-up",
          turn: { role: "user", kind: "synthesize", text: other.text }
        };
        this.topicChatRequest.notifyTopicChat(entry);
      }
    };
  }
  /**
   * Sends one button's request. Resolves true when it started (the window clears its input), false when it was declined
   * (busy, locked, usage not confirmed: nothing started and the input stays). The task itself is not awaited here.
   */
  private async submitTopicChat(
    entry: TopicChatEntry,
    node: MapNode,
    kind: TopicChatKind,
    text: string
  ): Promise<boolean> {
    if (entry.submitting) return false;
    entry.submitting = true;
    try {
      return await this.submitTopicChatNow(entry, node, kind, text);
    } finally {
      entry.submitting = false;
    }
  }
  /**
   * `followUp`: the additions that waited for the reply to end go out as one new question. The entry is still `running`
   * (it stayed so over the gap), so that guard is skipped; every other guard is as for a typed send. The text is taken from
   * `followUp` only once the usage question is confirmed, so an addition typed while it was open rides along.
   */
  private async submitTopicChatNow(
    entry: TopicChatEntry,
    node: MapNode,
    kind: TopicChatKind,
    text: string,
    followUp?: TopicChatSteers,
    depth?: IntegrationDepth
  ): Promise<boolean> {
    const map = this.map;
    if (this.closed || !map || map.id !== entry.mapId || this.presentation) return false;
    if ((!followUp && entry.session.running) || this.cardRuns.holds(node, "chat")) {
      new Notice(t("ui.ai_running_ai"));
      return false;
    }
    const note = await this.plugin.repo.readNote(node.path, map);
    if (this.runAvailability.aiLockReason("write", [node.id], new Map([[node.id, note]]))) {
      new Notice(t("ui.ai_locked_notice"));
      return false;
    }
    const userTurn: TopicChatTurn = { role: "user", kind, text };
    if (kind === "synthesize" && !this.basisNodes(node.id).length) {
      entry.session.turns.push(userTurn, { role: "ai", text: t("ui.topic_chat_no_children") });
      const quickId = this.topicChatTurns.newTopicTurnId();
      const quickAt = new Date().toISOString();
      this.topicChatRequest.writeTopicChatLine(entry, {
        type: "turn",
        id: quickId,
        at: quickAt,
        kind,
        mode: entry.session.mode,
        message: text
      });
      this.topicChatRequest.writeTopicChatLine(entry, {
        type: "result",
        id: quickId,
        at: quickAt,
        status: "done",
        text: t("ui.topic_chat_no_children")
      });
      this.topicChatRequest.notifyTopicChat(entry);
      return true;
    }
    let otherWays: (TopicChatChoice & { text: string }) | null = null;
    if (kind === "synthesize" && depth === undefined && !followUp) {
      // Deeper than one level: the quick way runs at once and says what it covered; the other ways wait under
      // "Other ways to integrate" (their depth card writes no record and calls no AI until confirmed).
      const nodes = this.subtreePlanNodes();
      const stats = subtreeStats(nodes, node.id);
      if (stats.levels > 1) {
        const basis = this.runAvailability.researchCallBasis(oneTimeMediaFrom(text));
        depth = "quick";
        otherWays = {
          levels: stats.levels,
          topics: stats.topics,
          researched: stats.researched,
          leaves: stats.unresearchedLeaves,
          children: nodes.filter(item => item.parentId === node.id).length,
          calls: {
            quick: integrationCalls(stats, "quick", basis),
            "bottom-up": integrationCalls(stats, "bottom-up", basis),
            "research-first": integrationCalls(stats, "research-first", basis)
          },
          selected: "quick",
          text
        };
      }
    }
    const controller = new AbortController();
    let started = false;
    // A question runs on the content model; an expansion draws the tree.
    const went = await this.plugin.confirmAiUsage(
      kind === "expand" ? this.runAvailability.treeModelIdFor(note) : note.model,
      async () => {
        if (followUp) {
          text = followUp.takeQueued().join("\n\n");
          if (!text) return;
          userTurn.text = text;
        }
        started = true;
        // A card that was answered (or left for a new question) goes; its asking line is replaced by this run's own.
        const pending = entry.session.choice;
        if (pending) {
          const at = entry.session.turns.indexOf(pending.turn);
          if (depth !== undefined && at >= 0) entry.session.turns.splice(at, 1);
          entry.session.choice = null;
        }
        entry.session.turns.push(userTurn);
        entry.session.otherWays = otherWays;
        if (otherWays)
          entry.session.turns.push({ role: "ai", text: t("ui.topic_chat_quick_scope_0", otherWays.children) });
        entry.session.running = true;
        entry.runningTurnId = this.topicChatTurns.newTopicTurnId();
        // The owner of this run's additions, made in the same tick as `running = true`.
        const folded: string[] = [];
        const steers = new TopicChatSteers({
          onChange: () => {
            this.topicChatTurns.syncTopicSteerTurn(userTurn, folded, steers);
            this.topicChatRequest.notifyTopicChat(entry);
          },
          alive: () => !this.closed && this.map?.id === entry.mapId
        });
        entry.steers = steers;
        entry.steerFolded = folded;
        entry.steerEnd = null;
        entry.controller = controller;
        this.topicChatRequest.writeTopicChatLine(entry, {
          type: "turn",
          id: entry.runningTurnId,
          at: new Date().toISOString(),
          kind,
          mode: entry.session.mode,
          message: text
        });
        this.topicChatRequest.notifyTopicChat(entry);
        void this.topicChatTurns.runTopicChatTask(entry, node, note, kind, text, controller, steers, userTurn, depth);
      }
    );
    return went !== false && started;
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
      notice: t => {
        new Notice(t);
      },
      researchBasis: () => this.runAvailability.researchCallBasis(),
      window: e => (this.topicChatRequest.topicChatOpen?.entry === e ? this.topicChatRequest.topicChatOpen.win : null),
      notify: e => this.topicChatRequest.notifyTopicChat(e),
      writeLine: (e, l) => this.topicChatRequest.writeTopicChatLine(e, l),
      followUp: (e, n, s) => this.submitTopicChatNow(e, n, "ask", "", s)
    };
  }
  private selectionTaskKey(): string {
    return `selection:${this.path}`;
  }
  /** Card settings or expansion suggestions; not while presenting or loading notes, when the map is read-only (P1.2). */
  private openNodePanel(node: MapNode, mode: "structure" | "proposals"): void {
    if (this.presentation || this.notesLoading()) return;
    const render = (content: HTMLElement, close: () => void, host: HTMLElement): void =>
      this.renderInspector(content, node, mode, close, host);
    this.openMapModal(
      new (class extends Modal {
        onOpen(): void {
          this.modalEl.addClass("vam-topic-modal", "vam-review-modal");
          render(this.contentEl, () => this.close(), this.modalEl);
        }
      })(this.app)
    );
  }
  private renderInspector(
    parent: HTMLElement,
    node: MapNode,
    mode: "structure" | "proposals" = "structure",
    close?: () => void,
    host?: HTMLElement
  ): void {
    const panel = parent.createDiv("vam-topic-panel"),
      note = this.notes.get(node.id);
    const heading = panel.createDiv("vam-inspector-heading");
    heading.createEl("strong", {
      text: mode === "structure" ? t("ui.card_settings") : t("ui.expansion_suggestions")
    });
    // The card settings dialog is titled "Card settings" and the subtitle is just the card's name.
    if (note)
      panel.createEl("p", {
        cls: "vam-inspector-topic",
        text: mode === "structure" ? note.title : t("ui.topic_0", note.title)
      });
    if (note) {
      if (mode === "proposals") this.renderPendingProposals(panel, node, note, close, host);
    } else if (mode === "structure") {
      panel.createEl("p", { text: t("ui.this_node_s_note_is_missing_relink_an_unassigned_note_or_rem") });
      this.button(panel, t("ui.relink_note"), () =>
        this.enqueue(async () => {
          const candidates = await this.plugin.repo.collectionFiles(this.path, "Unassigned");
          new NoteCollectionModal(this.app, t("ui.relink_note"), candidates, [
            { label: t("ui.use_this_note"), run: file => this.enqueue(() => this.relinkMissingNode(node, file)) }
          ]).open();
        })
      );
    }
    if (mode !== "structure") return;
    // Card settings (V3.3 P1.8): one flat list - a hypothesis's leaning and strength, the cover switch, type, parent,
    // source topics, markers, link, relations (folded), branch layout and AI lock. A locked card says so beside the title.
    // Colour and style live only in the card toolbar's Style popover.
    let repaintStrength: (() => void) | undefined;
    if (note) {
      repaintStrength = this.renderHypothesisSection(panel, node, close, "strength");
      this.renderCoverSection(panel, node);
      this.renderHypothesisSection(panel, node, close, "type", () => repaintStrength?.());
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
        this.cardSearchSources(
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
      const sourcePaths = this.referenceSourcePaths(note, node.path);
      if (sourcePaths.length) {
        const sources = panel.createDiv("vam-reference-sources");
        sources.createEl("strong", { text: t("ui.source_topics") });
        for (const path of sourcePaths) {
          const sourceNode = this.map?.nodes.find(item => item.path === path),
            sourceNote = sourceNode ? this.notes.get(sourceNode.id) : null;
          const file = this.app.vault.getAbstractFileByPath(path);
          this.button(
            sources,
            sourceNote?.title ??
              (file instanceof TFile ? file.basename : t("ui.0_moved", path.split("/").at(-1)?.replace(/\.md$/, ""))),
            () => {
              close?.();
              if (sourceNode) {
                this.selection.setSelected(sourceNode.id);
                this.render();
                this.focusNode(sourceNode);
              } else if (file instanceof TFile) void this.plugin.openDetails(file);
            },
            !(sourceNode || file instanceof TFile)
          );
        }
      }
      this.renderMarkerSection(panel, node);
      this.renderLinkSection(panel, node);
      this.renderHypothesisSection(panel, node, close, "relations");
    }
    if (this.branchLayoutChoices(node).length) this.renderBranchLayoutSection(panel, node);
    // An analysis tree's card has no "Note style…" in its menus; it is set here instead.
    if (note && this.map && treeKindOf(this.map.nodes, node.id) === "analysis") {
      const style = panel.createDiv("vam-inspector-section vam-note-style-section");
      this.button(style, t("ui.note_style_menu"), () => void this.chooseTopicStyle(node));
    }
    if (note) {
      this.renderAiLockSection(panel, node, heading);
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
      this.enqueue(async () => {
        const target = parentId ? this.map?.nodes.find(n => n.id === parentId) : null;
        if (target === undefined) return;
        await this.moveBranches([node], target, false);
      });
    };
  }
  /** A folded group: a button with `aria-expanded` that shows or hides its body. Every control inside stays in the DOM. */
  private renderDisclosure(parent: HTMLElement, label: string): { toggle: HTMLButtonElement; body: HTMLElement } {
    const group = parent.createDiv("vam-disclosure");
    const toggle = group.createEl("button", { text: label, cls: "vam-disclosure-toggle" });
    toggle.type = "button";
    const body = group.createDiv("vam-disclosure-body");
    body.id = `vam-disclosure-${++this.disclosureSeq}`;
    body.hidden = true;
    toggle.setAttr("aria-expanded", "false");
    toggle.setAttr("aria-controls", body.id);
    let open = false;
    toggle.addEventListener("click", () => {
      open = !open;
      toggle.setAttr("aria-expanded", String(open));
      toggle.toggleClass("is-open", open);
      body.hidden = !open;
    });
    return { toggle, body };
  }
  private renderPendingProposals(
    panel: HTMLElement,
    node: MapNode,
    note: Note,
    close?: () => void,
    host?: HTMLElement
  ): void {
    const suggestions = this.plugin.topicRuns.pending(node.path);
    if (!suggestions?.length) {
      // Nothing to review (yet, or any more): say so, and offer the step that makes suggestions instead of an empty panel.
      const empty = panel.createDiv("vam-inspector-proposals is-empty");
      empty.createEl("p", { cls: "vam-hint", text: t("ui.expansion_suggestions_none") });
      const actions = (host ?? empty).createDiv("vam-next-actions");
      actions.createEl("button", { text: t("ui.close") }).addEventListener("click", () => close?.());
      const explore = actions.createEl("button", { text: t("ui.ai_explore"), cls: "mod-cta" });
      explore.addEventListener("click", () => {
        close?.();
        this.whenEditing(() => this.openTopicChat(node, explore));
      });
      return;
    }
    const section = panel.createDiv("vam-inspector-proposals");
    section.createEl("p", { text: t("ui.select_and_edit_suggestions_subtopics_are_created_only_after") });
    let showCount = (_count: number): void => {};
    // Same list as the explore dialog; suggestions that name this topic as parent are first-level.
    const list = renderProposalList(section, suggestions, count => showCount(count), { rootTitle: note.title });
    const researchLabel = section.createEl("label", { cls: "vam-field vam-next-toggle" });
    const shallow = researchLabel.createEl("input", { type: "checkbox" });
    shallow.checked = this.plugin.settings.autoShortResearch === true;
    researchLabel.createSpan({ text: t("ui.run_shallow_research_on_each_created_subtopic") });
    const actions = (host ?? section).createDiv("vam-next-actions");
    const discard = actions.createEl("button", { text: t("ui.discard_these_suggestions"), cls: "vam-discard" });
    const status = actions.createSpan({
      cls: "vam-next-actions-note vam-next-status",
      attr: { "aria-live": "polite" }
    });
    actions.createEl("button", { text: t("ui.close") }).addEventListener("click", () => close?.());
    const create = actions.createEl("button", { text: t("ui.create_0_subtopics", list.count()), cls: "mod-cta" });
    showCount = count => {
      create.setText(t("ui.create_0_subtopics", count));
      create.disabled = count === 0;
      status.setText("");
    };
    create.addEventListener("click", () => {
      void (async () => {
        if (this.plugin.expansionCoordinator.isRunning(node.path)) {
          status.setText(t("ui.ai_running_ai"));
          return;
        }
        const items = list.selected();
        if (typeof items === "string") {
          status.setText(items);
          return;
        }
        // Disabled before the lock check awaits, so a second click cannot start a second create; a locked topic re-enables it below.
        create.disabled = true;
        // AI lock: a locked topic gets no subtopics. The reason and the next step go in the status line, and the button keeps the focus.
        if (
          this.runAvailability.aiLockReason("addChild", [node.id], await this.runAvailability.freshNotesOf([node.id]))
        ) {
          create.disabled = false;
          create.focus();
          status.setText(t("ui.ai_locked_create_next_step"));
          return;
        }
        status.setText(t("ui.creating_subtopics"));
        try {
          let createdNodes: MapNode[] = [];
          const researchOptions: TaskOptions | undefined = shallow.checked
            ? {
                ...(this.plugin.pendingResearchOptions.get(node.path) ?? {
                  ...this.runAvailability.modeOptions(),
                  referenceGroups: []
                }),
                shallowResearch: true
              }
            : undefined;
          await this.plugin.mutate(async () => {
            const current = this.map?.nodes.find(item => item.id === node.id && item.path === node.path);
            if (!current) throw new Error(t("ui.the_topic_changed_select_it_again"));
            if (this.plugin.topicRuns.pending(node.path) !== suggestions)
              throw new Error(t("ui.expansion_suggestions_changed_open_them_again"));
            await this.assertSuggestionOrigin(current, suggestions);
            try {
              createdNodes = await this.createChildBatch(current, items, researchOptions);
            } catch (error) {
              if (error instanceof PartialChildBatchError) await this.clearPartialSuggestions(node.path, error);
              throw error;
            }
            this.plugin.topicRuns.dropPending(node.path);
            this.plugin.pendingResearchOptions.delete(node.path);
            await this.plugin.topicRuns.flushPending();
          });
          if (researchOptions && createdNodes.length)
            await this.researchRun.startShallowResearch(node, createdNodes, researchOptions);
          close?.();
          this.render();
        } catch (error) {
          create.disabled = false;
          // Disabling the button dropped the focus; it goes back so Tab keeps its place.
          create.focus();
          status.setText(error instanceof Error ? error.message : String(error));
        }
      })();
    });
    armDiscard(
      discard,
      status,
      () =>
        void (async () => {
          try {
            await this.plugin.mutate(async () => {
              if (this.plugin.topicRuns.pending(node.path) !== suggestions)
                throw new Error(t("ui.expansion_suggestions_changed_open_them_again"));
              this.plugin.topicRuns.dropPending(node.path);
              this.plugin.pendingResearchOptions.delete(node.path);
              await this.plugin.topicRuns.flushPending();
            });
            close?.();
            this.render();
          } catch (error) {
            status.setText(error instanceof Error ? error.message : String(error));
          }
        })()
    );
  }
  private async repairMissingTopic(): Promise<void> {
    const broken = await this.plugin.repo.brokenTopics();
    if (!broken.length) {
      new Notice(t("ui.no_topics_with_a_missing_map_md"));
      return;
    }
    new ChoiceModal(
      this.app,
      t("ui.repair_missing_map"),
      t("ui.choose_a_topic_to_repair"),
      broken.map(topic => ({
        label: t("ui.0_1_notes", topic.title, topic.noteCount),
        action: () => {
          new ChoiceModal(this.app, topic.title, t("ui.rebuild_a_map_from_notes_as_root_nodes_or_relink_an_existing"), [
            {
              label: t("ui.rebuild_from_notes"),
              action: () => this.openRepairedMap(() => this.plugin.repo.rebuildMissingMap(topic.root))
            },
            {
              label: t("ui.relink_existing_map"),
              action: () =>
                this.enqueue(async () => {
                  const candidates = (await this.plugin.repo.mapFiles()).filter(
                    file => !isManagedMapPath(this.plugin.settings, file.path)
                  );
                  new ChoiceModal(
                    this.app,
                    t("ui.choose_existing_map"),
                    t("ui.move_the_selected_map_into_this_topic_and_rebuild_node_paths"),
                    candidates.map(file => ({
                      label: file.path,
                      action: () => this.openRepairedMap(() => this.plugin.repo.relinkMissingMap(topic.root, file.path))
                    }))
                  ).open();
                })
            }
          ]).open();
        }
      }))
    ).open();
  }
  /**
   * Repair rebuild / relink: `write` runs in the queue; the map it gives replaces this tab's map, or (while this tab has running
   * work) opens in a new tab once the queue is left (openMapInNewTab inside mutate would never finish).
   */
  private openRepairedMap(write: () => Promise<string>): void {
    let later = "";
    void this.plugin
      .mutate(async () => {
        const path = await write();
        if (path !== this.path && this.hasRunningWork()) later = path;
        else await this.openMapInMutation(path);
      })
      .then(
        () => (later ? this.plugin.openMapInNewTab(later).catch(error => errorNotice(error)) : undefined),
        () => {}
      );
  }
  /** Sets a hypothesis's strength: the note's frontmatter and Map.md in one undoable step (undo writes the old note text back). */
  private async changeHypothesisStrength(node: MapNode, strength: HypothesisStrength): Promise<void> {
    if (!this.map || !this.relationsEnabled() || !this.cardContext.isHypothesis(node.id)) return;
    const viewport = clone(this.map.viewport);
    const entry = await this.mapWrite
      .beginMapTransaction()
      .rewriteNote(node.path, (path, _attachment, scoped) => scoped.writeHypothesisStrength(path, strength))
      .editMap(this.path, map => {
        map.viewport = clone(viewport);
      })
      .commit({ deferRebuild: true, label: t("ui.hypothesis_strength") });
    this.history.push(entry);
    await this.mapWrite.refreshAfterSavedChange();
  }
  /** Sets a hypothesis's leaning: the note's frontmatter (plus a weak strength when a none must lift) and Map.md in one undoable step. */
  private async changeHypothesisLeaning(node: MapNode, leaning: HypothesisLeaning): Promise<void> {
    if (!this.map || !this.relationsEnabled() || !this.cardContext.isHypothesis(node.id)) return;
    const viewport = clone(this.map.viewport);
    const entry = await this.mapWrite
      .beginMapTransaction()
      .rewriteNote(node.path, (path, _attachment, scoped) => scoped.writeHypothesisLeaning(path, leaning))
      .editMap(this.path, map => {
        map.viewport = clone(viewport);
        // On an argument map the same step records the user's verdict; `aiVerdict` stays the runner's.
        const read = readArgumentMap(map);
        const entry = read.kind === "usable" ? read.data.hypotheses.find(item => item.id === node.id) : undefined;
        if (entry) entry.userVerdict = leaning;
      })
      .commit({ deferRebuild: true, label: t("ui.hypothesis_leaning") });
    this.history.push(entry);
    await this.mapWrite.refreshAfterSavedChange();
  }
  /** Sets a topic's type: the note's `topic-kind` and Map.md (viewport only) in one undoable step. Id, parent and relations are not touched. */
  private async changeTopicKind(node: MapNode, kind: TopicKind): Promise<void> {
    if (!this.map || !this.relationsEnabled() || this.cardContext.topicKindOf(node.id) === kind) return;
    const viewport = clone(this.map.viewport);
    const entry = await this.mapWrite
      .beginMapTransaction()
      .rewriteNote(node.path, (path, _attachment, scoped) => scoped.writeTopicKind(path, kind))
      .editMap(this.path, map => {
        map.viewport = clone(viewport);
      })
      .commit({ deferRebuild: true, label: t("ui.topic_type") });
    this.history.push(entry);
    await this.mapWrite.refreshAfterSavedChange();
  }
  /** Adds one relation A -> B in one undoable Map.md change; an illegal one (itself, a duplicate, a cycle for derivation or prerequisite) is refused. */
  private async addRelation(fromId: string, toId: string, kind: TopicRelationKind): Promise<void> {
    if (!this.map || !this.relationsEnabled()) return;
    // A refused link never enters mapChange, so it leaves no empty undo step (the check below re-runs on the map being edited).
    if (!relationAllowed(this.map.topicRelations ?? [], { kind, from: fromId, to: toId })) return;
    await this.mapWrite.mapChange(map => {
      if (!relationAllowed(map.topicRelations ?? [], { kind, from: fromId, to: toId })) return;
      setTopicRelations(map, [...(map.topicRelations ?? []), { kind, from: fromId, to: toId }]);
    }, false);
  }
  /** Removes one relation in one undoable Map.md change. */
  private async removeRelation(link: TopicRelation): Promise<void> {
    if (!this.map || !this.relationsEnabled()) return;
    await this.mapWrite.mapChange(map => {
      setTopicRelations(
        map,
        (map.topicRelations ?? []).filter(r => relationIdentity(r) !== relationIdentity(link))
      );
    }, false);
  }
  /** Rows for a card search: the cards `include` keeps, each with its title and the titles above it. */
  private cardSearchSources(
    include: (node: MapNode) => boolean,
    enabled?: (node: MapNode) => boolean
  ): CardSearchSource[] {
    const nodes = this.map?.nodes ?? [];
    const titleOf = (id: string): string =>
      this.notes.get(id)?.title ?? nodes.find(candidate => candidate.id === id)?.path ?? "";
    return nodes.filter(include).map(item => ({
      id: item.id,
      title: titleOf(item.id),
      trail: ancestorTrail(nodes, item.id, titleOf),
      enabled: enabled ? enabled(item) : true
    }));
  }
  /** Only a map the user may edit takes anchor relations: not AIM, not while picking topics (the same rule as the image itself). */
  private anchorRelationsEditable(): boolean {
    return this.relationsEnabled() && this.canvasItemEdits.canEditCanvasItems();
  }
  /** The relation editor dialog for `link` (the canvas line click and the panel pencil open it; see {@link RelationEditor}). */
  private openRelationEditor(link: TopicRelation, onChanged?: () => void, onClosed?: () => void): void {
    this.relationEditor.openRelationEditor(link, onChanged, onClosed);
  }
  /** The anchor relation editor dialog (see {@link RelationEditor}). */
  private openAnchorRelationEditor(
    ref: { imageId: string; anchorId: string; topicId: string },
    onChanged?: () => void,
    onClosed?: () => void
  ): void {
    this.relationEditor.openAnchorRelationEditor(ref, onChanged, onClosed);
  }
  /** One 18px swatch for a type: the card's own outline (TOPIC_KIND_SHAPES), stroked in the type's colour. */
  private kindSwatch(parent: HTMLElement, kind: TopicKind): void {
    const swatch = parent.createSpan({ cls: "vam-type-swatch" });
    swatch.setAttr("aria-hidden", "true");
    swatch.dataset.kind = kind;
    let drawn: SVGElement | undefined;
    const collector = {
      appendChild: (child: SVGElement) => {
        drawn = child;
        return child;
      }
    } as unknown as HTMLElement;
    let svg = renderShapeBackground(collector, kind) ?? drawn;
    if (!svg) {
      // A rounded or rectangular type draws no SVG on the card (its CSS frame is the shape); the swatch draws that frame.
      svg = createSvg("svg");
      svg.addClass("vam-kind-shape");
      svg.setAttribute("viewBox", "0 0 100 100");
      svg.setAttribute("preserveAspectRatio", "none");
      svg.setAttribute("aria-hidden", "true");
      const frame = createSvg("rect");
      frame.addClass("vam-kind-outline");
      for (const [name, value] of [
        ["x", "0"],
        ["y", "0"],
        ["width", "100"],
        ["height", "100"],
        ["rx", TOPIC_KIND_SHAPES[kind].shape === "rect" ? "10" : "30"],
        ["vector-effect", "non-scaling-stroke"]
      ])
        frame.setAttribute(name, value);
      svg.appendChild(frame);
    }
    swatch.insertBefore(svg, null);
  }
  /** Markers can be edited only on an ordinary editable map: not an AIM map or the select mode. */
  private markersEditable(node: MapNode): boolean {
    return this.relationsEnabled() && !this.selection.state.multiSelectMode;
  }
  /** The marker toggles of the topic panel: one `aria-pressed` button per marker (done, warning, star), any number on. */
  private renderMarkerSection(panel: HTMLElement, node: MapNode): void {
    if (!this.markersEditable(node)) return;
    const section = panel.createDiv("vam-inspector-section vam-marker-section");
    section.createEl("strong", { text: t("ui.topic_markers"), cls: "vam-topic-tree-heading vam-section-heading" });
    const group = section.createDiv("vam-topic-markers");
    group.setAttr("role", "group");
    group.setAttr("aria-label", t("ui.topic_markers"));
    const paint = (focusId?: TopicMarker): void => {
      group.empty();
      const active = this.markersOf(node.id);
      const box = group.createDiv("vam-choice-group vam-topic-marker-group is-multi");
      for (const id of TOPIC_MARKERS) {
        const choice = this.button(box, t(markerLabelKey(id)), () => {
          this.enqueue(async () => {
            await this.changeTopicMarker(node, id);
            paint(id);
          });
        });
        choice.createSpan({ cls: "vam-marker", text: markerSymbol(id), attr: { "aria-hidden": "true" } });
        choice.dataset.marker = id;
        const on = active.includes(id);
        choice.setAttr("aria-pressed", String(on));
        if (on) choice.addClass("is-pressed");
        // Repainting replaced the button; keep the keyboard focus on the one just toggled.
        if (id === focusId) choice.focus();
      }
    };
    paint();
  }
  /** The directions this branch may take of its own: those the parse keeps (never the one opposite its parent's). */
  private branchLayoutChoices(node: MapNode): BranchDirection[] {
    const map = this.map;
    if (!map || this.argumentLive(map) || !node.parentId) return [];
    const mapDirection = layoutOf(map).direction;
    if (!allowsBranchLayout(mapDirection)) return [];
    // Offer only what `cleanBranchLayouts` keeps: a value it would delete on parse must never be written.
    return BRANCH_DIRECTIONS.filter(direction => {
      const trial = clone(map.nodes);
      const target = trial.find(item => item.id === node.id);
      if (!target) return false;
      target.layout = { direction };
      cleanBranchLayouts(trial, mapDirection);
      return !!target.layout;
    });
  }
  /** One undo step: sets or clears this branch's own arrangement (null follows the map), then re-arranges. */
  private async changeBranchLayout(node: MapNode, direction: BranchDirection | null): Promise<void> {
    if (!this.map || this.argumentLive()) return;
    const latest = this.map.nodes.find(item => item.id === node.id);
    if (!latest) return;
    if (direction && !this.branchLayoutChoices(latest).includes(direction)) return;
    if ((branchDirectionOf(latest) ?? null) === direction) return;
    await this.mapWrite.mapChange(map => {
      const current = map.nodes.find(item => item.id === node.id);
      if (!current) return;
      if (direction) current.layout = { direction };
      else delete current.layout;
      cleanBranchLayouts(map.nodes, layoutOf(map).direction);
      this.mapLayout.arrangeAll(map);
    }, false);
  }
  /** Inspector section: how the branch under this topic is arranged (D9). Absent for a root and for radial, timeline and fishbone maps. */
  private renderBranchLayoutSection(panel: HTMLElement, node: MapNode): void {
    const choices = this.branchLayoutChoices(node);
    if (!choices.length) return;
    const section = panel.createDiv("vam-inspector-section vam-branch-layout-section");
    section.createEl("strong", { text: t("ui.branch_layout"), cls: "vam-topic-tree-heading vam-section-heading" });
    const group = section.createDiv("vam-branch-layout vam-choice-group");
    group.setAttr("role", "group");
    group.setAttr("aria-label", t("ui.branch_layout"));
    // Choosing re-reads the topic and repaints the group, as the colour menu does, so the panel need not be reopened.
    const paint = (focusDirection?: BranchDirection | null): void => {
      group.empty();
      const latest = this.map?.nodes.find(item => item.id === node.id) ?? node;
      const current = branchDirectionOf(latest) ?? null;
      const options: { direction: BranchDirection | null; label: string }[] = [
        { direction: null, label: t("ui.branch_layout_follow") },
        ...this.branchLayoutChoices(latest).map(direction => ({ direction, label: t(BRANCH_LABEL[direction]) }))
      ];
      for (const option of options) {
        const choice = this.button(group, option.label, () =>
          this.enqueue(async () => {
            await this.changeBranchLayout(node, option.direction);
            paint(option.direction);
          })
        );
        const on = option.direction === current;
        choice.setAttr("aria-pressed", String(on));
        if (on) choice.addClass("is-pressed");
        if (focusDirection !== undefined && option.direction === focusDirection) choice.focus();
      }
    };
    paint();
  }
  /** The valid http(s) links of a topic, re-checked on every read (the note may have been edited by hand). */
  private linksOf(id: string): string[] {
    return readTopicLinks({ "topic-links": this.notes.get(id)?.links });
  }
  /** The only way a topic link is opened: validated again, then handed to the system browser without opener or referrer. */
  private openTopicLink(href: string): boolean {
    const clean = normalizeTopicLink(href);
    if (!clean) {
      new Notice(t("ui.topic_link_blocked"));
      return false;
    }
    window.open(clean, "_blank", "noopener,noreferrer");
    return true;
  }
  private linkHost(href: string): string {
    try {
      return new URL(href).host || href;
    } catch {
      return href;
    }
  }
  /** Draws the link button in the card's toolbar: `↗` (with the count when several); its aria-label lists the hosts. */
  private paintCardLinks(card: HTMLElement, tools: HTMLElement, id: string): void {
    const old = cardLinkButtons.get(card);
    cardLinkButtons.delete(card);
    const links = this.linksOf(id);
    if (!links.length) {
      old?.remove();
      return;
    }
    const hosts = links.map(href => this.linkHost(href)).join(t("ui.list_separator"));
    const button = toolsMeta(tools).createEl("button", {
      cls: "vam-card-links",
      text: links.length > 1 ? `↗${links.length}` : "↗"
    });
    button.type = "button";
    // Same rule as the card's other tools (focusin/focusout): in the tab order only while the card has focus.
    button.tabIndex = card.matches(":focus-within") ? 0 : -1;
    button.setAttr("aria-label", t("ui.topic_links_aria_0", hosts));
    button.setAttr("title", hosts);
    // A press on the button is not a card gesture: no selection, no drag, no hover preview.
    button.addEventListener("pointerdown", event => event.stopPropagation());
    button.addEventListener("dblclick", event => event.stopPropagation());
    button.addEventListener("click", event => {
      event.stopPropagation();
      event.preventDefault();
      const current = this.linksOf(id);
      if (current.length === 1) this.openTopicLink(current[0]);
      else if (current.length) this.showTopicLinkMenu(button, current);
    });
    if (old) old.replaceWith(button);
    else toolsMeta(tools).insertBefore(button, toolsMeta(tools).firstChild);
    cardLinkButtons.set(card, button);
  }
  /** A small menu of the topic's links (one item per host); arrow keys move, Enter opens, Escape closes and returns focus. */
  private showTopicLinkMenu(trigger: HTMLElement, links: string[]): void {
    this.closeTopicLinkMenu();
    const menu = this.contentEl.createDiv("vam-topic-link-menu");
    menu.setAttr("role", "menu");
    menu.setAttr("aria-label", t("ui.topic_links"));
    const items = links.map(href => {
      const item = menu.createEl("button", { text: this.linkHost(href), cls: "vam-topic-link-item" });
      item.type = "button";
      item.setAttr("role", "menuitem");
      item.setAttr("title", href);
      item.setAttr("aria-label", t("ui.topic_link_open_0", this.linkHost(href)));
      item.addEventListener("click", event => {
        event.stopPropagation();
        this.closeTopicLinkMenu(false);
        this.openTopicLink(href);
      });
      return item;
    });
    const box = this.contentEl.getBoundingClientRect(),
      at = trigger.getBoundingClientRect();
    menu.style.left = `${Math.max(0, at.left - box.left)}px`;
    menu.style.top = `${Math.max(0, at.bottom - box.top + 2)}px`;
    menu.addEventListener("keydown", event => {
      const index = items.indexOf(event.target as HTMLButtonElement);
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        this.closeTopicLinkMenu(true);
      } else if (event.key === "ArrowDown" || event.key === "ArrowUp") {
        event.preventDefault();
        event.stopPropagation();
        items[(index + (event.key === "ArrowDown" ? 1 : -1) + items.length) % items.length].focus();
      } else if (event.key === "Tab") this.closeTopicLinkMenu(true);
      else event.stopPropagation();
    });
    const doc = this.contentEl.ownerDocument;
    const outside = (event: Event): void => {
      if (!menu.contains(event.target as Node) && event.target !== trigger) this.closeTopicLinkMenu(false);
    };
    doc.addEventListener("pointerdown", outside, true);
    this.topicLinkMenu = { menu, trigger, cleanup: () => doc.removeEventListener("pointerdown", outside, true) };
    items[0]?.focus();
    // After a pointer click the app blurs the clicked button once the event finishes; take focus back once it has.
    window.setTimeout(() => {
      if (this.topicLinkMenu?.menu === menu && !menu.contains(doc.activeElement)) items[0]?.focus();
    }, 0);
  }
  private closeTopicLinkMenu(restoreFocus = false): void {
    const open = this.topicLinkMenu;
    if (!open) return;
    this.topicLinkMenu = null;
    open.cleanup();
    open.menu.remove();
    if (restoreFocus) open.trigger.focus();
  }
  /** The topic panel's link section: every link can be opened; adding and removing need an editable map. */
  private renderLinkSection(panel: HTMLElement, node: MapNode): void {
    const editable = this.markersEditable(node);
    if (!editable && !this.linksOf(node.id).length) return;
    const section = panel.createDiv("vam-inspector-section vam-link-section");
    section.createEl("strong", { text: t("ui.topic_links"), cls: "vam-topic-tree-heading vam-section-heading" });
    const status = section.createDiv({ cls: "vam-hint vam-topic-link-status" });
    status.setAttr("role", "status");
    status.setAttr("aria-live", "polite");
    const list = section.createEl("ul", { cls: "vam-topic-link-list" });
    const say = (text: string): void => {
      status.setText(text);
    };
    const paint = (focus?: "input" | number): void => {
      list.empty();
      this.linksOf(node.id).forEach((href, index) => {
        const row = list.createEl("li", { cls: "vam-topic-link-row" });
        const open = row.createEl("button", { text: href, cls: "vam-topic-link-open" });
        open.type = "button";
        open.setAttr("title", t("ui.topic_link_open"));
        open.setAttr("aria-label", t("ui.topic_link_open_0", this.linkHost(href)));
        open.addEventListener("click", () => this.openTopicLink(href));
        if (editable) {
          const remove = row.createEl("button", { text: "×", cls: "vam-topic-link-remove" });
          remove.type = "button";
          remove.setAttr("aria-label", t("ui.topic_link_remove_0", this.linkHost(href)));
          remove.addEventListener("click", () =>
            this.enqueue(async () => {
              const result = await this.changeTopicLinks(node, { remove: { href } });
              if (result?.ok) say(t("ui.topic_link_removed"));
              paint(Math.min(index, this.linksOf(node.id).length - 1));
            })
          );
        }
      });
      if (focus === "input") input?.focus();
      else if (typeof focus === "number" && focus >= 0)
        list.querySelectorAll<HTMLElement>(".vam-topic-link-open")[focus]?.focus();
      else if (typeof focus === "number") input?.focus();
    };
    let input: HTMLInputElement | null = null;
    if (editable) {
      const form = section.createDiv("vam-topic-link-form");
      const field = form.createEl("input", { cls: "vam-topic-link-input" });
      input = field;
      field.type = "text";
      field.setAttr("aria-label", t("ui.topic_link_input_label"));
      field.setAttr("placeholder", t("ui.topic_link_input_placeholder"));
      field.setAttr("maxlength", "2048");
      field.setAttr("inputmode", "url");
      const submit = (): void => {
        const value = field.value;
        this.enqueue(async () => {
          const result = await this.changeTopicLinks(node, { add: value });
          if (!result) say(t("ui.topic_link_readonly"));
          else if (result.ok) {
            field.value = "";
            say(t("ui.topic_link_added"));
          } else
            say(
              result.reason === "invalid"
                ? t("ui.topic_link_invalid")
                : result.reason === "duplicate"
                  ? t("ui.topic_link_duplicate")
                  : t("ui.topic_link_too_many_0", String(TOPIC_LINKS_MAX))
            );
          paint("input");
        });
      };
      const add = this.button(form, t("ui.topic_link_add"), submit);
      add.type = "button";
      field.addEventListener("keydown", event => {
        event.stopPropagation();
        if (event.key === "Enter" && !event.isComposing) {
          event.preventDefault();
          submit();
        }
      });
    } else say(t("ui.topic_link_readonly"));
    paint();
  }
  /** Adds or removes one link: the note's `topic-links` and Map.md (viewport only) in one undoable step. Null when not editable. */
  private async changeTopicLinks(
    node: MapNode,
    change: { add: string } | { remove: { href: string } }
  ): Promise<AddTopicLinkResult | null> {
    if (!this.map || !this.markersEditable(node)) return null;
    const viewport = clone(this.map.viewport);
    let result: AddTopicLinkResult = { ok: true, next: [] };
    const entry = await this.mapWrite
      .beginMapTransaction()
      .rewriteNote(node.path, async (path, _attachment, scoped) => {
        result = await scoped.writeTopicLinks(path, change);
      })
      .editMap(this.path, map => {
        map.viewport = clone(viewport);
      })
      .commit({ deferRebuild: true, label: t("ui.topic_links") });
    // A refused write changed nothing, so there is nothing to undo.
    if (result.ok) this.history.push(entry);
    await this.mapWrite.refreshAfterSavedChange();
    return result;
  }
  /**
   * Locks or unlocks the topics for AI (`ai-locked`) in one undoable step: the notes and Map.md (viewport only).
   * Locking first stops the AI runs on them; their late results are fenced at write time. Not on AIM maps.
   */
  async setAiLock(nodes: readonly MapNode[], locked: boolean): Promise<void> {
    if (!this.map) return;
    // The flow's managed cards are locked by the flow itself; the user's switch never touches them.
    const targets = nodes.filter(
      node =>
        !this.cardContext.isArgumentCard(node.id) &&
        !!this.notes.get(node.id) &&
        (this.notes.get(node.id)?.aiLocked === true) !== locked
    );
    if (!targets.length) return;
    if (locked) for (const node of targets) this.cardRuns.stop(node.path);
    const viewport = clone(this.map.viewport);
    let transaction = this.mapWrite.beginMapTransaction();
    for (const target of targets)
      transaction = transaction.rewriteNote(target.path, (path, _attachment, scoped) =>
        scoped.writeAiLocked(path, locked)
      );
    const entry = await transaction
      .editMap(this.path, map => {
        map.viewport = clone(viewport);
      })
      .commit({ deferRebuild: true, label: t("ui.ai_lock") });
    this.history.push(entry);
    await this.mapWrite.refreshAfterSavedChange();
  }
  /** The AI lock switch of the topic panel: one `aria-pressed` button, pressed while the topic is locked. */
  /**
   * The AI lock of the card settings: a locked card says so in a pill beside the title (`heading`) with Unlock next to it;
   * an unlocked card offers Lock inside "More" (`panel`). An argument card is locked by the research flow: pill only.
   */
  private renderAiLockSection(panel: HTMLElement, node: MapNode, heading: HTMLElement): void {
    if (!this.map || this.selection.state.multiSelectMode) return;
    const pill = heading.createSpan({ cls: "vam-card-lock-pill", attr: { role: "status", "aria-live": "polite" } });
    if (this.cardContext.isArgumentCard(node.id)) {
      pill.createSpan({ text: t("ui.card_settings_locked_managed") });
      return;
    }
    const section = panel.createDiv("vam-inspector-section vam-ai-lock-section");
    // The metadata cache may lag behind the write, so the state after a click is tracked here.
    let locked = this.notes.get(node.id)?.aiLocked === true;
    const toggle = (): void => {
      this.enqueue(async () => {
        await this.setAiLock([node], !locked);
        locked = !locked;
        paint(true);
      });
    };
    const paint = (focus = false): void => {
      pill.empty();
      section.empty();
      pill.hidden = !locked;
      section.hidden = locked;
      if (locked) {
        pill.createSpan({ text: t("ui.card_settings_locked") });
        const unlock = pill.createEl("button", { text: t("ui.card_settings_unlock"), cls: "vam-card-lock-unlock" });
        unlock.type = "button";
        unlock.addEventListener("click", toggle);
        if (focus) unlock.focus();
        return;
      }
      section.createEl("strong", { text: t("ui.ai_lock"), cls: "vam-topic-tree-heading vam-section-heading" });
      const lock = this.button(section, t("ui.ai_lock_toggle"), toggle);
      lock.addClass("vam-card-lock-button");
      section.createEl("p", { cls: "vam-hint vam-ai-lock-hint", text: t("ui.ai_lock_hint") });
      if (focus) lock.focus();
    };
    paint();
  }
  /**
   * A locked card shows a lock button in its header (a click unlocks) and says "locked" in its accessible name. Safe to
   * call again on the same card: the old button goes first.
   */
  private paintAiLock(card: HTMLElement, header: HTMLElement, node: MapNode): void {
    const old = cardAiLockButtons.get(card);
    if (old) {
      old.remove();
      cardAiLockButtons.delete(card);
      delete card.dataset.aiLocked;
    }
    const managed = this.cardContext.isArgumentCard(node.id);
    const locked = managed || this.notes.get(node.id)?.aiLocked === true;
    // An AI card carries the lock button always (shown on hover or focus); any other card only while it is locked.
    const aiCard = !aiCardsHidden() && !managed && isAiCard(this.notes.get(node.id));
    if (!this.map || (!locked && !aiCard)) return;
    if (locked) card.dataset.aiLocked = "true";
    const button = header.createEl("button", { cls: `vam-card-ai-lock${locked ? "" : " is-hover-only"}` });
    cardAiLockButtons.set(card, button);
    button.type = "button";
    setIcon(button, "lock");
    // Locked says so in words next to the icon, never by a dimmed card alone (V3.3 P1.2).
    if (locked) button.createSpan({ cls: "vam-card-ai-lock-label", text: t("ui.card_state_locked") });
    button.tabIndex = -1;
    if (managed) {
      // The argument flow owns this card: always locked, and the button offers nothing to unlock.
      button.disabled = true;
      button.setAttr("aria-disabled", "true");
      button.setAttr("aria-pressed", "true");
      button.setAttr("aria-label", t("ui.ai_lock_state_managed"));
      button.setAttr("title", t("ui.ai_lock_state_managed"));
    } else {
      const name = t(locked ? "ui.ai_unlock_card" : "ui.ai_lock_card");
      button.setAttr("aria-label", name);
      button.setAttr("title", name);
      button.setAttr("aria-pressed", String(locked));
    }
    button.addEventListener("pointerdown", event => event.stopPropagation());
    button.addEventListener("dblclick", event => event.stopPropagation());
    button.addEventListener("click", event => {
      event.stopPropagation();
      event.preventDefault();
      this.enqueue(() => this.setAiLock([node], !locked));
    });
    const named = cardLabels.get(card)?.textContent;
    if (locked && named && !named.includes(t("ui.ai_locked_state")))
      this.labelCard(card, t("ui.topic_card_label_0_1", named, t("ui.ai_locked_state")));
  }
  /** Toggles one marker: the note's `topic-markers` and Map.md (viewport only) in one undoable step. */
  private async changeTopicMarker(node: MapNode, id: TopicMarker): Promise<void> {
    if (!this.map || !this.markersEditable(node)) return;
    const viewport = clone(this.map.viewport);
    const entry = await this.mapWrite
      .beginMapTransaction()
      .rewriteNote(node.path, (path, _attachment, scoped) => scoped.writeTopicMarkers(path, id))
      .editMap(this.path, map => {
        map.viewport = clone(viewport);
      })
      .commit({ deferRebuild: true, label: t("ui.topic_markers") });
    this.history.push(entry);
    await this.mapWrite.refreshAfterSavedChange();
  }
  /** The card cover switch of the topic panel: one `aria-pressed` button, pressed while the cover is turned off. */
  private renderCoverSection(panel: HTMLElement, node: MapNode): void {
    if (!this.markersEditable(node)) return;
    const section = panel.createDiv("vam-inspector-section vam-cover-section");
    section.createEl("strong", {
      text: t("ui.card_settings_cover"),
      cls: "vam-topic-tree-heading vam-section-heading"
    });
    const group = section.createDiv("vam-topic-markers vam-choice-group");
    group.setAttr("role", "group");
    group.setAttr("aria-label", t("ui.card_settings_cover"));
    // The metadata cache may lag behind the write, so the state after a click is tracked here.
    let off = this.topicCoverOff(node);
    const paint = (focus = false): void => {
      group.empty();
      const choice = this.button(group, t("ui.topic_cover_off"), () => {
        this.enqueue(async () => {
          if (await this.changeTopicCover(node)) off = !off;
          paint(true);
        });
      });
      choice.setAttr("aria-pressed", String(off));
      if (off) choice.addClass("is-pressed");
      if (focus) choice.focus();
    };
    paint();
  }
  /**
   * Sets (or, with null, clears) the topic colour of one topic, or of the topic and all its descendants (folded ones too),
   * in one undoable step. Only the notes whose colour really changes are written; Map.md changes only its viewport. A
   * child never inherits: a branch is just several writes in the same transaction.
   */
  private async changeTopicColor(node: MapNode, color: TopicColor | null, branch = false): Promise<void> {
    if (!this.map || !this.markersEditable(node)) return;
    await this.recolorTopics(branch ? branchNoteIds(this.map.nodes, node.id) : [node.id], color);
  }
  /**
   * The one colour write of changeTopicColor and changeSelectionColor (their callers check the gates): only the notes whose
   * colour really changes get topic-color, in one undoable map transaction; Map.md changes only its viewport.
   */
  private async recolorTopics(ids: readonly string[], color: TopicColor | null): Promise<void> {
    if (!this.map) return;
    const targets = ids
      .map(id => this.map!.nodes.find(item => item.id === id))
      .filter((item): item is MapNode => !!item && !!this.notes.get(item.id))
      .filter(item => (TOPIC_COLORS.find(id => id === this.notes.get(item.id)?.color) ?? null) !== color);
    if (!targets.length) return;
    const viewport = clone(this.map.viewport);
    let transaction = this.mapWrite.beginMapTransaction();
    for (const target of targets)
      transaction = transaction.rewriteNote(target.path, (path, _attachment, scoped) =>
        scoped.writeTopicColor(path, color)
      );
    const entry = await transaction
      .editMap(this.path, map => {
        map.viewport = clone(viewport);
      })
      .commit({ deferRebuild: true, label: t("ui.topic_color") });
    this.history.push(entry);
    await this.mapWrite.refreshAfterSavedChange();
  }
  /** The styles a topic note shows now (whitelisted tokens only). */
  private styleOf(id: string): TopicStyle[] {
    return TOPIC_STYLES.filter(style => this.notes.get(id)?.style?.includes(style));
  }
  /**
   * Sets the whitelisted styles of one topic, or of the topic and all its descendants (folded ones too), in one undoable
   * step. Only the notes whose styles really change are written (unknown frontmatter values stay); Map.md changes only
   * its viewport. A child never inherits.
   */
  private async changeTopicStyle(node: MapNode, styles: readonly TopicStyle[], branch = false): Promise<void> {
    if (!this.map || !this.markersEditable(node)) return;
    const wanted = readTopicStyle({ "topic-style": styles });
    const ids = branch ? branchNoteIds(this.map.nodes, node.id) : [node.id];
    const targets = ids
      .map(id => this.map!.nodes.find(item => item.id === id))
      .filter((item): item is MapNode => !!item && !!this.notes.get(item.id))
      .filter(item => this.styleOf(item.id).join() !== wanted.join());
    if (!targets.length) return;
    const viewport = clone(this.map.viewport);
    let transaction = this.mapWrite.beginMapTransaction();
    for (const target of targets)
      transaction = transaction.rewriteNote(target.path, (path, _attachment, scoped) =>
        scoped.writeTopicStyle(path, { set: wanted })
      );
    const entry = await transaction
      .editMap(this.path, map => {
        map.viewport = clone(viewport);
      })
      .commit({ deferRebuild: true, label: t("ui.topic_style") });
    this.history.push(entry);
    await this.mapWrite.refreshAfterSavedChange();
  }
  /**
   * The six-type switch, a hypothesis's leaning and strength, and the relations that start or end at this topic. `part`
   * "strength" draws only the leaning and strength (nothing for another type), "type" everything else; `onKind` runs
   * after the type changed. Returns the repaint.
   */
  private renderHypothesisSection(
    panel: HTMLElement,
    node: MapNode,
    close?: () => void,
    part: "all" | "strength" | "type" | "relations" = "all",
    onKind?: () => void
  ): (() => void) | undefined {
    if (!this.relationsEnabled()) return;
    const section = panel.createDiv(
      part === "relations"
        ? "vam-inspector-section vam-relations-section"
        : "vam-inspector-section vam-hypothesis-section"
    );
    // Card settings fold the relations away, closed, behind "Relations (N)".
    const fold = part === "relations" ? this.renderDisclosure(section, "") : null;
    const body = (fold?.body ?? section).createDiv("vam-hypothesis-body");
    const relationFocus: RelationListFocus = { editByPair: new Map(), anchorEdit: new Map(), addControl: null };
    const paint = (
      focusStrength = false,
      focusKind = false,
      focusAdd = false,
      focusLeaning?: HypothesisLeaning
    ): void => {
      body.empty();
      const currentKind = this.cardContext.topicKindOf(node.id);
      section.hidden = part === "strength" && currentKind !== "hypothesis";
      if (fold) {
        const count =
          (this.map?.topicRelations ?? []).filter(r => r.from === node.id || r.to === node.id).length +
          anchorRelationsForTopic(this.map?.canvasItems ?? [], node.id).length;
        fold.toggle.setText(t("ui.relations_count_0", String(count)));
      }
      if (part === "all" || part === "type") {
        body.createEl("strong", { text: t("ui.topic_type"), cls: "vam-topic-tree-heading vam-section-heading" });
        const kinds = body.createDiv("vam-topic-kinds vam-choice-group");
        kinds.setAttr("role", "group");
        kinds.setAttr("aria-label", t("ui.topic_type"));
        for (const option of KIND_PICKER_ORDER) {
          const choice = this.button(kinds, t(TOPIC_KIND_SHAPES[option].labelKey), () => {
            if (option === currentKind) return;
            this.enqueue(async () => {
              await this.changeTopicKind(node, option);
              paint(false, true);
              onKind?.();
            });
          });
          this.kindSwatch(choice, option);
          choice.setAttr("aria-pressed", String(option === currentKind));
          if (option === currentKind) {
            choice.addClass("is-pressed");
            // Repainting replaced the pressed button; keep the keyboard focus on the one now pressed.
            if (focusKind) choice.focus();
          }
        }
      }
      if (currentKind === "hypothesis" && (part === "all" || part === "strength")) {
        const current = this.notes.get(node.id)?.hypothesisStrength ?? "none",
          currentLeaning = this.argumentVerdictOf(node.id) ?? this.notes.get(node.id)?.hypothesisLeaning ?? "undecided";
        body.createEl("strong", {
          text: t("ui.hypothesis_leaning"),
          cls: "vam-topic-tree-heading vam-section-heading"
        });
        const leanings = body.createDiv("vam-hypothesis-leanings vam-choice-group");
        leanings.setAttr("role", "group");
        leanings.setAttr("aria-label", t("ui.hypothesis_leaning"));
        for (const option of HYPOTHESIS_LEANINGS) {
          const choice = this.button(leanings, t(LEANING_LABEL[option]), () => {
            if (option === currentLeaning) return;
            this.enqueue(async () => {
              await this.changeHypothesisLeaning(node, option);
              paint(false, false, false, option);
            });
          });
          choice.setAttr("aria-pressed", String(option === currentLeaning));
          if (option === currentLeaning) {
            choice.addClass("is-pressed");
            // Repainting replaced the pressed button; keep the keyboard focus on the one now pressed.
            if (focusLeaning === option) choice.focus();
          }
        }
        body.createEl("strong", {
          text: t("ui.hypothesis_strength"),
          cls: "vam-topic-tree-heading vam-section-heading"
        });
        const group = body.createDiv("vam-hypothesis-strengths vam-choice-group");
        group.setAttr("role", "group");
        group.setAttr("aria-label", t("ui.hypothesis_strength"));
        for (const option of HYPOTHESIS_STRENGTHS) {
          // With a leaning, strength is at least weak: "none" stays visible but disabled, with the reason.
          const blocked = option === "none" && currentLeaning !== "undecided";
          const choice = this.button(group, t(STRENGTH_LABEL[option]), () => {
            if (blocked || option === current) return;
            this.enqueue(async () => {
              await this.changeHypothesisStrength(node, option);
              paint(true);
            });
          });
          choice.setAttr("aria-pressed", String(option === current));
          if (blocked) {
            choice.setAttr("aria-disabled", "true");
            choice.addClass("is-disabled");
            choice.setAttr("aria-description", t("ui.hypothesis_none_disabled"));
            choice.setAttr("title", t("ui.hypothesis_none_disabled"));
          }
          if (option === current) {
            choice.addClass("is-pressed");
            // Repainting replaced the pressed button; keep the keyboard focus on the one now pressed.
            if (focusStrength) choice.focus();
          }
        }
      }
      if (part === "all" || part === "relations")
        this.relationEditor.renderList(
          body,
          node,
          relationFocus,
          () => paint(),
          () => paint(false, false, true),
          focusAdd,
          close
        );
    };
    paint();
    return () => paint();
  }
  /**
   * `focus` false leaves the camera to the caller (a batch frames the whole branch once it is laid out).
   * `keyboardFocus` also hands DOM focus to the new card; only the name dialog's save asks for it, because other
   * callers (the structure review dialog stays open) must not pull focus out from under their own UI.
   */
  private async addNode(...args: Parameters<VisualAgentMapView["createNode"]>): Promise<void> {
    const [, suggestedTitle, , focus = true] = args;
    const release = suggestedTitle === undefined && focus && !this.inlineName ? this.holdEarlyNameKeys() : null;
    try {
      await this.createNode(...args);
    } finally {
      release?.();
    }
  }
  /**
   * Until the new topic's name field is built, typed characters (and Backspace) are held for it instead of reaching the
   * canvas; Enter or Esc is kept and applied once the add has landed. Composing keys, shortcuts and keys typed into another
   * field pass through. Returns the release, which also applies a held Enter or Esc.
   */
  private holdEarlyNameKeys(): (() => void) | null {
    const win = this.contentEl.win as Window | undefined;
    if (!win) return null;
    const early: { text: string; end: "save" | "cancel" | null } = { text: "", end: null };
    this.earlyName = early;
    const hold = (event: KeyboardEvent): void => {
      if (this.earlyName !== early || early.end || event.isComposing || event.ctrlKey || event.metaKey || event.altKey)
        return;
      if ((event.target as Element | null)?.closest?.("input, textarea, select, [contenteditable=true]")) return;
      if (event.key === "Enter") early.end = "save";
      else if (event.key === "Escape") early.end = "cancel";
      else if (event.key === "Backspace") early.text = [...early.text].slice(0, -1).join("");
      else if ([...event.key].length === 1) early.text += event.key;
      else return;
      event.preventDefault();
      event.stopPropagation();
    };
    win.addEventListener("keydown", hold, true);
    return () => {
      win.removeEventListener("keydown", hold, true);
      if (this.earlyName === early) this.earlyName = null;
      if (early.end && this.inlineName?.created && this.inlineName.createdStep)
        this.finishInlineName?.(early.end === "save");
    };
  }
  /** Makes a topic card (see `addNode`); returns it as placed, or undefined when none was made. */
  private async createNode(
    parentNode: MapNode | null,
    suggestedTitle?: string,
    rebuildDerivedData = true,
    focus = true,
    kind: TopicKind = "topic",
    keyboardFocus = false,
    hypothesisStart: { leaning?: HypothesisLeaning; strength?: HypothesisStrength } = {},
    /** The text block (on `parentNode`) the new topic follows: it is laid out after the block and drawn with its line from it. */
    afterTextId?: string,
    livingConfig?: {
      prompt: string;
      current: () => boolean;
      allowSource?: (path: string) => boolean;
      onSaved: (saved: LivingConfigSave) => void;
    },
    /** A titled card's finished summary: it is part of the note when the note is made (never a second write). */
    start: {
      summary?: string;
      /** A final question's brief (the note's prompt), written in the same creation. */
      prompt?: string;
      /** True once the reply this card belongs to gave up: the write goes no further. */ refused?: () => boolean;
    } = {}
  ): Promise<MapNode | undefined> {
    if (!this.map || (livingConfig && !livingConfig.current())) return undefined;
    const creationMapPath = this.path;
    const creationMapId = this.map.id;
    const typed = kind !== "topic" && this.relationsEnabled();
    // Saved coordinates come from the node in the map, not from the caller's copy.
    const parent = (parentNode && this.map.nodes.find(item => item.id === parentNode.id)) || parentNode;
    // No name given (the "+", the toolbar, the keys): the card appears with a default name and its title opens for typing.
    const interactive = suggestedTitle === undefined;
    // One resolution: a manual ancestor's model is inherited, otherwise the current model.
    // A card given its title has no note until the map transaction that lists it makes one; one named in its field (and a
    // Living card, which is configured first) is a note at once.
    const deferred = !livingConfig && !interactive;
    // A card still waiting for its note has no file to resolve from: the model comes from its nearest card that has one.
    const waiting = new Set(this.session.staging?.cards.map(card => card.node.path));
    let modelParent = parent;
    while (modelParent && waiting.has(modelParent.path)) {
      const above: string | null = modelParent.parentId;
      modelParent = (above && this.map.nodes.find(item => item.id === above)) || null;
    }
    // The cards of one staged reply under the same parent settle the same model: read the parent note once for the reply.
    let model: string;
    if (!modelParent) model = this.plugin.currentModelChoice().model;
    else if (this.session.staging?.on && this.session.staging.models.has(modelParent.path))
      model = this.session.staging.models.get(modelParent.path)!;
    else {
      model = (await this.plugin.repo.resolveTopicModel(modelParent.path, this.map ?? undefined)).model;
      this.session.staging?.models.set(modelParent.path, model);
    }
    if (livingConfig && !livingConfig.current()) return undefined;
    if (!isManagedMapPath(this.plugin.settings, this.path)) {
      new Notice(t("ui.legacy_map_view_only"));
      return undefined;
    }
    const defaultName = uniqueDefaultName(
      t("ui.new_topic"),
      this.map.nodes.map(item => this.notes.get(item.id)?.title ?? "")
    );
    const title = sanitizeGeneratedTitle(suggestedTitle?.trim() ?? "").trim() || defaultName;
    const modelSource: ModelSource = parent ? "inherited" : "workspace";
    // A new topic starts in Research mode: the web is available and the AI decides whether to search (no web choice in the UI).
    const initial: NewNoteInitial = {
      researchMode: "research",
      ...(typed ? { topicKind: kind } : {}),
      ...(typed && kind === "hypothesis"
        ? {
            ...(hypothesisStart.leaning ? { hypothesisLeaning: hypothesisStart.leaning } : {}),
            ...(hypothesisStart.strength ? { hypothesisStrength: hypothesisStart.strength } : {})
          }
        : {}),
      ...(deferred && (start.summary || start.prompt)
        ? {
            complete: {
              patch: {
                ...(start.summary ? { summary: start.summary } : {}),
                ...(start.prompt ? { prompt: start.prompt } : {})
              }
            }
          }
        : {})
    };
    let node: MapNode;
    let preview: string | undefined;
    if (deferred) {
      const shown = this.plugin.repo.previewNote(title, model, this.map, this.path, modelSource, initial, waiting);
      node = shown.node;
      preview = shown.content;
    } else node = await this.plugin.repo.createNote(title, model, this.map, this.path, modelSource, initial);
    // The child is inherited: its reasoning is resolved at read time (manual ancestor, else current), never written.
    node.parentId = parent?.id ?? null;
    // Provisional spot; the real one is laid out against measured card heights inside the history entry below.
    node.x = parent ? parent.x + 340 : 80;
    node.y = parent?.y ?? 80;
    const repo = this.plugin.repo;
    let provisionalFile: TFile | undefined;
    let provisionalText: string | undefined;
    let configured: LivingConfigSave | undefined;
    let configurationGraph: string | undefined;
    const previousSelection = this.selection.state.selected;
    const graph = (map: MapDocument): string =>
      JSON.stringify(map.nodes.map(item => [item.id, item.path, item.parentId]));
    try {
      if (livingConfig) {
        // Configure the new note before publishing its card. The ordinary creation
        // transaction then owns one history entry; redo restores the configured note.
        provisionalFile = repo.file(node.path);
        provisionalText = await this.app.vault.read(provisionalFile);
        if (!livingConfig.current()) throw new Error("changed-target");
        const disk = await repo.readMap(creationMapPath);
        if (disk.id !== creationMapId || (parent && !disk.nodes.some(item => item.id === parent.id)))
          throw new Error("changed-target-identity");
        configurationGraph = graph(disk);
        configured = await saveLivingConfig(
          this.app,
          repo,
          { ...disk, nodes: [...disk.nodes, node] },
          node.id,
          livingConfig.prompt,
          undefined,
          undefined,
          livingConfig.current,
          livingConfig.allowSource
        );
        provisionalText = configured.after;
        if (!livingConfig.current()) throw new Error("changed-target");
      }
      if (!this.map) throw new Error("changed-target");
      const shownMap = { ...this.map, nodes: [...this.map.nodes, node] };
      const preparedNote =
        preview !== undefined
          ? await repo.noteFromContent(node.path, preview, shownMap)
          : await repo.readNote(node.path, shownMap);
      if (livingConfig && !livingConfig.current()) throw new Error("changed-target");
      this.notes.set(node.id, preparedNote);
      // A batch card (focus false) leaves the selection to its caller.
      if (focus) this.selection.setSelected(node.id);
      // Set before the repaint that shows the card, so the card is drawn with its title field.
      if (interactive && focus && !this.inlineName)
        this.inlineName = {
          target: "card",
          id: node.id,
          draft: this.notes.get(node.id)?.title ?? defaultName,
          fresh: true,
          created: true
        };
      if (start.refused?.()) {
        this.notes.delete(node.id);
        throw new Error("batch-timeout");
      }
      await this.mapWrite.mapChangeSnapshots(
        map => {
          if (livingConfig && (map.id !== creationMapId || graph(map) !== configurationGraph))
            throw new Error("changed-target-identity");
          const owner = parent ? map.nodes.find(n => n.id === parent.id) : undefined;
          // The parent is gone from the map being written (another write took it): the card would not read back.
          if (parent && !owner) throw new Error("changed-target");
          map.nodes.push(node);
          // Only a block that hangs on this very topic can be followed; anything else adds an ordinary child.
          const follows =
            owner && afterTextId
              ? treeTextNodes(
                  map.canvasItems ?? [],
                  map.nodes.map(n => n.id)
                ).attached.find(text => text.id === afterTextId && text.parentId === owner.id)
              : undefined;
          if (follows) node.afterTextId = follows.id;
          else delete node.afterTextId;
          if (owner) {
            owner.collapsed = false;
            // A new sibling goes after the existing ones (not into a gap above them); collisions are then resolved from there.
            // A topic after a block is only a sibling of the other topics after it; the layout puts it after the block.
            const siblings = map.nodes.filter(
              n => n.parentId === owner.id && n.id !== node.id && n.afterTextId === node.afterTextId
            );
            const minTop = siblings.length
              ? Math.max(...siblings.map(n => n.y + (this.mapLayout.cardHeightOf(n.id) ?? DEFAULT_CARD_HEIGHT))) +
                LAYOUT_GAP
              : undefined;
            // Grown from the block itself, so the block and the topics already after it stay where they are.
            this.mapLayout.arrangeBranch(
              map,
              node.afterTextId ? node.afterTextId : owner.id,
              new Set([node.id]),
              minTop,
              undefined,
              !focus
            );
          } else if (!parent) {
            const roots = map.nodes.filter(n => n.id !== node.id && !n.parentId);
            if (roots.length)
              node.y =
                Math.max(...roots.map(n => n.y + (this.mapLayout.cardHeightOf(n.id) ?? DEFAULT_CARD_HEIGHT))) +
                LAYOUT_GAP;
          }
        },
        livingConfig ? false : rebuildDerivedData,
        deferred ? [] : [node.path],
        undefined,
        livingConfig?.current,
        deferred ? [{ node, title, model, modelSource, initial }] : []
      );
      if (livingConfig && configured) {
        livingConfig.onSaved(configured);
        // Derived data is recoverable and is not part of the authoritative commit.
        try {
          if (rebuildDerivedData) await this.plugin.rebuildDerivedData();
          if (livingConfig.current()) await this.mapWrite.refreshAfterSavedChange();
        } catch {
          if (livingConfig.current()) new Notice(t("ui.change_saved_refresh_failed"));
        }
        if (!livingConfig.current()) return node;
      }
      // The step that made the topic (pushed by the change above): Esc in its name field takes it back.
      if (this.inlineName?.id === node.id) this.inlineName.createdStep = this.history.undoEntry;
    } catch (error) {
      if (this.inlineName?.id === node.id) this.inlineName = null;
      if (deferred) this.notes.delete(node.id);
      if (
        livingConfig &&
        provisionalFile &&
        provisionalText !== undefined &&
        !isTransactionError(error, "rollback-failed")
      ) {
        try {
          const disk = await repo.readMap(creationMapPath);
          // Never remove a published note, a replacement, or a note edited since creation.
          if (
            disk.id === creationMapId &&
            !disk.nodes.some(item => item.id === node.id || item.path === node.path) &&
            this.app.vault.getAbstractFileByPath(node.path) === provisionalFile &&
            (await this.app.vault.read(provisionalFile)) === provisionalText &&
            provisionalFile.path === node.path &&
            !isLinked(this.app, node.path)
          ) {
            await this.app.fileManager.trashFile(provisionalFile);
          }
          if (
            this.path === creationMapPath &&
            this.map?.id === creationMapId &&
            !disk.nodes.some(item => item.id === node.id)
          ) {
            this.notes.delete(node.id);
            if (this.selection.state.selected === node.id) this.selection.setSelected(previousSelection);
            this.render();
          }
        } catch (cleanupError) {
          throw new AggregateError([error, cleanupError], "Living Node creation rollback failed");
        }
      }
      throw error;
    }
    if (!focus) return this.map?.nodes.find(n => n.id === node.id) ?? node;
    // The camera pans to the new card and keeps the user's zoom (V3.3 B28 fix: a 0.7 floor here threw a zoomed-out map back to 70%).
    const placed = this.map?.nodes.find(n => n.id === node.id) ?? node;
    // The camera follows in memory only: a saved camera would be a second Map.md write about 300 ms after the card's
    // own (B30, one write per new card); the next pan or zoom saves it.
    this.focusNode(placed, false);
    // focusNode only moves the camera; the dialog handed DOM focus back to the old card, so give it to the new one.
    if (keyboardFocus && !this.inlineName && this.mapCanvas.cardEls.has(placed.id)) this.moveKeyboardFocus(placed);
    this.focusInlineName();
    return placed;
  }
  /** No production caller since the topic chat (expand there goes through `chatExpand`); kept public for the proposal engine's tests and prompt snapshots. */
  async proposeChildren(
    parent: MapNode,
    options?: TaskOptions,
    direction = "",
    found?: (items: Suggestion[], create: (items: Suggestion[]) => Promise<void>) => void,
    failed?: (message: string, retryable?: boolean) => void,
    acceptedCallback?: () => void
  ): Promise<void> {
    if (this.plugin.expansionCoordinator.isRunning(parent.path)) {
      failed?.(t("ui.ai_running_ai"));
      return;
    }
    const previousBatch = this.plugin.expansionBatches.get(parent.path);
    const pending = this.plugin.topicRuns.pending(parent.path);
    const present = (items: Suggestion[]): void => {
      const version = this.plugin.topicRuns.pending(parent.path);
      const names = items.filter(item => !item.parentTitle).map(item => item.title);
      if (new Set(names).size !== names.length) {
        this.plugin.topicRuns.dropPending(parent.path);
        this.plugin.pendingResearchOptions.delete(parent.path);
        const message = t("ui.ai_proposed_duplicate_first_level_names_generate_the_proposa");
        if (failed) failed(message);
        else new Notice(message);
        return;
      }
      if (!found) {
        this.openChildSuggestions(parent, items);
        return;
      }
      found(items, async selected => {
        if (this.plugin.expansionCoordinator.isRunning(parent.path)) throw new Error(t("ui.ai_running_ai"));
        let createdNodes: MapNode[] = [];
        const savedOptions = this.plugin.pendingResearchOptions.get(parent.path);
        const researchOptions = savedOptions
          ? { ...savedOptions, signal: options?.signal, onProgress: options?.onProgress }
          : undefined;
        await this.plugin.mutate(async () => {
          if (!version || this.plugin.topicRuns.pending(parent.path) !== version)
            throw new Error(t("ui.expansion_suggestions_changed_open_them_again"));
          await this.assertSuggestionOrigin(parent, version);
          try {
            createdNodes = await this.createChildBatch(
              parent,
              selected,
              researchOptions,
              undefined,
              options?.noteStyle ?? researchOptions?.noteStyle
            );
          } catch (error) {
            if (error instanceof PartialChildBatchError) await this.clearPartialSuggestions(parent.path, error);
            throw error;
          }
          this.plugin.topicRuns.dropPending(parent.path);
          this.plugin.pendingResearchOptions.delete(parent.path);
          await this.plugin.topicRuns.flushPending();
          this.render();
        });
        if (researchOptions?.shallowResearch && createdNodes.length)
          await this.researchRun.startShallowResearch(parent, createdNodes, researchOptions);
      });
    };
    if (pending?.length) {
      if (options) {
        if (options.shallowResearch)
          this.plugin.pendingResearchOptions.set(parent.path, this.runAvailability.researchChoices(options));
        else this.plugin.pendingResearchOptions.delete(parent.path);
      }
      present(pending);
      return;
    }
    if (this.plugin.topicRuns.isBusy(parent.path)) {
      failed?.(t("ui.ai_running_ai"));
      return;
    }
    try {
      await this.plugin.topicRuns.start(parent.path, "proposeChildren", {
        map: this.map ?? undefined,
        runOnce: options?.runOnce,
        signal: options?.signal,
        outputLanguage: options?.outputLanguage,
        accepted: acceptedCallback,
        failed,
        notify: message => new Notice(message),
        onStarted: () => {
          this.plugin.quickExpandPending.add(parent.path);
          this.render();
        },
        onReleased: () => {
          if (!this.plugin.expansionCoordinator.isRunning(parent.path))
            this.plugin.quickExpandPending.delete(parent.path);
        },
        buildContext: async (note, language) => {
          const existing =
            this.map?.nodes
              .filter(item => item.parentId === parent.id)
              .map(item => {
                const child = this.notes.get(item.id);
                return `- ${child?.title || item.path}: ${summaryForPrompt(child?.summary || noSummaryYet(language), language)}`;
              })
              .join("\n") || inLanguage(NONE, language);
          const task = expansionTask(language, existing, direction);
          return withThinkingOrigin(
            {
              title: note.title,
              summary: summaryForPrompt(note.summary, language),
              rules: "",
              detail: note.detail,
              task: [task, options?.requirements].filter(Boolean).join("\n\n"),
              ancestors: await this.ancestorContext(parent, language),
              ancestorPath: await this.ancestorPathContext(parent),
              ...this.anchorContextField(parent.id, language),
              referenceGroups: options?.referenceGroups,
              outputLanguage: options?.outputLanguage,
              ...(await this.proposalTone(note, options)),
              mode: "decompose",
              ...this.usageMapField(),
              researchMode: options?.researchMode ?? "research",
              researchDepth: options?.researchDepth ?? "normal",
              visualMode: "off"
            },
            note
          );
        },
        classifyError: error => {
          if (error instanceof PartialChildBatchError) return "partial";
          const currentBatch = this.plugin.expansionBatches.get(parent.path);
          return currentBatch !== previousBatch && currentBatch?.status === "stopped" ? "stopped" : undefined;
        },
        onStored: () => {
          if (options?.shallowResearch)
            this.plugin.pendingResearchOptions.set(parent.path, this.runAvailability.researchChoices(options));
          else this.plugin.pendingResearchOptions?.delete(parent.path);
        },
        offer: items => present(items)
      });
    } finally {
      await this.mapWrite.hydrate();
      this.render();
    }
  }
  private async assertSuggestionOrigin(parent: MapNode, suggestions: Suggestion[]): Promise<void> {
    const origin = (await this.plugin.repo.readNote(parent.path, this.map ?? undefined)).thinkingOrigin ?? "";
    if (
      suggestions.every(
        item =>
          item.thinkingOriginBaseline === originBaseline(origin) ||
          (item.thinkingOriginBaseline === undefined && !origin)
      )
    )
      return;
    this.plugin.topicRuns.dropPending(parent.path);
    this.plugin.pendingResearchOptions.delete(parent.path);
    await this.plugin.topicRuns.flushPending();
    throw new Error(t("ui.the_topic_changed_so_the_outdated_ai_result_was_not_saved"));
  }
  private openChildSuggestions(parent: MapNode, suggestions: Suggestion[]): void {
    const version = this.plugin.topicRuns.pending(parent.path);
    const roots = suggestions.filter(item => !item.parentTitle).map(item => item.title);
    if (new Set(roots).size !== roots.length) {
      this.plugin.topicRuns.dropPending(parent.path);
      this.plugin.pendingResearchOptions.delete(parent.path);
      new Notice(t("ui.ai_proposed_duplicate_first_level_names_generate_the_proposa"));
      return;
    }
    new ChildProposalModal(this.app, suggestions.slice(0, 15), items => {
      void (async () => {
        if (this.plugin.expansionCoordinator.isRunning(parent.path)) throw new Error(t("ui.ai_running_ai"));
        let researchOptions: TaskOptions | undefined,
          createdNodes: MapNode[] = [];
        await this.plugin.mutate(async () => {
          if (!version || this.plugin.topicRuns.pending(parent.path) !== version)
            throw new Error(t("ui.expansion_suggestions_changed_open_them_again"));
          await this.assertSuggestionOrigin(parent, version);
          researchOptions = this.plugin.pendingResearchOptions.get(parent.path);
          try {
            createdNodes = await this.createChildBatch(parent, items, researchOptions);
          } catch (error) {
            if (error instanceof PartialChildBatchError) await this.clearPartialSuggestions(parent.path, error);
            throw error;
          }
          this.plugin.topicRuns.dropPending(parent.path);
          this.plugin.pendingResearchOptions.delete(parent.path);
          await this.plugin.topicRuns.flushPending();
          this.render();
        });
        if (researchOptions?.shallowResearch && createdNodes.length)
          await this.researchRun.startShallowResearch(parent, createdNodes, researchOptions);
      })().catch(error => {
        new Notice(error instanceof Error ? error.message : String(error));
      });
    }).open();
  }
  /** `noteStyle` is the dialog's style choice: it shapes the contributions for this batch only; no child records it (Q18, #44). */
  private async createChildBatch(
    parent: MapNode,
    items: Suggestion[],
    researchOptions?: TaskOptions,
    signal?: AbortSignal,
    noteStyle = researchOptions?.noteStyle
  ): Promise<MapNode[]> {
    if (this.plugin.expansionCoordinator.isRunning(parent.path)) throw new Error(t("ui.ai_running_ai"));
    if (!this.map?.nodes.some(node => node.id === parent.id && node.path === parent.path))
      throw new Error(t("ui.the_map_or_parent_topic_changed_while_ai_was_running_no_subt"));
    if (!items.length) throw new Error(t("ui.select_at_least_one_subtopic"));
    const rootTitles = new Set(items.filter(item => !item.parentTitle).map(item => item.title));
    if (rootTitles.size !== items.filter(item => !item.parentTitle).length)
      throw new Error(t("ui.first_level_topic_names_must_be_unique"));
    const seen = new Set<string>();
    for (const item of items) {
      if (seen.has(item.title)) throw new Error(t("ui.subtopic_names_must_be_unique"));
      if (item.parentTitle && !seen.has(item.parentTitle))
        throw new Error(t("ui.select_the_parent_topic_before_its_child"));
      seen.add(item.title);
    }
    let created = 0;
    // Every history entry the batch pushes (each child, its settings, the final layout) becomes one undo step.
    const historyMark = this.history.mark();
    const createdByTitle = new Map<string, MapNode>(),
      newNodes: MapNode[] = [];
    await this.noteStyles.refresh();
    const contributionTemplate = (
      await this.mapStyle(this.plugin.settings.language, {
        style: noteStyle,
        kind: "topic"
      })
    ).template;
    // AI lock: the parent is read again from disk before each child is added under it.
    const parentLocked = async (): Promise<boolean> =>
      (await this.plugin.repo.readNote(parent.path, this.map ?? undefined)).aiLocked === true;
    try {
      for (const item of items) {
        if (signal?.aborted) throw new DOMException("Aborted", "AbortError");
        const owner = item.parentTitle ? createdByTitle.get(item.parentTitle) : parent;
        if (!owner) throw new Error(t("ui.select_the_parent_topic_before_its_child"));
        if (owner === parent && (await parentLocked())) throw new Error(t("ui.ai_locked_notice"));
        await this.addNode(owner, item.title, false, false);
        created++;
        const child = this.map.nodes.at(-1)!;
        newNodes.push(child);
        createdByTitle.set(item.title, child);
        await this.mapWrite.noteChange(child, {
          prompt: item.task,
          // A suggestion's contribution is the card's summary (the task when there is none); empty only when both are.
          ...(cleanOutlineSummary(item.contribution) || cleanOutlineSummary(item.task)
            ? { summary: cleanOutlineSummary(item.contribution) || cleanOutlineSummary(item.task) }
            : {}),
          detail: researchOptions
            ? ""
            : item.contribution
              ? dedupeImageEmbeds(
                  canonicalDetail(
                    guardInlineHtmlLinks(item.contribution),
                    noteLanguageOf(this.plugin.settings.language),
                    contributionTemplate
                  )
                )
              : "",
          ...(researchOptions
            ? {
                researchMode: "research" as const,
                visualMode: researchOptions.visualMode
              }
            : {})
        });
      }
      if (signal?.aborted) throw new DOMException("Aborted", "AbortError");
      if (newNodes.length)
        await this.mapWrite.mapChange(map => {
          this.mapLayout.arrangeBranch(map, parent.id, new Set(newNodes.map(node => node.id)), undefined);
        }, false);
      if (newNodes.length) this.frameBranch([parent.id, ...newNodes.map(node => node.id)]);
      if (created) await this.plugin.rebuildDerivedData();
      this.history.collapseSince(historyMark);
      this.updateHistoryButtons();
      return newNodes;
    } catch (error) {
      if (created) {
        this.history.collapseSince(historyMark);
        this.updateHistoryButtons();
        await this.plugin.rebuildDerivedData();
        throw new PartialChildBatchError(
          t("ui.some_subtopics_were_created_reopen_this_window_and_check_the") +
            ` ${error instanceof Error ? error.message : String(error)}`
        );
      }
      throw error;
    }
  }
  /** Camera on the parent and its new children (current zoom kept, or smaller if they do not fit), saved like a pan. */
  private frameBranch(ids: string[]): void {
    if (!this.map || !this.mapCanvas.viewportEl || this.holdCamera(() => this.frameBranch(ids))) return;
    const shown = this.map.nodes.filter(node => ids.includes(node.id));
    if (!shown.length) return;
    const roots = this.mapLayout.rootsOf(this.map);
    const boxes = shown.map(n => this.mapLayout.topicBox(n, 180, this.map, roots));
    const bounds = {
      minX: Math.min(...boxes.map(b => b.x)),
      maxX: Math.max(...boxes.map(b => b.x + b.w)),
      minY: Math.min(...boxes.map(b => b.y)),
      maxY: Math.max(...boxes.map(b => b.y + b.h))
    };
    this.map.viewport = fitViewport(
      bounds,
      { width: this.mapCanvas.viewportEl.clientWidth, height: this.mapCanvas.viewportEl.clientHeight },
      this.canvasInset(),
      Math.max(0.25, Math.min(1.2, this.map.viewport.zoom))
    );
    this.saveViewport();
  }
  /** The book's one progress model, with the inputs the bar reads; undefined without a usable (old-engine) book. */
  private bookModel(): BookProgressModel | undefined {
    if (!this.map || !this.path || this.bookBar.isV2BookMap()) return undefined;
    const read = readBookPipeline(this.map);
    if (read.kind !== "usable") return undefined;
    return bookProgressOf(
      read.data,
      this.plugin.getBookPipelineProgress(this.path),
      id => readPipelineStage(this.notes.get(id)?.pipelineStage),
      id => this.notes.get(id)?.pipelineIssue,
      id => this.chapterReview.isResolved(id)
    );
  }
  /** A card's three lights from the one progress model (the bar reads the same model); undefined for a card outside the run. */
  private bookLightsOf(nodeId: string): CardLights | undefined {
    return (this.paintBookModel ? this.paintBookModel.value : this.bookModel())?.cards.find(
      card => card.nodeId === nodeId
    );
  }
  /** The chat's answer when asked how far the book is; null on a map without a book (the message then goes to the AI). */
  private bookProgressFromChat(): string | null {
    if (this.notesLoading()) return null;
    const model = this.bookModel();
    return model ? bookProgressAnswerText(model) : null;
  }
  /** The runner says a card changed sub-step without a saved change (it now finds pictures): repaint the map. */
  refreshBookProgress(): void {
    if (!this.closed && this.runAvailability.hasBookPipeline()) this.render();
  }
  /** The bar's "Book settings": the root topic's six settings as the run reads them (its own value, else the plan's decision), read-only. */
  private async showBookSettings(): Promise<void> {
    const root = this.map?.nodes.find(node => !node.parentId);
    const run = this.map ? readBookPipeline(this.map) : undefined;
    try {
      if (!root) throw new Error("missing");
      const card = await this.plugin.readBookCardForChat(root.path);
      this.openMapModal(
        new BookSettingsViewModal(
          this.app,
          effectiveSettings(card.settings, parseBookPlanDecisions(card.raw)),
          card.sourceCheck ?? "summary",
          card.tokenLimit ?? null,
          // The run's own reading time (an older run has none: nothing is shown, and the old hint stays).
          run?.kind === "usable" ? run.data.lengthPlan?.minutes : undefined,
          // The run's own copy of the kind (an older run has none and reads as illustrated); no run, nothing shown.
          run?.kind === "usable" ? bookKindOf(run.data.kind) : undefined
        )
      );
    } catch {
      new Notice(t("ui.book_settings_view_failed"));
    }
  }
  private bookBarInstance?: BookBar;
  /** The map's picture-book bar and what it keeps in memory (book-bar.ts). */
  private get bookBar(): BookBar {
    return (this.bookBarInstance ??= new BookBar({
      session: () => this.session,
      plugin: () => this.plugin,
      app: () => this.app,
      chapterReview: () => this.chapterReview,
      chapterRewrite: () => this.chapterRewrite,
      chatLog: () => this.chatLog,
      researchStageClock: () => this.researchStageClock,
      bookStructurePanel: () => this.bookStructurePanel,
      closed: () => this.closed,
      contentEl: () => this.contentEl,
      render: () => this.render(),
      showBookSettings: () => this.showBookSettings(),
      startBookPipelineFromUi: opts => this.startBookPipelineFromUi(opts),
      openShare: saveOnly => this.plugin.openShare(this, saveOnly)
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
  /** The chat's "continue" while the run waits at gate 1: confirms the plan. null when this map is not waiting there. */
  private bookGate1FromChat(): Promise<string> | null {
    const path = this.path;
    const read = this.map ? readBookPipeline(this.map) : null;
    if (!path || !read || read.kind !== "usable") return null;
    if (!isBookGate1Waiting(this.plugin.getBookPipelineProgress(path), read.data)) return null;
    return this.plugin.confirmBookGate1(path).then(
      () => {
        if (!this.closed) this.render();
        return t("ui.book_chat_gate1_confirmed");
      },
      error => {
        if (!this.closed) this.render();
        return bookRefusalText(error);
      }
    );
  }
  /** The toolbar button and the command: start a picture-book run on this map. */
  async startBookPipelineFromUi(
    options: { restart?: boolean; prefill?: { reader?: string; minutes: number } } = {}
  ): Promise<void> {
    const map = this.map;
    if (!this.path || !map) return;
    if (this.bookBar.isV2BookMap()) {
      new Notice(t("ui.book_v2_notice"));
      return;
    }
    const path = this.path;
    const roots = map.nodes.filter(node => !node.parentId);
    // A map with a run still going (or one that cannot be read) has nothing to confirm: the entry answers with its own sentence.
    // So does a map without exactly one root topic: the card would only lead to the same refusal.
    const existing = readBookPipeline(map);
    // A restart is only for a run that is stopped (any phase before done): the card opens, and confirming replaces that run.
    const restart = options.restart === true && existing.kind === "usable" && existing.data.status === "stopped";
    const startable =
      existing.kind === "absent" || (existing.kind === "usable" && existing.data.phase === "done") || restart;
    // A root alone (no chapter cards) gets the runner's plain refusal instead of a card that could only lead to it.
    if (!startable || roots.length !== 1 || map.nodes.length < 2)
      return this.bookBar.bookEntry(() => this.plugin.startBookPipeline(path));
    if (this.bookStartModal?.isShown) return;
    const root = roots.length === 1 ? roots[0] : undefined;
    const rootNote = root ? await this.plugin.repo.readNote(root.path).catch(() => null) : null;
    if (this.closed || this.bookStartModal?.isShown) return;
    const settings = this.plugin.settings;
    // The grey suggestions: one call on the picture model, dropped when the card closes (Start, Cancel, view closed) or after 20 s.
    const suggesting = new AbortController();
    const suggestTimer = window.setTimeout(() => suggesting.abort(), BOOK_SUGGEST_TIMEOUT_MS);
    // A chapter not loaded into the view is named by its file name, so a deleted chapter of the same name is not reported as gone.
    const chapterTitles = new Map(
      map.nodes.map(node => [
        node.id,
        this.notes.get(node.id)?.title ?? (node.path.split("/").pop() ?? "").replace(/\.md$/, "")
      ])
    );
    const startOrder = bookReadingOrder(map);
    const parentIds = new Map(map.nodes.map(node => [node.id, node.parentId]));
    const startStructure = bookStructure(startOrder, id => parentIds.get(id), root?.id ?? "");
    const modal = new BookStartModal(this.app, {
      cards: startOrder.length,
      trialCards: startStructure.trialOf().length,
      structure: {
        chapters: startStructure.chapters.length,
        sections: startStructure.chapters.reduce((sum, id) => sum + startStructure.sectionsOf(id).length, 0)
      },
      models: {
        plan: settings.bookPlanModel,
        write: settings.bookWriteModel,
        images: settings.bookImageModel,
        proof: settings.bookProofModel
      },
      // Nothing is saved while the card is open: Start saves the picks (see onStart).
      modelChoice: { ...this.bookBar.bookModelChoice(), onChange: () => undefined },
      settings: rootNote?.bookSettings ?? {},
      sourceCheck: rootNote?.bookSourceCheck ?? "summary",
      tokenLimit: rootNote?.bookTokenLimit,
      ...(rootNote?.bookReadingMinutes !== undefined ? { readingMinutes: rootNote.bookReadingMinutes } : {}),
      ...(rootNote?.bookKind ? { kind: rootNote.bookKind } : {}),
      ...(options.prefill ? { prefill: options.prefill } : {}),
      unit: unitForLanguage(selectionOutputLanguage(settings.language, "")),
      deletedChapterTitles: deletedChapterTitles(
        existing.kind === "usable" ? existing.data.chapters : undefined,
        chapterTitles
      ),
      chapterTitles: [...chapterTitles.values()],
      onClose: () => {
        window.clearTimeout(suggestTimer);
        suggesting.abort();
      },
      onStart: (patch, picked, sourceCheck, tokenLimit, minutes, kind) => {
        void this.bookBar.bookEntry(async () => {
          // A chat chain holding the map refuses before anything is written.
          if (this.bookPipelineBlocked()) throw new BookPipelineRunError("blocked");
          // The models picked in the card are saved only now (a Cancel leaves the settings as they were).
          const keys = {
            plan: "bookPlanModel",
            write: "bookWriteModel",
            images: "bookImageModel",
            proof: "bookProofModel"
          } as const;
          let modelsChanged = false;
          for (const step of Object.keys(keys) as (keyof typeof keys)[])
            if (picked[step] && this.plugin.settings[keys[step]] !== picked[step]) {
              this.plugin.settings[keys[step]] = picked[step];
              modelsChanged = true;
            }
          if (modelsChanged) await this.plugin.saveSettings();
          // Only the fields the owner changed are written, and only to the root topic; an empty field is left for the global plan.
          if (root && Object.keys(patch).length) await this.plugin.repo.writeBookSettings(root.path, patch);
          // The source check is stored on the root only when it changed (summary removes the key).
          if (root && sourceCheck !== (rootNote?.bookSourceCheck ?? "summary"))
            await this.plugin.repo.writeBookSourceCheck(root.path, sourceCheck);
          // The token limit is stored on the root only when it changed (automatic removes the key).
          if (root && tokenLimit !== rootNote?.bookTokenLimit)
            await this.plugin.repo.writeBookTokenLimit(root.path, tokenLimit);
          // The reading time is saved before the run starts: the runner reads it from the root and keeps it with the run. A failed write
          // throws here, so the run never starts with another length.
          if (root && minutes !== rootNote?.bookReadingMinutes)
            await this.plugin.repo.writeBookReadingMinutes(root.path, minutes);
          // The kind of book is saved the same way (illustrated removes the key), still before the run reads it.
          if (root && kind !== bookKindOf(rootNote?.bookKind)) await this.plugin.repo.writeBookKind(root.path, kind);
          await this.plugin.startBookPipeline(path, restart ? { restart: true } : undefined);
        });
      }
    });
    const suggestCall = !!root && BOOK_SETTING_FIELDS.some(field => !rootNote?.bookSettings?.[field]?.trim());
    if (root && suggestCall) {
      const children = map.nodes.filter(node => node.parentId === root.id).slice(0, 40);
      const request = (async (): Promise<BookSettings> => {
        const chapters = (
          await Promise.all(
            children.map(node =>
              this.plugin.repo.readNote(node.path).then(
                note => note.title,
                () => ""
              )
            )
          )
        ).filter(Boolean);
        return this.plugin.suggestBookSettings(
          { mapPath: path, title: rootNote?.title ?? "", summary: rootNote?.summary ?? "", chapters },
          suggesting.signal
        );
      })();
      const dropped = new Promise<never>((_, reject) =>
        suggesting.signal.addEventListener("abort", () => reject(new Error("suggestion dropped")), { once: true })
      );
      // Failed, timed out or late: the fields stay blank and the card starts as usual.
      void Promise.race([request, dropped]).then(
        found => modal.setSuggestions(found),
        () => modal.setSuggestions(null)
      );
      request.catch(() => undefined);
    }
    this.bookStartModal = modal;
    this.openMapModal(modal);
    // No call is made (every field filled, or no root): the "thinking up suggestions" line must not stay.
    if (!suggestCall) modal.setSuggestions(null);
  }
  /** True while a conversation chain or a multi-select research holds this map: a picture-book run must not start or write then. */
  bookPipelineBlocked(): boolean {
    return (
      (!!this.chatChainRunner?.current && !this.bookBar.bookStructureOwn) ||
      this.bookBar.bookPlanApplying ||
      this.plugin.expansionBatches.get(this.runAvailability.multiResearchKey())?.status === "running" ||
      (!!this.path && this.plugin.argumentRuns.isRunning(this.path))
    );
  }
  /** The picture-book author step: one card's single-card research (rewrite, no charts), mapped to the runner's outcomes. */
  async runBookAuthor(input: AuthorInput): Promise<AuthorOutcome> {
    const node = this.map?.nodes.find(item => item.id === input.nodeId);
    if (!node || node.path !== input.path) return { outcome: "failed", reason: "missing" };
    let written = false;
    let exhausted = false;
    let discarded = false;
    const choices: TaskOptions = {
      rewrite: true,
      runOnce: { model: input.model, reasoning: input.reasoning },
      researchMode: "research",
      researchDepth: "normal",
      visualMode: "off",
      requirements:
        (input.requirements ??
          (input.instruction
            ? `${bookAuthorRequirements(input.settings, input.slots, input.chapters, input.group, input.kind)}\n\n${input.instruction}`
            : bookAuthorRequirements(input.settings, input.slots, input.chapters, input.group, input.kind))) +
        (input.sourceCheck === "open" ? `\n\n${BOOK_OPEN_SOURCES_RULE}` : ""),
      outputLanguage: input.language
    };
    this.bookBar.bookAuthoring.set(node.path, Date.now());
    try {
      await this.researchRun.researchChild(
        node,
        input.signal,
        () => undefined,
        choices,
        false,
        () => {
          written = true;
        },
        undefined,
        undefined,
        {
          pipeline: {
            authorize: input.authorize,
            finalize: input.finalize,
            ...(input.refusal ? { refusal: input.refusal } : {}),
            ...(input.keepSummary ? { keepSummary: true } : {}),
            ...(input.inPlace ? { keepStatusOnFailure: true } : {}),
            onBudgetExhausted: () => {
              exhausted = true;
            },
            onDiscarded: () => {
              discarded = true;
            }
          },
          request: {
            admission: input.admission,
            noContentLog: true,
            sourceCheck: input.sourceCheck ?? "summary",
            bookPictures: true,
            ...(input.inPlace ? { searchOptional: true } : {})
          },
          template: "book-chapter"
        }
      );
    } catch {
      // The outcome comes from the flags above and the signal; the error text is never inspected.
    } finally {
      this.bookBar.bookAuthoring.delete(node.path);
    }
    if (exhausted) return { outcome: "budget-exhausted" };
    if (written) return { outcome: "written" };
    if (input.signal.aborted) return { outcome: "cancelled" };
    if (discarded) return { outcome: "discarded" };
    return { outcome: "failed", reason: "author_failed" };
  }
  private readonly researchAllRuns = new ResearchAllRuns();
  private readonly proofRuns = new ResearchAllRuns();
  /** 全部校對 on this map, in memory only: the progress, the tags on the cards and the result panel. Null: none. */
  private proof: {
    path: string;
    done: number;
    total: number;
    tags: Map<string, keyof typeof PROOF_TAGS>;
    panel: TreeProofPanel | null;
  } | null = null;
  private treeProofKey(): string {
    return `tree-proof:${this.path}`;
  }
  private treeProofLabel(): string {
    const count = this.treeAlignment.treeChanges().changed.size;
    return count ? t("ui.tree_proof_all_0", count) : t("ui.tree_proof_all");
  }
  /** The arrow beside 全部研究: a menu with 全部校對 (it can be pressed with nothing changed). */
  private openTreeProofMenu(event: MouseEvent, anchor: HTMLElement): void {
    const menu = this.newMenu();
    menu.addItem(item =>
      item
        .setTitle(this.treeProofLabel())
        .setIcon("check-check")
        .onClick(() => this.pressResearchAll(anchor, true))
    );
    menu.showAtMouseEvent(event);
  }
  /** The stop button of 全部校對: what is written stays, nothing more is written; the result panel still opens. */
  private stopTreeProof(): void {
    this.proofRuns.stop(this.treeProofKey());
  }
  /** Closing the view or another map: the run stops and its tags and panel are gone (the notes keep what was written). */
  private leaveTreeProof(): void {
    this.stopTreeProof();
    const proof = this.proof;
    this.proof = null;
    proof?.panel?.close();
  }
  /** 全部研究 and 全部校對 never run on a map together; says so (and why) when one is on. */
  private treeProofBlocked(): boolean {
    const batches = this.plugin.expansionBatches;
    if (
      this.researchAllRuns.isRunning(this.runAvailability.researchAllKey()) ||
      this.runAvailability.researchAllBatchKeys().some(key => batches.get(key)?.status === "running")
    ) {
      new Notice(t("ui.tree_proof_blocked_by_research"));
      return true;
    }
    if (this.proofRuns.isRunning(this.treeProofKey())) {
      new Notice(t("ui.tree_proof_already_running"));
      return true;
    }
    return false;
  }
  /** 全部校對 of the picked trees (all of them when none is given): one proofread per family, one undo step for the whole run. */
  private async startTreeProof(roots?: readonly string[]): Promise<void> {
    const map = this.map;
    if (!map || this.closed || !this.zonesAllowed() || this.treeProofBlocked()) return;
    const key = this.treeProofKey();
    const controller = this.proofRuns.begin(key);
    if (!controller) return;
    this.dropTreeProof();
    const path = this.path;
    const state: NonNullable<VisualAgentMapView["proof"]> = { path, done: 0, total: 0, tags: new Map(), panel: null };
    this.proof = state;
    const live = (): boolean => !this.closed && this.proof === state && this.path === path && this.map?.id === map.id;
    this.render();
    let ran = false;
    try {
      await this.plugin.confirmAiUsage(this.runAvailability.currentModelId(), async () => {
        ran = true;
        await this.runTreeProof({ map, roots, state, signal: controller.signal, live });
      });
    } catch (error) {
      errorNotice(error);
    } finally {
      this.proofRuns.end(key, controller);
      if (!ran && this.proof === state) this.proof = null;
      if (live() || (!ran && !this.closed && this.path === path)) this.render();
    }
  }
  /** Removes the tags and the panel of the last 全部校對 (a new run, or the panel's close). */
  private dropTreeProof(): void {
    const proof = this.proof;
    this.proof = null;
    proof?.panel?.close();
  }
  private async runTreeProof(run: {
    map: MapDocument;
    roots: readonly string[] | undefined;
    state: NonNullable<VisualAgentMapView["proof"]>;
    signal: AbortSignal;
    live: () => boolean;
  }): Promise<void> {
    const { map, roots, state, signal, live } = run;
    const repo = this.plugin.repo;
    const runs = this.plugin.topicRuns;
    const nodeOf = (id: string): MapNode | undefined => map.nodes.find(item => item.id === id);
    const titleOf = (id: string): string => this.notes.get(id)?.title ?? nodeOf(id)?.path ?? id;
    const parents = new Map(map.nodes.map(node => [node.id, node.parentId ?? null]));
    const rootOf = (id: string): string => {
      let at = id;
      for (let steps = map.nodes.length; parents.get(at) && steps > 0; steps--) at = parents.get(at)!;
      return at;
    };
    const cards: ProofCard[] = this.treeAlignment.treeCardList().map(card => ({
      ...card,
      title: titleOf(card.id),
      path: nodeOf(card.id)?.path,
      file: nodeOf(card.id)?.path.split("/").pop()?.replace(/\.md$/, ""),
      kind: this.isQuestionRootId(rootOf(card.id)) ? "question" : "knowledge"
    }));
    const scope = new Set(cards.filter(card => !roots || roots.includes(rootOf(card.id))).map(card => card.id));
    const base = this.planRequestBase(this.runAvailability.currentModelId(), this.batchLanguageSource());
    const request = {
      ...(base.usageMapPath ? { usageMapPath: base.usageMapPath } : {}),
      language: outputLanguageForMap(this.batchLanguageSource() ?? map, this.plugin.settings.language, map.title),
      model: base.model,
      reasoning: base.reasoning
    };
    /** Each card the run changed: the note before its first change and as the run left it (the undo is built from these). */
    type Touch = { path: string; before: Note; after: Note };
    const touched = new Map<string, Touch[]>();
    /** The note as the run last left it joins the card's last entry; text the user changed since starts an entry of its own, so no undo reaches over it. */
    const record = (id: string, path: string, before: Note, after: Note): void => {
      const list = touched.get(id) ?? [];
      const last = list[list.length - 1];
      if (last && sameForUndo(last.after, before)) last.after = after;
      else list.push({ path, before, after });
      touched.set(id, list);
    };
    /** Heads of the families that took no aligned-to (they never show 已校對). */
    const unaligned = new Set<string>();
    const result = await runTreeProofs(
      {
        read: async id => {
          const node = nodeOf(id);
          if (!node) return null;
          try {
            const note = await repo.readNote(node.path, map);
            return {
              summary: note.summary,
              detail: note.detail,
              researched: note.status !== "idea" && note.status !== "error",
              locked: note.aiLocked === true,
              ai: isAiCard(note),
              detailBy: writtenBy(note.detailAiHash, detailAiHash(note.detail)),
              preview: note.preview,
              summaryBy: writtenBy(note.summaryAiHash, summaryAiHash(note.summary))
            };
          } catch {
            return null;
          }
        },
        isBusy: id => {
          const node = nodeOf(id);
          return !node || this.cardRuns.holds(node, "write") || !!this.plugin.expansionCoordinator?.isQueued(node.path);
        },
        backup: async id => {
          const node = nodeOf(id);
          if (!node) return false;
          try {
            const raw = await this.noteRecord.writebackHooks().readRaw!(node.path);
            return (await this.noteRecord.bookBackupNote(node.path, raw)).ok;
          } catch {
            return false;
          }
        },
        write: async (id, read, next, stop, edits) => {
          const node = nodeOf(id);
          if (!node) return "failed";
          return runs.writeTreeCard({
            path: node.path,
            read,
            next,
            edits,
            map,
            origin: this,
            signal: stop,
            onWritten: ({ before, after }) => {
              record(id, node.path, before, after);
              if (live()) this.notes.set(id, after);
            }
          });
        },
        ask: (asked, stop) => runs.treeProof({ ...request, ...asked }, stop),
        lookUp: (about, stop) => runs.lookUpTree({ about, title: map.title, ...request }, stop),
        writeAligned: async (id, alignedTo) => {
          const node = nodeOf(id);
          if (!node) return undefined;
          // A locked or AI head never takes aligned-to: that is expected, not a failure of the family.
          const own = this.notes.get(id);
          if (own && (own.aiLocked || isAiCard(own))) return "skipped";
          const before = await repo.readNote(node.path, map);
          // The view's own write (it skips a card another run holds); the run is told when the value did not go in.
          const outcome = await this.treeAlignment.writeAlignedTo(id, alignedTo);
          if (outcome === "skipped") throw new Error("aligned-to was not written");
          if (outcome === "written")
            record(id, node.path, before, { ...before, alignedTo: alignedTo.length ? [...alignedTo] : undefined });
          return undefined;
        },
        progress: event => {
          if (!live()) return;
          if (event.phase === "checked" && event.head)
            event.notChecked?.includes(event.head) ? unaligned.add(event.head) : unaligned.delete(event.head);
          for (const id of event.cards) {
            if (event.phase === "checked") {
              // A head with no aligned-to stays affected, whatever the family above it finds.
              if (event.notChecked?.includes(id) || unaligned.has(id)) state.tags.delete(id);
              else state.tags.set(id, "checked");
            } else if (!state.tags.has(id)) state.tags.set(id, "checking");
          }
          state.done = event.done;
          state.total = event.total;
          try {
            this.render();
          } catch (error) {
            // A paint that fails must not end the run: its undo step is made when it ends.
            console.error("Visual Agent Map: the proofread progress was not shown", error);
          }
        }
      },
      { cards, scope },
      signal
    );
    if (!live()) return;
    // A run that changed no sentence leaves only its aligned-to bookkeeping: no undo step (and no 全部復原) for that.
    const items: CardUndoItem[] = (result.changed.length ? [...touched] : [])
      .flatMap(([id, list]) => list.map(entry => [id, entry] as const))
      .map(([id, entry]) => {
        const step = noteUndoStep({ repo: this.plugin.repo, ...entry, label: t("ui.tree_proof_all") });
        return { name: titleOf(id), undo: step.undo, redo: step.redo };
      });
    const step = items.length ? joinCardUndo(items, t("ui.tree_proof_all")) : null;
    if (step) {
      this.history.pushSolo(step);
      this.updateHistoryButtons();
    }
    for (const [id, tag] of state.tags) if (tag === "checking") state.tags.delete(id);
    for (const id of result.answerChanged) state.tags.set(id, "answer");
    for (const id of result.outdated) state.tags.set(id, "outdated");
    await this.mapWrite.hydrate();
    if (!live()) return;
    this.render();
    this.showTreeProofResult(state, result, items, step, titleOf);
  }
  /** The result list beside the map. 全部復原 takes the run's changes back as one step, which can itself be undone. */
  private showTreeProofResult(
    state: NonNullable<VisualAgentMapView["proof"]>,
    result: TreeProofResult,
    items: readonly CardUndoItem[],
    step: ReturnType<typeof joinCardUndo> | null,
    titleOf: (id: string) => string
  ): void {
    const host = this.contentEl.querySelector?.<HTMLElement>(".vam-canvas-overlay") ?? this.contentEl;
    // Where the focus was (a card of the map): it goes back there when the panel closes.
    const returnTo = (host.ownerDocument?.activeElement as HTMLElement | null | undefined) ?? null;
    state.panel = openTreeProofPanel(host, {
      result,
      titleOf,
      onUndo: async () => {
        const { done, skipped } = await runCardUndo(items);
        if (step && done.length) {
          this.history.remove(step);
          this.history.pushSolo(joinCardUndo(done.map(reverseCardUndo), t("ui.tree_proof_all")));
          this.updateHistoryButtons();
        }
        await this.mapWrite.hydrate();
        this.render();
        if (!done.length && items.length) throw new Error("nothing could be undone");
        return [...new Set(skipped)];
      },
      onFocusCard: id => {
        const node = this.map?.nodes.find(item => item.id === id);
        if (node) this.focusNode(node);
      },
      onClose: () => {
        if (this.proof !== state) return;
        this.proof = null;
        if (!this.closed) this.render();
        if (this.closed) return;
        if (returnTo && returnTo.isConnected !== false) returnTo.focus?.();
        else this.mapCanvas.restoreMapFocus(this.mapCanvas.lastMapFocus);
      }
    });
    state.panel.el.addClass("vam-tree-proof-overlay");
    state.panel.el.focus();
  }
  /** A research plan still being made stops with the view: no card starts after it. */
  private stopPlanning(): void {
    for (const planning of this.multiResearch.planningBatches) this.plugin.expansionCoordinator?.stop(planning);
  }
  /** Stops 全部研究 on this map: the chain's controller, and its own leaf batch through the coordinator (processes killed, nothing written after). */
  private stopResearchAll(): void {
    this.researchAllRuns.stop(this.runAvailability.researchAllKey());
    for (const key of this.runAvailability.researchAllBatchKeys()) this.plugin.expansionCoordinator?.stop(key);
  }
  /** A root that runs 全部研究's question flow: an issue tree, or a final question (it rests on the other trees' roots). A map without the two kinds (argument map, AIM, book) keeps that one flow. */
  private isQuestionRootId(id: string): boolean {
    if (!this.zonesAllowed()) return true;
    return !!this.map && (treeKindOf(this.map.nodes, id) === "analysis" || this.isFinalQuestionId(id));
  }
  /** 全部研究 (map level): unresearched leaves of every tree through multi-research, then each parent bottom-up, each root last. */
  private async startResearchAll(roots?: readonly string[]): Promise<void> {
    if (!this.map || this.closed) return;
    if (this.proofRuns.isRunning(this.treeProofKey())) {
      new Notice(t("ui.research_all_blocked_by_proof"));
      return;
    }
    const key = this.runAvailability.researchAllKey();
    const controller = this.researchAllRuns.begin(key);
    if (!controller) {
      new Notice(t("ui.research_all_already_running"));
      return;
    }
    // The toolbar key turns into 「■ 停止全部研究」 now, and back when the run ends.
    this.render();
    const mapPath = this.path;
    const mapId = this.map.id;
    const languageSource = this.batchLanguageSource();
    const live = (): boolean => !this.closed && this.path === mapPath && this.map?.id === mapId;
    // Older notes the planned parents' integrations read as summaries only.
    let summaryOnly = 0;
    // Two flows: the question trees keep the chain below; every card of a knowledge tree is written at once from one outline.
    const split = splitResearchAll(
      this.subtreePlanNodes(),
      this.basisRelations(),
      id => this.isQuestionRootId(id),
      roots
    );
    // One usage notice per model for the leaves; with no leaf to research, the parents' model asks once.
    const run = async (): Promise<void> => {
      const reportProposals = this.reviewControl.treeProposalsReporter();
      // The leaf batches' web tally, added up: research all posts the one notice, so the web lines belong in it.
      const web: ResearchWebTally = { searches: 0 };
      const addWeb = (settled: ResearchWebTally): void => {
        web.searches += settled.searches;
        if (settled.media) web.media = settled.media;
        if (settled.proof) (web.proof ??= []).push(...settled.proof);
        if (settled.image) (web.image ??= []).push(...settled.image);
      };
      let referenceGroups: ReferenceGroup[] = [];
      try {
        referenceGroups = await this.readMapSourceGroups(controller.signal);
      } catch {
        // A stop (or a read failure) while the sources are read: no sources; the chain halts on the signal below.
      }
      if (controller.signal.aborted) return void new Notice(t("ui.research_all_stopped_0_1_2", 0, 0, 0));
      // The cards this run wrote on the cards below them; they are marked when it ends.
      const writtenIds = new Set<string>();
      const settledIds = (outcome: ChatResearchOutcome): string[] =>
        outcome.kind === "settled"
          ? (outcome.topics ?? []).filter(topic => topic.status === "succeeded").map(topic => topic.id)
          : [];
      // The knowledge trees' cards, from one outline taken now; the cards that cannot be written are counted skipped.
      const outline = this.subtreePlanNodes();
      const blockedCards = split.knowledgeIds.filter(id => {
        const node = this.map?.nodes.find(item => item.id === id);
        return !node || !!this.runAvailability.aiLockReason("write", [id]) || this.cardRuns.holds(node, "chat");
      }).length;
      const knowledge: Promise<ResearchAllLeafOutcome> = split.knowledgeIds.length
        ? new Promise<ResearchAllLeafOutcome>(resolve => {
            void this.multiResearch.startMultiResearch(
              {
                requirements: "",
                ...(split.knowledgeIds.length >= 2 ? { rewrite: true } : {}),
                ...(referenceGroups.length ? { referenceGroups } : {})
              },
              undefined,
              addWeb,
              outcome => {
                for (const id of settledIds(outcome)) writtenIds.add(id);
                resolve(
                  outcome.kind === "settled"
                    ? {
                        kind: "settled",
                        succeeded: outcome.succeeded,
                        failed: outcome.failed,
                        stopped: outcome.stopped
                      }
                    : { kind: "not_started" }
                );
              },
              controller.signal,
              undefined,
              split.knowledgeIds,
              this.runAvailability.researchAllKnowledgeKey(),
              { outline }
            );
          })
        : Promise.resolve({ kind: "not_started" });
      // One chain of question trees, with its own plan and leaf batch.
      const chain = async (chainRoots: string[], after: boolean): Promise<ResearchAllResult> => {
        // The research plan of this run: made once by the plan port, shared by the leaf batches and the parents' integrations, and
        // ended however the run ends.
        let session: ResearchPlanSession | undefined;
        // Two or more cards in the run replace their old text, leaves and parents alike (see runMultiResearch).
        let rewrite = false;
        // Two plan blocks in any card of the run (research or integrate) or in its root stop it before any planning or AI call.
        const preflight = async (
          cards: { research: string[]; integrate: string[] },
          planSignal: AbortSignal
        ): Promise<ResearchAllPlanOutcome> => {
          const ids = [...cards.research, ...cards.integrate];
          rewrite = ids.length >= 2;
          return (await this.planBlocks.twoBlocksStop(ids, planSignal))
            ? { kind: "failed", cards: ids.length }
            : { kind: "planned" };
        };
        const ports: ResearchAllPorts = {
          roots: chainRoots,
          preflight,
          plan: async (cards, planSignal) => {
            let outcome: ResearchAllPlanOutcome = { kind: "planned" };
            // The usage notice comes first (once per model: the batches after it do not ask again).
            const confirmed = await this.plugin.confirmAiUsage(this.runAvailability.currentModelId(), async () => {
              const tree = this.subtreePlanNodes();
              const ids = [...cards.research, ...cards.integrate];
              const stopped = await preflight(cards, planSignal);
              if (stopped.kind === "failed") {
                outcome = { kind: "failed", cards: plannedCardCount(tree, ids) };
                return;
              }
              try {
                session = await planBatchTrees(
                  this.plugin.researchPlan,
                  {
                    nodes: tree,
                    describe: id => this.cardContext.describeForReview(id),
                    modes: batchPlanModes(
                      tree,
                      ids,
                      new Set(tree.filter(item => item.researched).map(item => item.id))
                    ),
                    requirements: "",
                    userWords: [],
                    base: this.planRequestBase(this.runAvailability.currentModelId(), this.batchLanguageSource()),
                    blocks: this.planBlocks.planBlockPorts(planSignal)
                  },
                  planSignal
                );
                this.planBlocks.noticePlanUnsaved(session);
              } catch (error) {
                this.planBlocks.noticePlanFailure(error, planSignal);
                const code = (error as { code?: unknown } | null)?.code;
                outcome =
                  code === "stopped" || planSignal.aborted
                    ? { kind: "stopped" }
                    : { kind: "failed", cards: plannedCardCount(tree, ids) };
              }
            });
            return confirmed ? outcome : { kind: "not_started" };
          },
          nodes: () => this.subtreePlanNodes(),
          relations: () => this.basisRelations(),
          isFinalQuestion: id => this.isFinalQuestionId(id),
          live,
          research: async (leafIds, signal, parentIds) => {
            // A tree with one card in the run has no plan: its parent comes one by one after the batch, and so does all that rests on it.
            const planned = (id: string): boolean => session?.modeOf(id) === "integrate";
            const parents = parentIds.filter(
              id =>
                planned(id) &&
                supportOf(this.subtreePlanNodes(), this.basisRelations(), id).every(
                  other => !parentIds.includes(other) || planned(other)
                )
            );
            const batch = async (ids: string[]): Promise<ResearchAllLeafOutcome> => {
              const outcome = await new Promise<ChatResearchOutcome>(resolve => {
                void this.multiResearch.startMultiResearch(
                  {
                    requirements: "",
                    ...(rewrite ? { rewrite: true } : {}),
                    ...(referenceGroups.length ? { referenceGroups } : {})
                  },
                  undefined,
                  (settledWeb, older) => {
                    summaryOnly += older;
                    addWeb(settledWeb);
                  },
                  resolve,
                  signal,
                  undefined,
                  ids,
                  this.runAvailability.researchAllLeafKey(after),
                  session ? { session } : undefined
                );
              });
              for (const id of settledIds(outcome)) writtenIds.add(id);
              if (outcome.kind !== "settled") return { kind: "not_started" };
              const ran = (outcome.topics ?? []).filter(topic => parents.includes(topic.id));
              if (live() && !signal.aborted) await this.mapWrite.hydrate();
              // A parent with nothing to be written from, or locked meanwhile, did not fail: the one by one step counts it as skipped.
              const unran = ran.filter(
                topic =>
                  topic.status === "failed" &&
                  live() &&
                  (ports.state(topic.id) === "locked" ||
                    !hasResearchedBasis(this.subtreePlanNodes(), this.basisRelations(), topic.id))
              );
              return {
                kind: "settled",
                succeeded: outcome.succeeded,
                failed: outcome.failed - unran.length,
                stopped: outcome.stopped,
                parents: ran.filter(topic => !unran.includes(topic)).map(topic => topic.id)
              };
            };
            // One batch, so the parents are written with the leaves from one set of figures. A tree where only the leaves fit the fast flow
            // has its parents in a batch of their own.
            if (!leafIds.length && !parents.length) return { kind: "settled", succeeded: 0, failed: 0, stopped: 0 };
            if (
              !leafIds.length ||
              leafIds.length > MAX_BATCH_CONCURRENCY ||
              leafIds.length + parents.length <= MAX_BATCH_CONCURRENCY
            )
              return batch([...leafIds, ...parents]);
            const leaves = await batch(leafIds);
            if (leaves.kind === "not_started" || signal.aborted || !live()) return leaves;
            // Bottom-up: a parent with nothing researched below it is left to the one by one step, which counts it as skipped.
            const now = this.subtreePlanNodes();
            const known = new Set(now.filter(item => item.researched).map(item => item.id));
            const above = parents.filter(
              id => now.some(item => item.parentId === id && known.has(item.id)) && !!known.add(id)
            );
            const rest = above.length ? await batch(above) : undefined;
            return rest?.kind === "settled"
              ? {
                  kind: "settled",
                  succeeded: leaves.succeeded + rest.succeeded,
                  failed: leaves.failed + rest.failed,
                  stopped: leaves.stopped + rest.stopped,
                  parents: rest.parents
                }
              : leaves;
          },
          refresh: async () => {
            if (live()) await this.mapWrite.hydrate();
          },
          state: id => {
            const node = this.map?.nodes.find(item => item.id === id);
            if (!node) return "missing";
            if (this.runAvailability.aiLockReason("write", [id])) return "locked";
            return this.cardRuns.holds(node, "chat") ? "busy" : "ready";
          },
          integrate: async (id, signal) => {
            const outcome = await this.topicIntegration.integrateOne(id, signal, referenceGroups, live, {
              session,
              languageSource,
              map: { path: mapPath, id: mapId },
              onSummaryOnly: count => {
                summaryOnly += count;
              },
              rewrite
            });
            if (outcome === "written") writtenIds.add(id);
            return outcome;
          }
        };
        // The question trees are judged by what the knowledge batch wrote, not by the notes as they were while it ran.
        if (after) await ports.refresh();
        try {
          return await runResearchAll(ports, controller.signal);
        } finally {
          session?.end();
        }
      };
      // The question trees that rest on a card of the knowledge trees start after them (not after a stop); all others at once.
      const free = split.questionRoots.filter(id => !split.waiting.includes(id));
      const [first, second] = await Promise.all([
        chain(free, false),
        split.waiting.length
          ? knowledge.then(() => chain(controller.signal.aborted ? [] : split.waiting, true))
          : undefined
      ]);
      let result = second ? joinChains(free.length ? first : undefined, second) : first;
      result = joinKnowledge(result, await knowledge, {
        cards: split.knowledgeIds.length,
        blocked: blockedCards,
        alone: !split.questionRoots.length,
        aborted: controller.signal.aborted
      });
      if (result.notStarted) new Notice(t("ui.research_all_not_started"));
      else
        new Notice(
          [
            t(
              result.stopped ? "ui.research_all_stopped_0_1_2" : "ui.research_all_finished_0_1_2",
              result.done,
              result.skipped,
              result.failed
            ),
            ...researchWebLines(web).map(line => line.text),
            ...(summaryOnly ? [t("ui.research_plan_summary_only_0", summaryOnly)] : [])
          ].join(" ")
        );
      reportProposals();
      if (live()) {
        await this.mapWrite.hydrate();
        // The run is over (it marks nothing while it runs): the cards it wrote have now seen what is below them.
        if (writtenIds.size) await this.treeAlignment.markAligned([...writtenIds]);
        this.render();
      } else if (writtenIds.size) await this.treeAlignment.markAligned([...writtenIds], { path: mapPath, id: mapId });
    };
    try {
      const plan = planResearchAll(
        this.subtreePlanNodes(),
        this.basisRelations(),
        id => this.isFinalQuestionId(id),
        split.questionRoots
      );
      // Leaves are confirmed by the batch itself (once per model); a plan with parents only, or both flows at once, asks for the current model here.
      if (!split.knowledgeIds.length && !split.questionRoots.length) {
        // Trees that are all researched have nothing to research: the way on is 全部校對.
        const treeAsked = pickableTrees(
          this.subtreePlanNodes(),
          id => this.isQuestionRootId(id),
          id => this.isFinalQuestionId(id)
        ).some(tree => !roots || roots.includes(tree.rootId));
        new Notice(
          treeAsked && this.zonesAllowed()
            ? t("ui.research_all_use_proof")
            : t("ui.research_all_finished_0_1_2", 0, 0, 0)
        );
      } else if (plan.leafIds.length && !split.knowledgeIds.length) await run();
      else await this.plugin.confirmAiUsage(this.runAvailability.currentModelId(), run);
    } catch (error) {
      errorNotice(error);
    } finally {
      this.researchAllRuns.end(key, controller);
      if (!this.closed) this.render();
    }
  }
  private openMultiResearch(retryBatchKey?: string): void {
    if (!this.map || !this.selection.state.multiSelected.size) return;
    const names = [...this.selection.state.multiSelected].flatMap(id => {
      const note = this.notes.get(id);
      return note ? [note.title] : [];
    });
    const dialog = new MultiResearchModal(
      this.app,
      names,
      // At most: every topic's worst case on the settings as they are now.
      researchBatchCalls(
        names.length,
        names.length * researchCardCalls(this.runAvailability.researchCallBasis({}, this.selection.state.multiSelected))
      ),
      this.runAvailability.modelChoices(),
      request =>
        void (async () => {
          // The dialog is closed while the map is written: keep the batch the dialog listed.
          const ids = [...this.selection.state.multiSelected];
          this.selection.replaceMulti(ids);
          // The map's own source files go in as for research all and the chat; a stop or a read failure gives none.
          let referenceGroups: ReferenceGroup[] = [];
          try {
            referenceGroups = await this.readMapSourceGroups(new AbortController().signal);
          } catch {
            // No sources: the batch runs on the topics alone.
          }
          await this.multiResearch.startMultiResearch(
            { ...request, ...(referenceGroups.length ? { referenceGroups } : {}) },
            retryBatchKey
          );
        })(),
      this.fieldLinks(),
      names.length >= 2 ||
        (retryBatchKey !== undefined && this.multiResearch.batchRequests.get(retryBatchKey)?.rewrite === true)
    );
    this.openMapModal(dialog);
  }
  /** Counts that cannot be misread: succeeded of total, failures, optional current topic and stopped marker. */
  private batchProgressLabel(counts: string, batch: ExpansionBatchState, current?: string): string {
    return [
      counts,
      batch.failures.length ? t("ui.batch_failed_count", batch.failures.length) : "",
      batch.status === "running" ? (current ?? "") : "",
      batch.status === "stopped" ? t("ui.shallow_research_stopped") : ""
    ]
      .filter(Boolean)
      .join(" · ");
  }
  /** Failed topics of a finished batch that still exist on the current map. */
  private retryableFailures(batch: ExpansionBatchState): MapNode[] {
    if (batch.status === "running" || !this.map) return [];
    return batch.failedPaths
      .map(path => this.map!.nodes.find(node => node.path === path))
      .filter((node): node is MapNode => !!node);
  }
  private renderRetryFailedButton(parent: HTMLElement, batchKey: string, batch: ExpansionBatchState): void {
    const failed = this.retryableFailures(batch);
    if (failed.length) {
      this.button(parent, t("ui.retry_failed_topics", failed.length), () => this.retryFailed(batchKey));
      this.renderOtherProviderButton(parent, failed, batchKey);
    }
  }
  /** "Retry with <other provider>": only when {@link otherProviderTarget} has one. Never an automatic switch. */
  private renderOtherProviderButton(parent: HTMLElement, nodes: MapNode[], retryBatchKey?: string): void {
    const target = this.runAvailability.otherProviderTarget(nodes);
    if (!target) return;
    this.button(
      parent,
      t("ui.retry_with_other_provider_0", this.plugin.modelLabel(target)),
      () => void this.retryWithOtherProvider(nodes, target, retryBatchKey)
    );
  }
  /** Retries `nodes` with `model` for this run only (through the batch's run-once model): no setting or frontmatter is written. */
  private async retryWithOtherProvider(nodes: MapNode[], model: string, retryBatchKey?: string): Promise<void> {
    if (this.notesLoading()) return;
    this.selection.replaceMulti(nodes.map(node => node.id));
    // D4: only the model changes; the batch's requirements, sources, note style and rewrite flag are kept (each topic still
    // runs in the mode its own note stores). A batch from before this view has none kept: the map's sources are read afresh.
    const kept = this.multiResearch.batchRequests.get(retryBatchKey ?? this.runAvailability.multiResearchKey());
    // The button on one card names no batch: the kept flag is this card's only when it failed in that batch.
    const failed = retryBatchKey
      ? []
      : (this.plugin.expansionBatches.get(this.runAvailability.multiResearchKey())?.failedPaths ?? []);
    const sameBatch = retryBatchKey !== undefined || nodes.every(node => failed.includes(node.path));
    let referenceGroups = kept?.referenceGroups;
    if (!kept) {
      try {
        referenceGroups = await this.readMapSourceGroups(new AbortController().signal);
      } catch {
        referenceGroups = undefined;
      }
    }
    await this.multiResearch.startMultiResearch(
      {
        requirements: kept?.requirements ?? "",
        ...(kept?.noteStyle ? { noteStyle: kept.noteStyle } : {}),
        ...(sameBatch && kept?.rewrite ? { rewrite: true } : {}),
        ...(referenceGroups?.length ? { referenceGroups } : {}),
        model
      },
      retryBatchKey,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      { userWords: kept?.userWords ?? [] }
    );
  }
  /** Selects the failed topics and opens the multi-research dialog so the owner can pick another model. */
  private retryFailed(batchKey: string): void {
    const batch = this.plugin.expansionBatches.get(batchKey);
    if (!batch) return;
    const failed = this.retryableFailures(batch);
    if (!failed.length) return;
    this.selection.retryFailed(failed.map(node => node.id));
    if (!this.closed) this.render();
    this.openMultiResearch(batchKey);
  }
  /** Status bar under the toolbar (same place and look as the AIM status bar) with progress, Stop, and Retry/Dismiss after failures. */
  private renderMultiResearchStatus(parent: HTMLElement): void {
    const key = this.runAvailability.multiResearchKey();
    const state = this.plugin.expansionBatches.get(key);
    if (!state) return;
    const running = state.status === "running";
    if (!running && !state.failures.length) return;
    const bar = parent.createDiv(`vam-aim-statusbar vam-multi-research-statusbar${running ? " is-active" : ""}`);
    bar.setAttr("aria-live", "polite");
    // Several topics run at once: the bar counts them and names the first two, which change as topics finish
    // (owner pick, mockup 甲, 2026-11-15). One running topic is named alone, as before.
    const names = state.runningPaths
      .map(path => this.map?.nodes.find(node => node.path === path))
      .map(node => (node ? this.notes.get(node.id)?.title : undefined))
      .filter((name): name is string => !!name);
    const runningLabel = this.multiResearch.planningBatches.has(key)
      ? t("ui.research_plan_running")
      : names.length > 1
        ? t(
            state.runningPaths.length > 2 ? "ui.multi_research_running_names_more" : "ui.multi_research_running_names",
            state.runningPaths.length,
            names.slice(0, 2).join(t("ui.list_separator"))
          )
        : names[0];
    bar.createSpan({ cls: "vam-aim-status-title", text: t("ui.multi_research") });
    bar.createSpan({
      cls: `vam-aim-status-value ${running ? "vam-status-running" : "vam-status-error"}`,
      text: this.batchProgressLabel(
        t(running ? "ui.multi_research_progress" : "ui.multi_research_ended", state.succeeded, state.total),
        state,
        runningLabel
      )
    });
    if (running) this.button(bar, t("ui.stop_research"), () => this.multiResearch.stopMultiResearch());
    else {
      this.renderRetryFailedButton(bar, key, state);
      const dismiss = this.button(bar, "×", () => {
        this.plugin.expansionBatches.delete(key);
        if (!this.closed) this.render();
      });
      dismiss.setAttr("aria-label", t("ui.dismiss"));
    }
  }
  /**
   * The selection bar's Color popover (batch-popover.ts) above its button: the selection's one colour is pressed, or none
   * and "Mixed" when the cards differ. A click on the button again closes it; a swatch closes it and colours the selection.
   */
  private openBatchColor(opener?: HTMLElement): void {
    const open = this.batchColorPop;
    open?.close(false);
    this.batchSizePop?.close(false);
    const host = opener?.parentElement;
    if (open || !opener || !host) return;
    const ids = [...this.selection.state.multiSelected];
    const colors = new Set(
      ids
        .filter(id => this.notes.get(id))
        .map(id => TOPIC_COLORS.find(color => color === this.notes.get(id)?.color) ?? null)
    );
    const outside = (event: PointerEvent): void => {
      const target = event.target as Node | null;
      if (target && !pop.el.contains(target) && !opener.contains(target)) pop.close(false);
    };
    const pop = openBatchColorPopover(host, opener, colors.size > 1 ? "mixed" : ([...colors][0] ?? null), ids.length, {
      onColor: color => {
        pop.close();
        this.enqueue(async () => {
          await this.changeSelectionColor(ids, color);
          // The write repainted the bar: the focus goes to its new Color button.
          if (!opener.isConnected)
            this.selectionBarEl?.querySelector<HTMLElement>('[data-card-action="batch-color"]')?.focus();
        });
      },
      onClose: () => {
        if (this.batchColorPop === pop) this.batchColorPop = null;
        pop.el.ownerDocument?.removeEventListener("pointerdown", outside, true);
      }
    });
    pop.el.style.left = `${opener.offsetLeft}px`;
    pop.el.ownerDocument?.addEventListener("pointerdown", outside, true);
    this.batchColorPop = pop;
  }
  /**
   * Sets (or, with null, clears) the colour of every selected topic in one undoable step (P1.9). It rechecks the Color
   * button's gates first (presentation, loading notes, an AI-locked or merging card; not the picture-book locks, a colour
   * is neither card AI nor structure): a refused write says why and writes nothing. Only the notes whose colour really changes are written; Map.md changes only
   * its viewport. Not changeTopicColor: that one is for a single card outside selection mode (markersEditable).
   */
  private async changeSelectionColor(ids: readonly string[], color: TopicColor | null): Promise<void> {
    if (!this.map) return;
    const ctx = this.cardActionContext(ids);
    const availability = actionsFor("toolbar", ctx).find(entry => entry.action.id === "batch-color")?.availability;
    if (!availability?.ok) {
      if (availability) new Notice(t(availability.reasonKey, ...(availability.reasonArgs ?? [])));
      return;
    }
    await this.recolorTopics(ids, color);
  }
  /**
   * The selection bar's Size popover (batch-popover.ts) above its button, as the Color one: each field shows the selection's
   * one width or height, or "Mixed" (an unset height: "Auto"). Apply closes it and resizes the selection.
   */
  private openBatchSize(opener?: HTMLElement): void {
    const open = this.batchSizePop;
    open?.close(false);
    this.batchColorPop?.close(false);
    const host = opener?.parentElement;
    if (open || !opener || !host || !this.map) return;
    const ids = [...this.selection.state.multiSelected];
    const roots = this.mapLayout.rootsOf(this.map);
    const nodes = this.map.nodes.filter(node => ids.includes(node.id) && !node.aimKind && !roots.has(node.id));
    const widths = new Set(nodes.map(node => node.width ?? CARD_WIDTH));
    const heights = new Set(nodes.map(node => node.height ?? null));
    const outside = (event: PointerEvent): void => {
      const target = event.target as Node | null;
      if (target && !pop.el.contains(target) && !opener.contains(target)) pop.close(false);
    };
    const state = {
      width: widths.size > 1 ? ("mixed" as const) : ([...widths][0] ?? CARD_WIDTH),
      height: heights.size > 1 ? ("mixed" as const) : ([...heights][0] ?? null)
    };
    const pop = openBatchSizePopover(host, opener, state, nodes.length, {
      onApply: change => {
        this.enqueue(async () => {
          await this.changeSelectionSize(ids, change);
          if (!opener.isConnected)
            this.selectionBarEl?.querySelector<HTMLElement>('[data-card-action="batch-size"]')?.focus();
        });
      },
      onClose: () => {
        if (this.batchSizePop === pop) this.batchSizePop = null;
        pop.el.ownerDocument?.removeEventListener("pointerdown", outside, true);
      }
    });
    pop.el.style.left = `${opener.offsetLeft}px`;
    pop.el.ownerDocument?.addEventListener("pointerdown", outside, true);
    this.batchSizePop = pop;
  }
  /**
   * Sets (or, with undefined, resets) the width and/or height of every selected card in one Map.md write and one undo step
   * (P1.9): only the keys in `change`, as resizeCard; an old AIM card is left out. It rechecks the Size button's gates first
   * (presentation, loading notes, an AI-locked or merging card, an AIM map): a refused write says why and writes nothing.
   */
  private async changeSelectionSize(ids: readonly string[], change: BatchSizeChange): Promise<void> {
    if (!this.map) return;
    const ctx = this.cardActionContext(ids);
    const availability = actionsFor("toolbar", ctx).find(entry => entry.action.id === "batch-size")?.availability;
    if (!availability?.ok) {
      if (availability) new Notice(t(availability.reasonKey, ...(availability.reasonArgs ?? [])));
      return;
    }
    const changed = (node: MapNode): boolean => {
      const next = { ...node };
      applyCardSize(next, change);
      return next.width !== node.width || next.height !== node.height;
    };
    const roots = this.mapLayout.rootsOf(this.map);
    const targets = new Set(
      this.map.nodes
        .filter(node => ids.includes(node.id) && !node.aimKind && !roots.has(node.id) && changed(node))
        .map(node => node.id)
    );
    if (!targets.size) return;
    const grew = this.drawCardSize(targets, change);
    await this.mapWrite.mapChange(map => {
      for (const node of map.nodes) if (targets.has(node.id)) applyCardSize(node, change);
      if (grew.size) this.mapLayout.tidyAfterResize(map, grew);
    }, false);
  }
  /**
   * The narrow bar along the canvas bottom: nothing until a card is picked, then "N selected", the toolbar actions of the card
   * action registry (Color, Size, Move to…, Merge, Research), More (everything else, ending with the gesture help) and Done. An action that
   * cannot run stays focusable (aria-disabled) and its reason is written on a line below the row. The canvas keeps its height
   * free (see `has-selection-bar`).
   */
  private renderSelectionBar(workspace: HTMLElement): HTMLElement {
    this.batchColorPop?.close(false);
    this.batchSizePop?.close(false);
    const selection = workspace.createDiv("vam-selection-bar");
    const count = this.selection.state.multiSelected.size;
    workspace.toggleClass?.("has-selection-bar", count > 0);
    workspace.toggleClass?.("has-selection-why", false);
    if (!count) {
      selection.addClass("is-empty");
      return selection;
    }
    const names = [...this.selection.state.multiSelected].map(id => this.notes.get(id)?.title).filter(Boolean);
    const countLabel = selection.createSpan({ text: t("ui.selected_count_0", count) });
    countLabel.setAttr("dir", "auto");
    countLabel.setAttr("role", "status");
    countLabel.setAttr(
      "aria-label",
      t("ui.selected_0_1_2", count, names.slice(0, 2).join(t("ui.list_separator")), names.length > 2 ? "…" : "")
    );
    const context = this.cardActionContext([...this.selection.state.multiSelected]);
    // A picture-book run that owns the map takes the AI actions away, and while it plans or writes also Move to (bookLock).
    const entries = actionsFor("toolbar", context).filter(entry => !this.offForBook(entry.availability));
    const reasons: string[] = [];
    const addMore = (): void => {
      const more = this.button(selection, t("ui.selection_more"), () => {});
      more.setAttr("aria-label", t("ui.selection_more_hint"));
      more.setAttr("aria-haspopup", "menu");
      more.addClass("vam-selection-more");
      more.addEventListener("click", event => this.openSelectionMoreMenu(event, count));
    };
    // Merge · Research | Color Size Move to | ⋯ Done: a divider falls between groups of the bar.
    let lastGroup: number | null = null;
    for (const { action, availability } of entries) {
      if (lastGroup !== null && action.group !== lastGroup)
        selection.createSpan({ cls: "vam-selection-sep", attr: { "aria-hidden": "true" } });
      lastGroup = action.group;
      if (action.id === "finish-selection") addMore();
      // Not natively disabled: a disabled button cannot take focus, so keyboard and screen-reader users could not read why.
      const reasonText = availability.ok ? "" : t(availability.reasonKey, ...(availability.reasonArgs ?? []));
      const button = this.button(selection, t(titleKeyFor(action, "toolbar", context)), () => {
        if (reasonText) new Notice(reasonText);
        else action.run(context, { opener: button });
      });
      if (action.id === "batch-color" || action.id === "batch-size") {
        button.setAttr("data-card-action", action.id);
        button.setAttr("aria-haspopup", "dialog");
      }
      if (reasonText) {
        button.setAttr("aria-disabled", "true");
        button.setAttr("title", reasonText);
        if (!reasons.includes(reasonText)) reasons.push(reasonText);
      }
      // The main action follows the count: Merge for two or more (its label stays plain "Merge"), Research for one.
      if (action.id === "merge") {
        if (count > 1) button.addClass("mod-cta");
      } else if (action.id === "multi-research") {
        button.setAttr("aria-label", count > 1 ? t("ui.research_0_topics", count) : t("ui.research_one_topic"));
        if (count === 1) button.addClass("mod-cta");
      } else if (action.id === "finish-selection") {
        // Esc does the same as Done (onMapKeydown ends the selection mode); the key shows on the button.
        button.setAttr("aria-label", t("ui.finish_topic_selection"));
        button.createSpan({ cls: "vam-selection-key", text: "Esc" });
      }
    }
    if (reasons.length) {
      selection.addClass("has-why");
      selection.createSpan({ cls: "vam-selection-why", text: reasons.join(" ") });
      workspace.toggleClass?.("has-selection-why", true);
    }
    return selection;
  }
  /** The action is off because a picture-book run owns the map: the bar and its More leave such an action out. */
  private offForBook(availability: CardAvailability): boolean {
    return !availability.ok && availability.reasonKey === CARD_ACTION_REASONS.bookLock;
  }
  /** What the narrow selection bar has no room for: Synthesize, Copy to…, frame, summary bracket, AI lock, then Remove (a warning row, last). */
  private openSelectionMoreMenu(event: MouseEvent, count: number): void {
    const menu = this.newMenu();
    const context = this.cardActionContext([...this.selection.state.multiSelected]);
    const entries = actionsFor("more", context).filter(entry => !this.offForBook(entry.availability));
    const lockable = [...this.selection.state.multiSelected]
      .map(id => this.map?.nodes.find(node => node.id === id))
      .filter(
        (node): node is MapNode => !!node && !this.cardContext.isArgumentCard(node.id) && !!this.notes.get(node.id)
      );
    const locked = lockable.filter(node => this.notes.get(node.id)?.aiLocked === true).length;
    entries.forEach(({ action, availability }, index) => {
      if (index && entries[index - 1].action.group !== action.group) menu.addSeparator();
      let title = t(titleKeyFor(action, "more", context), count);
      // A mixed selection says how many are locked; a click locks the rest (all locked: unlocks all).
      if (action.id === "ai-lock-selected" && locked && locked < lockable.length)
        title += ` (${t("ui.ai_locked_some_0_1", locked, lockable.length)})`;
      menu.addItem(item => {
        item
          .setTitle(title)
          .setIcon(action.iconFor?.(context) ?? action.icon)
          .setDisabled(!availability.ok)
          .onClick(() => action.run(context, {}));
        if (action.warning) item.setWarning(true);
        if (!availability.ok) {
          // The reason goes under the greyed row (a menu item has no subtitle of its own).
          const dom = (item as unknown as { dom?: HTMLElement }).dom;
          const why = t(availability.reasonKey, ...(availability.reasonArgs ?? []));
          dom?.setAttr?.("title", why);
          dom?.addClass?.("vam-menu-item-has-why");
          dom?.createDiv?.({ cls: "vam-menu-item-why", text: why });
        }
      });
    });
    menu.showAtMouseEvent(event);
  }
  private async clearPendingSuggestions(path: string): Promise<void> {
    this.plugin.topicRuns.dropPending(path);
    this.plugin.pendingResearchOptions.delete(path);
    try {
      await this.plugin.topicRuns.flushPending();
    } catch (error) {
      throw new Error(this.plugin.recordFailure(t("ui.expansion_suggestions_changed_open_them_again"), error));
    }
  }
  private async clearPartialSuggestions(path: string, partial: PartialChildBatchError): Promise<void> {
    try {
      await this.clearPendingSuggestions(path);
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error);
      throw new PartialChildBatchError(`${partial.message} ${detail}`);
    }
  }
  private referenceSourcePaths(note: Note, ownerPath: string): string[] {
    if (note.sourcePaths.length) return [...new Set(note.sourcePaths)];
    const markers = [
      "### 整合來源（保存內容）",
      "### 萃取來源（強連結備份）",
      "### 萃取來源（弱連結）",
      "### 合併來源"
    ];
    const marker = markers.find(value => note.detail.includes(value));
    if (!marker) return [];
    const section = note.detail.slice(note.detail.indexOf(marker) + marker.length);
    const paths = [...section.matchAll(/\[\[([^\]|#]+)(?:[|#][^\]]*)?\]\]/g)].map(match => {
      const link = match[1],
        direct = link.endsWith(".md") ? link : `${link}.md`;
      if (this.app.vault.getAbstractFileByPath(direct) instanceof TFile) return direct;
      return this.app.metadataCache.getFirstLinkpathDest(link, ownerPath)?.path ?? direct;
    });
    return [...new Set(paths)];
  }
  /** The nearest picture root above this card that has a purpose, or undefined. */
  private imagePurposeAbove(node: MapNode): Note | undefined {
    for (const item of this.ancestorChain(node).reverse()) {
      if (!this.isImageRootId(item.id)) continue;
      const note = this.notes.get(item.id);
      if (note?.prompt.trim()) return note;
    }
    return undefined;
  }
  /** What the map shows: the true sets, empty while 全部研究 or a batch runs. */
  shownChanges(): { changed: Set<string>; affected: Set<string> } {
    return this.runAvailability.treeRunActive()
      ? { changed: new Set(), affected: new Set() }
      : this.treeAlignment.treeChanges();
  }
  // ---- AI cards and "run all" ------------------------------------------------------------------------------------------
  private livingRunState?: LivingRunControl;
  /** The AI card rounds of this view and each card's status (living-run.ts). */
  private get livingRun(): LivingRunControl {
    return (this.livingRunState ??= new LivingRunControl({
      app: () => this.app,
      session: () => this.session,
      plugin: () => this.plugin,
      cardContext: () => this.cardContext,
      runAvailability: () => this.runAvailability,
      cardRuns: () => this.cardRuns,
      closed: () => this.closed,
      notesLoading: () => this.notesLoading(),
      presentation: () => this.presentation,
      render: () => this.render(),
      hydrate: () => this.mapWrite.hydrate(),
      mapNodeById: id => this.mapNodeById(id),
      captureMapSession: () => this.captureMapSession(),
      updateHistoryButtons: () => this.updateHistoryButtons()
    }));
  }
  /** The tree lines this view marked and the overlay lines it added for the selected card's dependencies. */
  private depMarks: SVGPathElement[] = [];
  private depOverlays: SVGPathElement[] = [];

  private aiStatusTip(node: MapNode, note: Note, status: AiCardStatus): string {
    if (status === "running") {
      const progress = this.plugin.researchProgress?.get(node.path);
      return progress ? this.researchStageClock.researchStageText(progress) : t("ui.ai_running");
    }
    const lines = [t(`ui.ai_card_status_${status}`)];
    if (note.livingNode?.lastSuccessfulCheck)
      lines.push(t("ui.living_node_last_success") + ": " + note.livingNode.lastSuccessfulCheck);
    if (note.livingNode?.lastAttempt) lines.push(t("ui.living_node_last_attempt") + ": " + note.livingNode.lastAttempt);
    if ((status === "failed" || status === "blocked") && this.livingRun.promptEntryOf(node.id)?.reason)
      lines.push(this.livingRun.promptEntryOf(node.id)!.reason!);
    return lines.join("\n");
  }
  /**
   * What an AI card shows: a grey star before its name, its question (first line) under the name, and one state glyph after the
   * name (none when it is up to date; the lock button takes the place when locked). Safe to call again on the same card.
   */
  private paintPromptState(
    card: HTMLElement,
    header: HTMLElement,
    node: MapNode,
    note: Note | undefined,
    toolbarContext?: CardActionContext
  ): void {
    promptChips.get(header)?.forEach(chip => chip.remove());
    promptChips.delete(header);
    delete card.dataset.aiCard;
    if (aiCardsHidden() || !note || !isAiCard(note)) return;
    card.dataset.aiCard = "true";
    const title = card.querySelector<HTMLElement>(".vam-card-title");
    const parts: HTMLElement[] = [];
    const status = this.livingRun.aiStatusOf(node.id) ?? "pending";
    // Failed, blocked or stopped knowledge may also be out of date: both are said.
    const shown: AiCardStatus[] = [status];
    if (
      (status === "failed" || status === "blocked" || status === "stopped") &&
      livingShownValidity(this.livingRun.livingValidity.get(node.id), note.livingNode?.damaged) === "stale"
    )
      shown.push("stale");
    const names: string[] = [t("ui.ai_card"), ...shown.map(each => t(`ui.ai_card_status_${each}`))];
    if (title) {
      const star = createSpan({ cls: "vam-ai-star", attr: { role: "img", "aria-label": t("ui.ai_card") } });
      setIcon(star, "sparkles");
      title.prepend(star);
      parts.push(star);
      if (status === "pending" && note.aiLocked !== true) {
        const glyph = createSpan({ cls: `vam-ai-glyph vam-ai-glyph-${status}` });
        glyph.setAttr("title", this.aiStatusTip(node, note, status));
        title.appendChild(glyph);
        parts.push(glyph);
      }
      let questionLine: HTMLElement | undefined;
      const question =
        splitPrompt(note.prompt)
          .question.split(/\r?\n/)
          .find(line => line.trim()) ?? "";
      if (question) {
        const line = createEl("p", { cls: "vam-ai-question is-clickable", text: question.trim() });
        line.setAttr("title", question.trim());
        line.setAttr("dir", "auto");
        line.addEventListener("pointerdown", event => event.stopPropagation());
        line.addEventListener("dblclick", event => event.stopPropagation());
        line.addEventListener("click", event => {
          event.stopPropagation();
          this.whenEditing(() => this.openAiCardPopover(node));
        });
        title.after(line);
        parts.push(line);
        questionLine = line;
      }
      const reasonKey = status === "running" ? undefined : livingReasonKey(note.livingNode);
      // A card under trial is skipped by the batch without being stamped, so its skip line lives only in the batch.
      const entry = this.livingRun.promptEntryOf(node.id);
      const reason = reasonKey
        ? t(reasonKey)
        : status !== "running" && entry?.status === "idle" && entry.reason === t("ui.living_node_trial_skipped")
          ? entry.reason
          : undefined;
      if (reason) {
        const line = createEl("p", { cls: "vam-ai-reason", text: reason });
        const code = reasonKey ? note.livingNode?.reasonCode : undefined;
        line.setAttr("title", code ? reason + "\n" + t("ui.living_node_trial_reason_code_0", code) : reason);
        line.setAttr("dir", "auto");
        (questionLine ?? title).after(line);
        parts.push(line);
      }
    }
    // Progress and trouble say so in the header with a mark and words, never by colour alone; done and suggested say nothing
    // here (the lock label takes the place when locked).
    if (status !== "done" && status !== "pending" && (note.aiLocked !== true || status === "skipped")) {
      let anchor = header.querySelector<HTMLElement>(":scope > input");
      for (const each of shown) {
        const chip = createSpan({ cls: `vam-status vam-status-${each}`, text: t(`ui.ai_card_status_${each}`) });
        chip.setAttr("title", this.aiStatusTip(node, note, each));
        if (anchor) anchor.after(chip);
        else header.prepend(chip);
        anchor = chip;
        parts.push(chip);
      }
    }
    // The toolbar's first button follows the state (B08): Run, or Stop while the AI works on the card (the header keeps its
    // own Stop, decision #39).
    const tools = cardToolbars.get(card);
    if (tools) this.repaintRunTool(tools, node, toolbarContext);
    promptChips.set(header, parts);
    const named = cardLabels.get(card)?.textContent;
    const state = names.join(", ");
    if (named && !named.endsWith(state)) this.labelCard(card, t("ui.topic_card_label_0_1", named, state));
  }
  private async startSynthesis(
    node: MapNode,
    options: TaskOptions,
    direction: string | null,
    failed: (message: string) => void,
    accepted: () => void,
    observer?: SynthesisObserver & { onWritten?: () => void }
  ): Promise<void> {
    if (!this.map) {
      failed(t("ui.no_mind_map_is_available"));
      return;
    }
    await this.plugin.topicRuns.startTopicSynthesis(this, node.path, {
      mapPath: this.path,
      mapId: this.map.id,
      options,
      direction,
      failed,
      accepted,
      observer,
      changed: () => this.render(),
      directions: (runOptions, found, fail, markAccepted) =>
        this.topicIntegration.proposeIntegrationDirections(node, runOptions, found, fail, markAccepted),
      draft: (runOptions, chosen, drafted, fail, markAccepted) =>
        this.topicIntegration.integrateChildren(node, runOptions, chosen, drafted, fail, markAccepted),
      undoMark: () => this.history.undoEntry,
      written: previous =>
        this.noteRecord.undoNotice(
          t("ui.synthesis_written_0", this.notes.get(node.id)?.title ?? ""),
          previous as Action | undefined
        )
    });
  }
  private discardSynthesis(node: MapNode): void {
    if (this.notesLoading()) return;
    if (!this.plugin.topicRuns.discardSynthesis(this, node.path)) return;
    this.render();
  }
  private retrySynthesis(node: MapNode): void {
    if (this.notesLoading()) return;
    const task = this.plugin.topicRuns.syntheses(this).topics.get(node.path);
    if (!task || (task.state !== "failed" && task.state !== "cancelled")) return;
    void this.plugin.repo.readNote(node.path, this.map ?? undefined).then(note =>
      this.plugin.confirmAiUsage(task.options.runOnce?.model || note.model, async () => {
        await this.startSynthesis(
          node,
          { ...task.options, continuesDirections: task.step === "draft" },
          task.step === "directions" ? null : task.direction,
          message => new Notice(message),
          () => {}
        );
      })
    );
  }
  /** Opens the synthesis dialog for the selected topics, or for the waiting task's topics with its directions. */
  private openSelectionSynthesis(pending: SelectionSynthesisTask | null): void {
    if (this.notesLoading()) return;
    if (!this.map) return;
    const nodes =
      pending?.sources ??
      [...this.selection.state.multiSelected]
        .map(id => this.map!.nodes.find(node => node.id === id))
        .filter((node): node is MapNode => !!node);
    const cardNames = nodes.map(node => this.notes.get(node.id)?.title ?? node.path);
    const sources = this.taskSourceSettings();
    const settings = this.plugin.settings;
    // The styles are read again first (#38), so the line shows a style file made since the last run.
    this.enqueue(async () => {
      const current = await this.mapStyle(settings.language, { kind: "topic" });
      // The read-only references hanging on the selected cards are synthesized too (P4.6). They are read once here: the
      // dialog names exactly the ones the run sends (an unnamed one is not sent). An original with an empty title is still
      // listed, by its note name, so the set sent matches what the save check reads again.
      const refs = this.selectionSynthesis.recombinedRefs(nodes);
      const found = refs.length
        ? await resolveKnowledgeRefs(refs, this.plugin.repo.knowledgeRefIO()).catch(
            () => new Map<string, RefResolution>()
          )
        : new Map<string, RefResolution>();
      const listed = new Map<string, RefResolution>();
      const refNames = refs.flatMap(ref => {
        const resolution = found.get(ref.id);
        if (!resolution?.ok) return [];
        const title = referenceTitle(resolution) ?? resolution.notePath.split("/").at(-1)?.replace(/\.md$/, "");
        listed.set(ref.id, resolution);
        return [`${t("ui.knowledge_ref_export_prefix")} ${title}`];
      });
      const names = [...cardNames, ...refNames];
      const dialog = new NextStepModal(
        this.app,
        this.plugin,
        (options, direction, failed, accepted, observer) =>
          this.selectionSynthesis.startSelectionSynthesis(
            nodes,
            options,
            direction,
            failed,
            accepted,
            observer,
            undefined,
            listed
          ),
        {
          names,
          initialTitle:
            pending?.title ??
            synthesisDefaultName(resolveMapTextLanguage(this.map, this.plugin.settings.language), cardNames),
          defaultDirection: t("ui.identify_shared_conclusions_key_differences_tradeoffs_and_ne"),
          background: this.backgroundHooks(this.selectionTaskKey()),
          fields: {
            sources,
            currentStyle: current.recipe.name,
            ...this.outputLanguageMemory()
          },
          ...(pending
            ? {
                pending: {
                  directions: pending.directions,
                  discard: () => this.selectionSynthesis.discardSelectionSynthesis()
                }
              }
            : {})
        }
      );
      this.openMapModal(dialog);
    });
  }
  private async saveIntegratedNode(
    title: string,
    sources: MapNode[],
    goal: string,
    rules: string,
    model: string,
    result: AiResult,
    language: ContentLanguage,
    task: SelectionSynthesisTask,
    context: TaskContext
  ): Promise<void> {
    if (
      !this.map ||
      this.plugin.topicRuns.syntheses(this).selection !== task ||
      this.closed ||
      task.controller.signal.aborted ||
      this.path !== task.mapPath ||
      this.map.id !== task.mapId ||
      task.state !== "applying"
    )
      throw new Error(t("ui.the_topic_changed_the_synthesis_draft_was_not_saved"));
    // The references are taken again: one added or removed since the run started changes the sources, so nothing is saved.
    const latest = await this.selectionSynthesis.recombinationGroup(
      sources,
      this.selectionSynthesis.recombinedRefs(sources),
      task.options.synthesisContent === "summary" ? "summary" : "strong",
      task.options.outputLanguage
    );
    if (
      documentsSnapshot(latest.documents) !== task.sourceContent ||
      sources.some(source => !this.map?.nodes.some(node => node.id === source.id && node.path === source.path))
    )
      throw new Error(t("ui.the_topic_changed_the_synthesis_draft_was_not_saved"));
    const concluded = this.relationsEnabled();
    const detailTemplate = (await this.mapStyle(language, { style: task.options.noteStyle, kind: "topic" })).template;
    // One write with the finished content: a crash can never leave an empty shell for startup adoption to list (F06-z).
    const integrated = await this.plugin.repo.createNote(
      sanitizeModelTitle(title),
      model,
      this.map,
      this.path,
      "workspace",
      {
        // A synthesis is a conclusion drawn from its sources (ordinary maps only; AIM has its own kinds).
        ...(concluded ? { topicKind: "conclusion" as const } : {}),
        complete: {
          patch: {
            summary: result.summary,
            ...(result.preview ? { autoPreview: result.preview } : {}),
            detail: dedupeImageEmbeds(
              canonicalDetail(guardInlineHtmlLinks(result.detail), noteLanguageOf(language), detailTemplate)
            ),
            aiDetail: "result",
            visualReferences: visualReferencesMarkdown(result.visualReferences, noteLanguageOf(language)),
            prompt: goal,
            // Every note it was read from, the references' originals included.
            sourcePaths: latest.documents.map(document => document.path),
            status: "completed",
            ...formatIssuesPatch(result.formatIssues, this.plugin.settings.language)
          },
          options: { detailTemplate, newVisualReferences: true }
        }
      }
    );
    try {
      integrated.parentId = null;
      const previousEntry = this.history.undoEntry;
      try {
        await this.mapWrite.mapChangeSnapshots(
          map => {
            map.nodes.push(integrated);
            // The new conclusion links back to every source it was drawn from ("derived from").
            if (concluded)
              for (const source of sources) {
                const link = { kind: "derives_from" as const, from: integrated.id, to: source.id };
                if (relationAllowed(map.topicRelations ?? [], link))
                  setTopicRelations(map, [...(map.topicRelations ?? []), link]);
              }
            // Placed like any new top-level card (P1.4): clear of every card, and no existing card moves.
            map.nodes = arrangeNewTree(
              map.nodes,
              integrated.id,
              new Set([integrated.id]),
              this.mapLayout.cardHeightOf,
              layoutOf(map)
            );
          },
          true,
          [integrated.path]
        );
      } finally {
        // Also when the rebuild failed after the entry was pushed: the entry keeps its label.
        const pushed = this.history.undoEntry;
        if (pushed && pushed !== previousEntry) pushed.label = t("ui.confirm_new_synthesis_topic");
      }
      this.plugin.topicRuns.clearSelection(this);
      this.selection.afterSynthesis(integrated.id);
      // The layout replaced the card object, so the camera is aimed at the placed one.
      Object.assign(
        integrated,
        this.map.nodes.find(node => node.id === integrated.id)
      );
      await this.mapWrite.hydrate();
      this.render();
      this.focusNode(integrated);
      try {
        // Best effort: a note that was written is never put at risk by the diagram step.
        const savedNote = await this.plugin.repo.readNote(integrated.path, this.map ?? undefined);
        this.noteRecord.queueCharts({
          path: integrated.path,
          saved: savedNote,
          context,
          detail: savedNote.detail,
          formatIssues: result.formatIssues,
          model,
          language,
          template: detailTemplate
        });
      } catch (error) {
        console.warn("Visual Agent Map chart step", error);
      }
    } catch (error) {
      const disk = await this.plugin.repo.readMap(this.path);
      if (!disk.nodes.some(node => node.id === integrated.id)) {
        const parked = await this.plugin.repo.moveUnique(
          integrated.path,
          this.plugin.repo.topicFolder(this.path, "Unassigned")
        );
        await this.plugin.repo.setLifecycle(parked, disk.id, "", "unassigned");
        await this.plugin.rebuildDerivedData();
      } else {
        this.plugin.topicRuns.clearSelection(this);
        this.session.adopt(disk);
        Object.assign(
          integrated,
          disk.nodes.find(node => node.id === integrated.id)
        );
        this.selection.afterSynthesis(integrated.id);
        try {
          await this.plugin.rebuildDerivedData();
          await this.mapWrite.hydrate();
          this.render();
          this.focusNode(integrated);
        } catch {
          this.render();
          new Notice(t("ui.synthesis_saved_refresh_failed"));
        }
        return;
      }
      throw error;
    }
  }
  /** The zoom the selected card's tool row was last fitted at. */
  private toolsZoom: number | null = null;
  /** Only puts the viewport on the stage; measures nothing, so it is safe while a repaint is still drawing cards. */
  private applyStageTransform(): void {
    if (!this.map || !this.mapCanvas.stageEl) return;
    const { x, y, zoom } = this.map.viewport;
    this.mapCanvas.stageEl.style.transform = `translate(${x}px, ${y}px) scale(${zoom})`;
    // The stylesheet counter-scales each card's tool row by this, so its buttons stay a tappable size when zoomed out.
    this.mapCanvas.stageEl.style.setProperty("--vam-zoom", String(zoom));
    // Below this zoom the tool rows are hidden (they would cover neighbouring cards), see styles.css.
    this.mapCanvas.viewportEl?.toggleClass("is-zoomed-out", zoom < TOOLS_MIN_ZOOM);
    // The zoom tier (overview / normal / detail) is a class on the viewport: toggled only when the tier changes or the viewport element is new.
    const tier = nextZoomTier(this.mapCanvas.zoomTier, zoom);
    if (tier !== this.mapCanvas.zoomTier || this.mapCanvas.zoomTierEl !== this.mapCanvas.viewportEl) {
      const was = this.mapCanvas.zoomTier;
      this.mapCanvas.zoomTier = tier;
      this.mapCanvas.zoomTierEl = this.mapCanvas.viewportEl ?? null;
      // Entering detail: the cards are still at their normal height, so it is read before the class makes them taller.
      // Overview holds them too: its title is laid over the card and no longer gives the card its height.
      if (tier !== "normal" && was !== "overview" && was !== "detail") this.holdDetailHeights(true);
      this.mapCanvas.viewportEl?.toggleClass("is-zoom-overview", tier === "overview");
      this.mapCanvas.viewportEl?.toggleClass("is-zoom-detail", tier === "detail");
      if (tier === "detail" && was !== "detail") this.remeasureDetailClips();
      if (tier === "normal" && (was === "overview" || was === "detail")) this.releaseDetailHeights();
    }
  }
  /**
   * B12-x: the detail tier shows more of a card inside its own frame; the frame keeps its normal height (nothing is pushed,
   * export and share read the same box). The card is held at that height and cuts the rest by the existing .is-clipped layout (fade and ellipsis).
   * `live`: read the heights from the DOM (entering the tier); otherwise from the last normal-zoom heights (cards painted inside the tier).
   */
  private holdDetailHeights(live: boolean): void {
    if (!this.mapCanvas.cardEls) return;
    // Reads first, writes after: no layout is forced between two cards.
    const held: Array<[HTMLElement, number]> = [];
    const unknown: HTMLElement[] = [];
    for (const [id, card] of this.mapCanvas.cardEls) {
      if (card.dataset.detailHold || card.style.height !== "") continue;
      const height = live
        ? card.offsetHeight
        : this.mapLayout.heightsSeenMap === this.map?.id
          ? this.mapLayout.heightsSeen.get(id)
          : undefined;
      if (height) held.push([card, height]);
      else if (!live) unknown.push(card);
    }
    // A map opened already zoomed out (or in) has no normal-zoom height yet: read it with the tier class off for one layout.
    const tierClass = this.mapCanvas.zoomTier === "overview" ? "is-zoom-overview" : "is-zoom-detail";
    if (
      unknown.length &&
      this.mapCanvas.viewportEl &&
      this.mapCanvas.zoomTier !== "normal" &&
      this.mapCanvas.zoomTierEl === this.mapCanvas.viewportEl
    ) {
      this.mapCanvas.viewportEl.toggleClass(tierClass, false);
      for (const card of unknown) if (card.offsetHeight) held.push([card, card.offsetHeight]);
      this.mapCanvas.viewportEl.toggleClass(tierClass, true);
    }
    for (const [card, height] of held) {
      card.style.height = `${height}px`;
      card.dataset.detailHold = "1";
      this.ensureClipParts(card);
    }
    if (!live) this.measureClippedBatch(held.map(([card]) => card));
    // The areas were drawn from the zoomed-out card heights; the cards now hold their normal ones.
    if (!live && held.length) this.drawTreeZones();
  }
  /** Cards with a set height changed their content lines too: their clipped state is looked at again after the class is on. */
  private remeasureDetailClips(): void {
    this.measureClippedBatch([...(this.mapCanvas.cardEls?.values() ?? [])].filter(card => card.style.height !== ""));
  }
  private releaseDetailHeights(): void {
    const remeasure: HTMLElement[] = [];
    for (const card of this.mapCanvas.cardEls?.values() ?? []) {
      if (card.dataset.detailHold) {
        card.style.removeProperty("height");
        delete card.dataset.detailHold;
        card.toggleClass("is-clipped", false);
      } else if (card.style.height !== "") remeasure.push(card);
    }
    this.measureClippedBatch(remeasure);
  }
  private transform(): void {
    if (!this.map || !this.mapCanvas.stageEl) return;
    const tierBefore = this.mapCanvas.zoomTier;
    this.applyStageTransform();
    // The detail tier gives summaries more lines, so card heights change: the lines between cards follow (no repaint, no tidy-up).
    if (this.mapCanvas.zoomTier !== tierBefore) this.drawEdges();
    this.topicChatRequest.topicChatOpen?.win.reposition();
    const { zoom } = this.map.viewport;
    if (zoom !== this.toolsZoom) {
      this.toolsZoom = zoom;
      // The open row was fitted at the old zoom: its max-width and shift would linger.
      const selected = this.selection?.state.selected;
      const card = selected ? this.mapCanvas.cardEls?.get(selected) : undefined;
      if (card) this.alignCardTools(card);
    }
    // Small enough that a name would only crowd the lines: the stylesheet hides every relation label on this attribute.
    if (zoom < RELATION_LABEL_MIN_ZOOM) this.mapCanvas.stageEl.setAttribute("data-relation-labels", "hidden");
    else this.mapCanvas.stageEl.removeAttribute("data-relation-labels");
    const tierWord =
      this.mapCanvas.zoomTier === "overview"
        ? ` ${t("ui.zoom_tier_overview")}`
        : this.mapCanvas.zoomTier === "detail"
          ? ` ${t("ui.zoom_tier_detail")}`
          : "";
    this.zoomLabel?.setText(`${Math.round(zoom * 100)}%${tierWord}`);
    this.zoomLabel?.setAttr("aria-label", t("ui.zoom_level_0_reset", `${Math.round(zoom * 100)}%${tierWord}`));
  }
  private saveViewport(): void {
    // The user moved the view while the notes were read: the final render must not clear the toolbar and shift it again.
    const frame = this.loadFrameViewport;
    const now = this.map?.viewport;
    if (this.notesLoading() && frame && now && (now.x !== frame.x || now.y !== frame.y || now.zoom !== frame.zoom))
      this.toolbarClearedFor = this.path;
    // One branch shown alone is a view-only state: its pan and zoom are not the map's saved view.
    if (this.branchFocus) return;
    // A hidden pane measures 0: nothing is requested from it (a camera move asked meanwhile is replayed when the tab is shown).
    // A save scheduled while the pane was shown was computed from a sized pane, so it is written even if the tab hides within the wait.
    if (this.mapCanvas.hiddenTab()) return;
    if (this.viewportTimer !== null) window.clearTimeout(this.viewportTimer);
    // A continuous pan or zoom writes Map.md once, after it stops; closing, switching maps and unload flush it at once.
    this.viewportTimer = window.setTimeout(() => {
      this.viewportTimer = null;
      this.queueViewportWrite();
    }, 500);
    this.plugin.viewportsPending?.add(this);
  }
  /** A viewport write skips the re-read of every note; saves that arrive while one waits in the queue join it. */
  private queueViewportWrite(): void {
    if (this.viewportQueued) return;
    this.viewportQueued = true;
    void this.plugin
      .mutate(
        async () => {
          this.viewportQueued = false;
          await this.persistViewport();
        },
        { sync: false }
      )
      .catch(() => {
        this.viewportQueued = false;
      });
  }
  /** Sends out what this view still has pending for its map (a pan or zoom not yet written). */
  private async flushPendingViewport(): Promise<void> {
    if (this.viewportTimer === null) return;
    window.clearTimeout(this.viewportTimer);
    this.viewportTimer = null;
    await this.persistViewport();
  }
  /** Unload: a pan or zoom still in its debounce, or queued behind other work, is written now. */
  flushViewportOnUnload(): void {
    if (this.viewportTimer === null && !this.viewportQueued) return;
    if (this.viewportTimer !== null) window.clearTimeout(this.viewportTimer);
    this.viewportTimer = null;
    void this.persistViewport().catch(() => undefined);
  }
  /** Pan/zoom writes only the viewport onto the current file, never this view's possibly older map copy. */
  private async persistViewport(): Promise<void> {
    this.plugin.viewportsPending?.delete(this);
    if (!this.map || !this.path) return;
    const path = this.path;
    const viewport = { ...(this.branchFocus?.viewport ?? this.map.viewport) };
    const written = await this.plugin.repo.updateViewport(path, viewport);
    // A late write for the previous map must not stamp the newly opened map.
    if (this.path !== path) return;
    // The write may stamp a derived field (legacy AIM content language); adopt it so the next change sees no conflict.
    const stamped = written?.aim?.contentLanguage;
    if (stamped !== undefined && this.map?.aim && this.map.aim.contentLanguage === undefined)
      this.map.aim.contentLanguage = stamped;
    const stampedOutput = written?.outputLanguage;
    if (stampedOutput !== undefined && this.map && this.map.outputLanguage === undefined)
      this.map.outputLanguage = stampedOutput;
  }
  private markCanvasHintSeen(): void {
    if (this.plugin.settings.canvasHintSeen) return;
    this.plugin.settings.canvasHintSeen = true;
    void this.plugin.saveSettings();
    if (this.selection.state.multiSelectMode) return;
    this.hintEl?.remove();
    this.hintEl = null;
  }
  /** Where −/+ zoom around: the selected card's centre while it is on the canvas, else (undefined) the canvas centre. */
  private selectionAnchor(): { x: number; y: number } | null {
    const selected = this.selection.state.selected;
    const rect = selected ? this.mapCanvas.cardEls.get(selected)?.getBoundingClientRect() : undefined;
    const view = this.mapCanvas.viewportEl?.getBoundingClientRect();
    if (!rect || !view) return null;
    const x = (rect.left + rect.right) / 2,
      y = (rect.top + rect.bottom) / 2;
    if (x < view.left || x > view.right || y < view.top || y > view.bottom) return null;
    return { x: x - view.left, y: y - view.top };
  }
  /** The percentage button: back to 100% around the selected card, which is brought into view if it ended up hidden. */
  private resetZoom(): void {
    if (!this.map) return;
    this.zoomBy(1 / this.map.viewport.zoom, this.selectionAnchor() ?? undefined);
    const selected = this.selection.state.selected;
    const node = selected ? this.map.nodes.find(item => item.id === selected) : undefined;
    const rect = selected ? this.mapCanvas.cardEls.get(selected)?.getBoundingClientRect() : undefined;
    const view = this.mapCanvas.viewportEl?.getBoundingClientRect();
    if (node && rect && view && isObscured(rect, view, this.floatingControlRects())) this.focusNode(node);
  }
  private zoomBy(factor: number, point?: { x: number; y: number }): void {
    if (!this.map || !this.mapCanvas.viewportEl) return;
    const center = point ?? {
        x: this.mapCanvas.viewportEl.clientWidth / 2,
        y: this.mapCanvas.viewportEl.clientHeight / 2
      },
      v = this.map.viewport;
    const zoom = Math.min(2, Math.max(0.25, v.zoom * factor)),
      ratio = zoom / v.zoom;
    v.x = center.x - (center.x - v.x) * ratio;
    v.y = center.y - (center.y - v.y) * ratio;
    v.zoom = zoom;
    this.transform();
    this.saveViewport();
  }
  /**
   * Drag-selects topics. `marquee-add` adds every card the box touches (existing picks stay); `marquee-subtract` removes
   * them; `marquee-enter` is the normal-mode Shift+drag: boxed cards are selected and topic selection starts, and a box
   * that touches nothing changes nothing.
   */
  private startMarquee(
    viewport: HTMLElement,
    event: PointerEvent,
    mode: "marquee-enter" | "marquee-add" | "marquee-subtract" = "marquee-add"
  ): void {
    const host = viewport.getBoundingClientRect();
    const startX = event.clientX,
      startY = event.clientY;
    const already = new Set(this.selection.state.multiSelected);
    const cards = Array.from(
      this.mapCanvas.stageEl?.querySelectorAll<HTMLElement>(".vam-node[data-node-id]") ?? []
    ).map(card => ({
      card,
      id: card.dataset.nodeId ?? "",
      rect: card.getBoundingClientRect()
    }));
    const box = viewport.createDiv("vam-marquee");
    box.setAttr("aria-hidden", "true");
    viewport.setPointerCapture(event.pointerId);
    viewport.addClass("is-marquee");
    let hits = new Set<string>();
    const move = (e: PointerEvent): void => {
      const left = Math.min(startX, e.clientX),
        right = Math.max(startX, e.clientX),
        top = Math.min(startY, e.clientY),
        bottom = Math.max(startY, e.clientY);
      box.style.left = `${left - host.left}px`;
      box.style.top = `${top - host.top}px`;
      box.style.width = `${right - left}px`;
      box.style.height = `${bottom - top}px`;
      const dragged = right - left > 3 || bottom - top > 3;
      hits = new Set();
      for (const item of cards) {
        const hit =
          dragged &&
          !!item.id &&
          item.rect.left < right &&
          item.rect.right > left &&
          item.rect.top < bottom &&
          item.rect.bottom > top;
        if (hit) hits.add(item.id);
        // Removal is outlined differently (dashed) so it never reads as an addition by colour alone.
        if (mode === "marquee-subtract") item.card.toggleClass("is-marquee-remove", hit && already.has(item.id));
        else item.card.toggleClass("is-marquee-hit", hit && !already.has(item.id));
      }
    };
    const up = (): void => {
      viewport.removeEventListener("pointermove", move);
      viewport.removeEventListener("pointerup", up);
      viewport.removeEventListener("pointercancel", up);
      viewport.removeClass("is-marquee");
      box.remove();
      for (const item of cards) {
        item.card.removeClass("is-marquee-hit");
        item.card.removeClass("is-marquee-remove");
      }
      if (!hits.size) return;
      const how = mode === "marquee-subtract" ? "subtract" : mode === "marquee-enter" ? "enter" : "add";
      const change = this.selection.marquee(hits, how, { canMultiSelect: true });
      // A box that changes nothing (nothing ticked to remove) repaints nothing.
      if (change.multiSelectModeChanged || change.touched.length) this.applySelectionChange(change);
    };
    viewport.addEventListener("pointermove", move);
    viewport.addEventListener("pointerup", up);
    viewport.addEventListener("pointercancel", up);
  }
  /** Safe area under the floating toolbar, measured so a wrapped toolbar is covered too. */
  private canvasInset(): number {
    const canvas = this.mapCanvas.viewportEl?.getBoundingClientRect?.();
    return canvas
      ? insetFromRects(
          canvas.top,
          this.contentEl?.querySelector<HTMLElement>(".vam-map-tools")?.getBoundingClientRect?.()
        )
      : 0;
  }
  /**
   * The four sides a programmatic viewport (Show all, focus) keeps clear: the toolbar above, the zoom bar below, and an
   * overlay chat panel on the left (a docked panel is not on the canvas, so it adds nothing). The card tool row is not counted.
   */
  private canvasInsets(): CanvasInsets {
    const canvas = this.mapCanvas.viewportEl?.getBoundingClientRect?.();
    if (!canvas) return { top: 0, right: 0, bottom: 0, left: 0 };
    const rectOf = (selector: string) =>
      this.contentEl?.querySelector<HTMLElement>(selector)?.getBoundingClientRect?.();
    return {
      top: insetFromRects(canvas.top, rectOf(".vam-map-tools")),
      right: 0,
      bottom: bottomInsetFromRects(canvas.bottom, rectOf(".vam-zoom-controls")),
      left: leftInsetFromRects(canvas.left, rectOf(".vam-map-chat.is-overlay"))
    };
  }
  /** Lifts a never-moved default viewport below the toolbar. In memory only; it is saved with the next real pan or zoom. */
  private applyInitialViewport(): void {
    if (!this.map) return;
    const inset = this.canvasInset();
    const viewport = initialViewport(this.map.viewport, inset);
    // Reading: the cards still have placeholder heights, so the clearing waits for the final render (in memory lift only).
    if (this.notesLoading()) {
      this.map.viewport = viewport;
      this.loadFrameViewport ??= { ...viewport };
      return;
    }
    this.loadFrameViewport = null;
    // Only the first paint of a map clears the toolbar: a later render must not move a view the user panned to.
    if (this.toolbarClearedFor === this.path) {
      this.map.viewport = viewport;
      return;
    }
    // A hidden pane has no toolbar to measure: the first paint that can see it does this.
    if (this.mapCanvas.hiddenTab()) {
      this.map.viewport = viewport;
      return;
    }
    this.toolbarClearedFor = this.path;
    this.map.viewport = clearToolbar(viewport, inset, this.topsUnderToolbar(this.map.viewport.zoom));
  }
  /** The map whose saved viewport was already lifted clear of the toolbar (see applyInitialViewport). */
  private toolbarClearedFor: string | null = null;
  /** The viewport of the loading frame: a different one at the next save means the user moved the view while reading. */
  private loadFrameViewport: { x: number; y: number; zoom: number } | null = null;
  /**
   * Screen tops (canvas coordinates) of the cards the saved viewport would draw under the toolbar. Computed from the
   * saved positions, as the stage is not transformed yet when this runs; a card's height is its laid-out height.
   */
  private topsUnderToolbar(zoomHint: number): number[] {
    const canvas = this.mapCanvas.viewportEl?.getBoundingClientRect?.();
    if (!this.map || !canvas) return [];
    // Only the tool group floats over the canvas top.
    const bars = [".vam-map-tools"].flatMap(selector => {
      const rect = this.contentEl?.querySelector<HTMLElement>(selector)?.getBoundingClientRect?.();
      return rect && rect.bottom > rect.top
        ? [
            {
              left: rect.left - canvas.left,
              right: rect.right - canvas.left,
              top: rect.top - canvas.top,
              bottom: rect.bottom - canvas.top
            }
          ]
        : [];
    });
    if (!bars.length) return [];
    const v = initialViewport(this.map.viewport, this.canvasInset());
    const zoom = v.zoom || zoomHint;
    const tops: number[] = [];
    const roots = this.mapLayout.rootsOf(this.map);
    for (const node of this.canvasNodes()) {
      const rootBox = this.mapLayout.imageRootBox(node.id, this.map, roots);
      const left = (rootBox?.x ?? node.x) * zoom + v.x,
        top = (rootBox?.y ?? node.y) * zoom + v.y;
      const height = rootBox?.h ?? (this.mapCanvas.cardEls.get(node.id)?.offsetHeight || 180);
      const rect = {
        left,
        top,
        right: left + (rootBox?.w ?? node.width ?? CARD_WIDTH) * zoom,
        bottom: top + height * zoom
      };
      if (bars.some(bar => rectsIntersect(rect, bar))) tops.push(top);
    }
    return tops;
  }
  /** `persist` false is keyboard navigation: the camera follows in memory and Map.md is not written. */
  private focusNode(target: MapNode, persist = true, measured = false): void {
    if (!this.map || !this.mapCanvas.viewportEl) return;
    const id = target.id;
    if (
      this.holdCamera(() => {
        const node = this.map?.nodes.find(item => item.id === id);
        if (node) this.focusNode(node, persist, measured);
      })
    )
      return;
    // `measured` (outline reveal): centre on the card's laid-out box; other callers keep the fixed +80 estimate.
    const card = measured ? this.mapCanvas.cardEls.get(id) : undefined;
    const rootBox = this.mapLayout.imageRootBox(id);
    const centre = rootBox
      ? { x: rootBox.x + rootBox.w / 2, y: rootBox.y + rootBox.h / 2 }
      : card?.offsetHeight
        ? { x: target.x + (card.offsetWidth || (target.width ?? CARD_WIDTH)) / 2, y: target.y + card.offsetHeight / 2 }
        : { x: target.x + (target.width ?? CARD_WIDTH) / 2, y: target.y + 80 };
    this.map.viewport = focusViewport(
      this.map.viewport,
      centre,
      { width: this.mapCanvas.viewportEl.clientWidth, height: this.mapCanvas.viewportEl.clientHeight },
      this.canvasInsets()
    );
    this.transform();
    if (persist) this.saveViewport();
  }
  private fitNotice: Notice | null = null;
  /** True while a framing action (fit) applies its viewport: tool-row placement must not pan the canvas then. */
  private framingViewport = false;
  private fit(): void {
    if (!this.map || !this.mapCanvas.viewportEl) return;
    const only = this.fitOnly;
    if (this.holdCamera(() => (only ? this.fitCards(only) : this.fit()))) return;
    const nodes = this.canvasNodes().filter(n => !only || only.has(n.id));
    const images = (this.map.canvasItems ?? []).filter(
      (item): item is ImageItem | AnnotatedImageItem => item.kind === "image" || isAnnotatedImage(item)
    );
    if (!nodes.length && (only || !images.length)) return;
    // Free text blocks (canvas-text-node decision #8) count too: fit must not hide what the user placed.
    const roots = this.mapLayout.rootsOf(this.map);
    const boxes = nodes.map(
      n =>
        this.mapLayout.imageRootBox(n.id, this.map, roots) ?? {
          x: n.x,
          y: n.y,
          w: n.width ?? CARD_WIDTH,
          h:
            this.mapCanvas.stageEl?.querySelector<HTMLElement>(`[data-node-id="${CSS.escape(n.id)}"]`)?.offsetHeight ??
            180
        }
    );
    // Show all takes in every image: a plain one the user placed must stay findable, and an annotated one gets its first anchor by right-clicking the picture.
    // Framing a ring (a reply's cards) takes in only its picture: with one to three cards it would otherwise be cut off.
    const ringImageIds = only
      ? new Set(
          ringMembers(this.map.canvasItems ?? [], this.map.nodes)
            .filter(member => only.has(member.topicId))
            .map(member => member.imageId)
        )
      : null;
    for (const item of images)
      if (!ringImageIds || ringImageIds.has(item.id)) boxes.push({ x: item.x, y: item.y, w: item.w, h: item.h });
    for (const item of only ? [] : (this.map.canvasItems ?? [])) {
      if (item.kind !== "text") continue;
      const text = item as TextItem;
      const el = this.mapCanvas.textEls.get(text.id);
      if (!el?.hasClass("is-free")) continue; // attached blocks follow their topic; a folded one is not drawn
      boxes.push({
        x: text.x,
        y: text.y,
        w: el.offsetWidth || text.width || TEXT_NODE_WIDTH,
        h: el.offsetHeight || TEXT_NODE_HEIGHT
      });
    }
    // Summary bracket text (summary-bracket decision #9): it sits beyond the brace tip and would be clipped otherwise.
    for (const el of only ? [] : this.mapCanvas.summaryEls.values()) {
      const text = el.querySelector<HTMLElement>(".vam-summary-text");
      const side = (["right", "left", "down", "up"] as const).find(each => el.hasClass(`is-side-${each}`));
      if (!text || !side) continue;
      const label = { x: parseFloat(text.style.left), y: parseFloat(text.style.top) };
      if (!Number.isFinite(label.x) || !Number.isFinite(label.y)) continue;
      boxes.push(summaryTextBox(side, label, text.offsetWidth, text.offsetHeight));
    }
    const minX = Math.min(...boxes.map(b => b.x)),
      maxX = Math.max(...boxes.map(b => b.x + b.w));
    const minY = Math.min(...boxes.map(b => b.y)),
      maxY = Math.max(...boxes.map(b => b.y + b.h));
    const fitBounds = { minX, minY, maxX, maxY };
    const fitSize = { width: this.mapCanvas.viewportEl.clientWidth, height: this.mapCanvas.viewportEl.clientHeight };
    const fitInset = this.canvasInsets();
    this.map.viewport = fitViewport(fitBounds, fitSize, fitInset);
    // transform() re-aligns the selected card's tool row, which may pan the canvas: not while the fitted viewport is being applied.
    this.framingViewport = true;
    try {
      this.transform();
    } finally {
      this.framingViewport = false;
    }
    this.saveViewport();
    // The zoom floor keeps text readable; when it holds some cards off screen, say so instead of hiding them silently.
    // Judged against the real canvas (not the area inside the toolbar insets), and one notice at a time.
    if (anyBoxOffscreen(boxes, this.map.viewport, fitSize)) {
      const hint = t("ui.fit_clamped");
      this.mapCanvas.announcer?.setText(hint);
      this.fitNotice?.hide();
      this.fitNotice = new Notice(hint);
    }
  }
  private setupPan(): void {
    const viewport = this.mapCanvas.viewportEl!;
    viewport.addEventListener(
      "wheel",
      event => {
        event.preventDefault();
        // The hint teaches drag and wheel; it goes once the user has used one of them (a zoom button does not count).
        this.markCanvasHintSeen();
        const rect = viewport.getBoundingClientRect();
        this.zoomBy(Math.exp(-event.deltaY * (event.deltaMode === 0 ? 0.002 : 0.04)), {
          x: event.clientX - rect.left,
          y: event.clientY - rect.top
        });
      },
      { passive: false }
    );
    viewport.addEventListener("pointerdown", event => {
      // Any press while Space is down (on a card too) turns the Space press into a drag, not a fold.
      if (this.spaceHeld) this.spacePendingNodeId = null;
      const target = event.target as Element;
      // A frame's label chip is its own target: panning would capture the pointer and retarget its double-click.
      if (
        target.closest(".vam-node") ||
        target.closest(".vam-text-node") ||
        target.closest(".vam-boundary-label") ||
        target.closest(".vam-summary") ||
        target.closest(".vam-summary-text") ||
        target.closest(".vam-knowledge-ref") ||
        target.closest(INTERACTIVE_SELECTOR) ||
        !this.map
      )
        return;
      // Normal mode: a drag pans, Shift+drag draws a selection box. Topic selection mode: a drag adds to the selection,
      // Option (Alt)+drag removes from it, and Space+drag or the middle button pans.
      const intent = canvasPointerIntent({
        button: event.button,
        integrationMode: this.selection.state.multiSelectMode,
        spaceHeld: this.spaceHeld,
        altKey: event.altKey,
        // AIM maps have no topic selection, so Shift+drag there is a plain pan.
        shiftKey: event.shiftKey && this.canSelectTopics()
      });
      if (intent === "marquee-enter" || intent === "marquee-add" || intent === "marquee-subtract") {
        this.startMarquee(viewport, event, intent);
        return;
      }
      if (intent !== "pan") return;
      if (event.button === 1) event.preventDefault();
      // A press on a picture selects that picture for the chat; on the empty canvas it clears the picture selection.
      const pressedImage = target.closest<HTMLElement>(".vam-canvas-image")?.dataset.itemId;
      const x = event.clientX,
        y = event.clientY,
        origin = { ...this.map.viewport };
      let moved = false;
      viewport.setPointerCapture(event.pointerId);
      viewport.addClass("is-panning");
      const move = (e: PointerEvent): void => {
        moved ||= Math.hypot(e.clientX - x, e.clientY - y) > 3;
        this.map!.viewport.x = origin.x + e.clientX - x;
        this.map!.viewport.y = origin.y + e.clientY - y;
        this.transform();
      };
      const up = (): void => {
        viewport.removeEventListener("pointermove", move);
        viewport.removeEventListener("pointerup", up);
        viewport.removeEventListener("pointercancel", up);
        viewport.removeClass("is-panning");
        this.saveViewport();
        if (moved) this.markCanvasHintSeen();
        if (!moved && event.button === 0) {
          // In multi-select a press on the empty canvas only ends a line selection; otherwise it clears the selection.
          if (this.selection.state.multiSelectMode) {
            this.selection.clickEmpty();
            this.syncRelationClasses();
          } else this.applySelectionChange(this.selection.clickEmpty());
          if (pressedImage) this.chatPicture.pickChatImage(pressedImage);
          else this.chatPicture.clearChatImage();
        }
      };
      viewport.addEventListener("pointermove", move);
      viewport.addEventListener("pointerup", up);
      viewport.addEventListener("pointercancel", up);
    });
  }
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
    if (this.mapSwitch.mapId !== this.map.id) {
      // The picture the chat was about belongs to the map it was on.
      this.chatPicture.clearChatImage();
      this.planPreview.clear();
      if (this.mapSwitch.carrying) {
        // The conversation opened this map itself (create_map, open_map): it goes along and its running turn goes on.
        this.mapSwitch.mapId = this.map.id;
      } else {
        // Another map opened some other way: the conversation belongs to the one it was about.
        this.chatLog.end("aborted", { reason: "map_switch" });
        this.chatControl.abortMapChat();
        this.mapChatConversation.planToken++;
        this.planPreview.clear();
        // The first map of the view has no conversation to leave: a switch turned on before the window was built stays on.
        const keepAutoApply = this.mapSwitch.mapId === "" && this.chatTurn.chatAutoApply;
        this.chat.reset();
        this.chatTurn.resetChatResearch();
        if (keepAutoApply) {
          this.chatTurn.chatAutoApply = true;
          this.chat.refreshAutoApply();
        }
        this.mapSwitch.mapId = this.map.id;
        this.chatLog.start();
      }
    }
    // The map's folder may have been renamed or moved: a record not written yet goes where the map is now.
    this.chatRecords?.setTarget(this.chatLog.target());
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
  /**
   * The tool group sits at the top left of the canvas. While the window is laid over a narrow pane it would be under the window,
   * so it moves to the window's right edge, as it sits beside a docked window.
   */
  private placeMapTools(): void {
    const tools = this.contentEl?.querySelector<HTMLElement>(".vam-map-tools");
    this.watchToolPlacement();
    if (tools) {
      // The canvas starts after the narrow edge the laid-over window leaves in place.
      const left = this.chat?.isOverlay ? this.chat.overlayWidth - CHAT_RAIL_WIDTH + CHAT_TOOLS_GAP : 0;
      tools.style.left = left > 0 ? `${left}px` : "";
    }
    // Last: the sources panel hangs from the header, whether or not the canvas has its tool group.
    this.layoutTopStack();
  }
  /**
   * Every layer that decides the stack is watched: tools, sources panel, canvas, zoom bar and hint (a collapsing sidebar
   * changes the canvas without any chat event). The watch is dropped when the view closes.
   */
  private watchToolPlacement(): void {
    const q = (selector: string) => this.contentEl?.querySelector?.<HTMLElement>(selector) ?? null;
    const sources = this.mapSourcesControl?.mapSourcesPanelEl;
    const targets = [
      q(".vam-map-tools"),
      sources?.isConnected === false ? null : sources,
      this.mapCanvas.viewportEl,
      q(".vam-zoom-controls"),
      q(".vam-canvas-hint")
    ].filter((el): el is HTMLElement => !!el);
    const same =
      targets.length === this.toolPlacementObserved.length &&
      targets.every((el, i) => el === this.toolPlacementObserved[i]);
    if (same) return;
    this.toolPlacementObserver?.disconnect();
    this.toolPlacementObserver = null;
    this.toolPlacementObserved = targets;
    const win = (targets[0]?.ownerDocument ?? this.contentEl?.ownerDocument)?.defaultView as
      (Window & { ResizeObserver?: typeof ResizeObserver }) | null | undefined;
    if (!targets.length || this.closed || typeof win?.ResizeObserver !== "function") return;
    this.toolPlacementObserver = new win.ResizeObserver(() => {
      if (!this.closed) this.placeMapTools();
    });
    for (const el of targets) this.toolPlacementObserver.observe(el);
  }
  private toolPlacementObserver: ResizeObserver | null = null;
  private toolPlacementObserved: HTMLElement[] = [];
  /**
   * The one place that places what hangs over the top of the canvas: the sources panel under its header button (height
   * limited). The tool group itself never moves: it keeps the stylesheet's top.
   */
  private layoutTopStack(): void {
    const sources = this.mapSourcesControl?.mapSourcesPanelEl;
    if (!sources || sources.isConnected === false) return;
    this.mapSourcesControl.placeMapSourcesPanel(sources);
    const room = this.sourcesRoom(sources);
    if (room !== null && typeof sources.style?.setProperty === "function") {
      sources.style.setProperty("--vam-sources-max", `${room}px`);
    }
  }
  /** Screen y the panels under the top stack must stay above: the zoom bar (with the status bar) or the hint, INSET_GAP clear. */
  private bottomLimit(overlay: HTMLElement | null | undefined, canvasHeight: number): number {
    const overlayRect = overlay?.getBoundingClientRect?.();
    const canvas = this.mapCanvas.viewportEl?.getBoundingClientRect?.();
    const hint = this.contentEl?.querySelector<HTMLElement>(".vam-canvas-hint")?.getBoundingClientRect?.();
    const clear = Math.max(
      this.canvasInsets().bottom,
      canvas ? bottomInsetFromRects(canvas.bottom, hint) : 0,
      INSET_GAP
    );
    return (canvas ? canvas.bottom : (overlayRect?.bottom ?? canvasHeight)) - clear;
  }
  /** Height the sources panel may take: from its header button's bottom edge (plus the gap) down to the same limit. */
  private sourcesRoom(panel: HTMLElement): number | null {
    const overlay = this.contentEl?.querySelector<HTMLElement>(".vam-canvas-overlay");
    const canvasHeight = overlay?.clientHeight ?? 0;
    const anchor = panel.parentElement?.getBoundingClientRect?.();
    if (!(canvasHeight > 0) || !anchor) return null;
    return Math.max(0, this.bottomLimit(overlay, canvasHeight) - anchor.bottom - SOURCES_PANEL_GAP);
  }
  /** Obsidian calls this when the pane's size changes. */
  onResize(): void {
    this.drawWhenShown();
    this.syncHeaderNarrow();
    this.syncReaderToggle();
    this.chatWindow.syncChatNarrow();
    this.fitKindShapes();
    this.syncStatusBarClearance();
    this.topicChatRequest.topicChatOpen?.win.reposition();
  }
  /**
   * Obsidian's status bar floats over the window's bottom-right corner. How far it reaches into the canvas and into the
   * chat is written as `--vam-status-clearance` (px), which the zoom controls, the canvas hint, the selection bar and the
   * chat body add to their bottom spacing. The bar changes size with the active note, so it is also watched.
   */
  private syncStatusBarClearance(): void {
    if (this.closed) return;
    const doc = this.contentEl?.ownerDocument;
    const status = doc?.querySelector?.(".status-bar") ?? null;
    if (status !== this.statusBarObserved) {
      this.statusBarObserver?.disconnect();
      this.statusBarObserver = null;
      this.statusBarObserved = status;
      const win = doc?.defaultView as (Window & { ResizeObserver?: typeof ResizeObserver }) | null | undefined;
      if (status && typeof win?.ResizeObserver === "function") {
        this.statusBarObserver = new win.ResizeObserver(() => this.syncStatusBarClearance());
        this.statusBarObserver.observe(status);
      }
    }
    const statusRect = status?.getBoundingClientRect?.() ?? null;
    for (const selector of [".vam-canvas", ".vam-map-chat"]) {
      const el = this.contentEl.querySelector<HTMLElement>(selector);
      if (typeof el?.getBoundingClientRect !== "function" || typeof el.style?.setProperty !== "function") continue;
      const clearance = statusBarClearance(el.getBoundingClientRect(), statusRect);
      el.style.setProperty("--vam-status-clearance", `${clearance}px`);
    }
    // The suggestion card's room ends above the zoom bar and hint, which this clearance moves.
    this.placeMapTools();
    // Last: a resize and the status bar (it grows when the reader makes a note active) both move the visible centre.
    this.recentreReveal();
  }
  /** Centres an outline reveal's card again on the visible area, while the reveal's window lasts. */
  private recentreReveal(): void {
    const reveal = this.revealResize;
    const revealed = reveal && Date.now() < reveal.until ? this.mapNodeById(reveal.id) : undefined;
    if (revealed) this.focusNode(revealed, false, true);
    else this.revealResize = null;
  }
  /** The command that opens or closes the chat window and leaves the keyboard in its message field. */
  toggleMapChat(): void {
    if (!this.chat) return;
    this.chat.toggleFromCommand();
  }
  /** Maps the user chose to start blank ("Create an empty mind map"): they show the empty canvas, not the opening screen. */
  private blankMapPaths = new Set<string>();
  /** The opening screen is already on an empty map: drop it and show that map's empty canvas. No new file, no name box, no AI. */
  private startBlankMap(): void {
    if (!this.map) return;
    this.blankMapPaths.add(this.path);
    // A message typed on the opening screen was meant for the AI; starting by hand leaves no stale draft in the chat.
    this.chat?.clearDraft();
    this.render();
    // The pressed button is gone; the keyboard goes to the empty canvas's "Add first topic" (the one way to add a topic by hand).
    this.contentEl.querySelector<HTMLElement>(".vam-empty .vam-empty-add")?.focus();
  }
  /**
   * The opening screen's "Hypothesis research…": the start window. Nothing runs until its start button, and by then the map may have
   * changed (a card added, another map in this tab, the view closed, a run already going), so the press is checked again.
   */
  private argumentFocusMapId: string | null = null;
  /** After a run was started from the opening screen: the keyboard goes to the proposition card once, when the argument map first shows. */
  private focusArgumentRootOnce(): void {
    const map = this.map;
    if (this.argumentFocusMapId === null || !map || map.id !== this.argumentFocusMapId || map.argumentMap === undefined)
      return;
    const read = readArgumentMap(map);
    if (read.kind !== "usable") return;
    const root = map.nodes.find(node => node.id === read.data.roles.proposition);
    if (!root) return;
    this.argumentFocusMapId = null;
    // focusNode only centres the camera: the keyboard is still in the opening screen's composer until the card takes it.
    this.focusNode(root);
    this.mapCanvas.cardEls.get(root.id)?.focus?.({ preventScroll: true });
  }
  /**
   * Sending from the opening screen's "Hypothesis research" tab: the run starts at once with the claim. Nothing starts when the
   * opening screen is gone, the map got cards or a research key, or a run is already going on this map.
   */
  private startArgumentFromTab(claim: string): void {
    const map = this.map;
    const text = claim.trim();
    if (!argumentEnabled(this.plugin) || this.closed || !map || !this.chatWindow.chatHero() || !text) return;
    const path = this.path;
    if (map.argumentMap !== undefined || map.nodes.length > 0 || this.plugin.argumentRuns.isRunning(path)) return;
    this.chat?.clearDraft();
    this.argumentFocusMapId = map.id;
    // The run is not awaited: its first checkpoint replaces the opening screen with the argument map. The model is the
    // current model: picking it in the composer's menu already set it.
    void this.plugin.argumentRuns.start(path, text).catch((error: unknown) => {
      this.argumentFocusMapId = null;
      if (error instanceof ArgumentRunError) new Notice(t("ui.argument_start_refused"));
    });
  }
  private chatHost(): MapChatHost {
    return {
      createEmptyMap: () => this.startBlankMap(),
      startBook: prefill => void this.startBookPipelineFromUi(prefill ? { prefill } : {}),
      hasChapters: () => !!this.map?.nodes.some(node => node.parentId),
      sendUpgrade: text => {
        const chat = this.chat;
        if (!chat || chat.isBusy || this.mapChatConversation.applying || this.closed) return;
        this.chatTurn.aiTargets = null;
        void this.chatControl.sendMapChat({ text, chips: [], selectedIds: [] });
      },
      bookReady: () => {
        const map = this.map;
        const roots = map?.nodes.filter(node => !node.parentId) ?? [];
        // One root topic with chapter cards under it, and no book run on the map yet; otherwise the first thing in the way.
        if (roots.length !== 1) return { ok: false, reason: "root" };
        if (!map?.nodes.some(node => node.parentId === roots[0].id)) return { ok: false, reason: "empty" };
        if (readBookPipeline(map).kind !== "absent") return { ok: false, reason: "exists" };
        return { ok: true };
      },
      ...(argumentEnabled(this.plugin)
        ? { startArgumentResearch: (claim: string) => this.startArgumentFromTab(claim) }
        : {}),
      argumentCalls: () => WORST_CASE_AI_CALLS,
      topicTitle: id => this.chatTopicTitle(id),
      comparisonSaveBlock: (comparison, anchor) => this.comparisons.block(comparison, anchor),
      saveComparison: (comparison, anchor) => this.comparisons.save(comparison, anchor),
      selectedIds: () => this.chatControl.chatSelectionIds(),
      deselectTopic: id => this.applySelectionChange(this.selection.deselect(id), { keepChatImage: true }),
      send: () => {
        // A new message of the user starts a new piece of work: the AI's earlier picks no longer stand in for "the selection".
        this.chatTurn.aiTargets = null;
        void this.chatControl.sendMapChat();
      },
      stop: () => this.stopMapChat(),
      steer: () => this.steerMapChat(),
      modelChoices: () => this.chatModelChoices(),
      model: () => this.plugin.settings.treeModel,
      setModel: model => {
        void this.plugin.setTreeModel(model);
      },
      watchModels: changed => {
        const stopDiscovery = this.plugin.subscribeModelDiscovery(changed);
        const stopCurrent = this.plugin.subscribeTreeModel(changed);
        void this.plugin.refreshModelDiscovery("codex");
        void this.plugin.refreshModelDiscovery("claude");
        return () => {
          stopDiscovery();
          stopCurrent();
        };
      },
      retry: origin => {
        void this.chatControl.sendMapChat(origin);
      },
      resumeChain: message => this.resumeChatChain(message),
      rerunBatch: message => {
        void this.chatResearch.rerunChatBatch(message).catch(error => errorNotice(error));
      },
      modelName: id => this.plugin.modelLabel(id || this.plugin.treeModelChoice().model),
      planReview: () => reviewRun(this.map) !== undefined || replanRun(this.map) !== undefined,
      resolveLink: link => {
        const file = this.app.metadataCache.getFirstLinkpathDest(link, this.sourceMarkdownFile()?.path ?? "");
        return file && file.extension === "md" ? file.path : null;
      },
      activeNotePath: () => this.sourceMarkdownFile()?.path ?? null,
      visibleNotePath: () => this.visibleMarkdownFile()?.path ?? null,
      openLink: (href, newLeaf) => {
        void this.app.workspace.openLinkText(href, this.path, newLeaf);
      },
      activeElement: () => this.contentEl.ownerDocument?.activeElement ?? null,
      layoutChanged: () => this.chatWindow.layoutChanged(),
      width: () => this.chatWindow.chatWidth(),
      widths: setWidth => this.chatWindow.chatWidths(setWidth),
      stateChanged: () => this.refreshEmptyMap(),
      image: () => this.chatPicture.chatImage(),
      imageNotice: () => this.chatPicture.chatImageNotice(),
      watchImage: changed => this.chatPicture.watchChatImage(changed),
      imageMode: () => this.chatControl.chatImageMode(),
      setImageMode: mode => {
        if (this.plugin.settings.mapChatImageMode === mode) return;
        this.plugin.settings.mapChatImageMode = mode;
        void this.plugin.saveSettings();
      },
      findImages: () => this.plugin.settings.mapChatFindImages,
      openFindImagesSettings: () => this.plugin.openSettingsTab(),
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
      saveTranscript: turns => this.chatLog.saveTranscript(turns),
      recordsEnabled: () => this.plugin.settings.mapChatRecords === true,
      autoApply: () => this.chatTurn.chatAutoApply,
      setAutoApply: on => this.chatTurn.setChatAutoApply(on),
      newConversation: () => this.chatControl.newChatConversation(),
      resumeSummary: () => this.chatLog.resumeSummary(),
      locateTopic: id => this.locateChatTopic(id)
    };
  }
  /** The map chat's model list (the tree setting): fast (automatic), the settings page's list, plus the chosen model when it has gone from that list. */
  private chatModelChoices(): { value: string; label: string; short?: string }[] {
    const current = this.plugin.settings.treeModel;
    const choices = [
      { value: "", label: t("ui.settings_tree_model_auto") },
      ...this.plugin.availableModels().map(id => ({ value: id, label: this.plugin.modelLabel(id) }))
    ];
    if (current && !choices.some(choice => choice.value === current))
      choices.push({
        value: current,
        label: `${this.plugin.modelLabel(current)} (${t("ui.current_model_is_unavailable")})`
      });
    return choices;
  }
  /**
   * The note a chat message goes with: only a note that is on screen beside the map right now (the shown tab of its tab group,
   * in this map's window). Background tabs, other windows and closed notes never count. With several on screen: the one the
   * user touched last, then one of this map's own topic notes, then the first.
   */
  private visibleMarkdownFile(): TFile | null {
    const shown: string[] = [];
    const doc = this.contentEl.ownerDocument;
    for (const leaf of this.app.workspace.getLeavesOfType?.("markdown") ?? []) {
      const view = leaf.view;
      if (!(view instanceof MarkdownView) || !view.file) continue;
      const el = view.containerEl;
      if (!el || (doc && el.ownerDocument !== doc) || !el.isShown()) continue;
      if (!shown.includes(view.file.path)) shown.push(view.file.path);
    }
    const topicPaths = new Set(this.map?.nodes.map(node => node.path) ?? []);
    const candidates = [
      this.lastMarkdownPath && shown.includes(this.lastMarkdownPath) ? this.lastMarkdownPath : null,
      shown.find(path => topicPaths.has(path)),
      ...shown
    ];
    for (const path of candidates) {
      const file = path ? this.app.vault.getAbstractFileByPath(path) : null;
      if (file instanceof TFile && file.extension === "md") return file;
    }
    return null;
  }
  /**
   * Where dragged-in text most likely came from: the active note, else the one touched last (if still open), else any open
   * note, wherever it is. Only a guess for a snippet's source; what a message is sent with is {@link visibleMarkdownFile}.
   */
  private sourceMarkdownFile(): TFile | null {
    const workspace = this.app.workspace;
    const open = new Set<string>();
    for (const leaf of workspace.getLeavesOfType?.("markdown") ?? [])
      if (leaf.view instanceof MarkdownView && leaf.view.file) open.add(leaf.view.file.path);
    const live = workspace.getActiveViewOfType?.(MarkdownView)?.file?.path;
    const candidates = [
      live,
      this.lastMarkdownPath && open.has(this.lastMarkdownPath) ? this.lastMarkdownPath : null,
      ...open
    ];
    for (const path of candidates) {
      const file = path ? this.app.vault.getAbstractFileByPath(path) : null;
      if (file instanceof TFile && file.extension === "md") return file;
    }
    return null;
  }
  private openMarkdownEditor(path: string): Editor | null {
    for (const leaf of this.app.workspace.getLeavesOfType?.("markdown") ?? [])
      if (leaf.view instanceof MarkdownView && leaf.view.file?.path === path) return leaf.view.editor;
    return null;
  }
  /** A vault note's text as it is right now (an open note is read from its editor, which may hold unsaved typing). */
  private async readChatFile(path: string): Promise<{ file: TFile; text: string; editor: Editor | null } | null> {
    const key = normalizeVaultPath(path);
    const file = key ? this.app.vault.getAbstractFileByPath(key) : null;
    if (!(file instanceof TFile)) return null;
    const editor = this.openMarkdownEditor(file.path);
    return { file, editor, text: editor ? editor.getValue() : await this.app.vault.read(file) };
  }
  private steerMapChat(): void {
    this.mapChatConversation.steerMapChat();
  }
  private flushSteers(send: boolean): void {
    this.mapChatConversation.flushSteers(send);
  }
  // ---- automatic continuation (the chain) ---------------------------------------------------------------------------------

  private resumeChatChain(message: MapChatMessage): boolean {
    return this.chatChainRunner.resumeChatChain(message);
  }
  private chatChainPorts(): MapChatChainPorts {
    return {
      panel: () => this.chat,
      closed: () => this.closed,
      applying: () => this.mapChatConversation.applying,
      notesLoading: () => this.notesLoading(),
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
      rollupModel: async id => {
        const node = this.map?.nodes.find(item => item.id === id);
        return node
          ? (await this.plugin.repo.resolveTopicModel(node.path, this.map ?? undefined)).model
          : this.runAvailability.currentModelId();
      },
      confirmUsage: (model, run) => this.plugin.confirmAiUsage(model, run),
      finalOpen: ids => this.chatRollup.finalQuestions().some(question => ids.includes(question.id) && question.open),
      refresh: async () => {
        await this.mapWrite.hydrate();
      },
      flushSteers: send => this.flushSteers(send),
      // Read at call time (a wrapped or replaced sendMapChat is used); the failure notice is the view's.
      send: (...args) => {
        void this.chatControl.sendMapChat(...args).catch(error => errorNotice(error));
      }
    };
  }
  private mapSourcesControlPorts(): MapSourcesControlPorts {
    return {
      app: () => this.app,
      closed: () => this.closed,
      path: () => this.path,
      mapId: () => this.map?.id,
      epoch: () => this.viewEpoch,
      repo: () => this.plugin.repo,
      announce: text => this.mapCanvas.announcer?.setText(text),
      doc: () => this.contentEl?.ownerDocument,
      enqueue: work => this.enqueue(work),
      button: (parent, action) => this.button(parent, "", action),
      placeTools: () => this.placeMapTools(),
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
      // Read at call time (a wrapped or replaced applyMapChatActions is used).
      applyActions: (...args) => this.chatReplyLoop.applyMapChatActions(...args),
      notesLoading: () => this.notesLoading(),
      selectionIds: () => this.chatControl.chatSelectionIds(),
      imageId: () => this.chatPicture.chatImageId,
      modelChoice: () => this.plugin.treeModelChoice(),
      usageNoticePending: model => this.plugin.usageNoticePending?.(model) ?? false,
      buildRequest: async (message, origin, signal, choice) => ({
        ...(await this.chatRequest.buildChatRequest(message, this.chat!, origin, signal, choice)),
        ...this.usageMapField()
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
        briefMayApply: this.chatTurn.chatBriefMayApply.has(request.context),
        trusted: {
          createdIds: run.createdIds,
          researchedIds: new Set(
            [...this.chatTurn.chatResearched].filter(([, info]) => info.status === "succeeded").map(([id]) => id)
          )
        }
      }),
      replyEntry: () => this.chatUndo.chatReplyEntry(),
      markTurn: (origin, request, entry) => this.chatUndo.markChatTurn(origin, request, entry),
      errorText: error => this.chatControl.chatErrorText(error),
      notice: text => {
        new Notice(text);
      },
      bookGate1Confirm: () => this.bookGate1FromChat(),
      bookProgressAnswer: () => this.bookProgressFromChat(),
      send: (...args) => this.chatControl.sendMapChat(...args)
    };
  }
  // ---- conversation records (the settings switch "save map AI conversations") -----------------------------------------

  /** The relation text of a reference end: "<card title> · ↗ Reference from “<map>”", or the unavailable text. Resolved data only. */
  private knowledgeRefLabel(id: string): string | null {
    // Any stored entry counts, shown or not (a hidden or malformed one still never reaches the user as its id).
    if (!this.map || !rawKnowledgeRefs(this.map).some(raw => (raw as { id?: unknown } | null)?.id === id)) return null;
    const found = this.refResolved.get(id);
    return found?.ok
      ? `${found.title} · ${t("ui.knowledge_ref_from_0", found.mapTitle)}`
      : t("ui.knowledge_ref_unavailable");
  }
  /** What the relation editor reads from this view (all lazily: a test may replace a member after the view is built). */
  private relationEditorPorts(): RelationEditorPorts {
    return {
      app: () => this.app,
      map: () => this.map,
      notes: () => this.notes,
      refLabel: id => this.knowledgeRefLabel(id),
      selection: () => this.selection,
      relationsEnabled: () => this.relationsEnabled(),
      anchorEditable: () => this.anchorRelationsEditable(),
      enqueue: work => this.enqueue(work),
      mapChange: (change, rebuildDerivedData) => this.mapWrite.mapChange(change, rebuildDerivedData),
      changeCanvasItems: (id, change) => this.canvasItemEdits.changeCanvasItems(id, change),
      addRelation: (from, to, kind) => this.addRelation(from, to, kind),
      removeRelation: link => this.removeRelation(link),
      syncRelationClasses: () => this.syncRelationClasses(),
      button: (parent, text, action, disabled) => this.button(parent, text, action, disabled),
      iconButton: (parent, icon, label, action) => this.iconButton(parent, icon, label, action),
      bindRelationRow: (row, link, ariaLabel, key) => this.bindRelationRow(row, link, ariaLabel, key),
      markerId: () => this.relationMarkerId,
      marker: (id, barred) => this.relationMarker(id, barred),
      cardSearchSources: (include, enabled) => this.cardSearchSources(include, enabled),
      startPickingAnchorImage: (topicId, kind) => this.startPickingAnchorImage(topicId, kind),
      openRelationEditor: (link, onChanged, onClosed) => this.openRelationEditor(link, onChanged, onClosed),
      openAnchorRelationEditor: (ref, onChanged, onClosed) => this.openAnchorRelationEditor(ref, onChanged, onClosed)
    };
  }
  /** The settings switch for conversation records was flipped: the panel shows or hides what depends on it. */
  refreshChatRecordsSwitch(): void {
    this.chat?.refreshNewButton();
  }
  private insideChatMapFolder(key: string): boolean {
    const root = normalizeVaultPath(this.plugin.repo.topicRoot(this.path));
    return root !== null && key.startsWith(`${root}/`);
  }
  /**
   * "Locate" on a resume item, a result line or the corner hint: centres the card at the same zoom (the camera moves in memory
   * only, the viewport is not saved) and flashes it once.
   */
  private locateChatTopic(id: string): boolean {
    const node = this.map?.nodes.find(item => item.id === id);
    if (!node) return false;
    this.focusNode(node, false);
    const card = this.mapCanvas.cardEls.get(id);
    if (card) {
      card.removeClass("is-chat-located");
      // Read once so a second Locate restarts the flash.
      void card.offsetWidth;
      card.addClass("is-chat-located");
      window.setTimeout(() => card.removeClass("is-chat-located"), CHAT_LOCATE_FLASH_MS);
    }
    return true;
  }
  /**
   * "Impact analysis" (F09): what this card touches in THIS map, shown read-only in the chat window. Nothing is written, no
   * provider is called, no other map is read (a reference card shows only the title this view already resolved).
   */
  private async showCardImpact(id: string): Promise<void> {
    const map = this.map;
    const chat = this.chat;
    if (!map || !chat) return;
    let livingConsumerIds: string[] = [];
    try {
      livingConsumerIds = await livingRemovalConsumers(this.app, this.plugin.repo, clone(map), new Set([id]));
    } catch (error) {
      this.plugin.logs.appendLog("error", `Impact analysis: ${errorMessage(error)}`);
    }
    if (this.map !== map || this.chat !== chat) return;
    const cards = map.nodes.map(node => {
      const note = this.notes.get(node.id);
      return {
        id: node.id,
        parentId: node.parentId ?? null,
        title: note?.title ?? "",
        summary: note?.livingNode?.summary || note?.summary || ""
      };
    });
    const refs = visibleKnowledgeRefs(map).map(ref => {
      const found = this.refResolved.get(ref.id);
      return { id: ref.id, parentId: ref.parentId, ...(found?.ok ? { title: found.title } : {}) };
    });
    chat.showImpact(buildImpact({ targetId: id, cards, relations: map.topicRelations ?? [], livingConsumerIds, refs }));
  }
  /**
   * The one gate of a plan's Apply (V3.3 E3): the reason it cannot be applied now, or null. Its map is not the open one (stale), or
   * the map is read-only here: presented, or its notes still loading. Read when the card is drawn and again just before the write.
   */
  private chatPlanBlock(anchor: { path: string; id: string | undefined }): string | null {
    if (this.closed || !this.map || this.path !== anchor.path || this.map.id !== anchor.id)
      return t("ui.map_chat_plan_blocked_stale");
    if (this.presentation) return t("ui.map_chat_plan_blocked_presenting");
    if (this.notesLoading()) return t("ui.map_chat_plan_blocked_loading");
    return null;
  }
  /** The title of a card as the chat shows it (the note's title, else its path); null when the card is no longer on the map. */
  private chatTopicTitle(id: string): string | null {
    const node = this.map?.nodes.find(item => item.id === id);
    return node ? (this.notes.get(id)?.title ?? node.path) : null;
  }
  /** Stop button: the request is aborted and whatever came back is dropped. */
  private stopMapChat(): void {
    this.mapChatConversation.stopMapChat();
  }
  /** "Only the type" of an ask_topic_kind: one set_topic_kind, applied like any reply, its result lines added to the answer. */
  private async chatPickKind(ids: string[], kind: TopicKind): Promise<void> {
    const chat = this.chat;
    if (!chat || this.closed || chat.isBusy || this.mapChatConversation.applying || !this.map) return;
    this.mapChatConversation.applying = true;
    try {
      const lines = await this.chatReplyLoop.applyMapChatActions(
        { actions: [{ kind: "set_topic_kind", nodeIds: ids, topicKind: kind }], rejected: [] },
        { mdHashes: {}, topicHashes: {} }
      );
      if (this.chat === chat) chat.appendLines(lines);
    } catch (error) {
      if (this.chat === chat) chat.appendLines([{ status: "failed", text: errorMessage(error) }]);
    } finally {
      this.mapChatConversation.applying = false;
    }
    if (!this.closed) this.flushSteers(true);
  }
  /** A repaint a batch is holding back happens now, for the step that needs the cards measured (layout). */
  private flushChatRender(): void {
    if (!this.renderPending || this.closed) return;
    this.renderPending = false;
    this.paint();
    this.lockWhileLoading();
    this.settleCardHeights();
  }
  /** The chat remembers what it researched; a card researched again moves to the end, and a later failure does not undo a success. */
  /** Topic selection (remove, move, copy, synthesize, merge) exists only on editable, non-AIM maps. */
  private canSelectTopics(): boolean {
    return !!this.map;
  }
  /** Starts topic selection with exactly the card's direct subtopics picked (replacing any earlier selection). */
  private selectSubtopics(node: MapNode): void {
    if (!this.map) return;
    const ids = this.map.nodes.filter(item => item.parentId === node.id).map(item => item.id);
    if (!ids.length) return;
    this.selection.selectSubtopics(ids);
    if (!this.closed) this.render();
  }
  /** True while a card drag is running on a map that is no longer the one shown here. */
  private dragStale(): boolean {
    const origin = this.dragOrigin;
    return !!origin && (!this.map || this.map.id !== origin.id || this.path !== origin.path);
  }
  /**
   * The width handle on a card's right edge, also an ARIA splitter. Dragging changes the width on screen and writes Map.md
   * once on release (one undo step); the arrow keys step by CARD_WIDTH_STEP, Home/End jump to the limits, Enter or a
   * double click goes back to the standard width (the field is removed).
   */
  private attachResizeHandle(card: HTMLElement, node: MapNode): void {
    const handle = card.createSpan({
      cls: "vam-card-resize",
      attr: {
        role: "separator",
        "aria-orientation": "vertical",
        "aria-label": t("ui.card_resize_label"),
        "aria-valuemin": String(CARD_WIDTH_MIN),
        "aria-valuemax": String(CARD_WIDTH_MAX)
      }
    });
    const widthOf = (): number => this.mapNodeById(node.id)?.width ?? CARD_WIDTH;
    const sync = (width: number): void => handle.setAttr("aria-valuenow", String(width));
    handle.tabIndex = -1;
    sync(widthOf());
    const commit = (width: number | undefined): void => {
      this.mapCanvas.focusResizeNodeId = node.id;
      this.mapCanvas.focusResizeAxis = "width";
      this.enqueue(() => this.resizeCard(node.id, { width }));
    };
    handle.addEventListener("pointerdown", event => {
      if (event.button !== 0 || !this.map || this.presentation) return;
      // The card's own pointerdown starts a move; the handle only resizes.
      event.stopPropagation();
      event.preventDefault();
      this.clearHoverTimer();
      this.hoverCard?.remove();
      this.hoverCard = null;
      const startX = event.clientX,
        zoom = this.map.viewport.zoom || 1,
        from = widthOf();
      let width = from;
      handle.setPointerCapture?.(event.pointerId);
      const move = (e: PointerEvent): void => {
        width = clampCardWidth(from + (e.clientX - startX) / zoom) ?? from;
        card.style.width = `${width}px`;
        sync(width);
      };
      const restore = (): void => {
        if (from === CARD_WIDTH) card.style.removeProperty("width");
        else card.style.width = `${from}px`;
        sync(from);
      };
      followPointerDrag(handle, {
        move,
        release: (): void => {
          if (width === from) return restore();
          this.suppressClickUntil = Date.now() + 250;
          commit(width === CARD_WIDTH ? undefined : width);
        },
        cancel: (): void => {
          restore();
        }
      });
    });
    handle.addEventListener("click", event => event.stopPropagation());
    handle.addEventListener("dblclick", event => {
      if (this.presentation) return;
      event.stopPropagation();
      event.preventDefault();
      if (widthOf() !== CARD_WIDTH) commit(undefined);
    });
    handle.addEventListener("keydown", event => {
      if (this.presentation) return;
      const current = widthOf();
      let next: number | undefined | null = null;
      if (event.key === "ArrowRight") next = current + CARD_WIDTH_STEP;
      else if (event.key === "ArrowLeft") next = current - CARD_WIDTH_STEP;
      else if (event.key === "Home") next = CARD_WIDTH_MIN;
      else if (event.key === "End") next = CARD_WIDTH_MAX;
      else if (event.key === "Enter") next = undefined;
      else return;
      event.preventDefault();
      event.stopPropagation();
      const width = next === undefined ? CARD_WIDTH : (clampCardWidth(next) ?? current);
      if (width === current) return;
      commit(width === CARD_WIDTH ? undefined : width);
    });
  }
  /**
   * Sets (or, with undefined, clears) one card's custom width and/or height as one undo step. Only the keys present change,
   * so a horizontal-only corner drag never writes a height.
   */
  private async resizeCard(
    id: string,
    change: { width?: number | undefined; height?: number | undefined }
  ): Promise<void> {
    if (!this.map?.nodes.some(node => node.id === id)) return;
    const grew = this.drawCardSize([id], change);
    await this.mapWrite.mapChange(map => {
      const node = map.nodes.find(item => item.id === id);
      if (node) applyCardSize(node, change);
      if (grew.size) this.mapLayout.tidyAfterResize(map, grew);
    }, false);
  }
  /**
   * Draws the cards `ids` at the size `change` gives them before it is written and returns the ones taller than the height
   * settling last saw (a handle drag has drawn its card already), so the write that sets the size also pushes apart what they
   * now cover: one Map.md write and one undo step (B19c-x). The repaint after the write draws them for real; a failed write
   * repaints the old sizes.
   */
  private drawCardSize(ids: Iterable<string>, change: BatchSizeChange): Set<string> {
    const grew = new Set<string>();
    const seen =
      this.mapLayout.heightsSeenMap === this.map?.id ? this.mapLayout.heightsSeen : new Map<string, number>();
    for (const id of ids) {
      const card = this.mapCanvas.cardEls.get(id),
        node = this.mapNodeById(id);
      if (!card || !node) continue;
      const before = seen.get(id) ?? card.offsetHeight,
        next = { ...node };
      applyCardSize(next, change);
      card.style.width = next.width ? `${next.width}px` : "";
      if (this.inlineSummary?.id !== id) card.style.height = next.height ? `${next.height}px` : "";
      this.fitKindShapeBody(card, this.cardContext.shapeKindOf(id));
      if (card.offsetHeight > before) grew.add(id);
    }
    return grew;
  }
  /**
   * The height handle on a card's bottom edge, also an ARIA (horizontal) splitter. It behaves like the width handle: a drag
   * writes once on release, Up/Down step by CARD_HEIGHT_STEP, Home/End jump to the limits, Enter or a double click goes
   * back to "as tall as the content" (the field is removed). Without a set height the value is the card's real height,
   * read when the handle is used (a card may not be laid out yet at render).
   */
  private attachHeightHandle(card: HTMLElement, node: MapNode): void {
    const handle = card.createSpan({
      cls: "vam-card-resize-y",
      attr: {
        role: "separator",
        "aria-orientation": "horizontal",
        "aria-label": t("ui.card_height_label"),
        "aria-valuemin": String(CARD_HEIGHT_MIN),
        "aria-valuemax": String(CARD_HEIGHT_MAX)
      }
    });
    const setHeight = (): number | undefined => this.mapNodeById(node.id)?.height;
    const heightOf = (): number => setHeight() ?? clampCardHeight(card.offsetHeight) ?? CARD_HEIGHT_MIN;
    const sync = (height: number): void => handle.setAttr("aria-valuenow", String(height));
    handle.tabIndex = -1;
    // An unset height is written by refreshCardHeightState once the paint's batched fit has laid the card out: reading
    // offsetHeight here would lay out the whole stage once per card (1024 cards: about 2.3 s of a 3.1 s open).
    const known = setHeight();
    if (known !== undefined) sync(known);
    handle.addEventListener("focus", () => sync(heightOf()));
    const commit = (height: number | undefined): void => {
      this.mapCanvas.focusResizeNodeId = node.id;
      this.mapCanvas.focusResizeAxis = "height";
      this.enqueue(() => this.resizeCard(node.id, { height }));
    };
    handle.addEventListener("pointerdown", event => {
      if (event.button !== 0 || !this.map || this.presentation) return;
      event.stopPropagation();
      event.preventDefault();
      this.clearHoverTimer();
      this.hoverCard?.remove();
      this.hoverCard = null;
      const startY = event.clientY,
        zoom = this.map.viewport.zoom || 1,
        before = setHeight(),
        from = heightOf();
      let height = from;
      handle.setPointerCapture?.(event.pointerId);
      const show = (): void => {
        if (height === from && before === undefined) card.style.removeProperty("height");
        else {
          card.style.height = `${height}px`;
          this.ensureClipParts(card);
        }
        this.markClipped(card, card.style.height !== "");
        sync(height);
      };
      const move = (e: PointerEvent): void => {
        height = clampCardHeight(from + (e.clientY - startY) / zoom) ?? from;
        show();
      };
      const restore = (): void => {
        height = from;
        if (before === undefined) card.style.removeProperty("height");
        else card.style.height = `${before}px`;
        this.markClipped(card, before !== undefined);
        sync(from);
      };
      followPointerDrag(handle, {
        move,
        release: (): void => {
          if (height === from) return restore();
          this.suppressClickUntil = Date.now() + 250;
          commit(height);
        },
        cancel: (): void => {
          restore();
        }
      });
    });
    handle.addEventListener("click", event => event.stopPropagation());
    handle.addEventListener("dblclick", event => {
      if (this.presentation) return;
      event.stopPropagation();
      event.preventDefault();
      if (setHeight() !== undefined) commit(undefined);
    });
    handle.addEventListener("keydown", event => {
      if (this.presentation) return;
      const current = heightOf();
      let next: number | undefined | null = null;
      if (event.key === "ArrowDown") next = current + CARD_HEIGHT_STEP;
      else if (event.key === "ArrowUp") next = current - CARD_HEIGHT_STEP;
      else if (event.key === "Home") next = CARD_HEIGHT_MIN;
      else if (event.key === "End") next = CARD_HEIGHT_MAX;
      else if (event.key === "Enter") next = undefined;
      else return;
      event.preventDefault();
      event.stopPropagation();
      if (next === undefined) {
        if (setHeight() !== undefined) commit(undefined);
        return;
      }
      const height = clampCardHeight(next) ?? current;
      if (height === current) return;
      commit(height);
    });
  }
  /**
   * The corner handle (bottom right): a mouse-only shortcut that drags width and height together and writes once on
   * release (one undo step). It is not in the tab order (the two splitters are the keyboard way) and the screen reader skips it.
   * Only the dimension that changed is written; a double click clears both.
   */
  private attachCornerHandle(card: HTMLElement, node: MapNode): void {
    const handle = card.createSpan({ cls: "vam-card-resize-corner", attr: { "aria-hidden": "true" } });
    const nodeNow = (): MapNode | undefined => this.map?.nodes.find(item => item.id === node.id);
    handle.addEventListener("pointerdown", event => {
      if (event.button !== 0 || !this.map || this.presentation) return;
      event.stopPropagation();
      event.preventDefault();
      this.clearHoverTimer();
      this.hoverCard?.remove();
      this.hoverCard = null;
      const startX = event.clientX,
        startY = event.clientY,
        zoom = this.map.viewport.zoom || 1,
        beforeWidth = nodeNow()?.width,
        beforeHeight = nodeNow()?.height,
        fromWidth = beforeWidth ?? CARD_WIDTH,
        fromHeight = beforeHeight ?? clampCardHeight(card.offsetHeight) ?? CARD_HEIGHT_MIN;
      let width = fromWidth,
        height = fromHeight;
      handle.setPointerCapture?.(event.pointerId);
      const paint = (): void => {
        if (width === fromWidth && beforeWidth === undefined) card.style.removeProperty("width");
        else card.style.width = `${width}px`;
        if (height === fromHeight && beforeHeight === undefined) card.style.removeProperty("height");
        else {
          card.style.height = `${height}px`;
          this.ensureClipParts(card);
        }
        this.markClipped(card, card.style.height !== "");
      };
      const move = (e: PointerEvent): void => {
        width = clampCardWidth(fromWidth + (e.clientX - startX) / zoom) ?? fromWidth;
        height = clampCardHeight(fromHeight + (e.clientY - startY) / zoom) ?? fromHeight;
        paint();
      };
      const restore = (): void => {
        width = fromWidth;
        height = fromHeight;
        paint();
      };
      followPointerDrag(handle, {
        move,
        release: (): void => {
          const change: { width?: number | undefined; height?: number | undefined } = {};
          if (width !== fromWidth) change.width = width === CARD_WIDTH ? undefined : width;
          if (height !== fromHeight) change.height = height;
          if (!("width" in change) && !("height" in change)) return restore();
          this.suppressClickUntil = Date.now() + 250;
          this.mapCanvas.focusResizeNodeId = null;
          this.enqueue(() => this.resizeCard(node.id, change));
        },
        cancel: (): void => {
          restore();
        }
      });
    });
    handle.addEventListener("click", event => event.stopPropagation());
    handle.addEventListener("dblclick", event => {
      if (this.presentation) return;
      event.stopPropagation();
      event.preventDefault();
      const current = nodeNow();
      const change: { width?: undefined; height?: undefined } = {};
      if (current?.width !== undefined) change.width = undefined;
      if (current?.height !== undefined) change.height = undefined;
      if (!("width" in change) && !("height" in change)) return;
      this.mapCanvas.focusResizeNodeId = null;
      this.enqueue(() => this.resizeCard(node.id, change));
    });
  }
  /**
   * The map edit for one dropped card. Built here, not inside enableDrag: the undo history keeps every edit, and a closure made
   * inside the drag shares its scope (the card, the edge helpers) and would keep all of that off-screen after each drop.
   */
  private cardDropEdit(
    nodeId: string,
    position: { x: number; y: number },
    centerX: number
  ): (map: MapDocument) => void {
    return map => {
      const current = map.nodes.find(n => n.id === nodeId);
      if (!current) return;
      // A first-level topic dragged in a timeline map is a change of order: re-order, then lay the map out again.
      const root = current.parentId ? map.nodes.find(n => n.id === current.parentId) : undefined;
      if (!map.aim && layoutOf(map).direction === "timeline" && root && !root.parentId && !current.afterTextId) {
        map.nodes = reorderTopLevel(map.nodes, root.id, current.id, centerX);
        this.mapLayout.arrangeAll(map);
        return;
      }
      this.placeDroppedCard(map, current, position);
    };
  }
  /** The map edit for a dropped group of cards (one undo step); built outside enableDrag for the reason of cardDropEdit. */
  private groupDropEdit(
    origins: Map<string, { x: number; y: number }>,
    dx: number,
    dy: number
  ): (map: MapDocument) => void {
    const from = new Map(origins);
    return map => {
      for (const [id, origin] of from) {
        const current = map.nodes.find(n => n.id === id);
        if (!current) continue;
        current.x = Math.round(origin.x + dx);
        current.y = Math.round(origin.y + dy);
      }
      // A picked bar, or a picked card with a picture's root as itself, takes its picture, ring and inner pictures: each moves once,
      // the picked cards already have their place, and the roots are docked on their pictures again.
      const follow = this.pictureFollowers(map, { topics: from.keys() });
      if (follow.images.size)
        this.shiftFollowers(map, follow, Math.round(dx), Math.round(dy), {
          topics: new Set(from.keys()),
          texts: this.textsStay(map, follow.images, new Set(from.keys()))
        });
      // Like a single dropped card: the group takes its place among its siblings, so Auto layout keeps the new order.
      if (map.aim) return;
      const rows = new Map<string, { x: number; y: number }>();
      const aligned = new Set<string>();
      const dropped = new Set(from.keys());
      for (const [id, origin] of from) {
        const current = map.nodes.find(n => n.id === id);
        if (!current?.parentId) continue;
        if (this.droppedAmongSiblings(map, current, dropped)) aligned.add(current.parentId);
        else rows.set(id, origin);
      }
      for (const parentId of aligned) map.nodes = this.mapLayout.onScreenSiblingOrder(map, parentId);
      this.reorderDroppedByRow(map, rows);
    };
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
        this.presentation
      )
        return;
      // In selection mode a card cannot be moved and a plain click still toggles it, but it can be dragged onto the chat.
      const selecting = this.selection.state.multiSelectMode;
      this.clearHoverTimer();
      this.hoverCard?.remove();
      this.hoverCard = null;
      // A previous drag whose release never arrived must not leave its listeners behind.
      this.dragCleanup?.();
      const currentNode = this.map.nodes.find(item => item.id === node.id);
      if (!currentNode) return;
      const wasSelected = this.selection.state.selected === node.id;
      this.dragging = true;
      this.dragOrigin = { id: this.map.id, path: this.path };
      const barBox = this.mapLayout.imageRootBox(node.id);
      const start = { x: event.clientX, y: event.clientY },
        origin = { x: barBox?.x ?? currentNode.x, y: barBox?.y ?? currentNode.y };
      let position = { ...origin },
        moved = false,
        travelled = false;
      // Dragging a picked card in selection mode moves every picked card together.
      const group =
        selecting && this.selection.state.multiSelected.has(node.id) ? this.groupDragMembers(node, card) : null;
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
      const follow = rooted ? this.ringDragPreview({ images: [rooted.id] }) : null;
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
        if (!this.canSelectTopics() || !this.map || this.runAvailability.bookLock().structure) return null;
        const self = this.map.nodes.find(item => item.id === node.id);
        const roots = group ? this.selectedRoots() : self ? [self] : [];
        const z = this.map.viewport.zoom;
        // The pointer's map position comes from where the stage is on screen now, so a pane that moved or resized since the
        // press (left panel open or closed) cannot offset it; without a measurable stage it follows the press instead.
        const stage =
          typeof this.mapCanvas.stageEl?.getBoundingClientRect === "function"
            ? this.mapCanvas.stageEl.getBoundingClientRect()
            : null;
        return this.reparentTargetAt(
          stage ? (e.clientX - stage.left) / z : origin.x + grab.x + (e.clientX - start.x) / z,
          stage ? (e.clientY - stage.top) / z : origin.y + grab.y + (e.clientY - start.y) / z,
          roots,
          node.id
        );
      };
      // Sizes and the far end of each touching edge are read once; a move then only writes.
      const edges = group || rooted ? null : this.dragEdges(node.id, card);
      // Picked bars (and the roots below picked cards) take their pictures, rings and inner pictures along; without one the picked cards move alone.
      const groupFollow = group ? this.ringDragPreview({ topics: [...group.keys()] }) : null;
      const groupEdges = group && !groupFollow ? this.groupDragEdges(group) : null;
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
      const locked = group
        ? [...group.keys()].some(id => this.runAvailability.isMerging(id))
        : this.runAvailability.isMerging(node.id);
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
        if (this.dragStale()) {
          this.endStaleDrag();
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
            if (!warned) new Notice(t(locked ? "ui.merge_locked" : "ui.group_drag_timeline_top_level"));
            warned = true;
            return;
          }
          if (timelineBlocked) return;
          const zoom = this.map!.viewport.zoom;
          delta = { x: (e.clientX - start.x) / zoom, y: (e.clientY - start.y) / zoom };
          this.dragFrame ??= window.requestAnimationFrame(paint);
          return;
        }
        moved ||= Math.hypot(e.clientX - start.x, e.clientY - start.y) > 3;
        if (moved && locked) {
          if (!warned) new Notice(t("ui.merge_locked"));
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
        settle();
        try {
          drop({ type: "pointercancel" } as PointerEvent, null);
        } finally {
          if (this.renderAfterDrag && !this.dragging) {
            this.renderAfterDrag = false;
            if (!this.closed) this.holdCanvas(() => this.render())();
          }
          this.syncDependencyHighlight();
        }
      };
      const settle = (): void => {
        setHover(null);
        this.chat?.setDropHighlight(false);
        this.dragging = false;
        this.dragOrigin = null;
        if (this.dragFrame !== null) window.cancelAnimationFrame(this.dragFrame);
        this.dragFrame = null;
        card.removeEventListener("pointermove", move);
        card.removeEventListener("pointerup", finish);
        card.removeEventListener("pointercancel", finish);
        card.removeEventListener("lostpointercapture", finish);
        doc?.removeEventListener("keydown", esc, true);
        for (const name of DOC_DRAG_ENDS) doc?.removeEventListener(name, docEnd, true);
        win?.removeEventListener("blur", blur);
        this.dragCleanup = null;
      };
      // The drop's own work comes first; a repaint that was asked for during the drag then runs once.
      const finish = (e: PointerEvent): void => {
        const stale = this.dragStale();
        const landed = hover;
        settle();
        try {
          if (!stale) drop(e, landed);
        } finally {
          if (this.renderAfterDrag && !this.dragging) {
            this.renderAfterDrag = false;
            if (!this.closed) this.holdCanvas(() => this.render())();
          }
          // A drop that puts the card back redraws no edges: the overlays come back here.
          this.syncDependencyHighlight();
        }
      };
      const drop = (e: PointerEvent, landed: { node: MapNode; invalid: boolean } | null): void => {
        // A plain click in selection mode is left to the click handler; a drag there must not toggle the card.
        if (selecting && !travelled) return;
        this.suppressClickUntil = Date.now() + 250;
        // The browser lost the pointer (or it was cancelled) without a release: put the card back.
        const putBack = (): void => {
          if (group) {
            placeGroup(0, 0);
            return;
          }
          card.style.left = `${origin.x}px`;
          card.style.top = `${origin.y}px`;
          edges?.update(origin.x, origin.y);
          placePicture(0, 0);
        };
        if (e.type === "pointercancel" || e.type === "lostpointercapture") {
          putBack();
          return;
        }
        if (overChat) {
          // Dropped on the chat: the card goes back where it was, nothing is written to the map.
          putBack();
          const ids = group ? [...group.keys()] : [node.id];
          for (const id of ids) if (this.map?.nodes.some(item => item.id === id)) this.chat?.addTopicReference(id);
          return;
        }
        if (selecting) {
          if (!group) return;
          if (landed) {
            // On a card: the picked branches become its children (same rule and write as "Move to...").
            putBack();
            if (landed.invalid) new Notice(t("ui.circular_links_are_not_allowed"));
            else if (!this.notesLoading())
              this.enqueue(this.holdCanvas(() => this.moveBranches(this.selectedRoots(), landed.node)));
            return;
          }
          if (locked || timelineBlocked) {
            putBack();
            return;
          }
          if (this.groupDroppedInsideOwnBranch(group, groupOrigins, delta)) {
            // A picked card's middle is over a card of a dragged branch that stays put: the same refusal as one card.
            putBack();
            new Notice(t("ui.circular_links_are_not_allowed"));
            return;
          }
          placeGroup(delta.x, delta.y);
          const { x: dx, y: dy } = delta;
          // One change for the whole group, so one undo puts every card back.
          const edit = this.groupDropEdit(groupOrigins, dx, dy);
          this.enqueueDrop(this.holdCanvas(() => this.mapWrite.mapChange(edit)));
          return;
        }
        if (moved && (locked || pinned)) {
          // The Notice already showed when the drag started.
        } else if (moved && rooted) {
          // Dropped bar: the whole picture moved by the same offset, as one undo step (moveCanvasItem docks the root).
          paint();
          const dx = Math.round(position.x - origin.x),
            dy = Math.round(position.y - origin.y);
          this.enqueueDrop(this.holdCanvas(() => this.canvasItemEdits.moveCanvasItem(rooted.id, dx, dy)));
        } else if (moved && landed) {
          // On a card: the dragged branch becomes its child; the picked cards stay picked.
          putBack();
          const dragged = this.map?.nodes.find(item => item.id === node.id);
          if (landed.invalid) new Notice(t("ui.circular_links_are_not_allowed"));
          else if (dragged && !this.notesLoading())
            this.enqueue(this.holdCanvas(() => this.moveBranches([dragged], landed.node, false)));
        } else if (moved && this.droppedInsideOwnBranch(node.id, position, card)) {
          // Free-dropped with its middle on a card of its own branch (a miss of the hover above must not write it there).
          putBack();
          new Notice(t("ui.circular_links_are_not_allowed"));
        } else if (moved) {
          paint();
          const edit = this.cardDropEdit(node.id, { ...position }, position.x + card.offsetWidth / 2);
          this.enqueueDrop(this.holdCanvas(() => this.mapWrite.mapChange(edit)));
        } else if (e.metaKey || e.ctrlKey) {
          // The press is over: a completed selection may pan, even when the press hold's own timer has not run yet.
          this.pressHoldsCanvas = false;
          this.holdClickPan(node.id, e);
          // "Click A, then Cmd+click B" selects both; two or more picked cards is topic selection (the module decides).
          this.applySelectionChange(this.selection.cmdClick(node.id, { canMultiSelect: this.canSelectTopics() }));
        } else {
          this.pressHoldsCanvas = false;
          // The tool-row pan waits for the gesture to end: a second click landing now must still hit the title, not the row.
          this.holdClickPan(node.id, e);
          this.applySelectionChange(this.selection.click(node.id));
          if (this.notesLoading()) return;
          if (this.plugin.detailsShown()) this.openDetails(node, "follow");
          // A press that never moved is a click: on the title or summary text it opens that text for typing.
          onPlainClick?.(e, wasSelected);
        }
      };
      this.dragCleanup = settle;
      card.addEventListener("pointermove", move);
      card.addEventListener("pointerup", finish);
      card.addEventListener("pointercancel", finish);
      card.addEventListener("lostpointercapture", finish);
      doc?.addEventListener("keydown", esc, true);
      for (const name of DOC_DRAG_ENDS) doc?.addEventListener(name, docEnd, true);
      win?.addEventListener("blur", blur);
    });
  }
  /** True when a picked card dropped with the group's offset has its middle over a card of a dragged branch that stays put. */
  private groupDroppedInsideOwnBranch(
    group: Map<string, HTMLElement>,
    origins: Map<string, { x: number; y: number }>,
    delta: { x: number; y: number }
  ): boolean {
    const nodes = this.map?.nodes;
    if (!nodes) return false;
    const inside = new Set<string>();
    for (const id of group.keys()) for (const below of descendants(nodes, id)) if (!group.has(below)) inside.add(below);
    for (const [id, el] of group) {
      const from = origins.get(id);
      if (!from) continue;
      const px = from.x + delta.x + el.offsetWidth / 2;
      const py = from.y + delta.y + el.offsetHeight / 2;
      for (const below of inside) {
        const other = this.mapCanvas.cardEls.get(below);
        if (!other) continue;
        if (px >= other.offsetLeft && px < other.offsetLeft + other.offsetWidth)
          if (py >= other.offsetTop && py < other.offsetTop + other.offsetHeight) return true;
      }
    }
    return false;
  }
  /** True when a card dropped at `position` has its middle over a card of its own branch: it may not land there. */
  private droppedInsideOwnBranch(nodeId: string, position: { x: number; y: number }, card: HTMLElement): boolean {
    const dragged = this.map?.nodes.find(item => item.id === nodeId);
    if (!dragged) return false;
    const hit = this.reparentTargetAt(
      position.x + card.offsetWidth / 2,
      position.y + card.offsetHeight / 2,
      [dragged],
      nodeId
    );
    return !!hit?.invalid;
  }
  /**
   * The card under a dragged branch's pointer (map coordinates) that may become its parent, or null when the pointer is
   * over empty space, the dragged card itself (single drag) or the parent every dragged branch already has. A card
   * inside the dragged branches (or a picked card of a group) is returned with `invalid`: it would make a loop.
   */
  private reparentTargetAt(
    px: number,
    py: number,
    roots: MapNode[],
    selfId: string
  ): { node: MapNode; invalid: boolean } | null {
    const nodes = this.map?.nodes;
    if (!nodes || !roots.length) return null;
    let found: MapNode | null = null;
    for (const [id, el] of this.mapCanvas.cardEls) {
      // The dragged card is under its own pointer and can sort after the card behind it: it never hides that card.
      if (id === selfId) continue;
      if (px < el.offsetLeft || px >= el.offsetLeft + el.offsetWidth) continue;
      if (py < el.offsetTop || py >= el.offsetTop + el.offsetHeight) continue;
      found = nodes.find(item => item.id === id) ?? found;
    }
    if (!found) return null;
    const target = found;
    // A topic that follows a text block can be dropped on its own topic: that makes it a direct child.
    if (roots.every(root => root.parentId === target.id && !root.afterTextId)) return null;
    const inside = roots.some(root => root.id === target.id || descendants(nodes, root.id).has(target.id));
    return { node: target, invalid: inside || !roots.every(root => canParent(nodes, root.id, target.id)) };
  }
  /** The picked cards that move together when one of them is dragged in selection mode, by id. */
  private groupDragMembers(node: MapNode, card: HTMLElement): Map<string, HTMLElement> {
    const members = new Map<string, HTMLElement>();
    for (const id of this.selection.state.multiSelected) {
      const el = id === node.id ? (this.mapCanvas.cardEls.get(id) ?? card) : this.mapCanvas.cardEls.get(id);
      if (el && this.map?.nodes.some(item => item.id === id)) members.set(id, el);
    }
    return members;
  }
  /**
   * The edges touching a group of cards that move by the same offset. An edge with both ends in the group moves
   * with both; an edge with one end in the group keeps the other end where it was measured. An image root's tree lines
   * meet the box of its bar and picture; `resizing` names a picture whose size is live (`update`'s third argument is its width).
   */
  private groupDragEdges(
    group: Map<string, HTMLElement>,
    movingImages?: ReadonlySet<string>,
    resizing?: AnnotatedImageItem
  ): { update: (dx: number, dy: number, width?: number) => void } {
    const rootImages = this.mapLayout.rootsOf(this.map);
    let live: { w: number; h: number } | null = null;
    /** A tree line's end: a root's box is its bar and its picture (live size while resized). */
    const lineBox = (box: CardBox | undefined, id: string): CardBox | undefined => {
      const image = box ? rootImages.get(id) : undefined;
      if (!box || !image) return box;
      const size = live && image.id === resizing?.id ? live : image;
      return { ...box, width: live && image.id === resizing?.id ? live.w : box.width, height: box.height + size.h };
    };
    const nodes = this.map?.nodes ?? [];
    const edgeDepth = treeDepthResolver(nodes);
    const directionOf = branchDirectionResolver(
      nodes,
      layoutOf(this.map).direction,
      this.textNodes.drawnTextParents(),
      this.mapLayout.ringDirections(this.map)
    );
    const base = new Map<string, CardBox>();
    for (const [id, el] of group) base.set(id, boxOf(el));
    const boxFor = (id: string): CardBox | undefined => {
      const known = base.get(id);
      if (known) return known;
      const el = this.lineEndEl(id);
      return el ? boxOf(el) : undefined;
    };
    const shifted = (id: string, dx: number, dy: number): CardBox | undefined => {
      const box = boxFor(id);
      return box && group.has(id) ? { ...box, x: box.x + dx, y: box.y + dy } : box;
    };
    const tree: { key: string; parentId: string; childId: string; direction: string; depth: number }[] = [];
    for (const key of this.mapCanvas.edgeEls.keys()) {
      const [parentId, childId] = key.split("\u0000");
      if (!group.has(parentId) && !group.has(childId)) continue;
      if (!boxFor(parentId) || !boxFor(childId)) continue;
      tree.push({
        key,
        parentId,
        childId,
        direction: lineKind(nodes, parentId, childId, directionOf(parentId)),
        depth: edgeDepth(childId)
      });
    }
    const linked: { key: string; fromId: string; toId: string }[] = [];
    for (const key of this.relationEls.keys()) {
      const [fromId, toId] = key.split("\u0000");
      if (!group.has(fromId) && !group.has(toId)) continue;
      if (boxFor(fromId) && boxFor(toId)) linked.push({ key, fromId, toId });
    }
    // An anchor line stays on its anchor (the image does not move); only its card end follows. When a picture itself
    // moves (`movingImages`), its lines also start from the moved anchors, whichever card they end at.
    const anchored: { key: string; line: AnchorLine }[] = [];
    for (const [key, line] of this.anchorLinks)
      if ((group.has(line.topicId) || movingImages?.has(line.imageId)) && boxFor(line.topicId))
        anchored.push({ key, line });
    // Each fishbone spine touched by a member (the head, or a first-level topic of the head) follows the move.
    const spineIds = new Set<string>();
    for (const id of group.keys()) {
      const member = nodes.find(item => item.id === id);
      const parentId = member?.parentId;
      if (this.spineEls.has(id)) spineIds.add(id);
      else if (parentId && !member?.afterTextId && this.spineEls.has(parentId)) spineIds.add(parentId);
    }
    const spines = [...spineIds].flatMap(id => {
      const boxes = this.spineBoxes(id);
      return boxes ? [{ id, boxes }] : [];
    });
    const zones = this.dragZones();
    return {
      update: (dx, dy, width) => {
        live = resizing && width !== undefined ? { w: width, h: width * (resizing.h / resizing.w) } : null;
        // Dependency overlays do not follow a drag; the next highlight pass draws them again.
        this.clearDependencyOverlays();
        zones(
          new Map([...base].map(([id, box]) => [id, { x: box.x + dx, y: box.y + dy, w: box.width, h: box.height }]))
        );
        for (const { id, boxes } of spines) {
          const move = (item: string, box: CardBox): CardBox =>
            group.has(item) ? (shifted(item, dx, dy) ?? box) : box;
          this.placeSpine(id, undefined, {
            head: move(id, boxes.head),
            topics: boxes.topics.map(topic => ({ id: topic.id, box: move(topic.id, topic.box) }))
          });
        }
        for (const link of linked) {
          const path = this.relationEls.get(link.key);
          const from = shifted(link.fromId, dx, dy),
            to = shifted(link.toId, dx, dy);
          if (!path || !from || !to) continue;
          const axis = relationAxisFor(layoutOf(this.map).direction),
            d = relationPathData(from, to, axis);
          path.setAttribute("d", d);
          this.relationHitEls.get(link.key)?.setAttribute("d", d);
          this.relationGapEls.get(link.key)?.setAttribute("d", d);
          this.placeRelationLabel(link.key, relationLabelPoint(from, to, axis));
        }
        for (const { key, line } of anchored) {
          const box = shifted(line.topicId, dx, dy);
          if (!box) continue;
          const from = movingImages?.has(line.imageId)
            ? {
                ...line,
                point: { x: line.point.x + dx, y: line.point.y + dy },
                ...(line.image ? { image: { ...line.image, x: line.image.x + dx, y: line.image.y + dy } } : {})
              }
            : line;
          this.placeAnchorLine(key, from, box);
        }
        for (const [partId, { path, line }] of this.mapCanvas.partLineEls) {
          const resized = line.imageId === resizing?.id && line.image;
          const box = group.has(partId) ? shifted(partId, dx, dy) : resized ? boxFor(partId) : undefined;
          if (!box) continue;
          const moves = movingImages?.has(line.imageId) && line.image;
          const from = moves
            ? {
                ...line,
                point: { x: line.point.x + dx, y: line.point.y + dy },
                image: { ...line.image!, x: line.image!.x + dx, y: line.image!.y + dy }
              }
            : resized && live
              ? {
                  ...line,
                  point: { x: line.image!.x + live.w / 2, y: line.image!.y + live.h },
                  image: { ...line.image!, w: live.w, h: live.h }
                }
              : line;
          path.setAttribute("d", this.partLineData(from, box));
        }
        for (const [refId, { parentId }] of this.refCardEls)
          if (group.has(parentId)) this.placeRefConnector(refId, shifted(parentId, dx, dy));
        for (const edge of tree) {
          const path = this.mapCanvas.edgeEls.get(edge.key);
          const parent = lineBox(shifted(edge.parentId, dx, dy), edge.parentId),
            child = lineBox(shifted(edge.childId, dx, dy), edge.childId);
          if (!path || !parent || !child) continue;
          path.setAttribute(
            "d",
            edge.direction !== "right"
              ? treeEdgePathData(parent, child, edge.direction as LayoutKind, edge.depth)
              : edgePathData(parent.x + parent.width, parent.y + parent.height / 2, child.x, child.y + child.height / 2)
          );
        }
      }
    };
  }
  /** The map changed under a running drag: end it without writing anything, then run the repaint that waited for it. */
  private endStaleDrag(): void {
    this.dragCleanup?.();
    if (this.renderAfterDrag) {
      this.renderAfterDrag = false;
      if (!this.closed) this.render();
    }
  }
  /** The element a tree line starts or ends at: a card, or the text block a following topic's line starts at. */
  private lineEndEl(id: string): HTMLElement | undefined {
    return this.mapCanvas.cardEls.get(id) ?? this.mapCanvas.textEls.get(id);
  }
  /**
   * The edges touching one card, with the geometry they need already measured. `update` moves only those edges to
   * the dragged card's new position; every other edge stays untouched.
   */
  private dragEdges(id: string, card: HTMLElement): { update: (x: number, y: number) => void } {
    const size = { width: card.offsetWidth, height: card.offsetHeight };
    const mapDirection = layoutOf(this.map).direction;
    const nodes = this.map?.nodes ?? [];
    const edgeDepth = treeDepthResolver(nodes);
    const directionOf = branchDirectionResolver(
      nodes,
      mapDirection,
      this.textNodes.drawnTextParents(),
      this.mapLayout.ringDirections(this.map)
    );
    const rootImages = this.mapLayout.rootsOf(this.map);
    const touching: {
      key: string;
      direction: string;
      depth: number;
      dragIsParent: boolean;
      far: { x: number; y: number; width: number; height: number };
    }[] = [];
    for (const key of this.mapCanvas.edgeEls.keys()) {
      const [parentId, childId] = key.split("\u0000");
      if (parentId !== id && childId !== id) continue;
      const otherId = parentId === id ? childId : parentId;
      const other = this.lineEndEl(otherId);
      if (!other) continue;
      touching.push({
        key,
        direction: lineKind(nodes, parentId, childId, directionOf(parentId)),
        depth: edgeDepth(childId),
        dragIsParent: parentId === id,
        // A root's line meets the box of its bar and picture.
        far: {
          x: other.offsetLeft,
          y: other.offsetTop,
          width: other.offsetWidth,
          height: other.offsetHeight + (rootImages.get(otherId)?.h ?? 0)
        }
      });
    }
    const linked: { key: string; dragIsFrom: boolean; far: CardBox }[] = [];
    for (const key of this.relationEls.keys()) {
      const [fromId, toId] = key.split("\u0000");
      if (fromId !== id && toId !== id) continue;
      const other = this.mapCanvas.cardEls.get(fromId === id ? toId : fromId);
      if (other) linked.push({ key, dragIsFrom: fromId === id, far: boxOf(other) });
    }
    const anchored = [...this.anchorLinks].filter(([, line]) => line.topicId === id);
    // A fishbone spine ends at the leftmost bone joint, so dragging the head or one of its first-level topics moves it.
    const dragged = this.map?.nodes.find(node => node.id === id);
    const spineId = this.spineEls.has(id)
      ? id
      : dragged?.parentId && !dragged.afterTextId && this.spineEls.has(dragged.parentId)
        ? dragged.parentId
        : null;
    // Measured once at drag start; `update` swaps in the dragged card's box instead of re-reading the DOM.
    const spineBoxes = spineId ? this.spineBoxes(spineId) : null;
    const zones = this.dragZones();
    return {
      update: (x, y) => {
        this.clearDependencyOverlays();
        zones(new Map([[id, { x, y, w: size.width, h: size.height }]]));
        if (spineId && spineBoxes) this.placeSpine(spineId, { id, box: { x, y, ...size } }, spineBoxes);
        for (const link of linked) {
          const path = this.relationEls.get(link.key);
          if (!path) continue;
          const mine = { x, y, ...size },
            from = link.dragIsFrom ? mine : link.far,
            to = link.dragIsFrom ? link.far : mine,
            axis = relationAxisFor(layoutOf(this.map).direction),
            d = relationPathData(from, to, axis);
          path.setAttribute("d", d);
          this.relationHitEls.get(link.key)?.setAttribute("d", d);
          this.relationGapEls.get(link.key)?.setAttribute("d", d);
          this.placeRelationLabel(link.key, relationLabelPoint(from, to, axis));
        }
        for (const [key, line] of anchored) this.placeAnchorLine(key, line, { x, y, ...size });
        const part = this.mapCanvas.partLineEls.get(id);
        if (part) part.path.setAttribute("d", this.partLineData(part.line, { x, y, ...size }));
        for (const edge of touching) {
          // A background synchronize may redraw the edges mid-drag; always move the current path elements.
          const path = this.mapCanvas.edgeEls.get(edge.key);
          if (!path) continue;
          if (edge.direction !== "right") {
            const mine = { x, y, ...size };
            const kind = edge.direction as LayoutKind;
            path.setAttribute(
              "d",
              edge.dragIsParent
                ? treeEdgePathData(mine, edge.far, kind, edge.depth)
                : treeEdgePathData(edge.far, mine, kind, edge.depth)
            );
          } else if (edge.dragIsParent)
            path.setAttribute(
              "d",
              edgePathData(x + size.width, y + size.height / 2, edge.far.x, edge.far.y + edge.far.height / 2)
            );
          else
            path.setAttribute(
              "d",
              edgePathData(edge.far.x + edge.far.width, edge.far.y + edge.far.height / 2, x, y + size.height / 2)
            );
        }
      }
    };
  }
  /** The head and first-level topic boxes of one spine, read from the cards on screen. */
  private spineBoxes(
    headId: string,
    nodes = this.canvasNodes(),
    boxFor = boxOf
  ): { head: CardBox; topics: { id: string; box: CardBox }[] } | null {
    const head = this.mapCanvas.cardEls.get(headId);
    if (!head || !this.map) return null;
    const topics: { id: string; box: CardBox }[] = [];
    for (const node of nodes) {
      if (node.parentId !== headId || node.afterTextId) continue;
      const card = this.mapCanvas.cardEls.get(node.id);
      if (card) topics.push({ id: node.id, box: boxFor(card) });
    }
    return { head: boxFor(head), topics };
  }
  /**
   * Sets one spine's path from the cards on screen; `moved` is a card being dragged, whose box is not yet in the DOM,
   * and `boxes` are the measured boxes a drag reuses so each move reads nothing from the DOM.
   */
  private placeSpine(
    headId: string,
    moved?: { id: string; box: CardBox },
    boxes: { head: CardBox; topics: { id: string; box: CardBox }[] } | null = this.spineBoxes(headId)
  ): void {
    const path = this.spineEls.get(headId);
    if (!path || !boxes) return;
    const boxFor = (id: string, box: CardBox): CardBox => (moved?.id === id ? moved.box : box);
    path.setAttribute(
      "d",
      fishboneSpinePathData(
        boxFor(headId, boxes.head),
        boxes.topics.map(topic => boxFor(topic.id, topic.box))
      )
    );
  }
  /** Re-aims a reference's connector at where its card (or its parent, when `parentBox` is given) now is, while either is dragged. */
  private placeRefConnector(refId: string, parentBox?: CardBox): void {
    const path = this.refConnectorEls.get(refId),
      ref = this.refCardEls.get(refId),
      parent = ref ? this.mapCanvas.cardEls.get(ref.parentId) : undefined;
    if (!path || !ref || !parent) return;
    path.setAttribute("d", relationPathData(parentBox ?? boxOf(parent), boxOf(ref.el)));
  }
  /** Question and knowledge trees get an area only on an ordinary mind map (not an argument map, AIM or a book). */
  private zonesAllowed(): boolean {
    return !!this.map && this.map.argumentMap === undefined && !this.map.aim && !this.runAvailability.hasBookPipeline();
  }
  /** The trees that get an area now, or none. */
  private zoneTreesNow(): ZoneTree[] {
    return this.zonesEl && this.map && this.zonesAllowed()
      ? zoneTrees(this.map.nodes, new Set(this.mapLayout.rootsOf().keys()))
      : [];
  }
  /** Draws the areas from the cards' places on the stage. */
  private drawTreeZones(): void {
    const trees = this.zoneTreesNow();
    if (!trees.length) {
      this.paintZones([]);
      return;
    }
    const rects = new Map<string, { x: number; y: number; w: number; h: number }>();
    for (const [id, card] of this.mapCanvas.cardEls) {
      const box = boxOf(card);
      rects.set(id, { x: box.x, y: box.y, w: box.width, h: box.height });
    }
    this.paintZones(
      zoneRects(
        trees,
        id => rects.get(id),
        ids => zoneNeighbours(rects, ids)
      )
    );
  }
  /** Sets the areas' places; only a change in which trees have one rebuilds the elements. */
  private paintZones(zones: readonly Zone[]): void {
    const zonesEl = this.zonesEl;
    if (!zonesEl) return;
    const same =
      zones.length === this.mapCanvas.zoneEls.size && zones.every(zone => this.mapCanvas.zoneEls.has(zone.rootId));
    if (!same) {
      zonesEl.replaceChildren();
      this.mapCanvas.zoneEls.clear();
      for (const zone of zones) {
        const group = createSvg("g");
        group.addClass("vam-tree-zone", zone.kind === "issue" ? "is-issue" : "is-knowledge");
        const rect = createSvg("rect");
        rect.setAttribute("rx", "18");
        const label = createSvg("text");
        label.textContent = t(zone.kind === "issue" ? "ui.tree_kind_analysis" : "ui.tree_kind_topdown");
        group.append(rect, label);
        zonesEl.appendChild(group);
        this.mapCanvas.zoneEls.set(zone.rootId, { rect, label });
      }
      this.markPickedZones();
    }
    for (const zone of zones) {
      const els = this.mapCanvas.zoneEls.get(zone.rootId);
      if (!els) continue;
      els.rect.setAttribute("x", String(zone.rect.x));
      els.rect.setAttribute("y", String(zone.rect.y));
      els.rect.setAttribute("width", String(zone.rect.w));
      els.rect.setAttribute("height", String(zone.rect.h));
      els.label.setAttribute("x", String(zone.rect.x + ZONE_PAD));
      els.label.setAttribute("y", String(zone.rect.y + 6));
    }
  }
  /**
   * The areas while cards are dragged: every card is measured once now, and the returned function redraws the areas for
   * the cards that stand somewhere else (`moved`: id -> box), reading nothing from the DOM.
   */
  private dragZones(): (moved: ReadonlyMap<string, { x: number; y: number; w: number; h: number }>) => void {
    const trees = this.zoneTreesNow();
    if (!trees.length) return () => undefined;
    const base = new Map<string, { x: number; y: number; w: number; h: number }>();
    for (const [id, card] of this.mapCanvas.cardEls) {
      const box = boxOf(card);
      base.set(id, { x: box.x, y: box.y, w: box.width, h: box.height });
    }
    return moved => {
      const now = new Map(base);
      for (const [id, rect] of moved) now.set(id, rect);
      this.paintZones(
        zoneRects(
          trees,
          id => now.get(id),
          ids => zoneNeighbours(now, ids)
        )
      );
    };
  }
  private drawEdges(): void {
    if (!this.mapCanvas.edgesEl || !this.mapCanvas.stageEl || !this.map) return;
    this.mapCanvas.edgesEl.replaceChildren();
    this.mapCanvas.edgeEls.clear();
    this.mapCanvas.partLineEls.clear();
    this.spineEls.clear();
    // A parent and child that also hold a relation show only the relation line, so one pair draws one line (decision 39).
    const related = new Set(
      this.relationsEnabled() ? (this.map.topicRelations ?? []).map(r => relationPairKey(r.from, r.to)) : []
    );
    const mapDirection = layoutOf(this.map).direction;
    const allNodes = this.map.nodes;
    const hotNow = this.shownChanges();
    const edgeDepth = treeDepthResolver(allNodes);
    const directionOf = branchDirectionResolver(
      allNodes,
      mapDirection,
      this.textNodes.drawnTextParents(),
      this.mapLayout.ringDirections(this.map)
    );
    // Lines are collected first and added after every position is read: adding each one before reading the next card's
    // position would make the browser lay out the stage again for every line.
    const lines: SVGPathElement[] = [];
    const boxFor = edgeBoxReader(boxOf);
    const shown = this.canvasNodes();
    // An argument map's tree edges end in an arrowhead on the parent's right edge (one per parent, none for the proposition
    // and the eliminated group); every other map draws none.
    const argumentRead = this.map.argumentMap === undefined ? null : readArgumentMap(this.map);
    const tipSkip =
      argumentRead?.kind === "usable"
        ? new Set(
            [argumentRead.data.roles.proposition, argumentRead.data.roles.eliminated].filter(
              (id): id is string => id !== undefined
            )
          )
        : null;
    const tipped = new Set<string>();
    let promptArrow = false;
    let analysisArrow = false;
    const analysisOf = analysisRoles(allNodes);
    // Pictures with a root topic: the root's lines start and end at the box of bar and picture; a part with an anchor line has
    // no tree line, one without anchor gets a dashed line from the middle of the picture's lower edge.
    const rootedImages = new Map<string, AnnotatedImageItem>();
    const partOf = new Map<string, { anchored: boolean }>();
    const itemsNow = this.map.canvasItems ?? [];
    for (const [imageId, rootId] of imageRoots(itemsNow, allNodes)) {
      const image = findAnnotatedImage(itemsNow, imageId);
      if (image) rootedImages.set(rootId, image);
    }
    if (rootedImages.size)
      for (const member of ringMembers(itemsNow, allNodes))
        if (rootedImages.get(allNodes.find(n => n.id === member.topicId)?.parentId ?? "")?.id === member.imageId)
          partOf.set(member.topicId, { anchored: member.anchorId !== undefined });
    const unionBox = (image: AnnotatedImageItem): CardBox => {
      const bar = imageRootBar(image);
      return { x: image.x, y: bar.y, width: image.w, height: bar.height + image.h };
    };
    for (const node of shown) {
      const parents = parentIdsForNode(node);
      for (const parentId of parents) {
        // A topic that follows a drawn text block gets its line from the block; when the block is not drawn, from the topic.
        const afterText =
          parentId === node.parentId && node.afterTextId && this.mapCanvas.textEls.has(node.afterTextId)
            ? node.afterTextId
            : null;
        const sourceId = afterText ?? parentId;
        const parent = afterText ? this.mapCanvas.textEls.get(afterText) : this.mapCanvas.cardEls.get(parentId),
          child = this.mapCanvas.cardEls.get(node.id);
        if (!parent || !child) continue;
        if (parentId === node.parentId && related.has(relationPairKey(parentId, node.id))) continue;
        const rootedParent = parentId === node.parentId && !afterText ? rootedImages.get(parentId) : undefined;
        const part = rootedParent ? partOf.get(node.id) : undefined;
        if (part?.anchored && this.relationsEnabled()) continue;
        if (rootedParent && part && !part.anchored) {
          const line: AnchorLine = {
            imageId: rootedParent.id,
            anchorId: "",
            topicId: node.id,
            point: { x: rootedParent.x + rootedParent.w / 2, y: rootedParent.y + rootedParent.h },
            fromAnchor: true,
            anchorNote: "",
            image: { x: rootedParent.x, y: rootedParent.y, w: rootedParent.w, h: rootedParent.h }
          };
          const dashed = createSvg("path");
          dashed.setAttribute("d", this.partLineData(line, boxFor(child)));
          dashed.addClass("vam-edge", "vam-image-part-line");
          lines.push(dashed);
          this.mapCanvas.partLineEls.set(node.id, { path: dashed, line });
          continue;
        }
        const path = createSvg("path");
        // The edge follows its parent's arrangement, which a branch of its own may change.
        const direction = lineKind(allNodes, sourceId, node.id, directionOf(parentId)) as LayoutKind;
        const rootedChild = rootedImages.get(node.id);
        const a = rootedParent ? unionBox(rootedParent) : boxFor(parent);
        const b = rootedChild ? unionBox(rootedChild) : boxFor(child);
        path.setAttribute(
          "d",
          direction === "right"
            ? edgePathData(a.x + a.width, a.y + a.height / 2, b.x, b.y + b.height / 2)
            : treeEdgePathData(a, b, direction, edgeDepth(node.id))
        );
        path.addClass("vam-edge");
        // A tree line from a card that changed or is affected up to an affected card.
        if (
          parentId === node.parentId &&
          hotNow.affected.has(parentId) &&
          (hotNow.changed.has(node.id) || hotNow.affected.has(node.id))
        )
          path.addClass("vam-edge-hot");
        if (!node.aimKind && this.styleOf(node.id).includes("line-thick")) path.setAttribute("data-line-thick", "");
        if (parentId !== node.parentId) path.addClass("vam-edge-convergence");
        // A mind map's own parent line is drawn lighter than the semantic lines (decision 35); AIM and the share viewer keep the accent line.
        if (!this.map.aim && parentId === node.parentId) path.setAttribute("data-parent-line", "");
        // An analysis tree's evidence points up at what it supports: a purple line with an arrow at the parent's end.
        const analysisEdge = !afterText && parentId === node.parentId && analysisOf.get(node.id) === "member";
        if (analysisEdge) {
          path.addClass("vam-edge-analysis");
          path.setAttribute("marker-start", `url(#${this.relationMarkerId}-analysis)`);
          analysisArrow = true;
        }
        // A line from an AI card to a child carries data upward: a thin grey line with an arrow at the parent's end.
        if (
          !analysisEdge &&
          !this.map.aim &&
          !afterText &&
          parentId === node.parentId &&
          isPromptEdge(id => this.livingRun.promptNoteOf(id), parentId)
        ) {
          path.addClass("vam-edge-prompt");
          path.setAttribute("marker-start", `url(#${this.relationMarkerId}-prompt)`);
          promptArrow = true;
        }
        lines.push(path);
        if (tipSkip && direction === "right" && parentId === node.parentId && !afterText && !tipSkip.has(parentId)) {
          if (!tipped.has(parentId)) {
            tipped.add(parentId);
            lines.push(argumentTipPath(a.x + a.width, a.y + a.height / 2));
          }
        }
        this.mapCanvas.edgeEls.set(`${sourceId}\u0000${node.id}`, path);
      }
    }
    // Both kinds of text edge share one lookup, preserving the first matching text item in map order.
    const textsById = new Map<string, TextItem>();
    if (this.mapCanvas.textEls.size)
      for (const item of this.map.canvasItems ?? [])
        if (item.kind === "text" && !textsById.has((item as TextItem).id))
          textsById.set((item as TextItem).id, item as TextItem);
    // A text node hangs from its topic by the same kind of line.
    for (const [textId, textEl] of this.mapCanvas.textEls) {
      const text = textsById.get(textId);
      const parent = text?.parentId ? this.mapCanvas.cardEls.get(text.parentId) : undefined;
      if (!text || !parent || textEl.classList.contains("is-free")) continue;
      const direction = directionOf(text.parentId as string) as LayoutKind;
      const path = createSvg("path");
      const a = boxFor(parent);
      const b = boxFor(textEl);
      path.setAttribute(
        "d",
        direction === "right"
          ? edgePathData(a.x + a.width, a.y + a.height / 2, b.x, b.y + b.height / 2)
          : treeEdgePathData(a, b, direction, edgeDepth(text.parentId as string) + 1)
      );
      path.addClass("vam-edge", "vam-text-edge");
      if (!this.map.aim) path.setAttribute("data-parent-line", "");
      lines.push(path);
    }
    // A free text block is joined to the cards it links to by a dashed line: no arrow, no label (canvas-text-node decision #2).
    let alive: Set<string> | undefined;
    for (const [textId, textEl] of this.mapCanvas.textEls) {
      if (!textEl.classList.contains("is-free")) continue;
      const text = textsById.get(textId);
      if (!text) continue;
      alive ??= new Set(allNodes.map(node => node.id));
      for (const cardId of this.liveLinks(text, alive)) {
        const card = this.mapCanvas.cardEls.get(cardId);
        if (!card) continue;
        const path = createSvg("path");
        path.setAttribute("d", relationPathData(boxFor(textEl), boxFor(card)));
        path.addClass("vam-text-link");
        path.setAttribute("data-text-id", textId);
        path.setAttribute("data-card-id", cardId);
        lines.push(path);
      }
    }
    // A reference hangs from its parent card by a dashed line (F01-x); an orphan reference is not drawn, so it has none.
    this.refConnectorEls.clear();
    for (const [refId, { el, parentId }] of this.refCardEls) {
      const parent = this.mapCanvas.cardEls.get(parentId);
      if (!parent) continue;
      const path = createSvg("path");
      path.setAttribute("d", relationPathData(boxFor(parent), boxFor(el)));
      path.addClass("vam-edge", "vam-ref-connector");
      path.setAttribute("data-ref-id", refId);
      if (!this.map.aim) path.setAttribute("data-parent-line", "");
      lines.push(path);
      this.refConnectorEls.set(refId, path);
    }
    // A fishbone also draws the main bone (spine) of each head that has a first-level topic on screen.
    if (mapDirection === "fishbone") {
      const children = childIndex(shown);
      for (const node of shown) {
        if (node.parentId || !this.mapCanvas.cardEls.has(node.id) || this.spineEls.has(node.id)) continue;
        const path = createSvg("path");
        path.addClass("vam-edge");
        path.setAttribute("data-spine", "");
        if (!this.map.aim) path.setAttribute("data-parent-line", "");
        this.spineEls.set(node.id, path);
        this.placeSpine(node.id, undefined, this.spineBoxes(node.id, children.get(node.id) ?? [], boxFor));
        if (path.getAttribute("d")) lines.push(path);
        else this.spineEls.delete(node.id);
      }
    }
    if (promptArrow || analysisArrow) {
      const defs = createSvg("defs");
      if (promptArrow) defs.appendChild(this.promptArrowMarker());
      if (analysisArrow) defs.appendChild(this.promptArrowMarker("analysis"));
      this.mapCanvas.edgesEl.appendChild(defs);
    }
    for (const line of lines) this.mapCanvas.edgesEl.appendChild(line);
    this.drawTreeZones();
    this.drawRelations(boxFor);
    this.syncRelationClasses();
    this.syncDependencyHighlight();
  }
  /**
   * The selected AI card's dependencies, as the planner resolves them: an AI dependency gets the run style, an ordinary
   * card it reads the read style, on the tree line between them. A pair with no tree line drawn (an explicit reference,
   * or a tree line left out for a relation) gets an overlay line while selected. Semantic lines are never marked.
   * Only the previous marks are undone, so a selection change costs the size of the highlight, not the map.
   */
  private syncDependencyHighlight(): void {
    for (const path of this.depMarks) path.removeClass("is-dep-run", "is-dep-read");
    this.depMarks = [];
    this.clearDependencyOverlays();
    const selected = this.selection.state.selected;
    if (!this.mapCanvas.edgesEl || !this.map || this.map.aim || !this.livingRun.livingGraph || !selected) return;
    if (this.selection.state.multiSelected.size > 1) return;
    const { run, read } = livingHighlight(this.livingRun.livingGraph, selected);
    const mark = (pairs: [string, string][], cls: string): void => {
      for (const [consumer, dep] of pairs) {
        const key = `${consumer}\u0000${dep}`;
        // A child that reads its parent shares the parent's tree line (keyed parent first).
        const path = this.mapCanvas.edgeEls.get(key) ?? this.mapCanvas.edgeEls.get(`${dep}\u0000${consumer}`);
        if (path) {
          path.addClass(cls);
          this.depMarks.push(path);
          continue;
        }
        // Collapsed away: with one end hidden there is nothing to join.
        const from = this.mapCanvas.cardEls.get(consumer);
        const to = this.mapCanvas.cardEls.get(dep);
        if (!from || !to) continue;
        const overlay = createSvg("path");
        overlay.setAttribute("d", relationPathData(boxOf(from), boxOf(to)));
        overlay.setAttribute("data-dep", key);
        overlay.addClass("vam-edge-dep-overlay", cls);
        this.mapCanvas.edgesEl?.appendChild(overlay);
        this.depOverlays.push(overlay);
      }
    };
    mark(run, "is-dep-run");
    mark(read, "is-dep-read");
  }
  private clearDependencyOverlays(): void {
    for (const overlay of this.depOverlays) overlay.remove();
    this.depOverlays = [];
  }
  /**
   * Semantic links (`supports` and the other kinds, A -> B) in the same layer as the parent-child edges, each leaving
   * the nearest edge of A and entering the nearest edge of B. The kind sets the line pattern in styles.css; the
   * arrowhead is the plain one (all but "related", which has none) or the barred one ("contradicts"); "derives from"
   * is a double line (the outer line, then a canvas-coloured inner line). A link is not drawn when an end is off screen
   * (collapsed); the type of either end never hides a link, and a hand-written cycle is drawn as it is. An AIM map
   * draws none, and its file keeps the key.
   */
  private drawRelations(boxFor = edgeBoxReader(boxOf)): void {
    this.relationEls.clear();
    this.relationHitEls.clear();
    this.relationLabelEls.clear();
    this.relationGapEls.clear();
    this.relationData.clear();
    this.relationLabelAt.clear();
    this.relationPainted.clear();
    this.relationExpanded.clear();
    if (!this.mapCanvas.edgesEl || !this.map || !this.relationsEnabled()) return;
    this.anchorLinks.clear();
    const links: {
      from: HTMLElement;
      to: HTMLElement;
      key: string;
      kind: TopicRelation["kind"];
      relation: TopicRelation;
      anchor?: AnchorLine;
    }[] = [];
    for (const relation of this.map.topicRelations ?? []) {
      const from = this.mapCanvas.cardEls.get(relation.from) ?? this.refEls.get(relation.from),
        to = this.mapCanvas.cardEls.get(relation.to) ?? this.refEls.get(relation.to);
      if (!from || !to) continue;
      links.push({ from, to, key: relationIdentity(relation), kind: relation.kind, relation });
    }
    // Anchor lines come after the topic lines, so a map without them draws exactly what it did.
    for (const [key, anchor, relation] of this.anchorLinesToDraw()) {
      const card = this.mapCanvas.cardEls.get(anchor.topicId);
      if (!card) continue;
      this.anchorLinks.set(key, anchor);
      links.push({ from: card, to: card, key, kind: relation.kind, relation, anchor });
    }
    if (!links.length) return;
    // Measure every endpoint once, before adding SVG elements; paths and labels share the same geometry.
    const axis = relationAxisFor(layoutOf(this.map).direction);
    const measured = links.map(link => {
      const to = boxFor(link.to);
      if (link.anchor)
        return {
          ...link,
          d: this.anchorPathData(link.anchor, to),
          at: this.anchorLabelPoint(link.anchor, to)
        };
      const from = boxFor(link.from);
      return { ...link, d: relationPathData(from, to, axis), at: relationLabelPoint(from, to, axis) };
    });
    const hotShown = this.shownChanges();
    const defs = createSvg("defs");
    defs.appendChild(this.relationMarker(this.relationMarkerId, false));
    defs.appendChild(this.relationMarker(this.relationBarMarkerId, true));
    this.mapCanvas.edgesEl.appendChild(defs);
    for (const link of measured) {
      const d = link.d,
        marker =
          link.kind === "related"
            ? null
            : `url(#${link.kind === "contradicts" ? this.relationBarMarkerId : this.relationMarkerId})`;
      const path = createSvg("path");
      path.setAttribute("d", d);
      if (marker) path.setAttribute("marker-end", marker);
      path.addClass("vam-relation");
      path.addClass(`vam-relation-${link.kind}`);
      // The basis end of the line is flagged and the card built on it is affected.
      const basisEnd =
        link.kind === "derives_from" ? link.relation.to : link.kind === "supports" ? link.relation.from : "";
      const userEnd = basisEnd === link.relation.to ? link.relation.from : link.relation.to;
      if (
        basisEnd &&
        (hotShown.changed.has(basisEnd) || hotShown.affected.has(basisEnd)) &&
        hotShown.affected.has(userEnd)
      )
        path.addClass("vam-relation-hot");
      // Marks the lines the PNG/SVG export leaves out (the three parts of an anchor line, and its label below).
      if (link.anchor) path.setAttribute("data-anchor-relation", "");
      this.mapCanvas.edgesEl.appendChild(path);
      this.relationEls.set(link.key, path);
      this.relationData.set(link.key, link.relation);
      if (link.kind === "derives_from") {
        // The inner line in the canvas colour leaves the outer one as two rails; its own arrowhead keeps the tip whole.
        const gap = createSvg("path");
        gap.setAttribute("d", d);
        if (marker) gap.setAttribute("marker-end", marker);
        gap.addClass("vam-relation-gap");
        if (link.anchor) gap.setAttribute("data-anchor-relation", "");
        this.mapCanvas.edgesEl.appendChild(gap);
        this.relationGapEls.set(link.key, gap);
      }
      // The wide invisible path is what the pointer meets; the visible line and the parent-child edges ignore it.
      const hit = createSvg("path");
      hit.setAttribute("d", d);
      hit.addClass("vam-relation-hit");
      if (link.anchor) hit.setAttribute("data-anchor-relation", "");
      const key = link.key;
      hit.addEventListener("pointerdown", event => {
        // A press on a line is not a press on the empty canvas: no pan, no marquee, no clearing of the selection.
        event.stopPropagation();
        this.selection.selectRelation(key);
        this.syncRelationClasses();
      });
      // The click (not the press) opens the editor, so the dialog never opens under a pointer that is still down.
      hit.addEventListener("click", event => {
        event.stopPropagation();
        this.selection.selectRelation(key);
        this.syncRelationClasses();
        if (link.anchor)
          this.openAnchorRelationEditor({
            imageId: link.anchor.imageId,
            anchorId: link.anchor.anchorId,
            topicId: link.anchor.topicId
          });
        else this.openRelationEditor(link.relation);
      });
      hit.addEventListener("pointerenter", () => {
        this.hoverRelation = key;
        this.syncRelationClasses();
      });
      hit.addEventListener("pointerleave", () => {
        if (this.hoverRelation === key) this.hoverRelation = null;
        this.syncRelationClasses();
      });
      this.mapCanvas.edgesEl.appendChild(hit);
      this.relationHitEls.set(key, hit);
    }
    for (const link of measured) {
      const label = createSvg("text");
      label.addClass("vam-relation-label");
      if (link.anchor) label.setAttribute("data-anchor-relation", "");
      if (link.anchor && (link.relation as { ring?: boolean }).ring === true && link.kind === "related")
        label.addClass("is-ring-quiet");
      this.mapCanvas.edgesEl.appendChild(label);
      this.relationLabelEls.set(link.key, label);
      this.placeRelationLabel(link.key, link.at);
    }
    // A relation that is gone (removed, merged, collapsed away) cannot stay selected.
    this.selection.pruneRelation(new Set(this.relationEls.keys()));
    if (this.hoverRelation && !this.relationEls.has(this.hoverRelation)) this.hoverRelation = null;
    if (this.previewRelation && !this.relationEls.has(this.previewRelation)) this.previewRelation = null;
  }
  /** Moves one anchor line (all its parts and its label) to meet a topic card that stands at `box`. */
  private placeAnchorLine(key: string, line: AnchorLine, box: RelationBox): void {
    const d = this.anchorPathData(line, box);
    this.relationEls.get(key)?.setAttribute("d", d);
    this.relationHitEls.get(key)?.setAttribute("d", d);
    this.relationGapEls.get(key)?.setAttribute("d", d);
    this.placeRelationLabel(key, this.anchorLabelPoint(line, box));
  }
  /**
   * The side of its picture a ring card stands on, or null when the line is not a ring line or the card has been dragged
   * into the picture (the end rule does not hold there; the caller falls back to the curve). Reads only the line it is given:
   * a drag preview passes a moved copy.
   */
  private anchorLineSide(line: AnchorLine, box: RelationBox): ReturnType<typeof ringSide> | null {
    const image = line.image;
    if (!image) return null;
    const cx = box.x + box.width / 2,
      cy = box.y + box.height / 2;
    if (cx > image.x && cx < image.x + image.w && cy > image.y && cy < image.y + image.h) return null;
    return ringSide(image, { x: box.x, y: box.y, w: box.width, h: box.height });
  }
  private anchorPathData(line: AnchorLine, box: RelationBox): string {
    const side = this.anchorLineSide(line, box);
    return side
      ? pointToBoxStraightPathData(line.point, box, side, line.fromAnchor)
      : pointToBoxPathData(line.point, box, line.fromAnchor);
  }
  /** The dashed line from a picture to a part of its root that has no anchor: from the exact middle of the picture's lower edge (no dot to leave room for). */
  private partLineData(line: AnchorLine, box: RelationBox): string {
    const side = this.anchorLineSide(line, box);
    return side
      ? pointToBoxStraightPathData(line.point, box, side, true, 0)
      : pointToBoxPathData(line.point, box, line.fromAnchor);
  }
  private anchorLabelPoint(line: AnchorLine, box: RelationBox): { x: number; y: number } {
    const side = this.anchorLineSide(line, box);
    return side
      ? pointToBoxStraightLabelPoint(line.point, box, side, line.fromAnchor)
      : pointToBoxLabelPoint(line.point, box, line.fromAnchor);
  }
  /**
   * Every anchor relation that can be drawn: its anchor has a 2D position (map units from the image's data, so a missing
   * picture file does not matter), and the other end is an id. The caller skips a topic that is not on screen.
   */
  private anchorLinesToDraw(): [string, AnchorLine, TopicRelation][] {
    const out: [string, AnchorLine, TopicRelation][] = [];
    // On a picture with a ring every line is straight (the ring's placement allows for them); other pictures keep curves.
    const ringed = new Set(ringMembers(this.map?.canvasItems ?? [], this.map?.nodes ?? []).map(m => m.imageId));
    for (const item of this.map?.canvasItems ?? []) {
      if (!isAnnotatedImage(item)) continue;
      for (const relation of item.relations ?? []) {
        const anchor = item.anchors.find(a => a.id === relation.from || a.id === relation.to);
        if (!anchor || !isImage2dAnchor(anchor)) continue;
        const point = { x: item.x + anchor.at.x * item.w, y: item.y + anchor.at.y * item.h };
        if (!Number.isFinite(point.x) || !Number.isFinite(point.y)) continue;
        const fromAnchor = anchor.id === relation.from,
          topicId = fromAnchor ? relation.to : relation.from;
        out.push([
          anchorLineKey(item.id, anchor.id, topicId),
          {
            imageId: item.id,
            anchorId: anchor.id,
            topicId,
            point,
            fromAnchor,
            anchorNote: anchor.note ?? "",
            ...(ringed.has(item.id) ? { image: { x: item.x, y: item.y, w: item.w, h: item.h } } : {})
          },
          relation
        ]);
      }
    }
    return out;
  }
  /** The arrowhead of a Prompt line, drawn at the line's start (the parent's end) and turned to point at the parent, in neutral grey. */
  private promptArrowMarker(kind: "prompt" | "analysis" = "prompt"): SVGMarkerElement {
    const marker = createSvg("marker"),
      arrow = createSvg("path");
    marker.setAttribute("id", `${this.relationMarkerId}-${kind}`);
    marker.setAttribute("viewBox", "0 0 10 10");
    marker.setAttribute("refX", "10");
    marker.setAttribute("refY", "5");
    marker.setAttribute("markerWidth", "10");
    marker.setAttribute("markerHeight", "10");
    marker.setAttribute("markerUnits", "userSpaceOnUse");
    marker.setAttribute("orient", "auto-start-reverse");
    arrow.setAttribute("d", "M 0 0 L 10 5 L 0 10 z");
    arrow.addClass(kind === "analysis" ? "vam-analysis-arrow" : "vam-prompt-arrow");
    marker.appendChild(arrow);
    return marker;
  }
  /**
   * An arrowhead whose tip sits exactly on the end of the line (`refX` is the tip), so it stops at the card edge. The
   * barred one puts the bar on the line before the arrowhead's base: past the tip it would sit under the opaque card.
   * Plain: viewBox 10 wide, base x 0, tip x 10. Barred: 14 wide, bar x 1, base x 4, tip x 14.
   */
  private relationMarker(id: string, barred: boolean): SVGMarkerElement {
    const marker = createSvg("marker"),
      arrow = createSvg("path"),
      width = barred ? 14 : 10,
      base = barred ? 4 : 0;
    marker.setAttribute("id", id);
    marker.setAttribute("viewBox", `0 0 ${width} 10`);
    marker.setAttribute("refX", String(width));
    marker.setAttribute("refY", "5");
    marker.setAttribute("markerWidth", String(width));
    marker.setAttribute("markerHeight", "10");
    marker.setAttribute("markerUnits", "userSpaceOnUse");
    marker.setAttribute("orient", "auto");
    arrow.setAttribute("d", `M ${base} 0 L ${width} 5 L ${base} 10 z`);
    arrow.addClass("vam-relation-arrow");
    if (barred) {
      const bar = createSvg("path");
      bar.setAttribute("d", "M 1 0 L 1 10");
      bar.addClass("vam-relation-arrow-bar");
      marker.appendChild(arrow);
      marker.appendChild(bar);
    } else marker.appendChild(arrow);
    return marker;
  }
  /**
   * The text of a relation label: just the name normally; while the line is selected (or hovered) "Name: A → B"
   * ("—" for related) and, on a second line, the note cut to 60 characters with an ellipsis. Text only, never markup.
   */
  private paintRelationLabel(key: string, expanded: boolean): void {
    const label = this.relationLabelEls.get(key),
      link = this.relationData.get(key);
    if (!label || !link) return;
    const name = t(RELATION_NAME_KEY[link.kind]);
    if (!expanded) {
      label.textContent = name;
      return;
    }
    label.textContent = "";
    const anchored = this.anchorLinks.get(key),
      titleOf = (id: string): string =>
        anchored && id === anchored.anchorId
          ? anchored.anchorNote
            ? t("ui.anchor_relation_end_0", anchored.anchorNote)
            : t("ui.anchor_relation_end_empty")
          : (this.notes.get(id)?.title ?? this.knowledgeRefLabel(id) ?? id),
      at = this.relationLabelAt.get(key),
      head = createSvg("tspan");
    head.textContent = t(
      link.kind === "related" ? "ui.relation_label_full_related_0_1_2" : "ui.relation_label_full_0_1_2",
      name,
      titleOf(link.from),
      titleOf(link.to)
    );
    if (at) head.setAttribute("x", String(at.x));
    label.appendChild(head);
    if (link.description) {
      const note = createSvg("tspan"),
        chars = Array.from(link.description);
      note.textContent =
        chars.length > RELATION_LABEL_NOTE_MAX
          ? `${chars.slice(0, RELATION_LABEL_NOTE_MAX).join("")}…`
          : link.description;
      if (at) note.setAttribute("x", String(at.x));
      note.setAttribute("dy", "1.3em");
      label.appendChild(note);
    }
  }
  private placeRelationLabel(key: string, point: { x: number; y: number }): void {
    this.relationLabelAt.set(key, point);
    const label = this.relationLabelEls.get(key);
    if (!label) return;
    label.setAttribute("x", String(point.x));
    label.setAttribute("y", String(point.y));
    // The tspans of an expanded label carry their own x; they follow the line.
    for (const part of Array.from(label.children)) part.setAttribute("x", String(point.x));
  }
  /**
   * Repaints the relation highlights from the current state, without touching the DOM structure: with topics selected
   * (single or multiple), the semantic lines touching them are `is-related` and the rest `is-dimmed` (parent-child
   * edges stay as they are); the selected (or panel-previewed) line is `is-selected` and shows its name, as does a
   * hovered line; both end cards get `is-relation-end`.
   */
  private syncRelationClasses(): void {
    const chosen = new Set(this.selection.state.multiSelected);
    if (this.selection.state.selected) chosen.add(this.selection.state.selected);
    const ends = new Set<string>();
    // A card that is gone cannot stay hovered (mouseleave never comes for a removed card).
    if (this.hoverTopic && !this.mapCanvas.cardEls.has(this.hoverTopic)) this.hoverTopic = null;
    if (this.hoverAnchor && this.anchorDots.get(this.hoverAnchor)?.isConnected === false) this.hoverAnchor = null;
    // Anchor lines are emphasised by a selected, hovered or focused card and by a hovered or focused anchor; topic lines by the selection only.
    const aimed = new Set(chosen);
    if (this.hoverTopic) aimed.add(this.hoverTopic);
    const anchorsOn = new Set<string>();
    // A picture's own lines never fade while its root topic (the title bar) is selected or hovered: they are its parts' lines.
    const ownRootAimed = new Set<string>();
    for (const [rootId, image] of this.mapLayout.rootsOf()) if (aimed.has(rootId)) ownRootAimed.add(image.id);
    for (const [key, path] of this.relationEls) {
      const anchored = this.anchorLinks.get(key);
      const [fromId, toId] = anchored ? [anchored.topicId, anchored.topicId] : key.split("\u0000");
      const related =
          chosen.has(fromId) ||
          chosen.has(toId) ||
          (!!anchored && this.hoverAnchor === `${anchored.imageId}\u0000${anchored.anchorId}`),
        active = key === this.selection.state.selectedRelation || key === this.previewRelation;
      if (anchored) {
        const on = aimed.has(anchored.topicId) || this.hoverAnchor === `${anchored.imageId}\u0000${anchored.anchorId}`;
        if (on) anchorsOn.add(`${anchored.imageId}\u0000${anchored.anchorId}`);
        path.toggleClass("is-related", on);
        path.toggleClass(
          "is-dimmed",
          (aimed.size > 0 || !!this.hoverAnchor) && !on && !ownRootAimed.has(anchored.imageId)
        );
      } else {
        path.toggleClass("is-related", related);
        path.toggleClass("is-dimmed", chosen.size > 0 && !related);
      }
      path.toggleClass("is-selected", active);
      const expanded = active || key === this.hoverRelation;
      this.relationLabelEls.get(key)?.toggleClass("is-expanded", expanded);
      if (this.relationExpanded.has(key) !== expanded || !this.relationPainted.has(key)) {
        this.paintRelationLabel(key, expanded);
        this.relationPainted.add(key);
        if (expanded) this.relationExpanded.add(key);
        else this.relationExpanded.delete(key);
      }
      if (active) {
        ends.add(fromId);
        ends.add(toId);
      }
    }
    for (const [ref, dot] of this.anchorDots) {
      if (dot.isConnected === false) this.anchorDots.delete(ref);
      else dot.toggleClass("is-related", anchorsOn.has(ref));
    }
    for (const id of new Set([...this.relationEndIds, ...ends]))
      this.mapCanvas.cardEls.get(id)?.toggleClass("is-relation-end", ends.has(id));
    this.relationEndIds = ends;
  }
  /** A panel row stands for its line: focusing it selects the line, hovering previews it with the same highlight and name. */
  private bindRelationRow(
    row: HTMLElement,
    link: TopicRelation,
    ariaLabel: string,
    key = relationIdentity(link)
  ): void {
    row.tabIndex = 0;
    row.setAttr("role", "group");
    row.setAttr("aria-label", ariaLabel);
    row.addEventListener("focus", () => {
      this.selection.selectRelation(key);
      this.syncRelationClasses();
    });
    row.addEventListener("blur", () => {
      this.selection.deselectRelation(key);
      this.syncRelationClasses();
    });
    row.addEventListener("mouseenter", () => {
      this.previewRelation = key;
      this.syncRelationClasses();
    });
    row.addEventListener("mouseleave", () => {
      if (this.previewRelation === key) this.previewRelation = null;
      this.syncRelationClasses();
    });
  }
  /** The research's canonical Detail step for a card's own style (no Notice, nothing written); identity for "AI suggested". */
  private async chatCanonicalDetailOf(node: MapNode): Promise<(detail: string) => string> {
    const note = await this.plugin.repo.readNote(node.path, this.map ?? undefined);
    await this.noteStyles.refresh();
    const language = cardOutputLanguage(
      this.map,
      this.plugin.settings.language,
      note.title,
      existingNoteLanguage(note)
    );
    const style = this.topicStyle(note, undefined, language);
    if (style.aiSections) return detail => detail;
    return detail => canonicalDetail(detail, noteLanguageOf(language), style.template);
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
      chatRollup: () => this.chatRollup,
      render: () => this.render(),
      hydrate: () => this.mapWrite.hydrate(),
      treeRunActive: () => this.runAvailability.treeRunActive(),
      undoNotice: (message, previous) => this.noteRecord.undoNotice(message, previous),
      recordNoteWrite: (...args) => this.noteRecord.recordNoteWrite(...args),
      queueCharts: job => this.noteRecord.queueCharts(job),
      writebackHooks: () => this.noteRecord.writebackHooks(),
      planBlocks: () => this.planBlocks,
      startSynthesis: (...args) => this.startSynthesis(...args)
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
      livingRun: () => this.livingRun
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
      updateHistoryButtons: () => this.updateHistoryButtons(),
      enqueue: work => this.enqueue(work),
      travel: forward => this.travel(forward),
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
      presentation: () => !!this.presentation,
      notesLoading: () => this.notesLoading(),
      closed: () => this.closed,
      render: () => this.render(),
      openSelectionSynthesis: pending => this.openSelectionSynthesis(pending),
      saveIntegratedNode: (...args) => this.saveIntegratedNode(...args)
    }));
  }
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
      refResolved: () => this.refResolved,
      onScreenSiblingOrder: map => this.mapLayout.onScreenSiblingOrder(map),
      bookPlanChatDeps: () => this.bookPlanChatDeps(),
      locateCrossMapCard: card => this.locateCrossMapCard(card),
      readChatFile: path => this.readChatFile(path)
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
      travel: forward => this.travel(forward),
      imageMode: () => this.chatControl.chatImageMode(),
      closed: () => this.closed,
      readChatFile: path => this.readChatFile(path)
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
      canvasControlsEl: () => this.canvasControlsEl,
      locateChatTopic: id => this.locateChatTopic(id),
      applySelectionChange: change => this.applySelectionChange(change)
    }));
  }
  private chatResearchState?: ChatResearchRun;
  /** The research batches the map chat starts and reruns, and what the chat is told as they run (chat-research-run.ts). */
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
      startSynthesis: (...args) => this.startSynthesis(...args)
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
      notesLoading: () => this.notesLoading(),
      presentation: () => this.presentation,
      livingRun: () => this.livingRun,
      canSelectTopics: () => this.canSelectTopics()
    }));
  }
  /** The end of a reply's writes: its one undo step, and the other tabs of the maps it touched forget their history. */
  private async closeChatReply(
    run: ChatRun,
    path: string,
    touched: Set<string>,
    record: Parameters<ChatUndo["closeReply"]>[3],
    own: boolean,
    wrote: boolean
  ): Promise<void> {
    await this.chatUndo.closeReply(run, path, touched, record, own, wrote);
    if (wrote) {
      for (const view of this.plugin.views()) if (view !== this && touched.has(view.path)) view.history.clear();
      this.updateHistoryButtons();
    }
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
      closeReply: (...args) => this.closeChatReply(...args)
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
      ringTidyNeeded: (...args) => this.mapLayout.ringTidyNeeded(...args),
      tidyAfterResize: (...args) => this.mapLayout.tidyAfterResize(...args),
      placeRingMember: (...args) => this.mapLayout.placeRingMember(...args),
      solveRingsIn: (...args) => this.mapLayout.solveRingsIn(...args),
      fitCards: (...args) => this.fitCards(...args),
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
      chatPickKind: (...args) => this.chatPickKind(...args),
      knowledgeRefLabel: (...args) => this.knowledgeRefLabel(...args)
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
  private chatWindowState?: ChatWindow;
  /** Where the map chat window is (chat-window.ts). */
  private get chatWindow(): ChatWindow {
    return (this.chatWindowState ??= new ChatWindow({
      plugin: () => this.plugin,
      chat: () => this.chat,
      map: () => this.map,
      path: () => this.path,
      blankMapPaths: () => this.blankMapPaths,
      contentEl: () => this.contentEl,
      viewportEl: () => this.mapCanvas.viewportEl,
      closed: () => this.closed,
      hiddenTab: () => this.mapCanvas.hiddenTab(),
      mapWindowIsActive: () => this.mapCanvas.mapWindowIsActive(),
      placeMapTools: () => this.placeMapTools()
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
      fillCardPreview: (summary, text) => this.fillCardPreview(summary, text)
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
      render: () => this.render()
    }));
  }
  private treeAlignmentState?: TreeAlignment;
  /** Which cards changed since the cards above them were written, and the supports-lines a research run adds (tree-alignment.ts). */
  private get treeAlignment(): TreeAlignment {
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
      subtreePlanNodes: () => this.subtreePlanNodes(),
      basisRelations: () => this.basisRelations(),
      planNodesOf: (map, notes) => this.cardContext.planNodesOf(map, notes),
      isFinalQuestionOf: (map, notes, id) => this.cardContext.isFinalQuestionOf(map, notes, id)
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
      imagePurposeAbove: node => this.imagePurposeAbove(node),
      chooseTopicStyle: node => this.chooseTopicStyle(node),
      nodeById: id => this.mapNodeById(id)
    }));
  }
  private ancestorContext(...args: Parameters<CardTaskContext["ancestorContext"]>) {
    return this.cardContext.ancestorContext(...args);
  }
  private ancestorPathContext(...args: Parameters<CardTaskContext["ancestorPathContext"]>) {
    return this.cardContext.ancestorPathContext(...args);
  }
  private ancestorChain(...args: Parameters<CardTaskContext["ancestorChain"]>) {
    return this.cardContext.ancestorChain(...args);
  }
  private proposalTone(...args: Parameters<CardTaskContext["proposalTone"]>) {
    return this.cardContext.proposalTone(...args);
  }
  private mapStyle(...args: Parameters<CardTaskContext["mapStyle"]>) {
    return this.cardContext.mapStyle(...args);
  }
  private mapStyleCached(...args: Parameters<CardTaskContext["mapStyleCached"]>) {
    return this.cardContext.mapStyleCached(...args);
  }
  private refreshNoteStyles(...args: Parameters<CardTaskContext["refreshNoteStyles"]>) {
    return this.cardContext.refreshNoteStyles(...args);
  }
  private topicStyle(...args: Parameters<CardTaskContext["topicStyle"]>) {
    return this.cardContext.topicStyle(...args);
  }
  private topicReferenceGroup(...args: Parameters<CardTaskContext["topicReferenceGroup"]>) {
    return this.cardContext.topicReferenceGroup(...args);
  }
  private outputLanguageMemory(...args: Parameters<CardTaskContext["outputLanguageMemory"]>) {
    return this.cardContext.outputLanguageMemory(...args);
  }
  private taskSourceSettings(...args: Parameters<CardTaskContext["taskSourceSettings"]>) {
    return this.cardContext.taskSourceSettings(...args);
  }
  private usageMapField(...args: Parameters<CardTaskContext["usageMapField"]>) {
    return this.cardContext.usageMapField(...args);
  }
  private planRequestBase(...args: Parameters<CardTaskContext["planRequestBase"]>) {
    return this.cardContext.planRequestBase(...args);
  }
  private batchLanguageSource(...args: Parameters<CardTaskContext["batchLanguageSource"]>) {
    return this.cardContext.batchLanguageSource(...args);
  }
  private modelFor(...args: Parameters<CardTaskContext["modelFor"]>) {
    return this.cardContext.modelFor(...args);
  }
  private readMapSourceGroups(...args: Parameters<CardTaskContext["readMapSourceGroups"]>) {
    return this.cardContext.readMapSourceGroups(...args);
  }
  private readLivingMapSourceReport(...args: Parameters<CardTaskContext["readLivingMapSourceReport"]>) {
    return this.cardContext.readLivingMapSourceReport(...args);
  }
  private subtreePlanNodes(...args: Parameters<CardTaskContext["subtreePlanNodes"]>) {
    return this.cardContext.subtreePlanNodes(...args);
  }
  private basisNodes(...args: Parameters<CardTaskContext["basisNodes"]>) {
    return this.cardContext.basisNodes(...args);
  }
  private basisRelations(...args: Parameters<CardTaskContext["basisRelations"]>) {
    return this.cardContext.basisRelations(...args);
  }
  private isFinalQuestionId(...args: Parameters<CardTaskContext["isFinalQuestionId"]>) {
    return this.cardContext.isFinalQuestionId(...args);
  }
  private relationsEnabled(...args: Parameters<CardTaskContext["relationsEnabled"]>) {
    return this.cardContext.relationsEnabled(...args);
  }
  private isImageRootId(...args: Parameters<CardTaskContext["isImageRootId"]>) {
    return this.cardContext.isImageRootId(...args);
  }
  private get noteStyles(): NoteStyleStore {
    return this.cardContext.noteStyles;
  }
  private noticeBlockIssues(...args: Parameters<CardTaskContext["noticeBlockIssues"]>) {
    return this.cardContext.noticeBlockIssues(...args);
  }
  /**
   * The topic's note style picker (right-click "Note style…", or the Notice above). Apply writes `note-style` only; "Follow
   * the topic type" removes it with the old `detail-template` and `tone`. One undoable step for the topic file; choosing alone,
   * Cancel and Esc write nothing.
   */
  private async chooseTopicStyle(node: MapNode): Promise<void> {
    if (!this.map || this.presentation) return;
    const path = node.path;
    const note = await this.plugin.repo.readNote(path, this.map);
    const refocus = (): void => this.mapCanvas.cardEls.get(node.id)?.focus?.();
    await openTopicStyleChooser(this.app, this.plugin, {
      note,
      kind: note.topicKind ?? "topic",
      anchor: this.mapCanvas.cardEls.get(node.id),
      dismissed: refocus,
      write: ref =>
        this.enqueue(async () => {
          if (!this.map) return;
          const viewport = clone(this.map.viewport);
          const entry = await this.mapWrite
            .beginMapTransaction()
            .rewriteNote(path, (target, _attachment, scoped) => scoped.writeNoteStyle(target, ref))
            .editMap(this.path, map => {
              map.viewport = clone(viewport);
            })
            .commit({ deferRebuild: true, label: t("ui.note_style") });
          this.history.push(entry);
          await this.mapWrite.refreshAfterSavedChange();
          refocus();
        })
    });
  }
}

/**
 * Loads a book picture the way the card will (a real image load with no referrer, not an HTTP status); 8 s limit. Needs no map view:
 * an annotation or the editor menu re-finds a picture from a chapter note alone.
 */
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
