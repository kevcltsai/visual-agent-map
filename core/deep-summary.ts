/**
 * The 深摘要 (level 2 of 全部研究) is kept in the Summary itself: one sentence that stands on its own, a blank line, then 3 to 5
 * points as a list. The card shows the sentence; the whole text is shown on hover and in the note. Pure.
 */
export const DEEP_SUMMARY_MIN_POINTS = 3;
export const DEEP_SUMMARY_MAX_POINTS = 5;
const POINT = /^[-*]\s+/;

/** The sentence and the points of a deep summary; undefined for any other text. */
export function deepSummaryOf(summary: string): { lead: string; points: string[] } | undefined {
  const [lead, ...rest] = summary
    .split(/\r\n?|\n/)
    .map(line => line.trim())
    .filter(Boolean);
  if (!lead || POINT.test(lead) || rest.length < DEEP_SUMMARY_MIN_POINTS || !rest.every(line => POINT.test(line)))
    return undefined;
  return { lead, points: rest.map(line => line.replace(POINT, "")) };
}
export const composeDeepSummary = (lead: string, points: readonly string[]): string =>
  `${lead}\n\n${points.map(point => `- ${point}`).join("\n")}`;
/** What a card, or one line of a list, shows of a summary: the sentence of a deep summary, any other summary as it is. */
export const summaryLead = (summary: string): string => deepSummaryOf(summary)?.lead ?? summary;
/** What of a deep summary is shown above the preview: all of it, only the points when the preview has the sentence, nothing when it has both. */
export function unsaidSummary(summary: string, preview: string): string {
  const deep = deepSummaryOf(summary);
  if (!deep || !preview.includes(deep.lead)) return deep ? summary : "";
  return deep.points.every(point => preview.includes(point)) ? "" : deep.points.map(point => `- ${point}`).join("\n");
}
