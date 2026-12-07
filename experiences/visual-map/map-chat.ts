import { Keymap, setIcon } from "obsidian";
import { t, type TranslationKey } from "../../i18n";
import type { ImageCandidate } from "../../core/image-candidates";
import { summarizeBasis, type BasisSummaryEntry, type MapChatBasis, type ReplyBasis } from "../../core/map-chat-basis";
import { MAP_CHAT_TURN_CHAR_LIMIT, type MapChatContinuationInput, type MapChatTurn } from "../../core/map-chat-context";
import {
  mapChatAutoMaxCalls,
  MAP_CHAT_CHAIN_MAX_ROUNDS,
  MAP_CHAT_CHAIN_WAIT_MS,
  type MapChatChainEndReason,
  type MapChatChainPanel,
  type MapChatChainState,
  type MapChatChainWaiting
} from "../../core/map-chat-chain";
import type { RestoredChainResume } from "../../core/map-chat-records";
import { summarizeChatBatch, type ChatBatch, type ChatBatchSummary } from "../../core/map-chat-batch";
import { renderChatMarkdown } from "../../core/map-chat-render";
import { hasUnsavedChat } from "../../core/map-chat-transcript";
import { groupTasks } from "../../core/map-chat-task";
import { createProgressDisclosure, stepMark, type ProgressDisclosureState } from "../../ui/progress-disclosure";
import {
  clampMapChatWidth,
  countChatLines,
  splitChatLines,
  MAP_CHAT_WIDTH_DEFAULT,
  MAP_CHAT_WIDTH_MAX,
  MAP_CHAT_WIDTH_MIN,
  MAP_CHAT_WIDTH_STEP,
  type ChatLineCounts
} from "../../core/map-chat-layout";
import { MapChatPaintScope } from "./map-chat-paint-scope";
import type { ResumeItem, ResumeSummary } from "../../core/map-chat-resume";
import type { ImpactItem, ImpactResult } from "../../core/map-impact";
import { errorMessage } from "../../core/error-message";
import { buildComparisonTable, comparisonColumnHeader, type MapChatComparison } from "../../core/map-chat-comparison";
import type { MapChatUpgrade } from "../../core/steps/map-chat/step";
import {
  BOOK_WORDS,
  asksForBook,
  askMinutes,
  askPrefill,
  renderBookAsk,
  type BookAnswer,
  type BookAsk,
  type BookAskUi
} from "./map-chat-book-ask";

/**
 * How much of each earlier round's reply a chain keeps in history. A chain has up to {@link MAP_CHAT_CHAIN_MAX_ROUNDS} rounds in one
 * history turn; whole replies would make that one turn as long as all of them, so the last round (what the chain ended on) stays whole
 * and the earlier ones are cut to their opening, which usually says what the round did.
 */
export const MAP_CHAT_CHAIN_EARLIER_REPLY_CHARS = 400;

/**
 * The assistant text of one history turn: a single reply as it is; the replies of a chain in order, a blank line apart, each automatic
 * round headed by its label (with its number when known), every reply but the last cut to {@link MAP_CHAT_CHAIN_EARLIER_REPLY_CHARS}.
 * The context keeps only the head of a turn longer than {@link MAP_CHAT_TURN_CHAR_LIMIT}, which would cut the last round, so when the
 * whole is longer the earlier rounds give up more of their text first (down to their label) to keep the last round whole.
 */
export function chainReplyText(replies: readonly { text: string; auto?: MapChatAutoInfo }[]): string {
  const render = (earlier: number): string =>
    replies
      .map((reply, index) => {
        const chars = Array.from(reply.text.trim());
        const body =
          index < replies.length - 1 && chars.length > earlier
            ? `${chars.slice(0, Math.max(0, earlier - 1)).join("")}…`
            : reply.text;
        if (!reply.auto) return body;
        const label = reply.auto.round
          ? t("ui.map_chat_auto_round_0_1", reply.auto.round, reply.auto.maxRounds)
          : t("ui.map_chat_role_auto");
        return `[${label}]\n${body}`;
      })
      .join("\n\n");
  let earlier = MAP_CHAT_CHAIN_EARLIER_REPLY_CHARS;
  let text = render(earlier);
  while (text.length > MAP_CHAT_TURN_CHAR_LIMIT && earlier > 0) text = render((earlier = Math.floor(earlier / 2)));
  return text;
}

/** What the user attached to the next message. Topic chips come from a dragged card; snippets and files from a drop. */
export type MapChatChip =
  | { kind: "topic"; id: string }
  | { kind: "snippet"; path: string; text: string; pathGuessed: boolean }
  | { kind: "file"; path: string };

export interface MapChatLine {
  status: "done" | "skipped" | "failed";
  text: string;
  /**
   * The picture searches this line stands for (one per target card). The line says how they stand now (see {@link settledLine}),
   * so it never claims a result the block under the reply does not show.
   */
  imageGroup?: MapChatImages[];
  /**
   * What the card or cards this line stands for were built from (decided by the program; "read", never "checked"). Kept with the
   * line in memory and in the conversation record. The panel shows it from P4 on.
   */
  basis?: MapChatBasis;
  /** Shown on its own like a line the reader has to look at, not folded into the done count. */
  loud?: boolean;
  /** A failed line whose own Notice was already raised (an expansion that failed): the run end adds none. In memory only. */
  noticed?: boolean;
  /** A research count line (proofread, picture search): the topic chat shows it with the answer, not only in the line list. */
  tally?: boolean;
  /** The one card the line is about: the panel offers "Locate" while it is on the map. In memory only (the record drops it). */
  nodeId?: string;
}

/** A search block that ended with a picture put into its card. */
export function placedImage(block: MapChatImages): MapChatImageItem | undefined {
  return block.state === "ready" ? block.items.find(item => item.inserted) : undefined;
}
/** A canvas picture that did not come: the search was stopped, so it says so instead of "no picture was found". */
const canvasMissedKey = (blocks: MapChatImages[]): TranslationKey =>
  blocks.every(block => block.state === "stopped")
    ? "ui.map_chat_note_images_stopped"
    : "ui.map_chat_line_canvas_image_missed";
/** Why the picture check ended a canvas search without a picture: the words of its code (the number of pictures looked at when it is known). */
export function imageCheckWords(block: MapChatImages): string | undefined {
  if (block.code === "check-timeout") return t("ui.map_chat_images_check_timeout");
  if (block.code === "check-failed") return t("ui.map_chat_images_check_failed");
  if (block.code === "none-fits")
    return block.looked ? t("ui.map_chat_images_none_fit_0", block.looked) : t("ui.map_chat_images_none_fit");
  return undefined;
}
/** The picture check ended with an error that a new try may not have: the message gets the retry button. */
const retryableCheck = (message: MapChatMessage): boolean =>
  !message.stale && !!message.images?.some(block => block.code === "check-timeout" || block.code === "check-failed");
/** The line as it reads now: a picture-search line follows the blocks of its action (one per card); any other line is itself. */
export function settledLine(line: MapChatLine): MapChatLine {
  const blocks = line.imageGroup;
  if (!blocks) return line;
  const total = blocks.length;
  const pending = blocks.filter(block => block.state === "searching").length;
  // The model(s) the searches run on, when the blocks know them (a block saved before this was added has none: no suffix).
  const labels = [...new Set(blocks.flatMap(block => (block.modelLabel ? [block.modelLabel] : [])))];
  const model = labels.length ? t("ui.map_chat_model_suffix_0", labels.join(t("ui.map_chat_model_separator"))) : "";
  if (pending) {
    return { ...line, status: "done", text: t("ui.map_chat_line_images_progress_0_1", total - pending, total) + model };
  }
  const placed = blocks.filter(block => placedImage(block)).length;
  const missed = total - placed;
  // A place_image: one picture on the canvas, not pictures in cards.
  if (blocks.every(block => block.canvas))
    return {
      ...line,
      status: placed ? "done" : blocks.some(block => block.state === "failed") ? "failed" : "skipped",
      text:
        (placed
          ? t("ui.map_chat_line_canvas_image_done")
          : (imageCheckWords(blocks[0]) ?? t(canvasMissedKey(blocks)))) + model
    };
  return {
    ...line,
    status: placed ? "done" : blocks.some(block => block.state === "failed") ? "failed" : "skipped",
    text:
      (missed ? t("ui.map_chat_line_images_group_0_1", placed, missed) : t("ui.map_chat_line_images_group_0", placed)) +
      model
  };
}

/**
 * The picture searches of a reply are one result: every find_images action of the reply shares the reply's blocks (the model
 * usually sends one action per card), so a line that stands for the same blocks as an earlier line is left out.
 */
export function onceImageLines(lines: MapChatLine[]): MapChatLine[] {
  const seen = new Set<MapChatImages[]>();
  return lines.filter(line => {
    if (!line.imageGroup) return true;
    if (seen.has(line.imageGroup)) return false;
    seen.add(line.imageGroup);
    return true;
  });
}

/** What a question was sent with, kept so a failed turn can be sent again. */
export interface MapChatOrigin {
  text: string;
  chips: MapChatChip[];
  selectedIds: string[];
  /** The canvas image that was selected when the message was sent (a retry reads it again); never the picture itself. */
  imageId?: string;
  /** An automatic round of a continuation: the chain it belongs to and what the round is told about the one before. A retry starts from here. */
  chain?: MapChatChainOrigin;
}
/** Where an automatic round stands in its chain. `state` is the chain as it was when the round began (a retry takes the round again, not a new count). */
export interface MapChatChainOrigin {
  seq: number;
  state: MapChatChainState;
  continuation: MapChatContinuationInput;
  /** Cards the chain created so far (real ids); a retry of the round starts from them. */
  createdIds?: string[];
  /** Cards the chain researched since its last roll-up; a retry of the round keeps them, so the roll-up still fires. */
  researched?: string[];
  /** Every card the chain researched so far, roll-ups included; a retry keeps them, so none is researched twice. */
  everResearched?: string[];
  /** Final questions whose brief this chain changed since its last roll-up (a new premise); a retry keeps them like `researched`. */
  briefChanged?: string[];
  /** Existing cards the user agreed to have integrated again (listed on a plan they applied); a retry keeps them like `researched`. */
  rollupAllowed?: string[];
  /** A round that goes on from a record after an interruption (not a round the live chain made). */
  resumed?: true;
  /** The cards the AI selected in an earlier round: later rounds read these, not the selection of the moment. */
  aiSelection?: string[];
  /** The user asked for changes in this chain (their round said so, or they applied a plan); absent: writes wait as a plan. */
  changeRequested?: true;
}
/**
 * Where an interrupted chain goes on: kept on the last reply of the panel until a new message, a resume or a restore replaces it.
 * `changeRequested` lives only in memory (a point restored from the file has none).
 */
export type MapChatResumePoint = Omit<RestoredChainResume, "turn"> & {
  conversationId: string | null;
  changeRequested?: true;
  /** In memory only, like `changeRequested`: the chain built atomic cards, and was still checking the tree when it stopped. */
  builtAtomic?: true;
  checkingTree?: true;
};

/** A reply that waits for the user's yes: what it would do, what it costs, and the two buttons. */
export interface MapChatPlanCard {
  /** One line per reason the reply needs confirming. */
  reasons: string[];
  /** One line per action, in order. */
  items: string[];
  /** The estimated AI calls, as a sentence. */
  estimate: string;
  /** The one-sentence description; built from `reasons` when absent. */
  summary?: string;
  /** The same actions by kind of work, each folded on the card; `items` is shown flat when absent. */
  groups?: { label: string; items: string[]; danger?: { mark: string } }[];
  /** The groups are shown open (a plan about a picture); folded when absent. */
  openGroups?: boolean;
  /** The plan starts AI work (research, expand, …): undo does not take that part back, and the card says so. */
  aiWork?: boolean;
  state: "pending" | "applied" | "cancelled";
  /** Restored from a saved conversation: the card shows as no longer valid and its buttons do nothing. */
  stale?: boolean;
  /** A change to a plan of cards, shown as before and after per card (all text is untrusted: text nodes only); it replaces the lists. */
  diff?: MapChatPlanDiffCard[];
  /** The words of the two buttons when they are not the usual ones. */
  applyLabel?: string;
  cancelLabel?: string;
  /** Nothing in the plan can be applied: only the refusals and the cancel button are shown. */
  noApply?: boolean;
  /** The plan's new cards are drawn as a dashed preview on the canvas: the line said next to the buttons. */
  previewNote?: string;
  /** Why Apply cannot be pressed now (read when the card is drawn and when Apply is pressed); null or absent = it can. */
  blocked?(): string | null;
  /** Relations the reply suggests (V3.3 P4.4), each with its own Adopt; none is written by Apply. */
  suggestions?: MapChatSuggestionRow[];
  apply(): void;
  cancel(): void;
}
/** One suggested relation on a plan card: the link as one line, why and from where (untrusted text), and its own Adopt. */
export interface MapChatSuggestionRow {
  text: string;
  reason: string;
  source: string;
  state: "pending" | "adopting" | "adopted" | "failed";
  /** Why a failed adopt wrote nothing. */
  note?: string;
  /** Why Adopt cannot be pressed now; null = it can. */
  blocked(): string | null;
  adopt(): void;
}
/** One card of a plan diff: its title and the fields that change (`label` empty = the card's main line, shown without a name). */
export interface MapChatPlanDiffCard {
  title: string;
  /** `parts`: the same change as kept / struck-out / added runs, when the field keeps some of its text (the card then shows only what changes). */
  fields: { label: string; before: string; after: string; parts?: { kind: "same" | "del" | "ins"; text: string }[] }[];
  /** A card of lines instead of fields (a structure change); `small` lines are notes. */
  lines?: { text: string; small?: boolean }[];
  /** One note under the card (the cost, or what a thread change does not do). */
  note?: string;
  /** The card is shown in its place, never folded: the thread first, the structure last. */
  place?: "first" | "last";
}
/** The plan diff cards shown open before the rest fold under "N more cards". */
export const PLAN_DIFF_OPEN = 2;
/** A field whose before and after together are at most this long is shown whole; a longer one shows only what changes. */
export const PLAN_DIFF_SHORT = 120;
/** Maps (or anything else) the user has to pick from; picking runs `pick` once. */
export interface MapChatChoices {
  prompt: string;
  options: { label: string; pick(): void }[];
  picked: boolean;
  /** Restored from a saved conversation: the options show as no longer valid and do nothing. */
  stale?: boolean;
}

/** The picture a search put into its card. (A restored older record may also list candidates that were never inserted.) */
export interface MapChatImageItem {
  candidate: ImageCandidate;
  /** Title of the card the picture was put into; set once it was. */
  inserted?: string;
}
/** Why a place_image that ran the picture suitability check ended without a picture: no picture fit, the check timed out, or the check failed (both retryable). */
export type ChatImageCheckCode = "none-fits" | "check-timeout" | "check-failed";
/**
 * The picture search of one card of a `find_images`: it ends with the first loadable picture put into the card, or with a reason.
 * The blocks of a reply are shown as one result under it; a later message does not drop them.
 */
export interface MapChatImages {
  /** The search words. */
  query: string;
  /** A place_image: the picture went on the canvas as an annotated image, not into a card (`nodeId` and `nodeTitle` are empty). */
  canvas?: true;
  /** The card the picture is put into, with the map it was found on. */
  nodeId: string;
  nodeTitle: string;
  mapPath: string;
  mapId: string;
  /** The label of the model the search runs on, shown at the end of the line; absent in an older saved block. */
  modelLabel?: string;
  state: "searching" | "ready" | "empty" | "failed" | "stopped";
  /** Why the search failed. */
  reason?: string;
  /** Set by a place_image with the suitability check when it ended without a picture (see {@link ChatImageCheckCode}); the caller words it. */
  code?: ChatImageCheckCode;
  /** How many pictures the check looked at (set with `none-fits`); the wording says it when it is known. */
  looked?: number;
  /** The check is looking at a found picture now (the row says so instead of "searching"). */
  looking?: true;
  /** The search has started (a searching block that is not running waits for one of the free places). */
  running?: boolean;
  /** Empty, or the one picture that was put into the card. */
  items: MapChatImageItem[];
  /** Restored from a saved conversation: shown read-only, without thumbnails or links. */
  stale?: boolean;
  /** Stops the search (only while it has not ended). */
  stop?(): void;
}
/** A finished question and answer, as the host saves them. */
export interface MapChatSavedTurn {
  question: MapChatMessage;
  answer: MapChatMessage;
}

/**
 * The progress stage shown inside the AI bubble while a turn runs. "Preparing" is the time before the request reaches the
 * model (checking the AI, building the request); "consent" is the time the AI usage notice is open and waits for the user's
 * answer (nothing is being built, and Stop is not offered: the notice itself has Cancel). There is no "thinking": the model's
 * thinking cannot be seen.
 */
export type MapChatStage = "preparing" | "consent" | "waiting" | "writing" | "applying";
const STAGE_ORDER: Record<MapChatStage, number> = { preparing: 0, consent: 1, waiting: 2, writing: 3, applying: 4 };

/** What {@link MapChatPanel.begin} returns: the two messages it added, so {@link MapChatPanel.retract} can take exactly them back. */
export interface MapChatTurnHandle {
  readonly user: MapChatMessage;
  readonly assistant: MapChatMessage;
  /** The lists of choices this turn retired (they were still open), which a retract opens again. */
  readonly retired: MapChatChoices[];
}

/** A follow-up the user typed while the reply was being made: "live" went into the running turn, "queued" waits for the turn to end. */
export interface MapChatSteer {
  text: string;
  state: "live" | "queued";
}

/** An expansion of a reply that failed: its start line's basis loses that card, and the failure line joins the results. */
export interface ExpandFailure {
  was: MapChatBasis | null;
  next: MapChatBasis | null;
  failure: MapChatLine;
}
/** The lines with the failures settled in order (see {@link MapChatPanel.settleExpandFailure}); the start line is found by its basis. */
export function settleExpandFailures(lines: MapChatLine[], failures: readonly ExpandFailure[]): MapChatLine[] {
  let result = lines;
  for (const { was, next, failure } of failures) {
    const at = was ? result.findIndex(line => line.basis === was) : -1;
    if (at < 0) result = [...result, failure];
    else if (next) result = [...result.map((line, index) => (index === at ? { ...line, basis: next } : line)), failure];
    else result = result.map((line, index) => (index === at ? failure : line));
  }
  return result;
}
export interface MapChatMessage {
  role: "user" | "assistant";
  /** On a user message: an automatic round of a continuation, not something the user said. Its `text` is only the label that history and notes show. */
  auto?: true;
  /** On an automatic round's question: what its separator row says (the round and what is left). A restored round may know only its number. */
  autoInfo?: MapChatAutoInfo;
  /** On a user message: the question and references it was sent with. */
  origin?: MapChatOrigin;
  /** On a user message: the follow-ups typed while its reply was being made, oldest first (shown under the question). */
  steers?: MapChatSteer[];
  text: string;
  /** One line per applied, skipped or failed action. */
  lines: MapChatLine[];
  error?: boolean;
  /** On a failed turn: the raw error text, shown only under a folded "Technical details". */
  technical?: string;
  streaming?: boolean;
  /** Expansion failures that came in before the turn ended: merged into the result lines by {@link MapChatPanel.finish} (in memory only). */
  lateFailures?: ExpandFailure[];
  plan?: MapChatPlanCard;
  /** On an assistant message: the comparison table of the reply (V3.3 P4.5), read only; in memory only, never saved. */
  comparison?: MapChatComparison;
  /** The "save as a new card" button of the comparison (P4.5, in memory only): the map the table is about and how far saving is. */
  comparisonSave?: {
    anchor: { path: string; id: string | undefined };
    state: "idle" | "saving" | "saved" | "failed";
    reason?: string;
  };
  choices?: MapChatChoices;
  /** More result lines than fit are folded into a count; true while they are all shown. */
  linesOpen?: boolean;
  /** On the last answer of a task: its "Full record and sources" is open (in memory only). */
  recordsOpen?: boolean;
  /** The picture searches the reply asked for (`find_images`), one block per card, oldest first. */
  images?: MapChatImages[];
  /** On an assistant message: the name of the model that was current when its question was sent; it never changes afterwards. */
  modelLabel?: string;
  /** This turn sent a picture to the AI; `note` is the text shown after "AI looked at this picture" (untrusted, setText only). In memory only. */
  seenImage?: { note: string };
  /** "Apply directly" wrote this reply: the token of its undo step, for the "Undo this reply" button. In memory only, never saved. */
  replyUndo?: { token: object };
  /** The user stopped this turn: its task line says so instead of "Done" (in memory only). */
  stopped?: boolean;
  /** Restored from a saved conversation: Retry (if it ever shows) is no longer valid. */
  stale?: boolean;
  /** On an assistant message: the sentence that told why the automatic continuation ended after this reply (in memory only). */
  chainNote?: { reason: MapChatChainEndReason; text: string };
  /** On a user message: the automatic retry of the failed round before it. It belongs to that task: no row of its own (in memory only). */
  autoRetry?: true;
  /** On an assistant message: the research batch this turn started (the view keeps it up to date); `restored` = read back from a record. */
  batch?: ChatBatch & { running?: boolean; restored?: boolean };
  /** On the last assistant message: the interrupted chain can go on from here (in memory only). */
  resume?: MapChatResumePoint;
  /** On an assistant message: research notes of the conversation this round did not read (in memory only). */
  unread?: { title: string; oversize: boolean }[];
  /** On an assistant message: what the program gave this round to read, the line under the answer (in memory only, not saved). */
  replyBasis?: ReplyBasis;
  /** On an assistant message: it built a book outline asked for with the book example, so it offers the book start card (in memory only). */
  bookOffer?: true;
  /** On an assistant message: the question before a book outline (reader and reading time) waiting for its button (in memory only). */
  bookAsk?: BookAsk;
  /** On an assistant message: the reply's upgrade offers, waiting until something it wrote is on the map (in memory only). */
  upgrades?: MapChatUpgrade[];
}

/** One task: the question the user sent and the rounds that continued it, with their answers. Only the last answer shows the task's line. */
interface TaskContext {
  users: MapChatMessage[];
  assistants: MapChatMessage[];
  /** Index of the earlier task this one is a new attempt at (a retried round of a chain that was closed), or null. */
  retryOf: number | null;
  index: number;
}

/** How far the research batch of a task is, from the batch record the chat already keeps (nothing counted anew). */
interface TaskBatch {
  total: number;
  done: number;
  failed: number;
  phase: "running" | "done" | "partial" | "failed";
  items: { title: string; status: "done" | "failed" | "running" | "not_run" }[];
}

/** What the separator row of an automatic round shows. */
export interface MapChatAutoInfo {
  round?: number;
  maxRounds: number;
  remaining?: string;
  /** Research that went on after some of it failed: how many cards failed and how many notes the round is built on. */
  partial?: { failed: number; succeeded: number };
  /** Auto-apply chain: the AI calls used so far (the label counts calls, never "of 8"). */
  calls?: number;
  /** Auto-apply chain: what the previous round applied directly ("research 12, ..."), one plain sentence part. */
  applied?: string;
}
/** The whole multi-step instruction as the view tells it (names are plain text from the model). */
export interface MapChatFlow {
  steps: { name: string; status: "done" | "current" | "todo" }[];
  /** The round in flight (or the last one, when the flow is done). */
  round: number;
  calls: number;
  maxCalls: number;
}

/** A saved conversation as {@link MapChatPanel.restore} takes it (core `restoreConversation` returns this shape). */
export interface MapChatRestoredConversation {
  id: string;
  /** The time of the last finished turn (ISO); the "restored" line shows it in local time. Null with no turn. */
  restoredAt: string | null;
  /** The chief editor's openings and the last turn each followed (0 = before any); absent = none. */
  openings?: { afterTurn: number; key: string; text: string }[];
  /** Where an interrupted chain goes on; it hangs under the answer of the turn numbered `resume.turn`. */
  resume?: RestoredChainResume;
  turns: {
    /** The turn number in the record (only `resume` looks for it). */
    turn?: number;
    message: string;
    reply: string;
    lines: { status: string; text: string; basis?: MapChatBasis }[];
    modelLabel: string;
    stalePlan: boolean;
    /** The follow-ups that went into the turn (shown as live ones, so the next request carries them too). */
    steers?: string[];
    /** An automatic round of a continuation, and its round number when the record has it. */
    auto?: boolean;
    round?: number;
    /** What the automatic round's separator said was left (plain text). */
    remaining?: string;
    /** How the continuation that ended with this turn ended: shown as its end sentence, nothing is resumed. */
    chainEnd?: { reason: MapChatChainEndReason; round: number; remaining: string };
    /** The research batch the turn started, as the record knows it. */
    batch?: ChatBatch;
    /** What became of the plan card: no line (undefined) = it was still waiting; stopped counts as applied. */
    planState?: "applied" | "cancelled" | "stopped";
    /** The result lines the applied plan wrote. */
    planLines?: { status: string; text: string; basis?: MapChatBasis }[];
    images?: { state: string; items: { title: string; sourceUrl: string }[]; inserted: number[] };
  }[];
}

/** The picture the chat is about (a canvas image chosen by the user); `note` is untrusted text. */
export interface MapChatImageInfo {
  id: string;
  kind: "annotated" | "plain";
  note: string;
  name: string;
}
/** Where the undo step of a reply is now: the newest step (one undo takes the reply back), undone (it waits for redo), or buried under later steps. */
export type MapChatReplyUndoState = "top" | "undone" | "other";

/** What the panel needs from the view that owns it. */
export interface MapChatHost {
  /** Title of a topic, or null when it is no longer on the map. */
  topicTitle(id: string): string | null;
  /** Why a comparison of `anchor`'s map cannot be saved as a new card now (read-only, merging, AIM, another map), or null. Absent: no save button. */
  comparisonSaveBlock?(comparison: MapChatComparison, anchor: { path: string; id: string | undefined }): string | null;
  /** The press of "save as a new card": makes the one card, or says why not. Absent: no save button. */
  saveComparison?(
    comparison: MapChatComparison,
    anchor: { path: string; id: string | undefined }
  ): Promise<{ ok: true; nodeId: string } | { ok: false; reason: string }>;
  /** Cards that are selected right now; they count as references without being dragged in. */
  selectedIds(): string[];
  /** The × of a selected-topic chip: takes this one card out of the canvas selection (the card itself is untouched). Absent: the chip has no ×. */
  deselectTopic?(id: string): void;
  /** The panel asks to send the current draft. */
  send(): void;
  /** The panel asks to stop the running request. */
  stop(): void;
  /** Enter with text while a turn works: the text in the field is a follow-up for the running turn (the view reads the draft). */
  steer?(): void;
  /** The opening screen's secondary button: a new empty map through the name box, no AI. Absent: no button. */
  createEmptyMap?(): void;
  /** The book start card (the toolbar's "Picture book"), opened from the button under a reply that built a book outline. */
  startBook?(prefill?: { reader?: string; minutes: number }): void;
  /** The map already has chapter cards (a card with a parent): a book request then goes to the start card, with no question. Absent: no question. */
  hasChapters?(): boolean;
  /** The map now has the shape a book starts from (one root topic and chapter cards under it). */
  bookReady?(): { ok: true } | { ok: false; reason: "root" | "empty" | "exists" };
  /** A picked upgrade offer: `text` is sent as the user's next message. Absent: no offer is shown. */
  sendUpgrade?(text: string): void;
  /** The opening screen's "Hypothesis research" tab: sending a non-blank claim there starts the research directly. Absent: no tabs. */
  startArgumentResearch?(claim: string): void;
  /** The most AI calls one research can make, for the usage warning of the research tab. */
  argumentCalls?(): number;
  /** The random source of the suggested claims (tests); Math.random when absent. */
  random?(): number;
  /** The clock the stage seconds are counted on (tests); the real time when absent. */
  now?(): number;
  /** Resolves a `[[link]]` target to the vault path of the note it names, or null. */
  resolveLink(link: string): string | null;
  /** The note the user most recently had open (best guess for where dropped text came from), or null. */
  activeNotePath(): string | null;
  /** The note that is visible beside the map right now (the one a message would be sent with), or null. */
  visibleNotePath(): string | null;
  /** Opens the note a `[[link]]` in a reply names (`newLeaf`: in a new tab). */
  openLink(href: string, newLeaf: boolean | "tab" | "split" | "window"): void;
  /** The element that has keyboard focus right now. */
  activeElement(): Element | null;
  /** Models the chat can use (the current model is one of them, or an "unavailable" entry). */
  modelChoices(): { value: string; label: string; short?: string }[];
  /** The current model (shared with the settings page); "" is automatic, and `modelName("")` then names the model that really runs. */
  model(): string;
  /** The user picked a model: it becomes the current model everywhere. */
  setModel(model: string): void;
  /** Calls `changed` whenever the available models or the current model change, and starts a refresh; the returned function stops listening. */
  watchModels(changed: () => void): () => void;
  /** The name the model menu shows for a model id (without any "unavailable" note); absent: the menu entry's label is used. */
  modelName?(id: string): string;
  /** True while a book plan waits for the author: the chat speaks as the chief editor (label, hint of the field). */
  planReview?(): boolean;
  /** The panel opened, closed, folded to the narrow edge or went to the opening screen; the view makes room for it. */
  layoutChanged(open: boolean): void;
  /** Width in pixels of the side window (the view remembers it). */
  width?(): number;
  /** The widths the pane gives the window for a set width (docked, and laid over a narrow pane); null when the pane is unknown. */
  widths?(setWidth: number): { docked: number; overlay: number } | null;
  /** The user is resizing the side window; `commit` is false while the handle is still being dragged. */
  setWidth?(width: number, commit: boolean): void;
  /** "Retry" on a failed turn: send the same question again. */
  retry?(origin: MapChatOrigin): void;
  /** "Run the ones not done again" on a research batch the chat started that stopped (the message carries the batch). */
  rerunBatch?(message: MapChatMessage): void;
  /** The button under a reply of an interrupted chain: send the round the record says is next. */
  resumeChain?(message: MapChatMessage): void;
  /** The conversation's state changed (a turn started or ended, a plan appeared or was settled); the canvas may say so. */
  stateChanged?(): void;
  /** The picture the chat is about now, or null (none chosen). */
  image?(): MapChatImageInfo | null;
  /** Why the chosen picture cannot go to the AI with the current model (shown under the chip, Send is off), or null. */
  imageNotice?(): string | null;
  /** Calls `changed` whenever the chosen picture changes; the returned function stops listening. */
  watchImage?(changed: () => void): () => void;
  /** "AI changes to a picture": show a preview first, or apply at once (remembered). */
  imageMode?(): "preview" | "direct";
  /** The user switched it; the view remembers it at once. */
  setImageMode?(mode: "preview" | "direct"): void;
  /** "Find images while researching" (a plugin setting, on by default). Absent together with `openFindImagesSettings`: no status line. */
  findImages?(): boolean;
  /** The user pressed "change it in settings": open the plugin settings page that holds the switch. */
  openFindImagesSettings?(): void;
  /** "Complete my prompt": one AI call on the current model that rewrites `draft` into a fuller instruction. Absent: no key. */
  improvePrompt?(draft: string, signal: AbortSignal): Promise<{ prompt: string; added: string } | null>;
  /** "Apply this conversation automatically" is on (the view owns it; it is never saved). Absent together with `setAutoApply`: no switch. */
  autoApply?(): boolean;
  /** The user (or a reset, a restore, a new conversation) changed the switch; the view uses the new value from the next round on. */
  setAutoApply?(on: boolean): void;
  /** Where the undo step of a written reply is now. */
  replyUndoState?(token: object): MapChatReplyUndoState;
  /** The "Undo this reply" button: undoes exactly that reply when it is the newest step, otherwise changes nothing and says how to undo in order. */
  undoReply?(token: object): Promise<"undone" | "later">;
  /** Whether the conversation can be saved next to this map; `reason` says why not. */
  canSave?(): { ok: true } | { ok: false; reason: string };
  /** Saves the finished turns as a note; resolves with the new note's path, or why it could not be saved. */
  saveTranscript?(turns: MapChatSavedTurn[]): Promise<{ ok: true; path: string } | { ok: false; reason: string }>;
  /** Conversation records are on: the title row shows "New conversation". Absent or false: no button, the panel works as before. */
  recordsEnabled?(): boolean;
  /** The panel was cleared by "New conversation": the next turn goes into a new record file. */
  newConversation?(): void;
  /** "Resume summary": built from this map's saved records, locally and read only (no AI, no write). Absent: no button. */
  resumeSummary?(): Promise<ResumeSummary>;
  /** "Locate" on a summary item: centres the card on the canvas without writing anything; false when the card is no longer on the map. */
  locateTopic?(id: string): boolean;
}

const LABEL_LIMIT = 40;
/** Result lines that are notes: shown, but not counted as results. */
export const chatNoteTexts = (): string[] => [t("ui.map_chat_not_undoable"), t("ui.map_chat_auto_layout_added")];
/** The lines that are results of actions (what the next round of a continuation is told), without the explanation notes. */
export function chatResultLines<T extends { status: "done" | "skipped" | "failed"; text: string }>(
  lines: readonly T[]
): T[] {
  return splitChatLines(lines, chatNoteTexts()).results;
}
/** The failed result line of one card's expansion that started with a reply: names the card, not a count. */
export function expandFailureLine(title: string, reason: string): MapChatLine {
  return {
    status: "failed",
    text: t("ui.map_chat_line_failed_0_1", t("ui.map_chat_do_expand_topic_0", title), reason)
  };
}
/** Chips shown before the "＋N 張" button. */
const CHIPS_SHOWN = 2;
const clip = (value: string, limit = LABEL_LIMIT): string => {
  const text = value.replace(/\s+/g, " ").trim();
  const characters = [...text];
  return characters.length > limit ? `${characters.slice(0, limit - 1).join("")}…` : text;
};
const baseName = (path: string): string => path.split("/").at(-1)!.replace(/\.md$/i, "");

