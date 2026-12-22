import { sourcesHeadingKeys, type DetailTemplate } from "../../../ai/detail-templates";
import { fencedLines } from "../../../ai/markdown-blocks";
import { type ContentLanguage, translateNote } from "../../../i18n";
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
const EXPLAINED = new Set(LOCALES.map(locale => lower(translateNote(locale, "note.searched_pages_explained"))));
/** A line that may name a source: a list item, an address, a vault link or embed, a [S1] marker or a footnote. */
const SOURCE = /^[ \t]*(?:[-*+]|\d+[.)])[ \t]|https?:\/\/|\[\[|\]\(|\[S\d+|\[\^/i;
/** A list line that holds one link and nothing else. */
const PAGE_LINE = /^[ \t]*(?:[-*+]|\d+[.)])[ \t]+\[(.*)\]\(<?(https?:\/\/[^\s>]+?)>?\)[ \t]*$/;

/**
 * `detail` without the block {@link listSearchedPages} wrote, and the pages it held. The block says quick research opened no page
 * and points to Full research, so it is taken out before any other run's text is used: `keepLinks` (a full research) leaves the links
 * as plain lines of the sources section. Lines someone else wrote into the block stay.
 */
export function takeSearchedPages(detail: string, keepLinks = false): { detail: string; pages: SearchedPage[] } {
  const lines = detail.split("\n");
  const code = fencedLines(lines);
  const pages: SearchedPage[] = [];
  let inside = false;
  let found = false;
  const kept = lines.filter((line, index) => {
    // The model may copy the block with another heading level, or its name in bold.
    const heading = code[index] ? null : /^(?:#{1,6}[ \t]+(.+?)|\*\*(.+?)\*\*)[ \t]*$/.exec(line);
    if (heading) {
      inside = HEADINGS.has(lower(heading[1] ?? heading[2]));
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
 * 快速研究 reads search results and opens no page, so the program cannot tell which page holds which sentence (38% of the links it
 * used to put beside a sentence led to a page without that statement). The pages are listed here, by the program, in their own block
 * at the end of the sources section, with one line saying what they are. `detail` holds no such block any more
 * ({@link takeSearchedPages}); a page the note links elsewhere is not listed. A note without a sources section gets one, before its
 * update log. `previous` is the earlier Detail. `elsewhere`: addresses the note already has outside `detail` ("top", whose reply is
 * only the new part); they are not listed again.
 */
export function listSearchedPages(
  detail: string,
  pages: readonly SearchedPage[],
  language: ContentLanguage,
  template: DetailTemplate,
  previous = "",
  elsewhere: readonly string[] = []
): string {
  const have = new Set([...webUrlsIn(detail), ...elsewhere].map(webUrlKey));
  const items: string[] = [];
  for (const page of pages) {
    const key = webUrlKey(page.url);
    if (have.has(key)) continue;
    have.add(key);
    items.push(`- [${page.title.trim() || new URL(page.url).host}](<${page.url}>)`);
  }
  if (!items.length) return detail;
  const lines = detail.split("\n");
  const code = fencedLines(lines);
  const find = (names: ReadonlySet<string>): number =>
    lines.findIndex((line, index) => !code[index] && names.has(headingOf(line, 3) ?? ""));

  const block = [
    `#### ${translateNote(language, "note.searched_pages")}`,
    "",
    translateNote(language, "note.searched_pages_explained"),
    "",
    ...items
  ];
  const sources = find(sourcesHeadingKeys(template));
  if (sources >= 0) {
    // Without a source of its own the section only says again that nothing was opened (or that the program lists the pages): the
    // block says it. A line the earlier note had is not the model's and stays.
    let end = lines.findIndex((line, index) => index > sources && !code[index] && /^###[ \t]/.test(line));
    if (end < 0) end = lines.length;
    const earlier = new Set(previous.split("\n").map(line => line.trim()));
    const nothing = new Set(LOCALES.map(locale => lower(translateNote(locale, "note.no_new_information"))));
    const body = lines.slice(sources + 1, end).filter(line => line.trim() && !nothing.has(lower(line)));
    if (!body.some(line => SOURCE.test(line) || earlier.has(line.trim())))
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
