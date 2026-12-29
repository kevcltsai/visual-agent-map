import { normalNumber, numberTokens } from "./evidence-tokens";
import type { MapAiMode, ReasoningLevel, ResearchDepth, ResearchMode } from "../ai/types";

/** What a chat-started research batch was asked to do (the fields `startMultiResearch` takes from the chat, plus a one-off model). */
export interface ChatBatchRequest {
  mapAiMode: MapAiMode;
  researchMode: ResearchMode;
  researchDepth: ResearchDepth;
  requirements: string;
  imageSearch: boolean;
  /** "This time" overrides from the user's words (never settings); kept so a rerun of the batch repeats them. Present only when true. */
  imagesOff?: true;
  videosRequired?: true;
  videosOff?: true;
  /** Their words asked for the text to be compared with its pages. */
  check?: true;
  rewrite?: true;
  /** 「不要用我的筆記」: these cards are researched without the map's data sources, a rerun too. */
  noSources?: true;
  model?: string;
  /** The current model when the batch first started: the cards run on it, a rerun too. */
  batchModel?: string;
  /** The reasoning level when the batch first started, kept like `batchModel` (absent in older records: the current one). */
  batchReasoning?: ReasoningLevel;
}
export interface ChatBatchTopic {
  id: string;
  title: string;
}
/** A research batch a chat turn started: which cards, how each came out so far, and whether the batch has ended. */
export interface ChatBatch {
  turn: number;
  topics: ChatBatchTopic[];
  succeeded: string[];
  failed: string[];
  ended: boolean;
  request: ChatBatchRequest;
  /** What the research found out, told under the reply that started it. */
  answers?: ChatBatchAnswer[];
  /** Cards whose finding was undone and not redone: it is not on the map, so it is not told either. */
  undone?: string[];
}
/** The findings that are on the map. */
export const standingAnswers = (batch: ChatBatch | undefined): ChatBatchAnswer[] =>
  (batch?.answers ?? []).filter(answer => !batch?.undone?.includes(answer.id));
/** The finding of this card was undone, or came (back). */
export function markFindingUndone(batch: ChatBatch, id: string, undone: boolean): void {
  batch.undone = [...(batch.undone ?? []).filter(other => other !== id), ...(undone ? [id] : [])];
}
/** One researched card's finding, as its note says it. */
export interface ChatBatchAnswer {
  id: string;
  title: string;
  text: string;
  /** The sentences of its note no source was found to hold, until the user has them looked up again or lets them be. */
  open?: string[];
  /** They were looked up again and still have no source: said once more, without a button that would lead nowhere. */
  again?: true;
  /** Nobody checked the sources of this answer: a quick research never does, a full one leaves it to the user, with web research off nothing was looked up, or the check did not happen. */
  unproved?: "quick" | "full" | "offline" | "unchecked";
  /** The card was researched again somewhere else and now says this; `open` and `unproved` are then about these words. */
  now?: string;
  /** They are being looked up again now (in memory only: a reload brings the choice back). */
  looking?: true;
  /** What the last look-up again came to (in memory only). Never "found": the sentence may have been taken out instead. */
  outcome?: ChatLookOutcome;
}
export type ChatLookOutcome =
  /** `reason`: why the AI service did not answer, when that is the cause. */
  | { kind: "failed"; reason?: string }
  /** The card was written again, but its sources were not checked: what was open is still open. */
  | { kind: "unchecked"; was?: string; now?: string }
  | { kind: "same" }
  /** The same answer, and its sentences now have a source. */
  | { kind: "backed" }
  /** `was` and `now`: the one number that changed, when it is exactly one. */
  | { kind: "changed"; was?: string; now?: string };

const TIMES: Record<string, number> = { 百: 1e2, 千: 1e3, 萬: 1e4, 万: 1e4, 億: 1e8, 亿: 1e8 };
const AMOUNT = /(\d[\d,]*(?:\.\d+)?)\s*([百千]?[萬万億亿]?)/g;

/** The words around the numbers of a finding, and each number as written with what it is worth ("1.2 萬" is 12,000). */
function amounts(text: string): { words: string; numbers: { shown: string; value: number }[] } {
  const numbers: { shown: string; value: number }[] = [];
  const words = text.normalize("NFKC").replace(AMOUNT, (shown: string, number: string, scale: string) => {
    const value = [...scale].reduce((sum, mark) => sum * TIMES[mark], Number(number.replace(/,/g, "")));
    numbers.push({ shown: shown.trim(), value: Number(value.toPrecision(12)) });
    return "#";
  });
  return { words: words.replace(/\s+/g, ""), numbers };
}
/**
 * How a finding changed after it was looked up again. "A became B" is only said when one number is all that changed: with other
 * words around it, it may be another thing, another unit or the same amount written another way.
 */