/** The note a dropped text names: `[[Note]]`, `[[Note#Heading|alias]]` or an `obsidian://open?...file=` address. Else null. */
export function droppedLinkTarget(text: string): string | null {
  const value = text.trim();
  const wiki = value.match(/^!?\[\[([^\]\n]+)\]\]$/);
  if (wiki) {
    const target = wiki[1].split("|")[0].split("#")[0].trim();
    return target || null;
  }
  const url = value.match(/^obsidian:\/\/open\?([^\s]*)$/i);
  if (url) {
    for (const part of url[1].split("&")) {
      const [key, raw = ""] = part.split("=");
      if (key !== "file") continue;
      try {
        const file = decodeURIComponent(raw.replace(/\+/g, " ")).trim();
        return file || null;
      } catch {
        return null;
      }
    }
  }
  return null;
}

let panelSequence = 0;

type HeroTab = "map" | "research";
const HERO_TABS: readonly HeroTab[] = ["map", "research"];
/**
 * The opening screen's examples (owner 2026-11-23: two; 2026-12-02: a third, break a topic down to atomic concepts; 2026-12-03:
 * a fourth, build up from the bottom): picture, book, atomic, bottom-up, all marked new; `slot` is the blank the field selects.
 */
const MAP_CHAT_EXAMPLES = [
  {
    book: false,
    isNew: true,
    icon: "🖼",
    label: "ui.map_chat_example_image",
    prompt: "ui.map_chat_example_image_prompt",
    slot: "ui.map_chat_example_image_slot"
  },
  {
    book: true,
    isNew: true,
    icon: "📖",
    label: "ui.map_chat_example_book",
    prompt: "ui.map_chat_example_book_prompt",
    slot: "ui.map_chat_example_book_slot"
  },
  {
    book: false,
    isNew: true,
    icon: "🧩",
    label: "ui.map_chat_example_atomic",
    prompt: "ui.map_chat_example_atomic_prompt",
    slot: "ui.map_chat_example_atomic_slot"
  },
  {
    book: false,
    isNew: true,
    icon: "🌱",
    label: "ui.map_chat_example_bottomup",
    prompt: "ui.map_chat_example_bottomup_prompt",
    slot: "ui.map_chat_example_bottomup_slot"
  }
] as const;
/** The pool of suggested claims of the research tab (each shown text is its i18n key's). */
export const ARGUMENT_SUGGESTION_KEYS = [
  "ui.argument_suggestion_1",
  "ui.argument_suggestion_2",
  "ui.argument_suggestion_3",
  "ui.argument_suggestion_4",
  "ui.argument_suggestion_5",
  "ui.argument_suggestion_6",
  "ui.argument_suggestion_7",
  "ui.argument_suggestion_8",
  "ui.argument_suggestion_9",
  "ui.argument_suggestion_10"
] as const;
/** `count` distinct items of `pool`, drawn with `random` (a partial shuffle; a copy, the pool is not changed). */
export function pickArgumentSuggestions<T>(pool: readonly T[], random: () => number, count = 3): T[] {
  const rest = [...pool];
  const picked: T[] = [];
  while (picked.length < count && rest.length) {
    const roll = random();
    const at = Number.isFinite(roll) ? Math.min(rest.length - 1, Math.max(0, Math.floor(roll * rest.length))) : 0;
    picked.push(rest.splice(at, 1)[0]);
  }
  return picked;
}

const BOOK_REFUSAL_KEY = {
  root: "ui.book_refused_root",
  empty: "ui.book_refused_empty",
  exists: "ui.book_refused_exists"
} as const;
/**
 * The map's AI chat window: messages, draft, reference chips and the open or collapsed state. It lives on the view, builds
 * its elements once, and is put back into each repaint of the map (see {@link mount}); nothing here talks to the AI.
 */
export class MapChatPanel implements MapChatChainPanel<MapChatOrigin, MapChatTurnHandle> {
  private readonly id = `vam-map-chat-${++panelSequence}`;
  private readonly paintScope = new MapChatPaintScope();
  private messages: MapChatMessage[] = [];
  /** The chief editor's openings: spoken words that are not a turn; each sits before `messages[at]` (at the end when `at` is past it). */
  private openings: { at: number; message: MapChatMessage }[] = [];
  /** Finished turns already written by "save as a note"; reset with the conversation. */
  private savedTurnCount = 0;
  private chips: MapChatChip[] = [];
  /** The user's wish: the side window is open (remembered). Whether it shows also depends on `narrow`. */
  private open = false;
  /** The pane is too narrow to dock the window: it is a narrow edge, and `overlayOpen` lays it over the canvas. */
  private narrow = false;
  private overlayOpen = false;
  /** The opening screen: no side window yet, the same elements stand in the middle of the canvas. */
  private hero = false;
  private unread = false;
  private width = MAP_CHAT_WIDTH_DEFAULT;
  private busy = false;
  private chainWaitingState: MapChatChainWaiting | null = null;
  /** What the continuation still has to do, as the waiting row says it. */
  private chainWaitingLeft = "";
  /** When the wait began (the seconds count from there) and the two texts that change. */
  private chainWaitingSince = 0;
  private chainWaitingEls: { label: HTMLElement; elapsed: HTMLElement } | null = null;
  /** The round and the limit of the continuation in flight (1 and the default for an ordinary message). */
  private chainRound = 1;
  private chainMax = MAP_CHAT_CHAIN_MAX_ROUNDS;
  /** A confirmed plan is being applied: the window shows it is working and can stop it. */
  private applying = false;
  private composing = false;
  /** The widths the pane leaves for the docked window and for the one laid over a narrow pane (the set width when unknown). */
  private dockedPx: number | null = null;
  private overlayPx: number | null = null;
  /** Where the log was scrolled when the panel was taken out for a repaint. */
  private keptScroll: { atEnd: boolean; top: number } | null = null;
  private el!: HTMLElement;
  private toggleEl!: HTMLButtonElement;
  private badgeEl!: HTMLElement;
  private bodyEl!: HTMLElement;
  private headEl!: HTMLElement;
  private heroTitleEl!: HTMLElement;
  private closeEl!: HTMLButtonElement;
  private logLabelEl!: HTMLElement;
  private guideEl!: HTMLElement;
  private hintEl!: HTMLElement;
  private logEl!: HTMLElement;
  private heroActionsEl!: HTMLDivElement;
  private emptyMapEl!: HTMLButtonElement;
  private tabsEl!: HTMLDivElement;
  private mapTabEl!: HTMLButtonElement;
  private researchTabEl!: HTMLButtonElement;
  private researchTabLabelEl!: HTMLSpanElement;
  private betaEl!: HTMLSpanElement;
  private researchDescEl!: HTMLParagraphElement;
  private researchPanelEl!: HTMLDivElement;
  private suggestionsEl!: HTMLDivElement;
  private usageEl!: HTMLParagraphElement;
  private heroTab: HeroTab = "map";
  private examplesEl!: HTMLDivElement;
  /** The book example filled the field in this conversation: the reply that builds a book outline offers the book start card once. */
  private bookIntent = false;
  /** What the owner answered before the outline of this map (cleared with the conversation); sizes the outline and prefills the start card. */
  private bookAnswer: BookAnswer | null = null;
  /** The question waiting for its button (its two messages) and its drawn controls. */
  private bookAskTurn: MapChatTurnHandle | null = null;
  private bookAskUi: BookAskUi | null = null;
  /** The reply whose book offer waits for the end of its chain (see {@link settleBookOffer}). */
  private bookOfferPending: MapChatMessage | null = null;
  private suggestionKeys: (typeof ARGUMENT_SUGGESTION_KEYS)[number][] = [];
  private resizerEl!: HTMLElement;
  private liveEl!: HTMLElement;
  private stopResizing: (() => void) | null = null;
  private chipsEl!: HTMLElement;
  /** The "＋N 張" button of the chips, while there are more than two; the list it opens is kept open only while it is still needed. */
  private moreEl: HTMLElement | null = null;
  private refsExpanded = false;
  /** Something is selected, attached or read: the field asks how to continue instead of what to do. */
  private hasContext = false;
  private statusEl!: HTMLElement;
  private resumeOpenEl: HTMLButtonElement | null = null;
  private resumeEl: HTMLElement | null = null;
  /** The summary shown now (rebuilt in place after a language change); null while it is closed. */
  private resumeSummaryShown: ResumeSummary | null = null;
  /** Counts the presses and resets, so an answer that comes late is not shown after the panel moved on. */
  private resumeSummarySeq = 0;
  private impactEl: HTMLElement | null = null;
  /** The impact analysis shown now (F09; rebuilt in place after a language change); null while it is closed. */
  private impactShown: ImpactResult | null = null;
  private inputEl!: HTMLTextAreaElement;
  private sendEl!: HTMLButtonElement;
  private modelEl!: HTMLSelectElement;
  /** The ＋ key at the bottom left of the box and the one menu above it (references, then ways to explore). */
  private plusEl!: HTMLButtonElement;
  private plusMenuEl!: HTMLElement;
  private plusOpen = false;
  private plusButtons: HTMLElement[] = [];
  private stopPlusOutside: (() => void) | null = null;
  /** The ⚙ key after the model, the popover of execution settings above the box, and the compact "Auto" word beside the key. */
  private settingsEl!: HTMLButtonElement;
  private settingsMenuEl!: HTMLElement;
  private settingsOpen = false;
  private stopSettingsOutside: (() => void) | null = null;
  private autoLabelEl!: HTMLElement;
  private settingsHeadEl!: HTMLElement;
  private flowHeadEl: HTMLButtonElement | null = null;
  private guideTextEl!: HTMLElement;
  private guideTitleEl!: HTMLElement;
  private stopEl!: HTMLButtonElement;
  private steerHintEl!: HTMLElement;
  private saveEl!: HTMLButtonElement;
  /** The header ⋯ menu: resume, new conversation and save live in it (nothing else is in the head row but the title and Close). */
  private headMenuBtnEl!: HTMLButtonElement;
  private headMenuEl!: HTMLElement;
  private headMenuAnchorEl!: HTMLElement;
  private headTitleEl!: HTMLElement;
  private headMenuOpen = false;
  private headItemParts = new WeakMap<HTMLElement, [HTMLElement, HTMLElement]>();
  private stopHeadMenuOutside: (() => void) | null = null;
  /** "New conversation": built only while the host says records are on. */
  private newEl: HTMLButtonElement | null = null;
  /** The "restored <time>" line above the log; null when the panel was not restored. */
  private restoredEl!: HTMLElement;
  private restoredText = "";
  /** The record the conversation is saved in (set by the view); cleared by {@link reset}. */
  conversationId: string | null = null;
  /** The note is being written; a second press does nothing. */
  private saving = false;
  /** The save button reads as disabled (it stays reachable by keyboard, so its title can be read). */
  private saveDisabled = true;
  /** What the reader is told once the reply that is streaming now has ended (a picture search can end in the middle of it). */
  private spokenLater: string[] = [];
  private built = false;
  private stopWatching: (() => void) | null = null;
  private stopWatchingImage: (() => void) | null = null;
  private imageModeEl!: HTMLElement;
  private imageModeButtons: Record<"preview" | "direct", HTMLButtonElement> | null = null;
  /** "Apply this conversation automatically": the row, its Off/On buttons (built on first use) and the warning shown while it is on. */
  private autoApplyEl!: HTMLElement;
  private autoApplyButtons: { off: HTMLButtonElement; on: HTMLButtonElement } | null = null;
  private autoWarnEl!: HTMLElement;
  /** The one-line warning beside the switch ("Edits notes directly" and Details) and whether its full text is open. */
  private autoNoteEl: HTMLElement | null = null;
  private autoMoreEl: HTMLButtonElement | null = null;
  private autoWarnOpen = false;
  /** What Off and On do, always under the switch (owner 2026-12-03). */
  private autoExplainEl: HTMLElement | null = null;
  /** "Find images while researching" [Off | On]: its row (after a separator from the switch above), built on first use. */
  private findImagesEl!: HTMLElement;
  private findImagesSepEl!: HTMLElement;
  private findImagesParts: { status: HTMLElement; link: HTMLButtonElement } | null = null;
  /** "Complete my prompt": the key beside Send, the suggestion box above the composer, and the request in work. */
  private improveEl!: HTMLButtonElement;
  private improveBoxEl!: HTMLElement;
  private improveRun: AbortController | null = null;
  private improveResult: { prompt: string; added: string } | { error: string } | null = null;
  /** The result the box was built for: it is built again only for a new one (a repaint keeps the keyboard on its keys). */
  private improveBoxFor: object | null = null;
  /** Whether the whole-flow block shows its step list (closed by default, closed again by a new conversation). */
  private flowOpen = false;
  /** The whole-flow block: the steps of the instruction and where it stands (in memory only). */
  private flowEl!: HTMLElement;
  private flow: MapChatFlow | null = null;
  private messageEls: HTMLElement[] = [];
  private bodyEls: HTMLElement[] = [];
  /** The laid-out row of each message with the state it was built from; a message that has not changed keeps its row. */
  private rows = new WeakMap<
    MapChatMessage,
    { key: string; row: HTMLElement; body: HTMLElement; more: HTMLButtonElement | null }
  >();
  /** The progress stage of the running turn and when it started (the seconds count from there). Null when nothing runs. */
  private stage: { kind: MapChatStage; since: number; trail: MapChatStage[] } | null = null;
  /** The tasks of the log (a question and the rounds that continued it), by their answers; rebuilt on every layout. */
  private tasks = new Map<MapChatMessage, TaskContext>();
  private taskTotal = 0;
  /** The label of the model the running turn was sent with (read once when the turn begins, so a switch mid-turn does not change it). */
  private stageModel = "";
  /** The stage line inside the AI bubble, with the two texts that change. */
  private stageEls: { box: HTMLElement; label: HTMLElement; elapsed: HTMLElement; slow: HTMLElement | null } | null =
    null;
  /** The slow notice of the running turn (no model event for a long while) and what its button does. Null when not shown. */
  private slow: { text: string; resend: () => void } | null = null;
  /** Whether the body was showing at the last applyOpen, to tell the moment it opens. */
  private wasShown = false;
  /** The visible note the user took off the chip; it stays off until another note is visible. */
  private dismissedNote: string | null = null;
  private noteChip: string | null = null;

  constructor(private readonly host: MapChatHost) {}

  /** The window is showing (docked, laid over the canvas, or as the opening screen). */
  get isOpen(): boolean {
    return this.shown;
  }
  /** The user's choice to keep it open, which is what is remembered; it can differ from what shows on a narrow pane. */
  get wantsOpen(): boolean {
    return this.open;
  }
  get isHero(): boolean {
    return this.hero;
  }
  get isNarrow(): boolean {
    return this.narrow;
  }
  get hasMessages(): boolean {
    return this.messages.length > 0;
  }
  get docked(): boolean {
    return !this.hero && this.open && !this.narrow;
  }
  private get floating(): boolean {
    return !this.hero && this.narrow && this.overlayOpen;
  }
  private get shown(): boolean {
    return this.hero || this.docked || this.floating;
  }
  /** A turn is running (a request or its actions). */
  get isBusy(): boolean {
    return this.busy;
  }
  /** The progress stage of the running turn, or null when nothing runs. */
  get stageKind(): MapChatStage | null {
    return this.stage?.kind ?? null;
  }
  /** Set when the usage notice closed before Stop was shown: the keyboard waits in the message field and moves to Stop when it appears. */
  private stopWanted = false;
  /** The running turn waits for the user to answer the AI usage notice: nothing is being built yet. */
  get awaitingConsent(): boolean {
    return this.busy && this.stage?.kind === "consent";
  }
  /** The window is laid over the canvas of a narrow pane. */
  get isOverlay(): boolean {
    return this.floating;
  }
  /** Width of the window laid over the canvas, 0 when it is not. */
  get overlayWidth(): number {
    return this.floating ? this.shownWidth() : 0;
  }
  /** A turn or a plan being applied is running: no new message can be sent, and Stop is offered. */
  private get working(): boolean {
    return this.busy || this.applying;
  }
  get isComposing(): boolean {
    return this.composing;
  }
  get draft(): string {
    return this.built ? this.inputEl.value : "";
  }
  /** Empties the message field (the user left the opening screen to start the map by hand). */
  clearDraft(): void {
    if (this.built) this.inputEl.value = "";
  }
  /** True when `element` is the message field. */
  isInput(element: unknown): boolean {
    return this.built && element === this.inputEl;
  }
  /** True when the element is one of this window's controls. */
  holdsFocus(element: Node): boolean {
    return this.built && this.el.contains(element);
  }
  /** Path of the visible note the next message goes with (the chip's note), or null. */
  currentNote(): string | null {
    this.refreshNote();
    return this.noteChip;
  }
  /** The visible note may have changed: update which note the chip names and repaint the chips. */
  refreshNote(): void {
    const visible = this.host.visibleNotePath();
    if (visible && visible !== this.dismissedNote) this.dismissedNote = null;
    this.noteChip = visible && visible !== this.dismissedNote ? visible : null;
    this.renderChips();
  }
  attachments(): MapChatChip[] {
    return this.chips.map(chip => ({ ...chip }));
  }
  /**
   * Finished question and answer turns, oldest first, for the next request. An automatic continuation is one turn: the question the
   * user sent (with its live follow-ups and any typed during the rounds) and the replies of all its rounds in order. Each round is its
   * own pair in the panel, but history keeps only the last few pairs, so counting rounds as turns would push everything the user said
   * before a long chain out of the window.
   */
  turns(): MapChatTurn[] {
    const turns: MapChatTurn[] = [];
    // Chains whose turn is already closed. The retry of an old failed round is added at the end of the conversation, after
    // whatever the user asked since, so a round of such a chain does not join the turn before it: it is a turn of its own.
    const closed = new Set<number>();
    const seqOf = (message: MapChatMessage): number | undefined => message.origin?.chain?.seq;
    // Messages always come in pairs (question, answer); a pair whose answer is unfinished or failed is not history.
    for (let at = 0; at + 1 < this.messages.length;) {
      // A question the user sent, then the automatic rounds that continued it, if any.
      const chains = new Set<number>();
      const first = seqOf(this.messages[at]);
      if (first !== undefined) chains.add(first);
      let end = at + 2;
      while (end + 1 < this.messages.length && this.messages[end].auto) {
        const seq = seqOf(this.messages[end]);
        if (seq !== undefined && closed.has(seq) && !chains.has(seq)) break;
        if (seq !== undefined) chains.add(seq);
        end += 2;
      }
      for (const seq of chains) closed.add(seq);
      const asked: string[] = [];
      const replies: { text: string; auto?: MapChatAutoInfo }[] = [];
      for (let pair = at; pair < end; pair += 2) {
        const question = this.messages[pair];
        // A turn that starts with an automatic round (a retried old round) is asked by the chain's own message, not by its label.
        if (pair === at) asked.push(question.auto ? (question.origin?.text ?? question.text) : question.text);
        // Follow-ups that went into the turn are part of what the user asked: joined by a blank line, no tag.
        asked.push(...(question.steers ?? []).filter(steer => steer.state === "live").map(steer => steer.text));
        const answer = this.messages[pair + 1];
        if (answer.streaming || answer.error || !answer.text.trim()) continue;
        replies.push({
          text: answer.text,
          ...(question.auto ? { auto: question.autoInfo ?? { maxRounds: MAP_CHAT_CHAIN_MAX_ROUNDS } } : {})
        });
      }
      at = end;
      if (!replies.length) continue;
      turns.push({ role: "user", text: asked.join("\n\n") }, { role: "assistant", text: chainReplyText(replies) });
    }
    return turns;
  }
  /** Finished question and answer pairs, oldest first: what "save as a note" writes (a streaming or failed answer is left out). */
  /** True when finished turns exist that no "save as a note" has written (the chat is memory-only, so closing the view drops them). */
  get hasUnsavedTurns(): boolean {
    return hasUnsavedChat(this.completedTurns().length, this.savedTurnCount);
  }
  completedTurns(): MapChatSavedTurn[] {
    const turns: MapChatSavedTurn[] = [];
    for (let at = 0; at + 1 < this.messages.length; at += 2) {
      const question = this.messages[at];
      const answer = this.messages[at + 1];
      // An open question before a book outline is not a turn: nothing was asked of the AI, so there is nothing to save.
      if (answer.streaming || answer.error || answer.bookAsk || !answer.text.trim()) continue;
      turns.push({ question, answer });
    }
    return turns;
  }
  /**
   * How many messages the conversation held before the turn being prepared, finished, failed or unfinished alike (the newest pair
   * is that turn while its answer still streams). Unlike {@link turns} this skips nothing.
   */
  earlierEntries(): number {
    const last = this.messages[this.messages.length - 1];
    return Math.max(0, this.messages.length - (last?.streaming ? 2 : 0));
  }
  transcript(): MapChatMessage[] {
    return this.messages.map(message => ({ ...message, lines: message.lines.map(settledLine) }));
  }

  /**
   * Puts the panel into `parent` (built there the first time, moved there afterwards). "side" makes it the first child of
   * `parent`, the window left of the canvas; "hero" is the opening screen, which goes wherever `parent` is.
   */
  mount(parent: HTMLElement, mode: "side" | "hero" = "side"): void {
    this.paintScope.activate();
    this.hero = mode === "hero";
    if (!this.built) this.build(parent);
    else if (mode === "hero") this.place(parent, null);
    if (mode === "side") this.place(parent, parent.firstChild);
    this.width = clampMapChatWidth(this.host.width?.() ?? this.width);
    this.applyOpen();
    this.refreshNote();
    this.refreshControls();
    // The opening screen has no auto-apply switch; the side window has it.
    this.renderAutoApply();
    this.restoreScroll();
  }
  /** After a repaint the log is scrolled where it was: at the end it stays at the end (a new element starts at the top). */
  private restoreScroll(): void {
    const kept = this.keptScroll;
    this.keptScroll = null;
    if (!kept || !this.built) return;
    if (kept.atEnd) this.scrollToEnd();
    else this.logEl.scrollTop = kept.top;
  }
  /** Moves the panel to `parent`, before `before` (the end when null). */
  private place(parent: HTMLElement, before: ChildNode | null): void {
    // `before` is read before the panel leaves, so when it is the panel itself, the panel stays first.
    const ref = before === this.el ? this.el.nextSibling : before;
    this.el.remove();
    parent.insertBefore(this.el, ref);
  }
  /** The view is closing: release subscriptions, resize listeners and all scheduled paints. */
  dispose(): void {
    this.improveRun?.abort();
    this.improveRun = null;
    this.stopPlusOutside?.();
    this.stopPlusOutside = null;
    this.stopSettingsOutside?.();
    this.stopSettingsOutside = null;
    this.stopHeadMenuOutside?.();
    this.stopHeadMenuOutside = null;
    this.stopWatching?.();
    this.stopWatching = null;
    this.stopWatchingImage?.();
    this.stopWatchingImage = null;
    this.stopResizing?.();
    this.paintScope.dispose();
    this.chainWaitingState = null;
    this.chainWaitingLeft = "";
    this.stopWaitTimer();
    this.clearStage();
    this.rows = new WeakMap();
  }
  /** Takes the panel out of the page; the next {@link mount} puts it back with all state intact. */
  detach(): void {
    if (!this.built) return;
    this.keptScroll = { atEnd: this.atEnd(), top: this.logEl.scrollTop };
    this.el.remove();
  }
  /**
   * Call before a repaint: when the message field has focus, the returned function (call it after the repaint) gives it
   * focus again with the caret and selection where they were. Any other control of the window (it is moved, not rebuilt)
   * gets it back the same way, so a repaint never drops the keyboard to the page.
   */
  captureFocus(): () => void {
    if (!this.built) return () => {};
    const active = this.host.activeElement();
    if (active !== this.inputEl) {
      if (!active || !this.el.contains(active)) return () => {};
      // The log's scroll was restored by the repaint: a button far up in it must not pull the log back.
      return () => (active as HTMLElement).focus({ preventScroll: true });
    }
    const { selectionStart, selectionEnd } = this.inputEl;
    return () => {
      this.inputEl.focus();
      if (typeof selectionStart === "number" && typeof selectionEnd === "number")
        this.inputEl.setSelectionRange(selectionStart, selectionEnd);
    };
  }

  setOpen(open: boolean, focus = false): void {
    if (open === this.open && (!this.narrow || open === this.overlayOpen) && !focus) return;
    this.open = open;
    this.overlayOpen = open;
    this.applyOpen();
    if (open) {
      this.refreshControls();
      this.refreshNote();
    }
    this.host.layoutChanged(this.shown);
    if (!this.built) return;
    if (open && focus) this.inputEl.focus();
    if (!open && focus) this.toggleEl.focus();
  }
  /** The saved open state is applied without telling the view (it asked for it). */
  restoreOpen(open: boolean): void {
    this.open = open;
    this.overlayOpen = false;
    this.applyOpen();
  }
  /** The pane became too narrow to dock the window (or wide enough again). The window folds to its edge, or docks back. */
  setNarrow(narrow: boolean, widths?: { docked: number; overlay: number }): void {
    if (widths && (widths.docked !== this.dockedPx || widths.overlay !== this.overlayPx)) {
      this.dockedPx = widths.docked;
      this.overlayPx = widths.overlay;
      this.applyWidth();
    }
    if (narrow === this.narrow) return;
    const hadFocus = this.hasFocus();
    this.narrow = narrow;
    this.overlayOpen = false;
    this.applyOpen();
    this.host.layoutChanged(this.shown);
    if (hadFocus && !this.shown && this.built) this.toggleEl.focus();
  }
  /** Lays the folded window back to its edge without forgetting that the user wants it open (Escape, a click on the canvas). */
  collapseOverlay(focus = false): void {
    if (!this.floating) return;
    const hadFocus = this.hasFocus();
    this.overlayOpen = false;
    this.applyOpen();
    this.host.layoutChanged(this.shown);
    if ((focus || hadFocus) && this.built) this.toggleEl.focus();
  }
  /** The command that opens or closes the window: it ends with the keyboard in the message field when it opens. */
  toggleFromCommand(): void {
    if (this.hero) {
      this.focusInput();
      return;
    }
    if (!this.shown) this.setOpen(true, true);
    else if (this.built && this.host.activeElement() !== this.inputEl) this.inputEl.focus();
    else if (this.narrow) this.collapseOverlay(true);
    else this.setOpen(false, true);
  }
  private hasFocus(): boolean {
    const active = this.host.activeElement();
    return this.built && !!active && this.el.contains(active);
  }

  /** Whether the point is over the panel (or over its button while it is collapsed). */
  hitTest(clientX: number, clientY: number): boolean {
    if (!this.built) return false;
    const rect = this.el.getBoundingClientRect();
    if (!rect.width && !rect.height) return false;
    return clientX >= rect.left && clientX <= rect.right && clientY >= rect.top && clientY <= rect.bottom;
  }
  setDropHighlight(on: boolean): void {
    if (this.built) this.el.toggleClass("is-drop", on);
  }

  addTopicReference(id: string): void {
    this.addChip({ kind: "topic", id });
  }
  addSnippet(text: string, path: string, pathGuessed: boolean): void {
    if (!text.trim()) return;
    this.addChip({ kind: "snippet", path, text, pathGuessed });
  }
  addFile(path: string): void {
    this.addChip({ kind: "file", path });
  }
  private addChip(chip: MapChatChip): void {
    const same = (other: MapChatChip): boolean =>
      other.kind === chip.kind &&
      (chip.kind === "topic"
        ? other.kind === "topic" && other.id === chip.id
        : chip.kind === "file"
          ? other.kind === "file" && other.path === chip.path
          : other.kind === "snippet" && other.text === chip.text && other.path === chip.path);
    if (!this.chips.some(same)) this.chips.push(chip);
    this.setOpen(true);
    this.renderChips();
  }
  removeChip(chip: MapChatChip): void {
    const index = this.chips.indexOf(chip);
    // Where its × sits among all the chip buttons (selected cards and the note come first now).
    const at =
      index < 0 || !this.built
        ? -1
        : this.removeButtons().indexOf(this.chipsEl.querySelectorAll<HTMLElement>(".vam-map-chat-chip-remove")[index]);
    this.chips = this.chips.filter(other => other !== chip);
    this.renderChips();
    if (index < 0 || !this.built) return;
    if (at < 0) {
      this.inputEl.focus();
      return;
    }
    // The removed chip took the keyboard focus with it: hand it to the next chip, else the previous one, else the field.
    this.refocusRemove(at);
  }
  /** The selection changed: repaint the reference chips. */
  refreshSelection(): void {
    this.renderChips();
  }

