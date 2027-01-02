import type { UpdateMode } from "../ai/note-style-recipe";
import { NOTE_LANGUAGES, translate } from "../i18n";
import { LOCAL_NOTHING_NEW } from "../i18n/section-names";
import { contentHash } from "./content-hash";
import { amountsIn } from "./evidence-tokens";
import { deepSummaryOf, sentenceWithList } from "./deep-summary";
import { withoutEarlierText } from "./earlier-text";
import { isPlaceholder } from "./note-placeholder";
import { isBookCardFrontmatter, summaryRegion } from "./repository-note-body";
import type { Note, NotePatch } from "./repository-note-types";
import { withoutMarkersIn } from "./research-plan-region";

/**
 * Frontmatter: the hash of the whole Detail as the AI last wrote it. Any other change to Detail leaves it, so it no longer matches. The box
 * with sentences of an older version is no part of it.
 */
export const DETAIL_AI_HASH_KEY = "detail-ai-hash";
export const detailAiHash = (detail: string): string => `v1:${contentHash(withoutEarlierText(detail))}`;
/** The same key on a Detail an AI wrote that holds sentences of others too: it matches no text, and it names who wrote which (user-words-store). */
export const mixedDetailHash = (detail: string): string => `v2:${contentHash(detail)}`;
export const readDetailAiHash = (value: unknown): string =>
  typeof value === "string" && /^v[12]:[0-9a-f]{14}$/.test(value) ? value : "";

/** Frontmatter: the hash of the numbers of the Summary as the AI last wrote it (other words are no change). One that does not match: the user changed a number. */
export const SUMMARY_AI_HASH_KEY = "summary-ai-hash";
export const summaryAiHash = (summary: string): string => `v1:${contentHash(amountsIn(summary).join(" "))}`;

/** Who wrote a part of the note last; undefined: it has no hash (an older note), or it holds sentences of both. */
export const writtenBy = (hash: string | undefined, now: string): "ai" | "user" | undefined =>
  hash && !hash.startsWith("v2:") ? (hash === now ? "ai" : "user") : undefined;

/** Frontmatter: who owns the whole text of the Summary. `manual`: the user typed it on the card; `v1:<hex>`: the hash of the text the AI last wrote, so any other text is the user's. */
export const SUMMARY_TEXT_HASH_KEY = "summary-text-hash";
export const SUMMARY_MANUAL = "manual";
export const summaryTextHash = (summary: string): string => `v1:${contentHash(summary.trim())}`;
export const readSummaryHashes = (
  fm: Record<string, unknown>
): Required<Pick<Note, "summaryAiHash" | "summaryTextHash">> & Pick<Note, "summaryNeverWritten"> => ({
  // A card an older version made for a book's structure, or as an AI card, is in that state too, with the AI's summary.
  ...(fm["preview-initialized"] === false && !isBookCardFrontmatter(fm) && fm["ai-card"] !== true
    ? { summaryNeverWritten: true }
    : {}),
  summaryAiHash: readDetailAiHash(fm[SUMMARY_AI_HASH_KEY]),
  summaryTextHash:
    fm[SUMMARY_TEXT_HASH_KEY] === SUMMARY_MANUAL ? SUMMARY_MANUAL : readDetailAiHash(fm[SUMMARY_TEXT_HASH_KEY])
});

/** The texts a new note starts with. */
type NewNoteTexts = Pick<NotePatch, "detail" | "thinkingOrigin" | "summary" | "researchMode" | "tagNames"> & {
  /** The summary is the user's own (it came with their file), not the AI's. */
  summaryIsUsers?: boolean;
};

/**
 * The summary fields of a new note. A summary a note is made with (in its body) is the AI's, a card of a book's structure, unless it came
 * with the user's own file (`summaryIsUsers`): AI never writes over that one.
 */
export function newSummaryFields(placeholderText: string, initial: NewNoteTexts): Record<string, unknown> {
  const summary = withoutMarkersIn("summary", initial.summary ?? "");
  return {
    summary: placeholderText,
    "preview-initialized": false,
    ...(summary ? { [SUMMARY_TEXT_HASH_KEY]: initial.summaryIsUsers ? SUMMARY_MANUAL : summaryTextHash(summary) } : {})
  };
}

/**
 * Writes both hashes of a patch; `before` and `after` read the Summary of the note as it was and as it is saved. A program step
 * ("follow-up") on a Summary the user changed leaves it the user's. A summary written without saying by whom has no text hash.
 */
export function patchSummaryHashes(
  fm: Record<string, unknown>,
  patch: NotePatch,
  before: () => string,
  after: () => string
): void {
  const put = (key: string, hash: string | undefined): void => {
    if (hash) fm[key] = hash;
    else if (hash !== undefined) delete fm[key];
  };
  put(SUMMARY_AI_HASH_KEY, patch.summaryAiHash);
  put(SUMMARY_TEXT_HASH_KEY, patch.summaryTextHash);
  if (patch.summary === undefined || patch.summaryTextHash !== undefined) return;
  if (!patch.aiDetail) {
    if (patch.summary !== before()) delete fm[SUMMARY_TEXT_HASH_KEY];
    return;
  }
  for (const [key, hashOf] of [
    [SUMMARY_AI_HASH_KEY, summaryAiHash],
    [SUMMARY_TEXT_HASH_KEY, summaryTextHash]
  ] as const)
    if (patch.aiDetail !== "follow-up" || fm[key] === hashOf(before())) fm[key] = hashOf(after());
}

