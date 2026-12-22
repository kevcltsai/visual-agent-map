import { sourcesHeadingKeys, type DetailTemplate } from "../ai/detail-templates";
import { fencedLines } from "../ai/markdown-blocks";
import { eachUrl, urlKeysOf } from "./web-sources";

/**
 * Quick research writes its note as every other run does, with a link beside each fact, but its search cannot say which page holds
 * which fact. After the writing the program takes those links out and lists the pages at the end (`steps/task/searched-pages.ts`). Only the
 * citation goes: `（據報，[Site](url)）` becomes `（據報）`, and a `[Site](url)` that stands after a finished sentence goes with its
 * site name. A link whose text is part of a sentence, a table cell or a list keeps that text; when in doubt the text stays.
 */

const either = (words: string): string => `(?:${words.trim().split(/\s+/).join("|")})`;
/** Stands for one link to take out; the number is its index. */
const LINK = "\uE000\\d+\uE001";
const TOKENS = new RegExp("\uE000(\\d+)\uE001", "g");
/** Where a bracket was taken out. */
const GAP = "\uE003";
const AND = either("[、，,;；/·&] 與 与 和 及 and");
const LINKS = `${LINK}(?:[ \\t]{0,3}${AND}?[ \\t]{0,3}${LINK})*`;
const LABEL = `(?:${either(
  "詳見 详见 參見 参见 另見 另见 見 见 資料來源 资料来源 來源 来源 出處 出处 引自 轉引自 转引自 出自 取自"
)}|(?:\\b(?:sources?|see also|see|via|from|e\\.g\\.),?(?=[ :\uE000])))[ \\t]{0,3}[:：]?[ \\t]{0,3}`;
const RUN = new RegExp(`(${LABEL})?(${LINKS})`, "gi");
/** An item of a bracket that only names the source, or that points back to a link above. */
const CITES = new RegExp(`^(?:${LABEL})?${LINKS}$`, "i");
const POINTS_BACK = new RegExp(
  `^(?:[A-Za-z][\\w .&'-]{0,40} )?${either("同上 同上來源 同上来源 同出處 同出处 同前 來源同上 来源同上 連結同上 链接同上 ibid\\.? same\\ssource\\sas\\sabove")}$|^${either("連結 链接 來源 来源")}${either("見 见")}上(?:文|方)?$|^${either("見 见")}上(?:文|方)?${either("連結 链接 來源 来源")}$`,
  "i"
);
/** Innermost brackets first, then brackets around brackets. */
const BRACKETS = [/[（(]([^（()）]*)[)）]/g, /[（(]((?:[^（()）]|[（(][^（()）]*[)）])*)[)）]/g];
const ITEMS = /([，,、；;]?)((?:[（(][^（()）]*[)）]|[^，,、；;（(]|[（(])*)/g;
/** The words before a bracket that lists the things themselves, not where a statement comes from. */
const LISTS_THINGS = new RegExp(
  `${either("工具 網站 网站 平台 軟體 软件 服務 服务 課程 课程 頻道 频道 書籍 书籍 tools? sites? websites? apps? courses? services?")}$`,
  "i"
);
const STATEMENT_ENDS = /[。！？!?）)」』]$/;
const ABBREVIATION = /(?:^|[\s(（])(?:Dr|Mr|Mrs|Ms|Prof|St|Inc|Ltd|Co|Corp|Jr|Sr|vs|No|etc|e\.g|i\.e|[A-Z])\.$/;
/** The sentence goes on after the link: its text is the subject and stays. */
const GOES_ON =
  /^(?:[a-z]|[是則则為为有在可會会也的以將将由於于提指建認认表稱称說说寫写列給给把讓让都並并及與与和或，,、：:])/;
const LINE_START = /^[ \t>]*(?:(?:[-*+]|\d+[.)])[ \t]+)?$/;
/** A link text that says nothing without its link. */
const EMPTY_TITLE = new RegExp(
  `^(?:${either("來源 来源 資料來源 资料来源 出處 出处 連結 链接 原文 sources? links? \\[?\\d{1,3}\\]?")})?$`,
  "i"
);
/** Words of the sources section that point to links in the text above: `見上文各條連結`, `（連結見上文）`. */
const ABOVE = `(?:${either("見 见 如 同")}?${either("上文 上方 上列 上述 以上 正文 內文 内文 上")}[的之]?[各每]?[條条項项個个]?${either("連結 链接 來源 来源")}|${either("連結 链接 來源 来源")}[皆均都]?${either("同 見 见 如")}${either("上文 上方 上列 上述 上 正文 內文 内文")}|(?:see )?(?:the )?links? (?:cited )?above|(?:cited|linked) above)`;
const STARTS_ABOVE = new RegExp(`^([ \\t]*(?:[-*+][ \\t]+)?)${ABOVE}[ \\t]*[，,。.；;：:]?[ \\t]*`, "i");
const BRACKET_ABOVE = new RegExp(`[（(]${ABOVE}[)）]`, "i");
const UNCHECKED = /[（(](?:據報|据报|reported|reportedly)[)）]/gi;

interface Removed {
  url: string;
  title: string;
}

function cleanBrackets(line: string): string {
  let text = line;
  for (const bracket of BRACKETS)
    text = text.replace(bracket, (whole: string, inner: string, offset: number) => {
      const items = [...inner.matchAll(ITEMS)].filter(item => item[0]);
      const cites = (item: string): boolean => CITES.test(item.trim()) || POINTS_BACK.test(item.trim());
      if (!items.some(item => cites(item[2]))) return whole;
      const kept = items.filter(item => item[2].trim() && !cites(item[2]));
      if (kept.length) {
        const rest = kept.map((item, index) => (index ? item[1] : "") + item[2]).join("");
        return `${whole[0]}${rest.trim()}${whole.slice(-1)}`;
      }
      return inner.split("\uE000").length > 2 &&
        LISTS_THINGS.test(text.slice(Math.max(0, offset - 20), offset).trimEnd())
        ? whole
        : GAP;
    });
  return text.replace(/[ \t]?\uE003/g, "");
}

function cleanRuns(line: string, titles: readonly string[]): string {
  let done = "";
  let at = 0;
  for (const match of line.matchAll(RUN)) {
    const [run, label, links] = match;
    const before = done + line.slice(at, match.index);
    let after = match.index + run.length;
    const rest = line.slice(after).trimStart();
    const next = rest[0] ?? "";
    const ends = !next || next === "|";
    const stops = /[。.；;]/.test(next);
    const start = LINE_START.test(before);
    const said = before.trimEnd();
    const sentence = !start && (STATEMENT_ENDS.test(said) || (said.endsWith(".") && !ABBREVIATION.test(said)));
    const numbers = [...links.matchAll(TOKENS)].map(token => Number(token[1]));
    at = after;
    const goes = label
      ? (sentence || start || /[；;]$/.test(said)) && (ends || stops)
      : sentence
        ? !GOES_ON.test(rest) || numbers.every(index => EMPTY_TITLE.test(titles[index].trim()))
        : numbers.every(index => EMPTY_TITLE.test(titles[index].trim())) &&
          !start &&
          (ends || /[。.，,、；;）)]/.test(next));
    if (!goes) {
      // `一句。[A](a)，[B](b) 則…`: only the last one belongs to the sentence that follows.
      done = before + (sentence && !label ? `\uE000${numbers[numbers.length - 1]}\uE001` : run);
      continue;
    }
    done = said;
    // The sentence had its stop before the citation: the one after it goes.
    if (stops && (start || /[。！？!?.；;]$/.test(said))) after = line.indexOf(next, after) + 1;
    while (/[ \t]/.test(line[after] ?? "")) after++;
    const more = line.slice(after);
    if (more && (/^[|]/.test(more) || (/[A-Za-z.!?)]$/.test(said) && /^[A-Za-z0-9]/.test(more)))) done += " ";
    if (start) done = before;
    at = after;
  }
  return done + line.slice(at);
}