  /** A turn starts: the user's text, an empty answer, and the busy state (the view starts in "preparing"). */
  begin(
    userText: string,
    origin?: MapChatOrigin,
    keepDraft = false,
    stage: MapChatStage = "waiting",
    auto = false,
    autoInfo?: MapChatAutoInfo,
    autoRetry = false
  ): MapChatTurnHandle {
    // A list of maps to pick from belongs to the message before; a new message ends its choices.
    const retired = this.messages.flatMap(message =>
      message.choices && !message.choices.picked ? [message.choices] : []
    );
    this.retireChoices();
    for (const message of this.messages) delete message.resume;
    const user: MapChatMessage = {
      role: "user",
      text: userText,
      lines: [],
      ...(origin ? { origin } : {}),
      ...(auto ? { auto: true as const, ...(autoInfo ? { autoInfo } : {}) } : {}),
      ...(autoRetry ? { autoRetry: true as const } : {})
    };
    if (!auto) {
      this.noteSent(userText);
      this.chainRound = 1;
      this.chainMax = MAP_CHAT_CHAIN_MAX_ROUNDS;
    }
    const modelLabel = this.replyModelLabel();
    const assistant: MapChatMessage = {
      role: "assistant",
      text: "",
      lines: [],
      streaming: true,
      ...(modelLabel ? { modelLabel } : {})
    };
    this.messages.push(user, assistant);
    this.busy = true;
    this.stage = { kind: stage, since: this.clockNow(), trail: [stage] };
    this.stageModel = this.currentModelLabel();
    this.slow = null;
    if (this.built && !keepDraft) {
      this.inputEl.value = "";
      this.dismissImprove();
    }
    this.renderLog(true);
    this.renderBusy();
    this.startStageTimer();
    this.speakStage();
    return { user, assistant, retired };
  }
  /**
   * An automatic round of a continuation begins: the same turn as {@link begin} (preparing, busy, an answer to fill), but its
   * question is not the user's. Its row is a separator ("Automatic continuation · round 2 of 8", what is left, and, after research
   * that partly failed, what the round is built on); its text is the label history and notes use. The reader hears the round
   * once, with the stage that opens it.
   */
  beginAutoRound(
    round: number,
    maxRounds: number,
    remaining: string,
    origin: MapChatOrigin,
    partial?: { failed: number; succeeded: number },
    auto?: { calls: number; applied: string }
  ): MapChatTurnHandle {
    this.chainRound = round;
    this.chainMax = maxRounds;
    const handle = this.begin(t("ui.map_chat_role_auto"), origin, true, "preparing", true, {
      round,
      maxRounds,
      remaining,
      ...(partial ? { partial } : {}),
      ...(auto ? { calls: auto.calls, ...(auto.applied ? { applied: auto.applied } : {}) } : {})
    });
    if (this.built && this.stage)
      this.liveEl.setText(
        `${this.autoRoundLabel({ round, maxRounds, calls: auto?.calls })}. ${this.stageLabel(this.stage.kind)}`
      );
    return handle;
  }
  /**
   * The chain waits for the research and expands it started (null: it does not). The row under the last reply says how far they are
   * and what is left; the field takes a message (sending takes over) and Stop ends the wait and the work. The reader hears the wait
   * once when it begins; the seconds are never read.
   */
  setChainWaiting(state: MapChatChainWaiting | null, remaining = ""): void {
    const was = this.chainWaitingState !== null;
    this.chainWaitingState = state ? { ...state, kinds: [...state.kinds] } : null;
    this.chainWaitingLeft = state ? remaining : "";
    if (state && !was) {
      this.chainWaitingSince = this.clockNow();
      this.startWaitTimer();
    } else if (!state) this.stopWaitTimer();
    this.renderLog();
    this.paintWait();
    this.renderBusy();
    if (state && !was) this.announce(t("ui.map_chat_chain_wait_live_0", this.waitWord(state)));
  }
  /** What the chain waits for now, or null. */
  get chainWaiting(): MapChatChainWaiting | null {
    return this.chainWaitingState;
  }
  private waitWord(state: MapChatChainWaiting): string {
    if (state.kinds.includes("integrate")) return t("ui.map_chat_chain_kind_integrate");
    const research = state.kinds.includes("research");
    const expand = state.kinds.includes("expand");
    return t(
      research && expand
        ? "ui.map_chat_chain_kind_both"
        : expand
          ? "ui.map_chat_chain_kind_expand"
          : "ui.map_chat_chain_kind_research"
    );
  }
  private paintWindow(): Window | undefined {
    return (
      this.logEl.win ?? this.logEl.ownerDocument?.defaultView ?? (typeof window !== "undefined" ? window : undefined)
    );
  }
  private startWaitTimer(): void {
    if (!this.built) return;
    this.paintScope.interval("chain-wait", this.paintWindow(), () => this.paintWait());
  }
  private stopWaitTimer(): void {
    this.paintScope.cancel("chain-wait");
    this.chainWaitingEls = null;
  }
  /** Rewrites the two texts of the waiting row that is on screen (never the row). */
  private paintWait(): void {
    const els = this.chainWaitingEls;
    const state = this.chainWaitingState;
    if (!els || !state) return;
    // The label sits in a live region: rewriting the same text every second can be read out again, so only a change is written.
    const label = t("ui.map_chat_chain_wait_label_0_1_2", this.waitWord(state), state.settled, state.total);
    if (els.label.textContent !== label) els.label.setText(label);
    const seconds = Math.max(0, Math.round((this.clockNow() - this.chainWaitingSince) / 1000));
    els.elapsed.setText(
      t("ui.map_chat_stage_elapsed_0", `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`)
    );
  }
  /**
   * The continuation ended for a reason other than a quiet "done" after one round: a sentence under the last reply says why and,
   * where it applies, what was left. "Done" is told only for a chain of two rounds or more. A map change says nothing (the
   * conversation goes with it).
   */
  endChain(reason: MapChatChainEndReason, remaining: string, details?: string[], calls?: number): void {
    const was = this.chainWaitingState !== null;
    this.chainWaitingState = null;
    this.chainWaitingLeft = "";
    this.stopWaitTimer();
    const last = this.messages.at(-1);
    if (reason === "map_changed" || !last || last.role !== "assistant") {
      if (was) {
        this.renderLog();
        this.renderBusy();
      }
      return;
    }
    const text = this.chainEndText(reason, remaining, details, last, this.chainRound, false, calls);
    last.chainNote = { reason, text };
    this.renderLog();
    this.renderBusy();
    this.announce(text);
    if (reason !== "stopped" && reason !== "user_took_over" && reason !== "plan_cancelled") this.markUnread();
  }
  /** Sentences joined: a space between Latin sentences, none after a Chinese full stop. */
  private joinSentences(...parts: string[]): string {
    return parts
      .filter(Boolean)
      .reduce(
        (out, part) =>
          !out ? part : /[\u3000-\u303f\uff00-\uffef\u4e00-\u9fff]$/.test(out) ? out + part : `${out} ${part}`,
        ""
      );
  }
  private chainEndText(
    reason: MapChatChainEndReason,
    remaining: string,
    details: string[] | undefined,
    last: MapChatMessage,
    round = this.chainRound,
    restored = false,
    calls?: number
  ): string {
    // One sentence's tail is cut so a model's "..." or full stop does not double the one the template ends with.
    const bare = (value: string): string => clip(value, 200).replace(/[\s.。!！?？…]+$/u, "");
    const left = remaining.trim() ? t("ui.map_chat_chain_left_end_0", bare(remaining)) : "";
    const why = (details ?? []).length
      ? t(
          "ui.map_chat_chain_reason_0",
          bare(
            (details ?? [])
              .slice(0, 3)
              .map(item => clip(item, 120))
              .join(t("ui.map_chat_chain_detail_separator"))
          )
        )
      : "";
    const say = (key: Parameters<typeof t>[0], ...values: unknown[]): string => t(key, ...values);
    switch (reason) {
      case "done":
        return say("ui.map_chat_chain_end_done_0", round);
      case "no_progress":
        return this.joinSentences(say("ui.map_chat_chain_end_no_progress"), left);
      case "max_rounds":
        return this.joinSentences(
          say("ui.map_chat_chain_end_max_rounds_0", this.chainMax),
          left,
          say("ui.map_chat_chain_end_max_rounds_more")
        );
      case "call_limit":
        return this.joinSentences(
          say("ui.map_chat_chain_end_call_limit_0", calls ?? mapChatAutoMaxCalls()),
          remaining.trim() ? say("ui.map_chat_chain_left_call_limit_0", bare(remaining)) : "",
          say("ui.map_chat_chain_end_max_rounds_more")
        );
      case "research_failed":
        return this.joinSentences(say("ui.map_chat_chain_end_research_failed"), why);
      case "stopped":
        return say("ui.map_chat_chain_end_stopped");
      case "user_took_over":
        return say("ui.map_chat_chain_end_user_took_over");
      case "research_stopped":
        return this.joinSentences(say("ui.map_chat_chain_end_research_stopped"), left);
      case "research_not_started":
        return this.joinSentences(say("ui.map_chat_chain_end_research_not_started"), why);
      case "wait_timeout":
        return say("ui.map_chat_chain_end_wait_timeout_0", Math.round(MAP_CHAT_CHAIN_WAIT_MS / 60000));
      case "other_background_work":
        return this.joinSentences(say("ui.map_chat_chain_end_other_background"), left);
      case "not_ready":
        return this.joinSentences(say("ui.map_chat_chain_end_not_ready"), left);
      case "plan_cancelled":
        return this.joinSentences(say("ui.map_chat_chain_end_plan_cancelled"), left);
      case "failed":
        // The retry sentence only where the failed round is still there with its button (a round that never went out is taken back).
        return this.joinSentences(
          say("ui.map_chat_chain_end_failed_0", round),
          calls === undefined ? "" : say("ui.map_chat_chain_end_failed_calls_0", calls),
          !restored && this.canRetry(last, this.messages[this.messages.indexOf(last) - 1])
            ? say("ui.map_chat_chain_end_failed_retry")
            : ""
        );
      case "map_changed":
        return "";
    }
  }
  /**
   * Research notes of this conversation the round did not read (they did not fit, or are too long to ever be read): one line each
   * under the results. Only the newest reply carries them; they are not saved.
   */
  setUnreadNotes(turn: MapChatTurnHandle, items: { title: string; oversize: boolean }[]): void {
    if (!this.hasTurn(turn)) return;
    if (items.length) turn.assistant.unread = items.map(item => ({ title: item.title, oversize: item.oversize }));
    else delete turn.assistant.unread;
    this.renderLog();
  }
  /** What the round was given to read (decided by the program, never by the model): one line under the answer. */
  setReplyBasis(turn: MapChatTurnHandle, basis: ReplyBasis): void {
    if (!this.hasTurn(turn)) return;
    turn.assistant.replyBasis = { notes: basis.notes, research: basis.research };
    this.renderLog();
  }
  /** Follow-ups of the latest question wait for the turn to end (a continuation hands over to them). */
  hasQueuedSteers(): boolean {
    return this.lastQuestion()?.steers?.some(steer => steer.state === "queued") ?? false;
  }
  /** Whether the messages of `turn` are still in the conversation (a reset, such as a map switch, takes them away). */
  hasTurn(turn: MapChatTurnHandle): boolean {
    return this.messages.includes(turn.user) && this.messages.includes(turn.assistant);
  }
  /**
   * The turn never reached the model: both of its messages are taken away as if it had not been sent, the choices it retired
   * open again, the busy state and the stage end, and `draft` goes back into the message field (in front of what was typed
   * meanwhile). Returns false, and changes nothing, when the turn is no longer there (a reset already took it).
   */
  retract(turn: MapChatTurnHandle, draft?: string): boolean {
    if (!this.hasTurn(turn)) return false;
    this.messages = this.messages.filter(message => message !== turn.user && message !== turn.assistant);
    for (const choices of turn.retired) choices.picked = false;
    // Follow-ups typed while the request was still being prepared go back to the field after the question.
    const steered = (turn.user.steers ?? []).map(steer => steer.text);
    if (steered.length) draft = [draft, ...steered].filter(Boolean).join("\n");
    this.cancelFrame();
    this.busy = false;
    this.clearStage();
    if (this.built) {
      if (draft) {
        const typed = this.inputEl.value;
        this.inputEl.value = typed.trim() ? `${draft}\n${typed}` : draft;
      }
      // The stage name that was said is withdrawn: nothing happened.
      this.liveEl.setText("");
    }
    this.renderLog();
    this.renderBusy();
    this.renderHint();
    this.host.stateChanged?.();
    return true;
  }
  /** The latest question: where follow-ups attach. */
  private lastQuestion(): MapChatMessage | null {
    for (let at = this.messages.length - 1; at >= 0; at--)
      if (this.messages[at].role === "user") return this.messages[at];
    return null;
  }
  /** A follow-up typed while the turn works: it joins the latest question (under it, above the answer) and the field empties. */
  addSteer(text: string, state: MapChatSteer["state"]): MapChatSteer | null {
    const question = this.lastQuestion();
    if (!question || !text.trim()) return null;
    const steer: MapChatSteer = { text, state };
    (question.steers ??= []).push(steer);
    if (this.built) this.inputEl.value = "";
    this.renderLog(true);
    this.renderBusy();
    this.announce(t(state === "live" ? "ui.map_chat_steer_sent" : "ui.map_chat_steer_queued_announce"));
    return steer;
  }
  /** A follow-up that could not go into the running turn waits for the turn to end (`speak` false: no announcement). */
  setSteerState(steer: MapChatSteer, state: MapChatSteer["state"], speak = true): void {
    if (steer.state === state) return;
    steer.state = state;
    this.renderLog();
    if (speak && state === "queued") this.announce(t("ui.map_chat_steer_queued_announce"));
  }
  /** Removes the queued follow-ups of the latest question and returns their texts, oldest first. */
  takeQueued(): string[] {
    const question = this.lastQuestion();
    if (!question?.steers?.some(steer => steer.state === "queued")) return [];
    const taken = question.steers.filter(steer => steer.state === "queued");
    question.steers = question.steers.filter(steer => steer.state !== "queued");
    if (!question.steers.length) delete question.steers;
    this.renderLog();
    return taken.map(steer => steer.text);
  }
  /** The texts of the follow-ups of the latest question that went into the turn, oldest first. */
  takeSteerTexts(): string[] {
    return (this.lastQuestion()?.steers ?? []).filter(steer => steer.state === "live").map(steer => steer.text);
  }
  /** Puts texts back into the field, in front of what was typed meanwhile. */
  restoreDraft(texts: string[]): void {
    if (!this.built || !texts.length) return;
    const typed = this.inputEl.value;
    this.inputEl.value = [...texts, ...(typed.trim() ? [typed] : [])].join("\n");
    this.renderHint();
  }
  private clockNow(): number {
    return this.host.now?.() ?? Date.now();
  }
  /**
   * The turn moved on to a later stage (a model event, or its actions are being applied). A stage never goes back (but the notice
   * agreed before the build returns to "preparing"), an event
   * that arrives with no turn running changes nothing, and the new name is said once through the live region.
   */
  setStage(kind: MapChatStage): void {
    const current = this.stage;
    // The one way back: the usage notice was agreed before the request was built, so the build follows it.
    if (
      !current ||
      (STAGE_ORDER[kind] <= STAGE_ORDER[current.kind] && !(current.kind === "consent" && kind === "preparing"))
    )
      return;
    // A later stage is a model event (or the actions): the slow notice has nothing left to say.
    this.slow = null;
    // The seconds of waiting and writing run together from the question; applying counts its own, and so does the model's work
    // after the usage notice (the time the user took to answer it is not the model's).
    const fresh = kind === "applying" || current.kind === "consent";
    this.stage = { kind, since: fresh ? this.clockNow() : current.since, trail: [...current.trail, kind] };
    // An open line lists the stages passed so far: it is laid out again; a closed one only rewrites its words.
    if (this.stageMessage()?.linesOpen) this.renderLog();
    else this.paintStage();
    this.speakStage();
    // Entering or leaving "consent" changes whether Stop is offered and what an empty canvas says.
    if (kind === "consent") this.renderBusy();
    else if (current.kind === "consent") {
      this.renderBusy();
      this.keepFocusAfterConsent();
    }
  }
  /** Stop was hidden while the usage notice was open, so closing the notice left Obsidian nothing to give focus back to (C-#14). */
  private keepFocusAfterConsent(): void {
    if (!this.built || !this.focusFree()) return;
    if (!this.stopEl.hidden) this.stopEl.focus();
    else {
      this.stopWanted = true;
      this.inputEl.focus();
    }
  }
  /** True when the keyboard is lost (nothing, the page body, a removed element) or still in the chat; never when it is somewhere else. */
  private focusFree(): boolean {
    const active = this.host.activeElement();
    if (!active || (active as HTMLElement).tagName === "BODY" || this.el.contains(active)) return true;
    return (active as HTMLElement).isConnected === false;
  }
  /** The model name written above a reply: the current model's menu name, or "" when there is none (the row then says "AI"). */
  private replyModelLabel(): string {
    if (this.host.planReview?.()) return t("ui.book_chief_editor");
    const id = this.host.model();
    if (!id && !this.host.modelName) return "";
    return (this.host.modelName?.(id) ?? this.currentModelLabel()).trim();
  }
  private currentModelLabel(): string {
    const model = this.host.model();
    // An empty pick is automatic: name the model that really runs.
    if (!model && this.host.modelName) return this.host.modelName(model);
    return this.host.modelChoices().find(choice => choice.value === model)?.label ?? model;
  }
  /** The stage name, with the model that does the work after it; applying a plan is local work and names none. */
  private stageLabel(kind: MapChatStage): string {
    const name = t(`ui.map_chat_stage_${kind}`);
    return kind === "applying" || kind === "consent" || !this.stageModel
      ? name
      : t("ui.progress_stage_with_model_0_1", name, this.stageModel);
  }
  private elapsedText(): string {
    const seconds = this.stage ? Math.max(0, Math.round((this.clockNow() - this.stage.since) / 1000)) : 0;
    return t("ui.map_chat_stage_elapsed_0", `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`);
  }
  /** The stage line lives in the last AI message while a turn runs, or while its plan is being applied. */
  private stageMessage(): MapChatMessage | null {
    if (!this.stage) return null;
    const last = this.messages.at(-1);
    return last?.role === "assistant" ? last : null;
  }
  /** Rewrites the texts of the stage line that is on screen (never the row), and shrinks it once the reply has text. */
  private paintStage(): void {
    const els = this.stageEls;
    const stage = this.stage;
    if (!els || !stage) return;
    els.label.setText(this.stageLabel(stage.kind));
    els.elapsed.setText(this.elapsedText());
    els.box.toggleClass("is-compact", !!this.stageMessage()?.text);
    this.paintSlow();
  }
  /** Shows or removes the slow notice inside the stage line (a rebuilt row calls this too, so the notice survives a repaint). */
  private paintSlow(): void {
    const els = this.stageEls;
    if (!els) return;
    const slow = this.stage ? this.slow : null;
    if (!slow) {
      els.slow?.remove();
      els.slow = null;
      return;
    }
    if (els.slow) {
      // Already on screen for this notice.
      return;
    }
    const notice = els.box.createDiv({ cls: "vam-map-chat-progress-slow" });
    notice.createSpan({ cls: "vam-map-chat-progress-slow-text", text: slow.text });
    const button = notice.createEl("button", {
      cls: "vam-map-chat-progress-resend",
      text: t("ui.map_chat_resend"),
      attr: { type: "button" }
    });
    button.addEventListener("click", () => {
      this.slow?.resend();
      // The button leaves with the notice, and the focus would fall to the page: it goes to Stop, the one control of a waiting turn.
      if (this.built && this.stage) this.stopEl.focus();
    });
    els.slow = notice;
  }
  /** Whether the slow notice is showing. */
  get isSlow(): boolean {
    return this.slow !== null;
  }
  /**
   * No model event for a long while: the bubble says so (`text`) and offers `resend`. Only while the turn is still waiting for the
   * model; the notice is said once through the live region. Anything that is a model event removes it ({@link clearSlow}).
   */
  showSlow(text: string, resend: () => void): void {
    if (this.stage?.kind !== "waiting" || this.slow) return;
    this.slow = { text, resend };
    this.paintSlow();
    if (this.built) this.liveEl.setText(text);
  }
  /** A model event arrived (or the notice is not valid any more): the slow notice goes away. */
  clearSlow(): void {
    if (!this.slow) return;
    this.slow = null;
    this.paintSlow();
  }
  /**
   * The user sent the same question again: the stage goes back to "waiting" with the seconds counted from now, the notice goes away
   * and whatever the replaced attempt had written is dropped. A turn that is not running changes nothing.
   */
  restartWaiting(): void {
    const last = this.messages.at(-1);
    if (!this.stage || !last?.streaming) return;
    this.slow = null;
    this.stage = { kind: "waiting", since: this.clockNow(), trail: ["waiting"] };
    last.text = "";
    last.lines = [];
    this.cancelFrame();
    // The row is laid out again so the stage line is the big form of an empty bubble.
    this.renderLog();
    this.paintStage();
    this.speakStage();
  }
  private speakStage(): void {
    // Straight to the live region: `announce` would also read out what a picture search held back.
    if (this.built && this.stage) this.liveEl.setText(this.stageLabel(this.stage.kind));
  }
  private startStageTimer(): void {
    if (!this.built) return;
    this.paintScope.interval("stage", this.paintWindow(), () => this.stageEls?.elapsed.setText(this.elapsedText()));
  }
  /** The turn ended (an answer, a failure, Stop, a reset): no stage, no seconds, no timer. */
  private clearStage(): void {
    this.stage = null;
    this.slow = null;
    this.stageEls = null;
    this.paintScope.cancel("stage");
  }
  /** Every list of choices already shown stops working (a pick was made, or a newer message came). */
  private retireChoices(except?: MapChatChoices): void {
    for (const message of this.messages)
      if (message.choices && message.choices !== except) message.choices.picked = true;
  }
  /** A confirmed plan is being applied (true) or is done (false). */
  setApplying(on: boolean): void {
    if (this.applying === on) return;
    this.applying = on;
    if (on) {
      // The plan's reply is finished already, so its message has no stage of its own: this one belongs to the apply.
      this.stage = { kind: "applying", since: this.clockNow(), trail: ["applying"] };
    } else this.clearStage();
    this.renderLog();
    this.renderBusy();
    if (on) {
      this.startStageTimer();
      this.speakStage();
    }
  }
  /** The answer so far (the whole text, not a delta). */
  streamReply(text: string): void {
    const last = this.messages.at(-1);
    if (!last || !last.streaming) return;
    last.text = text;
    // The first characters are the proof that the model is writing.
    if (text && this.stage?.kind === "waiting") this.setStage("writing");
    else if (text) this.clearSlow();
    if (!this.built) return;
    // Chunks that arrive within one frame are laid out once, with the newest text.
    // The scheduling window can be the popped-out view rather than the main window.
    this.paintScope.frame("stream", this.paintWindow(), () => this.layoutStreaming());
  }
  /** Lays the streaming message out with the text it has now; no other message is touched. */
  private layoutStreaming(): void {
    const last = this.messages.at(-1);
    const entry = last ? this.rows.get(last) : undefined;
    if (!last || !last.streaming || !entry) return;
    const stick = this.atEnd();
    renderChatMarkdown(entry.body, last.text, t("ui.map_chat_overflow_note"));
    // The stage line shrinks to a small line below the text once there is text.
    this.stageEls?.box.toggleClass("is-compact", !!last.text);
    entry.key = this.rowKey(last);
    if (stick) this.scrollToEnd();
  }
  private cancelFrame(): void {
    this.paintScope.cancel("stream");
  }
  /** The turn ended with an answer and the outcome of each action. */
  finish(reply: string, lines: MapChatLine[]): MapChatLine[] {
    const last = this.messages.at(-1);
    // Expansions that failed while the reply was still being applied are settled into its lines here, so the finish does not
    // paint them back as started. The merged lines are returned for the record.
    let shown = lines;
    if (last?.streaming) {
      shown = onceImageLines(last.lateFailures?.length ? settleExpandFailures(lines, last.lateFailures) : lines);
      last.lateFailures = undefined;
      last.text = reply;
      last.lines = shown;
      last.streaming = false;
      // Only a reply that wrote something can have built the outline; one waiting on its plan card is offered when the plan is applied.
      // A chained turn may build more in its next rounds: the offer is decided when the chain ends.
      if (shown.some(line => line.status === "done")) this.bookOfferPending = last;
    }
    this.busy = false;
    this.clearStage();
    this.renderLog();
    this.renderBusy();
    // The one thing a screen reader hears of the turn: the log itself is silent while the reply streams.
    this.announce(this.spokenTurn(reply, shown));
    this.markUnread();
    return shown;
  }
  /** The turn ended without an answer. */
  fail(text: string, announce?: string, technical?: string): void {
    const last = this.messages.at(-1);
    if (last?.streaming) {
      last.text = text;
      last.error = true;
      last.technical = technical || undefined;
      last.streaming = false;
    }
    this.busy = false;
    this.clearStage();
    this.renderLog();
    this.renderBusy();
    // `announce` is the whole sentence when `text` already says that the chat failed; it is never prefixed twice.
    this.announce(announce !== undefined ? clip(announce, 160) : t("ui.map_chat_live_failed_0", clip(text, 160)));
    this.markUnread();
  }
  /** The user stopped the turn: whatever text arrived stays, marked as stopped. */
  markStopped(): void {
    const last = this.messages.at(-1);
    if (last?.streaming) {
      if (last.text.trim()) last.lines.push({ status: "skipped", text: t("ui.map_chat_stopped") });
      else {
        last.text = t("ui.map_chat_stopped");
        last.error = true;
      }
      last.streaming = false;
      last.stopped = true;
    }
    this.busy = false;
    this.clearStage();
    this.renderLog();
    this.renderBusy();
    this.announce(t("ui.map_chat_stopped"));
  }
  /** The reply just finished needs the user's yes: shows the plan card on its message. */
  showPlan(plan: MapChatPlanCard): void {
    const last = this.messages.at(-1);
    if (!last || last.role !== "assistant") return;
    last.plan = plan;
    this.renderLog();
    this.renderHint();
    // The hint line change the log's height after it was laid out, so the end moved: a plan is
    // something to answer, so the card's buttons are brought into view now and again once the new height is final.
    this.scrollToEnd();
    this.scrollToEndWhenSettled();
    // A plan waits for an answer and nothing else tells a screen reader so: say the reply and the plan once.
    this.announce(
      `${t("ui.map_chat_live_done_0", clip(last.text, 160))} ${t(
        "ui.map_chat_live_plan_0",
        clip(plan.summary ?? t("ui.map_chat_plan_summary_0", plan.reasons.join(t("ui.map_chat_count_separator"))), 160)
      )}`
    );
    this.host.stateChanged?.();
  }
  /** Draws the waiting plan card again, so its Apply follows whether the map can be written now (a presentation began or ended). */
  refreshPlan(): void {
    // A comparison still waiting to be saved follows the same gate (a merge began or ended), so its button is greyed at once.
    if (this.pendingPlan() || this.messages.some(message => message.comparisonSave?.state === "idle")) this.renderLog();
  }
  /** The plan card still waiting for an answer, if any. */
  pendingPlan(): MapChatPlanCard | null {
    // A restored card (stale) never waits for an answer, even when it shows the state it was left in.
    return this.messages.find(message => message.plan?.state === "pending" && !message.plan.stale)?.plan ?? null;
  }
  /** A plan was applied or cancelled: its buttons stop working; `lines` (the result of applying) join its message. */
  settlePlan(plan: MapChatPlanCard, state: "applied" | "cancelled", lines?: MapChatLine[]): MapChatLine[] | undefined {
    const message = this.messages.find(item => item.plan === plan);
    if (!message) return lines;
    // Applying folds the card back to one sentence, also when "View details" was opened while it waited (the lines come in a second call; it keeps what the reader opened by then).
    if (state === "applied" && plan.state !== "applied") message.linesOpen = false;
    plan.state = state;
    // An applied plan without lines yet is being applied: expansion failures that come in meanwhile wait (like a streaming reply's)
    // and are settled into the result lines when they arrive, so they are not written over. The merged lines are returned.
    if (state === "applied" && !lines) message.lateFailures = [];
    else if (lines) {
      lines = message.lateFailures?.length ? settleExpandFailures(lines, message.lateFailures) : lines;
      message.lateFailures = undefined;
    } else message.lateFailures = undefined;
    if (lines) lines = message.lines = onceImageLines(lines);
    if (state === "applied" && lines?.some(line => line.status === "done")) {
      this.offerBook(message);
      this.offerUpgrades(message);
    }
    this.renderLog();
    this.renderHint();
    this.host.stateChanged?.();
    // The results of an applied plan arrive well after the reply: say them once, like the results of a reply.
    if (lines?.length)
      this.announce(t("ui.map_chat_live_results_0", this.countsText(countChatLines(lines, chatNoteTexts()))));
    return lines;
  }
  /** Offers a short list to pick from under the last answer. */
  showChoices(choices: MapChatChoices): void {
    const last = this.messages.at(-1);
    if (!last || last.role !== "assistant") return;
    this.retireChoices();
    last.choices = choices;
    this.renderLog();
  }
  /** Adds result lines to the last answer (after something that happened later, such as a picked map). */
  appendLines(lines: MapChatLine[]): void {
    const last = this.messages.at(-1);
    if (!last || last.role !== "assistant") return;
    if (last.streaming || last.lateFailures) {
      last.lateFailures = [...(last.lateFailures ?? []), ...lines.map(failure => ({ was: null, next: null, failure }))];
      return;
    }
    last.lines = onceImageLines([...last.lines, ...lines]);
    this.renderLog();
  }
  /**
   * An expansion that started with the last reply failed. The basis of its start line no longer counts that card: `next` is the
   * basis of the cards still expanding, or null when none is left, and then the failure takes the place of the start line (no
   * "done" line and no basis for work that built nothing). Without a start line to find, the failure is just added.
   */
  settleExpandFailure(was: MapChatBasis, next: MapChatBasis | null, failure: MapChatLine): MapChatBasis | null {
    const last = this.messages.at(-1);
    if (!last || last.role !== "assistant") return was;
    // The reply is still being applied: its lines do not exist yet. The failure waits for `finish`.
    if (last.streaming || last.lateFailures) {
      last.lateFailures = [...(last.lateFailures ?? []), { was, next, failure }];
      return next;
    }
    const at = last.lines.findIndex(line => line.basis === was);
    last.lines = settleExpandFailures(last.lines, [{ was, next, failure }]);
    this.renderLog();
    return at >= 0 ? next : was;
  }
  /** A research batch this turn started: it hangs on the last answer (nothing shows until it ends or is running again). */
  attachBatch(batch: NonNullable<MapChatMessage["batch"]>): MapChatMessage | null {
    const last = this.messages.at(-1);
    if (!last || last.role !== "assistant") return null;
    last.batch = batch;
    return last;
  }
  /** The chain that just ended can go on: the last reply gets the box with the next round (after {@link endChain} told why it ended). */
  offerResume(resume: Omit<MapChatResumePoint, "conversationId">): void {
    const last = this.messages.at(-1);
    if (!last || last.role !== "assistant") return;
    last.resume = { ...resume, conversationId: this.conversationId };
    this.renderLog();
  }
  /** The resume point of the last reply, or null (nothing to resume, or the panel is working). */
  resumePoint(): MapChatResumePoint | null {
    const last = this.messages.at(-1);
    return last?.role === "assistant" && last.resume && !this.working && this.resumeShown(last) ? last.resume : null;
  }
  /** The point is used up: the box goes away and the row is laid out again. */
  dropResume(point: MapChatResumePoint): void {
    const held = this.messages.find(message => message.resume === point);
    if (!held) return;
    delete held.resume;
    this.renderLog();
  }
  /** The batch of `message` changed: its row is laid out again, the keyboard stays on the box, and the reader hears a finished one once. */
  refreshBatch(message: MapChatMessage): void {
    if (!this.messages.includes(message)) return;
    const box = (): HTMLElement | null => this.rows.get(message)?.row.querySelector(".vam-map-chat-batch") ?? null;
    const active = this.built ? this.host.activeElement() : null;
    const held = !!active && !!box()?.contains(active);
    this.renderLog();
    if (held) box()?.focus();
    const batch = message.batch;
    const summary = batch ? summarizeChatBatch(batch, batch.restored === true) : null;
    if (batch && summary && batch.ended && !batch.running) this.announce(this.batchTitle(summary));
  }
  /** A picture search starts under the last answer. The block is shown at once and changes with {@link settleImages}. */
  addImages(block: MapChatImages): void {
    const last = this.messages.at(-1);
    if (!last || last.role !== "assistant") return;
    last.images = [...(last.images ?? []), block];
    this.renderLog();
  }
  /**
   * A picture search ended (or was stopped): the block takes `patch` and its row is laid out again. The keyboard stays where it
   * is, and the reader hears one sentence (after the reply that is streaming now, if one is).
   */
  settleImages(block: MapChatImages, patch: Partial<Pick<MapChatImages, "state" | "reason" | "items" | "code">>): void {
    const message = this.messages.find(candidate => candidate.images?.includes(block));
    if (!message) return;
    Object.assign(block, patch);
    if (block.state !== "searching") {
      block.stop = undefined;
      block.looking = undefined;
    }
    this.renderLog();
    // One sentence for the whole group, once its last search has ended (a sentence per card would flood the reader).
    if (block.state === "searching" || (message.images ?? []).some(other => other.state === "searching")) return;
    const placed = (message.images ?? []).filter(other => placedImage(other)).length;
    const missed = (message.images ?? []).length - placed;
    this.announceImages(
      missed ? t("ui.map_chat_images_summary_0_1", placed, missed) : t("ui.map_chat_images_summary_0", placed)
    );
  }
  /** A queued search got a free place and starts: its row says so. */
  markImagesRunning(block: MapChatImages): void {
    if (!this.messages.some(message => message.images?.includes(block))) return;
    block.running = true;
    this.renderLog();
  }
  /** Back to an empty conversation (a different map was opened). */
  reset(): void {
    this.closeResume();
    this.closeImpact();
    this.dismissImprove();
    this.paintScope.reset();
    this.rows = new WeakMap();
    this.messages = [];
    this.openings = [];
    this.savedTurnCount = 0;
    this.conversationId = null;
    this.restoredText = "";
    this.spokenLater = [];
    this.chips = [];
    this.bookIntent = false;
    this.bookAnswer = null;
    this.bookAskTurn = null;
    this.bookAskUi = null;
    this.dismissedNote = null;
    this.noteChip = null;
    this.busy = false;
    this.applying = false;
    this.chainWaitingState = null;
    this.chainWaitingLeft = "";
    this.stopWaitTimer();
    this.chainRound = 1;
    this.chainMax = MAP_CHAT_CHAIN_MAX_ROUNDS;
    this.clearStage();
    this.unread = false;
    this.switchAutoApplyOff();
    // A stage name said for the turn that is gone must not stay in the live region.
    if (this.built) this.liveEl.setText("");
    if (this.built) this.inputEl.value = "";
    this.renderLog();
    this.renderChips();
    this.renderBusy();
    this.renderHint();
    this.applyOpen();
    this.host.stateChanged?.();
  }
  focusInput(): void {
    if (this.built) this.inputEl.focus();
  }
  private openingMessage(text: string): MapChatMessage {
    return { role: "assistant", text, lines: [], modelLabel: t("ui.book_chief_editor") };
  }
  /** The rows of the log in order: the messages, with each opening before the message it was said ahead of. */
  private loggedMessages(): MapChatMessage[] {
    // The question of an automatic round has no row: its round is listed in the record of the task it belongs to. Likewise the
    // automatic retry of a failed round: its question repeats the one above, and the failed attempt it replaces gives way to it.
    const rows = this.messages.flatMap((message, index) => [
      ...this.openings.filter(opening => opening.at === index).map(opening => opening.message),
      ...(message.auto || message.autoRetry || this.messages[index + 1]?.autoRetry ? [] : [message])
    ]);
    return [
      ...rows,
      ...this.openings.filter(opening => opening.at >= this.messages.length).map(opening => opening.message)
    ];
  }
  /** The chief editor says the opening of a plan under review, after the messages there are now. */
  addOpening(text: string): void {
    this.openings.push({ at: this.messages.length, message: this.openingMessage(text) });
    this.renderLog(true);
    this.renderPlaceholder();
  }
  /** The plan went into or out of review: the field's hint follows. */
  refreshSpeaker(): void {
    this.renderPlaceholder();
  }
  /**
   * Shows a saved conversation again: its finished turns (their words go through the same reply renderer as live ones), with a
   * line on top saying when it was. Plan cards, picture candidates, retry and option lists are shown as no longer valid.
   */
  restore(conversation: MapChatRestoredConversation): void {
    if (this.working) return;
    this.switchAutoApplyOff();
    // Only the messages are replaced: the draft and the references the user added while the record was read stay.
    this.paintScope.reset();
    this.rows = new WeakMap();
    this.messages = [];
    this.openings = [];
    this.savedTurnCount = 0;
    this.restoredText = "";
    this.spokenLater = [];
    this.unread = false;
    this.chainWaitingState = null;
    this.stopWaitTimer();
    this.conversationId = conversation.id;
    // An opening goes back before the first turn numbered after the one it followed (the end when there is none).
    const openings = [...(conversation.openings ?? [])];
    const placeOpenings = (before: number | undefined): void => {
      for (const at of [...openings]) {
        if (before !== undefined && at.afterTurn >= before) continue;
        openings.splice(openings.indexOf(at), 1);
        this.openings.push({ at: this.messages.length, message: this.openingMessage(at.text) });
      }
    };
    for (const turn of conversation.turns) {
      placeOpenings(turn.turn ?? Number.MAX_SAFE_INTEGER);
      const question: MapChatMessage = {
        role: "user",
        text: turn.auto ? t("ui.map_chat_role_auto") : turn.message,
        lines: [],
        // The round is known when the record has it; what was left of that round is not kept, so the separator names the round only.
        ...(turn.auto
          ? {
              auto: true as const,
              autoInfo: {
                ...(Number.isInteger(turn.round) && turn.round! >= 2 ? { round: turn.round } : {}),
                maxRounds: MAP_CHAT_CHAIN_MAX_ROUNDS,
                ...(turn.remaining?.trim() ? { remaining: turn.remaining } : {})
              }
            }
          : {})
      };
      if (turn.steers?.length) question.steers = turn.steers.map((text): MapChatSteer => ({ text, state: "live" }));
      this.messages.push(question);
      const answer: MapChatMessage = {
        role: "assistant",
        text: turn.reply,
        lines: turn.lines.map((line): MapChatLine => ({
          status: line.status === "skipped" || line.status === "failed" ? line.status : "done",
          text: line.text,
          ...(line.basis ? { basis: line.basis } : {})
        })),
        modelLabel: turn.modelLabel || undefined,
        stale: true
      };
      if (turn.stalePlan) {
        // What the plan was left as: waiting (no plan line), cancelled, or applied (stopped midway counts) with its result lines.
        if (turn.planState && turn.planState !== "cancelled" && turn.planLines?.length)
          answer.lines = [
            ...answer.lines,
            ...turn.planLines.map((line): MapChatLine => ({
              status: line.status === "skipped" || line.status === "failed" ? line.status : "done",
              text: line.text,
              ...(line.basis ? { basis: line.basis } : {})
            }))
          ];
        answer.plan = {
          reasons: [],
          items: [],
          estimate: "",
          state: !turn.planState ? "pending" : turn.planState === "cancelled" ? "cancelled" : "applied",
          stale: true,
          apply() {},
          cancel() {}
        };
      }
      if (turn.images) {
        const states = ["ready", "empty", "failed", "stopped"] as const;
        const state = states.find(name => name === turn.images!.state) ?? "stopped";
        answer.images = [
          {
            query: "",
            nodeId: "",
            nodeTitle: "",
            mapPath: "",
            mapId: "",
            state,
            stale: true,
            items: turn.images.items.map((item, index) => ({
              candidate: { title: item.title, url: "", source: item.sourceUrl },
              inserted: turn.images!.inserted.includes(index) ? item.title : undefined
            }))
          }
        ];
      }
      // The end sentence of the continuation that ended here (display only: nothing is resumed). Only a known reason gets one,
      // and `done` only after two rounds or more, like the live panel.
      const end = turn.chainEnd;
      if (end && end.reason !== "map_changed" && (end.reason !== "done" || end.round >= 2)) {
        const text = this.chainEndText(end.reason, end.remaining, undefined, answer, end.round, true);
        if (text) answer.chainNote = { reason: end.reason, text };
      }
      if (turn.batch) answer.batch = { ...turn.batch, restored: true };
      if (conversation.resume && turn.turn === conversation.resume.turn) {
        const { turn: _turn, ...point } = conversation.resume;
        answer.resume = { ...point, conversationId: conversation.id };
      }
      this.messages.push(answer);
    }
    placeOpenings(undefined);
    const when = conversation.restoredAt ? new Date(conversation.restoredAt) : null;
    if (when && Number.isFinite(when.getTime()) && conversation.turns.length) {
      const pad = (value: number): string => String(value).padStart(2, "0");
      this.restoredText = t(
        "ui.map_chat_restored_0",
        `${when.getMonth() + 1}/${when.getDate()} ${pad(when.getHours())}:${pad(when.getMinutes())}`
      );
    }
    this.renderLog(true);
    this.refreshNote();
    this.renderHint();
    this.host.stateChanged?.();
  }
  /** "New conversation": clears the panel and tells the view to start a new record. Nothing happens while a turn runs (Stop first). */
  // ---- resume summary (P4.8): local, read only; never a message, never recorded -----------------------------------------------