/** The points of a Summary, for the mark that says where they come from (core/points-from.ts). */
export const pointsHash = (summary: string): string =>
  contentHash((sentenceWithList(summary)?.points ?? []).map(point => point.trim()).join("\n"));
/** The points are still the ones that mark was written for. */
export const pointsStand = (note: { summary?: string; pointsFrom?: string }): boolean =>
  !!note.pointsFrom && note.pointsFrom.split(" ")[1] === pointsHash(note.summary ?? "");

type SummaryState = Partial<
  Pick<
    Note,
    "title" | "summary" | "summaryAiHash" | "summaryTextHash" | "researchOutline" | "summaryNeverWritten" | "pointsFrom"
  >
> & { status?: string };

/**
 * A Summary from before the text was recorded whose numbers are not the ones the AI wrote last. The user changed them, or the map
 * chat of an older version did, which left the record as it was: no proof of who, so a rewrite backs the note up first.
 */
const numbersChanged = (note: SummaryState): boolean =>
  !note.summaryTextHash && writtenBy(note.summaryAiHash, summaryAiHash(note.summary ?? "")) === "user";
/** A proofread makes no backup: it leaves a Summary alone that is, or may be, the user's. */
export const summaryLeftByProof = (note: SummaryState): boolean =>
  summaryOwner(note) === "user" || numbersChanged(note);

/**
 * Whose text the Summary is. "none": there is no text, so the AI may write one. "unknown": a note from before the text was recorded.
 * Text in a note that no summary was ever written to was typed into the file, so it is the user's.
 * A researched card with points and no record is such a note too: light research and 深摘要 wrote them without one.
 * Points the AI read from the text of the card (core/points-from.ts) say nothing about who wrote the sentence over them; points someone
 * put in their place do.
 * Text that only repeats the card's title was put there by an older version with the card.
 */
export function summaryOwner(note: SummaryState): "none" | "ai" | "user" | "unknown" {
  const summary = note.summary ?? "";
  if (!summary.trim() || isPlaceholder(summary)) return "none";
  if (note.summaryTextHash) return note.summaryTextHash === summaryTextHash(summary) ? "ai" : "user";
  if (numbersChanged(note) || note.title?.trim().endsWith(summary.trim())) return "unknown";
  const researched = !!note.status && note.status !== "idea" && note.status !== "error";
  return (note.summaryNeverWritten || (deepSummaryOf(summary) && !pointsStand(note))) &&
    !note.researchOutline &&
    !researched
    ? "user"
    : "unknown";
}

/**
 * The summary whose tags an AI's new one keeps: any but one the AI wrote itself, which may be the very one whose tag hid the
 * words. A summary the user typed carries no hash, so "unknown" stays too.
 */
export const summaryWhoseTagsStay = (note: SummaryState | undefined): string | undefined =>
  note && summaryOwner(note) !== "ai" ? note.summary : undefined;

type DetailState = { detail: string; detailAiHash?: string };

export const matchesAiHash = (note: DetailState): boolean => note.detailAiHash === detailAiHash(note.detail);

/** A line that only stands in a part of the note nobody has written yet. */
export const saysNothingNew = (line: string): boolean =>
  !line ||
  isPlaceholder(line) ||
  NOTE_LANGUAGES.some(language => translate(language, "note.no_new_information") === line) ||
  LOCAL_NOTHING_NEW.includes(line);

/** True when Detail holds nothing of the user's: empty, only placeholders, or exactly what the AI last wrote. */
export const isPureAiDetail = (note: DetailState): boolean =>
  matchesAiHash(note) ||
  note.detail
    .split("\n")
    .map(line => line.trim())
    .every(saysNothingNew);

/** A research run (planned or not; `planned` is false only for the picture-book pipeline) may merge only into a pure AI Detail; any other Detail stays as it is and gets the new findings on top. */
export const plannedUpdateMode = (
  mode: UpdateMode | undefined,
  planned: boolean,
  note: DetailState
): UpdateMode | undefined => (planned && (mode ?? "merge") === "merge" && !isPureAiDetail(note) ? "top" : mode);

/** Whether the summary in a note's text is still word for word what the AI wrote there. */
export function aiWroteSummary(content: string): boolean {
  const region = summaryRegion(content);
  if (!region) return false;
  const summary = content.slice(region.from, region.to).split(/^> \[!/m)[0];
  return /^summary-text-hash:[ \t]*["']?(v1:[0-9a-f]+)/m.exec(content)?.[1] === summaryTextHash(summary);
}
