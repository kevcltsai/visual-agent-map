// What a note's text has inside, by its own headings: the names one sees before opening a card, and the parts that every note has at its
// end (sources, update log). Pure text, no DOM.
import { translate, type TranslationKey } from "../../../i18n";
import { saysNothingNew } from "../../../core/detail-ai-hash";
import { isPlaceholder } from "../../../core/note-placeholder";
import { foldSearchText } from "../../../i18n/han-fold";
import { localSectionNames } from "../../../i18n/section-names";

const LOCALES = ["en", "zh-TW", "zh-CN"] as const;
/** One spelling of a heading, whatever is bold in it and whichever Chinese it is in. */
export const headingKey = (text: string): string => foldSearchText(text.replace(/[*_=`#]/g, "").trim());

function names(keys: readonly TranslationKey[], english: readonly string[], more: readonly string[] = []): Set<string> {
  const said = keys.flatMap(key => LOCALES.map(locale => translate(locale, key)));
  return new Set([...said, ...english, ...english.flatMap(name => localSectionNames(name)), ...more].map(headingKey));
}
interface Known {
  /** The whole answer in a few lines, first in a researched note. */
  conclusion: Set<string>;
  sources: Set<string>;
  log: Set<string>;
  /** Not about the topic itself. */
  other: Set<string>;
}
let known: Known | undefined;
/** Built on first use: it reads the dictionaries. */
function sections(): Known {
  return (known ??= {
    conclusion: names(["detail.core_conclusions"], ["Core conclusions", "Conclusion", "In one sentence"]),
    sources: names(
      ["detail.sources_heading", "note.searched_pages", "note.earlier_research_sources"],
      ["Sources", "Source", "References"],
      ["資料來源", "出處"]
    ),
    log: names(["detail.update_log"], ["Update log", "Research notes"], ["研究備註"]),
    other: names(
      ["detail.research_next", "detail.open_questions_to_check"],
      ["Worth researching next", "Open questions to check"],
      ["待確認", "待確認事項", "AI 建議"]
    )
  });
}

/** Which end part of a note a heading opens. */
export function endPart(heading: string): "sources" | "log" | null {
  const key = headingKey(heading);
  return sections().sources.has(key) ? "sources" : sections().log.has(key) ? "log" : null;
}
/** A part that every note can have: its conclusion, its sources, its log, what is still open. */
export function knownName(heading: string): boolean {
  const key = headingKey(heading);
  return Object.values(sections()).some((names: Set<string>) => names.has(key));
}
/** What stands under the heading of the conclusion of a text, wherever that is; "" without one. */
export function conclusionOf(markdown: string): string {
  const lines = tidyText(markdown).split("\n");
  const from = lines.findIndex(line => /^#{1,6}\s+\S/.test(line) && sections().conclusion.has(headingKey(line)));
  if (from < 0) return "";
  const level = /^#+/.exec(lines[from])![0].length;
  const to = lines.findIndex((line, at) => at > from && (/^(#{1,6})\s/.exec(line)?.[1].length ?? 7) <= level);
  return lines.slice(from + 1, to < 0 ? undefined : to).join("\n");
}
/** A piece of a note as it reads: a link by its words, nothing bold or marked, no picture. */
export const plainWords = (text: string): string =>
  text
    .replace(/!\[[^\]]*\]\([^)]*\)|!\[\[[^\]]*\]\]/g, "")
    .replace(/(?<!\[)\[\[(?<!\[\[[^\]]*?\[\[)(?:[^\]|]*\|)?([^\]]*)\]\]/g, "$1")
    .replace(/(?<!\[)\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/\[\^[^\]]*\]/g, "")
    .replace(/\*\*|__|==|[*`]/g, "")
    .trim();
const withoutComments = (markdown: string): string => markdown.replace(/<!--[\s\S]*?-->|%%[\s\S]*?%%/g, "");
/** Without what is not read: comments and blocks of code. */
export const tidyText = (markdown: string): string =>
  withoutComments(markdown).replace(
    /^[ \t]*(?=(?:```|~~~)[\s\S]*?^[ \t]*(?:```|~~~))(```+|~~~+)[\s\S]*?^[ \t]*\1.*$/gm,
    ""
  );

interface Heading {
  level: number;
  text: string;
}
function headings(markdown: string): Heading[] {
  const found: Heading[] = [];
  let fence = "";
  for (const line of withoutComments(markdown).split("\n")) {
    const mark = /^\s*(```+|~~~+)/.exec(line)?.[1];
    if (mark && (!fence || mark.startsWith(fence))) fence = fence ? "" : mark;
    const heading =
      !fence &&
      /^(#{1,6})\s+((?!\s).+(?:(?<![\s#])|(?<=#)(?=\s+#))|#(?=#*\s*$)|.(?=[\n\r\u2028\u2029]*$))\s*(?:#+\s*)?$/.exec(
        line
      );
    if (heading)
      found.push({
        level: heading[1].length,
        text: plainWords(heading[2])
      });
  }
  return found;
}