  private renderResumeButton(): void {
    if (!this.resumeOpenEl) return;
    this.resumeOpenEl.empty();
    this.resumeOpenEl.createSpan({ cls: "vam-map-chat-head-item-text", text: t("ui.map_chat_resume_open") });
  }
  private async openResume(): Promise<void> {
    if (!this.host.resumeSummary) return;
    const seq = ++this.resumeSummarySeq;
    let summary: ResumeSummary;
    try {
      summary = await this.host.resumeSummary();
    } catch {
      summary = { state: "empty", items: [] };
    }
    if (seq !== this.resumeSummarySeq || !this.built) return;
    this.resumeSummaryShown = summary;
    this.renderResume();
  }
  private closeResume(): void {
    this.resumeSummarySeq++;
    this.resumeSummaryShown = null;
    if (this.resumeEl) {
      this.resumeEl.empty();
      this.resumeEl.hidden = true;
    }
  }
  private resumeLabel(item: ResumeItem): string {
    const title = item.subject;
    switch (item.kind) {
      case "research":
        return item.total && item.total > 0
          ? t("ui.map_chat_resume_research_batch_0_1_2", title, String(item.done ?? 0), String(item.total))
          : t("ui.map_chat_resume_research_0", title);
      case "unfinished":
        return t("ui.map_chat_resume_unfinished_0", title);
      case "remaining":
        return t("ui.map_chat_resume_remaining_0", title);
      case "stopped":
        return t("ui.map_chat_resume_stopped_0", title);
      default:
        return t("ui.map_chat_resume_recent_0", title);
    }
  }
  private renderResume(): void {
    const box = this.resumeEl;
    const summary = this.resumeSummaryShown;
    if (!box || !summary) return;
    box.empty();
    box.hidden = false;
    box.setAttr("aria-label", t("ui.map_chat_resume_title"));
    const head = box.createDiv("vam-map-chat-resume-head");
    head.createSpan({ cls: "vam-map-chat-resume-title", text: t("ui.map_chat_resume_title") });
    const close = head.createEl("button", {
      cls: "vam-map-chat-resume-close clickable-icon",
      attr: { type: "button", "aria-label": t("ui.map_chat_resume_close") }
    });
    setIcon(close, "x");
    close.addEventListener("click", () => this.closeResume());
    if (summary.state === "empty" || !summary.items.length) {
      box.createDiv({ cls: "vam-map-chat-resume-empty", text: t("ui.map_chat_resume_empty") });
      return;
    }
    box.createDiv({ cls: "vam-map-chat-resume-note", text: t("ui.map_chat_resume_note") });
    const list = box.createEl("ul", { cls: "vam-map-chat-resume-list" });
    for (const item of summary.items) {
      const row = list.createEl("li", { cls: `vam-map-chat-resume-item is-${item.kind}` });
      row.createSpan({ cls: "vam-map-chat-resume-text", text: this.resumeLabel(item) });
      const detail = row.createDiv({
        cls: "vam-map-chat-resume-record",
        text: t("ui.map_chat_resume_record_0_1_2", item.recordId, String(item.turn), item.at)
      });
      detail.hidden = true;
      if (item.nodeId && this.host.topicTitle(item.nodeId) === null) {
        // The card was deleted: nothing to focus, and the item says so instead of pointing at nothing.
        row.createSpan({ cls: "vam-map-chat-resume-gone", text: t("ui.map_chat_resume_unlocatable") });
        continue;
      }
      const locate = row.createEl("button", {
        cls: "vam-map-chat-resume-locate",
        text: t("ui.map_chat_resume_locate"),
        attr: { type: "button" }
      });
      locate.addEventListener("click", () => {
        // A card: centre it. No card in the item: the record it came from is shown under it.
        if (item.nodeId && this.host.locateTopic?.(item.nodeId) !== false) return;
        detail.hidden = !detail.hidden;
      });
    }
  }

  // ---- impact analysis (F09): local, read only; never a message, never recorded -------------------------------------------------

  /** Shows the impact of one card in the window (opened if it was folded). Built by the view from this map only. */
  showImpact(result: ImpactResult): void {
    this.impactShown = result;
    this.setOpen(true);
    this.renderImpact();
  }
  private closeImpact(): void {
    this.impactShown = null;
    if (this.impactEl) {
      this.impactEl.empty();
      this.impactEl.hidden = true;
    }
  }
  private impactRows(box: HTMLElement, heading: string, items: readonly ImpactItem[], hidden: number): void {
    box.createDiv({ cls: "vam-map-chat-impact-heading", text: `${heading} (${items.length + hidden})` });
    if (!items.length) {
      box.createDiv({ cls: "vam-map-chat-resume-empty", text: t("ui.map_chat_impact_none") });
      return;
    }
    const list = box.createEl("ul", { cls: "vam-map-chat-resume-list" });
    for (const item of items) {
      const row = list.createEl("li", { cls: `vam-map-chat-resume-item is-${item.section}` });
      const label = item.refId ? item.title || t("ui.map_chat_impact_reference_card") : item.title;
      row.createSpan({ cls: "vam-map-chat-resume-text", text: `“${label}”` });
      if (item.section === "direct")
        row.createSpan({
          cls: "vam-map-chat-resume-record",
          text: item.kinds.map(kind => t(`ui.map_chat_impact_kind_${kind}`)).join(" · ")
        });
      else
        row.createSpan({
          cls: "vam-map-chat-resume-record",
          text: t("ui.map_chat_impact_guess_0", item.matched ?? "")
        });
      if (this.host.topicTitle(item.nodeId) === null) {
        row.createSpan({ cls: "vam-map-chat-resume-gone", text: t("ui.map_chat_resume_unlocatable") });
        continue;
      }
      const locate = row.createEl("button", {
        cls: "vam-map-chat-resume-locate vam-map-chat-impact-locate",
        text: t("ui.map_chat_resume_locate"),
        attr: { type: "button" }
      });
      locate.addEventListener("click", () => void this.host.locateTopic?.(item.nodeId));
    }
    if (hidden)
      box.createDiv({ cls: "vam-map-chat-resume-note", text: t("ui.map_chat_impact_more_0", String(hidden)) });
  }
  private renderImpact(): void {
    const box = this.impactEl;
    const result = this.impactShown;
    if (!box || !result) return;
    box.empty();
    box.hidden = false;
    const title = t("ui.map_chat_impact_title_0", result.targetTitle);
    box.setAttr("aria-label", title);
    const head = box.createDiv("vam-map-chat-resume-head");
    head.createSpan({ cls: "vam-map-chat-resume-title", text: title });
    const close = head.createEl("button", {
      cls: "vam-map-chat-resume-close clickable-icon",
      attr: { type: "button", "aria-label": t("ui.map_chat_impact_close") }
    });
    setIcon(close, "x");
    close.addEventListener("click", () => this.closeImpact());
    if (result.state === "missing") {
      box.createDiv({ cls: "vam-map-chat-resume-empty", text: t("ui.map_chat_impact_missing") });
      return;
    }
    box.createDiv({ cls: "vam-map-chat-resume-note", text: t("ui.map_chat_impact_note") });
    if (result.state === "empty") {
      box.createDiv({ cls: "vam-map-chat-resume-empty", text: t("ui.map_chat_impact_empty") });
      return;
    }
    this.impactRows(box, t("ui.map_chat_impact_direct"), result.direct, result.hidden.direct);
    this.impactRows(box, t("ui.map_chat_impact_speculative"), result.speculative, result.hidden.speculative);
  }

  private startNewConversation(): void {
    if (this.working) return;
    this.reset();
    this.host.newConversation?.();
    this.focusInput();
  }

  // ---- DOM ------------------------------------------------------------------------------------------------------

  private build(parent: HTMLElement): void {
    this.built = true;
    this.el = parent.createDiv({ cls: "vam-map-chat" });
    this.toggleEl = this.el.createEl("button", {
      cls: "vam-map-chat-toggle",
      attr: { "aria-label": t("ui.map_chat_open"), "aria-expanded": "false", "aria-controls": this.id }
    });
    setIcon(this.toggleEl.createSpan("vam-map-chat-toggle-icon"), "message-square");
    this.badgeEl = this.toggleEl.createSpan({ cls: "vam-map-chat-unread", attr: { "aria-hidden": "true" } });
    this.badgeEl.hidden = true;
    this.toggleEl.addEventListener("click", () => this.setOpen(true, true));
    this.bodyEl = this.el.createDiv({
      cls: "vam-map-chat-body",
      attr: { id: this.id, role: "region", "aria-label": t("ui.map_chat_title") }
    });
    // Top strip: the title, one ⋯ menu (resume, new conversation, save) and close. The model menu lives in the message box.
    this.headEl = this.bodyEl.createDiv("vam-map-chat-head");
    this.headTitleEl = this.headEl.createSpan({ cls: "vam-map-chat-title", text: t("ui.map_chat_header_title") });
    this.headMenuAnchorEl = this.headEl.createDiv("vam-map-chat-menu-anchor");
    const headMenuId = `${this.id}-head-menu`;
    this.headMenuBtnEl = this.headMenuAnchorEl.createEl("button", {
      cls: "vam-map-chat-menu-btn clickable-icon",
      attr: {
        type: "button",
        "aria-label": t("ui.map_chat_head_menu_label"),
        title: t("ui.map_chat_head_menu_label"),
        "aria-haspopup": "menu",
        "aria-expanded": "false",
        "aria-controls": headMenuId
      }
    });
    setIcon(this.headMenuBtnEl, "more-horizontal");
    this.headMenuEl = this.headMenuAnchorEl.createDiv({
      cls: "vam-map-chat-head-menu",
      attr: { id: headMenuId, role: "menu", "aria-label": t("ui.map_chat_head_menu_label") }
    });
    this.headMenuEl.hidden = true;
    this.headMenuBtnEl.addEventListener("click", () =>
      this.headMenuOpen ? this.closeHeadMenu(true) : this.openHeadMenu()
    );
    this.headMenuBtnEl.addEventListener("keydown", event => {
      if (event.isComposing || this.headMenuOpen || (event.key !== "ArrowUp" && event.key !== "ArrowDown")) return;
      event.preventDefault();
      this.openHeadMenu(event.key === "ArrowUp");
    });
    this.headMenuEl.addEventListener("keydown", event => this.onHeadMenuKey(event));
    if (this.host.resumeSummary) {
      this.resumeOpenEl = this.headMenuEl.createEl("button", {
        cls: "vam-map-chat-resume-open",
        attr: { type: "button", role: "menuitem", tabindex: "-1" }
      });
      this.resumeOpenEl.addEventListener("click", () => {
        this.closeHeadMenu(true);
        void this.openResume();
      });
      this.renderResumeButton();
    }
    this.saveEl = this.headMenuEl.createEl("button", {
      cls: "vam-map-chat-save",
      attr: {
        type: "button",
        role: "menuitem",
        tabindex: "-1",
        "aria-label": t("ui.map_chat_save"),
        title: t("ui.map_chat_save")
      }
    });
    this.headItemParts.set(this.saveEl, [
      this.saveEl.createSpan({ cls: "vam-map-chat-head-item-text", text: t("ui.map_chat_menu_save") }),
      this.saveEl.createSpan({ cls: "vam-map-chat-head-item-note" })
    ]);
    this.saveEl.addEventListener("click", () => {
      this.closeHeadMenu(true);
      void this.saveNote();
    });
    const close = (this.closeEl = this.headEl.createEl("button", {
      cls: "vam-map-chat-close clickable-icon",
      attr: { "aria-label": t("ui.map_chat_close") }
    }));
    setIcon(close, "x");
    close.addEventListener("click", () => this.setOpen(false, true));
    // Opening screen only: the two ways in. Each tab names the panel it controls; the one composer below is shared by both.
    this.tabsEl = this.bodyEl.createDiv({
      cls: "vam-map-chat-tabs",
      attr: { role: "tablist", "aria-label": t("ui.argument_tab_label") }
    });
    this.tabsEl.hidden = true;
    this.mapTabEl = this.tabsEl.createEl("button", {
      cls: "vam-map-chat-tab",
      text: t("ui.argument_tab_map"),
      attr: { type: "button", role: "tab", id: `${this.id}-tab-map`, "aria-controls": `${this.id}-panel-map` }
    });
    this.researchTabEl = this.tabsEl.createEl("button", {
      cls: "vam-map-chat-tab",
      attr: { type: "button", role: "tab", id: `${this.id}-tab-research`, "aria-controls": `${this.id}-panel-research` }
    });
    this.researchTabLabelEl = this.researchTabEl.createSpan({ text: t("ui.argument_tab_research") });
    this.betaEl = this.researchTabEl.createSpan({ cls: "vam-map-chat-beta", text: t("ui.argument_tab_beta") });
    this.mapTabEl.addEventListener("click", () => this.selectTab("map", false));
    this.researchTabEl.addEventListener("click", () => this.selectTab("research", false));
    this.mapTabEl.addEventListener("keydown", event => this.onTabKey(event));
    this.researchTabEl.addEventListener("keydown", event => this.onTabKey(event));
    this.heroTitleEl = this.bodyEl.createDiv({
      cls: "vam-map-chat-hero-title",
      text: t("ui.map_chat_hero_title"),
      attr: { role: "heading", "aria-level": "2" }
    });
    this.researchDescEl = this.bodyEl.createEl("p", {
      cls: "vam-map-chat-argument-desc",
      text: t("ui.argument_tab_description")
    });
    this.researchDescEl.hidden = true;
    // A map that has content opens the window onto an empty log: one line says what it is for.
    // One centered heading; the longer guidance stays for screen readers only.
    this.guideEl = this.bodyEl.createDiv("vam-map-chat-guide");
    this.guideTitleEl = this.guideEl.createSpan({
      cls: "vam-map-chat-guide-title",
      text: t("ui.map_chat_empty_heading"),
      attr: { "aria-hidden": "true" }
    });
    this.guideTextEl = this.guideEl.createSpan({ cls: "vam-sr-only", text: t("ui.map_chat_empty_log") });
    this.restoredEl = this.bodyEl.createDiv({ cls: "vam-map-chat-restored" });
    this.restoredEl.hidden = true;
    // The log is not a live region: a streaming reply would be read out word by word. `liveEl` says each progress stage name once as it changes, then the whole turn once when it ends.
    // Not `aria-label`: Obsidian shows an aria-label as a hover tooltip, and this one would cover the chips below the log.
    const logLabelId = `${this.id}-log-label`;
    this.logLabelEl = this.bodyEl.createSpan({
      cls: "vam-map-chat-log-label",
      text: t("ui.map_chat_log_label"),
      attr: { id: logLabelId }
    });
    this.logEl = this.bodyEl.createDiv({
      cls: "vam-map-chat-log",
      attr: { role: "group", "aria-labelledby": logLabelId, tabindex: "0" }
    });
    // A [[link]] in a reply is an internal link anchor; Obsidian's own handler is not attached to this panel, so open it here.
    const openInternal = (event: MouseEvent | KeyboardEvent, from: unknown): void => {
      const target = from as { closest?: (selector: string) => Element | null } | null;
      const anchor = target?.closest?.("a");
      if (!anchor?.classList.contains("internal-link")) return;
      const href = anchor.getAttribute("data-href");
      if (!href) return;
      event.preventDefault();
      this.host.openLink(href, Keymap.isModEvent(event));
    };
    this.logEl.addEventListener("click", event => openInternal(event, event.target));
    // The link has no href, so it is reached with Tab and opened with Enter.
    this.logEl.addEventListener("keydown", event => {
      if (event.key === "Enter") openInternal(event, event.target);
    });
    // Opening screen only: a secondary way in that needs no model. Tab order: the chips, the message field, the controls.
    this.heroActionsEl = this.bodyEl.createDiv({
      cls: "vam-map-chat-hero-actions",
      attr: { id: `${this.id}-panel-map`, "aria-labelledby": `${this.id}-tab-map` }
    });
    this.heroActionsEl.hidden = true;
    this.examplesEl = this.heroActionsEl.createDiv({
      cls: "vam-map-chat-examples",
      attr: { role: "group", "aria-label": t("ui.map_chat_examples_label") }
    });
    this.renderExamples();
    this.emptyMapEl = this.heroActionsEl.createEl("button", {
      cls: "vam-map-chat-empty-map",
      text: t("ui.create_an_empty_mind_map"),
      attr: { type: "button" }
    });
    this.emptyMapEl.hidden = true;
    this.emptyMapEl.addEventListener("click", () => this.host.createEmptyMap?.());
    // The research tab's panel (below the composer, in the place of the button row): suggested claims, then the usage warning.
    this.researchPanelEl = this.bodyEl.createDiv({
      cls: "vam-map-chat-argument-panel",
      attr: { id: `${this.id}-panel-research`, "aria-labelledby": `${this.id}-tab-research` }
    });
    this.researchPanelEl.hidden = true;
    this.suggestionsEl = this.researchPanelEl.createDiv({
      cls: "vam-map-chat-claim-picks",
      attr: { role: "group", "aria-label": t("ui.argument_suggestions_label") }
    });
    this.usageEl = this.researchPanelEl.createEl("p", { cls: "vam-map-chat-argument-usage" });
    // The switch, picture mode and flow live in the ⚙ popover of the composer; the warning stays here, in view, while it is open.
    this.autoWarnEl = this.bodyEl.createDiv({ cls: "vam-map-chat-auto-apply-warning" });
    this.autoWarnEl.hidden = true;
    this.hintEl = this.bodyEl.createDiv({ cls: "vam-map-chat-plan-hint" });
    this.hintEl.hidden = true;
    this.statusEl = this.bodyEl.createDiv({ cls: "vam-map-chat-status", attr: { role: "status" } });
    const form = this.bodyEl.createDiv("vam-map-chat-form");
    this.impactEl = form.createDiv({ cls: "vam-map-chat-impact", attr: { role: "region" } });
    this.impactEl.hidden = true;
    if (this.host.resumeSummary) {
      this.resumeEl = form.createDiv({ cls: "vam-map-chat-resume", attr: { role: "region" } });
      this.resumeEl.hidden = true;
    }
    // "Complete my prompt"'s suggestion, right above the message box; nothing in it sends. Not live: the panel has one live region.
    this.improveBoxEl = form.createDiv({ cls: "vam-map-chat-improve-box", attr: { role: "region" } });
    this.improveBoxEl.hidden = true;
    // The send / stop key sits inside the message box, bottom right: one box, one key at a time (↵ when idle, ■ while working).
    // What this turn may change, said as it is: the whole map, and the selection an action that names no card falls back to.
    const box = form.createDiv("vam-map-chat-composer");
    // The references live inside the box, above the field (no row of their own when there are none).
    this.chipsEl = box.createDiv({
      cls: "vam-map-chat-chips",
      attr: { role: "group", "aria-label": t("ui.map_chat_references") }
    });
    this.chipsEl.hidden = true;
    this.inputEl = box.createEl("textarea", {
      cls: "vam-map-chat-input",
      attr: { rows: "3", "aria-label": t("ui.map_chat_input_label"), placeholder: t("ui.map_chat_input_placeholder") }
    });
    // First control after the field, bottom left: one menu of references and ways to explore. Nothing in it sends or runs.
    this.buildPlusMenu(box);
    // Then the foot: the model, the ⚙ key and "Auto" while it is on, beside the keys on the right.
    const foot = box.createDiv({ cls: "vam-map-chat-foot" });
    this.modelEl = foot.createEl("select", {
      cls: "vam-map-chat-model dropdown",
      attr: { "aria-label": t("ui.map_chat_model_label") }
    });
    this.modelEl.addEventListener("change", () => {
      this.host.setModel(this.modelEl.value);
      this.refreshControls();
    });
    this.buildSettings(box, foot);
    this.steerHintEl = box.createSpan({ cls: "vam-map-chat-steer-hint", attr: { id: "vam-map-chat-steer-hint" } });
    this.steerHintEl.hidden = true;
    this.improveEl = box.createEl("button", { cls: "vam-map-chat-improve", attr: { type: "button" } });
    this.improveEl.hidden = true;
    this.improveEl.addEventListener("click", () => this.improvePressed());
    this.sendEl = box.createEl("button", {
      cls: "vam-map-chat-send",
      attr: { type: "button", "aria-label": t("ui.map_chat_send") }
    });
    setIcon(this.sendEl, "arrow-up");
    this.stopEl = box.createEl("button", {
      cls: "vam-map-chat-stop",
      attr: { type: "button", "aria-label": t("ui.map_chat_stop") }
    });
    setIcon(this.stopEl, "square");
    // The bottom strip is part of the box: pressing on its empty part (not on a control) puts the cursor in the field.
    box.addEventListener("click", event => {
      if (event.target === box) this.inputEl.focus();
    });
    this.sendEl.addEventListener("click", () => this.sendPressed());
    this.stopEl.addEventListener("click", () => this.host.stop());
    this.inputEl.addEventListener("compositionstart", () => {
      this.composing = true;
    });
    this.inputEl.addEventListener("compositionend", () => {
      this.composing = false;
    });
    this.inputEl.addEventListener("keydown", event => this.onKey(event));
    this.inputEl.addEventListener("input", () => {
      // A suggestion (or one on its way) was for the text before this change.
      if (this.improveRun || this.improveResult) this.dismissImprove();
      this.renderSteerHint();
    });
    // The visible note can change without any event the view hears (a collapsed sidebar, say); focusing the field is the last look before typing.
    this.inputEl.addEventListener("focus", () => this.refreshNote());
    // Escape on any other control of the window folds it too (the message field handles its own, above).
    this.el.addEventListener("keydown", event => {
      const target = event.target as { tagName?: string } | null;
      if (event.key !== "Escape" || event.target === this.inputEl || target?.tagName === "SELECT") return;
      if (this.improveRun && !event.isComposing) {
        event.preventDefault();
        const hadFocus = this.host.activeElement() === this.improveEl;
        this.dismissImprove();
        if (hadFocus) this.improveEl.focus();
        return;
      }
      if (this.hero || event.isComposing) return;
      event.preventDefault();
      if (this.narrow) this.collapseOverlay(true);
      else this.setOpen(false, true);
    });
    this.resizerEl = this.el.createDiv({
      cls: "vam-map-chat-resizer",
      attr: {
        role: "separator",
        "aria-orientation": "vertical",
        "aria-label": t("ui.map_chat_width_label"),
        "aria-valuemin": String(MAP_CHAT_WIDTH_MIN),
        "aria-valuemax": String(MAP_CHAT_WIDTH_MAX),
        "aria-valuenow": String(this.width),
        tabindex: "0"
      }
    });
    this.resizerEl.addEventListener("keydown", event => this.onResizerKey(event));
    this.resizerEl.addEventListener("pointerdown", event => this.startResize(event));
    this.liveEl = this.el.createDiv({ cls: "vam-sr-only", attr: { "aria-live": "polite", "aria-atomic": "true" } });
    for (const name of ["dragenter", "dragover"] as const)
      this.el.addEventListener(name, event => this.onDragOver(event));
    this.el.addEventListener("dragleave", () => this.setDropHighlight(false));
    this.el.addEventListener("drop", event => this.onDrop(event));
    this.renderLog();
    this.renderBusy();
    this.stopWatching = this.host.watchModels(() => this.refreshControls());
    this.stopWatchingImage = this.host.watchImage?.(() => this.refreshImage()) ?? null;
    this.renderImageMode();
    this.renderAutoApply();
  }

  /**
   * The save button: hidden on the opening screen, and "disabled" (still reachable by keyboard, so its title can be read) while
   * there is no finished turn or the map has no folder to save into.
   */
  /** "New conversation" exists only while records are on; it waits (aria-disabled) while a turn runs. */
  refreshNewButton(): void {
    if (!this.built) return;
    const on = this.host.recordsEnabled?.() === true;
    if (!on) {
      this.newEl?.remove();
      this.newEl = null;
      return;
    }
    if (!this.newEl) {
      const label = t("ui.map_chat_new_conversation");
      const button = (this.newEl = this.headMenuEl.createEl("button", {
        cls: "vam-map-chat-new",
        attr: { type: "button", role: "menuitem", tabindex: "-1", "aria-label": label, title: label }
      }));
      this.headItemParts.set(button, [
        button.createSpan({ cls: "vam-map-chat-head-item-text", text: label }),
        button.createSpan({ cls: "vam-map-chat-head-item-note" })
      ]);
      button.addEventListener("click", () => {
        this.closeHeadMenu(true);
        this.startNewConversation();
      });
      button.remove();
      this.headMenuEl.insertBefore(button, this.saveEl);
    }
    this.newEl.hidden = this.hero;
    this.newEl.toggleClass("is-hidden", this.hero);
    this.newEl.setAttr("aria-disabled", String(this.working));
    this.newEl.toggleClass("is-disabled", this.working);
    this.newEl.setAttr("aria-label", t("ui.map_chat_new_conversation"));
    this.newEl.setAttr("title", t("ui.map_chat_new_conversation"));
    this.setItemText(this.newEl, t("ui.map_chat_new_conversation"), this.working ? t("ui.map_chat_menu_new_busy") : "");
    this.refreshHeadMenuVisible();
  }
  /** One menu item: its name, and under it (only while it is disabled) the reason. */
  private setItemText(item: HTMLElement, name: string, reason: string): void {
    const parts = this.headItemParts.get(item);
    parts?.[0].setText(name);
    parts?.[1].setText(reason);
  }
  private refreshSave(): void {
    if (!this.built || !this.saveEl) return;
    this.saveEl.hidden = this.hero;
    this.saveEl.toggleClass("is-hidden", this.hero);
    this.refreshNewButton();
    let why = "";
    if (!this.completedTurns().length) why = t("ui.map_chat_save_empty");
    else if (!this.host.saveTranscript) why = t("ui.map_chat_save_unavailable");
    else {
      const can = this.host.canSave?.();
      if (can && !can.ok) why = can.reason;
    }
    const disabled = !!why || this.saving;
    this.saveDisabled = disabled;
    this.saveEl.setAttr("aria-disabled", String(disabled));
    this.saveEl.toggleClass("is-disabled", disabled);
    // Obsidian's hover tooltip reads aria-label, so the reason a disabled button is disabled goes there too.
    this.saveEl.setAttr("aria-label", why || t("ui.map_chat_save"));
    this.saveEl.setAttr("title", why || t("ui.map_chat_save"));
    this.setItemText(this.saveEl, t("ui.map_chat_menu_save"), why);
    this.refreshHeadMenuVisible();
  }
  /**
   * The interface language changed: the fixed words of the window (title, buttons, labels, row labels) are set again in the
   * new language. Nothing is built again and the draft and the words of the messages stay as they are.
   */
  relabel(): void {
    if (!this.built) return;
    this.bodyEl.setAttr("aria-label", t("ui.map_chat_title"));
    this.modelEl.setAttr("aria-label", t("ui.map_chat_model_label"));
    this.relabelSettings();
    this.closeEl.setAttr("aria-label", t("ui.map_chat_close"));
    this.headTitleEl.setText(t("ui.map_chat_header_title"));
    this.headMenuBtnEl.setAttr("aria-label", t("ui.map_chat_head_menu_label"));
    this.headMenuBtnEl.setAttr("title", t("ui.map_chat_head_menu_label"));
    this.headMenuEl.setAttr("aria-label", t("ui.map_chat_head_menu_label"));
    this.heroTitleEl.setText(t("ui.map_chat_hero_title"));
    this.guideTextEl.setText(t("ui.map_chat_empty_log"));
    this.guideTitleEl.setText(t("ui.map_chat_empty_heading"));
    this.logLabelEl.setText(t("ui.map_chat_log_label"));
    this.emptyMapEl.setText(t("ui.create_an_empty_mind_map"));
    this.examplesEl.setAttr("aria-label", t("ui.map_chat_examples_label"));
    this.renderExamples();
    this.tabsEl.setAttr("aria-label", t("ui.argument_tab_label"));
    this.mapTabEl.setText(t("ui.argument_tab_map"));
    this.researchTabLabelEl.setText(t("ui.argument_tab_research"));
    this.betaEl.setText(t("ui.argument_tab_beta"));
    this.researchDescEl.setText(t("ui.argument_tab_description"));
    this.suggestionsEl.setAttr("aria-label", t("ui.argument_suggestions_label"));
    this.renderSuggestions();
    this.chipsEl.setAttr("aria-label", t("ui.map_chat_references"));
    this.inputEl.setAttr("aria-label", t("ui.map_chat_input_label"));
    this.renderResumeButton();
    this.renderResume();
    this.renderImpact();
    this.renderPlaceholder();
    this.stopEl.setAttr("aria-label", t("ui.map_chat_stop"));
    this.resizerEl.setAttr("aria-label", t("ui.map_chat_width_label"));
    this.applyOpen();
    this.refreshControls();
    this.refreshSave();
    this.renderChips();
    this.renderBusy();
    // Rows are kept unless their key changed; the key holds the fixed words, so only rows with words to change are built again.
    this.renderLog();
  }
  /** Send was pressed: a hidden Send button, or a row that is rebuilt, must not leave the keyboard on the page. */
  private sendPressed(): void {
    if (this.researchMode()) {
      this.startResearch();
      return;
    }
    if (this.imageNotice()) return;
    this.handOffFocus(() => this.host.send());
  }
  /** The explanation for a chosen picture the model cannot read; Send stays off while it shows. Only an annotated picture is sent. */
  private imageNotice(): string | null {
    return this.host.image?.()?.kind === "annotated" ? (this.host.imageNotice?.() ?? null) : null;
  }
  /** Runs `start` (which begins a turn); if the keyboard was in the window and fell out of it, Stop (the one control of a waiting turn) takes it. */
  private handOffFocus(start: () => void): void {
    const inside = this.hasFocus();
    start();
    if (!inside || !this.working) return;
    const active = this.host.activeElement();
    // Gone, hidden (Send) or inert (the button of a row that waits for the turn) all mean the keyboard has nowhere to act.
    if (!active || !this.el.contains(active) || active === this.sendEl || (active as HTMLButtonElement).disabled)
      this.stopEl.focus();
  }
  private async saveNote(): Promise<void> {
    if (!this.built || this.saving || this.saveDisabled) return;
    const turns = this.completedTurns();
    if (!turns.length || !this.host.saveTranscript) return;
    this.saving = true;
    this.refreshSave();
    try {
      const result = await this.host.saveTranscript(turns);
      // The keyboard stays on the button; the reader is told once.
      if (result.ok) this.savedTurnCount = turns.length;
      this.announceImages(result.ok ? t("ui.map_chat_saved_0", result.path) : result.reason);
    } finally {
      this.saving = false;
      this.refreshSave();
    }
  }

