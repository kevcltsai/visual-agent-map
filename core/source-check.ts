/**
 * Whether a note quotes its sources right: for each sentence that cites a page, does the page say it? The proofread reads the whole page and
 * says whether they mean the same, with the page's own words; the program finds those words on the page it fetched itself and leads the
 * reader there. A sentence that says something was not found is asked too: the pages read may say it after all. An inference, a worked-out
 * number or advice is not asked. Whether the source itself is right is not judged.
 */
import { translateNote, type ContentLanguage } from "../i18n";
import { linkSafeSentences, sourceNumbers } from "./number-coverage";
import { sentenceKind } from "./own-view";
import { passageUrl } from "./source-quotes";
import { sourcesOf, type NoteCitations } from "./steps/research-proof/citations";
import type { ProofSource } from "./steps/research-proof/sources";
import { asRead } from "./steps/research-proof/outcome";
import { webUrlKey } from "./web-sources";

/** A sentence or table row of the note that cites at least one page that was read, or one that says something was not found. */
export interface CitedSentence {
  id: string;
  chapter: number;
  /** As the reader sees it, with the words its line or table leads in with. */
  text: string;
  /** As the note writes it. */
  raw: string;
  /** The ids of its sources. */
  sources: string[];
  /** A row of a table. */
  row?: true;
  /** It says that something was not found: `sources` are all the pages read. */
  missing?: true;
  /** Such a sentence that states a number of a source as well. */
  stated?: true;
}

/** At most this many sentences are compared; the rest are named open. */
export const CITED_MAX = 80;

