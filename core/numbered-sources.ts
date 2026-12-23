import { type DetailTemplate, sourcesHeadingKeys } from "../ai/detail-templates";
import { fencedLines } from "../ai/markdown-blocks";
import { nothingNewSentences } from "../ai/section-locale";
import { isLightResearch } from "../ai/task-policy";
import type { TaskContext } from "../ai/types";
import { isNewSourcesHeading, updateLogKeys } from "../ai/section-aliases";
import { type ContentLanguage, translateNote } from "../i18n";
import { EMPTY_TITLE } from "./detach-links";
import { siteOf, withoutFragments } from "./source-quotes";
import { webUrlKey, webUrlsIn } from "./web-sources";

/**
 * The note's rule for sources: the text carries only numbers, the sources section lists what they stand for. The AI writes a link beside
 * a statement; here each page becomes one footnote, whichever note style wrote it. The page sentences (source-quotes.ts) can only stand
 * under a footnote, so a note without them also loses those.
 *
 * `（[Site](url)）` and a `[Site](url)` after a finished sentence or alone in a cell of a sources column become `[^n]`. A link whose words are
 * part of the sentence, or the content of any other cell, keeps the words and gets the number after them. Left alone: code, headings, pictures and their credit lines, videos, a line or list item that is only a
 * link (there the link is the content), and what stood in the note before this run (`own`: the user may have written it), except a source in
 * brackets, which moves to the list with its name.
 */
export interface NumberedSourcesInput {
  language: ContentLanguage;
  template: DetailTemplate;
  /** The note before this run. */
  own?: string;
}

/**
 * Research and integration write the note's rule; an edit the user asked for changes only what they asked. Quick research has no link
 * beside a sentence (searched-pages.ts), a merge keeps its sources' own form, a picture book places its own, and an adaptive answer has no sections.
 */
export const numbersWanted = (context: TaskContext): boolean =>
  !isLightResearch(context) &&
  !context.searchOnly &&
  !context.sourceCheck &&
  !context.bookPictures &&
  context.detailFormat !== "adaptive" &&
  (context.mode === "synthesize" ||
    ((context.mode ?? "task") === "task" && (context.researchMode !== "local" || !!context.lookup)));

const OPEN = "\uE000";
const CLOSE = "\uE001";
const MASK = "\uE002";
const LOCALES: ContentLanguage[] = ["zh-TW", "zh-CN", "en"];
const lower = (value: string): string => value.trim().toLocaleLowerCase();