  /** The opening screen is on its "Hypothesis research" tab: Enter and the send key start a research instead of a chat turn. */
  private researchMode(): boolean {
    return this.hero && this.heroTab === "research" && !!this.host.startArgumentResearch;
  }
  /** Starts the research with the typed claim; a blank claim starts nothing. */
  private startResearch(): void {
    const claim = this.inputEl.value.trim();
    if (!claim || this.working) return;
    this.host.startArgumentResearch?.(claim);
  }
  private selectTab(tab: HeroTab, focus: boolean): void {
    if (!this.built) return;
    const opened = tab === "research" && this.heroTab !== "research";
    this.heroTab = tab;
    // A new pick of three claims each time the tab opens.
    if (opened) {
      const pool = ARGUMENT_SUGGESTION_KEYS;
      this.suggestionKeys = pickArgumentSuggestions(pool, () => this.host.random?.() ?? Math.random());
      this.renderSuggestions();
    }
    this.applyOpen();
    if (focus) (tab === "map" ? this.mapTabEl : this.researchTabEl).focus();
  }
  private onTabKey(event: KeyboardEvent): void {
    const at = HERO_TABS.indexOf(this.heroTab);
    const last = HERO_TABS.length - 1;
    const next =
      event.key === "ArrowRight"
        ? HERO_TABS[at === last ? 0 : at + 1]
        : event.key === "ArrowLeft"
          ? HERO_TABS[at === 0 ? last : at - 1]
          : event.key === "Home"
            ? HERO_TABS[0]
            : event.key === "End"
              ? HERO_TABS[last]
              : null;
    if (!next) return;
    event.preventDefault();
    this.selectTab(next, true);
  }
  private renderSuggestions(): void {
    this.suggestionsEl.empty();
    for (const key of this.suggestionKeys) {
      const text = t(key);
      const button = this.suggestionsEl.createEl("button", {
        cls: "vam-map-chat-claim-pick",
        text,
        attr: { type: "button" }
      });
      // A click only fills the field; sending is the owner's own Enter or send key.
      button.addEventListener("click", () => {
        this.inputEl.value = text;
        this.renderSteerHint();
        this.inputEl.focus();
        this.inputEl.setSelectionRange(text.length, text.length);
      });
    }
  }

  /** The opening screen's examples: each fills the field with a sentence and selects its one blank, so typing replaces it. */
  private renderExamples(): void {
    this.examplesEl.empty();
    for (const example of MAP_CHAT_EXAMPLES) {
      const button = this.examplesEl.createEl("button", {
        cls: `vam-map-chat-example${example.isNew ? " is-new" : ""}`,
        attr: { type: "button" }
      });
      button.createSpan({ cls: "vam-map-chat-example-icon", text: example.icon, attr: { "aria-hidden": "true" } });
      button.createSpan({ text: t(example.label) });
      if (example.isNew) button.createSpan({ cls: "vam-map-chat-example-new", text: t("ui.map_chat_example_new") });
      // A click only fills the field; sending is the owner's own Enter or send key.
      button.addEventListener("click", () => {
        const text = t(example.prompt);
        const slot = t(example.slot);
        this.inputEl.value = text;
        this.bookIntent = example.book;
        this.renderSteerHint();
        this.inputEl.focus();
        const at = text.indexOf(slot);
        if (at < 0) this.inputEl.setSelectionRange(text.length, text.length);
        else this.inputEl.setSelectionRange(at, at + slot.length);
      });
    }
  }
  /** The finished reply offers ways to upgrade the tree it built; they show once something it wrote is on the map (a plan: once applied). */
  attachUpgrades(upgrades: MapChatUpgrade[]): void {
    const last = this.messages.at(-1);
    if (!upgrades.length || !last || last.role !== "assistant" || last.error) return;
    last.upgrades = upgrades;
    this.offerUpgrades(last);
    this.renderLog();
  }
  /** Turns the waiting upgrade offers of `message` into buttons; a click sends that offer's message. Nothing runs before the click. */
  private offerUpgrades(message: MapChatMessage): void {
    const upgrades = message.upgrades;
    const host = this.host;
    if (!upgrades || !host.sendUpgrade) return;
    // The last round of a chain may only check the tree that earlier rounds built: its offers show although it wrote nothing.
    const checked = !message.plan && !!this.messages[this.messages.indexOf(message) - 1]?.auto;
    if (!checked && !message.lines.some(line => line.status === "done")) return;
    message.upgrades = undefined;
    // A question of the same reply still waiting for an answer (a topic type, which map to open) keeps its place.
    if (message.choices && !message.choices.picked) return;
    this.retireChoices();
    message.choices = {
      prompt: t("ui.map_chat_upgrade_prompt"),
      options: upgrades.map(upgrade => ({ label: upgrade.label, pick: () => host.sendUpgrade?.(upgrade.message) })),
      picked: false
    };
  }
  /** A sent (not typed) message that names a picture book is the owner asking for one: the same intent as the book example; any other sent message ends it. */
  private noteSent(text: string): void {
    // Each manual send decides the intent again from its own text: it lasts until the next manual send.
    this.bookIntent = BOOK_WORDS.test(text);
    this.bookOfferPending = null;
  }
  /** The chain of the turn ended: the last reply that built something gets the book offer, or the refusal line. */
  settleBookOffer(): void {
    const message = this.bookOfferPending;
    this.bookOfferPending = null;
    if (!message) return;
    this.offerBook(message);
    this.renderLog();
  }
  /** While the book intent stands the chat builds the outline only and does no research (the sources are looked up when the book is written). */
  get bookOutline(): boolean {
    return this.bookIntent;
  }
  /** The owner's answer to the question before the outline, while the outline is being asked for (see {@link MapChatContextInput.bookLength}). */
  get bookLengthAnswer(): BookAnswer | null {
    return this.bookIntent ? (this.bookAnswer ?? null) : null;
  }
  /**
   * A picture book asked for on a map with no chapters and no answer yet: the question comes first, as a local reply (no AI call, no
   * record). Returns true when it did. Any other message (or a retry) first takes an open question away.
   */
  askBookFirst(text: string, retry: boolean): boolean {
    this.dropBookAsk();
    if (retry || this.bookAnswer || !asksForBook(text) || !this.host.startBook || this.host.hasChapters?.() !== false)
      return false;
    const turn = this.begin(text, undefined, false, "preparing");
    turn.assistant.bookAsk = { minutes: askMinutes(text) };
    this.bookAskTurn = turn;
    this.finish(t("ui.map_chat_book_ask_intro"), []);
    return true;
  }
  /** The keyboard goes to the question (after the window it is in has been placed). */
  focusBookAsk(): void {
    this.bookAskUi?.focus();
  }
  /** The question goes away with its two messages (a new message came, or the answer is being sent on). */
  private dropBookAsk(): boolean {
    const turn = this.bookAskTurn;
    this.bookAskTurn = null;
    this.bookAskUi = null;
    return !!turn && this.retract(turn);
  }
  /** "Build outline": the answer is kept, the question leaves, and the owner's original message is sent on once, as typed. */
  private submitBookAsk(turn: MapChatTurnHandle, answer: BookAnswer): boolean {
    if (this.working || this.bookAskTurn !== turn || !this.built) return false;
    const typed = this.inputEl.value;
    const text = turn.user.text;
    this.bookAnswer = answer;
    if (!this.dropBookAsk()) return false;
    this.inputEl.value = text;
    this.host.send();
    // A send that went out emptied the field; a text typed meanwhile comes back, after whatever the field still holds.
    if (typed.trim()) this.inputEl.value = this.inputEl.value ? `${this.inputEl.value}\n${typed}` : typed;
    return true;
  }
  /** A reply that ended with the map in a book's shape, after a book was asked for, offers the book start card (once); a map that cannot be one gets the reason and the fix in one line. */
  private offerBook(message: MapChatMessage): void {
    if (!this.bookIntent || message.role !== "assistant" || message.error || !this.host.startBook) return;
    const ready = this.host.bookReady?.();
    if (!ready) return;
    this.bookIntent = false;
    if (ready.ok) message.bookOffer = true;
    else message.text = `${message.text}\n\n${t(BOOK_REFUSAL_KEY[ready.reason])}`;
  }

  private onKey(event: KeyboardEvent): void {
    if (event.key === "Escape" && !event.isComposing && !this.composing) {
      // A "Complete my prompt" request in work: Escape cancels it, and only it.
      if (this.improveRun) {
        event.preventDefault();
        this.dismissImprove();
        return;
      }
      // On the opening screen there is no window to fold.
      if (this.hero) return;
      event.preventDefault();
      if (this.narrow) this.collapseOverlay(true);
      else this.setOpen(false, true);
      return;
    }
    // Enter sends, Shift+Enter breaks the line, and a key that confirms an IME candidate does neither.
    if (event.key !== "Enter" || event.shiftKey || event.isComposing || this.composing) return;
    event.preventDefault();
    if (this.researchMode()) {
      this.startResearch();
      return;
    }
    // While a turn works, Enter with text is a follow-up for it; without text it does nothing.
    if (this.working) {
      if (this.draft.trim()) this.host.steer?.();
      return;
    }
    if (this.imageNotice()) return;
    this.host.send();
  }

  // ---- width ----------------------------------------------------------------------------------------------------

  /**
   * `from` is the set width and the shown width before this adjustment. A window the pane squeezed shows less than was set; a
   * widening that stays under the set width must not shrink the set width, so a width is written only when it is larger than
   * the set width or narrower than what was shown.
   */
  private resizeTo(
    width: number,
    commit: boolean,
    from: { set: number; shown: number } = { set: this.width, shown: this.shownWidth() }
  ): void {
    const next = clampMapChatWidth(width);
    const writes = next > from.set || next < from.shown;
    const widths = this.host.widths?.(next);
    if (widths) {
      this.dockedPx = widths.docked;
      this.overlayPx = widths.overlay;
    }
    if (writes) this.width = next;
    this.applyWidth();
    if (writes) this.host.setWidth?.(this.width, commit);
  }
  /** The width the window has on the page now: the set width, given way to when the pane has no room for it. */
  private shownWidth(): number {
    if (this.floating) return this.overlayPx ?? this.width;
    return this.dockedPx ?? this.width;
  }
  private applyWidth(): void {
    if (!this.built) return;
    this.el.style.width = this.docked || this.floating ? `${this.shownWidth()}px` : "";
    this.resizerEl.setAttr("aria-valuenow", String(this.shownWidth()));
  }
  private onResizerKey(event: KeyboardEvent): void {
    const to =
      event.key === "ArrowLeft"
        ? this.shownWidth() - MAP_CHAT_WIDTH_STEP
        : event.key === "ArrowRight"
          ? this.shownWidth() + MAP_CHAT_WIDTH_STEP
          : event.key === "Home"
            ? MAP_CHAT_WIDTH_MIN
            : event.key === "End"
              ? MAP_CHAT_WIDTH_MAX
              : null;
    if (to === null) return;
    event.preventDefault();
    this.resizeTo(to, true);
  }
  /**
   * Dragging the handle. The listeners sit on the page's document, not on the handle, so a repaint of the map in the middle
   * (which lifts the panel out and puts it back) does not break the drag. They are removed when the button is let go, when
   * the pointer capture is lost, and when the view closes.
   */
  private startResize(event: PointerEvent): void {
    if (event.button) return;
    this.stopResizing?.();
    const doc: Document | undefined = this.el.ownerDocument;
    if (!doc?.addEventListener) return;
    event.preventDefault();
    const startX = event.clientX;
    const startWidth = this.shownWidth();
    const from = { set: this.width, shown: startWidth };
    const handle = this.resizerEl;
    const move = (next: PointerEvent): void => {
      if (next.buttons === 0) end();
      else this.resizeTo(startWidth + (next.clientX - startX), false, from);
    };
    const end = (): void => {
      const stop = this.stopResizing;
      this.stopResizing = null;
      stop?.();
      this.host.setWidth?.(this.width, true);
    };
    doc.addEventListener("pointermove", move);
    doc.addEventListener("pointerup", end);
    doc.addEventListener("pointercancel", end);
    handle.addEventListener("lostpointercapture", end);
    try {
      handle.setPointerCapture(event.pointerId);
    } catch {
      // No capture (a synthetic event): the document listeners still follow the pointer.
    }
    this.el.addClass("is-resizing");
    this.stopResizing = () => {
      doc.removeEventListener("pointermove", move);
      doc.removeEventListener("pointerup", end);
      doc.removeEventListener("pointercancel", end);
      handle.removeEventListener("lostpointercapture", end);
      this.el.removeClass("is-resizing");
      this.stopResizing = null;
    };
  }

  // ---- messages the reader hears and the dot on the narrow edge ----------------------------------------------------

  private announce(text: string): void {
    if (!this.built) return;
    // Sentences held back while a reply streamed are read right after the one that ends it.
    this.liveEl.setText([text, ...this.spokenLater.splice(0)].filter(Boolean).join(" "));
  }
  private announceImages(text: string): void {
    if (this.busy) this.spokenLater.push(text);
    else this.announce(text);
  }
  private countsText(counts: ChatLineCounts): string {
    const parts: string[] = [];
    if (counts.done) parts.push(t("ui.map_chat_count_done_0", counts.done));
    if (counts.skipped) parts.push(t("ui.map_chat_count_skipped_0", counts.skipped));
    if (counts.failed) parts.push(t("ui.map_chat_count_failed_0", counts.failed));
    return parts.join(t("ui.map_chat_count_separator"));
  }
  /** The counts as one sentence; a failed count is set apart in the error colour, and its word says it as well. */
  private buildCounts(parent: HTMLElement, counts: ChatLineCounts): void {
    if (!counts.failed) {
      parent.setText(this.countsText(counts));
      return;
    }
    const rest = this.countsText({ ...counts, failed: 0 });
    if (rest) parent.createSpan({ text: `${rest}${t("ui.map_chat_count_separator")}` });
    parent.createSpan({ cls: "vam-map-chat-count-failed", text: t("ui.map_chat_count_failed_0", counts.failed) });
  }
  private spokenTurn(reply: string, lines: MapChatLine[]): string {
    const said = t("ui.map_chat_live_done_0", clip(reply, 160));
    const counts = this.countsText(countChatLines(lines, chatNoteTexts()));
    return counts ? `${said} ${t("ui.map_chat_live_results_0", counts)}` : said;
  }
  /** A reply came in while the window is folded to its edge: the edge shows a dot. */
  /**
   * The head row is always on top (title, ⋯, Close); on the opening screen only the ⋯ key stays in it (the resume summary), and the
   * "empty map" button goes last.
   * Elements are moved only when they are out of place, so a control that has the keyboard is not moved for nothing.
   */
  private placeHeadAndEmptyMap(hero: boolean, panel: HTMLElement | null): void {
    const children = (): Element[] => Array.from(this.bodyEl.children);
    if (children()[0] !== this.headEl) this.bodyEl.insertBefore(this.headEl, this.bodyEl.firstChild);
    if (!hero) return;
    const tail = panel ? [panel] : [];
    const now = children().slice(-tail.length);
    if (tail.every((el, index) => now[index] === el)) return;
    for (const el of tail) {
      el.remove();
      this.bodyEl.insertBefore(el, null);
    }
  }
  private markUnread(): void {
    if (this.shown || !this.built) return;
    this.unread = true;
    this.applyOpen();
  }

  private onDragOver(event: DragEvent): void {
    if (!event.dataTransfer) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = "copy";
    this.setDropHighlight(true);
  }

  private onDrop(event: DragEvent): void {
    event.preventDefault();
    this.setDropHighlight(false);
    const text = event.dataTransfer?.getData("text/plain") ?? "";
    if (!text.trim()) return;
    const lines = text.split(/\r?\n/).filter(line => line.trim());
    const links = lines.map(line => droppedLinkTarget(line));
    if (links.length && links.every(Boolean)) {
      const paths = links.map(link => this.host.resolveLink(link!));
      if (paths.every(Boolean)) {
        for (const path of paths) this.addFile(path!);
        return;
      }
    }
    const source = this.host.activeNotePath();
    this.addSnippet(text, source ?? "", true);
  }

  private applyOpen(): void {
    if (!this.built) return;
    const { hero, docked, floating, shown } = {
      hero: this.hero,
      docked: this.docked,
      floating: this.floating,
      shown: this.shown
    };
    const hadUnread = this.unread;
    if (shown) this.unread = false;
    // Measured before the classes change: a folded log measures as at its end.
    const opening = shown && !this.wasShown && floating && !hero;
    const stick = opening && this.atEnd();
    this.wasShown = shown;
    if (!shown) this.cancelOpenFrame();
    this.el.toggleClass("is-open", shown && !hero);
    this.el.toggleClass("is-hero", hero);
    this.el.toggleClass("is-docked", docked);
    this.el.toggleClass("is-overlay", floating);
    this.el.toggleClass("is-rail", !shown);
    this.bodyEl.hidden = !shown;
    this.bodyEl.toggleClass("is-hidden", !shown);
    this.toggleEl.hidden = shown;
    this.toggleEl.toggleClass("is-hidden", shown);
    this.toggleEl.toggleClass("has-unread", this.unread);
    this.badgeEl.hidden = !this.unread;
    this.toggleEl.setAttr("aria-expanded", String(shown));
    this.toggleEl.setAttr(
      "aria-label",
      t(shown ? "ui.map_chat_close" : this.unread ? "ui.map_chat_open_unread" : "ui.map_chat_open")
    );
    this.resizerEl.hidden = !docked;
    this.resizerEl.toggleClass("is-hidden", !docked);
    this.headEl.toggleClass("is-hero", hero);
    this.refreshHeadMenuVisible();
    const tabbed = hero && !!this.host.startArgumentResearch;
    const onResearch = tabbed && this.heroTab === "research";
    this.tabsEl.hidden = !tabbed;
    this.tabsEl.toggleClass("is-hidden", !tabbed);
    for (const [tab, el] of [
      ["map", this.mapTabEl],
      ["research", this.researchTabEl]
    ] as const) {
      const selected = this.heroTab === tab;
      el.setAttr("aria-selected", String(selected));
      el.setAttr("tabindex", selected ? "0" : "-1");
      el.toggleClass("is-selected", selected);
    }
    if (tabbed) this.heroActionsEl.setAttr("role", "tabpanel");
    else this.heroActionsEl.removeAttribute("role");
    if (tabbed) this.researchPanelEl.setAttr("role", "tabpanel");
    else this.researchPanelEl.removeAttribute("role");
    this.heroTitleEl.hidden = !hero || onResearch;
    this.heroTitleEl.toggleClass("is-hidden", !hero || onResearch);
    this.researchDescEl.hidden = !onResearch;
    this.researchPanelEl.hidden = !onResearch;
    this.usageEl.setText(t("ui.argument_tab_usage_0", String(this.host.argumentCalls?.() ?? "")));
    this.sendEl.setAttr("aria-label", t(onResearch ? "ui.argument_tab_send" : "ui.map_chat_send"));
    // The opening screen asks for a topic; the side window talks about the map in front of it.
    this.renderPlaceholder();
    this.applyWidth();
    const showEmptyMap = hero && !!this.host.createEmptyMap && !onResearch;
    this.emptyMapEl.hidden = !showEmptyMap;
    this.emptyMapEl.toggleClass("is-hidden", !showEmptyMap);
    const showActions = hero && !onResearch;
    this.heroActionsEl.hidden = !showActions;
    this.heroActionsEl.toggleClass("is-hidden", !showActions);
    this.placeHeadAndEmptyMap(hero, onResearch ? this.researchPanelEl : showActions ? this.heroActionsEl : null);
    this.renderGuide();
    this.refreshSave();
    // Someone opens the window because a reply came in while it was folded: they land on the newest message.
    if (shown && hadUnread) this.scrollToEnd();
    if (stick) this.scrollToEndWhenSettled();
  }
  private cancelOpenFrame(): void {
    this.paintScope.cancel("scroll");
  }
  /** The overlay's height is final only after the classes are laid out, so the scroll to the end waits for the next frame. */
  private scrollToEndWhenSettled(): void {
    this.cancelOpenFrame();
    const win = this.paintWindow();
    const deferred = typeof win?.requestAnimationFrame === "function";
    this.paintScope.frame("scroll", win, () => {
      if (!deferred || this.shown) this.scrollToEnd();
    });
  }
  /** An empty conversation in the side window shows one line of guidance in place of the log. */
  private renderGuide(): void {
    if (!this.built) return;
    const empty = this.messages.length === 0 && this.openings.length === 0 && !this.hero;
    this.guideEl.hidden = !empty;
    this.guideEl.toggleClass("is-hidden", !empty);
    this.logEl.hidden = empty;
    this.logEl.toggleClass("is-hidden", empty);
    const restored = !empty && !!this.restoredText;
    this.restoredEl.setText(restored ? this.restoredText : "");
    this.restoredEl.hidden = !restored;
    this.restoredEl.toggleClass("is-hidden", !restored);
  }

  /** Puts the model list back in step with what the view remembers. */
  private refreshControls(): void {
    if (!this.built) return;
    const choices = this.host.modelChoices();
    this.modelEl.empty();
    // A choice may carry a shorter list label; the full one is its tooltip.
    for (const choice of choices)
      this.modelEl.createEl("option", {
        text: choice.short ?? choice.label,
        value: choice.value,
        attr: { title: choice.label }
      });
    this.modelEl.value = this.host.model();
    const shown = choices.find(choice => choice.value === this.modelEl.value)?.label;
    this.modelEl.setAttr("title", shown ? `${t("ui.map_chat_model_label")}\n${shown}` : t("ui.map_chat_model_label"));
    // The model decides whether a chosen picture can go along.
    this.renderChips();
  }

  private chipLabel(chip: MapChatChip): string {
    if (chip.kind === "topic") {
      const title = this.host.topicTitle(chip.id);
      return t("ui.map_chat_ref_topic_0", title === null ? t("ui.map_chat_ref_gone") : clip(title));
    }
    if (chip.kind === "file") return t("ui.map_chat_ref_file_0", clip(baseName(chip.path)));
    return chip.path ? t("ui.map_chat_ref_snippet_0", clip(baseName(chip.path))) : t("ui.map_chat_ref_text");
  }

  /** The picture selection changed: the chip and the switch follow. */
  private refreshImage(): void {
    this.renderChips();
    this.renderImageMode();
  }

  /** The switch follows the host's value (a repainted panel keeps the view's state); also the flow block, which only shows while it is on. */
  refreshAutoApply(): void {
    this.renderAutoApply();
  }
  /** The view tells how far the whole instruction is (an auto-apply chain with two steps or more shows it). */
  setFlowProgress(flow: MapChatFlow | null): void {
    this.flow = flow;
    this.renderFlow();
    // The task's line lists the AI's own steps while the flow runs.
    if (this.stageMessage()?.linesOpen) this.renderLog();
  }
  /** Back to off when the conversation is replaced (reset, restore): the host is told only when it was on. */
  private switchAutoApplyOff(): void {
    this.flow = null;
    this.flowOpen = false;
    this.autoWarnOpen = false;
    if (this.host.autoApply?.()) this.host.setAutoApply?.(false);
    this.renderAutoApply();
  }
  /**
   * "Apply this conversation automatically" [Off | On]: in the ⚙ popover, what Off and On do under it, and the warning while it is
   * on. Not on the opening screen (owner 2026-12-03: there is no conversation to apply yet).
   */
  private renderAutoApply(): void {
    if (!this.built) return;
    const shown = !!this.host.autoApply && !!this.host.setAutoApply && !this.hero;
    this.autoApplyEl.hidden = !shown;
    this.autoLabelEl.hidden = !shown || !this.host.autoApply?.();
    if (!shown) {
      this.autoWarnEl.hidden = true;
      this.renderFlow();
      this.renderFindImages();
      return;
    }
    if (!this.autoApplyButtons) {
      this.autoApplyEl.createSpan({ cls: "vam-map-chat-auto-apply-label", text: t("ui.map_chat_auto_apply_label") });
      const group = this.autoApplyEl.createSpan({
        cls: "vam-map-chat-auto-apply-group",
        attr: { role: "group", "aria-label": t("ui.map_chat_auto_apply_label") }
      });
      const make = (wantOn: boolean): HTMLButtonElement => {
        const button = group.createEl("button", {
          cls: "vam-map-chat-image-mode-button",
          text: t(wantOn ? "ui.map_chat_auto_apply_on" : "ui.map_chat_auto_apply_off"),
          attr: { type: "button", "aria-pressed": "false" }
        });
        button.addEventListener("click", () => {
          if (!!this.host.autoApply?.() === wantOn) return;
          this.host.setAutoApply?.(wantOn);
          this.renderAutoApply();
        });
        return button;
      };
      this.autoApplyButtons = { off: make(false), on: make(true) };
      this.autoNoteEl = this.autoApplyEl.createSpan({ cls: "vam-map-chat-auto-apply-note" });
      this.autoNoteEl.createSpan({ text: `⚠ ${t("ui.map_chat_auto_apply_note")}` });
      this.autoMoreEl = this.autoNoteEl.createEl("button", {
        cls: "vam-map-chat-auto-apply-more",
        attr: { type: "button", "aria-expanded": "false", "aria-controls": `${this.id}-auto-warning` }
      });
      this.autoMoreEl.addEventListener("click", () => {
        this.autoWarnOpen = !this.autoWarnOpen;
        this.renderAutoApply();
      });
      this.autoWarnEl.id = `${this.id}-auto-warning`;
      this.autoWarnEl.setText(t("ui.map_chat_auto_apply_warning"));
      this.autoExplainEl = this.autoApplyEl.createDiv({ cls: "vam-map-chat-settings-explain" });
    }
    this.autoExplainEl?.empty();
    for (const [lead, text] of [
      ["ui.map_chat_auto_apply_off_lead", "ui.map_chat_auto_apply_off_explain"],
      ["ui.map_chat_auto_apply_on_lead", "ui.map_chat_auto_apply_on_explain"]
    ] as const) {
      const line = this.autoExplainEl?.createDiv();
      line?.createEl("b", { text: t(lead) });
      line?.createSpan({ text: t(text) });
    }
    const on = !!this.host.autoApply?.();
    for (const [button, pressed] of [
      [this.autoApplyButtons.off, !on],
      [this.autoApplyButtons.on, on]
    ] as const) {
      button.setAttr("aria-pressed", String(pressed));
      button.toggleClass("is-active", pressed);
    }
    if (!on) this.autoWarnOpen = false;
    if (this.autoNoteEl) this.autoNoteEl.hidden = !on;
    if (this.autoMoreEl) {
      this.autoMoreEl.hidden = !on;
      this.autoMoreEl.setText(t(this.autoWarnOpen ? "ui.map_chat_auto_apply_less" : "ui.map_chat_auto_apply_more"));
      this.autoMoreEl.setAttr("aria-expanded", String(this.autoWarnOpen));
    }
    this.autoWarnEl.hidden = !on || !this.autoWarnOpen;
    this.renderFlow();
    this.renderFindImages();
  }
  /** "Find images: On/Off" status line with a link to the plugin setting that decides it (on the opening screen and in a conversation). */
  private renderFindImages(): void {
    if (!this.built) return;
    const shown = !!this.host.findImages && !!this.host.openFindImagesSettings;
    this.findImagesEl.hidden = !shown;
    this.findImagesSepEl.hidden = !shown || this.autoApplyEl.hidden;
    if (!shown) return;
    if (!this.findImagesParts) {
      const status = this.findImagesEl.createSpan({ cls: "vam-map-chat-find-images-label" });
      const link = this.findImagesEl.createEl("button", {
        cls: "vam-map-chat-find-images-link",
        attr: { type: "button" }
      });
      link.addEventListener("click", () => this.host.openFindImagesSettings?.());
      this.findImagesParts = { status, link };
    }
    const { status, link } = this.findImagesParts;
    status.setText(
      t(this.host.findImages?.() ? "ui.map_chat_find_images_status_on" : "ui.map_chat_find_images_status_off")
    );
    link.setText(t("ui.map_chat_find_images_open_settings"));
  }
  /**
   * The whole-flow block: one line (steps done or the step in work with its name, the round, a thin bar like the research bar)
   * that opens the AI calls and one line per step. Names are plain text. Shown only while the switch is on and the instruction has two steps or more.
   */
  private renderFlow(): void {
    if (!this.built) return;
    const flow = this.flow;
    const shown = !!flow && flow.steps.length >= 2 && !!this.host.autoApply?.();
    this.flowEl.hidden = !shown;
    this.flowEl.empty();
    this.flowHeadEl = null;
    if (!flow || !shown) return;
    const total = flow.steps.length;
    const done = flow.steps.filter(step => step.status === "done").length;
    const currentIndex = Math.max(
      0,
      flow.steps.findIndex(step => step.status !== "done")
    );
    // One line by default: a button with the step in work (or done), the round and the bar; it opens the AI calls and the steps.
    const head = this.flowEl.createEl("button", {
      cls: "vam-map-chat-flow-head",
      attr: { type: "button", "aria-expanded": String(this.flowOpen), "aria-controls": `${this.id}-flow-steps` }
    });
    this.flowHeadEl = head;
    head.addEventListener("click", () => {
      this.flowOpen = !this.flowOpen;
      this.renderFlow();
    });
    head.createSpan({
      cls: "vam-map-chat-flow-caret",
      text: this.flowOpen ? "▾" : "▸",
      attr: { "aria-hidden": "true" }
    });
    head.createEl("b", { text: t("ui.map_chat_flow_label") });
    head.createSpan({
      cls: "vam-map-chat-flow-now",
      text:
        done === total
          ? t("ui.map_chat_flow_done_0_1_2", done, total, flow.round)
          : t("ui.map_chat_flow_step_0_1_2_3", currentIndex + 1, total, flow.round, flow.steps[currentIndex].name)
    });
    const track = head.createSpan({
      cls: "vam-research-progress-track",
      attr: {
        role: "progressbar",
        "aria-valuemin": "0",
        "aria-valuemax": String(total),
        "aria-valuenow": String(done),
        "aria-valuetext": t("ui.map_chat_flow_value_0_1", done, total)
      }
    });
    track.createSpan({ cls: "vam-research-progress-fill" }).style.width = `${(done / total) * 100}%`;
    const calls = this.flowEl.createDiv({ text: t("ui.map_chat_flow_calls_0_1", flow.calls, flow.maxCalls) });
    calls.hidden = !this.flowOpen;
    const list = this.flowEl.createEl("ul", { cls: "vam-map-chat-flow-steps", attr: { id: `${this.id}-flow-steps` } });
    list.hidden = !this.flowOpen;
    flow.steps.forEach((step, index) => {
      const item = list.createEl("li", { cls: `vam-map-chat-flow-step is-${step.status}` });
      item.createSpan({
        cls: "vam-map-chat-flow-icon",
        text: step.status === "done" ? "✓" : step.status === "current" ? "●" : "○",
        attr: { role: "img", "aria-label": t(`ui.map_chat_flow_status_${step.status}`) }
      });
      item.createSpan({ text: `${index + 1}. ${step.name}` });
    });
  }

  /** The separator of an automatic round: an auto-apply chain counts AI calls (its limit is calls), the plain one counts rounds of 8. */
  private autoRoundLabel(info: { round: number; maxRounds: number; calls?: number }): string {
    return info.calls === undefined
      ? t("ui.map_chat_auto_round_0_1", info.round, info.maxRounds)
      : t("ui.map_chat_auto_round_calls_0_1_2", info.round, info.calls, mapChatAutoMaxCalls());
  }

