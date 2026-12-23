/**
 * The original sentence of a web source, under its footnote (「原文」). After a full research the proofreader copies, for a fact it
 * found right in exactly one page the program fetched, the page's sentence that says it (`source_quote`). The program keeps it only
 * when it stands character for character in that page's text (spaces aside) and writes the page's own string, never the model's:
 * no near sentence ever stands in for one that is not there.
 *
 * In the note a quote is an indented continuation line of the source's first footnote definition, ending in a program marker:
 *
 *     [^1]: [Title](https://example.org/a)
 *         原文：「…」 [打開網頁](https://example.org/a#:~:text=…) %%vam-q:1a2b3c4d%%
 *
 * The marker is a hash of the source's address key (`webUrlKey`) and the line. A line whose hash still matches is the program's: it is
 * never a claim of the note (no number check, no proofread, no address), is taken out before a model sees the note and goes back
 * under the source with the same address afterwards. A line the user changed no longer matches and is the user's text from then on.
 *
 * Where a sentence comes from: the writer of a standard or deep research hands in, when it cites a page, the sentence it rests on
 * (`AiResult.sourceQuotes`); the proofreader copies one for a fact it found right. Neither is trusted: the program fetches every cited
 * page it may (not only the proofreader's eight) and keeps a sentence only when it finds it there. A cited page with none gets a line
 * that says so and why (「原文：沒有找到（…）」), so after a full research every cited page has a checked result.
 */
import { fencedLines } from "../ai/markdown-blocks";
import { translateNote, type ContentLanguage } from "../i18n";
import { DEFINITION } from "./steps/research-proof/citations";
import { hashText } from "./book-pipeline/text";
import { webUrlKey, webUrlsIn } from "./web-sources";
import { allowedUrl } from "./argument-map/source-proof";
import type { ProofSource } from "./steps/research-proof/sources";

/** At most this many quotes under one source, in the order of the note. */
export const SOURCE_QUOTE_MAX = 3;
/** Under one source an update keeps the lines of earlier runs next to the new ones, and shows every passage a sentence was compared with, up to this many in all. */
export const SOURCE_QUOTE_KEEP = 12;
/** A quote shorter than this (spaces aside) says too little to be a sentence of the page. */
export const SOURCE_QUOTE_MIN = 8;
/** The longest sentence shown whole; a longer one is shown as the part the proofreader copied. */
export const SOURCE_QUOTE_SENTENCE_MAX = 160;
/** A sentence up to this long is the whole text fragment of the link; a longer one is its start and end. */
const FRAGMENT_WHOLE_MAX = 80;

const MARK = /[ \t]*%%vam-q:([0-9a-f]{8})%%[ \t]*\r?$/;
/**
 * Characters a quote may not hold: they would make Markdown, a comment, a table cell, HTML or a math command of it (a backslash
 * starts every command, including those that load an address, such as \style; see core/title-safety.ts).
 */