const LINK_TEXT = String.raw`\[((?:[^[\]\n]|\[[^[\]\n]*\])*)\]`;
const ADDRESS = String.raw`https?:\/\/(?:[^\s()<>]|\((?:[^\s()<>]|\([^\s()<>]*\))*\))+`;
const LINK = new RegExp(
  String.raw`${LINK_TEXT}\(\s*(?:<(https?:\/\/[^>\n]*)>|(${ADDRESS}))(?:\s+(?:"[^"\n]*"|'[^'\n]*'))?\s*\)`,
  "gi"
);
/** What may hold a link that is no citation: inline code, `[![picture](a)](b)`, a picture or embed, a wikilink, an HTML tag. */
const PROTECTED = new RegExp(
  [
    "`+[^`\\n]*`+",
    String.raw`\[!\[[^\]\n]*\]\([^)\n]*\)[^\]\n]*\]\([^)\n]*\)`,
    String.raw`!${LINK_TEXT}\([^)\n]*\)`,
    String.raw`!?\[\[[^\]\n]*\]\](?!\()`,
    String.raw`<a\s[^\n]*?<\/a\s*>`,
    String.raw`<(?!https?:)[A-Za-z/][^>\n]*>`
  ].join("|"),
  "gi"
);
const VIDEO = /^https?:\/\/(?:[\w-]+\.)*(?:youtube(?:-nocookie)?\.com|youtu\.be|vimeo\.com)\//i;
const PICTURE_LINE = /^[ \t>]*(?:!\[|\[!\[|<img\b)/i;

const TOKEN = `${OPEN}\\d+${CLOSE}`;
const JOIN = "[ \\t]*(?:[、，,;；/·&]|和|與|与|及|\\band\\b)?[ \\t]*";
const LINKS = `${TOKEN}(?:${JOIN}${TOKEN})*`;
const LABEL =
  "(?:(?:詳見|详见|參見|参见|參考|参考|見|见|資料來源|资料来源|來源|来源|出處|出处|引自|sources?|see|via|from)[ \\t]*[:：]?[ \\t]*)";
/** A bracket that only names sources, with the space before it. */
const IN_BRACKETS = new RegExp(`[ \\t]*[（(][ \\t]*${LABEL}?(${LINKS})[ \\t]*[）)]`, "gi");
const RUN = new RegExp(`(${LABEL})?(${LINKS})`, "gi");
const NUMBERS = new RegExp(`${OPEN}(\\d+)${CLOSE}`, "g");
const LEAD = /^[ \t>]*(?:(?:[-*+]|\d+[.)])[ \t]+(?:\[[ xX]\][ \t]+)?)?/;
const SENTENCE_END = /(?:[。！？；!?…」』）)”"]|[^\s.]{2}\.|\[\^[^\]\s]+\])$/;
const ENDS = /^[ \t]*(?:$|\||[。，；、,.;）)（(])/;
/** What follows a name that is the subject of its sentence: there the link is words, not a citation of the sentence before. */
const PREDICATE =
  /^[ \t]*(?:[是的在為为有則则也都把將将可會会能要用以從从由對对與与和及於于讓让給给被比還还又已曾多最只僅仅另]|並|并|提供|支援|支持|指出|建議|建议|認為|认为|表示|說|说|列|估|強調|强调|寫|写|報|报|採|采|免費|免费|適合|适合|沒|没|不|(?:is|are|was|were|has|have|had|can|will|may|also|and|or|of|for|in|on|to|with|that|which|says?|said|offers?|lists?|reports?|recommends?|suggests?|notes?|shows?|finds?|found|puts?|gives?|uses?|supports?|does|did|do)\b|'s|’s|,|:|：)/i;
const POINTING = /^(?:此文|本文|這篇|这篇|該文|该文|這裡|这里|此處|此处|here|this (?:page|article))$/i;
/** A table column that holds sources and nothing else. */
const SOURCE_COLUMN =
  /^[*_ ]*(?:資料|资料|參考|参考|引用|主要|原始)?(?:來源|来源|出處|出处|參考|参考|文獻|文献|連結|链接|sources?|references?|citations?|links?)(?:資料|资料|文獻|文献|連結|链接)?[*_ ]*$/i;
const TABLE_RULE = /^[ \t>]*\|?[ \t]*:?-+:?[ \t]*(?:\|[ \t]*:?-+:?[ \t]*)*\|?[ \t]*$/;
const cellsOf = (line: string): string[] => line.replace(/^[ \t>]*\|?/, "").split(/(?<!\\)\|/);
const LIST_ITEM = /^[ \t]*(?:[-*+]|\d+[.)])[ \t]+(.*)$/;
const DEFINITION = /^ {0,3}\[\^([^\]\s]+)\]:[ \t]*(.*)$/;

const saysNothing = (title: string): boolean => EMPTY_TITLE.test(title) || POINTING.test(title);
const asLink = (title: string, url: string): string =>
  `[${title.replace(/\s+/g, " ").trim()}](${/[()\s]/.test(url) ? `<${url}>` : url})`;

interface Link {
  title: string;
  url: string;
  key: string;
  raw: string;
}

/** A link named by its site only, as linkPassages writes one after a sentence, says nothing in the text. */
const isBareName = ({ title, url }: Link): boolean => saysNothing(title) || lower(title) === lower(siteOf(url));

/** Where the sources section is: its heading, and one past its last line. */
function sectionAt(
  lines: readonly string[],
  code: readonly boolean[],
  is: (name: string) => boolean
): { from: number; to: number } | undefined {
  const heading = (at: number): string | undefined =>
    code[at] ? undefined : /^###[ \t]+(.+?)[ \t]*$/.exec(lines[at])?.[1];
  const from = lines.findIndex((_, at) => is(heading(at) ?? ""));
  if (from < 0) return undefined;
  const next = lines.findIndex((_, at) => at > from && heading(at) !== undefined);
  return { from, to: next < 0 ? lines.length : next };
}

/** `detail` with a number in place of each web citation, and what the numbers stand for listed in the sources section. */
export function numberSources(detail: string, { language, template, own = "" }: NumberedSourcesInput): string {
  const lines = detail.split("\n");
  const code = fencedLines(lines);
  const names = sourcesHeadingKeys(template);
  const isSources = (name: string): boolean => !!name && (names.has(lower(name)) || isNewSourcesHeading(name));
  const listed = sectionAt(lines, code, isSources);
  const inList = (at: number): boolean => !!listed && at >= listed.from && at < listed.to;
  const before = new Set(own.split("\n").map(line => withoutFragments(line).trim()));
  const stoodThere = (line: string): boolean => before.has(withoutFragments(line).trim());
  const markers = LOCALES.map(locale => translateNote(locale, "note.source_unverified"));

  // A page that has a footnote of its own keeps that number.
  const taken = new Set<string>();
  const labels = new Map<string, string>();
  const defined = new Set<string>();
  lines.forEach((line, at) => {
    if (code[at]) return;
    for (const [, label] of line.matchAll(/\[\^([^\]\s]+)\]/g)) taken.add(label);
    const definition = DEFINITION.exec(line);
    const urls = definition ? webUrlsIn(definition[2]) : [];
    if (definition && new Set(urls.map(webUrlKey)).size === 1 && !labels.has(webUrlKey(urls[0]))) {
      labels.set(webUrlKey(urls[0]), definition[1]);
      defined.add(webUrlKey(urls[0]));
    }
  });
  const cited = new Map<string, { label: string; url: string; title: string }>();
  let next = 0;
  const labelOf = (link: Link): string => {
    let label = labels.get(link.key);
    if (!label) {
      do next++;
      while (taken.has(String(next)));
      label = String(next);
      labels.set(link.key, label);
    }
    const known = cited.get(link.key);
    const title = saysNothing(link.title.trim()) ? "" : link.title.trim();
    if (!known) cited.set(link.key, { label, url: withoutFragments(link.url), title });
    else if (title.length > known.title.length) known.title = title;
    return label;
  };

  // Which cells of a table row name its sources, by the head of their column.
  const sourceColumns = new Map<number, ReadonlySet<number>>();
  for (let at = 1; at < lines.length; at++) {
    if (code[at] || !lines[at].includes("|") || !TABLE_RULE.test(lines[at]) || !lines[at - 1].includes("|")) continue;
    const columns = new Set(
      cellsOf(lines[at - 1]).flatMap((name, index) => (index > 0 && SOURCE_COLUMN.test(name) ? [index] : []))
    );
    for (let row = at + 1; row < lines.length && lines[row].includes("|") && !code[row]; row++)
      sourceColumns.set(row, columns);
  }
  // The first column says what the row is about, also in a table that compares sources.
  const inSourceColumn = (at: number, said: string): boolean => !!sourceColumns.get(at)?.has(cellsOf(said).length - 1);

  // `| Site A |` in a sources column: the name of a source the note links elsewhere, written without its link. A name two pages share is left.
  // Not in brackets: `世界衛生組織（WHO）` has the same form.
  const named = new Map<string, string | undefined>();
  lines.forEach((line, at) => {
    if (code[at]) return;
    for (const [, title, angled, plain] of line.replace(PROTECTED, "").matchAll(LINK)) {
      const [name, url] = [lower(title), angled ?? plain ?? ""];
      if (saysNothing(title.trim()) || VIDEO.test(url)) continue;
      named.set(
        name,
        named.has(name) && webUrlKey(named.get(name) ?? "") !== webUrlKey(url) ? undefined : withoutFragments(url)
      );
    }
  });
  const withNames = (line: string, at: number): string =>
    line.replace(
      /(\|[ \t]*)([^|\n[\]]+?)([ \t]*)(?=\||$)/g,
      (whole, open: string, name: string, close: string, from: number) => {
        const url = inSourceColumn(at, line.slice(0, from + 1)) ? named.get(lower(name)) : undefined;
        return url ? `${open}${asLink(name, url)}${close}` : whole;
      }
    );

  const beside = (at: number, step: 1 | -1): string => {
    let to = at + step;
    while (to >= 0 && to < lines.length && !lines[to].trim()) to += step;
    return lines[to] ?? "";
  };

  const numbered = (line: string, at: number): string => {
    const masked: string[] = [];
    const links: Link[] = [];
    let text = line.replace(PROTECTED, found => `${MASK}${masked.push(found) - 1}${MASK}`);
    text = text.replace(LINK, (raw: string, title: string, angled?: string, plain?: string) => {
      const url = angled ?? plain ?? "";
      links.push({ title, url, key: webUrlKey(url), raw });
      return `${OPEN}${links.length - 1}${CLOSE}`;
    });
    if (!links.length) return line;
    const back = (value: string): string =>
      value
        .replace(NUMBERS, (_, index: string) => links[Number(index)].raw)
        .replace(new RegExp(`${MASK}(\\d+)${MASK}`, "g"), (_, index: string) => masked[Number(index)]);
    const linksOf = (run: string): Link[] => [...run.matchAll(NUMBERS)].map(match => links[Number(match[1])]);
    const lead = LEAD.exec(text)?.[0] ?? "";
    const body = text.slice(lead.length).trim();
    // The link is the content of the line, or the credit of the picture beside it.
    if (new RegExp(`^${LINKS}$`).test(body)) return line;
    if (
      [beside(at, -1), beside(at, 1)].some(other => PICTURE_LINE.test(other)) &&
      new RegExp(`^[*_（(]*(?:圖|图|photo|image|picture|${LABEL})`, "i").test(body)
    )
      return line;

    const marks = (run: string): string => [...new Set(linksOf(run).map(link => `[^${labelOf(link)}]`))].join("");
    // The mark that says a page was not seen belongs to the page: it is written again at the source.
    const unmarked = (rest: string): string => {
      const marker = markers.find(item => rest.trimStart().startsWith(item));
      return marker ? rest.trimStart().slice(marker.length) : rest;
    };
    const mine = stoodThere(line);
    // `甲。[A](a) 乙。[B](b)`: a line that ends on a source after a full stop puts each source there, also between two sentences.
    const afterStops =
      !mine && new RegExp(`(?:[。！？!?]|[^\\s.]{2}\\.)[ \\t]*${LINKS}[ \\t]*$`).test(text) && !/^[ \t>]*\|/.test(text);
    let done = "";
    let rest = text;
    // One pass from the left, so the numbers follow the reading order.
    while (rest) {
      IN_BRACKETS.lastIndex = 0;
      RUN.lastIndex = 0;
      const bracket = IN_BRACKETS.exec(rest);
      const run = RUN.exec(rest);
      if (!run) break;
      if (bracket && bracket.index <= run.index) {
        done += rest.slice(0, bracket.index) + marks(bracket[1]);
        rest = unmarked(rest.slice(bracket.index + bracket[0].length));
        continue;
      }
      const [whole, label = "", tokens] = run;
      const said = done + rest.slice(0, run.index);
      const after = rest.slice(run.index + whole.length);
      const cell = /\|[ \t]*$/.test(said) && /^[ \t]*\|/.test(after);
      const starts = said.length <= lead.length;
      const citation =
        (cell && (inSourceColumn(at, said) || linksOf(tokens).every(link => saysNothing(link.title)))) ||
        (!starts &&
          !cell &&
          (SENTENCE_END.test(said.trimEnd())
            ? (!mine && ENDS.test(after)) ||
              linksOf(tokens).every(link => isBareName(link)) ||
              (afterStops && /[。！？!?.]$/.test(said.trimEnd()) && !PREDICATE.test(after))
            : ENDS.test(after) && linksOf(tokens).every(link => saysNothing(link.title))));
      rest = after;
      if (citation) {
        // `見[來源](a)` in a sentence keeps its verb; after a finished sentence the label only repeated what the number says.
        const kept = label && !cell && !SENTENCE_END.test(said.trimEnd()) ? label.trimEnd() : "";
        done = (cell ? said : said.trimEnd()) + kept + marks(tokens);
        rest = unmarked(after);
        // The sentence had its stop before the citation: the one after it goes.
        if (/[。！？!?.]$/.test(said.trimEnd())) rest = rest.replace(/^[ \t]*[。.](?!\d)/, "");
      } else if (starts && label && ENDS.test(after)) {
        done = said + label + marks(tokens);
        rest = unmarked(after);
      } else if (mine || linksOf(tokens).some(link => VIDEO.test(link.url)))
        // What stood there before keeps its links, and a video its way to play.
        done = said + label + tokens;
      else {
        const worded = (index: string): string =>
          `${links[Number(index)].title.trim()}[^${labelOf(links[Number(index)])}]`;
        done = said + label + tokens.replace(NUMBERS, (_, index: string) => worded(index));
        rest = unmarked(after);
      }
    }
    // `[^1](2022)` would be a link.
    return back((done + rest).replace(/(\[\^[^\]\s]+\])\((?=[^\s()]*\))/g, "$1 ("));
  };

  const out = lines.map((line, at) =>
    code[at] || inList(at) || /^[ \t]{0,3}#{1,6}[ \t]/.test(line) || DEFINITION.test(line)
      ? line
      : numbered(stoodThere(line) ? line : withNames(line, at), at)
  );
  if (!cited.size) return detail;

  // The list: a page the text cites takes the line the AI wrote for it; the other lines stay as they are.
  const entries = new Map<string, string>();
  const dropped = new Set<number>();
  if (listed) {
    const nothing = nothingNewSentences();
    for (let at = listed.from + 1; at < listed.to; at++) {
      if (code[at]) continue;
      if (/^####/.test(lines[at])) break;
      if (nothing.has(lines[at].trim().replace(/[.。]$/, ""))) dropped.add(at);
      const said =
        LIST_ITEM.exec(lines[at])?.[1] ?? (/^\[/.test(lines[at]) && !DEFINITION.test(lines[at]) ? lines[at] : "");
      const url = webUrlsIn(said)[0];
      const key = url && webUrlKey(url);
      if (!key || !cited.has(key)) continue;
      if (!defined.has(key) && !entries.has(key)) {
        // A bare address gets a name; what the AI wrote beside a link stays.
        const title = cited.get(key)!.title || siteOf(url);
        entries.set(
          key,
          /\]\(/.test(said) ? withoutFragments(said) : said.replace(/<?https?:\/\/[^\s<>]+>?/, () => asLink(title, url))
        );
      }
      dropped.add(at);
    }
  }
  const definitions = [...cited]
    .filter(([key]) => !defined.has(key))
    .sort(([, a], [, b]) => Number(a.label) - Number(b.label))
    .map(([key, { label, url, title }]) => `[^${label}]: ${entries.get(key) ?? asLink(title || siteOf(url), url)}`);
  if (listed) {
    const kept = out.slice(listed.from + 1, listed.to).filter((_, index) => !dropped.has(listed.from + 1 + index));
    while (kept.length && !kept[0].trim()) kept.shift();
    while (kept.length && !kept[kept.length - 1].trim()) kept.pop();
    const sub = kept.findIndex(line => /^####/.test(line));
    const own = sub < 0 ? kept : kept.slice(0, sub);
    while (own.length && !own[own.length - 1].trim()) own.pop();
    const under = sub < 0 ? [] : kept.slice(sub);
    // A definition or its page sentence just above: the new ones join that list.
    const joined = own.length > 0 && DEFINITION.test(own[own.length - 1]);
    const block = [
      ...own,
      ...(own.length && definitions.length && !joined ? [""] : []),
      ...definitions,
      ...(under.length ? ["", ...under] : [])
    ];
    const end = out.slice(listed.to);
    return [...out.slice(0, listed.from + 1), "", ...block, ...(end.length ? ["", ...end] : [""])]
      .join("\n")
      .replace(/\n+$/, detail.endsWith("\n") ? "\n" : "");
  }
  if (!definitions.length) return out.join("\n");
  const name =
    template.sections.find(section => section.role === "sources")?.name ??
    translateNote(language, "detail.sources_heading");
  const section = [`### ${name}`, "", ...definitions];
  const logs = updateLogKeys();
  const log = sectionAt(out, code, heading => logs.has(lower(heading)));
  if (!log) return `${out.join("\n").trimEnd()}\n\n${section.join("\n")}\n`;
  return [...out.slice(0, log.from), ...section, "", ...out.slice(log.from)].join("\n");
}