  /** "Before AI edits the picture" [Show me first | Apply directly]: only while a picture is chosen. */
  private renderImageMode(): void {
    if (!this.built) return;
    const shown = !!this.host.image?.() && !!this.host.setImageMode;
    this.imageModeEl.hidden = !shown;
    if (!shown) return;
    if (!this.imageModeButtons) {
      this.imageModeEl.createSpan({ cls: "vam-map-chat-image-mode-label", text: t("ui.map_chat_image_mode_label") });
      const group = this.imageModeEl.createSpan({
        cls: "vam-map-chat-image-mode-group",
        attr: { role: "group", "aria-label": t("ui.map_chat_image_mode_label") }
      });
      const make = (mode: "preview" | "direct"): HTMLButtonElement => {
        const button = group.createEl("button", {
          cls: "vam-map-chat-image-mode-button",
          text: t(`ui.map_chat_image_mode_${mode}`),
          attr: { type: "button", "aria-pressed": "false" }
        });
        button.addEventListener("click", () => {
          if ((this.host.imageMode?.() ?? "preview") === mode) return;
          this.host.setImageMode?.(mode);
          this.renderImageMode();
        });
        return button;
      };
      this.imageModeButtons = { preview: make("preview"), direct: make("direct") };
    }
    const current = this.host.imageMode?.() ?? "preview";
    for (const mode of ["preview", "direct"] as const) {
      const button = this.imageModeButtons[mode];
      button.setAttr("aria-pressed", String(mode === current));
      button.toggleClass("is-active", mode === current);
    }
  }

  /** The reply that was just finished carries a comparison table (P4.5): shown under it, read only. Nothing is written. */
  attachComparison(comparison: MapChatComparison, anchor?: { path: string; id: string | undefined }): void {
    const last = this.messages.at(-1);
    if (!last || last.role !== "assistant") return;
    last.comparison = comparison;
    if (anchor && this.host.saveComparison) last.comparisonSave = { anchor, state: "idle" };
    this.renderLog();
  }

  /** The turn that was just finished sent a picture and/or wrote an undo step: its row says so. */
  markTurn(extra: { seenImage?: { note: string }; replyUndo?: { token: object } }): void {
    const last = this.messages.at(-1);
    if (!last || last.role !== "assistant") return;
    if (extra.seenImage) last.seenImage = { note: extra.seenImage.note };
    if (extra.replyUndo) last.replyUndo = { token: extra.replyUndo.token };
    this.renderLog();
  }

  /** The undo step of a reply moved (undone, redone, buried): its button follows. */
  refreshReplyUndo(): void {
    if (!this.built) return;
    for (const message of this.messages) {
      const button = message.replyUndo
        ? this.rows.get(message)?.row.querySelector<HTMLButtonElement>(".vam-map-chat-undo-reply")
        : null;
      if (button && message.replyUndo)
        button.disabled = this.host.replyUndoState?.(message.replyUndo.token) === "undone";
    }
  }

  private renderChips(): void {
    if (!this.built) return;
    this.chipsEl.empty();
    this.moreEl = null;
    const dragged = new Set(this.chips.filter(chip => chip.kind === "topic").map(chip => (chip as { id: string }).id));
    const picture = this.host.image?.() ?? null;
    if (picture) {
      // The note is the user's or the AI's text: only setText ever shows it. No ×: the chip follows the selection on the canvas.
      const name = picture.note.trim() || picture.name;
      const chip = this.chipsEl.createDiv({ cls: "vam-map-chat-chip is-auto is-image" });
      const pin = chip.createSpan("vam-map-chat-chip-icon");
      pin.setAttr("aria-hidden", "true");
      setIcon(pin, "map-pin");
      chip.createSpan({
        cls: "vam-map-chat-chip-label",
        text: t(
          picture.kind === "annotated" ? "ui.map_chat_ref_image_annotated_0" : "ui.map_chat_ref_image_plain_0",
          clip(picture.kind === "annotated" ? name : picture.name)
        )
      });
      // Only an annotated picture goes along; an ordinary one is never sent, nor one the model cannot read (the notice says so).
      if (picture.kind === "annotated" && !this.imageNotice())
        chip.createSpan({ cls: "vam-map-chat-chip-sent", text: t("ui.map_chat_image_sent") });
    }
    const unreadable = this.imageNotice();
    if (unreadable)
      this.chipsEl.createEl("p", { cls: "vam-map-chat-image-notice", text: unreadable, attr: { role: "status" } });
    this.sendEl.disabled = !!unreadable;
    this.sendEl.toggleClass("is-disabled", !!unreadable);
    // One list, in the original order: selected cards (by id, never by title), the note, then what was dragged in.
    const items: Array<{ full: string; draw: (parent: HTMLElement) => void }> = [];
    const selectedIds = this.host.selectedIds();
    for (const id of new Set(selectedIds)) {
      if (dragged.has(id)) continue;
      const title = this.host.topicTitle(id);
      if (title === null) continue;
      items.push({
        full: title,
        draw: parent => {
          const chip = parent.createDiv({ cls: "vam-map-chat-chip is-auto", attr: { "data-topic-id": id } });
          // The chip says the card's title; "Selected:" stays in the accessible name of its remove key.
          const label = t("ui.map_chat_ref_selected_0", clip(title));
          chip.createSpan({ cls: "vam-map-chat-chip-label", text: clip(title), attr: { title } });
          const host = this.host;
          if (!host.deselectTopic) return;
          const remove = chip.createEl("button", {
            cls: "vam-map-chat-selected-remove",
            text: "×",
            attr: { "aria-label": t("ui.map_chat_remove_ref_0", label), type: "button" }
          });
          remove.addEventListener("click", () => {
            const at = this.removeButtons().indexOf(remove);
            host.deselectTopic?.(id);
            this.renderChips();
            this.refocusRemove(at);
          });
        }
      });
    }
    if (this.noteChip) {
      const note = this.noteChip;
      items.push({
        full: baseName(note),
        draw: parent => {
          const label = t("ui.map_chat_ref_note_0", clip(baseName(note)));
          const chip = parent.createDiv({ cls: "vam-map-chat-chip is-note" });
          chip.createSpan({ cls: "vam-map-chat-chip-label", text: label, attr: { title: baseName(note) } });
          const remove = chip.createEl("button", {
            cls: "vam-map-chat-note-remove",
            text: "×",
            attr: { "aria-label": t("ui.map_chat_remove_ref_0", label), type: "button" }
          });
          remove.addEventListener("click", () => {
            this.dismissedNote = note;
            this.refreshNote();
            this.inputEl.focus();
          });
        }
      });
    }
    for (const entry of this.chips) {
      // The full name for the tooltip and the "＋N" list: the card's title, the file's path, the dropped text.
      const full =
        entry.kind === "topic"
          ? (this.host.topicTitle(entry.id) ?? this.chipLabel(entry))
          : entry.kind === "file"
            ? entry.path
            : entry.text;
      items.push({
        full,
        draw: parent => {
          const label = this.chipLabel(entry);
          const chip = parent.createDiv({ cls: `vam-map-chat-chip is-${entry.kind}` });
          chip.createSpan({ cls: "vam-map-chat-chip-label", text: label, attr: { title: full } });
          const remove = chip.createEl("button", {
            cls: "vam-map-chat-chip-remove",
            text: "×",
            attr: { "aria-label": t("ui.map_chat_remove_ref_0", label), type: "button" }
          });
          // A card that is attached and also selected is one chip; its × ends both paths. It stays away until the selection changes or the card is attached again.
          remove.addEventListener("click", () => {
            if (entry.kind === "topic" && selectedIds.includes(entry.id)) this.host.deselectTopic?.(entry.id);
            this.removeChip(entry);
          });
        }
      });
    }
    this.hasContext = !!picture || items.length > 0;
    if (items.length <= CHIPS_SHOWN) this.refsExpanded = false;
    for (const item of items.slice(0, CHIPS_SHOWN)) item.draw(this.chipsEl);
    if (items.length > CHIPS_SHOWN) {
      const rest = items.slice(CHIPS_SHOWN);
      const more = (this.moreEl = this.chipsEl.createEl("button", {
        cls: "vam-map-chat-chips-more",
        text: t("ui.map_chat_refs_more_0", String(rest.length)),
        attr: {
          type: "button",
          "aria-expanded": String(this.refsExpanded),
          title: rest.map(item => item.full).join("、")
        }
      }));
      more.addEventListener("click", () => {
        this.refsExpanded = !this.refsExpanded;
        this.renderChips();
        this.moreEl?.focus();
      });
      if (this.refsExpanded) for (const item of rest) item.draw(this.chipsEl);
    }
    // No context, no row: the field alone, with the short ask.
    this.chipsEl.hidden = this.chipsEl.children.length === 0;
    this.renderPlaceholder();
  }
  private removeButtons(): HTMLElement[] {
    return Array.from<HTMLElement>(this.chipsEl.querySelectorAll("button")).filter(button => button !== this.moreEl);
  }
  /** A removed chip took the focus with it: the button now at its place, else the one before, else the field. */
  private refocusRemove(at: number): void {
    const buttons = this.removeButtons();
    const target = buttons[at] ?? buttons[at - 1];
    if (target) target.focus();
    else this.inputEl.focus();
  }

  /** The task a message answers; one that is in no task (an opening) is a task of its own. */
  private taskOf(message: MapChatMessage): TaskContext {
    return this.tasks.get(message) ?? { users: [], assistants: [message], retryOf: null, index: -1 };
  }
  private computeTasks(): void {
    this.tasks = new Map();
    const groups = groupTasks(
      this.messages.map(message => ({
        auto: message.auto === true,
        retry: message.autoRetry === true,
        seq: message.origin?.chain?.seq
      }))
    );
    this.taskTotal = groups.length;
    groups.forEach((group, index) => {
      const ctx: TaskContext = { users: [], assistants: [], retryOf: group.retryOf, index };
      for (let at = group.from; at < group.to; at += 2) {
        const answer = this.messages[at + 1];
        ctx.users.push(this.messages[at]);
        if (answer?.role === "assistant") {
          ctx.assistants.push(answer);
          this.tasks.set(answer, ctx);
        }
      }
    });
  }
  /** The part of a row's key that comes from its task: the last answer shows the whole task, so it follows every round of it. */
  private taskKey(message: MapChatMessage): string {
    if (message.role !== "assistant") return "";
    const ctx = this.taskOf(message);
    const last = ctx.assistants.at(-1) === message;
    const words = [
      t("ui.map_chat_task_done"),
      t("ui.map_chat_task_partial"),
      t("ui.map_chat_task_failed"),
      t("ui.map_chat_task_stopped"),
      t("ui.map_chat_task_steps_now"),
      t("ui.map_chat_task_model_plan"),
      t("ui.map_chat_task_records"),
      t("ui.map_chat_task_rounds"),
      t("ui.map_chat_task_retry_of"),
      t("ui.map_chat_auto_round_0_1", "", ""),
      t("ui.map_chat_role_auto"),
      t("ui.map_chat_chain_left_0", ""),
      t("ui.map_chat_chain_partial_0_1", "", ""),
      t("ui.map_chat_task_batch_running"),
      t("ui.map_chat_task_batch_progress_0_1", "", ""),
      t("ui.map_chat_task_batch_items"),
      t("ui.map_chat_task_batch_item_done"),
      t("ui.map_chat_task_batch_item_failed"),
      t("ui.map_chat_task_batch_item_running"),
      t("ui.map_chat_task_batch_item_not_run"),
      t("ui.map_chat_task_auto_retry"),
      t("ui.map_chat_count_failed_0", "")
    ];
    if (!last) return `task:m:${ctx.users.length}`;
    const batch = this.taskBatch(ctx);
    const rounds = ctx.users.map(user => {
      const info = user.auto ? user.autoInfo : undefined;
      if (user.autoRetry) return "retry";
      return user.auto
        ? `${info?.round ?? ""}:${info?.maxRounds ?? ""}:${info?.remaining ?? ""}:${info?.partial ? `${info.partial.failed}/${info.partial.succeeded}` : ""}:${info?.calls ?? ""}:${info?.applied ?? ""}`
        : "-";
    });
    const members = ctx.assistants.map(
      answer =>
        `${answer.lines
          .map(settledLine)
          .map(line => `${line.status}:${line.text}`)
          .join(
            "\n"
          )}|${JSON.stringify(answer.lines.map(line => line.basis ?? null))}|${answer.plan ? `${answer.plan.state}:${answer.plan.stale ? 1 : 0}` : ""}|${answer.replyUndo ? 1 : 0}`
    );
    const running = this.stage && this.stageMessage() === message;
    const flow = this.flow && ctx.index === this.taskTotal - 1 ? JSON.stringify(this.flow) : "";
    return [
      "task:L",
      ctx.retryOf ?? "",
      rounds.join(","),
      batch ? `${batch.phase}|${batch.items.map(item => `${item.status}:${item.title}`).join(",")}` : "",
      members.join("\u0002"),
      message.recordsOpen ? "ro" : "",
      running && message.linesOpen ? `sk:${this.stage?.trail.join(",")}` : "",
      flow,
      this.host.autoApply?.() ? "aa" : "",
      words.join("|")
    ].join("\u0003");
  }

  /** Everything a message row shows; the row is rebuilt only when this changes. */
  private rowKey(message: MapChatMessage): string {
    const asked = this.messages[this.messages.indexOf(message) - 1];
    return [
      message.role,
      this.taskKey(message),
      message.stale ? "x" : "",
      t("ui.map_chat_record_stale"),
      t("ui.map_chat_record_stale_short"),
      message.error ? "e" : "",
      (message.images ?? []).map(block => `${block.state}:${block.looking ? 1 : 0}:${block.code ?? ""}`).join(","),
      message.technical ?? "",
      t("ui.technical_details"),
      t("ui.copy_technical_details"),
      message.streaming ? "s" : "",
      // Only whether the stage line is there (its words and seconds change in place, never the row).
      this.stageMessage() === message ? "p" : "",
      this.canRetry(message, asked) ? "r" : "",
      message.linesOpen ? "o" : "",
      message.seenImage ? `seen:${message.seenImage.note}` : "",
      message.replyUndo ? "undo" : "",
      message.stopped ? "stp" : "",
      message.comparison
        ? `cmp:${JSON.stringify(message.comparison)}:${t("ui.map_chat_comparison_title")}:${t("ui.map_chat_comparison_unknown")}:${this.comparisonTitles(message.comparison)}`
        : "",
      message.comparisonSave
        ? `cmpsave:${message.comparisonSave.state}:${message.comparisonSave.reason ?? ""}:${this.comparisonBlock(message) ?? ""}:${t("ui.map_chat_comparison_save")}:${t("ui.map_chat_comparison_saved")}:${t("ui.map_chat_comparison_saving")}`
        : "",
      message.bookOffer ? `book:${t("ui.map_chat_book_offer")}` : "",
      message.bookAsk && this.bookAskTurn?.assistant === message ? `ask:${message.bookAsk.minutes}` : "",
      this.chainWaitingState && this.messages.at(-1) === message
        ? `wait:${this.chainWaitingState.kinds.join(",")}:${this.chainWaitingLeft}:${this.waitWord(this.chainWaitingState)}`
        : "",
      message.chainNote ? `chain:${message.chainNote.reason}:${message.chainNote.text}` : "",
      message.batch
        ? `batch:${message.batch.topics.length}:${message.batch.succeeded.length}:${message.batch.failed.length}:${message.batch.ended ? 1 : 0}:${message.batch.running ? 1 : 0}:${message.batch.restored ? 1 : 0}:${message.batch.topics.map(topic => topic.id).join(",")}:${this.host.rerunBatch ? 1 : 0}`
        : "",
      this.resumeShown(message)
        ? `resume:${message.resume!.round}:${message.resume!.maxRounds}:${message.resume!.reason ?? ""}:${message.resume!.remaining}:${this.working ? 1 : 0}:${this.host.resumeChain ? 1 : 0}`
        : "",
      t("ui.map_chat_chain_interrupted_0_1", "", ""),
      t("ui.map_chat_chain_resume_0", ""),
      t("ui.map_chat_batch_left_0", ""),
      t("ui.map_chat_batch_more_0", 0),
      t("ui.map_chat_batch_rerun_0", 0),
      t("ui.map_chat_batch_running_0", 0),
      t("ui.map_chat_batch_stopped_0_1_2", 0, 0, 0),
      (message.unread ?? []).map(item => `${item.oversize ? "o" : "d"}:${item.title}`).join("\n"),
      JSON.stringify(message.lines.map(line => line.basis ?? null)),
      message.replyBasis ? `rb:${message.replyBasis.notes}:${message.replyBasis.research ? 1 : 0}` : "",
      t("ui.map_chat_reply_basis_inference"),
      t("ui.map_chat_basis_title_only"),
      t("ui.map_chat_chain_wait_tail"),
      t("ui.map_chat_seen_image_0", ""),
      t("ui.map_chat_undo_reply"),
      (message.steers ?? []).map(steer => `${steer.state}:${steer.text}`).join("\n"),
      t("ui.map_chat_steer_tag_live"),
      t("ui.map_chat_steer_tag_queued"),
      t("ui.map_chat_retry"),
      t("ui.map_chat_lines_hide"),
      t("ui.map_chat_details_show"),
      t("ui.map_chat_plan_summary_0", ""),
      t("ui.map_chat_plan_title"),
      t("ui.map_chat_plan_title_applied"),
      t("ui.map_chat_plan_title_cancelled"),
      t("ui.map_chat_role_you"),
      message.role === "assistant" ? (message.modelLabel ?? "") : "",
      t("ui.map_chat_role_ai"),
      t("ui.map_chat_overflow_note"),
      t("ui.map_chat_images_source"),
      message.lines
        .map(settledLine)
        .map(line => `${line.status}:${line.text}`)
        .join("\n"),
      message.plan
        ? `plan:${message.plan.stale ? "stale:" : ""}${message.plan.state}:${message.plan.aiWork ? "ai:" : ""}${message.plan.openGroups ? "open:" : ""}${message.plan.items.length}:${message.plan.estimate}:${message.plan.groups?.map(group => `${group.label}${group.danger ? "!" : ""}`).join("|") ?? ""}`
        : "",
      // Whether Apply is greyed (and why) is part of the row, so redrawing after a presentation or a map switch follows it.
      message.plan?.state === "pending" && !message.plan.noApply ? `blocked:${message.plan.blocked?.() ?? ""}` : "",
      message.plan?.state === "pending"
        ? (message.plan.suggestions ?? []).map(row => `${row.state}:${row.blocked() ?? ""}`).join("|")
        : "",
      message.choices
        ? `choices:${message.choices.stale ? "stale:" : ""}${message.choices.picked}:${message.choices.options.map(o => o.label).join("|")}`
        : "",
      (message.images ?? [])
        .map(
          block =>
            `images:${block.stale ? "stale:" : ""}${block.state}:${block.running ? 1 : 0}:${block.nodeTitle}:${block.reason ?? ""}:${block.items
              .map(item => [item.candidate.url, item.inserted ?? ""].join("~"))
              .join(",")}`
        )
        .join(";"),
      message.text
    ].join("\u0001");
  }
  private batchTitle(summary: ChatBatchSummary): string {
    const left = summary.pending.length;
    if (summary.interrupted) return t("ui.map_chat_batch_interrupted_0_1_2", summary.done, summary.total, left);
    if (!summary.failed) return t("ui.map_chat_batch_stopped_0_1_2", summary.done, summary.total, left);
    return summary.notRun
      ? t("ui.map_chat_batch_stopped_failed_0_1_2_3", summary.done, summary.total, summary.failed, summary.notRun)
      : t("ui.map_chat_batch_finished_failed_0_1_2", summary.done, summary.total, summary.failed);
  }
  /** What a batch that stopped, failed in part or was cut by a reload says, and the one button that runs the rest again. Titles are untrusted text. */
  private buildBatch(row: HTMLElement, message: MapChatMessage, batch: NonNullable<MapChatMessage["batch"]>): void {
    const summary = summarizeChatBatch(batch, batch.restored === true);
    if (!summary || !(batch.ended || summary.interrupted || batch.running)) return;
    const box = row.createDiv({ cls: "vam-map-chat-batch", attr: { role: "status", tabindex: "-1" } });
    box.createDiv({ cls: "vam-map-chat-batch-title", text: this.batchTitle(summary) });
    const shown = summary.pending.slice(0, 5);
    const left = box.createDiv("vam-map-chat-batch-left");
    left.createSpan({ text: t("ui.map_chat_batch_left_0", shown.map(topic => `「${topic.title}」`).join("")) });
    if (summary.pending.length > shown.length)
      left.createSpan({
        cls: "vam-map-chat-batch-more",
        text: t("ui.map_chat_batch_more_0", summary.pending.length - shown.length)
      });
    const run = box.createEl("button", {
      cls: "vam-map-chat-batch-rerun",
      text: batch.running
        ? t("ui.map_chat_batch_running_0", summary.pending.length)
        : t("ui.map_chat_batch_rerun_0", summary.pending.length),
      attr: { type: "button" }
    });
    run.disabled = batch.running === true;
    if (!this.host.rerunBatch) this.makeInert(run);
    else run.addEventListener("click", () => this.host.rerunBatch?.(message));
  }
  /** A batch the chat started that was cut or is running shows its own box first; the resume box waits for it. */
  private resumeShown(message: MapChatMessage): boolean {
    if (!message.resume) return false;
    const batch = message.batch;
    return !(batch && ((batch.restored && !batch.ended) || batch.running));
  }
  /** What an interrupted chain says and the one button that goes on with the next round. */
  private buildResume(
    row: HTMLElement,
    message: MapChatMessage,
    point: MapChatResumePoint,
    actions: HTMLElement
  ): void {
    const box = row.createDiv({
      cls: "vam-map-chat-batch vam-map-chat-resume",
      attr: { role: "status", tabindex: "-1" }
    });
    if (point.reason === null)
      box.createDiv({
        cls: "vam-map-chat-batch-title",
        text: t("ui.map_chat_chain_interrupted_0_1", point.stoppedRound, point.maxRounds)
      });
    if (point.remaining.trim())
      box.createDiv({ cls: "vam-map-chat-batch-left", text: t("ui.map_chat_chain_left_0", point.remaining) });
    const run = actions.createEl("button", {
      cls: "vam-map-chat-batch-rerun vam-map-chat-resume-run",
      text: t("ui.map_chat_chain_resume_0", point.round),
      attr: { type: "button" }
    });
    run.disabled = this.working;
    if (!this.host.resumeChain) this.makeInert(run);
    else run.addEventListener("click", () => this.handOffFocus(() => this.host.resumeChain?.(message)));
  }
  private canRetry(message: MapChatMessage, asked: MapChatMessage | undefined): boolean {
    return (
      message.role === "assistant" &&
      (!!message.error || retryableCheck(message)) &&
      !message.streaming &&
      !!asked?.origin &&
      !!this.host.retry
    );
  }
  private renderLog(forceEnd = false): void {
    if (!this.built) return;
    this.cancelFrame();
    const stick = forceEnd || this.atEnd();
    // Rows of messages that have not changed are kept as they are (no parsing, no new elements); only the rest is built.
    this.computeTasks();
    const logged = this.loggedMessages();
    const keys = logged.map(message => this.rowKey(message));
    const kept = new Set<HTMLElement>();
    logged.forEach((message, index) => {
      const entry = this.rows.get(message);
      if (entry && entry.key === keys[index]) kept.add(entry.row);
    });
    for (const child of Array.from(this.logEl.children)) if (!kept.has(child as HTMLElement)) child.remove();
    this.messageEls = [];
    this.bodyEls = [];
    logged.forEach((message, index) => {
      let entry = this.rows.get(message);
      if (!entry || entry.key !== keys[index]) {
        entry = { ...this.buildRow(message), key: keys[index] };
        this.rows.set(message, entry);
      }
      const at = this.logEl.children[index];
      if (at !== entry.row) this.logEl.insertBefore(entry.row, at ?? null);
      if (entry.more) entry.more.disabled = this.working;
      this.messageEls.push(entry.row);
      this.bodyEls.push(entry.body);
    });
    this.renderGuide();
    this.refreshSave();
    if (stick) this.scrollToEnd();
  }

  private buildRow(message: MapChatMessage): {
    row: HTMLElement;
    body: HTMLElement;
    more: HTMLButtonElement | null;
  } {
    const row = this.logEl.createDiv({
      cls: `vam-map-chat-msg is-${message.role}${message.error ? " is-error" : ""}`
    });
    row.createSpan({
      cls: "vam-map-chat-role",
      text: message.role === "user" ? t("ui.map_chat_role_you") : message.modelLabel || t("ui.map_chat_role_ai")
    });
    const markdown = message.role === "assistant" && !message.error;
    const body = row.createDiv({ cls: `vam-map-chat-text${markdown ? " is-markdown" : ""}` });
    if (markdown) renderChatMarkdown(body, message.text, t("ui.map_chat_overflow_note"));
    else body.setText(message.text);
    if (message.replyBasis) this.buildReplyBasis(row, message.replyBasis);
    for (const steer of message.steers ?? []) this.buildSteer(row, steer);
    if (message.error && message.technical) this.buildTechnical(row, message.technical);
    // One line per task: the running stage, then what the task came to. It sits on the last answer of the task.
    const task = this.taskOf(message);
    const undoPlaced = task.assistants.at(-1) === message ? this.buildTaskLine(row, message, task) : false;
    // Research that failed in part is a warning, not a record: it stays in the conversation, per round, under the line.
    if (task.assistants.at(-1) === message)
      for (const user of task.users)
        if (user.auto && user.autoInfo?.partial)
          row.createDiv({
            cls: "vam-map-chat-auto-note",
            text: t("ui.map_chat_chain_partial_0_1", user.autoInfo.partial.failed, user.autoInfo.partial.succeeded)
          });
    // An applied plan has no card of its own: its content is in the record of the task.
    const applied = message.plan && message.plan.state === "applied" && !message.plan.stale ? message.plan : null;
    if (message.plan && !applied) this.buildPlan(row, message.plan, message);
    if (message.choices) this.buildChoices(row, message.choices);
    this.buildOutcome(row, message);
    this.buildBasis(row, message);
    if (message.images?.length) this.buildImages(row, message.images);
    if (message.comparison) this.buildComparison(row, message.comparison, message);
    if (this.chainWaitingState && this.messages.at(-1) === message) this.buildChainWait(row);
    if (message.seenImage) {
      // The words stay one plain-text element; the eye sits beside it.
      const line = row.createDiv("vam-map-chat-seen-row");
      const eye = line.createSpan("vam-map-chat-seen-icon");
      eye.setAttr("aria-hidden", "true");
      setIcon(eye, "eye");
      line.createDiv({
        cls: "vam-map-chat-seen",
        text: t("ui.map_chat_seen_image_0", clip(message.seenImage.note, 80))
      });
    }
    if (message.chainNote)
      row.createDiv({ cls: `vam-map-chat-chain-note is-${message.chainNote.reason}`, text: message.chainNote.text });
    if (message.batch) this.buildBatch(row, message, message.batch);
    // One flat action row (resume, retry, undo) lives in the message's own box; no box inside a box.
    const asked = this.messages[this.messages.indexOf(message) - 1];
    const retryable = this.canRetry(message, asked);
    const resumable = this.resumeShown(message) && !!message.resume;
    const undoable = !!message.replyUndo && !undoPlaced;
    const actions = resumable || undoable || retryable ? row.createDiv({ cls: "vam-map-chat-actions" }) : null;
    if (resumable && message.resume && actions) {
      this.buildResume(row, message, message.resume, actions);
      row.appendChild(actions);
    }
    if (undoable && message.replyUndo && actions) this.buildReplyUndo(actions, message.replyUndo.token);
    if (message.bookAsk && this.bookAskTurn?.assistant === message) {
      const turn = this.bookAskTurn;
      this.bookAskUi = renderBookAsk(row, message.bookAsk.minutes, answer => this.submitBookAsk(turn, answer));
      this.bookAskUi.setBusy(this.working);
    }
    if (message.bookOffer) {
      const book = row.createEl("button", {
        cls: "mod-cta vam-map-chat-book-offer",
        text: t("ui.map_chat_book_offer"),
        attr: { type: "button" }
      });
      book.addEventListener("click", () =>
        this.host.startBook?.(this.bookAnswer ? askPrefill(this.bookAnswer) : undefined)
      );
    }
    // What the AI actually did comes straight after what it said; the buttons that act on the answer come last.
    let more: HTMLButtonElement | null = null;
    if (retryable && asked?.origin && actions) {
      const origin = asked.origin;
      more = actions.createEl("button", {
        cls: "vam-map-chat-retry",
        text: t("ui.map_chat_retry"),
        attr: { type: "button" }
      });
      more.disabled = this.working;
      if (message.stale) this.makeInert(more);
      else
        more.addEventListener("click", () => {
          if (!this.working) this.handOffFocus(() => this.host.retry?.(origin));
        });
    }
    return { row, body, more };
  }

  /**
   * The line under an answer: the notes and research the program gave the round to read, then "inference" (what the answer adds
   * beyond them, or all of it when nothing was read). The model's own claims of reading are never shown here.
   */
  private buildReplyBasis(row: HTMLElement, basis: ReplyBasis): void {
    const line = row.createDiv({ cls: "vam-map-chat-reply-basis" });
    const tag = (cls: string, text: string): void =>
      void line.createSpan({ cls: `vam-map-chat-reply-basis-tag ${cls}`, text });
    if (basis.notes)
      tag(
        "is-read",
        basis.notes === 1 ? t("ui.map_chat_reply_basis_note_one") : t("ui.map_chat_reply_basis_notes_0", basis.notes)
      );
    if (basis.research) tag("is-read", t("ui.map_chat_reply_basis_research"));
    tag("is-inference", t("ui.map_chat_reply_basis_inference"));
  }

  /**
   * What the results were built from, gathered under them (so a folded list still shows it) and then the research notes the round
   * left unread. Plain text only (titles are untrusted); "read", never "checked". The program decides it, not the model.
   */
  private buildBasis(row: HTMLElement, message: MapChatMessage): void {
    // The basis is in the record of the task; a note the AI could not read is an exception and always shows here:
    // the unread research notes, and a card built from its title only.
    const all = summarizeBasis(message.lines.flatMap(line => (line.basis ? [line.basis] : [])));
    const entries = all.filter(entry => entry.kind === "outline_only");
    const unread = message.unread ?? [];
    if (!entries.length && !unread.length) return;
    const box = row.createDiv({ cls: "vam-map-chat-basis" });
    for (const entry of entries) this.buildBasisEntry(box.createDiv("vam-map-chat-basis-line"), entry);
    for (const item of unread)
      box.createDiv({
        cls: "vam-map-chat-basis-line is-unread",
        text: t(
          item.oversize ? "ui.map_chat_research_oversize_0" : "ui.map_chat_research_deferred_0",
          clip(item.title, 60)
        )
      });
  }
  private buildBasisEntry(line: HTMLElement, entry: BasisSummaryEntry): void {
    const quoted = (titles: string[]): string =>
      titles.map(title => t("ui.map_chat_basis_quote_0", title)).join(t("ui.map_chat_basis_title_separator"));
    if (entry.kind === "outline_only") {
      // Said in words and in bold, never by colour: no note of this one was read.
      if (entry.type === "cards") {
        line.createEl("strong", { text: t("ui.map_chat_basis_title_only_0", entry.count) });
        line.createSpan({ text: t("ui.map_chat_basis_title_only_hint") });
      } else {
        line.createEl("strong", { text: t("ui.map_chat_basis_title_only") });
        if (entry.existingChildren > 0)
          line.createSpan({ text: t("ui.map_chat_basis_children_0", entry.existingChildren) });
      }
      return;
    }
    if (entry.type === "cards")
      line.setText(
        t(
          entry.kind === "research" ? "ui.map_chat_basis_research_0_1" : "ui.map_chat_basis_note_0_1",
          quoted(entry.titles),
          entry.count
        )
      );
    else
      line.setText(
        entry.existingChildren > 0
          ? t("ui.map_chat_basis_expand_0_1", quoted(entry.titles), entry.existingChildren)
          : t("ui.map_chat_basis_expand_0", quoted(entry.titles))
      );
  }

  /** The waiting row of a continuation: how far the research and expansions are, the time (hidden from readers), and what is left. */
  private buildChainWait(row: HTMLElement): void {
    const box = row.createDiv({ cls: "vam-map-chat-chain-wait", attr: { role: "status" } });
    const line = box.createDiv("vam-map-chat-chain-wait-line");
    const label = line.createSpan({ cls: "vam-map-chat-chain-wait-label" });
    const elapsed = line.createSpan({ cls: "vam-map-chat-chain-wait-elapsed" });
    elapsed.setAttr("aria-hidden", "true");
    line.createSpan({
      cls: "vam-map-chat-chain-wait-tail",
      text: t("ui.map_chat_stage_elapsed_0", t("ui.map_chat_chain_wait_tail"))
    });
    if (this.chainWaitingLeft.trim())
      box.createDiv({
        cls: "vam-map-chat-chain-wait-left",
        text: t("ui.map_chat_chain_left_0", this.chainWaitingLeft)
      });
    this.chainWaitingEls = { label, elapsed };
    this.paintWait();
  }

  /** "Undo this reply" under an "apply directly" reply. Nothing of it is saved with the conversation. */
  private buildReplyUndo(parent: HTMLElement, token: object): void {
    const button = parent.createEl("button", {
      cls: "vam-map-chat-undo-reply",
      text: t("ui.map_chat_undo_reply"),
      attr: { type: "button" }
    });
    button.disabled = this.host.replyUndoState?.(token) === "undone";
    button.addEventListener("click", () => {
      if (button.disabled || !this.host.undoReply) return;
      void this.host.undoReply(token).then(() => this.refreshReplyUndo());
    });
  }