/** Whether most names of `線上字典、WHO` are the titles of links that were taken out. */
function namesPages(text: string, titles: readonly string[]): boolean {
  const plain = (value: string): string => value.toLocaleLowerCase().replace(/[\s。.]+/g, "");
  const known = titles.map(plain).filter(Boolean);
  const names = text
    .replace(/^[ \t]*[-*+][ \t]+/, "")
    .split(/[、，,；;]/)
    .map(plain)
    .filter(Boolean);
  const found = names.filter(name => known.some(title => title.includes(name) || name.includes(title)));
  return !/[《「]/.test(text) && found.length * 2 >= names.length;
}

/** A line of the sources section, or undefined when it only repeats the list the program writes. */
function sourcesLine(line: string, titles: readonly string[]): string | undefined {
  if (line.includes("\uE000")) {
    const rest = line
      .replace(TOKENS, "")
      .replace(UNCHECKED, "")
      .replace(/^[ \t]*(?:[-*+]|\d+[.)])[ \t]+/, "");
    return /^[\s、，,；;。.()（）]*$/.test(rest) ? undefined : line;
  }
  if (BRACKET_ABOVE.test(line)) {
    const rest = line.replace(BRACKET_ABOVE, "");
    return namesPages(rest, titles) ? undefined : rest;
  }
  const above = STARTS_ABOVE.exec(line);
  if (!above) return line;
  const rest = line
    .slice(above[0].length)
    .replace(/^[（(][^（()）]*[)）][。.，,]?[ \t]*/, "")
    .trim();
  return rest ? above[1] + rest : undefined;
}

