import type { StartWay } from "./map-chat-example-tiles";
import type { ChatRoundWork } from "./map-chat-chain-run";
import type { ChatKept } from "./chat-action-writer";
import type { RestoredTopicTurn } from "../../core/topic-chat-records";
import type { ChatBuiltTree } from "../../core/map-chat-plan";
import { t, type TranslationKey } from "../../i18n";
import type { ResearchSwitchItem } from "./web-switch";
import type { ImageCandidate } from "../../core/image-candidates";
import { type MapChatBasis, type ReplyBasis } from "../../core/map-chat-basis";
import { MAP_CHAT_TURN_CHAR_LIMIT, type MapChatContinuationInput } from "../../core/map-chat-context";
import { type MapChatChainEndReason, type MapChatChainState } from "../../core/map-chat-chain";
import type { RecordLineItem, RestoredChainResume } from "../../core/map-chat-records";
import { type ChatBatch, type ChatBatchAnswer } from "../../core/map-chat-batch";
import type { ResumeSummary } from "../../core/map-chat-resume";
import { type MapChatComparison } from "../../core/map-chat-comparison";
import type { MapChatUpgrade } from "../../core/steps/map-chat/step";
import { type BookAsk } from "./map-chat-book-ask";
import { clip as clipLine } from "../../core/clip";
import { COVER_CARD_MS, type CoverStep } from "../../core/cover-hunt";
import type { ModelChoice } from "../../ai/model-resolution";
import type { CardStage } from "./chat-live-stage";
import type { ModelMenuSource } from "./model-menu";
import type { NotesMissing } from "./chat-turn-state";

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
  /** The cover search of the action: the line follows it (see {@link settledLine}). In memory only. */
  covers?: MapChatCovers;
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
  /** The card whose summary was replaced (done), or kept because the AI had not been shown all of it (skipped; see chat-unseen.ts). */
  summaryCard?: string;
  /** The one card the line is about: the panel offers "Locate" while it is on the map. In memory only (the record drops it). */
  nodeId?: string;
  /** The user's own sentences that stayed in a card, and the answer's text without them: the panel offers to take it. In memory only. */
  kept?: ChatKept & { plain: string };
  /** Work the reply started: what comes of it has undo steps of its own. Empty: work the chat does not follow. In memory only. */
  work?: readonly WorkKey[];
}

/** A result line read back from a conversation record. */
export const restoredLine = (line: RecordLineItem): MapChatLine => ({
  status: line.status === "skipped" || line.status === "failed" ? line.status : "done",
  text: line.text,
  ...(line.basis ? { basis: line.basis } : {}),
  ...(typeof line.summaryCard === "string" ? { summaryCard: line.summaryCard } : {})
});
/** A search block that ended with a picture put into its card. */
export function placedImage(block: MapChatImages): MapChatImageItem | undefined {
  return block.state === "ready" ? block.items.find(item => item.inserted) : undefined;
}
/** A canvas picture that did not come: the search was stopped, so it says so instead of "no picture was found". */
export const canvasMissedKey = (blocks: MapChatImages[]): TranslationKey =>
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
export const retryableCheck = (message: MapChatMessage): boolean =>
  !message.stale && !!message.images?.some(block => block.code === "check-timeout" || block.code === "check-failed");