  /**
   * A control of a restored conversation: it says it is no longer valid (aria-disabled, the stale class) and does nothing, with
   * mouse or keyboard. It stays reachable by Tab so its explanation can be read.
   */
  private makeInert(control: HTMLElement): void {
    control.setAttr("aria-disabled", "true");
    control.addClass("is-stale");
    control.setAttr("title", t("ui.map_chat_record_stale"));
    control.addEventListener("click", event => event.preventDefault());
    control.addEventListener("keydown", event => {
      if (event.key === "Enter" || event.key === " ") event.preventDefault();
    });
  }

  /** A follow-up under the question: its own small bubble, tagged in words (the tag is text, never colour alone). */
  private buildSteer(row: HTMLElement, steer: MapChatSteer): void {
    const bubble = row.createDiv({ cls: `vam-map-chat-steer is-${steer.state}` });
    bubble.createEl("small", {
      cls: "vam-map-chat-steer-tag",
      text: t(steer.state === "live" ? "ui.map_chat_steer_tag_live" : "ui.map_chat_steer_tag_queued")
    });
    bubble.createSpan({ cls: "vam-map-chat-steer-text", text: steer.text });
  }

  /** The raw error of a failed turn: folded away, selectable and copyable. */
  private buildTechnical(row: HTMLElement, raw: string): void {
    const more = row.createEl("details", { cls: "vam-map-chat-error-details" });
    more.createEl("summary", { text: t("ui.technical_details") });
    more.createEl("pre", { text: raw });
    const copy = more.createEl("button", { text: t("ui.copy_technical_details"), attr: { type: "button" } });
    copy.addEventListener("click", () => void navigator.clipboard?.writeText(raw));
  }

  /** A result the reader still has to look at: anything not done, and a picture line where some card got no picture. */
  private needsLook(line: MapChatLine): boolean {
    return line.status !== "done" || !!line.loud || !!line.imageGroup?.some(block => !placedImage(block));
  }
  /** The toggle of "View details": one per reply, for the plan card and the results alike. Focus follows the rebuilt button. */
  private buildDetailToggle(parent: HTMLElement, message: MapChatMessage, open: boolean): void {
    const toggle = parent.createEl("button", {
      cls: "vam-map-chat-lines-toggle",
      text: open ? t("ui.map_chat_lines_hide") : t("ui.map_chat_details_show"),
      attr: { type: "button", "aria-expanded": String(open) }
    });
    toggle.addEventListener("click", () => {
      message.linesOpen = !open;
      this.renderLog();
      // The row was rebuilt, and the button with it: the keyboard goes to its successor.
      this.rows.get(message)?.row.querySelector<HTMLElement>(".vam-map-chat-lines-toggle")?.focus();
    });
  }
  /** What the reader has to act on stays in the conversation, not behind the task's line: failed, skipped and missed lines, and the closing notes. */
  private buildOutcome(row: HTMLElement, message: MapChatMessage): void {
    // While a picture search runs its block shows the progress; the result line returns when every search has ended.
    const shownLines = message.lines.filter(line => !line.imageGroup?.some(block => block.state === "searching"));
    const { results, notes } = splitChatLines(shownLines.map(settledLine), chatNoteTexts());
    const loud = results.filter(line => this.needsLook(line));
    if (!loud.length && !notes.length) return;
    const list = row.createDiv({ cls: "vam-map-chat-lines" });
    for (const line of loud) this.buildResultLine(list, line);
    for (const note of notes) list.createDiv({ cls: "vam-map-chat-line is-note", text: note.text });
  }

  /**
   * The one line of a task, on its last answer, collapsed by default: the real phase while it runs ("Writing"), what it came to once
   * it is done. Open, it lists the steps that really happened (the stages passed, and the AI's own plan labelled as its own, never
   * as stages the program proved), with the full record and sources one level deeper. There is no N/M and no percentage: the
   * program has no finite list of stages. Anything the reader has to act on is built outside this line. Returns whether Undo was
   * put beside the line.
   */
  private buildTaskLine(row: HTMLElement, message: MapChatMessage, task: TaskContext): boolean {
    const running = !!this.stage && this.stageMessage() === message;
    const shown = task.assistants.flatMap(answer =>
      answer.lines.filter(line => !line.imageGroup?.some(block => block.state === "searching")).map(settledLine)
    );
    const { results } = splitChatLines(shown, chatNoteTexts());
    const folded = results.filter(line => !this.needsLook(line));
    const applied = task.assistants.flatMap(answer =>
      answer.plan && answer.plan.state === "applied" && !answer.plan.stale ? [answer.plan] : []
    );
    const basis = summarizeBasis(
      task.assistants.flatMap(answer => answer.lines.flatMap(line => (line.basis ? [line.basis] : [])))
    ).filter(entry => entry.kind !== "outline_only");
    const rounds = task.users.filter(user => user.auto);
    const retries = task.users.filter(user => user.autoRetry);
    const batch = this.taskBatch(task);
    const flow = this.shownFlow(task);
    const hasRecords =
      folded.length > 0 ||
      applied.length > 0 ||
      basis.length > 0 ||
      rounds.length > 0 ||
      retries.length > 0 ||
      !!batch ||
      task.retryOf !== null;
    const undo = message.replyUndo;
    if (!running && !hasRecords && !flow) {
      if (!undo) return false;
      this.buildReplyUndo(row.createDiv("vam-map-chat-lines-summary"), undo.token);
      return true;
    }
    const counts = countChatLines(shown, chatNoteTexts());
    const state: ProgressDisclosureState = running
      ? "running"
      : message.stopped
        ? "stopped"
        : batch
          ? batch.phase
          : retries.length && message.error
            ? "failed"
            : counts.failed
              ? counts.done
                ? "partial"
                : "failed"
              : "done";
    const open = message.linesOpen === true;
    const line = createProgressDisclosure(row, {
      id: `${this.id}-task-${task.index}`,
      open,
      state,
      boxCls: `vam-map-chat-task${running ? ` vam-map-chat-progress${message.text ? " is-compact" : ""}` : ""}`,
      buttonCls: "vam-map-chat-lines-toggle",
      onToggle: next => {
        message.linesOpen = next;
        this.renderLog();
        // The row was rebuilt, and the button with it: the keyboard goes to its successor.
        this.rows.get(message)?.row.querySelector<HTMLElement>(".vam-map-chat-lines-toggle")?.focus();
      }
    });
    line.head.addClass("vam-map-chat-lines-summary");
    if (running) {
      line.label.addClass("vam-map-chat-progress-stage");
      line.meta.addClass("vam-map-chat-progress-elapsed");
      line.meta.setAttr("aria-hidden", "true");
      this.stageEls = { box: line.box, label: line.label, elapsed: line.meta, slow: null };
      this.paintStage();
    } else if (batch) {
      // A research batch of the task: its own record says how far it is, not the AI's result lines.
      line.label.createSpan({
        text: t(
          batch.phase === "running"
            ? "ui.map_chat_task_batch_running"
            : state === "stopped"
              ? "ui.map_chat_task_stopped"
              : batch.phase === "done"
                ? "ui.map_chat_task_done"
                : batch.phase === "partial"
                  ? "ui.map_chat_task_partial"
                  : "ui.map_chat_task_failed"
        )
      });
      line.label.createSpan({ text: t("ui.map_chat_count_separator") });
      line.label.createSpan({
        cls: "vam-map-chat-lines-counts",
        text: t("ui.map_chat_task_batch_progress_0_1", batch.done, batch.total)
      });
      if (batch.failed) {
        line.label.createSpan({ text: t("ui.map_chat_count_separator") });
        line.label.createSpan({
          cls: "vam-map-chat-count-failed",
          text: t("ui.map_chat_count_failed_0", batch.failed)
        });
      }
    } else {
      line.label.createSpan({
        text: t(
          state === "done"
            ? "ui.map_chat_task_done"
            : state === "stopped"
              ? "ui.map_chat_task_stopped"
              : state === "partial"
                ? "ui.map_chat_task_partial"
                : "ui.map_chat_task_failed"
        )
      });
      const detail = folded.length
        ? { done: folded.length, skipped: 0, failed: 0 }
        : counts.done || counts.skipped || counts.failed
          ? counts
          : null;
      if (detail || applied.length) {
        line.label.createSpan({ text: t("ui.map_chat_count_separator") });
        if (detail) this.buildCounts(line.label.createSpan("vam-map-chat-lines-counts"), detail);
        else this.buildPlanSummary(line.label.createSpan("vam-map-chat-lines-counts"), applied[0]);
      }
    }
    if (undo && !running) this.buildReplyUndo(line.head, undo.token);
    if (!line.detail) return !!undo && !running;
    this.buildTaskDetail(line.detail, message, task, { running, flow, folded, applied, basis, rounds, retries, batch });
    return !!undo && !running;
  }
  /** The model's own steps (core/map-chat-progress) while an auto-apply flow of this task is on: only the last task has one. */
  /** The research batch a task started (the newest one), as the same record the batch box reads; null when it has none. */
  private taskBatch(task: TaskContext): TaskBatch | null {
    const batch = task.assistants.filter(answer => answer.batch).at(-1)?.batch;
    if (!batch || !batch.topics.length) return null;
    const succeeded = new Set(batch.succeeded);
    const failed = new Set(batch.failed.filter(id => !succeeded.has(id)));
    const inProgress = batch.running === true || (!batch.ended && !batch.restored);
    const items: TaskBatch["items"] = batch.topics.map(topic => ({
      title: topic.title,
      status: succeeded.has(topic.id) ? "done" : failed.has(topic.id) ? "failed" : inProgress ? "running" : "not_run"
    }));
    const done = items.filter(item => item.status === "done").length;
    const failedCount = items.filter(item => item.status === "failed").length;
    const phase: TaskBatch["phase"] = inProgress
      ? "running"
      : done === items.length
        ? "done"
        : done > 0
          ? "partial"
          : "failed";
    return { total: items.length, done, failed: failedCount, phase, items };
  }
  private shownFlow(task: TaskContext): MapChatFlow | null {
    const flow = this.flow;
    if (!flow || flow.steps.length < 2 || !this.host.autoApply?.() || task.index !== this.taskTotal - 1) return null;
    return flow;
  }
  private buildTaskDetail(
    detail: HTMLElement,
    message: MapChatMessage,
    task: TaskContext,
    data: {
      running: boolean;
      flow: MapChatFlow | null;
      folded: MapChatLine[];
      applied: MapChatPlanCard[];
      basis: BasisSummaryEntry[];
      rounds: MapChatMessage[];
      retries: MapChatMessage[];
      batch: TaskBatch | null;
    }
  ): void {
    const mark = (parent: HTMLElement, status: "done" | "current" | "todo"): void => {
      parent.createSpan({
        cls: "vam-map-chat-task-mark",
        text: stepMark(status),
        attr: { role: "img", "aria-label": t(`ui.map_chat_flow_status_${status}`) }
      });
    };
    let steps = 0;
    const stage = this.stage;
    // One step list: the AI's own steps when it has them (the runner's phases and the AI-call budget then sit in the record below).
    const phases = (parent: HTMLElement): void => {
      if (!data.running || !stage) return;
      const box = parent.createDiv("vam-map-chat-task-steps");
      box.createDiv({ cls: "vam-map-chat-task-heading", text: t("ui.map_chat_task_steps_now") });
      const list = box.createEl("ul", { cls: "vam-map-chat-task-list" });
      stage.trail.forEach((kind, index) => {
        const item = list.createEl("li", { cls: "vam-map-chat-task-step" });
        const current = index === stage.trail.length - 1;
        mark(item, current ? "current" : "done");
        item.createSpan({ text: current ? this.stageLabel(kind) : t(`ui.map_chat_stage_${kind}`) });
      });
    };
    if (data.flow) {
      const box = detail.createDiv("vam-map-chat-task-steps vam-map-chat-task-plan");
      box.createDiv({ cls: "vam-map-chat-task-heading", text: t("ui.map_chat_task_model_plan") });
      const list = box.createEl("ul", { cls: "vam-map-chat-task-list" });
      data.flow.steps.forEach((step, index) => {
        const item = list.createEl("li", { cls: `vam-map-chat-task-step is-${step.status}` });
        mark(item, step.status);
        item.createSpan({ text: `${index + 1}. ${step.name}` });
      });
      steps++;
    } else if (data.running && stage) {
      phases(detail);
      steps++;
    }
    const hasRecords =
      data.folded.length > 0 ||
      data.applied.length > 0 ||
      data.basis.length > 0 ||
      data.rounds.length > 0 ||
      data.retries.length > 0 ||
      !!data.batch ||
      task.retryOf !== null;
    if (!hasRecords && !data.flow) return;
    // Nothing above it: the record is the detail itself, with no empty step to open first.
    let records: HTMLElement = detail;
    if (steps) {
      const box = detail.createEl("details", { cls: "vam-map-chat-task-records" });
      if (message.recordsOpen) box.setAttr("open", "");
      box.createEl("summary", { text: t("ui.map_chat_task_records") });
      box.addEventListener("toggle", () => {
        message.recordsOpen = box.hasAttribute("open");
      });
      records = box;
    }
    if (data.flow) {
      phases(records);
      records.createDiv({
        cls: "vam-map-chat-task-budget",
        text: t("ui.map_chat_flow_calls_0_1", data.flow.calls, data.flow.maxCalls)
      });
    }
    if (task.retryOf !== null)
      records.createDiv({ cls: "vam-map-chat-task-retry", text: t("ui.map_chat_task_retry_of") });
    if (data.retries.length)
      records.createDiv({ cls: "vam-map-chat-task-retry", text: t("ui.map_chat_task_auto_retry") });
    if (data.batch) {
      const box = records.createDiv("vam-map-chat-task-batch");
      box.createDiv({ cls: "vam-map-chat-task-heading", text: t("ui.map_chat_task_batch_items") });
      const list = box.createEl("ul", { cls: "vam-map-chat-task-list" });
      for (const item of data.batch.items) {
        const li = list.createEl("li", { cls: `vam-map-chat-task-step is-${item.status}` });
        li.createSpan({ text: `「${item.title}」 ` });
        li.createSpan({ text: t(`ui.map_chat_task_batch_item_${item.status}`) });
      }
    }
    if (data.rounds.length) {
      const box = records.createDiv("vam-map-chat-task-rounds");
      box.createDiv({ cls: "vam-map-chat-task-heading", text: t("ui.map_chat_task_rounds") });
      for (const user of data.rounds) {
        const info = user.autoInfo;
        const round = box.createDiv("vam-map-chat-task-round");
        round.createDiv({
          cls: "vam-map-chat-auto-title",
          text: info?.round ? this.autoRoundLabel({ ...info, round: info.round }) : t("ui.map_chat_role_auto")
        });
        if (info?.remaining?.trim())
          round.createDiv({ cls: "vam-map-chat-auto-left", text: t("ui.map_chat_chain_left_0", info.remaining) });
        if (info?.applied)
          round.createDiv({ cls: "vam-map-chat-auto-applied", text: t("ui.map_chat_auto_applied_0", info.applied) });
      }
    }
    const list = records.createDiv("vam-map-chat-lines");
    for (const plan of data.applied) this.buildPlan(list, plan, message);
    for (const line of data.folded) this.buildResultLine(list, line);
    if (data.basis.length) {
      const box = records.createDiv({ cls: "vam-map-chat-basis" });
      for (const entry of data.basis) this.buildBasisEntry(box.createDiv("vam-map-chat-basis-line"), entry);
    }
  }

  /** One result line; "Locate ›" after it when the card it is about is still on the map (the line's own text stays as it is). */
  private buildResultLine(list: HTMLElement, line: MapChatLine): void {
    const el = list.createDiv({ cls: `vam-map-chat-line is-${line.status}`, text: line.text });
    const id = line.nodeId;
    if (!id || this.host.topicTitle(id) === null) return;
    const locate = el.createEl("button", {
      cls: "vam-map-chat-line-locate",
      text: t("ui.map_chat_locate"),
      attr: { type: "button" }
    });
    locate.addEventListener("click", () => this.host.locateTopic?.(id));
  }

  /**
   * The plan card. Waiting: one summary line, the undo warning when the plan starts AI work, and Apply / Cancel / View details;
   * the title, sentence, lists, estimate and intro sit behind "View details". Cancelled (and a restored one): the whole card as
   * before. An applied card is built here too, but only inside the "View details" of its reply. All plain elements (buttons,
   * details), so Tab, Enter and Space work without any script.
   */
  private buildPlan(parent: HTMLElement, plan: MapChatPlanCard, message: MapChatMessage): void {
    const card = parent.createDiv({ cls: `vam-map-chat-plan is-${plan.state}` });
    // The title follows what became of the plan, so a card read again later does not look as if it still waits.
    const title = t(
      plan.state === "applied"
        ? "ui.map_chat_plan_title_applied"
        : plan.state === "cancelled"
          ? "ui.map_chat_plan_title_cancelled"
          : "ui.map_chat_plan_title"
    );
    card.setAttr("role", "group");
    card.setAttr("aria-label", title);
    if (plan.stale) {
      card.addClass("is-stale");
      card.createDiv({ cls: "vam-map-chat-plan-title", text: title });
      card.createDiv({ cls: "vam-map-chat-stale-note", text: t("ui.map_chat_record_stale") });
      // A card that was applied or cancelled has nothing left to press: no buttons, only what became of it.
      if (plan.state !== "pending") {
        card.createDiv({
          cls: "vam-map-chat-plan-state",
          text: t(plan.state === "applied" ? "ui.map_chat_plan_applied" : "ui.map_chat_plan_cancelled")
        });
        return;
      }
      const dead = card.createDiv({ cls: "vam-map-chat-plan-buttons" });
      for (const text of [t("ui.map_chat_plan_apply"), t("ui.map_chat_plan_cancel")])
        this.makeInert(dead.createEl("button", { text, attr: { type: "button" } }));
      return;
    }
    if (plan.state !== "pending") {
      this.buildPlanBody(card, plan, title);
      card.createDiv({
        cls: "vam-map-chat-plan-state",
        text: t(plan.state === "applied" ? "ui.map_chat_plan_applied" : "ui.map_chat_plan_cancelled")
      });
      return;
    }
    const diff = plan.diff?.length ? plan.diff : undefined;
    // A diff alone is the whole card; one next to other actions still says them (summary, danger mark, details) like any plan.
    const diffOnly = !!diff && !plan.groups?.length;
    if (!diffOnly) this.buildPlanSummary(card.createDiv("vam-map-chat-plan-summary"), plan);
    // Why nothing was written is said on the folded card too, not only behind "View details".
    const notAsked = this.notRequestedLine(plan);
    if (notAsked && !diffOnly) card.createDiv({ cls: "vam-map-chat-plan-not-requested", text: notAsked });
    // Said before the button is pressed, not after: undo takes the plan's changes back, but not the AI work it starts. Always
    // shown (never behind "View details") and only for a plan that does start AI work.
    if (plan.aiWork) card.createDiv({ cls: "vam-map-chat-plan-warning", text: t("ui.map_chat_plan_irreversible") });
    // A plan about a picture keeps its lists open: the user checks the anchors before they apply them, so nothing folds.
    const folds = !plan.openGroups && !diffOnly;
    const open = !folds || message.linesOpen === true;
    const addDetail = (): void => {
      if (!open || diffOnly) return;
      const detail = card.createDiv("vam-map-chat-plan-detail");
      this.buildPlanBody(detail, plan, title);
      detail.createDiv({ cls: "vam-map-chat-plan-note", text: t("ui.map_chat_plan_intro") });
    };
    // A picture plan lists what it will do first, then asks; other plans put the buttons first and fold the detail after them.
    if (diff) this.buildPlanDiff(card, diff);
    if (plan.suggestions?.length) this.buildSuggestions(card, plan.suggestions);
    if (!folds) addDetail();
    // One gate for every plan: when the plan's map is not the open one or is read-only here, Apply is greyed and says why.
    const blocked = plan.noApply ? null : (plan.blocked?.() ?? null);
    if (blocked !== null) card.createDiv({ cls: "vam-map-chat-plan-blocked", text: blocked });
    else if (plan.previewNote) card.createDiv({ cls: "vam-map-chat-plan-note", text: plan.previewNote });
    // The line that says what a new message does to the plan lives inside the box that asks the question.
    if (this.hintEl && !this.working && plan === this.pendingPlan()) card.appendChild(this.hintEl);
    const buttons = card.createDiv({ cls: "vam-map-chat-plan-buttons" });
    const apply = plan.noApply
      ? undefined
      : buttons.createEl("button", {
          cls: "mod-cta vam-map-chat-plan-apply",
          text: plan.applyLabel ?? t("ui.map_chat_plan_apply"),
          attr: { type: "button" }
        });
    if (apply && blocked !== null) apply.disabled = true;
    const cancel = buttons.createEl("button", {
      cls: "vam-map-chat-plan-cancel",
      text: plan.cancelLabel ?? t("ui.map_chat_plan_cancel"),
      attr: { type: "button" }
    });
    if (folds) this.buildDetailToggle(buttons, message, open);
    if (folds) addDetail();
    // A second press does nothing: the buttons stop working as soon as one is used. They disappear with the repaint, so the
    // keyboard goes back to the message field instead of falling to the page.
    apply?.addEventListener("click", () => {
      if (plan.state !== "pending") return;
      apply.disabled = cancel.disabled = true;
      plan.apply();
      this.focusInput();
    });
    cancel.addEventListener("click", () => {
      if (plan.state !== "pending") return;
      if (apply) apply.disabled = true;
      cancel.disabled = true;
      plan.cancel();
      this.focusInput();
    });
  }
  /**
   * The suggested relations of a waiting plan (P4.4): a heading, then per row the link, "Reason: … Source: …" and its own Adopt,
   * greyed with the reason while it cannot be adopted. Every text from the model goes in as text.
   */
  private buildSuggestions(parent: HTMLElement, rows: MapChatSuggestionRow[]): void {
    const box = parent.createDiv("vam-map-chat-suggestions");
    box.createDiv({ cls: "vam-map-chat-plan-title", text: t("ui.map_chat_relation_suggest_heading") });
    const list = box.createEl("ol", { cls: "vam-map-chat-plan-items" });
    for (const row of rows) {
      const item = list.createEl("li", { cls: `vam-map-chat-suggestion is-${row.state}` });
      item.createDiv({ text: row.text });
      item.createDiv({
        cls: "vam-map-chat-plan-note",
        text: t("ui.map_chat_relation_suggest_reason_0_1", row.reason, row.source)
      });
      if (row.state === "adopted" || row.state === "failed") {
        item.createDiv({
          cls: "vam-map-chat-plan-state",
          text:
            row.state === "adopted"
              ? t("ui.map_chat_relation_suggest_adopted")
              : (row.note ?? t("ui.map_chat_relation_suggest_failed"))
        });
        continue;
      }
      const blocked = row.blocked();
      if (blocked !== null) item.createDiv({ cls: "vam-map-chat-plan-blocked", text: blocked });
      const adopt = item.createEl("button", {
        cls: "vam-map-chat-suggestion-adopt",
        text: t("ui.map_chat_relation_suggest_adopt"),
        attr: { type: "button" }
      });
      adopt.disabled = blocked !== null || row.state === "adopting";
      adopt.addEventListener("click", () => {
        if (row.state !== "pending") return;
        adopt.disabled = true;
        row.adopt();
      });
    }
  }
  /**
   * The cards of a plan diff: the first {@link PLAN_DIFF_OPEN} open, the rest folded under "N more cards". Before is struck through and
   * after is marked as an insertion, and a screen reader hears the two words too; every text goes in as text.
   */
  private buildPlanDiff(parent: HTMLElement, diff: MapChatPlanDiffCard[]): void {
    const list = parent.createDiv("vam-map-chat-diff");
    const one = (into: HTMLElement, card: MapChatPlanDiffCard): void => {
      const box = into.createDiv("vam-map-chat-diff-card");
      box.createEl("strong", { cls: "vam-map-chat-diff-title", text: card.title });
      // One line first: which named fields change, and in how many places when only part of a field changes.
      const named = card.fields.filter(field => field.label);
      if (named.length)
        box.createDiv({
          cls: "vam-map-chat-diff-sum",
          text: t(
            "ui.map_chat_diff_changed_0",
            named
              .map(field => {
                const places = field.parts?.filter(
                  (part, i, all) => part.kind !== "same" && (i === 0 || all[i - 1].kind === "same")
                ).length;
                return places ? t("ui.map_chat_diff_places_0_1", field.label, places) : field.label;
              })
              .join(t("ui.map_chat_count_separator"))
          )
        });
      for (const line of card.lines ?? [])
        box.createDiv({ cls: line.small ? "vam-map-chat-diff-note" : "vam-map-chat-diff-line", text: line.text });
      const whole = (row: HTMLElement, field: MapChatPlanDiffCard["fields"][number]): void => {
        if (field.before) {
          row.createSpan({ cls: "vam-sr-only", text: t("ui.map_chat_diff_before") });
          row.createEl("del", { cls: "vam-map-chat-diff-old", text: field.before });
        }
        row.createSpan({ cls: "vam-sr-only", text: t("ui.map_chat_diff_after") });
        row.createEl("ins", { cls: "vam-map-chat-diff-new", text: field.after });
      };
      for (const field of card.fields) {
        const row = box.createDiv("vam-map-chat-diff-field");
        if (field.label) row.createSpan({ cls: "vam-map-chat-diff-label", text: field.label });
        // A long field that keeps most of its text shows only what changes; the whole before and after fold under it.
        if (!field.parts || field.before.length + field.after.length <= PLAN_DIFF_SHORT) {
          whole(row, field);
          continue;
        }
        const changed = row.createDiv("vam-map-chat-diff-parts");
        for (const part of field.parts) {
          if (part.kind === "same") changed.createSpan({ cls: "vam-map-chat-diff-same", text: "…" });
          else {
            changed.createSpan({
              cls: "vam-sr-only",
              text: t(part.kind === "del" ? "ui.map_chat_diff_before" : "ui.map_chat_diff_after")
            });
            changed.createEl(part.kind, {
              cls: part.kind === "del" ? "vam-map-chat-diff-old" : "vam-map-chat-diff-new",
              text: part.text
            });
          }
        }
        changed.createSpan({ cls: "vam-map-chat-diff-same", text: t("ui.map_chat_diff_rest_same") });
        const full = row.createEl("details", { cls: "vam-map-chat-diff-full" });
        full.createEl("summary", { text: t("ui.map_chat_diff_full") });
        whole(full.createDiv("vam-map-chat-diff-field"), field);
      }
      if (card.note) box.createDiv({ cls: "vam-map-chat-diff-note", text: card.note });
    };
    // The thread and the structure card are never folded; the plan cards between them are.
    for (const card of diff.filter(card => card.place === "first")) one(list, card);
    const plans = diff.filter(card => !card.place);
    for (const card of plans.slice(0, PLAN_DIFF_OPEN)) one(list, card);
    const rest = plans.slice(PLAN_DIFF_OPEN);
    if (rest.length) this.buildPlanDiffMore(list, rest, one);
    for (const card of diff.filter(card => card.place === "last")) one(list, card);
  }
  private buildPlanDiffMore(
    list: HTMLElement,
    rest: MapChatPlanDiffCard[],
    one: (into: HTMLElement, card: MapChatPlanDiffCard) => void
  ): void {
    const more = list.createEl("details", { cls: "vam-map-chat-diff-more" });
    more.createEl("summary", {
      text: t(
        "ui.map_chat_diff_more_0_1",
        rest.length,
        rest.map(card => clip(card.title, 24)).join(t("ui.map_chat_count_separator"))
      )
    });
    for (const card of rest) one(more, card);
  }
  /** The plan's one sentence: its own summary, or the reasons (a waiting plan says it needs the user's yes). */
  private planSentence(plan: MapChatPlanCard, skip?: string): string {
    const reasons = skip ? plan.reasons.filter(reason => reason !== skip) : plan.reasons;
    if (skip && !reasons.length) return "";
    return (
      plan.summary ??
      (plan.state === "pending"
        ? t("ui.map_chat_plan_summary_0", reasons.join(t("ui.map_chat_count_separator")))
        : reasons.join(t("ui.map_chat_count_separator")))
    );
  }
  /**
   * The "you did not ask for changes" reason, when the folded summary (group labels) would not say it: the summary row shows it
   * itself, so the detail does not repeat it. Empty when the summary already carries the reasons or the plan has its own summary.
   */
  private notRequestedLine(plan: MapChatPlanCard): string {
    const text = t("ui.map_chat_plan_reason_not_requested");
    const labelled = (plan.groups ?? []).some(group => group.label);
    return plan.state === "pending" && !plan.summary && labelled && plan.reasons.includes(text) ? text : "";
  }
  /** One line for a plan: its group labels (the group that removes cards says so in words); the sentence when none has a label. */
  private buildPlanSummary(parent: HTMLElement, plan: MapChatPlanCard): void {
    const labelled = (plan.groups ?? []).filter(group => group.label);
    if (!labelled.length) {
      parent.setText(this.planSentence(plan));
      return;
    }
    labelled.forEach((group, index) => {
      if (index) parent.createSpan({ text: t("ui.map_chat_count_separator") });
      const part = parent.createSpan({
        cls: `vam-map-chat-plan-summary-part${group.danger ? " is-danger" : ""}`,
        text: group.label
      });
      // Text as well as colour: a group that removes cards says so in words.
      if (group.danger) part.createSpan({ cls: "vam-map-chat-plan-mark", text: group.danger.mark });
    });
  }
  /** Title, sentence, the actions folded by kind of work, and the estimate. */
  private buildPlanBody(card: HTMLElement, plan: MapChatPlanCard, title: string): void {
    card.createDiv({ cls: "vam-map-chat-plan-title", text: title });
    // Only a plan still waiting says it needs confirmation; an applied or cancelled one just names what it was.
    const sentence = this.planSentence(plan, this.notRequestedLine(plan));
    if (sentence) card.createDiv({ cls: "vam-map-chat-plan-sentence", text: sentence });
    const groups = plan.groups ?? (plan.items.length ? [{ label: "", items: plan.items }] : []);
    for (const group of groups) {
      const danger = "danger" in group ? group.danger : undefined;
      const list = group.label
        ? card.createEl("details", { cls: `vam-map-chat-plan-group${danger ? " is-danger" : ""}` })
        : card.createDiv("vam-map-chat-plan-group");
      if (plan.openGroups && group.label) (list as HTMLDetailsElement).open = true;
      if (group.label) {
        const summary = list.createEl("summary", { cls: "vam-map-chat-plan-group-title", text: group.label });
        // Text as well as colour: a group that removes cards says so in words.
        if (danger) summary.createSpan({ cls: "vam-map-chat-plan-mark", text: danger.mark });
      }
      const items = list.createEl("ol", { cls: "vam-map-chat-plan-items" });
      for (const item of group.items) items.createEl("li", { text: item });
    }
    card.createDiv({ cls: "vam-map-chat-plan-estimate", text: plan.estimate });
  }
  /**
   * The pictures one reply put into its cards, as one result block: a summary, then a row per card (thumbnail, card, picture
   * title, the page it came from; or the card and why it got none). While searching it also says which card is being searched,
   * how many have ended, and offers Stop for the ones that have not. Nothing here is run or fetched except the thumbnails,
   * which are https images shown without a referrer. All text goes in as text.
   */
  /** The titles the comparison's cards have now (part of the row's signature: a renamed or deleted card repaints the table). */
  private comparisonTitles(comparison: MapChatComparison): string {
    return comparison.rows.map(entry => this.host.topicTitle(entry.nodeId) ?? "").join("\u0001");
  }
  /**
   * The comparison table of a reply (P4.5), read only, in the same block look as the resume and impact blocks: one row per card
   * (its title as it is on the map now), one column per attribute, split per unit when the values carry different units; a value
   * the cards do not give reads "Unknown". It has no button: saving it is a separate step. All text goes in as text.
   */
  private buildComparison(row: HTMLElement, comparison: MapChatComparison, message: MapChatMessage): void {
    const unknown = t("ui.map_chat_comparison_unknown");
    const table = buildComparisonTable(comparison, { titleOf: id => this.host.topicTitle(id), unknown });
    const box = row.createDiv({
      cls: "vam-map-chat-comparison",
      attr: { role: "group", "aria-label": t("ui.map_chat_comparison_title") }
    });
    box.createDiv({
      cls: "vam-map-chat-resume-head vam-map-chat-comparison-title",
      text: t("ui.map_chat_comparison_title")
    });
    const scroll = box.createDiv("vam-map-chat-comparison-scroll");
    const grid = scroll.createEl("table", { cls: "vam-map-chat-comparison-table" });
    const head = grid.createEl("tr");
    head.createEl("th", { text: "", attr: { scope: "col" } });
    for (const column of table.columns) {
      const text = comparisonColumnHeader(column, {
        withUnit: (name, unit) => t("ui.map_chat_comparison_header_0_1", name, unit),
        noUnit: name => t("ui.map_chat_comparison_no_unit_0", name)
      });
      head.createEl("th", { text, attr: { scope: "col" } });
    }
    for (const line of table.rows) {
      const tr = grid.createEl("tr");
      tr.createEl("th", { text: line.title ?? t("ui.map_chat_comparison_gone"), attr: { scope: "row" } });
      line.cells.forEach(cell =>
        tr.createEl("td", { text: cell, cls: cell === unknown ? "vam-map-chat-comparison-unknown" : "" })
      );
    }
    if (comparison.truncated?.rows)
      box.createDiv({
        cls: "vam-map-chat-resume-note",
        text: t("ui.map_chat_comparison_cut_rows_0", String(comparison.truncated.rows))
      });
    if (comparison.truncated?.attributes)
      box.createDiv({
        cls: "vam-map-chat-resume-note",
        text: t("ui.map_chat_comparison_cut_attributes_0", String(comparison.truncated.attributes))
      });
    if (message.comparisonSave) this.buildComparisonSave(box, comparison, message, message.comparisonSave);
  }
  /** Why this message's comparison cannot be saved as a card now, or null (the host decides; no host method = no gate). */
  private comparisonBlock(message: MapChatMessage): string | null {
    const save = message.comparisonSave;
    return save && message.comparison && this.host.comparisonSaveBlock
      ? this.host.comparisonSaveBlock(message.comparison, save.anchor)
      : null;
  }
  /**
   * The button under a comparison: "Save as a new card". Only a press writes (one card per success); while it saves or after it
   * saved the button is off and says so, so a second press cannot make a second card. Greyed with the reason when the map cannot
   * take a card now. A failure says why and the button stays usable.
   */
  private buildComparisonSave(
    box: HTMLElement,
    comparison: MapChatComparison,
    message: MapChatMessage,
    save: NonNullable<MapChatMessage["comparisonSave"]>
  ): void {
    const blocked = save.state === "saved" ? null : this.comparisonBlock(message);
    const line = box.createDiv("vam-map-chat-comparison-save");
    const button = line.createEl("button", {
      cls: "vam-map-chat-comparison-save-button mod-cta",
      text: t(
        save.state === "saved"
          ? "ui.map_chat_comparison_saved"
          : save.state === "saving"
            ? "ui.map_chat_comparison_saving"
            : "ui.map_chat_comparison_save"
      ),
      attr: { type: "button" }
    });
    button.disabled = save.state === "saving" || save.state === "saved" || blocked !== null;
    const note = save.state === "failed" ? t("ui.map_chat_comparison_save_failed_0", save.reason ?? "") : blocked;
    if (note) line.createDiv({ cls: "vam-map-chat-plan-blocked", text: note });
    button.addEventListener("click", () => {
      // Taken before anything is awaited: a second press while it saves (or after it saved) does nothing.
      if ((save.state !== "idle" && save.state !== "failed") || this.comparisonBlock(message) !== null) return;
      const host = this.host;
      if (!host.saveComparison) return;
      save.state = "saving";
      this.renderLog();
      void host.saveComparison(comparison, save.anchor).then(
        result => {
          save.state = result.ok ? "saved" : "failed";
          save.reason = result.ok ? undefined : result.reason;
          this.renderLog();
        },
        error => {
          save.state = "failed";
          save.reason = errorMessage(error);
          this.renderLog();
        }
      );
    });
  }
  private buildImages(row: HTMLElement, blocks: MapChatImages[]): void {
    const live = blocks.filter(block => !block.stale);
    if (live.length) this.buildImageResult(row, live);
    const old = blocks.filter(block => block.stale);
    if (old.length) this.buildStaleImages(row, old);
  }
  private buildImageResult(row: HTMLElement, blocks: MapChatImages[]): void {
    const pending = blocks.filter(block => block.state === "searching");
    const box = row.createDiv({
      cls: `vam-map-chat-images ${pending.length ? "is-searching" : "is-done"}`,
      attr: { role: "group", "aria-label": t("ui.map_chat_images_label") }
    });
    const placed = blocks.filter(block => placedImage(block)).length;
    const head = box.createDiv({ cls: "vam-map-chat-images-status" });
    if (pending.length) {
      const current = pending.find(block => block.running) ?? pending[0];
      head.setText(
        current.looking
          ? t("ui.map_chat_images_looking")
          : t("ui.map_chat_images_searching_0", clip(current.nodeTitle || current.query, 80))
      );
      box.createDiv({
        cls: "vam-map-chat-images-progress",
        text: t("ui.map_chat_images_progress_0_1", blocks.length - pending.length, blocks.length)
      });
      const stop = box.createEl("button", {
        cls: "vam-map-chat-images-stop",
        text: t("ui.map_chat_images_stop"),
        attr: { type: "button" }
      });
      stop.addEventListener("click", () => {
        for (const block of pending) block.stop?.();
      });
    } else {
      const missed = blocks.length - placed;
      head.setText(
        blocks.every(block => block.canvas)
          ? placed
            ? t("ui.map_chat_images_canvas_done")
            : (imageCheckWords(blocks[0]) ?? t(canvasMissedKey(blocks)))
          : missed
            ? t("ui.map_chat_images_summary_0_1", placed, missed)
            : t("ui.map_chat_images_summary_0", placed)
      );
    }
    const list = box.createDiv({ cls: "vam-map-chat-images-list", attr: { role: "list" } });
    for (const block of blocks) {
      const cell = list.createDiv({ cls: "vam-map-chat-images-item", attr: { role: "listitem" } });
      const item = placedImage(block);
      if (item) {
        cell.createEl("img", {
          cls: "vam-map-chat-images-thumb",
          attr: { src: item.candidate.url, alt: "", loading: "lazy", referrerpolicy: "no-referrer" }
        });
        const text = cell.createDiv({ cls: "vam-map-chat-images-text" });
        text.createDiv({
          cls: "vam-map-chat-images-topic",
          text: clip(block.canvas ? block.query : block.nodeTitle, 80)
        });
        text.createDiv({ cls: "vam-map-chat-images-title", text: clip(item.candidate.title, 80) });
        if (item.candidate.source)
          text.createEl("a", {
            cls: "vam-map-chat-images-source",
            text: t("ui.map_chat_images_source"),
            attr: {
              href: item.candidate.source,
              target: "_blank",
              rel: "noopener noreferrer",
              "aria-label": t("ui.map_chat_images_source_0", clip(item.candidate.title))
            }
          });
        continue;
      }
      cell.addClass("is-missed");
      const text = cell.createDiv({ cls: "vam-map-chat-images-text" });
      text.createDiv({ cls: "vam-map-chat-images-topic", text: clip(block.nodeTitle || block.query, 80) });
      const why =
        block.state === "searching"
          ? block.looking
            ? t("ui.map_chat_images_looking")
            : block.running
              ? t("ui.map_chat_images_searching_0", clip(block.query, 80))
              : t("ui.map_chat_images_queued")
          : block.state === "stopped"
            ? t("ui.map_chat_images_stopped")
            : block.state === "failed"
              ? (imageCheckWords(block) ?? t("ui.map_chat_images_failed_0", clip(block.reason ?? "", 160)))
              : (block.reason ?? imageCheckWords(block) ?? t("ui.map_chat_images_none"));
      text.createDiv({ cls: "vam-map-chat-images-reason", text: why });
    }
  }
  /** Older saved records: what was listed, read-only (no link, no thumbnail, nothing to press). */
  private buildStaleImages(row: HTMLElement, blocks: MapChatImages[]): void {
    const box = row.createDiv({
      cls: "vam-map-chat-images is-stale",
      attr: { role: "group", "aria-label": t("ui.map_chat_images_label") }
    });
    box.createDiv({ cls: "vam-map-chat-stale-note", text: t("ui.map_chat_record_stale") });
    const list = box.createDiv({ cls: "vam-map-chat-images-list", attr: { role: "list" } });
    for (const block of blocks)
      for (const item of block.items) {
        const cell = list.createDiv({ cls: "vam-map-chat-images-item", attr: { role: "listitem" } });
        const text = cell.createDiv({ cls: "vam-map-chat-images-text" });
        // A saved picture's `inserted` is "topic: picture title": it is the one line (the title is not said twice).
        if (item.inserted)
          text.createDiv({
            cls: "vam-map-chat-images-state is-inserted",
            text: t("ui.map_chat_images_inserted_0", clip(item.inserted))
          });
        else text.createDiv({ cls: "vam-map-chat-images-title", text: clip(item.candidate.title, 80) });
      }
  }
  private buildChoices(row: HTMLElement, choices: MapChatChoices): void {
    const box = row.createDiv({ cls: "vam-map-chat-choices" });
    box.setAttr("role", "group");
    box.setAttr("aria-label", choices.prompt);
    box.createDiv({ cls: "vam-map-chat-choices-prompt", text: choices.prompt });
    if (choices.stale) {
      box.addClass("is-stale");
      box.createDiv({ cls: "vam-map-chat-stale-note", text: t("ui.map_chat_record_stale") });
      for (const option of choices.options)
        this.makeInert(
          box.createEl("button", { cls: "vam-map-chat-choice", text: option.label, attr: { type: "button" } })
        );
      return;
    }
    const buttons: HTMLButtonElement[] = [];
    for (const option of choices.options) {
      const button = box.createEl("button", {
        cls: "vam-map-chat-choice",
        text: option.label,
        attr: { type: "button" }
      });
      button.disabled = choices.picked;
      buttons.push(button);
      button.addEventListener("click", () => {
        if (choices.picked) return;
        choices.picked = true;
        for (const other of buttons) other.disabled = true;
        // One pick ends every list of maps shown so far.
        this.retireChoices(choices);
        option.pick();
        this.focusInput();
      });
    }
  }