/** The names of the parts of a text, on its highest level that has any; what every note has (conclusion, sources, log) is left out. */
export function partsOf(markdown: string): string[] {
  const { conclusion, sources, log, other } = sections();
  const own: Heading[] = [];
  let end = 0;
  for (const heading of headings(markdown)) {
    if (end && heading.level > end) continue;
    const key = headingKey(heading.text);
    end = sources.has(key) || log.has(key) ? heading.level : 0;
    // A date alone is an entry of a log.
    if (end || conclusion.has(key) || other.has(key) || !key || /^\d{4}-\d\d-\d\d$/.test(key)) continue;
    own.push(heading);
  }
  const top = Math.min(...own.map(({ level }) => level));
  return own.filter(({ level }) => level === top).map(({ text }) => text);
}

const wordsOnly = (text: string): string => foldSearchText(text.replace(/[^\p{L}\p{N}]+/gu, ""));
/** Pictures, tables, code and links count, whatever stands around them. */
const HAS_MORE = /!\[|\]\(|```|~~~|^(?<!^\s+?)\s*\|/m;
const isSaid = (text: string, line: string): boolean =>
  !HAS_MORE.test(text) && wordsOnly(plainWords(line)).includes(wordsOnly(plainWords(text)));
/** A text that only says the sentence of the card again, or a part of it, under a heading or not, says nothing more than the card. */
export function saysMore(markdown: string | undefined, line: string): boolean {
  if (!markdown?.trim()) return false;
  const text = markdown
    .replace(/<!--[\s\S]*?-->/g, "")
    .split("\n")
    .filter(each => !/^#{1,6}\s/.test(each))
    .join("\n")
    .trim();
  return !isPlaceholder(text) && (!line || !isSaid(text, line));
}
/** The text without a first paragraph that only says the sentence of the card again. */
export function withoutRepeat(markdown: string, line: string): string {
  const [, before = "", first = ""] =
    /^((?:\s|<!--(?:(?!-->)[\s\S])*-->)*)([^\s#<][\s\S]*?)(?=\n\s*\n|\n#|$)/.exec(markdown) ?? [];
  if (!line || !first) return markdown;
  if (isSaid(first, line)) return markdown.slice(before.length + first.length).trim();
  // A picture or a table right below the sentence, without a blank line between them, stays.
  const rows = first.split("\n");
  const more = rows.findIndex(row => HAS_MORE.test(row));
  const said = rows.slice(0, more).join("\n");
  return more > 0 && isSaid(said, line) ? markdown.slice(before.length + said.length).trim() : markdown;
}

/**
 * The text starts with its own conclusion: the sentence of the card would say it twice. A new card's note has that heading with nothing
 * under it yet; there the sentence of the card is the only conclusion there is.
 */
export function opensWithConclusion(markdown: string): boolean {
  const [first = "", ...lines] = withoutComments(markdown).trim().split("\n");
  const mark = /^(#{1,6})\s+\S/.exec(first)?.[1];
  if (!mark || !sections().conclusion.has(headingKey(first))) return false;
  const next = lines.findIndex(line => (/^(#{1,6})\s/.exec(line)?.[1].length ?? 7) <= mark.length);
  return lines
    .slice(0, next < 0 ? undefined : next)
    .some(line => !/^#{1,6}\s/.test(line) && !saysNothingNew(line.trim()));
}
