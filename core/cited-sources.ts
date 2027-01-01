import { fencedLines } from "../ai/markdown-blocks";
import { isNewSourcesHeading } from "../ai/section-aliases";
import { NOTE_LANGUAGES, translate } from "../i18n";
import { foldSearchTextCached, foldSearchText } from "../i18n/han-fold";
import { EMPTY_TITLE } from "./detach-links";
import { siteOf, withoutFragments, withoutSourceQuotes } from "./source-quotes";
import { takeSearchedPages } from "./steps/task/searched-pages";
import { eachUrl, webUrlKey } from "./web-sources";

/**
 * The sources the cards of a map cite, read out of the notes' text each time they are asked for: nothing is stored, so the list cannot
 * get old. Reads only; what a page is worth is not judged here.
 */

/**
 * What the note itself says about how far a source was checked. `unverified`: nobody saw the page. `unread`: it could not be read.
 * `long`: it was not read to its end. `compare`: a number of the sentence was not found on it. `unsourced`: it was found nowhere. `searched`: quick research found it and did not check the text against it.
 */
export type SourceMark = "unverified" | "unread" | "long" | "compare" | "unsourced" | "searched";
/** `note`: a note of this vault. `outside`: a file of a folder outside it. `unknown`: the AI named a source nobody could find. */
export type SourceKind = "web" | "note" | "outside" | "unknown";

export interface NoteSource {
  kind: SourceKind;
  /** The same for every way the source is written. */
  key: string;
  /** Empty when the note gives nothing but the site or a word such as 「來源」. */
  title: string;
  url?: string;
  path?: string;
  /** The `node-id` the cited note had: it finds a card that was renamed since. */
  nodeId?: string;
  mark?: SourceMark;
  /** Named in a list of sources, not only linked in a sentence. */
  listed: boolean;
  /** The sentence that cites it, or the title it has in the list: what to look for in the note. */
  quote: string;
}

export interface CitingCard {
  id: string;
  title: string;
  detail: string;
  /** Its note: a short link in it is looked up from there. */
  path?: string;
}
export interface CitedCard {
  id: string;
  title: string;
  quote: string;
  mark?: SourceMark;
}
export interface CitedSource {
  kind: SourceKind;
  key: string;
  title: string;
  /** The site of a web page, or its address when title and site do not say which page it is; empty for the others. */
  site: string;
  url?: string;
  path?: string;
  cards: CitedCard[];
}