const UNSAFE = /[[\]`<>|\\]|%%|\$\$/;

/** One character as compared: compatibility form, lower case; white space is no character. */
const normalChar = (char: string): string => (/\s/.test(char) ? "" : char.normalize("NFKC").toLocaleLowerCase());

/** `words` with up to `each` characters of the page on both sides of them, or undefined when they do not stand there in one piece. */
export function surroundings(page: string, words: string, each: number): string | undefined {
  const { text, from } = comparable(page);
  const wanted = comparable(words).text;
  const at = wanted ? text.indexOf(wanted) : -1;
  if (at < 0) return undefined;
  return page.slice(Math.max(from[at] - each, 0), from[at + wanted.length - 1] + 1 + each).trim();
}

/** The comparable form of `text`, and for each of its characters the index in `text` it came from. */
function comparable(text: string): { text: string; from: number[] } {
  let out = "";
  const from: number[] = [];
  let at = 0;
  for (const char of text) {
    const normal = normalChar(char);
    for (let i = 0; i < normal.length; i++) from.push(at);
    out += normal;
    at += char.length;
  }
  return { text: out, from };
}

const TERMINAL = /[。！？!?；]/;
const CLOSERS = /[」』”’"'）)\]】》]/;

/** Whether `line[at]` ends a sentence: 。！？!?；, or a full stop followed by a space or the end of the line (not a decimal point). */
function endsSentence(line: string, at: number): boolean {
  const char = line[at];
  if (TERMINAL.test(char)) return true;
  return char === "." && !/\d/.test(line[at - 1] ?? "") ? at + 1 >= line.length || /\s/.test(line[at + 1]) : false;
}

/**
 * The page's own sentence that `quote` copies, or undefined. The two are compared character for character, spaces aside (a page's
 * layout and a model's copy differ there); punctuation counts, so 1.6 never matches 16. The match is the page's string, never
 * the model's; one that runs over a line break (another paragraph, heading or list item) is refused. It grows to the whole sentence
 * of its paragraph when that is at most {@link SOURCE_QUOTE_SENTENCE_MAX} characters; otherwise the copied part is shown.
 */
export function pageSentence(page: string, quote: string): string | undefined {
  const wanted = comparable(quote).text;
  if (wanted.length < SOURCE_QUOTE_MIN) return undefined;
  const source = comparable(page);
  const found = source.text.indexOf(wanted);
  if (found < 0) return undefined;
  const start = source.from[found];
  const lastFrom = source.from[found + wanted.length - 1];
  const end = lastFrom + (page.codePointAt(lastFrom)! > 0xffff ? 2 : 1);
  const copied = page.slice(start, end);
  if (/[\r\n]/.test(copied)) return undefined;
  const lineStart = page.lastIndexOf("\n", start - 1) + 1;
  const lineEndAt = page.indexOf("\n", end);
  const line = page.slice(lineStart, lineEndAt < 0 ? page.length : lineEndAt).replace(/\r$/, "");
  let from = start - lineStart;
  while (from > 0 && !endsSentence(line, from - 1)) from--;
  while (from < line.length && CLOSERS.test(line[from])) from++;
  let to = end - lineStart;
  // The copy may end on the sentence's own full stop: then the sentence ends there.
  if (!(to > 0 && endsSentence(line, to - 1))) {
    while (to < line.length && !endsSentence(line, to)) to++;
    if (to < line.length) to++;
  }
  while (to < line.length && CLOSERS.test(line[to])) to++;
  const sentence = line.slice(from, to).trim();
  const shown = [...sentence].length <= SOURCE_QUOTE_SENTENCE_MAX ? sentence : copied.trim();
  if ([...shown].length > SOURCE_QUOTE_SENTENCE_MAX || UNSAFE.test(shown)) return undefined;
  return shown;
}

/** A text fragment term: percent-encoded, with the fragment syntax (`-`, `,`, `&`) and Markdown's parentheses encoded too. */
const term = (text: string): string =>
  encodeURIComponent(text).replace(/[-!'()*~]/g, char => `%${char.charCodeAt(0).toString(16).toUpperCase()}`);

/** The start and end of a long sentence for a text fragment: five words of a spaced language; else up to the nearest comma, or 12 characters. */
function startAndEnd(sentence: string): [string, string] {
  const words = sentence.split(/\s+/).filter(Boolean);
  if (words.length >= 12) return [words.slice(0, 5).join(" "), words.slice(-5).join(" ")];
  const chars = [...sentence];
  const comma = /[，、,；;：:]/;
  let head = chars.findIndex((char, at) => at >= 6 && at <= 20 && comma.test(char));
  if (head < 0) head = 12;
  let tail = -1;
  for (let at = chars.length - 7; at >= chars.length - 21 && at >= 0; at--)
    if (comma.test(chars[at])) {
      tail = at + 1;
      break;
    }
  if (tail < 0) tail = chars.length - 12;
  return [chars.slice(0, head).join("").trim(), chars.slice(tail).join("").trim()];
}

/**
 * The page's address with a text fragment (`#:~:text=`) that asks the browser to scroll to `sentence`: the whole sentence when it is
 * short, else its start and end. A browser that cannot find it, or has no text fragments, opens the page at the top. The address's
 * own fragment is dropped; its parentheses are encoded so the Markdown link holds.
 */
export function textFragmentUrl(url: string, sentence: string): string {
  return passageUrl(url, [sentence]);
}

/** The same for several passages of the page, each marked. */
export function passageUrl(url: string, passages: readonly string[]): string {
  let base: string;
  try {
    const parsed = new URL(url);
    parsed.hash = "";
    base = parsed.href;
  } catch {
    base = url.split("#")[0];
  }
  base = base.replace(/\(/g, "%28").replace(/\)/g, "%29").replace(/ /g, "%20");
  const fragments = passages.map(passage => {
    // One over several lines of the page (a table row) is its first and last line.
    const lines = passage.trim().split(/\s*\n\s*/);
    if (lines.length > 1) return [lines[0], lines[lines.length - 1]].map(term).join(",");
    return [...lines[0]].length <= FRAGMENT_WHOLE_MAX ? term(lines[0]) : startAndEnd(lines[0]).map(term).join(",");
  });
  return `${base}#:~:${[...new Set(fragments)].map(fragment => `text=${fragment}`).join("&")}`;
}

/** `text` without the text fragments {@link passageUrl} wrote: a model that reads the note again needs the address only. */
export const withoutFragments = (text: string): string => text.replace(/#:~:text=[^)\s>"]*/g, "");

const markOf = (key: string, line: string): string => hashText(`${key}\n${line.trim()}`).slice(0, 8);

/** The site of an address, as the reader knows it (no `www.`): which page a line under a source that lists several pages is about. */
export function siteOf(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return url;
  }
}

/** A passage of a page: what a reader is shown (a sentence, a table row, a table's title), and where a browser finds it. */
export interface PagePassage {
  shown: string;
  find: string;
}

/** The page's words as one safe line, cut when long. */
function shownLine(words: string): string {
  const line = words
    .replace(/%%|\$\$|[[\]`<>|\\]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  return [...line].length > SOURCE_QUOTE_SENTENCE_MAX
    ? `${[...line].slice(0, SOURCE_QUOTE_SENTENCE_MAX).join("")}…`
    : line;
}

/** The passages the sentences of a note were compared with, by address, each once: every one is shown, so a reader can open each. */
export function shownPassages(
  backed: readonly { url?: string; shown: readonly string[] }[]
): Map<string, PagePassage[]> {
  const out = new Map<string, PagePassage[]>();
  for (const { url, shown } of backed) {
    if (!url) continue;
    const list = out.get(url) ?? [];
    for (const passage of shown) {
      const words = shownLine(passage);
      if (words && !list.some(item => item.shown === words)) list.push({ shown: words, find: passage });
    }
    out.set(url, list);
  }
  return out;
}

/**
 * The note line of a quote under the source with address `url`: the label, the sentence and, for the first, the link that opens the
 * page there. `site`: the source lists more than one page, so the line names the site it is from.
 */
export function sourceQuoteLine(
  language: ContentLanguage,
  url: string,
  passage: string | PagePassage,
  first: boolean,
  site = false
): string {
  const { shown: sentence, find } = typeof passage === "string" ? { shown: passage, find: passage } : passage;
  // Each compared passage has its own way to the page; of the other sentences only the first does.
  const open =
    first || typeof passage !== "string"
      ? ` [${translateNote(language, "note.source_quote_open")}](${passageUrl(url, [find])})`
      : "";
  // A dollar sign is shown as itself, never as the start of inline math.
  const shown = sentence.replace(/\$/g, "\\$");
  const label = site
    ? translateNote(language, "note.source_quote_from", shown, siteOf(url))
    : translateNote(language, "note.source_quote", shown);
  const body = `${label}${open}`;
  return `    ${body} %%vam-q:${markOf(webUrlKey(url), body)}%%`;
}

/**
 * The note line under the source with address `url` that names the numbers of the note's sentences that cite it and are in none of
 * its page sentences (see core/source-number-check.ts). `site`: as for {@link sourceQuoteLine}.
 */
export function sourceNumberGapLine(
  language: ContentLanguage,
  url: string,
  numbers: readonly string[],
  site = false
): string {
  const list = numbers.join(", ");
  const body = site
    ? translateNote(language, "note.source_number_gap_from", list, siteOf(url))
    : translateNote(language, "note.source_number_gap", list);
  return `    ${body} %%vam-q:${markOf(webUrlKey(url), body)}%%`;
}

const NAME_MAX = 40;

/** The name of the source a footnote definition line gives `url`: the text of its link, else its site. */
function nameOf(line: string, url: string): string {
  const key = webUrlKey(url);
  for (const link of line.matchAll(/\[([^\]\n]+)\]\(\s*<?([^)\s>]+)/g)) {
    const name = link[1].replace(/\s+/g, " ").trim();
    if (name && webUrlsIn(link[2]).some(item => webUrlKey(item) === key))
      return [...name].length > NAME_MAX ? `${[...name].slice(0, NAME_MAX).join("")}…` : name;
  }
  return siteOf(url);
}

/**
 * The note line under a later footnote that lists a page already listed (and quoted) under an earlier one: it says where the sentences
 * are, by the earlier source's name (its title, else its site), never by its footnote number: the reading view numbers the footnotes
 * again, in the order they are cited. Its mark is of its own kind, so it is never carried as a page sentence.
 */
export function sourceQuoteSameLine(language: ContentLanguage, url: string, name: string): string {
  const body = translateNote(language, "note.source_quote_same", name);
  return `    ${body} %%vam-q:${markOf(`same\n${webUrlKey(url)}`, body)}%%`;
}

/** Whether a program line is a number check line (it starts with 核對 / 核对 / Check), not a page sentence or a 沒有找到 line. */
export const isNumberGapLine = (line: string): boolean => /^[ \t]+(?:核對|核对|Check)[:：(（]/.test(line);

/**
 * Why a cited page has no sentence: it could not be read (not fetched, failed, not a web page); it was read and a sentence handed in for
 * it was not found in it (`unmatched`); or nobody handed in a sentence for it, so none was compared (`none`: not a fault of the page).
 */
export type QuoteMissing = "unread" | "unmatched" | "none";

/** The note line under the source with address `url` that says it has no page sentence, and why. */
export function sourceQuoteMissingLine(language: ContentLanguage, url: string, why: QuoteMissing): string {
  const body = translateNote(
    language,
    why === "unread"
      ? "note.source_quote_unread"
      : why === "none"
        ? "note.source_quote_none"
        : "note.source_quote_unmatched"
  );
  return `    ${body} %%vam-q:${markOf(webUrlKey(url), body)}%%`;
}

/** Whether a program line holds a page sentence (its first line carries the open link), not a 沒有找到 line. */
const holdsSentence = (lines: readonly string[]): boolean => lines.some(line => /\]\(https?:\/\//.test(line));

/**
 * Where the program mark of a quote line is, so the editor can hide it: the mark with the spaces before it, or undefined when the
 * line is no indented line ending in a mark.
 */
export function sourceQuoteMark(line: string): { from: number; to: number } | undefined {
  if (!/^[ \t]+\S/.test(line)) return undefined;
  const found = MARK.exec(line);
  return found ? { from: found.index, to: line.length } : undefined;
}

interface Definition {
  /** Index of the `[^x]:` line, and one past its last continuation line. */
  start: number;
  end: number;
  /** The address keys of the definition's own text (the quote lines aside). */
  keys: string[];
  /** The footnote's label as written, and the addresses of its own text, one per key. */
  label: string;
  urls: string[];
  /** The continuation lines that are the program's quotes, with the key their mark matches. */
  quotes: { at: number; key: string; same?: boolean }[];
}

const split = (text: string): string[] => text.split("\n");

const isBlank = (line: string | undefined): boolean => line !== undefined && !line.trim();

/** The footnote definitions of `lines` outside code, each with its continuation lines and which of them are the program's quotes. */
function definitionsOf(lines: readonly string[]): Definition[] {
  const code = fencedLines([...lines]);
  const out: Definition[] = [];
  for (let at = 0; at < lines.length; at++) {
    const match = code[at] ? null : DEFINITION.exec(lines[at]);
    if (!match || match[1] !== "^") continue;
    let end = at + 1;
    while (end < lines.length && !code[end] && /^[ \t]+\S/.test(lines[end]) && !DEFINITION.test(lines[end])) end++;
    const marked: number[] = [];
    const own: string[] = [match[3]];
    for (let next = at + 1; next < end; next++) {
      if (MARK.test(lines[next])) marked.push(next);
      else own.push(lines[next]);
    }
    const urls: string[] = [];
    for (const url of webUrlsIn(own.join("\n")))
      if (!urls.some(item => webUrlKey(item) === webUrlKey(url))) urls.push(url);
    const keys = urls.map(webUrlKey);
    const quotes = marked.flatMap(index => {
      const line = lines[index];
      const found = MARK.exec(line)!;
      const body = line.slice(0, found.index);
      const key = keys.find(item => markOf(item, body) === found[1]);
      if (key) return [{ at: index, key }];
      const same = keys.find(item => markOf(`same\n${item}`, body) === found[1]);
      return same ? [{ at: index, key: same, same: true }] : [];
    });
    out.push({ start: at, end, keys, label: match[2], urls, quotes });
    at = end - 1;
  }
  return out;
}

/** The footnote definitions of `text` outside code: label as written, the pages each lists (one per address, in order). */
export function footnoteSources(text: string): { label: string; urls: string[] }[] {
  return definitionsOf(split(text)).map(({ label, urls }) => ({ label, urls }));
}

/** The addresses (keys) that share a footnote with another page: a line about them must say which page it is. */
function sharedKeys(lines: readonly string[]): Set<string> {
  return new Set(definitionsOf(lines).flatMap(definition => (definition.keys.length > 1 ? definition.keys : [])));
}

/** `text` without the program's quote lines (a line the user changed stays). */
export function withoutSourceQuotes(text: string): string {
  if (!text.includes("%%vam-q:")) return text;
  return splitSourceQuotes(text).text;
}

/** `text` without the program's quote lines, and those lines by the address key of their source, in order. */
export function splitSourceQuotes(text: string): { text: string; quotes: Map<string, string[]> } {
  const quotes = new Map<string, string[]>();
  if (!text.includes("%%vam-q:")) return { text, quotes };
  const lines = split(text);
  const drop = new Set<number>();
  for (const definition of definitionsOf(lines)) {
    for (const quote of definition.quotes) {
      drop.add(quote.at);
      // A "same page as [n]" line is worked out again at every attach: never carried.
      if (quote.same) continue;
      quotes.set(quote.key, [...(quotes.get(quote.key) ?? []), lines[quote.at]]);
    }
    // The blank line the program put after its block (see attachSourceQuotes) goes with it: one that the next definition follows.
    const last = definition.quotes[definition.quotes.length - 1];
    if (
      last?.at === definition.end - 1 &&
      isBlank(lines[definition.end]) &&
      DEFINITION.test(lines[definition.end + 1] ?? "")
    )
      drop.add(definition.end);
  }
  if (!drop.size) return { text, quotes };
  return { text: lines.filter((_, at) => !drop.has(at)).join("\n"), quotes };
}

/**
 * `text` with quote lines put back: the lines of each key go under the first footnote definition that cites that address and has
 * no quote of the program yet. A key whose source is gone from `text` is dropped with its lines. A block that the next definition
 * follows at once gets a blank line after it: Obsidian reads an indented line that long (about 1,000 characters with the quotes)
 * directly followed by `[^n]:` as part of the same definition, and the sources after it run into one.
 */
export function attachSourceQuotes(
  text: string,
  quotes: ReadonlyMap<string, readonly string[]>,
  language?: ContentLanguage
): string {
  if (!quotes.size) return text;
  const lines = split(text);
  const inserts = new Map<number, string[]>();
  const placed = new Map<string, string>();
  for (const definition of definitionsOf(lines)) {
    if (definition.quotes.length) continue;
    let pointed = false;
    definition.keys.forEach((key, at) => {
      const own = quotes.get(key);
      if (!own?.length) return;
      if (placed.has(key)) {
        // The same page listed again: its sentences stand under the first, and this one says so (once).
        if (language && !pointed) {
          pointed = true;
          inserts.set(definition.end, [
            ...(inserts.get(definition.end) ?? []),
            sourceQuoteSameLine(language, definition.urls[at], placed.get(key)!)
          ]);
        }
        return;
      }
      placed.set(key, nameOf(lines[definition.start], definition.urls[at]));
      inserts.set(definition.end, [...(inserts.get(definition.end) ?? []), ...own]);
    });
  }
  if (!inserts.size) return text;
  const out: string[] = [];
  lines.forEach((line, at) => {
    const own = inserts.get(at);
    if (own) out.push(...own, ...(isBlank(line) ? [] : [""]));
    out.push(line);
  });
  out.push(...(inserts.get(lines.length) ?? []));
  return out.join("\n");
}

/**
 * `text` with this proofread's quotes: under each source in `fresh` (address → sentences, in order), the program's old lines are
 * replaced by the new ones; a source not in `fresh` keeps its lines. A source in `missing` (address → why) that has no sentence of an
 * earlier check gets the line that says it has none (an earlier sentence was found in the page then, and stays). Only the first
 * definition of an address holds quotes.
 */
export function setSourceQuotes(
  text: string,
  fresh: ReadonlyMap<string, readonly (string | PagePassage)[]>,
  language: ContentLanguage,
  missing: ReadonlyMap<string, QuoteMissing> = new Map()
): string {
  if (!fresh.size && !missing.size) return text;
  const { text: bare, quotes } = splitSourceQuotes(text);
  // The number check lines are worked out again after every write (core/source-number-check.ts), never carried over.
  const earlier = new Map([...quotes].map(([key, lines]) => [key, lines.filter(line => !isNumberGapLine(line))]));
  const next = new Map(earlier);
  const shared = sharedKeys(split(bare));
  const set = new Set<string>();
  for (const [url, sentences] of fresh) {
    const key = webUrlKey(url);
    const lines = sentences
      .filter((sentence, at) => typeof sentence !== "string" || at < SOURCE_QUOTE_MAX)
      .slice(0, SOURCE_QUOTE_KEEP)
      .map((sentence, at) => sourceQuoteLine(language, url, sentence, at === 0, shared.has(key)));
    if (!lines.length) continue;
    // A sentence of an earlier run that this run did not find again still stands under the source: the note's text it was found
    // for may be as it was. It was checked against the page then and its line is the program's; only a repeat of a new one goes.
    const old = holdsSentence(earlier.get(key) ?? [])
      ? (earlier.get(key) ?? []).filter(line => {
          const shown = (sentence: string): string => sentence.replace(/\$/g, "\\$");
          return !sentences.some(item => line.includes(shown(typeof item === "string" ? item : item.shown)));
        })
      : [];
    next.set(key, [...lines, ...old].slice(0, SOURCE_QUOTE_KEEP));
    set.add(key);
  }
  for (const [url, why] of missing) {
    const key = webUrlKey(url);
    if (set.has(key) || holdsSentence(earlier.get(key) ?? [])) continue;
    next.set(key, [sourceQuoteMissingLine(language, url, why)]);
  }
  // A source that lists several pages names the site on each of its lines, also on a line an earlier check wrote before it did.
  const urls = new Map(
    definitionsOf(split(bare)).flatMap(definition => definition.urls.map(url => [webUrlKey(url), url]))
  );
  for (const key of shared) {
    const url = urls.get(key);
    if (url)
      next.set(
        key,
        (next.get(key) ?? []).map(line => withSite(language, url, line))
      );
  }
  return attachSourceQuotes(bare, next, language);
}

/** The page sentence a plain (no site) quote line holds, in any of the note's languages. */
const PLAIN_QUOTE =
  /^[ \t]+(?:原文：[「“]|Original: ")(.*?)[」”"](?: \[[^\]]*\]\(https?:[^)]*\))?[ \t]*%%vam-q:[0-9a-f]{8}%%[ \t]*$/;

/** `line`, a plain quote line, written again with the site of its page (the open link stays when it has one); any other line as it is. */
function withSite(language: ContentLanguage, url: string, line: string): string {
  const found = PLAIN_QUOTE.exec(line);
  if (!found) return line;
  const sentence = found[1].replace(/\\\$/g, "$");
  return sourceQuoteLine(language, url, sentence, /\]\(https?:\/\//.test(line), true);
}

/** One fact the proofreader found right, with the page sentence it copied. */
export interface QuoteCandidate {
  /** 1 = summary, 2 = detail; where the note's sentence is. */
  chapter: number;
  /** The note's sentence (the check's quote). */
  claim: string;
  /** The page's address the fact rests on, and the text the program fetched from it. */
  url: string;
  page: string;
  /** What the proofreader copied from the page. */
  copied: string;
}

export const ESTIMATED = /推算|估算|推估|换算|換算|estimated|estimate|calculated|computed/i;
const HAS_NUMBER = /[0-9０-９〇零一二兩两三四五六七八九十百千萬万億亿]/;

/**
 * The quotes to write, by address, in the order of the note (summary first, then detail, each by where its sentence stands), at most
 * {@link SOURCE_QUOTE_MAX} per address and each sentence once. A candidate is kept only when its sentence is on the page
 * (`pageSentence`); a sentence the note marks as worked out has none, and a claim with a number needs a quote with one.
 */
export function chooseSourceQuotes(
  candidates: readonly QuoteCandidate[],
  parts: readonly string[]
): Map<string, string[]> {
  const placed = candidates
    .filter(item => !ESTIMATED.test(item.claim))
    .flatMap(item => {
      const sentence = pageSentence(item.page, item.copied);
      if (!sentence) return [];
      if (HAS_NUMBER.test(item.claim.replace(/\[\^[^\]]*\]/g, "")) && !HAS_NUMBER.test(sentence)) return [];
      const where = (parts[item.chapter - 1] ?? "").indexOf(item.claim);
      return [{ url: item.url, sentence, order: item.chapter * 1e9 + Math.max(where, 0) }];
    })
    .sort((a, b) => a.order - b.order);
  const out = new Map<string, string[]>();
  const urls = new Map<string, string>();
  for (const item of placed) {
    const key = webUrlKey(item.url);
    const url = urls.get(key) ?? item.url;
    urls.set(key, url);
    const list = out.get(url) ?? [];
    if (list.length < SOURCE_QUOTE_MAX && !list.includes(item.sentence)) list.push(item.sentence);
    out.set(url, list);
  }
  return out;
}

/** A page sentence the writer handed in when it cited `url`; not trusted until it is found in the page. */
export interface WriterQuote {
  url: string;
  quote: string;
}

/**
 * The writer's sentences that stand word for word in the page the program fetched for their address (`pageOf`; undefined: not
 * fetched), by address, in the order given, at most {@link SOURCE_QUOTE_MAX} per address and each sentence once. As with the
 * proofreader's, the page's own string is kept and no near sentence stands in.
 */
export function chooseWriterQuotes(
  quotes: readonly WriterQuote[],
  pageOf: (url: string) => string | undefined
): Map<string, string[]> {
  const out = new Map<string, string[]>();
  const urls = new Map<string, string>();
  for (const item of quotes) {
    const page = pageOf(item.url);
    const sentence = page ? pageSentence(page, item.quote) : undefined;
    if (!sentence) continue;
    const key = webUrlKey(item.url);
    const url = urls.get(key) ?? item.url;
    urls.set(key, url);
    const list = out.get(url) ?? [];
    if (list.length < SOURCE_QUOTE_MAX && !list.includes(sentence)) list.push(sentence);
    out.set(url, list);
  }
  return out;
}

/** The quotes of `first`, then those of `second` for the same address while it has fewer than {@link SOURCE_QUOTE_MAX}, each sentence once. */
export function mergeSourceQuotes(
  first: ReadonlyMap<string, readonly (string | PagePassage)[]>,
  second: ReadonlyMap<string, readonly string[]>
): Map<string, (string | PagePassage)[]> {
  const out = new Map<string, (string | PagePassage)[]>();
  const byKey = new Map<string, string>();
  for (const map of [first, second])
    for (const [url, sentences] of map) {
      const key = webUrlKey(url);
      const at = byKey.get(key) ?? url;
      byKey.set(key, at);
      const list = out.get(at) ?? [];
      for (const sentence of sentences)
        if (
          (map === first || list.length < SOURCE_QUOTE_MAX) &&
          !list.some(item => (typeof item === "string" ? item : item.shown) === sentence)
        )
          list.push(sentence);
      out.set(at, list);
    }
  return out;
}

/**
 * The cited web pages of this run that got no page sentence, and why: every address the writing run opened, searched or was given
 * and the note cites. "unread": it may not be fetched (not https, a refused host) or no text came; "unmatched": its text came and no
 * sentence handed in for it was found in it, "none": its text came and no sentence was handed in for it (`offered`: the
 * candidates of the writer or the look-up, any of them for that address). An address the run did not use was not checked now and gets nothing; neither does one past the fetch limit.
 */
export function missingSourceQuotes(
  sources: readonly ProofSource[],
  fresh: ReadonlyMap<string, readonly unknown[]>,
  allowed: readonly string[],
  pageOf: (url: string) => string | undefined,
  offered: readonly { url: string }[] = []
): Map<string, QuoteMissing> {
  const used = new Set(allowed.map(webUrlKey));
  const handed = new Set(offered.map(item => webUrlKey(item.url)));
  const found = new Set([...fresh].filter(([, sentences]) => sentences.length).map(([url]) => webUrlKey(url)));
  const out = new Map<string, QuoteMissing>();
  for (const source of sources) {
    if (!source.url) continue;
    const key = webUrlKey(source.url);
    if (!used.has(key) || found.has(key)) continue;
    if (!source.url.startsWith("https://") || !allowedUrl(source.url)) {
      out.set(source.url, "unread");
      continue;
    }
    const page = pageOf(source.url);
    if (page === undefined) continue;
    out.set(source.url, !page ? "unread" : handed.has(key) ? "unmatched" : "none");
  }
  return out;
}
