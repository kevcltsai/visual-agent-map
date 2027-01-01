import { fencedLines } from "./markdown-blocks";
import { isNewSourcesHeading, isOpenQuestionsHeading, isResearchNotesHeading, updateLogKeys } from "./section-aliases";

/**
 * Sections are settled before the look-up, so one of them can end up with nothing but "this was not found" under its heading: the
 * heading then promises an answer the note does not have. The heading goes and the sentence stays, at the end of the section before it,
 * opened with the heading's words so that it still says what was looked for. It is not listed under the open questions: those are for the reader to act on.
 */

const HEADING = /^###\s+(\S(?:.*\S)?|.(?=[\n\r\u2028\u2029]*$))\s*$/;
/** What a reader would miss: a table, a link, a footnote, a picture, code, a heading of its own. */
const CONTENT = /^(?<!^\s+?)\s*(?:>\s*)?(?:\||#{1,6}\s|```|~~~)|\]\(|\[\^|!\[|<\w|https?:/m;
const CALLOUT_TITLE = /^(?<!^\s+?)\s*>\s*\[![^\]]+\].*$/gm;
const LINE_START = /^[ \t>]*(?:[-*+]|\d{1,3}[.)])?[ \t]*/gm;
const SENTENCE = /[^。！？!?.\n]*(?:[。！？!?]+|\.(?=\s|$)|\.(?=\S)[^。！？!?.\n]*|$)+/gm;
const NOT_FOUND =
  /^(?:查無|查无|(?:目前|這次|这次|本次|現有|现有)?(?:資料|资料|來源|来源)不足|(?:目前|這次|这次|本次)?(?:沒有?|没有?|未能?|無法|无法)(?:查到|找到)|not found\b|no (?:source|data|evidence|information)s?\b[^.]*\b(?:found|available)\b|(?:there (?:is|was) )?(?:not enough|insufficient) (?:data|evidence|information)\b|(?:we |i )?(?:could not|couldn't|did not|didn't) find\b)/i;
/** A sentence that only sends the reader to something elsewhere in the note ("the video above can serve as a reference"). */
const POINTER =
  /^(?:上方|下方|上面|下面|上述).{0,12}(?:影片|视频|視頻|圖|图|表)|^the (?:video|picture|figure|table) (?:above|below)\b/i;

/** The sentence goes on to what is known. */
const GOES_ON = /但|不過|不过|然而|已知|\b(?:but|however|although|known)\b/i;
const HAN = /\p{Script=Han}/u;

/** The body with the heading's words in front; a list or a callout gets them on a line of their own. */
function named(name: string, body: string[]): string[] {
  const at = body.findIndex(line => line.trim());
  const colon = HAN.test(name) ? "：" : ": ";
  if (/^\s*(?:>|[-*+]\s|\d{1,3}[.)]\s)/.test(body[at])) return [`${name}${colon.trim()}`, "", ...body.slice(at)];
  const said = body[at]
    .trim()
    .replace(/^(查無|查无)\s*[：:]\s*(?=(\w)?)/, (_all, none: string, latin?: string) => (latin ? `${none} ` : none));
  return [`${name}${colon}${said}`, ...body.slice(at + 1)];
}

const saysOnlyNotFound = (body: string): boolean => {
  if (!body.trim() || CONTENT.test(body)) return false;
  const sentences = (body.replace(CALLOUT_TITLE, "").replace(LINE_START, "").match(SENTENCE) ?? [])
    .map(sentence => sentence.replace(/\*\*|__/g, "").trim())
    .filter(Boolean);
  return (
    sentences.some(sentence => NOT_FOUND.test(sentence)) &&
    sentences.every(sentence => (NOT_FOUND.test(sentence) && !GOES_ON.test(sentence)) || POINTER.test(sentence))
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
  const isEmpty = (index: number): boolean => {
    const { at, name } = heads[index];
    if (!index || standsAlone(name) || standsAlone(heads[index - 1].name)) return false;
    return !awaited.has(name.toLowerCase()) && saysOnlyNotFound(lines.slice(at + 1, heads[index + 1]?.at).join("\n"));
  };
  const parts = heads.map(({ at, name }, index) => {
    const end = heads[index + 1]?.at;
    return isEmpty(index) ? named(name, lines.slice(at + 1, end)) : lines.slice(at, end);
  });
  return [...lines.slice(0, heads[0]?.at), ...parts.flat()].join("\n");
}