const TABLE = /^[\s>]*\|/;
const RULE = /^[\s>]*\|?[\s:|-]*-[\s:|-]*$/;
const PREFIX = /^[\s>]*(?:[-*+]\s+|\d+[.)]\s+)?(?:\[!\w+\][+-]?\s*)?/;
const CITATIONS = String.raw`(?:\s*(?:\[[^\]\n]*\]\((?:[^()\n]|\([^()\n]*\))*\)|<a\b[^>\n]*>.*?<\/a>|\[\^[^\]\n]+\]))+`;
const LEADING_CITATION = new RegExp(`^${CITATIONS}`);
const ALL_CITATIONS = new RegExp(CITATIONS, "g");
/** The words a line starts with before a colon ("2025/26 USDA 預測（千袋）："): they speak for all of it. */
const LEAD = /^[^：:。！？!?|]{2,60}[：:](?!\/\/)/;
/** "資料來源：…", "Source: …": a line that only names a source. */
const SOURCE_LINE = /^[\s>*_(（]*(?:(?:資料|资料|數據|数据|數字|数字)?(?:來源|来源|出處|出处|引自)|sources?\b)/i;
/** The writer's label that a number is worked out: "（推算）", "推算：". */
const WORKED_OUT =
  /[（(]\s*(?:推算|估算|換算|换算|自行計算|estimate[ds]?|calculated)[^（()）]*[）)]|^\s*(?:推算|換算|换算)/i;

const LAST_CITATION = new RegExp(`${CITATIONS}([。.！!？?；;]?)\\s*$`);
/** The sentence as a list names it: without the names of the sources at its end, a row without its outer bars. It still stands so in the note. */
export const namedAs = (raw: string): string =>
  raw
    .replace(/^[\s>]*\|\s*|\s*\|\s*$/g, "")
    .replace(LAST_CITATION, "$1")
    .trim();

/** The writer's label of its own view. */
const LABELLED = /[（(]\s*(?:推論|推论|推測|推测|假設|假设|inference|assumption)/i;

const bare = (text: string): string =>
  asRead(text.replace(ALL_CITATIONS, ""))
    .replace(/[（(]\s*[）)]/g, "")
    .trim();
const squeezed = (text: string): string => bare(text).normalize("NFKC").replace(/\s+/g, "");

/** The sentences of a line, each with the citations that follow its full stop. */
function sentencesOf(line: string): string[] {
  const out: string[] = [];
  for (const piece of linkSafeSentences(line)) {
    const cited = out.length ? (LEADING_CITATION.exec(piece)?.[0] ?? "") : "";
    if (cited) out[out.length - 1] += cited;
    const rest = piece.slice(cited.length);
    if (rest.trim() || !out.length) out.push(rest);
    else out[out.length - 1] += rest;
  }
  return out;
}

/** A sentence on what the research did not get ("沒有查到…", "現有資料並未說明…"): a page that was read may say it after all. */
const NOT_FOUND = new RegExp(
  [
    "(?:沒有?|没有?|未能?|尚未|無法|无法)(?:在[^，。]{0,20})?(?:查到|找到|查得|取得|查證|查证)",
    "(?:沒有?|没有?|並?未|并?未)(?:明確|明确|具體|具体|進一步|进一步)?(?:列出|給出|给出|提及|交代|寫明|写明)",
    "(?:沒有|没有)(?:已核對|已核对|查證過|查证过|可靠|相關|相关)的?(?:數字|数字|資料|资料|數據|数据|來源|来源)",
    "(?:資料|资料|來源|来源|網頁|网页|頁面|页面|文章|文中|報導|报道)[^，。；]{0,8}(?:(?:沒有?|没有?|未)(?:明確|明确|具體|具体|直接|進一步|进一步)?(?:說|说|提|給|给|寫|写|指出|列)|(?:都|皆|均)?(?:沒有|没有)(?=[。，；]|$)|不足|(?:無法|无法)(?:判斷|判断|確認|确认|回答))",
    "\\bno (?:\\w+ ){0,3}(?:data|source|figure|information)s?\\b[^.]{0,60}\\b(?:found|available|given)\\b",
    "\\b(?:not|never) (?:be )?found\\b",
    "\\b(?:sources?|pages?|data) (?:do|does|did)(?: not|n't) (?:say|state|give|mention|explain)\\b"
  ].join("|"),
  "i"
);

/** The sentences to compare. `workedOut`: the statements the writer tagged as its own calculation. */
export function citedSentences(
  parts: readonly string[],
  citations: NoteCitations,
  sources: readonly ProofSource[],
  workedOut: readonly string[] = []
): CitedSentence[] {
  const own = new Set(workedOut.map(squeezed));
  const read = sources.flatMap(item => (item.status === "read" && item.text ? [item.id] : []));
  const out: Omit<CitedSentence, "id">[] = [];
  const sourcesIn = (text: string): string[] => {
    const cited = citations.in(text);
    return cited.unresolved
      ? []
      : sourcesOf(cited, sources).flatMap(item => (item?.status === "read" && item.text ? [item.id] : []));
  };
  parts.forEach((part, at) => {
    const lines = part.split("\n");
    let heads: string[] = [];
    lines.forEach((line, row) => {
      if (/^\s*#{1,6}\s/.test(line)) return;
      if (TABLE.test(line)) {
        const cells = line.split(/(?<!\\)\|/).slice(1, -1);
        if (RULE.test(lines[row + 1] ?? "")) heads = cells.map(bare);
        if (RULE.test(line) || RULE.test(lines[row + 1] ?? "")) return;
        let ids = sourcesIn(line);
        if (!ids.length) {
          // The source line under the table speaks for its rows.
          const under = lines.slice(row).find(next => next.trim() && !TABLE.test(next)) ?? "";
          if (SOURCE_LINE.test(under)) ids = sourcesIn(under);
        }
        const said = cells
          .map((cell, column) => ({ head: heads[column] ?? "", cell: bare(cell) }))
          .filter(item => item.cell);
        if (!ids.length || !said.length || WORKED_OUT.test(line)) return;
        const text = said.map(({ head, cell }) => (head ? `${head}: ${cell}` : cell)).join("; ");
        out.push({ chapter: at + 1, text, raw: line, sources: ids, row: true });
        return;
      }
      const body = line.replace(PREFIX, "");
      if (SOURCE_LINE.test(body)) return;
      const pieces = sentencesOf(body);
      const lead = pieces.length > 1 ? (LEAD.exec(pieces[0])?.[0] ?? "") : "";
      pieces.forEach((raw, place) => {
        // "甲 41,870；乙 26,550 [a]": a series is cited at its end.
        let last = place;
        while (/[；;]\s*$/.test(pieces[last]) && last < pieces.length - 1) last++;
        const ids = sourcesIn(raw).length ? sourcesIn(raw) : sourcesIn(pieces[last]);
        const said = bare(raw);
        if (read.length && NOT_FOUND.test(said) && !LABELLED.test(raw)) {
          // One that also gives a number of its source has to show where that stands.
          const stated = ids.length > 0 && sourceNumbers(said).length > 0;
          out.push({
            chapter: at + 1,
            text: said,
            raw: raw.trim(),
            sources: read,
            missing: true,
            ...(stated ? { stated: true as const } : {})
          });
          return;
        }
        if (!ids.length || said.length < 4 || sentenceKind(raw, line) === "own" || WORKED_OUT.test(raw)) return;
        if (own.has(squeezed(raw)) || own.has(squeezed(raw).replace(/[。.；;]$/, ""))) return;
        out.push({
          chapter: at + 1,
          text: place && lead ? `${bare(lead)}${said}` : said,
          raw: raw.trim(),
          sources: ids
        });
      });
    });
  });
  return out.map((item, at) => ({ id: `F${at + 1}`, ...item }));
}

/** The proofread's answer for one sentence. */
export interface SourceAnswer {
  id: string;
  /** same, different or absent. */
  verdict: string;
  /** Words copied from the text of a source. */
  proofs: { source: string; quote: string }[];
  /** Words copied from the page that give the year when the proofs do not; "none" when the page gives none. */
  year: string;
}

/** A sentence its page holds, and where. */
export interface Backed {
  sentence: CitedSentence;
  url?: string;
  /** The passages as a reader is shown them. */
  shown: string[];
  /** The page's words that give the year, when they stand elsewhere on it. */
  yearFrom?: string;
  /** The sentence names a year and the page names none. */
  undated?: true;
}

/** The longest passage taken as a proof. */
export const PASSAGE_MAX = 600;
/** A passage shorter than this (spaces aside) says too little. */
const PASSAGE_MIN = 6;
/** Letters and digits as they are read: one kind of quote mark and dash, no spaces, no bold marks. */
const flat = (text: string): string =>
  text
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[‘’‛′]/g, "'")
    .replace(/[“”″]/g, '"')
    .replace(/[‐-―−]/g, "-")
    .replace(/\s|\*\*/g, "");
/** Whether the page has `words` as they are, in one piece: a sentence, or the lines of a table row one after the other. */
export function onPage(page: string, words: string): boolean {
  const wanted = flat(words);
  return wanted.length >= PASSAGE_MIN && words.length <= PASSAGE_MAX && flat(page).includes(wanted);
}

/**
 * The sentence with its place on the page, when the answer says they mean the same and every passage it copied stands on a page the
 * sentence cites; else undefined. What the passage means is the proofreader's to judge: the program compares no numbers.
 */
export function backedBy(
  sentence: CitedSentence,
  answer: SourceAnswer | undefined,
  sources: readonly ProofSource[]
): Backed | undefined {
  if (answer?.verdict !== "same") return undefined;
  // That no page says it has no passage to show.
  if (!answer.proofs.length) return sentence.missing && !sentence.stated ? { sentence, shown: [] } : undefined;
  const pageOf = (id: string): ProofSource | undefined =>
    sentence.sources.includes(id) ? sources.find(item => item.id === id && item.status === "read") : undefined;
  if (!answer.proofs.every(({ source, quote }) => onPage(pageOf(source)?.text ?? "", quote))) return undefined;
  const source = pageOf(answer.proofs[0].source)!;
  const year = answer.year.trim();
  return {
    sentence,
    ...(source.url ? { url: source.url } : {}),
    shown: answer.proofs.filter(item => item.source === source.id).map(item => item.quote.trim()),
    ...(/^none$/i.test(year) ? { undated: true as const } : year && onPage(source.text, year) ? { yearFrom: year } : {})
  };
}

const YEAR_WORDS_MAX = 60;

/**
 * The note with the way to each passage: the source link beside a sentence opens the page at the passage, and a year that stands elsewhere on
 * the page, or nowhere, is said after the sentence.
 */
export function linkPassages(text: string, backed: readonly Backed[], language: ContentLanguage): string {
  const lines = text.split("\n");
  for (const { sentence, url, shown, yearFrom, undated } of backed) {
    const row = !!sentence.row;
    const at = lines.findIndex(line => (row ? line === sentence.raw : line.includes(sentence.raw)));
    if (at < 0) continue;
    const said = yearFrom
      ? translateNote(language, "note.year_elsewhere_0", short(yearFrom))
      : undated
        ? translateNote(language, "note.year_not_given")
        : "";
    const linked = url
      ? sentence.raw.replace(
          /(\]\(\s*<?)(https?:\/\/(?:[^()\s>]|\([^()\s>]*\))+)/g,
          (all: string, open: string, address: string) =>
            webUrlKey(address) === webUrlKey(url)
              ? `${open}${passageUrl(address, [...shown, ...(yearFrom ? [yearFrom] : [])])}`
              : all
        )
      : sentence.raw;
    // In a row the words go into the last cell that says something.
    const next = !said ? linked : row ? linked.replace(/(\s*\|\s*)$/, `${said}$1`) : `${linked}${said}`;
    lines[at] = lines[at].replace(sentence.raw, () => next);
  }
  return lines.join("\n");
}
const short = (words: string): string => {
  const chars = [
    ...words
      .replace(/\s+/g, " ")
      .replace(/[[\]()<>|`*_]/g, "")
      .trim()
  ];
  return chars.length > YEAR_WORDS_MAX ? `${chars.slice(0, YEAR_WORDS_MAX).join("")}…` : chars.join("");
};