/**
 * `text` without the links whose address `keep` does not know, and those links in their order. In the sources section a line that
 * only held such links, or only points back to them, goes. A line that shows a picture or a video and its source line stay as they
 * are, and so do code, wikilinks and lines `previous` (the earlier note) already had.
 */
export function detachLinks(
  text: string,
  keep: (keys: readonly string[]) => boolean,
  markers: readonly string[],
  template: DetailTemplate,
  previous = ""
): { text: string; links: Removed[] } {
  const lines = text.split("\n");
  const code = fencedLines(lines);
  const earlier = new Set(previous.split("\n").map(line => line.trim()));
  const media = (line: string | undefined): boolean => /!\[|<(?:img|video|iframe)\b/i.test(line ?? "");
  const credit =
    /^[ \t>*_]*(?:圖片?|图片?|影片|视频|照片|image|picture|photo|video)[ \t]{0,3}(?:來源|来源|sources?|credits?)/i;
  const stays = lines.map(
    (line, index) =>
      code[index] ||
      media(line) ||
      media(lines[index - 1]) ||
      credit.test(line) ||
      (!!line.trim() && earlier.has(line.trim()))
  );
  const links: Removed[] = [];
  const titles: string[] = [];
  const held: string[] = [];
  const hold = (value: string): string => `\uE004${held.push(value) - 1}\uE005`;
  const marked = lines.map((line, index) => {
    if (stays[index]) return line;
    let out = eachUrl(line, markers, (url, isMarked, match, tail) => {
      if (keep(urlKeysOf(url))) return hold(match) + tail;
      const address = url.replace(/>+$/, "");
      let title = "";
      if (match.startsWith("[")) title = /^\[((?:[^[\]\n]|\[[^[\]\n]*\])*)\]\(/.exec(match)?.[1] ?? "";
      else if (/^<a[\s>]/i.test(match)) title = match.replace(/^<a\b[^>]*>/i, "").replace(/<\/a\s*>$/i, "");
      else title = /^https?:\/\/([^/?#]+)/i.exec(address)?.[1] ?? "";
      links.push({ url: address, title });
      titles.push(title);
      return `\uE000${titles.length - 1}\uE001${isMarked ? "\uE002" : ""}${tail}`;
    });
    for (const marker of markers) out = out.split(`\uE002 ${marker}`).join("").split(`\uE002${marker}`).join("");
    return out.replace(/\uE002/g, "").replace(/`[^`]*`|!?\[\[[^\]]*\]\]/g, hold);
  });
  if (!links.length) return { text, links };

  const sourceNames = sourcesHeadingKeys(template);
  const notes = new Set<string>();
  let inSources = false;
  const out = marked.map((line, index) => {
    if (stays[index]) return line;
    const heading = /^###[ \t]+(.+?)[ \t]*$/.exec(line);
    if (heading) inSources = sourceNames.has(heading[1].toLocaleLowerCase());
    const own = inSources && !heading ? sourcesLine(line, titles) : line;
    if (own === undefined) return undefined;
    const note = /^[ \t]*\[\^([^\]\s]+)\]:[ \t]*(.*)$/.exec(own);
    if (note && CITES.test(note[2].replace(/[。.]$/, "").trim())) {
      notes.add(note[1]);
      return undefined;
    }
    const cleaned = cleanRuns(cleanBrackets(own), titles).replace(TOKENS, (_token, at: string) => titles[Number(at)]);
    return own.includes("\uE000") && LINE_START.test(cleaned) ? undefined : cleaned;
  });
  return {
    text: out
      .filter(line => line !== undefined)
      .join("\n")
      .replace(/\[\^([^\]\s]+)\](?!:)/g, (match, id: string) => (notes.has(id) ? "" : match))
      .replace(/\uE004(\d+)\uE005/g, (_token, at: string) => held[Number(at)]),
    links
  };
}