/** Most cards a line names; the rest is a count. */
const NAMED_MAX = 20;
/** How a cover search stands: what is placed, then the cards still empty by reason and by name, then how many keep their cover. */
export function coverWords(block: MapChatCovers): { head: string; more: { text: string; cards?: string }[] } {
  const { state, placed, total, missed, broken, never, tab, unfinished, kept, undone, reason } = block;
  const names = (cards: readonly MapChatCoverCard[]): string => {
    const shown = cards.slice(0, NAMED_MAX).map(card => clip(card.title, 80));
    return shown.join(t("ui.map_chat_kind_choice_topics_separator")) + (cards.length > NAMED_MAX ? "…" : "");
  };
  const head =
    state === "searching"
      ? t("ui.map_chat_covers_searching_0_1", placed, total)
      : state === "failed"
        ? t("ui.map_chat_covers_failed_0_1_2", placed, unfinished, clip(reason ?? "", 160))
        : undone && !placed
          ? t("ui.map_chat_covers_undone_0", undone)
          : state === "stopped"
            ? t("ui.map_chat_covers_stopped_0_1", placed, unfinished)
            : t("ui.map_chat_covers_done_0", placed);
  const rows: [MapChatCoverCard[], string][] = [
    [missed, t("ui.map_chat_covers_missed_0_1", missed.length, Math.round(COVER_CARD_MS / 60_000))],
    [broken, t("ui.map_chat_covers_broken_0", broken.length)],
    [never, t("ui.map_chat_covers_never_0", never.length)],
    [tab, t("ui.map_chat_covers_tab_0", tab.length)]
  ];
  return {
    head,
    more: [
      ...(state === "stopped" && reason ? [{ text: clip(reason, 160) }] : []),
      ...(undone && placed ? [{ text: t("ui.map_chat_covers_undone_0", undone) }] : []),
      ...rows.flatMap(([cards, text]) => (cards.length ? [{ text, cards: names(cards) }] : [])),
      ...(kept && state !== "searching" ? [{ text: t("ui.map_chat_covers_kept_0", kept) }] : [])
    ]
  };
}
/** After this long without a result the line says so: longer than any one step takes that goes well (an AI call is given up at 2 minutes). */
export const COVER_QUIET_MS = 120_000;
/** What a running search is doing and how long ago a step of it last brought something. Only a real result starts the seconds anew. */
export function coverLiveWords({ step, searched, startedAt, movedAt }: MapChatCoverLive, now: number): string {
  if (!step) return t("ui.map_chat_covers_queued");
  const quiet = Math.max(0, now - (movedAt ?? startedAt));
  if (quiet >= COVER_QUIET_MS) return t("ui.map_chat_covers_quiet_0", Math.floor(quiet / 60_000));
  const doing = t(`ui.map_chat_covers_step_${step}`);
  const seconds = Math.floor(quiet / 1000);
  return movedAt === null
    ? t("ui.map_chat_covers_start_0_1", doing, seconds)
    : t("ui.map_chat_covers_live_0_1_2", searched, doing, seconds);
}
/** The same in one line. */
export function coverLine(block: MapChatCovers): string {
  const { head, more } = coverWords(block);
  return [head, ...more.map(row => row.text)].join(t("ui.map_chat_count_separator"));
}
/** The line as it reads now: a picture-search line follows the blocks of its action (one per card); any other line is itself. */
export function settledLine(line: MapChatLine): MapChatLine {
  if (line.covers) {
    const { state, placed, modelLabel } = line.covers;
    return {
      ...line,
      status: state === "failed" ? "failed" : placed || state === "searching" ? "done" : "skipped",
      text: coverLine(line.covers) + (modelLabel ? t("ui.map_chat_model_suffix_0", modelLabel) : "")
    };
  }
  const blocks = line.imageGroup;
  if (!blocks) return line;
  const total = blocks.length;
  const pending = blocks.filter(block => block.state === "searching").length;
  // The model(s) the searches run on, when the blocks know them (a block saved before this was added has none: no suffix).
  const labels = [...new Set(blocks.flatMap(block => (block.modelLabel ? [block.modelLabel] : [])))];
  const model = labels.length ? t("ui.map_chat_model_suffix_0", labels.join(t("ui.map_chat_model_separator"))) : "";
  if (pending) {
    const notFound = blocks.filter(block => block.state !== "searching" && !placedImage(block)).length;
    const text = notFound
      ? t("ui.map_chat_line_images_progress_missed_0_1_2", total - pending, total, notFound)
      : t("ui.map_chat_line_images_progress_0_1", total - pending, total);
    return { ...line, status: "done", text: text + model };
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
  /** A button's sentence, not something the user typed. */
  button?: true;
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
  /** What the chain built so far, and that research of it waits for the user; a retry keeps both. */
  builtTree?: ChatBuiltTree;
  heldResearch?: true;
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
  /** The plan starts research: which kind the button offers instead of the one it would run, and what a press does. */
  otherResearch?: { label: string; pick(): void };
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
  /** `note`: a second, quieter line that says what the option does. `pick` answers false when nothing started: the buttons stay. */
  options: { label: string; note?: string; pick(): unknown }[];
  picked: boolean;
  /** Ways to go on with what the reply built: they do not show while that tree is undone. */
  upgrade?: true;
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
export interface MapChatCoverCard {
  id: string;
  title: string;
}
/** One find_covers: a count and the cards left empty, never a row for each of what may be hundreds of cards. */
export interface MapChatCoverLive {
  /** Null while an earlier search has to end first. */
  step: CoverStep | null;
  searched: number;
  startedAt: number;
  /** When a step last brought a result; null before the first. */
  movedAt: number | null;
}
export interface MapChatCovers {
  /** Cards that are looked for. */
  total: number;
  /** Cards that have a cover and keep it. */
  kept: number;
  /** Cards without a cover that are not looked for: it is turned off, or the card is locked. */
  never: MapChatCoverCard[];
  /** Cards that are not looked for because their tree shows a tab. */
  tab: MapChatCoverCard[];
  placed: number;
  /** Cards whose time ran out: the only reason a card that was looked for stays empty. */
  missed: MapChatCoverCard[];
  /** Cards whose note could not be written. */
  broken: MapChatCoverCard[];
  /** Covers placed here that an undo took off. */
  undone: number;
  /** Cards without an outcome yet; after a stop or a failure, the ones not looked for to the end. */
  unfinished: number;
  state: "searching" | "done" | "stopped" | "failed";
  /** Why the search broke off, or why "look again" did not start. */
  reason?: string;
  modelLabel: string;
  /** What a running search is doing; never saved. */
  live?(): MapChatCoverLive;
  stop?(): void;
  /** Looks again for the cards still without a cover. */
  again?(): void;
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
export const STAGE_ORDER: Record<MapChatStage, number> = {
  preparing: 0,
  consent: 1,
  waiting: 2,
  writing: 3,
  applying: 4
};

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
    /** The card it was saved as. */
    nodeId?: string;
  };
  choices?: MapChatChoices;
  /** More result lines than fit are folded into a count; true while they are all shown. */
  linesOpen?: boolean;
  /** On the last answer of a task: its "Full record and sources" is open (in memory only). */
  recordsOpen?: boolean;
  /** The picture searches the reply asked for (`find_images`), one block per card, oldest first. */
  images?: MapChatImages[];
  /** The cover searches the reply asked for (`find_covers`); in memory only, the result line keeps what came of them. */
  covers?: MapChatCovers[];
  /** On an assistant message: the name of the model that was current when its question was sent; it never changes afterwards. */
  modelLabel?: string;
  /** This turn sent a picture to the AI; `note` is the text shown after "AI looked at this picture" (untrusted, setText only). In memory only. */
  seenImage?: { note: string };
  /** This reply changed the map: the token of its undo step, for the 「復原」 beside it. In memory only, never saved. */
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
  /** On an assistant message: the cards of other maps VAM found by itself and sent with this turn (in memory only, not saved). */
  foundCards?: FoundCards;
  /** On an assistant message: the user's notes this turn read, or that it read none though it was asked to (in memory only, not saved). */
  readNotes?: ReadNotes;
  /** On an assistant message: it built a book outline asked for with the book example, so it offers the book start card (in memory only). */
  bookOffer?: true;
  /** On an assistant message: the question before a book outline (reader and reading time) waiting for its button (in memory only). */
  bookAsk?: BookAsk;
  /** On an assistant message: the reply's upgrade offers, waiting until something it wrote is on the map (in memory only). */
  upgrades?: MapChatUpgrade[];
  /** On an assistant message: the name the AI would give the map, waiting for the user's press (in memory only). */
  nameOffer?: NameOffer;
  /** On an assistant message: the undo step of what it wrote, applied at once or from its plan (in memory only). */
  written?: UndoMark;
  /** On an assistant message: what the research and the expansions it started put on the map, in order (in memory only). */
  landed?: LandedWork[];
  /** What this answer started, to end it when the answer is undone (in memory only). */
  started?: ChatRoundWork;
  /** Expansions this answer started that ended without a card (in memory only). */
  barren?: WorkKey[];
  /** What the record was last told: all this answer did is undone (in memory only). */
  notedUndone?: boolean;
  /** Writes in the conversation's record that all this answer did is undone, or stands again (in memory only). */
  noteUndo?(undone: boolean): void;
  /** Writes the result lines in the conversation's record as they are now, also of an answer read back from it (in memory only). */
  relines?(): void;
  /** The turn of an answer read back from a record. */
  recordTurn?: number;
  /** On an assistant message: it ended early and its finished cards went on the map; while they are there, sending the question again would make them twice. */
  kept?: KeptCards;
  /** On a failed assistant message: what it says once its question went out again (in memory only). */
  record?: string;
}

/** An undo step the conversation speaks of, and whether it is undone now. */
export interface UndoMark {
  step?: object;
  gone?: boolean;
  /** `step` belongs to an earlier answer of the task, which this one goes with. */
  borrowed?: true;
}
/** One piece of work a reply started: the id of a card it researches, or the promise of an expansion. */
export type WorkKey = string | Promise<unknown>;
/** One expansion, or the finding of one researched card, that is on the map. No `step`: it goes with the reply's own. */
export interface LandedWork extends UndoMark {
  of: WorkKey;
  /** The chat told this finding, not an earlier one of the card. */
  told?: boolean;
  /** What the chat told of it, kept while another finding of the card stands in its place. */
  answer?: ChatBatchAnswer;
  /** Its finding was undone or came back. */
  moved?(): void;
}
/** The name the AI would give the map; `step` is there once the user took it. */
export interface NameOffer extends UndoMark {
  title: string;
  take(): void;
}

/** The cards an answer that ended early left on the map (in memory only): `said` stands while they are there, `undone` after an undo. */
export interface KeptCards {
  said: string;
  undone: string;
  /** `undone` once the question went out again: without what to do before a new try. */
  record?: string;
  /** Their undo step, once they are written. */
  step?: object;
  /** That step is undone now. */
  gone?: boolean;
}

/** One task: the question the user sent and the rounds that continued it, with their answers. Only the last answer shows the task's line. */
export interface TaskContext {
  users: MapChatMessage[];
  assistants: MapChatMessage[];
  /** Index of the earlier task this one is a new attempt at (a retried round of a chain that was closed), or null. */
  retryOf: number | null;
  index: number;
}

/** How far the research batch of a task is, from the batch record the chat already keeps (nothing counted anew). */
export interface TaskBatch {
  total: number;
  done: number;
  failed: number;
  phase: "running" | "done" | "partial" | "failed";
  /** It ended, and every finding it brought is undone. */
  undone?: boolean;
  items: { id: string; title: string; status: "done" | "failed" | "running" | "not_run" }[];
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
    /** The reply was undone and not redone: it no longer says that it is done. */
    undone?: boolean;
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
  note: string;
  name: string;
}
/** Where the undo step of a reply is now: the newest step (one undo takes the reply back), undone (it waits for redo), or buried under later steps. */
export type MapChatReplyUndoState = "top" | "undone" | "other";

/** Cards of other maps VAM found for a turn; titles are untrusted (setText only). `cut`: long ones went as their matching parts. */
export interface FoundCards {
  cards: { mapId: string; mapTitle: string; title: string; open: () => void }[];
  cut: boolean;
  /** Their list is unfolded (it stays so when the row is drawn again). */
  shown?: boolean;
}

/** The user's notes a turn read; names are untrusted (setText only). `open` is absent for a note outside this vault. */
export interface ReadNotes {
  notes: { path: string; open?: () => void }[];
  /** The user asked for their notes and none went along. */
  missing?: NotesMissing;
  /** Their list is unfolded (it stays so when the row is drawn again). */
  shown?: boolean;
}

/** The user's own notes as a data source of the open map. */
export interface OwnNotesPort {
  /** How many notes of the user's this vault has, and whether they are a source of this map already. Null: this map takes no sources. */
  state(): { count: number; added: boolean } | null;
  add(): Promise<void>;
  /** Opens 「資料來源」, where a folder or another vault is added. */
  openSources(): void;
}

/** The check of an answer's card against web pages, in words. */
export interface ChatSourceCheck {
  text: string;
  running: boolean;
  /** It came to its end: nothing is left to compare. */
  whole: boolean;
  /** The answer above is not what the card says, and the card is what was checked. */
  otherText: boolean;
  open?: () => void;
}
/** What the panel needs from the view that owns it. */
export interface MapChatHost {
  /** Absent: the ＋ menu has no rows for data sources. */
  ownNotes?: OwnNotesPort;
  /** Title of a topic, or null when it is no longer on the map. */
  topicTitle(id: string): string | null;
  /** The summary of a card ("" when it has none), for the sentence that says what a research will make understood; null when a research does not start from it (`Settings.followSummary`). */
  topicSummary?(id: string): string | null;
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
  /** The saved chat of one card (from its own chat window), oldest first; empty when it has none. Reads only. */
  cardHistory?(id: string): Promise<readonly RestoredTopicTurn[]>;
  /** The user is typing a message to send: the AI process may start waiting for it. Makes no AI call. */
  prewarm?(): void;
  /** The panel asks to send the current draft. */
  send(): void;
  /** The panel asks to stop the running request. */
  stop(): void;
  /** Enter with text while a turn works: the text in the field is a follow-up for the running turn (the view reads the draft). */
  steer?(): void;
  /** The opening screen's secondary button: a new empty map through the name box, no AI. Absent: no button. */
  createEmptyMap?(): void;
  /** Opens the window of one of the opening screen's further ways to start; it asks no AI by itself. Absent: those ways are not shown. */
  startWay?: (way: StartWay) => void;
  /** First install into a vault that already holds many notes: how many (0 = nothing to say), and the user is done with the advice. */
  firstInstallAdvice?: { notes(): number; dismiss(): void };
  /**
   * The one line between the opening screen's message field and its tiles; it opens a finished example (view only, no AI, nothing
   * written). `visible` says whether it shows now (see showExampleEntry), from what is known already; `open` keeps the line;
   * `dismiss` closes it for good; `lookAgain` looks for the AI tools again. Absent: no line.
   */
  exampleEntry?: { visible(): boolean; open(): void; dismiss(): void; lookAgain(): void };
  /**
   * The opening screen's question held back because no AI tool was found. `text` is the kept question ("" for none), `hold` keeps
   * one, `follow` takes over a change of it (written to disk a moment later, at the latest by `settle` or when Obsidian quits),
   * `drop` forgets it.
   */
  savedQuestion?: {
    text(): string;
    hold(text: string): void;
    follow(text: string): void;
    settle(): void;
    drop(): void;
  };
  /** The book start card (the toolbar's "Picture book"), opened from the button under a reply that built a book outline. */
  startBook?(prefill?: { reader?: string; minutes: number }): void;
  /** True when no AI tool is usable: the setup card has opened and the book question must wait. Closing the card puts the cursor back in the message field. Absent: never blocked. */
  bookAiBlocked?(): boolean;
  /** The map already has chapter cards (a card with a parent): a book request then goes to the start card, with no question. Absent: no question. */
  hasChapters?(): boolean;
  /** The map now has the shape a book starts from (one root topic and chapter cards under it). */
  bookReady?(): { ok: true } | { ok: false; reason: "root" | "empty" | "exists" };
  /** A picked upgrade offer: `text` is sent as the user's next message. Absent: no offer is shown. */
  sendUpgrade?(text: string): void;
  /** The newest card with this title; null: there is none. */
  newestCard?(title: string): string | null;
  /** Quick research of one card, at once, told what to check. False: it did not start or brought nothing, so it can be asked again. */
  researchCard?(id: string, words: string): Promise<boolean>;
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
  /** The AI model and reasoning level, shared by the whole app. */
  models: ModelMenuSource;
  /** The model and level of the message that is being worked on, or null. */
  runningModel?(): ModelChoice | null;
  /** What the card `id` says of the research that runs on it, or null while none does. */
  cardStage?(id: string): CardStage | null;
  /** True while a book plan waits for the author: the chat speaks as the chief editor (label, hint of the field). */
  planReview?(): boolean;
  /** The panel opened, closed, folded to the narrow edge or went to the opening screen; the view makes room for it. */
  layoutChanged(open: boolean): void;
  /** The replies that carry an 「復原」 are other ones than before. */
  undoMoved?(): void;
  /** Width in pixels of the side window (the view remembers it). */
  width?(): number;
  /** The widths the pane gives the window for a set width (docked, and laid over a narrow pane); null when the pane is unknown. */
  widths?(setWidth: number): { docked: number; overlay: number } | null;
  /** The user is resizing the side window; `commit` is false while the handle is still being dragged. */
  setWidth?(width: number, commit: boolean): void;
  /** "Retry" on a failed turn: send the same question again. */
  retry?(origin: MapChatOrigin): void;
  /** "Report this problem" on a failed turn. */
  reportProblem?: (message: MapChatMessage) => void;
  /** "Run the ones not done again" on a research batch the chat started that stopped (the message carries the batch). */
  rerunBatch?(message: MapChatMessage): void;
  /** "Skip" and "Look it up again" on the sentences without a source under a finding. */
  skipOpen?(message: MapChatMessage, id: string): void;
  lookUpAgain?(message: MapChatMessage, id: string): void;
  /** "Check the sources" under an answer nobody checked: compares its card with web pages and rewrites nothing. */
  checkSources?(message: MapChatMessage, id: string): void;
  /** What the check of an answer's card came to, or that it runs; undefined: none was made since Obsidian was opened. */
  sourceCheck?(answer: { id: string; text: string; now?: string }): ChatSourceCheck | undefined;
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
  /** The four research switches (web, images, videos, charts), read on every paint; the same settings as everywhere. Absent: no rows. */
  researchSwitches?(): ResearchSwitchItem[];
  /** "Complete it": one AI call on the current model that rewrites `draft` into a fuller instruction. Absent: no key. */
  improvePrompt?(draft: string, signal: AbortSignal): Promise<{ prompt: string; added: string } | null>;
  /** "Apply this conversation automatically" is on (the view owns it; it is never saved). Absent together with `setAutoApply`: no switch. */
  autoApply?(): boolean;
  /** The user (or a reset, a restore, a new conversation) changed the switch; the view uses the new value from the next round on. */
  setAutoApply?(on: boolean): void;
  /** Where the undo step of a written reply is now. */
  replyUndoState?(token: object): MapChatReplyUndoState;
  /** The "Undo this reply" button: undoes exactly that reply when it is the newest step, otherwise changes nothing and says how to undo in order. */
  undoReply?(token: object): Promise<"undone" | "later">;
  /** An answer was undone: what it started and still runs ends, the rounds that go on from it too. */
  stopWorkOf?(work: ChatRoundWork): void;
  /** Whether the conversation can be saved next to this map; `reason` says why not. */
  canSave?(): { ok: true } | { ok: false; reason: string };
  /** Saves the finished turns as a note; resolves with the new note's path, or why it could not be saved. */
  saveTranscript?(turns: MapChatSavedTurn[]): Promise<{ ok: true; path: string } | { ok: false; reason: string }>;
  /** Conversation records are on: the title row shows "New conversation". Absent or false: no button, the panel works as before. */
  recordsEnabled?(): boolean;
  /** The switch "save map AI conversations" turned over in the ⚙ popover, for every map. Absent: no switch there. */
  setRecords?(on: boolean): Promise<void>;
  /** The panel was cleared by "New conversation": the next turn goes into a new record file. */
  newConversation?(): void;
  /** "Resume summary": built from this map's saved records, locally and read only (no AI, no write). Absent: no button. */
  resumeSummary?(): Promise<ResumeSummary>;
  /** "Locate" on a summary item: centres the card on the canvas without writing anything; false when the card is no longer on the map. */
  locateTopic?(id: string): boolean;
  /** Picks these cards on the map as the user's own selection, so the next message sends them whole. */
  selectTopics?(ids: string[]): void;
  /** The user's own sentences an answer had left out may still go: the card is as the answer left it. */
  keptStands?(kept: ChatKept): boolean;
  /** Lets them go. False: nothing was written (the card has changed, or the write failed, which the panel is told). */
  letGo?(kept: ChatKept): Promise<boolean>;
}

const LABEL_LIMIT = 40;
export const clip = (value: string, limit = LABEL_LIMIT): string => clipLine(value, limit);
export const baseName = (path: string): string => path.split("/").at(-1)!.replace(/\.md$/i, "");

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

/** Result lines that are notes: shown, but not counted as results. */
export const chatNoteTexts = (): string[] => [t("ui.map_chat_not_undoable"), t("ui.map_chat_auto_layout_added")];

/** One anchor a pending plan would place (drawn as a dashed dot). */
export interface ChatPreviewAnchor {
  imageId: string;
  x: number;
  y: number;
  note: string;
}
/** One anchor a pending plan would move: the dashed dot is drawn at `x`, `y`, a light link to where the anchor is now. */
export interface ChatPreviewMove {
  imageId: string;
  anchorId: string;
  x: number;
  y: number;
  /** The picture file the position was meant for; a picture replaced by another file is no longer drawn on. */
  imageRef?: string;
}
