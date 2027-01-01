import { latestStoredProof, neutralizeText } from "../../core/book-pipeline/note-sections";
import type { PipelineStage } from "../../core/book-pipeline/model";
import { type LengthReason } from "../../core/book-pipeline/settings";
import { BOOK_CHECK_IDS, isBookCheckId } from "../../core/book-pipeline/proof";
import { bookChapterCalls } from "../../core/book-pipeline/estimate";
import type { BookStructure } from "../../core/book-pipeline/structure";

/**
 * Pure helpers of a single-card rerun at gate 2 (T5): the unverified sources a card names, the one-line instruction "use other
 * sources" (composed by the program, never typed by the model or the owner), and the in-memory comparison that tells whether a
 * rerun changed the result. Nothing here is saved to a note or to the map file.
 */

/** At most this many addresses go into the instruction, each at most {@link MAX_SOURCE_CHARS} characters. */
export const MAX_AVOID_SOURCES = 5;
export const MAX_SOURCE_CHARS = 200;

const ADDRESS = /https:\/\/[^\s<>"'`()[\]\\{}|^]+/g;
const TRAILING = /(?<![.,;:!?，。；：！？、])[.,;:!?，。；：！？、]+$/;

/** Standard https addresses found in some text: parsed, with a host, trailing punctuation cut; anything else is ignored. */
export function httpsAddresses(text: string): string[] {
  const found: string[] = [];
  for (const match of text.matchAll(ADDRESS)) {
    // The normal form (a non-ASCII path becomes %XX), so the length limit counts what the instruction really carries.
    let address: string;
    try {
      const url = new URL(match[0].replace(TRAILING, ""));
      if (url.protocol !== "https:" || !url.hostname) continue;
      address = url.href;
    } catch {
      continue;
    }
    if (Array.from(address).length > MAX_SOURCE_CHARS) continue;
    found.push(address);
  }
  return found;
}

/**
 * Why a card's right-click "rerun this card" cannot be used now ("ok" when it can). Order matters: a rerun in progress is named
 * first (this card or another), then the whole book running, then this card busy with something else, then a chat holding the map.
 */
export type BookRerunMenuReason = "ok" | "this" | "other" | "running" | "blocked";
export function bookRerunMenuReason(input: {
  nodeId: string;
  rerunNodeId?: string;
  active: boolean;
  busyCards: readonly string[];
  blocked: boolean;
}): BookRerunMenuReason {
  if (input.rerunNodeId !== undefined) return input.rerunNodeId === input.nodeId ? "this" : "other";
  if (input.active) return "running";
  if (input.busyCards.includes(input.nodeId)) return "this";
  if (input.blocked) return "blocked";
  return "ok";
}

/** Cleans a list of candidate addresses (untrusted): https only, no repeats, each within the limit, at most five. */
export function cleanAvoidSources(values: readonly unknown[]): string[] {
  const out: string[] = [];
  for (const value of values) {
    if (typeof value !== "string") continue;
    for (const address of httpsAddresses(value)) {
      if (!out.includes(address)) out.push(address);
      if (out.length >= MAX_AVOID_SOURCES) return out;
    }
  }
  return out;
}

/**
 * The one line the plan step (and the author) gets for "use other sources". It is built here from constant words and the cleaned
 * addresses (each a JSON string), so no untrusted sentence is ever part of an instruction.
 */
export function avoidSourcesInstruction(addresses: readonly string[]): string {
  const clean = cleanAvoidSources(addresses);
  const head =
    "Do not rely on sources that could not be opened and checked; use other sources that can be opened and checked.";
  return clean.length ? head + " Not usable: " + clean.map(address => JSON.stringify(address)).join(" ") : head;
}

const FIX_INSTRUCTION_MAX = 1000;
const FIX_ITEM_MAX = 140;
/** The "do not use these" list never takes more than this, so the unmet points always have room. */
const FIX_AVOID_MAX = 450;
/** The research-voice sentences take at most this much of the instruction, each whole up to {@link FIX_VOICE_SENTENCE_MAX}. */
const FIX_VOICE_MAX = 520;
const FIX_VOICE_SENTENCE_MAX = 240;
const oneLine = (value: string, max: number): string =>
  Array.from(value.replace(/\s+/g, " ").trim()).slice(0, max).join("");
/**
 * The automatic redo's one line when the proofread did not pass: constant words plus, for each fact point that did not hold, its
 * checklist text and the verifier's note, each as a JSON string cut to a few hundred characters (so a model sentence is data in
 * quotes, never an instruction line), then the `[!vam-book]` callout type neutralized. Only the author gets it; the proofread never does.
 * Unverified sources become the "do not use these" list of {@link avoidSourcesInstruction}. `voice` is the chapter's research-voice
 * sentences (`researchVoiceSentences`): when V1 is unmet they go first, whole (the proof note cuts them to 60 characters, too short
 * for the author to find and copy the line; live v5 left 5 of 7 in place), in place of the V1 note.
 */
export function proofFixInstruction(
  items: readonly { id: string; type: string; status: string; note: string; sources: readonly string[] }[],
  checklist: readonly { id: string; text: string }[],
  length?: LengthReason,
  voice: readonly string[] = []
): string {
  const failed = items.filter(item => item.type === "fact" && item.status === "unmet");
  const voiceUnmet = items.some(item => item.id === BOOK_CHECK_IDS.voice && item.status === "unmet");
  const voiceIntro =
    "These sentences of the chapter attribute a fact to a vague source or carry research voice (JSON strings, each a whole sentence): for each, @@replace the whole line that holds it, copied exactly, with that line stating the fact as the book's own (or without the sentence); the source belongs only in the sources section. ";
  const quoted: string[] = [];
  let voiceRoom = FIX_VOICE_MAX - voiceIntro.length;
  for (const sentence of voiceUnmet ? voice : []) {
    const point = JSON.stringify(oneLine(sentence, FIX_VOICE_SENTENCE_MAX));
    if (point.length + 1 > voiceRoom) continue;
    quoted.push(point);
    voiceRoom -= point.length + 1;
  }
  const voicePiece = quoted.length ? voiceIntro + quoted.join(" ") + " " : "";
  // The whole-book points (names, research voice, repetition) first: they are short and a long chapter point must not squeeze them out.
  const structure = items
    .filter(item => item.type !== "fact" && item.status === "unmet")
    .filter(item => !(voicePiece && item.id === BOOK_CHECK_IDS.voice))
    .sort((a, b) => Number(isBookCheckId(b.id)) - Number(isBookCheckId(a.id)));
  let sources = cleanAvoidSources(
    items.filter(item => item.type === "fact" && item.status !== "met").flatMap(item => item.sources)
  );
  // Whole pieces only: a cut in the middle of a JSON string would leave an unclosed quote, so what does not fit is left out.
  while (sources.length && avoidSourcesInstruction(sources).length > FIX_AVOID_MAX) sources = sources.slice(0, -1);
  const avoid = avoidSourcesInstruction(sources);
  // Every redo edits the chapter in place (`bookExpandRequirements`): its points are fixed with change blocks, never a rewrite.
  const lead =
    "The chapter failed the fact check on these points (JSON strings; correct each with a @@replace block so it is correct and supported): ";
  const leadStructure =
    "The chapter did not meet these structure points of its checklist (JSON strings; cover them in the chapter text with @@insert or @@replace blocks, not in the sources list): ";
  // The length point is short and fixed (numbers and constant words), so it is reserved first and never squeezed out by long notes.
  // Only a chapter over its ceiling is asked to be shorter (@@replace blocks); a short chapter is never asked for more text.
  const lengthPiece =
    length?.kind === "over"
      ? `The chapter is ${length.measured} ${length.unit} long, over the asked maximum of ${length.max} ${length.unit}: shorten it to at most ${length.max} ${length.unit} with @@replace blocks, dropping repetition and detail first; keep every planned point explained and every picture. `
      : "";
  // A planned point the chapter leaves out: only those points are added, before the ending, and nothing else grows.
  const pointsPiece = items.some(item => item.id === BOOK_CHECK_IDS.points && item.status === "unmet")
    ? "Add only the planned points that are missing, each as its own short explanation in an @@insert block before the ending; do not lengthen or rewrite what is already explained. "
    : "";
  let room = FIX_INSTRUCTION_MAX - avoid.length - 1 - lengthPiece.length - pointsPiece.length - voicePiece.length;
  const piece = (list: typeof items, intro: string): string => {
    const before = room;
    room -= intro.length;
    const points: string[] = [];
    for (const item of list) {
      const text = checklist.find(entry => entry.id === item.id)?.text ?? "";
      // A whole-book point's note is the program's or verifier's exact reason (which name, which phrase): it goes first so a cut keeps it.
      const pair = isBookCheckId(item.id) ? `${item.note} / ${text}` : `${text} / ${item.note}`;
      const point = JSON.stringify(oneLine(pair, FIX_ITEM_MAX * 2));
      if (point.length + 1 > room) break;
      points.push(point);
      room -= point.length + 1;
    }
    if (!points.length) room = before;
    return points.length ? intro + points.join(" ") + " " : "";
  };
  const text = voicePiece + piece(failed, lead) + piece(structure, leadStructure) + pointsPiece + lengthPiece;
  return neutralizeText(text + avoid);
}
/** What a rerun compares: the stage, the issue code and each proof item's id, status and sources. In memory only. */
export interface CardResultSnapshot {
  stage: PipelineStage | undefined;
  issue: string;
  items: string[];
}
export function cardResultSnapshot(
  stage: PipelineStage | undefined,
  issue: string | undefined,
  detail: string
): CardResultSnapshot {
  const proof = latestStoredProof(detail);
  return {
    stage,
    issue: issue ?? "",
    items: (proof?.items ?? []).map(item => [item.id, item.status, ...item.sources].join("|"))
  };
}
/** A card that needs a person before and after, with the same issue code and the same items, ids, statuses and sources. */
export function sameReviewResult(
  before: CardResultSnapshot | undefined,
  after: CardResultSnapshot | undefined
): boolean {
  return (
    !!before &&
    !!after &&
    before.stage === "needs-review" &&
    after.stage === "needs-review" &&
    before.issue === after.issue &&
    before.items.length === after.items.length &&
    before.items.every((item, at) => item === after.items[at])
  );
}

/** The chapter pages of a book: the chapters that have sections, with their chapter number, in reading order. */
export function chapterPagesOf(
  structure: Pick<BookStructure, "chapters" | "sectionsOf">
): { id: string; number: number }[] {
  return structure.chapters.flatMap((id, at) => (structure.sectionsOf(id).length ? [{ id, number: at + 1 }] : []));
}

/**
 * "Rewrite chapter pages only": the pages that will be rewritten and the ones the reader edited by hand (skipped), and the most AI calls
 * of the run: for each page one chapter's calls ({@link bookChapterCalls}, every step) plus the one chapter read-through call.
 */
export function chapterPagesPlan(
  pages: readonly { id: string; number: number; raw: string }[],
  mayRewrite: (raw: string) => boolean
) {
  const rewrite = pages.filter(page => mayRewrite(page.raw));
  const skipped = pages.filter(page => !mayRewrite(page.raw));
  const per = Object.values(bookChapterCalls()).reduce((sum, calls) => sum + calls, 0) + 1;
  return { rewrite, skipped, calls: rewrite.length * per };
}
