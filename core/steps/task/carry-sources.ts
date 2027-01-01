import { sourcesHeadingKeys, type DetailTemplate } from "../../../ai/detail-templates";
import { fencedLines } from "../../../ai/markdown-blocks";
import { localLanguageOf } from "../../../ai/section-locale";
import { type ContentLanguage, translateNote } from "../../../i18n";
import { localSectionName, localSectionNames } from "../../../i18n/section-names";
import { linksOf } from "../../evidence-tokens";
import { findUrls } from "../../find-urls";

/**
 * Deterministic carry-forward for the child synthesis write. The model rewrites the parent's Detail from the child
 * notes and may drop the links the parent's earlier research had. Every link (same identity as the merge check) that the
 * earlier text had and the new text lacks is appended once, in the earlier order, to a "Sources from earlier research"
 * block at the end of the sources section. Nothing is carried when nothing is missing.
 *
 * `linkOnly` (a planned run, decision D14 b): only the link itself is carried, not the earlier sentence, table row or footnote
 * text around it, so an earlier figure does not stand beside the new one.
 */
const HEADING_KEY = "note.earlier_research_sources" as const;
const ENGLISH_HEADING = "Sources from earlier research";
const HEADINGS = ["先前研究的來源", ENGLISH_HEADING, ...localSectionNames(ENGLISH_HEADING)];
const ANY_HEADING = new RegExp(`^#{3,4}[ \\t]+(?:${HEADINGS.join("|")})[ \\t]*$`, "i");
const TOKEN =
  /(?:(?<!\[\[)!|(?<![![]))\[\[[^\]]+\]\]|(?:(?<!\[)!|(?<![![]))\[[^\]]*\]\(\s*[^)\s>][^)]*\)|<?https?:\/\/[^\s<>"'`)\]]+>?/g;

function outsideCode(text: string): string[] {
  const lines = text.replace(/\r\n/g, "\n").split("\n");
  const code = fencedLines(lines);
  return lines.filter((_, index) => !code[index]);
}

function keysOf(text: string): string[] {
  return [...linksOf([text]).keys()];
}

/** The line to carry for a plain paragraph, list item or callout line. */
function plainLine(line: string): string {
  const stripped = line
    .replace(/^[ \t]*(?:>[ \t]*)*/, "")
    .replace(/^(?:[-*+]|\d+[.)])[ \t]+/, "")
    .replace(/\[\^[^\]\s]+\](?!\()/g, "")
    .replace(/(?<!!\[)!(\[[^\]]*\]\()/g, "$1")
    .replace(/[ \t]{2,}/g, " ")
    .trim();
  return `- ${stripped}`;
}

/** The link tokens of a line (table row, heading, ...) that are still wanted, as written; images become links. */
function linkTokens(line: string, wanted: (keys: string[]) => boolean): string[] {
  const out: string[] = [];
  for (const match of line.matchAll(TOKEN)) {
    const token = match[0];
    if (!wanted(keysOf(token))) continue;
    if (/^<?https?:/.test(token)) out.push(`<${token.replace(/^<|>$/g, "")}>`);
    else out.push(token.replace(/^!/, ""));
  }
  return out;
}

/** Links whose own brackets say where they end: they are carried whole, whatever is in them. */
const DELIMITED =
  /(?:(?<!\[\[)!|(?<![![]))\[\[[^\]]+\]\]|(?<!\[)!?\[[^\]]*\]\((?:[^()]|\([^()]*\))+\)|<https?:\/\/[^\s<>]+>/g;

/**
 * The links of a line in order: the text to carry ("" when the address is uncertain), and every address it may stand for (the
 * two readings of a bare address).
 */
function lineLinks(line: string): { index: number; text: string; keys: string[] }[] {
  const found: { index: number; text: string; keys: string[] }[] = [];
  const rest = line.replace(DELIMITED, (token, index: number) => {
    found.push({ index, text: token.replace(/^!/, ""), keys: keysOf(token) });
    return " ".repeat(token.length);
  });
  // A bare address before Chinese text: the shorter reading, so the sentence (and its old figure) is not carried as address.
  // Chinese right after a slash or "=" is address (`/wiki/咖啡`, `?q=咖啡`) and stays. With a digit in it, it may be a path (`/2024年`) or a
  // sentence with an old figure (`/租金50000元`): not carried.
  for (const { index, readings } of findUrls(rest)) {
    const [full, short = full] = readings;
    const path = /[/=]$/.test(short) ? full.slice(short.length) : "";
    const text = /\d/.test(path) ? "" : `<${short}${path}>`;
    found.push({ index, text, keys: readings.flatMap(keysOf) });
  }
  return found.sort((a, b) => a.index - b.index);
}

/** A planned run: each link the new text lacks, once, without the text around it. */
function carriedLinks(previousTexts: string[], nextTexts: string[]): string[] {
  const links = (texts: string[]): ReturnType<typeof lineLinks> => texts.flatMap(outsideCode).flatMap(lineLinks);
  const have = new Set(links(nextTexts).flatMap(link => link.keys));
  const lines: string[] = [];
  for (const { text, keys } of links(previousTexts)) {
    if (!text || !keys.length || keys.some(key => have.has(key))) continue;
    for (const key of keys) have.add(key);
    lines.push(`- ${text}`);
  }
  return lines;
}

export function carriedSourceLines(
  previousTexts: string[],
  nextTexts: string[],
  options: { linkOnly?: boolean } = {}
): string[] {
  if (options.linkOnly) return carriedLinks(previousTexts, nextTexts);
  const have = new Set(linksOf(nextTexts.flatMap(outsideCode)).keys());
  const missing = new Set([...linksOf(previousTexts.flatMap(outsideCode)).keys()].filter(key => !have.has(key)));
  if (!missing.size) return [];
  const covered = new Set<string>();
  const lines: string[] = [];
  const add = (line: string): void => {
    if (line.trim() && !lines.includes(line)) lines.push(line);
  };
  const open = (keys: string[]): boolean => keys.some(key => missing.has(key) && !covered.has(key));
  for (const line of previousTexts.flatMap(outsideCode)) {
    const keys = keysOf(line);
    if (!open(keys)) continue;
    const definition = /^[ \t]*\[\^[^\]\s]+\]:[ \t]*(?![ \t])(.*)$/.exec(line);
    if (definition) add(`- ${definition[1].trim()}`);
    else if (/^[ \t]*(?:\||#{1,6}[ \t])/.test(line)) for (const token of linkTokens(line, open)) add(`- ${token}`);
    else add(plainLine(line));
    for (const key of keys) covered.add(key);
  }
  return lines;
}

export function carryForwardSources(
  detail: string,
  previousTexts: string[],
  nextTexts: string[],
  language: ContentLanguage,
  template: DetailTemplate,
  options: { linkOnly?: boolean } = {}
): string {
  const carried = carriedSourceLines(previousTexts, nextTexts, options);
  if (!carried.length) return detail;
  const english = translateNote(language, HEADING_KEY);
  const local = localLanguageOf(detail);
  const heading = (local && localSectionName(english, local)) ?? english;
  const lines = detail.split("\n");
  const code = fencedLines(lines);
  const existing = lines.findIndex((line, index) => !code[index] && ANY_HEADING.test(line));
  if (existing >= 0) return insertAfterBlock(lines, code, existing, carried, /^#{1,4}[ \t]/);
  const keys = sourcesHeadingKeys(template);
  const start = lines.findIndex((line, index) => {
    const match = code[index] ? null : /^###\s+(\S(?:.*\S)?|.(?=[\n\r\u2028\u2029]*$))\s*$/.exec(line);
    return !!match && keys.has(match[1].toLocaleLowerCase());
  });
  if (start < 0) return `${detail.trimEnd()}\n\n### ${heading}\n\n${carried.join("\n")}\n`;
  return insertAfterBlock(lines, code, start, [`#### ${heading}`, "", ...carried], /^###[ \t]/, true);
}

/** `add` at the end of the block that starts at line `start`, which ends before the next line `stop` matches. */
export function insertAfterBlock(
  lines: string[],
  code: boolean[],
  start: number,
  add: string[],
  stop: RegExp,
  separate = false
): string {
  let end = lines.findIndex((line, index) => index > start && !code[index] && stop.test(line));
  if (end < 0) end = lines.length;
  while (end > start + 1 && !lines[end - 1].trim()) end--;
  return [
    ...lines.slice(0, end),
    ...(separate ? [""] : []),
    ...add,
    ...(end < lines.length && lines[end].trim() ? [""] : []),
    ...lines.slice(end)
  ].join("\n");
}
