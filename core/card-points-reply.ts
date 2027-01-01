import { SUMMARY_LIMIT, summaryWidth } from "../ai/result-utils";
import { composeDeepSummary, sentenceWithList, summaryLead, withPointsOf } from "./deep-summary";
import { SUMMARY_MANUAL, summaryLeftByProof, summaryOwner } from "./detail-ai-hash";
import { isPlaceholder } from "./note-placeholder";
import { pointsFromText } from "./points-from";
import { saidPoints } from "./quick-points";
import { followedPreview } from "./repository-note-body";
import type { Note, NotePatch } from "./repository-note-types";
import type { SaidPoint } from "./steps/quick-points/step";

/**
 * The points on the right of a card, written in the same reply as its text (a research, an integration, a merge, a 詳細摘要). They stand in
 * the Summary under its sentence, like those of 淺摘要. Without them the card shows its preview cut into sentences, and that must hold the
 * numbers and doubts of the research: nobody could take anything along from it (the owner, 2026-12-30).
 */

/** A sentence of a concept may be longer than a point: it has to be understood alone (28 English words, as the prompt says). */
const SAYS_WIDTH = 190;

/** The points of a reply; entries of another form are left out. */
export const pointsIn = (value: unknown): SaidPoint[] =>
  (Array.isArray(value) ? (value as unknown[]) : []).flatMap(item => {
    const { name, says } = (item && typeof item === "object" ? item : {}) as { name?: unknown; says?: unknown };
    return typeof says === "string" && says.trim()
      ? [
          {
            name: typeof name === "string" ? name.trim() : "",
            says: says.replace(/(?:(?<!\s)\s+)?\[S\d+\]/g, "").trim()
          }
        ]
      : [];
  });

/** Those that may stand on the card, as they are stored. A number may stand in one when `text` has it. */
export const cardPoints = (said: readonly SaidPoint[], card: { title: string; lead: string; text: string }): string[] =>
  saidPoints(
    said,
    // A paragraph shares its words with every point about the same thing: only a sentence tells that a point says it again.
    { title: card.title, now: summaryWidth(card.lead) <= SUMMARY_LIMIT ? card.lead : "", above: [], under: [] },
    `${card.lead}\n${card.text}`,
    [],
    SAYS_WIDTH
  );

/** The sentence or paragraph with those points under it; as it was when there are none, or when it is more than one paragraph. */
export function withCardPoints(summary: string, points: readonly string[]): string {
  const lead = summaryLead(summary).trim();
  return points.length && lead && !/[\r\n]/.test(lead) ? composeDeepSummary(lead, points) : summary;
}

type Previewed = Pick<Note, "summary" | "preview" | "previewSection" | "previewAutoHash" | "previewInitialized">;
type Card = Parameters<typeof summaryOwner>[0] & Previewed & Pick<Note, "detail" | "pointsFrom">;
/** The preview when it says more than the sentence: a new note's preview repeats that. */
export const previewOf = ({ summary, preview = "" }: Pick<Note, "summary"> & Partial<Pick<Note, "preview">>): string =>
  preview.trim() === summary.trim() || isPlaceholder(preview) ? "" : preview.trim();
/** The user wrote or changed the preview, or nobody can tell who did. */
export const previewIsTheirs = (note: Previewed): boolean =>
  !!previewOf(note) &&
  followedPreview(note.previewSection ?? note.preview, "", note.previewAutoHash, note.previewInitialized === true)
    .preview === null;
type Listed = Parameters<typeof summaryOwner>[0] & Pick<Note, "summary" | "detail" | "pointsFrom">;
/** The user wrote or changed the list under the sentence. */
const listIsTheirs = (note: Listed): boolean =>
  !!sentenceWithList(note.summary) && !pointsFromText(note) && summaryOwner(note) === "user";
/** The user wrote or changed what stands on the right of this card, a list or else the preview: no reply writes over it. */
export const pointsAreTheirs = (note: Card): boolean =>
  sentenceWithList(note.summary) ? listIsTheirs(note) : !pointsFromText(note) && previewIsTheirs(note);

/**
 * The card as a 深度研究 reads it, which works as in 0.41.0: a 詳細摘要 was a paragraph alone then. With the points of the AI under it the
 * request would ask for one short sentence and a list, and the paragraph would be gone. Points read for a card without a text came with
 * a 詳細摘要 too, also over a short one.
 */
export const asBeforePoints = <T extends Card>(note: T): T =>
  sentenceWithList(note.summary) &&
  !pointsAreTheirs(note) &&
  (summaryWidth(summaryLead(note.summary)) > SUMMARY_LIMIT || (!note.detail?.trim() && !!pointsFromText(note)))
    ? { ...note, summary: summaryLead(note.summary), pointsFrom: undefined }
    : note;

/** What a request says of the points of a card: they are asked for anew, so the old ones are not sent, or the user's stay. */
export const askForPoints = (note: Card, summary: string): { summary: string; cardPoints?: true } =>
  pointsAreTheirs(note) ? { summary } : { summary: summaryLead(summary), cardPoints: true };

/** The user's sentence with these points under it; undefined when the points of the card stay as they are. */
export function pointsUnderTheirs(note: Card, points: readonly string[] | undefined): string | undefined {
  if (!points?.length || pointsAreTheirs(note)) return undefined;
  const summary = withCardPoints(note.summary, points);
  return sentenceWithList(summary) ? summary : undefined;
}

/**
 * What a reply writes into the Summary of a card, and whose it is then. `own`: the user wrote the sentence, so it stays and the points go
 * under it. A reply without a point that can be used leaves those the AI read from the old text: 「補上每張卡的重點」 reads the text again.
 */
export function summaryOfReply(
  latest: Card,
  reply: { summary: string; cardPoints: boolean },
  own: boolean
): Pick<NotePatch, "summary" | "summaryTextHash" | "pointsRead"> {
  const points = reply.cardPoints ? sentenceWithList(reply.summary)?.points : undefined;
  if (own) {
    const under = pointsUnderTheirs(latest, points);
    return {
      summary: under ?? latest.summary,
      summaryTextHash: SUMMARY_MANUAL,
      ...(under ? { pointsRead: true } : {})
    };
  }
  if (points) return { summary: reply.summary, pointsRead: true };
  return { summary: pointsFromText(latest) ? withPointsOf(latest.summary, reply.summary) : reply.summary };
}
/** What a proofread leaves of the Summary: a sentence that is the user's stays, points the AI wrote under it are put right. */
export function summaryAfterProof(saved: Card, fixed: string): string {
  if (!summaryLeftByProof(saved)) return fixed;
  const points = pointsFromText(saved) && sentenceWithList(fixed)?.points;
  return points ? composeDeepSummary(summaryLead(saved.summary), points) : saved.summary;
}

/**
 * Whose the summary is that the chat wrote over `note`. It copies the points it was not asked to change: a point the user wrote that
 * stands there word for word is still theirs, so the next research must not take it for one of the AI.
 */
export function keepsTheirPoints(note: Listed, summary: string): boolean {
  const theirs = listIsTheirs(note) ? (sentenceWithList(note.summary)?.points ?? []) : [];
  const now = new Set((sentenceWithList(summary)?.points ?? []).map(point => point.trim()));
  return theirs.some(point => now.has(point.trim()));
}
