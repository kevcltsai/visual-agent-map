import { fencedLines } from "./markdown-blocks";
import { isNewSourcesHeading, isOpenQuestionsHeading, isResearchNotesHeading, updateLogKeys } from "./section-aliases";

/**
 * Sections are settled before the look-up, so one of them can end up with nothing but "this was not found" under its heading: the
 * heading then promises an answer the note does not have. The heading goes and the sentence stays, at the end of the section before it.
 * It is not listed under the open questions: those are for the reader to act on.
 */

const HEADING = /^###\s+(.+?)\s*$/;
/** What a reader would miss: a table, a link, a footnote, a picture, code, a heading of its own. */
const CONTENT = /^\s*(?:>\s*)?(?:\||#{1,6}\s|```|~~~)|\]\(|\[\^|!\[|<\w|https?:/m;
const CALLOUT_TITLE = /^\s*>\s*\[![^\]]+\].*$/gm;
const LINE_START = /^[ \t>]*(?:[-*+]|\d{1,3}[.)])?[ \t]*/gm;
const SENTENCE = /[^。！？!?.\n]*(?:[。！？!?]+|\.(?=\s|$)|\.(?=\S)[^。！？!?.\n]*|$)+/gm;
const NOT_FOUND =
  /^(?:查無|查无|(?:目前|這次|这次|本次|現有|现有)?(?:資料|资料|來源|来源)不足|(?:目前|這次|这次|本次)?(?:沒有?|没有?|未能?|無法|无法)(?:查到|找到)|not found\b|no (?:source|data|evidence|information)s?\b[^.]*\b(?:found|available)\b|(?:there (?:is|was) )?(?:not enough|insufficient) (?:data|evidence|information)\b|(?:we |i )?(?:could not|couldn't|did not|didn't) find\b)/i;
/** A sentence that only sends the reader to something elsewhere in the note ("the video above can serve as a reference"). */
const POINTER =
  /^(?:上方|下方|上面|下面|上述).{0,12}(?:影片|视频|視頻|圖|图|表)|^the (?:video|picture|figure|table) (?:above|below)\b/i;

const saysOnlyNotFound = (body: string): boolean => {
  if (!body.trim() || CONTENT.test(body)) return false;
  const sentences = (body.replace(CALLOUT_TITLE, "").replace(LINE_START, "").match(SENTENCE) ?? [])
    .map(sentence => sentence.replace(/\*\*|__/g, "").trim())
    .filter(Boolean);
  return (
    sentences.some(sentence => NOT_FOUND.test(sentence)) &&
    sentences.every(sentence => NOT_FOUND.test(sentence) || POINTER.test(sentence))
  );
};

const standsAlone = (heading: string): boolean =>
  isOpenQuestionsHeading(heading) ||
  isNewSourcesHeading(heading) ||
  isResearchNotesHeading(heading) ||
  updateLogKeys().has(heading.toLowerCase());

/** `detail` without the headings of sections that only say nothing was found. The first section stays, and those in `keep` (a picture is on its way). */
export function foldEmptySections(detail: string, keep: readonly string[] = []): string {
  const lines = detail.split("\n");
  const code = fencedLines(lines);
  const heads = lines.flatMap((line, at) => {
    const name = code[at] ? undefined : HEADING.exec(line)?.[1];
    return name ? [{ at, name }] : [];
  });
  const awaited = new Set(keep.map(name => name.trim().toLowerCase()));
  const folded = new Set(
    heads
      .filter(({ at, name }, index) => {
        if (!index || standsAlone(name) || standsAlone(heads[index - 1].name)) return false;
        return (
          !awaited.has(name.toLowerCase()) && saysOnlyNotFound(lines.slice(at + 1, heads[index + 1]?.at).join("\n"))
        );
      })
      .map(({ at }) => at)
  );
  if (!folded.size) return detail;
  // The blank line above the heading already parts the sentence from the section before; the one below it goes with the heading.
  return lines.filter((line, at) => !folded.has(at) && !(folded.has(at - 1) && !line.trim())).join("\n");
}
