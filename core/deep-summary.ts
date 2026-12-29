/**
 * The 深摘要 (level 2 of 全部研究) is kept in the Summary itself: one sentence that stands on its own, a blank line, then its
 * points as a list, as many as there are to tell. The card shows the sentence; the whole text is shown on hover and in the note. Pure.
 */
const POINT = /^[-*]\s+/;
const OLD_LIST = 3;

/** A sentence followed only by a list, however short (a 深摘要 whose points the user cut, a summary written by hand). */
export function sentenceWithList(summary: string): { lead: string; points: string[] } | undefined {
  const [lead, ...rest] = summary
    .split(/\r\n?|\n/)
    .map(line => line.trim())
    .filter(Boolean);
  if (!lead || POINT.test(lead) || !rest.length || !rest.every(line => POINT.test(line))) return undefined;
  return { lead, points: rest.map(line => line.replace(POINT, "")) };
}
/**
 * The sentence and the points of a deep summary, one point or many; undefined for any other text. Its mark is the empty line VAM writes
 * between the two. A few lines right under a sentence were typed by hand and stay one text with it; from OLD_LIST on they are the list
 * an older version may have written without that line.
 */
export function deepSummaryOf(summary: string): { lead: string; points: string[] } | undefined {
  const found = sentenceWithList(summary);
  return found &&
    (found.points.length >= OLD_LIST || /^[^\n]+\n[^\S\n]*\n/.test(summary.trim().replace(/\r\n?/g, "\n")))
    ? found
    : undefined;
}
export const composeDeepSummary = (lead: string, points: readonly string[]): string =>
  `${lead}\n\n${points.map(point => `- ${point}`).join("\n")}`;
/** A point that has a name, as it stands in the file: "**Name**: sentence". */
export const namedPoint = (name: string, says: string): string =>
  name ? `**${name}**${/\p{Script=Han}/u.test(name + says) ? "：" : ": "}${says}` : says;
/** The two parts of a line written like that, still with their other marks. */
export function nameOfPoint(line: string): { name: string; says: string } | undefined {
  const found = /^\*\*((?:(?!\*\*).)+?)(?:\*\*\s*[：:]|[：:]\s*\*\*)\s*(\S.*)$/.exec(line.trim());
  return found ? { name: found[1].trim(), says: found[2] } : undefined;
}
/** A new sentence for a deep summary keeps its points, unless it brings a list of its own. */
export function withPointsOf(old: string, now: string): string {
  const deep = deepSummaryOf(old);
  return deep && now.trim() && !sentenceWithList(now)
    ? composeDeepSummary(now.trim().replace(/\s+/g, " "), deep.points)
    : now;
}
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
