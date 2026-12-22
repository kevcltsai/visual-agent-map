import { sourcesHeadingKeys, type DetailTemplate } from "../../../ai/detail-templates";
import { fencedLines } from "../../../ai/markdown-blocks";
import { eachUrl, urlKeysOf } from "../../web-sources";

/**
 * Quick research writes its note as every other run does, with a link beside each fact, but its search cannot say which page holds
 * which fact. After the writing the program takes those links out and lists the pages at the end (`searched-pages.ts`). Only the
 * citation goes: `（據報，[Site](url)）` becomes `（據報）`, a `[Site](url)` that stands after a sentence goes with its site name, and a
 * link whose text is part of a sentence, a table cell or a list keeps that text. Every other character stays.
 */

/** Stands for one link; the number is its index in `texts`. */
const LINK = "\\uE000\\d+\\uE001";
const LINKS = `${LINK}(?:[ \\t]*(?:[、，,;；/·&]|與|和|及|and)?[ \\t]*${LINK})*`;
const LABEL =
  "(?:(?:詳見|参见|參見|見|见|資料來源|资料来源|來源|来源|出處|出处|引自|轉引自|转引自|出自|取自|[Ss]ources?|[Ss]ee|[Vv]ia|[Ff]rom)[ \\t]*[:：]?[ \\t]*)";
/** An item of a bracket that only names the source, or points back to a link above. */
const CITES = new RegExp(`^[ \\t]*${LABEL}?${LINKS}[ \\t]*$`);
const POINTS_BACK =
  /^[ \t]*(?:[^（()）]{0,40}[ \t]*)?(?:同上(?:一?來源|一?来源)?|同出處|同出处|同前|(?:連結|链接|來源|来源)?(?:同|見|见)上(?:文|方)?(?:連結|链接|來源|来源)?|same (?:source )?as above|ibid\.?|link above)[ \t]*$/i;
/** A line of the sources section that only says where the links are: `CDC、WHO（連結見上文）。` */
const LIST_POINTS_BACK =
  /(?:(?:同|見|见|上)(?:上|文|述|列|方)[^。]{0,12}(?:連結|链接|來源|来源)|(?:連結|链接|來源|来源)[^。]{0,4}(?:同|見|见)(?:上|正文|內文|内文|各)|links? (?:are )?above|(?:see|cited) above)/i;
const ONLY_LINKS = new RegExp(
  `^[ \\t]*(?:[-*+]|\\d+[.)])?[ \\t]*(?:${LABEL}?${LINKS}|[（(](?:據報|据报|reported)[)）]|[ \\t、，,；;。.])+$`
);
/** A link text that says nothing without its link. */
const EMPTY_TITLE =
  /^(?:(?:資料)?來源|(?:资料)?来源|出處|出处|連結|链接|原文|網頁|网页|sources?|links?|here|\[?\d{1,3}\]?)$/i;
/** A line of its own under a fact or a table: `- 出處：[Site](url)`. */
const SOURCE_LINE = new RegExp(`^[ \\t]*(?:>[ \\t]*)*(?:[-*+][ \\t]+)?[（(]?${LABEL}${LINKS}[)）]?[。.]?[ \\t]*$`);
const HOLDS_LINK = new RegExp(LINK);
/** Innermost brackets first, then brackets around brackets. */
const BRACKETS = [/[ \t]*[（(]([^（()）\n]*)[)）]/g, /[ \t]*[（(]((?:[^（()）\n]|[（(][^（()）\n]*[)）])*)[)）]/g];
const ITEMS = /([，,、；;]?)((?:[（(][^（()）]*[)）]|[^，,、；;])*)/g;

