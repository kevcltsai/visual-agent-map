import { sourcesHeadingKeys, type DetailTemplate } from "../../../ai/detail-templates";
import { fencedLines } from "../../../ai/markdown-blocks";
import { type ContentLanguage, translateNote } from "../../../i18n";
import { EMPTY_TITLE } from "../../detach-links";
import { webUrlKey, webUrlsIn } from "../../web-sources";
import { insertAfterBlock } from "./carry-sources";

/** A page a search returned and the look-up named for a fact. */
export interface SearchedPage {
  url: string;
  title: string;
}

const LOCALES: ContentLanguage[] = ["zh-TW", "zh-CN", "en"];
const lower = (value: string): string => value.trim().toLocaleLowerCase();
/** The heading text of a `###` or `####` line, lower-cased; undefined for any other line. */
const headingOf = (line: string, level: 3 | 4): string | undefined => {
  const match = new RegExp(`^#{${level}}[ \\t]+(.+?)[ \\t]*$`).exec(line);
  return match ? lower(match[1]) : undefined;
};

const HEADINGS = new Set(LOCALES.map(locale => lower(translateNote(locale, "note.searched_pages"))));
/** The lines earlier versions wrote under the heading; a note written before is still recognised by them. */
const EXPLAINED = new Set(
  [
    // Until 2026-12-29 the list had a line saying the text was not checked against it (owner: no need to say so).
    "淺研究沒有拿這些網頁核對內文，所以分不出哪句話出自哪一頁。要逐句核對，選卡片，按「AI」→「核對」。",
    "浅研究没有拿这些网页核对内文，所以分不出哪句话出自哪一页。要逐句核对，选卡片，按“AI”→“核对”。",
    "Quick research did not check the text against these pages, so it cannot tell which sentence comes from which page. To check it sentence by sentence, select the card and press “AI” → “Check against the web”.",
    // Until 2026-12-28 only a new research could check them.
    "淺研究沒有拿這些網頁核對內文，所以分不出哪句話出自哪一頁。要逐項核對，請做「深度研究」。",
    "浅研究没有拿这些网页核对内文，所以分不出哪句话出自哪一页。要逐项核对，请做“深度研究”。",
    "Quick research did not check the text against these pages, so it cannot tell which sentence comes from which page. To check them one by one, run Full research.",
    // Until 2026-12-28 the two kinds of research were called 快速研究 and 完整研究.
    "快速研究沒有拿這些網頁核對內文，所以分不出哪句話出自哪一頁。要逐項核對，請做「完整研究」。",
    "快速研究没有拿这些网页核对内文，所以分不出哪句话出自哪一页。要逐项核对，请做“完整研究”。",
    "快速研究只搜尋，沒有打開這些網頁，所以分不出哪句話出自哪一頁。要逐項核對，請做「完整研究」。",
    "快速研究只搜索，没有打开这些网页，所以分不出哪句话出自哪一页。要逐项核对，请做“完整研究”。",
    "Quick research only searches and did not open these pages, so it cannot tell which sentence comes from which page. To check them one by one, run Full research."
  ].map(lower)
);
/** A list line that holds one link and nothing else. */
const PAGE_LINE = /^[ \t]*(?:[-*+]|\d+[.)])[ \t]+\[(.*)\]\(<?(https?:\/\/[^\s>]+?)>?\)[ \t]*$/;

/**
 * `detail` without the block {@link listSearchedPages} wrote, and the pages it held. It is
 * taken out before any other run's text is used: `keepLinks` (a full research) leaves the links
 * as plain lines of the sources section. Lines someone else wrote into the block stay.
 */