const DEFINITION = /^ {0,3}\[\^([^\]\s]+)\]:[ \t]*(?![ \t])(.*)$/;
const HEADING = /^(#{1,6})[ \t]+((?![ \t])(?:.+(?:(?<![ \t#])|(?<=#)(?=[ \t]))|#)|[ \t](?![ \t]))[ \t]*#*$/;
const PICTURE = /^[ \t>]*(?:!\[|\[!\[|<(?:img|video|iframe)\b)/i;
const LINK_ONLY = /^[ \t>*_]*\[(?:[^[\]\n]|\[[^[\]\n]*\])*\]\([^\n]*\)[*_ \t]*$/;
/** Beside a picture: the line that says whose it is. */
const CREDIT =
  /^[ \t>*_（(]*(?:(?:圖|图|影片|视频|照片|來源|来源|資料來源|资料来源|出處|出处|image|picture|photo|video|source|credit)[^：:。，,\n]{0,12}[：:]|(?:image|picture|photo|video) by\b)/i;
const VIDEO = /^https?:\/\/(?:[\w-]+\.)*(?:youtube(?:-nocookie)?\.com|youtu\.be|vimeo\.com)\//i;
const WIKILINK =
  /(?<!!|(?<!!)\[)\[\[([^\]|#]+)(?:#[^\]|]*)?(?:\|([^\]]*))?\]\](?:%%vam-src:([A-Za-z0-9_-]+):[0-9a-f]+%%)?/g;
const OLD_SOURCES = new Set(["證據與來源", "证据与来源", "evidence and sources"]);

const escaped = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const said = (key: "note.external_source_0" | "note.source_unconfirmed_0"): string =>
  NOTE_LANGUAGES.map(locale => escaped(translate(locale, key, "").trim())).join("|");
const OUTSIDE = new RegExp(`(?:${said("note.external_source_0")})[ \\t]*([^\\n]*?\\.md)(?![\\w])`, "gi");
const UNKNOWN = new RegExp(`(?:${said("note.source_unconfirmed_0")})[ \\t]*(\\[S\\d+\\]|[^\\n，。；、,;。]+)`, "gi");
const MARKERS = NOTE_LANGUAGES.map(locale => translate(locale, "note.source_unverified"));

/** The words research puts after a sentence its page does not hold, in every language; the last three are older ones. */
const UNREAD: readonly (readonly [string, SourceMark])[] = [
  ...NOTE_LANGUAGES.flatMap(locale => [
    [translate(locale, "note.sentence_source_unread"), "unread"] as const,
    [translate(locale, "note.sentence_source_too_long"), "long"] as const,
    [translate(locale, "note.sentence_compare"), "compare"] as const,
    [translate(locale, "note.sentence_unsourced"), "unsourced"] as const
  ]),
  ["（這頁太長，沒有讀）", "unread"],
  ["（这页太长，没有读）", "unread"],
  ["(this page was too long to read)", "unread"]
];

const isSourcesHeading = (name: string): boolean =>
  isNewSourcesHeading(name) || OLD_SOURCES.has(name.trim().toLowerCase());
const fileName = (path: string): string => (path.split(/[\\/]/).pop() ?? path).replace(/\.md$/i, "").trim();
const noteKey = (path: string): string => `note:${path.replace(/\.md$/i, "")}`;
const saysNothing = (title: string, url: string): boolean =>
  EMPTY_TITLE.test(title) || title === siteOf(url) || webUrlKey(title) === webUrlKey(url);

const hidden = (whole: string): string => whole[0] + "x".repeat(whole.length - 1);
/** Where the sentence that ends at `at` starts: after the last full stop, cell border or start of the line. Stops in a web address end none. */
function sentenceStart(line: string, at: number): number {
  const text = line
    .slice(0, at)
    .replace(/\]\((?:<[^>]*>|(?:[^()\s]|\([^()]*\))*)\)/g, hidden)
    .replace(/(?<!<)<[^>]*>/g, hidden)
    .replace(/(?<![。！？!?|」』）)"”.\s])[。！？!?|」』）)"”.\s]+$/, "");
  return [...text.matchAll(/[。！？!?|]|\.(?=\s)/g)].at(-1)?.index ?? -1;
}
/** That sentence as the note shows it, without the marks of a list. */
function sentenceBefore(line: string, at: number): string {
  return line
    .slice(sentenceStart(line, at) + 1, at)
    .replace(/\[\^[^\]\s]+\]/g, "")
    .replace(/\[([^[\]]*)\]\((?:<[^>]*>|(?:[^()\s]|\([^()]*\))*)\)/g, "$1")
    .replace(/(?<!<)<[^>]*>/g, "")
    .trim()
    .replace(/\|$/, "")
    .replace(/^[ \t>]*(?:(?:[-*+]|\d+[.)])[ \t]+|#{1,6}[ \t]+)?/, "")
    .trim();
}
/** The stretches of `line` that a mark says were not read, each with what it says. */
function unreadParts(line: string): { from: number; to: number; mark: SourceMark }[] {
  return UNREAD.flatMap(([words, mark]) => {
    const parts: { from: number; to: number; mark: SourceMark }[] = [];
    for (let to = line.indexOf(words); to >= 0; to = line.indexOf(words, to + 1))
      parts.push({ from: sentenceStart(line, to), to, mark });
    return parts;
  });
}

/** What one note cites, in the order it is written; one entry per source. */
export function noteSources(detail: string): NoteSource[] {
  if (!detail.trim()) return [];
  const searched = takeSearchedPages(withoutSourceQuotes(detail));
  const lines = searched.detail.split("\n");
  const code = fencedLines(lines);
  const found = new Map<string, NoteSource>();
  const add = (said: Omit<NoteSource, "listed">, listed: boolean): void => {
    const source = { ...said, listed };
    const known = found.get(source.key);
    if (!known) {
      found.set(source.key, source);
      return;
    }
    // The name in the list of sources says more than the words that carry a link in a sentence.
    if (source.title && (!known.title || (listed && !known.listed))) known.title = source.title;
    known.listed ||= listed;
    known.mark ??= source.mark;
    known.quote ||= source.quote;
  };

  /** Where each footnote is used first, as the sentence before its number, and the marks of the sentences that use it. */
  const cites = new Map<string, string>();
  const labelMarks = new Map<string, SourceMark>();
  lines.forEach((line, at) => {
    if (code[at] || DEFINITION.test(line)) return;
    const unread = unreadParts(line);
    for (const use of line.matchAll(/\[\^([^\]\s]+)\]/g)) {
      if (!cites.get(use[1])) cites.set(use[1], sentenceBefore(line, use.index));
      const part = unread.find(({ from, to }) => use.index > from && use.index < to);
      if (part && !labelMarks.has(use[1])) labelMarks.set(use[1], part.mark);
    }
  });

  let inSources = false;
  let before = "";
  lines.forEach((line, at) => {
    if (code[at]) return;
    const heading = HEADING.exec(line);
    if (heading && (heading[1].length <= 3 || isSourcesHeading(heading[2]))) inSources = isSourcesHeading(heading[2]);
    const definition = DEFINITION.exec(line);
    const listed = inSources || !!definition;
    const label = definition?.[1] ?? "";
    const quoteAt = (place: number, title: string): string =>
      definition ? cites.get(label) || title : listed ? title : sentenceBefore(line, place) || title;
    const credit = PICTURE.test(before) && (LINK_ONLY.test(line) || CREDIT.test(line));
    if (line.trim()) before = line;
    if (credit && !listed) return;

    const unread = unreadParts(line);
    const said = (place: number): { mark?: SourceMark } => {
      const mark = labelMarks.get(label) ?? unread.find(({ from, to }) => place > from && place < to)?.mark;
      return mark ? { mark } : {};
    };
    for (const linked of listed ? line.matchAll(WIKILINK) : []) {
      const path = linked[1].trim();
      const title = linked[2]?.trim() || fileName(path);
      const nodeId = linked[3] ? { nodeId: linked[3] } : {};
      add(
        {
          kind: "note",
          key: noteKey(path),
          title,
          path,
          ...nodeId,
          ...said(linked.index),
          quote: quoteAt(linked.index, title)
        },
        listed
      );
    }
    for (const outside of line.matchAll(OUTSIDE)) {
      const title = fileName(outside[1]);
      add(
        {
          kind: "outside",
          key: `outside:${outside[1]}`,
          title,
          ...said(outside.index),
          quote: quoteAt(outside.index, title)
        },
        listed
      );
    }
    for (const unknown of line.matchAll(UNKNOWN)) {
      const title = unknown[0].trim();
      add(
        {
          kind: "unknown",
          key: `unknown:${title}`,
          title,
          ...said(unknown.index),
          quote: quoteAt(unknown.index, title)
        },
        listed
      );
    }
    if (!/https?:/i.test(line)) return;
    eachUrl(line, MARKERS, (raw, marked, match, tail, end) => {
      if (!/^https?:\/\/[^/\s]/i.test(raw) || (!listed && VIDEO.test(raw))) return match + tail;
      const url = withoutFragments(raw);
      const words = match.startsWith("[") ? match.slice(1, match.lastIndexOf("](")).trim() : "";
      const title = saysNothing(words, url) ? "" : words.replace(/\\([[\]])/g, "$1");
      const start = end - match.length;
      const mark = marked ? { mark: "unverified" as const } : said(start);
      // A link that stands alone after a full stop, 「……。[來源](…)」, belongs to the sentence before it.
      const alone = !listed && sentenceBefore(line, end) === words;
      const quote = quoteAt(alone ? start : end, words);
      add({ kind: "web", key: webUrlKey(url), title, url, ...mark, quote }, listed);
      return match + tail;
    });
  });
  for (const page of searched.pages) {
    const url = withoutFragments(page.url);
    const title = saysNothing(page.title.trim(), url) ? "" : page.title.trim();
    add({ kind: "web", key: webUrlKey(url), title, url, mark: "searched", quote: page.title.trim() }, true);
  }
  return [...found.values()];
}

/** A page nobody named: its site and where on the site it is, so two pages of one site can be told apart. */
function address(url: string): string {
  const full = webUrlKey(url).replace(/^www\./, "");
  try {
    return decodeURI(full);
  } catch {
    return full;
  }
}

/** 「Wikipedia」 for en.wikipedia.org: the name of the site and nothing of the page. */
const isSiteName = (title: string, site: string): boolean =>
  site
    .toLowerCase()
    .split(".")
    .includes(title.toLowerCase().replace(/[^\p{L}\p{N}-]/gu, ""));

export interface OwnCards {
  /** The cards of this map are no sources of it. */
  ids: ReadonlySet<string>;
  paths: ReadonlySet<string>;
  /** The file a link leads to: `[[租金]]` and `[[Notes/租金]]` can be the same note. */
  pathOf?(link: string, from?: string): string;
}

/** Every source `cards` cite, one row each, in the order of the cards. */
export function citedSources(
  cards: Iterable<CitingCard>,
  own: OwnCards = { ids: new Set(), paths: new Set() },
  read: (card: CitingCard) => NoteSource[] = card => noteSources(card.detail)
): { rows: CitedSource[] } {
  const rows = new Map<string, CitedSource>();
  const listed = new Set<string>();
  for (const card of cards)
    for (const source of read(card)) {
      let { key, path } = source;
      if (path) {
        path = own.pathOf?.(path, card.path) ?? path;
        if (own.paths.has(path) || own.paths.has(`${path}.md`) || (source.nodeId && own.ids.has(source.nodeId)))
          continue;
        key = noteKey(path);
      }
      // 「[S4]」 is a number of one run: the same number on another card is another source.
      if (source.kind === "unknown" && /\[S\d+\]$/.test(source.title)) key = `${key}@${card.id}`;
      const cited: CitedCard = {
        id: card.id,
        title: card.title,
        quote: source.quote,
        ...(source.mark ? { mark: source.mark } : {})
      };
      const row = rows.get(key);
      if (!row) {
        const { kind, title, url } = source;
        const site = url ? siteOf(url) : "";
        rows.set(key, { kind, key, title, site, ...(url ? { url } : {}), ...(path ? { path } : {}), cards: [cited] });
        if (source.listed && title) listed.add(key);
        continue;
      }
      // Two spellings of one note's link on the same card.
      const last = row.cards.at(-1)!;
      if (last.id !== card.id) row.cards.push(cited);
      else last.mark ??= cited.mark;
      const better = source.listed === listed.has(key) ? source.title.length > row.title.length : source.listed;
      if (source.title && better) {
        row.title = source.title;
        if (source.listed) listed.add(key);
      }
    }
  const named = new Map<string, number>();
  const nameOf = (row: CitedSource): string => `${row.title}\n${row.site}`;
  for (const row of rows.values()) {
    row.title ||= row.url ? address(row.url) : row.key;
    named.set(nameOf(row), (named.get(nameOf(row)) ?? 0) + 1);
  }
  for (const row of rows.values())
    if (row.url && (named.get(nameOf(row))! > 1 || isSiteName(row.title, row.site))) row.site = address(row.url);
  return { rows: [...rows.values()] };
}

/** The rows whose title, site or cards hold `query`. */
export function matchingSources(rows: readonly CitedSource[], query: string): CitedSource[] {
  const needle = foldSearchText(query.trim());
  if (!needle) return [...rows];
  return rows.filter(row =>
    [row.title, row.site, ...row.cards.map(card => card.title)].some(text =>
      foldSearchTextCached(text).includes(needle)
    )
  );
}