function cleanBracket(whole: string, inner: string): string {
  const items = [...inner.matchAll(ITEMS)].filter(item => item[0]);
  const cites = (text: string): boolean => CITES.test(text) || POINTS_BACK.test(text);
  if (!items.some(item => cites(item[2]))) return whole;
  const kept = items.filter(item => item[2].trim() && !cites(item[2]));
  if (!kept.length) return "";
  const text = kept.map((item, index) => (index ? item[1] : "") + item[2]).join("");
  const open = whole.search(/[（(]/);
  return `${whole.slice(0, open + 1)}${text.trim()}${whole.slice(-1)}`;
}

/** After the end of a sentence or a bracket, up to the next stop, table cell or line end. */
const AFTER_SENTENCE = new RegExp(
  `([。！？.!?）)」』])[ \\t]*${LABEL}?${LINKS}[ \\t]*([。.]?)(?=[ \\t]*(?:$|\\|)|(.))`,
  "g"
);
const LABELLED = new RegExp(`(^|[。！？.!?；;）)][ \\t]*)${LABEL}${LINKS}[ \\t]*(?:[。.]|(?=[ \\t]*(?:$|\\|)))`, "g");

function cleanLine(line: string): string {
  let text = line;
  for (const bracket of BRACKETS) text = text.replace(bracket, cleanBracket);
  if (!HOLDS_LINK.test(text)) return text;
  return text
    .replace(LABELLED, (_match, before: string) => before.trimEnd())
    .replace(AFTER_SENTENCE, (match, before: string, stop: string, next: string | undefined) => {
      // `（據報）[Site](url)。` keeps its stop; `第一句。[Site](url)` has one already.
      if (/[）)」』]/.test(before)) return stop || next === undefined ? before + stop : match;
      return before + (next && /[A-Za-z]/.test(next) && before === "." ? " " : "");
    });
}

/**
 * `text` without the links whose address `keep` does not know, and those links in their order. In the sources section a line that
 * held only such links goes. A line that shows a picture or a video, and the line under it (its source), stay as they are, and so
 * do code and lines `previous` (the earlier note) already had.
 */
export function detachLinks(
  text: string,
  keep: (keys: readonly string[]) => boolean,
  markers: readonly string[],
  template: DetailTemplate,
  previous = ""
): { text: string; links: { url: string; title: string }[] } {
  const lines = text.split("\n");
  const code = fencedLines(lines);
  const earlier = new Set(previous.split("\n").map(line => line.trim()));
  const media = (line: string | undefined): boolean => /!\[|<(?:img|video|iframe)\b/i.test(line ?? "");
  const sourceNames = sourcesHeadingKeys(template);
  const links: { url: string; title: string }[] = [];
  const notes = new Set<string>();
  let inSources = false;
  const out = lines.map((line, index) => {
    if (code[index]) return line;
    const heading = /^###[ \t]+(.+?)[ \t]*$/.exec(line);
    if (heading) inSources = sourceNames.has(heading[1].toLocaleLowerCase());
    if (media(line) || media(lines[index - 1]) || (line.trim() && earlier.has(line.trim()))) return line;
    const texts: string[] = [];
    let marked = eachUrl(line, markers, (url, isMarked, match, tail) => {
      if (keep(urlKeysOf(url))) return match + tail;
      let title = "";
      if (match.startsWith("[")) title = /^\[((?:[^[\]\n]|\[[^[\]\n]*\])*)\]\(/.exec(match)?.[1] ?? "";
      else if (/^<a[\s>]/i.test(match)) title = match.replace(/^<a\b[^>]*>/i, "").replace(/<\/a\s*>$/i, "");
      links.push({ url: url.replace(/>+$/, ""), title });
      texts.push(title);
      return `\uE000${texts.length - 1}\uE001${isMarked ? "\uE002" : ""}${tail}`;
    });
    for (const marker of markers) marked = marked.replace(new RegExp(`\uE002[ \\t]*${escape(marker)}`, "g"), "");
    marked = marked.replace(/\uE002/g, "");
    if (inSources && ((texts.length && ONLY_LINKS.test(marked)) || (!texts.length && LIST_POINTS_BACK.test(marked))))
      return undefined;
    if (SOURCE_LINE.test(marked)) return undefined;
    const note = /^[ \t]*\[\^([^\]\s]+)\]:[ \t]*(.*)$/.exec(marked);
    if (note && CITES.test(note[2].replace(/[。.]$/, ""))) {
      notes.add(note[1]);
      return undefined;
    }
    const cleaned = cleanLine(marked).replace(/([ \t]*)\uE000(\d+)\uE001/g, (_match, space: string, at: string) => {
      const title = texts[Number(at)];
      return EMPTY_TITLE.test(title.trim()) ? "" : space + title;
    });
    return texts.length && /^[ \t]*(?:>[ \t]*)*(?:[-*+]|\d+[.)])?[ \t]*$/.test(cleaned) ? undefined : cleaned;
  });
  const joined = out.filter(line => line !== undefined).join("\n");
  return {
    text: notes.size
      ? joined.replace(/\[\^([^\]\s]+)\](?!:)/g, (match, id: string) => (notes.has(id) ? "" : match))
      : joined,
    links
  };
}

const escape = (value: string): string => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
