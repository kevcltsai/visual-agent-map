import { SUMMARY_LIMIT, summaryWidth } from "../ai/result-utils";
import { composeDeepSummary, sentenceWithList, summaryLead } from "./deep-summary";
import { summaryOwner } from "./detail-ai-hash";
import { pointsFromText } from "./points-from";
import { saidPoints } from "./quick-points";
import type { Note } from "./repository-note-types";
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
      ? [{ name: typeof name === "string" ? name.trim() : "", says: says.replace(/\s*\[S\d+\]/g, "").trim() }]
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

type Card = Parameters<typeof summaryOwner>[0] & Pick<Note, "summary" | "detail" | "pointsFrom">;
/** The user wrote or changed the points of this card: no reply writes others. */
export const pointsAreTheirs = (note: Card): boolean =>
  !!sentenceWithList(note.summary) && summaryOwner(note) === "user" && !pointsFromText(note);

/** What a request says of the points of a card: they are asked for anew, so the old ones are not sent, or the user's stay. */
export const askForPoints = (note: Card, summary: string): { summary: string; cardPoints?: true } =>
  pointsAreTheirs(note) ? { summary } : { summary: summaryLead(summary), cardPoints: true };

/**
 * The Summary to write where the user wrote the sentence: it stays, and the points of the reply stand under it. Undefined: nothing of the
 * reply goes into it.
 */
export function pointsUnderTheirs(note: Card, reply: string): string | undefined {
  const points = sentenceWithList(reply)?.points;
  if (!points || pointsAreTheirs(note)) return undefined;
  const summary = withCardPoints(note.summary, points);
  return summary === note.summary ? undefined : summary;
}
