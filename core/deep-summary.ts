/**
 * The 深摘要 (level 2 of 全部研究) is kept in the Summary itself: one sentence that stands on its own, a blank line, then 3 to 5
 * points as a list. The card shows the sentence; the whole text is shown on hover and in the note. Pure.
 */
export const DEEP_SUMMARY_MIN_POINTS = 3;
export const DEEP_SUMMARY_MAX_POINTS = 5;
const POINT = /^[-*]\s+/;

/** A sentence followed only by a list, however short (a 深摘要 whose points the user cut, a summary written by hand). */
function sentenceWithList(summary: string): { lead: string; points: string[] } | undefined {
  const [lead, ...rest] = summary
    .split(/\r\n?|\n/)
    .map(line => line.trim())
    .filter(Boolean);
  if (!lead || POINT.test(lead) || !rest.length || !rest.every(line => POINT.test(line))) return undefined;
  return { lead, points: rest.map(line => line.replace(POINT, "")) };
}
/** The sentence and the points of a deep summary; undefined for any other text. */
export function deepSummaryOf(summary: string): { lead: string; points: string[] } | undefined {
  const found = sentenceWithList(summary);
  return found && found.points.length >= DEEP_SUMMARY_MIN_POINTS ? found : undefined;
}
/** A summary of this many characters or more is a 深摘要 paragraph, not the one sentence of 展開 (45 characters at most). */
export const DEEP_SUMMARY_PARAGRAPH_MIN = 60;
/** An AI summary of a card that is no one sentence: the old list form, or the paragraph of today. */
export const isDeepSummary = (summary: string): boolean =>
  !!deepSummaryOf(summary) || summary.trim().length >= DEEP_SUMMARY_PARAGRAPH_MIN;
export const composeDeepSummary = (lead: string, points: readonly string[]): string =>
  `${lead}\n\n${points.map(point => `- ${point}`).join("\n")}`;
/** What the AI, or one line of a list, reads of a summary: the sentence of a deep summary, any other summary as it is. */
export const summaryLead = (summary: string): string => deepSummaryOf(summary)?.lead ?? summary;
/** A card runs the lines of a summary together, so the mark of a list line ("- ") is shown as a bullet. */
const bulletMarks = (summary: string): string => summary.replace(/^[ \t]*[-*][ \t]+(?=\S)/gm, "• ");
/** What a card shows of a summary: the sentence when only a list follows it (the hover has the list), else all of it. */
export const cardSummary = (summary: string): string => sentenceWithList(summary)?.lead ?? bulletMarks(summary);
/** What of a summary with a list is shown above the preview: all of it, only the points when the preview has the sentence, nothing when it has both. */
export function unsaidSummary(summary: string, preview: string): string {
  const deep = sentenceWithList(summary);
  if (!deep || !preview.includes(deep.lead)) return deep ? summary : "";
  return deep.points.every(point => preview.includes(point)) ? "" : deep.points.map(point => `- ${point}`).join("\n");
}