export function lookOutcome(before: string, after: string, backed = false): ChatLookOutcome {
  if (before.trim() === after.trim()) return { kind: backed ? "backed" : "same" };
  const [old, fresh] = [amounts(before), amounts(after)];
  if (old.words !== fresh.words) return { kind: "changed" };
  const changed = old.numbers.flatMap(({ shown, value }, at) =>
    value === fresh.numbers[at].value ? [] : [{ was: shown, now: fresh.numbers[at].shown }]
  );
  return { kind: "changed", ...(changed.length === 1 ? changed[0] : {}) };
}
/** Whether the note (`detail`, without its log) still gives every number of these sentences. */
export function stillSaid(sentences: readonly string[], detail: string): boolean {
  const inNote = new Set(numberTokens(detail).map(normalNumber));
  const numbers = sentences.flatMap(numberTokens).map(normalNumber);
  return numbers.length > 0 && numbers.every(number => inNote.has(number));
}
/**
 * The sentences without a source whose number the finding still gives although the note (`detail`, without its log) has lost it:
 * the look-up took the sentence out and left the number in the summary, which has no source for it either.
 */
export function leftInFinding(finding: string, open: readonly string[], detail: string): string[] {
  const inNote = new Set(numberTokens(detail).map(normalNumber));
  const told = new Set(numberTokens(finding).map(normalNumber));
  return open.filter(sentence =>
    numberTokens(sentence)
      .map(normalNumber)
      .some(number => told.has(number) && !inNote.has(number))
  );
}
/** More sentences than this are only counted. */
export const CHAT_OPEN_LIMIT = 3;
/** The most that are kept for one finding. */
export const CHAT_OPEN_KEPT = 20;
/** How many findings the chat shows; the other cards are only counted. */
export const CHAT_ANSWER_LIMIT = 3;
export const CHAT_ANSWER_CHARS = 600;

/**
 * The researched cards whose findings answer the request: a card above others of the batch was written from them, so only the
 * topmost ones speak.
 */
export function answeringCards(ids: readonly string[], parentOf: (id: string) => string | null | undefined): string[] {
  const batch = new Set(ids);
  return ids.filter(id => {
    const seen = new Set<string>([id]);
    for (let up = parentOf(id); up && !seen.has(up); up = parentOf(up)) {
      if (batch.has(up)) return false;
      seen.add(up);
    }
    return true;
  });
}

/**
 * The sentences without a source that the finding rests on: they share a number with it, or one holds the other. The others stay in
 * the reason window of the card; the chat only asks about what it just told. A sentence of the finding itself whose numbers all
 * stand elsewhere in the note (`detail`, without its log) is backed there, so the finding is not called a guess for it; nor is it
 * for a number that another listed sentence (`left` included: those named for another reason) already names.
 */
export function openInFinding(
  finding: string,
  open: readonly string[],
  detail: string,
  left: readonly string[] = []
): string[] {
  const flat = (text: string): string => text.normalize("NFKC").replace(/\s+/g, "");
  const whole = flat(finding);
  const told = new Set(numberTokens(finding).map(normalNumber));
  const backed = new Set(
    numberTokens(open.reduce((text, sentence) => text.replaceAll(sentence, " "), detail)).map(normalNumber)
  );
  const ofFinding = (sentence: string): boolean => whole.includes(flat(sentence)) || flat(sentence).includes(whole);
  for (const sentence of [...open, ...left])
    if (!ofFinding(sentence)) for (const number of numberTokens(sentence)) backed.add(normalNumber(number));
  return open.filter(sentence => {
    if (!flat(sentence)) return false;
    const numbers = numberTokens(sentence).map(normalNumber);
    if (ofFinding(sentence)) return !numbers.length || numbers.some(number => !backed.has(number));
    return numbers.some(number => told.has(number));
  });
}

/** Adds a card's finding, in place of the one an earlier run of the card gave. */
export function setChatBatchAnswer(batch: ChatBatch, answer: ChatBatchAnswer): void {
  const at = (batch.answers ??= []).findIndex(item => item.id === answer.id);
  if (at < 0) batch.answers.push(answer);
  else batch.answers[at] = answer;
}
export interface ChatBatchSummary {
  total: number;
  done: number;
  failed: number;
  /** Cards that neither succeeded nor failed (stopped or never reached). */
  notRun: number;
  /** Every card that did not succeed, in batch order. */
  pending: ChatBatchTopic[];
  /** The batch was read back from a record and has no end: the plugin was reloaded while it ran. */
  interrupted: boolean;
}

/** How the batch stands, or null when every card succeeded (nothing to tell). */
export function summarizeChatBatch(batch: ChatBatch, restored: boolean): ChatBatchSummary | null {
  const done = new Set(batch.succeeded);
  const failed = new Set(batch.failed.filter(id => !done.has(id)));
  const pending = batch.topics.filter(topic => !done.has(topic.id));
  if (!pending.length) return null;
  const failedCount = pending.filter(topic => failed.has(topic.id)).length;
  return {
    total: batch.topics.length,
    done: batch.topics.length - pending.length,
    failed: failedCount,
    notRun: pending.length - failedCount,
    pending,
    interrupted: restored && !batch.ended
  };
}

/** A card came out: a success clears an earlier failure; a failure never undoes a success. Other statuses change nothing. */
export function markChatBatchTopic(batch: ChatBatch, id: string, status: "succeeded" | "failed" | "stopped"): void {
  if (status === "succeeded") {
    if (!batch.succeeded.includes(id)) batch.succeeded.push(id);
    batch.failed = batch.failed.filter(item => item !== id);
  } else if (status === "failed" && !batch.succeeded.includes(id) && !batch.failed.includes(id)) batch.failed.push(id);
}
