// What a note's text has inside, by its own headings: the names one sees before opening a card, and the parts that every note has at its
// end (sources, update log). Pure text, no DOM.
import { translate, type TranslationKey } from "../../../i18n";
import { isPlaceholder } from "../../../core/note-placeholder";
import { foldSearchText } from "../../../i18n/han-fold";
import { textWidth } from "./whole-layout";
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
  /** Parts every note can have: they do not say what this one is about. */
  dull: Set<string>;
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
    ),
    dull: names(
      ["detail.background_and_mechanism", "detail.disagreements_and_limits"],
      ["Background and mechanism", "Disagreements and limits", "Limits", "What is still uncertain", "A worked example"],
      [
        "限制",
        "限制與待確認",
        "還不確定的地方",
        "還有爭議的地方",
        "哪裡還有爭議",
        "不確定與爭議處",
        "還不能說死的地方",
        "有爭議的地方",
        "一個完整例子",
        "常見例子對照",
        "照著做的步驟",
        "照著看的例子",
        "怎麼回應",
        "自己怎麼查"
      ]
    )
  });
}

/** Which end part of a note a heading opens. */
export function endPart(heading: string): "sources" | "log" | null {
  const key = headingKey(heading);
  return sections().sources.has(key) ? "sources" : sections().log.has(key) ? "log" : null;
}
/** A heading that does not say what a card is about: left out where names stand for the card, never in the text itself. */
export const isDull = (heading: string): boolean => sections().dull.has(headingKey(heading));

interface Heading {
  level: number;
  text: string;
}
function headings(markdown: string): Heading[] {
  const found: Heading[] = [];
  let fence = "";
  for (const line of markdown.split("\n")) {
    const mark = /^\s*(```+|~~~+)/.exec(line)?.[1];
    if (mark && (!fence || mark.startsWith(fence))) fence = fence ? "" : mark;
    const heading = !fence && /^(#{1,6})\s+(.+?)\s*#*\s*$/.exec(line);
    if (heading)
      found.push({
        level: heading[1].length,
        // As it reads: a link by its words, nothing bold or marked.
        text: heading[2]
          .replace(/\[\[(?:[^\]|]*\|)?([^\]]*)\]\]/g, "$1")
          .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
          .replace(/\[\^[^\]]*\]/g, "")
          .replace(/\*\*|__|==|[*`]/g, "")
          .trim()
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
/** A text that only says the sentence of the card again, under a heading or not, says nothing more than the card. */
export function saysMore(markdown: string | undefined, line: string): boolean {
  if (!markdown?.trim()) return false;
  const text = markdown
    .replace(/<!--[\s\S]*?-->/g, "")
    .split("\n")
    .filter(each => !/^#{1,6}\s/.test(each))
    .join("\n")
    .trim();
  if (isPlaceholder(text)) return false;
  // Pictures and links count, whatever stands around them.
  return !line || /!\[|\]\(/.test(text) || wordsOnly(text) !== wordsOnly(line);
}

/** The text starts with its own conclusion: the sentence of the card would say it twice. */
export function opensWithConclusion(markdown: string): boolean {
  const first = /^(?:<!--[\s\S]*?-->\s*|\s+)*(#{1,6}\s+.+)/.exec(markdown)?.[1];
  return !!first && sections().conclusion.has(headingKey(first));
}

/** Where one line has no room for all of a long name: the word before its colon, which most long ones start with. */
export const shortName = (title: string): string =>
  textWidth(title, 1) > 12 ? (/^(.{2,}?)(?:：|:\s)/.exec(title)?.[1] ?? title) : title;