  // ---- ⚙ execution settings ------------------------------------------------------------------------------------------

  private buildSettings(box: HTMLElement, foot: HTMLElement): void {
    const id = `${this.id}-settings`;
    this.settingsEl = foot.createEl("button", {
      cls: "vam-map-chat-settings",
      attr: {
        type: "button",
        "aria-label": t("ui.map_chat_settings_label"),
        title: t("ui.map_chat_settings_label"),
        "aria-haspopup": "dialog",
        "aria-expanded": "false",
        "aria-controls": id
      }
    });
    setIcon(this.settingsEl, "settings");
    this.autoLabelEl = foot.createSpan({ cls: "vam-map-chat-auto-label", text: t("ui.map_chat_auto_short") });
    this.autoLabelEl.hidden = true;
    this.settingsMenuEl = box.createDiv({
      cls: "vam-map-chat-settings-menu",
      attr: { id, role: "dialog", "aria-label": t("ui.map_chat_settings_label"), tabindex: "-1" }
    });
    this.settingsMenuEl.hidden = true;
    const menu = this.settingsMenuEl;
    this.settingsHeadEl = menu.createDiv({ cls: "vam-map-chat-plus-label", text: t("ui.map_chat_settings_label") });
    this.autoApplyEl = menu.createDiv({ cls: "vam-map-chat-auto-apply" });
    this.autoApplyEl.hidden = true;
    this.imageModeEl = menu.createDiv({ cls: "vam-map-chat-image-mode" });
    this.imageModeEl.hidden = true;
    this.flowEl = menu.createDiv({
      cls: "vam-map-chat-flow",
      attr: { role: "group", "aria-label": t("ui.map_chat_flow_aria") }
    });
    this.flowEl.hidden = true;
    this.findImagesSepEl = menu.createEl("hr", { attr: { role: "separator" } });
    this.findImagesSepEl.hidden = true;
    this.findImagesEl = menu.createDiv({ cls: "vam-map-chat-find-images" });
    this.findImagesEl.hidden = true;
    this.settingsEl.addEventListener("click", () =>
      this.settingsOpen ? this.closeSettings(true) : this.openSettings()
    );
    this.settingsEl.addEventListener("keydown", event => {
      if (event.isComposing || !this.settingsOpen || event.key !== "Escape") return;
      event.preventDefault();
      event.stopPropagation();
      this.closeSettings(true);
    });
    menu.addEventListener("keydown", event => this.onSettingsKey(event));
  }

  private relabelSettings(): void {
    this.settingsEl.setAttr("aria-label", t("ui.map_chat_settings_label"));
    this.settingsEl.setAttr("title", t("ui.map_chat_settings_label"));
    this.settingsMenuEl.setAttr("aria-label", t("ui.map_chat_settings_label"));
    this.autoLabelEl.setText(t("ui.map_chat_auto_short"));
    this.settingsHeadEl.setText(t("ui.map_chat_settings_label"));
  }

  /** The keys of the popover that can be reached now, in reading order. */
  private settingsKeys(): HTMLElement[] {
    const keys: HTMLElement[] = [];
    if (!this.autoApplyEl.hidden && this.autoApplyButtons) {
      keys.push(this.autoApplyButtons.off, this.autoApplyButtons.on);
      if (this.autoMoreEl && !this.autoMoreEl.hidden) keys.push(this.autoMoreEl);
    }
    if (!this.imageModeEl.hidden && this.imageModeButtons)
      keys.push(this.imageModeButtons.preview, this.imageModeButtons.direct);
    if (!this.flowEl.hidden && this.flowHeadEl) keys.push(this.flowHeadEl);
    if (!this.findImagesEl.hidden && this.findImagesParts) keys.push(this.findImagesParts.link);
    return keys;
  }

  private openSettings(): void {
    if (!this.built || this.settingsOpen) return;
    this.closePlus(false);
    this.closeHeadMenu(false);
    this.settingsOpen = true;
    this.settingsMenuEl.hidden = false;
    this.settingsEl.setAttr("aria-expanded", "true");
    this.renderFindImages(); // the setting can change in the settings tab while the panel stays open
    const doc = this.el.ownerDocument;
    const outside = (event: Event): void => {
      const target = event.target as Node | null;
      if (target && (this.settingsMenuEl.contains(target) || this.settingsEl.contains(target))) return;
      this.closeSettings(false);
    };
    doc.addEventListener("pointerdown", outside, true);
    this.stopSettingsOutside = () => doc.removeEventListener("pointerdown", outside, true);
    (this.settingsKeys()[0] ?? this.settingsMenuEl).focus();
  }

  /** `refocus`: the focus goes back to the ⚙ key (Escape, or a second press of it). */
  private closeSettings(refocus: boolean): void {
    if (!this.settingsOpen) return;
    this.settingsOpen = false;
    this.stopSettingsOutside?.();
    this.stopSettingsOutside = null;
    this.settingsMenuEl.hidden = true;
    this.settingsEl.setAttr("aria-expanded", "false");
    if (refocus) this.settingsEl.focus();
  }

  private onSettingsKey(event: KeyboardEvent): void {
    if (event.isComposing) return;
    const keys = this.settingsKeys();
    const at = keys.indexOf(this.host.activeElement() as HTMLElement);
    const move = (to: number): void => {
      event.preventDefault();
      keys[(to + keys.length) % keys.length]?.focus();
    };
    if (event.key === "Escape") {
      // Closes the popover only; the window keeps its place.
      event.preventDefault();
      event.stopPropagation();
      this.closeSettings(true);
    } else if (!keys.length) return;
    else if (event.key === "ArrowDown" || event.key === "ArrowRight") move(at + 1);
    else if (event.key === "ArrowUp" || event.key === "ArrowLeft") move(at < 0 ? keys.length - 1 : at - 1);
    else if (event.key === "Home") move(0);
    else if (event.key === "End") move(keys.length - 1);
    else if (event.key === "Tab" && (event.shiftKey ? at <= 0 : at === keys.length - 1)) this.closeSettings(false);
  }

  // ---- header ⋯ menu ------------------------------------------------------------------------------------------------

  /** The menu items that exist and are shown now, in reading order: resume, new conversation, save. */
  private headMenuItems(): HTMLElement[] {
    return [this.resumeOpenEl, this.newEl, this.saveEl].filter(
      (item): item is HTMLButtonElement => !!item && !item.hidden && !item.hasClass("is-hidden")
    );
  }

  /** The ⋯ key shows only while the menu has something to offer (the opening screen offers nothing, so it has none). */
  private refreshHeadMenuVisible(): void {
    if (!this.built || !this.headMenuAnchorEl) return;
    if (this.resumeOpenEl) {
      this.resumeOpenEl.hidden = this.hero;
      this.resumeOpenEl.toggleClass("is-hidden", this.hero);
    }
    const any = this.headMenuItems().length > 0;
    this.headMenuAnchorEl.hidden = !any;
    this.headMenuAnchorEl.toggleClass("is-hidden", !any);
    this.headEl.toggleClass("is-bare", this.hero && !any);
    if (!any) this.closeHeadMenu(false);
  }

  private openHeadMenu(last = false): void {
    if (!this.built || this.headMenuOpen) return;
    this.closePlus(false);
    this.closeSettings(false);
    this.headMenuOpen = true;
    this.headMenuEl.hidden = false;
    this.headMenuBtnEl.setAttr("aria-expanded", "true");
    const doc = this.el.ownerDocument;
    const outside = (event: Event): void => {
      const target = event.target as Node | null;
      if (target && this.headMenuAnchorEl.contains(target)) return;
      this.closeHeadMenu(false);
    };
    doc.addEventListener("pointerdown", outside, true);
    this.stopHeadMenuOutside = () => doc.removeEventListener("pointerdown", outside, true);
    const items = this.headMenuItems();
    items[last ? items.length - 1 : 0]?.focus();
  }

  /** `refocus`: the focus goes back to the ⋯ key (Escape, a second press, or after an item ran). */
  private closeHeadMenu(refocus: boolean): void {
    if (!this.headMenuOpen) return;
    this.headMenuOpen = false;
    this.stopHeadMenuOutside?.();
    this.stopHeadMenuOutside = null;
    this.headMenuEl.hidden = true;
    this.headMenuBtnEl.setAttr("aria-expanded", "false");
    if (refocus) this.headMenuBtnEl.focus();
  }

  private onHeadMenuKey(event: KeyboardEvent): void {
    if (event.isComposing) return;
    const items = this.headMenuItems();
    const at = items.indexOf(this.host.activeElement() as HTMLElement);
    const move = (to: number): void => {
      event.preventDefault();
      items[(to + items.length) % items.length]?.focus();
    };
    if (event.key === "ArrowDown") move(at + 1);
    else if (event.key === "ArrowUp") move(at < 0 ? items.length - 1 : at - 1);
    else if (event.key === "Home") move(0);
    else if (event.key === "End") move(items.length - 1);
    else if (event.key === "Escape") {
      // Closes the menu only; the window keeps its place.
      event.preventDefault();
      event.stopPropagation();
      this.closeHeadMenu(true);
    } else if (event.key === "Tab") this.closeHeadMenu(false);
  }

  // ---- ＋ menu -----------------------------------------------------------------------------------------------------

  private buildPlusMenu(box: HTMLElement): void {
    const id = `${this.id}-plus-menu`;
    this.plusEl = box.createEl("button", {
      cls: "vam-map-chat-plus",
      attr: {
        type: "button",
        "aria-label": t("ui.map_chat_plus_label"),
        title: t("ui.map_chat_plus_label"),
        "aria-haspopup": "menu",
        "aria-expanded": "false",
        "aria-controls": id
      }
    });
    setIcon(this.plusEl, "plus");
    this.plusMenuEl = box.createDiv({
      cls: "vam-map-chat-plus-menu",
      attr: { id, role: "menu", "aria-label": t("ui.map_chat_plus_label") }
    });
    this.plusMenuEl.hidden = true;
    this.plusEl.addEventListener("click", () => (this.plusOpen ? this.closePlus(true) : this.openPlus()));
    this.plusEl.addEventListener("keydown", event => {
      if (event.isComposing || this.plusOpen || (event.key !== "ArrowUp" && event.key !== "ArrowDown")) return;
      event.preventDefault();
      this.openPlus(event.key === "ArrowUp");
    });
    this.plusMenuEl.addEventListener("keydown", event => this.onPlusKey(event));
  }

  private plusItems(): HTMLElement[] {
    return this.plusButtons;
  }

  /** The ways to explore are about the selected cards (and the ones added as references), else about this map. */
  private explorationSubject(): string {
    const titles: string[] = [];
    const ids = [...this.host.selectedIds(), ...this.chips.flatMap(chip => (chip.kind === "topic" ? [chip.id] : []))];
    for (const id of new Set(ids)) {
      const title = this.host.topicTitle(id);
      if (title) titles.push(title);
    }
    return titles.length ? titles.join(t("ui.map_chat_plus_sep")) : t("ui.map_chat_plus_this_map");
  }

  /** The text goes after what is already typed, a blank line apart; the field gets the focus and the caret at the end. Nothing is sent. */
  private appendToDraft(text: string): void {
    const before = this.inputEl.value.replace(/\s+$/, "");
    this.inputEl.value = before ? `${before}\n\n${text}` : text;
    this.inputEl.focus();
    this.inputEl.setSelectionRange?.(this.inputEl.value.length, this.inputEl.value.length);
    this.inputEl.scrollTop = this.inputEl.scrollHeight;
    this.renderSteerHint();
  }

  private renderPlusMenu(): void {
    const menu = this.plusMenuEl;
    menu.empty();
    this.plusButtons = [];
    const label = (text: string): void => {
      menu.createDiv({ cls: "vam-map-chat-plus-label", text, attr: { role: "presentation" } });
    };
    const item = (text: string, note: string | null, enabled: boolean, run: () => void): void => {
      const button = menu.createEl("button", {
        cls: "vam-map-chat-plus-item",
        attr: { type: "button", role: "menuitem", tabindex: "-1" }
      });
      this.plusButtons.push(button);
      button.createSpan({ cls: "vam-map-chat-plus-item-text", text });
      if (note) button.createSpan({ cls: "vam-map-chat-plus-item-note", text: note });
      if (!enabled) {
        button.setAttr("aria-disabled", "true");
        button.addClass("is-disabled");
      }
      button.addEventListener("click", () => {
        if (!enabled) return;
        run();
      });
    };
    label(t("ui.map_chat_plus_refs"));
    this.refreshNote();
    const visible = this.host.visibleNotePath();
    if (!visible) item(t("ui.map_chat_plus_note"), t("ui.map_chat_plus_note_none"), false, () => {});
    else if (this.noteChip)
      item(t("ui.map_chat_plus_note"), t("ui.map_chat_plus_note_added_0", clip(baseName(visible))), false, () => {});
    else
      item(t("ui.map_chat_plus_note"), clip(baseName(visible)), true, () => {
        this.dismissedNote = null;
        this.refreshNote();
        this.closePlus(true);
      });
    // The whole map goes with every message already (its outline is part of the context), so there is nothing to add.
    item(t("ui.map_chat_plus_map"), t("ui.map_chat_plus_map_read"), false, () => {});
    menu.createEl("hr", { attr: { role: "separator" } });
    label(t("ui.map_chat_plus_explore"));
    const kinds = [
      ["free", "ui.map_chat_plus_free", "ui.map_chat_plus_free_0"],
      ["issue", "ui.map_chat_plus_issue", "ui.map_chat_plus_issue_0"],
      ["cause", "ui.map_chat_plus_cause", "ui.map_chat_plus_cause_0"],
      ["compare", "ui.map_chat_plus_compare", "ui.map_chat_plus_compare_0"],
      ["future", "ui.map_chat_plus_future", "ui.map_chat_plus_future_0"]
    ] as const;
    for (const [, name, template] of kinds)
      item(t(name), null, true, () => {
        const text = t(template, this.explorationSubject());
        this.closePlus(false);
        this.appendToDraft(text);
      });
  }

  private openPlus(last = false): void {
    if (!this.built || this.plusOpen) return;
    this.closeSettings(false);
    this.closeHeadMenu(false);
    this.renderPlusMenu();
    this.plusOpen = true;
    this.plusMenuEl.hidden = false;
    this.plusEl.setAttr("aria-expanded", "true");
    const doc = this.el.ownerDocument;
    const outside = (event: Event): void => {
      const target = event.target as Node | null;
      if (target && (this.plusMenuEl.contains(target) || this.plusEl.contains(target))) return;
      this.closePlus(false);
    };
    doc.addEventListener("pointerdown", outside, true);
    this.stopPlusOutside = () => doc.removeEventListener("pointerdown", outside, true);
    const items = this.plusItems();
    items[last ? items.length - 1 : 0]?.focus();
  }

  /** `refocus`: the focus goes back to the ＋ key (a close by Escape or by a reference item). */
  private closePlus(refocus: boolean): void {
    if (!this.plusOpen) return;
    this.plusOpen = false;
    this.stopPlusOutside?.();
    this.stopPlusOutside = null;
    this.plusMenuEl.hidden = true;
    this.plusEl.setAttr("aria-expanded", "false");
    if (refocus) this.plusEl.focus();
  }

  private onPlusKey(event: KeyboardEvent): void {
    if (event.isComposing) return;
    const items = this.plusItems();
    const at = items.indexOf(this.host.activeElement() as HTMLElement);
    const move = (to: number): void => {
      event.preventDefault();
      items[(to + items.length) % items.length]?.focus();
    };
    if (event.key === "ArrowDown") move(at + 1);
    else if (event.key === "ArrowUp") move(at < 0 ? items.length - 1 : at - 1);
    else if (event.key === "Home") move(0);
    else if (event.key === "End") move(items.length - 1);
    else if (event.key === "Escape") {
      // Closes the menu only; the window keeps its place.
      event.preventDefault();
      event.stopPropagation();
      this.closePlus(true);
    } else if (event.key === "Tab") this.closePlus(false);
  }

  /** The field's hint: a follow-up while a turn works, the opening screen's ask, or the ordinary one. */
  private renderPlaceholder(): void {
    if (!this.built) return;
    const key = this.working
      ? "ui.map_chat_steer_placeholder"
      : this.chainWaitingState
        ? "ui.map_chat_chain_wait_placeholder"
        : this.researchMode()
          ? "ui.argument_tab_placeholder"
          : this.host.planReview?.()
            ? "ui.map_chat_book_placeholder"
            : this.hero
              ? "ui.map_chat_hero_placeholder"
              : this.hasContext
                ? "ui.map_chat_input_context_placeholder"
                : "ui.map_chat_input_placeholder";
    this.inputEl.setAttr("placeholder", t(key));
    // The research tab takes a claim, not a chat instruction: no references or exploration prompts there.
    this.plusEl.hidden = this.researchMode();
    if (this.plusEl.hidden) this.closePlus(false);
    this.renderImprove();
  }
  /** "Enter 補充" beside the stop key while a turn works and the field has text. */
  private renderSteerHint(): void {
    if (!this.built) return;
    // While the chain waits, Enter with text sends it as a new message that takes over from the continuation.
    const taking = !this.working && this.chainWaitingState !== null;
    const show = (this.working || taking) && this.inputEl.value.trim().length > 0;
    this.steerHintEl.setText(show ? t(taking ? "ui.map_chat_chain_wait_hint" : "ui.map_chat_steer_hint") : "");
    this.steerHintEl.hidden = !show;
    // The model menu in the same box gives way to the hint (its width is set by this class).
    this.el.toggleClass("has-steer-hint", show);
    this.steerHintEl.toggleClass("is-hidden", !show);
    if (this.working) this.inputEl.setAttr("aria-keyshortcuts", "Enter");
    else this.inputEl.removeAttribute?.("aria-keyshortcuts");
    if (show) this.inputEl.setAttr("aria-describedby", "vam-map-chat-steer-hint");
    else this.inputEl.removeAttribute?.("aria-describedby");
    this.renderImprove();
  }
  // ---- "Complete my prompt" -------------------------------------------------------------------------------------------

  /** The key beside Send: only with text in the field and no turn running (the research tab takes a claim, not a prompt). */
  private renderImprove(): void {
    // The field's hint is painted while the window is still being built, before this key exists.
    if (!this.built || !this.improveEl) return;
    const busy = !!this.improveRun;
    const show =
      !!this.host.improvePrompt &&
      !this.working &&
      !this.researchMode() &&
      (busy || this.inputEl.value.trim().length > 0);
    this.improveEl.hidden = !show;
    this.improveEl.toggleClass("is-hidden", !show);
    // The foot (+, model, ⚙) leaves room for the key.
    this.el.toggleClass("has-improve", show);
    this.improveEl.toggleClass("is-busy", busy);
    this.improveEl.setText(t(busy ? "ui.map_chat_improve_busy" : "ui.map_chat_improve"));
    this.improveEl.setAttr("aria-busy", String(busy));
    if (busy) this.improveEl.setAttr("title", t("ui.map_chat_improve_cancel"));
    else this.improveEl.removeAttribute?.("title");
    this.renderImproveBox();
  }
  /** The suggestion above the composer: the fuller text, what it added, "Use this" and "Keep mine"; or the short error line. */
  private renderImproveBox(): void {
    const box = this.improveBoxEl;
    const result = this.improveResult;
    const shown = !!result && !this.researchMode();
    box.hidden = !shown;
    box.toggleClass("is-hidden", !shown);
    if (this.improveBoxFor === result) return;
    this.improveBoxFor = result;
    box.empty();
    if (!result) return;
    box.setAttr("aria-label", t("ui.map_chat_improve_head"));
    box.createDiv({ cls: "vam-map-chat-improve-head", text: t("ui.map_chat_improve_head") });
    if ("error" in result) {
      box.createDiv({ cls: "vam-map-chat-improve-error", text: t("ui.map_chat_improve_failed_0", result.error) });
    } else {
      box.createDiv({ cls: "vam-map-chat-improve-text", text: result.prompt });
      if (result.added)
        box.createDiv({ cls: "vam-map-chat-improve-added", text: t("ui.map_chat_improve_added_0", result.added) });
    }
    const keys = box.createDiv({ cls: "vam-map-chat-improve-keys" });
    if (!("error" in result)) {
      const use = keys.createEl("button", {
        cls: "mod-cta",
        text: t("ui.map_chat_improve_use"),
        attr: { type: "button" }
      });
      use.addEventListener("click", () => this.useImprove(result.prompt));
    }
    const keep = keys.createEl("button", { text: t("ui.map_chat_improve_keep"), attr: { type: "button" } });
    keep.addEventListener("click", () => {
      this.dismissImprove();
      this.inputEl.focus();
    });
  }
  /** A press of the key: asks for a suggestion, or (while one is on its way) cancels it. */
  private improvePressed(): void {
    if (this.improveRun) {
      this.dismissImprove();
      return;
    }
    const draft = this.inputEl.value.trim();
    if (!draft || !this.host.improvePrompt || this.working) return;
    const run = new AbortController();
    this.improveRun = run;
    this.improveResult = null;
    this.renderImprove();
    void this.host.improvePrompt(draft, run.signal).then(
      result =>
        result
          ? this.improveSettled(run, { prompt: result.prompt, added: result.added })
          : this.improveRun === run && this.dismissImprove(),
      (error: unknown) => this.improveSettled(run, { error: errorMessage(error) })
    );
  }
  private improveSettled(run: AbortController, result: { prompt: string; added: string } | { error: string }): void {
    // A cancelled or replaced request says nothing.
    if (this.improveRun !== run || run.signal.aborted) return;
    this.improveRun = null;
    this.improveResult = result;
    this.renderImprove();
  }
  /** "Use this": the suggestion replaces the field's text and the keyboard goes there; nothing is sent. */
  private useImprove(prompt: string): void {
    this.dismissImprove();
    this.inputEl.value = prompt;
    this.renderSteerHint();
    this.inputEl.focus();
    this.inputEl.setSelectionRange(prompt.length, prompt.length);
  }
  /** Ends the request in work (if any) and closes the suggestion. */
  private dismissImprove(): void {
    if (!this.built) return;
    this.improveRun?.abort();
    this.improveRun = null;
    this.improveResult = null;
    this.renderImprove();
  }
  private renderBusy(): void {
    if (!this.built) return;
    this.renderPlaceholder();
    this.renderSteerHint();
    // The turn's own progress is in the AI bubble; this line only says that a plan is being applied.
    this.statusEl.setText(this.applying ? t("ui.map_chat_applying") : "");
    this.el.toggleClass("is-busy", this.working);
    this.bookAskUi?.setBusy(this.working);
    this.refreshNewButton();
    this.sendEl.hidden = this.working;
    this.sendEl.toggleClass("is-hidden", this.working);
    // While the usage notice is open, its own Cancel is the way out: no Stop beside it.
    const stoppable = (this.working && !this.awaitingConsent) || this.chainWaitingState !== null;
    this.el.toggleClass("is-chain-waiting", this.chainWaitingState !== null);
    // Hiding the focused Stop drops the keyboard to the page; once the run is over the message field takes it (C-#14).
    const stopHadFocus = !stoppable && !this.stopEl.hidden && this.host.activeElement() === this.stopEl;
    this.stopEl.hidden = !stoppable;
    this.stopEl.toggleClass("is-hidden", !stoppable);
    if (this.stopWanted && !this.working) this.stopWanted = false;
    else if (this.stopWanted && stoppable) {
      this.stopWanted = false;
      if (this.focusFree()) this.stopEl.focus();
    }
    if (stopHadFocus && !this.working && this.focusFree()) this.inputEl.focus();
    this.renderHint();
    this.host.stateChanged?.();
  }
  /** While a plan waits for its answer a line above the message field says what sending a new message does to it. */
  private renderHint(): void {
    if (!this.built) return;
    const waiting = !this.working && this.pendingPlan() !== null;
    this.hintEl.setText(waiting ? t("ui.map_chat_plan_replace_hint") : "");
    this.hintEl.hidden = !waiting;
    this.hintEl.toggleClass("is-hidden", !waiting);
  }

  /** True when the log is scrolled to its end (or cannot be measured), so a longer reply should keep the end in view. */
  private atEnd(): boolean {
    if (!this.built) return true;
    const gap = this.logEl.scrollHeight - this.logEl.scrollTop - this.logEl.clientHeight;
    return !Number.isFinite(gap) || gap <= 8;
  }
  private scrollToEnd(): void {
    if (this.built) this.logEl.scrollTop = this.logEl.scrollHeight;
  }
}