export function takeSearchedPages(detail: string, keepLinks = false): { detail: string; pages: SearchedPage[] } {
  const lines = detail.split("\n");
  const code = fencedLines(lines);
  const pages: SearchedPage[] = [];
  let inside = false;
  let found = false;
  const kept = lines.filter((line, index) => {
    // The model may copy the block with another heading level, its name in bold or as plain text, or another name above the same line.
    const name = code[index] ? "" : lower(line.replace(/^#{1,6}[ \t]+|[*：:]+/g, ""));
    const next = lines.slice(index + 1, index + 4).find(item => item.trim()) ?? "";
    const heading = !code[index] && (HEADINGS.has(name) || /^(?:#{1,6}[ \t]+.+|\*\*.+\*\*[ \t]*)$/.test(line));
    if (heading) {
      inside = HEADINGS.has(name) || (/^(?:####|\*\*)/.test(line) && EXPLAINED.has(lower(next)));
      found ||= inside;
      return !inside;
    }
    if (!inside || code[index]) return true;
    if (EXPLAINED.has(lower(line))) return false;
    const page = PAGE_LINE.exec(line);
    if (!page) return true;
    pages.push({ title: page[1], url: page[2] });
    return keepLinks;
  });
  return { detail: found ? kept.join("\n").replace(/\n{3,}/g, "\n\n") : detail, pages };
}

/**
 * 快速研究 writes from search results, so the program cannot tell which page holds which sentence (38% of the links it
 * used to put beside a sentence led to a page without that statement). The pages are listed here, by the program, in their own block
 * at the end of the sources section. `detail` holds no such block any more
 * ({@link takeSearchedPages}); a page the note links elsewhere is not listed. A note without a sources section gets one, before its
 * update log. `elsewhere`: addresses the note already has outside `detail` ("top", whose reply is
 * only the new part); they are not listed again.
 */
export function listSearchedPages(
  detail: string,
  pages: readonly SearchedPage[],
  language: ContentLanguage,
  template: DetailTemplate,
  elsewhere: readonly string[] = []
): string {
  const have = new Set([...webUrlsIn(detail), ...elsewhere].map(webUrlKey));
  // Two pages of one site may both be called "NHS": of the names a page was given, the longest says most.
  const titles = new Map<string, { url: string; title: string }>();
  for (const page of pages) {
    const key = webUrlKey(page.url);
    if (have.has(key)) continue;
    const title = page.title.trim();
    const known = titles.get(key) ?? { url: page.url, title: "" };
    titles.set(key, {
      url: known.url,
      title: !EMPTY_TITLE.test(title) && title.length > known.title.length ? title : known.title
    });
  }
  const items = [...titles.values()].map(({ url, title }) => `- [${title || new URL(url).host}](<${url}>)`);
  if (!items.length) return detail;
  const lines = detail.split("\n");
  const code = fencedLines(lines);
  const find = (names: ReadonlySet<string>): number =>
    lines.findIndex((line, index) => !code[index] && names.has(headingOf(line, 3) ?? ""));

  const block = [`#### ${translateNote(language, "note.searched_pages")}`, "", ...items];
  const sources = find(sourcesHeadingKeys(template));
  if (sources >= 0) {
    // "Nothing new" is no longer true with a list of pages under it.
    let end = lines.findIndex((line, index) => index > sources && !code[index] && /^###[ \t]/.test(line));
    if (end < 0) end = lines.length;
    const nothing = new Set(LOCALES.map(locale => lower(translateNote(locale, "note.no_new_information"))));
    if (!lines.slice(sources + 1, end).some(line => line.trim() && !nothing.has(lower(line))))
      return [...lines.slice(0, sources + 1), "", ...block, "", ...lines.slice(end)].join("\n");
    return insertAfterBlock(lines, code, sources, block, /^###[ \t]/, true);
  }
  const section = [`### ${translateNote(language, "detail.sources_heading")}`, "", ...block];
  const logs = new Set(
    template.sections.filter(item => item.role === "log").flatMap(item => [item.name, ...item.aliases].map(lower))
  );
  const log = find(logs);
  if (log < 0) return `${detail.trimEnd()}\n\n${section.join("\n")}\n`;
  return [...lines.slice(0, log), ...section, "", ...lines.slice(log)].join("\n");
}
