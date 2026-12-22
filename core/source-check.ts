/**
 * Whether a note quotes its sources right: for each sentence that cites a page, does the page say it? The proofread compares the sentence with
 * the passage copied from the page and says whether they mean the same; the program finds the passage on the page it fetched itself, and
 * compares numbers and years. Only a sentence with a source is asked: an inference, a worked-out number, a limit or advice is not. Whether the
 * source itself is right is not judged.
 */
import { translateNote, type ContentLanguage } from "../i18n";
import {
  figureProof,
  FIGURE_RECORDS_MAX,
  onPage,
  pageOfText,
  recordScale,
  type FigureRecord,
  type Page
} from "./figure-records";
import { linkSafeSentences, percentsOf, sourceNumbers } from "./number-coverage";
import { sentenceKind } from "./own-view";
import { headerUnit } from "./evidence-tokens";
import { holds, pageAmountsOf, type Written } from "./source-number-check";
import { passageUrl } from "./source-quotes";
import { sourcesOf, type NoteCitations } from "./steps/research-proof/citations";
import type { ProofSource } from "./steps/research-proof/sources";
import { asRead } from "./steps/research-proof/outcome";
import { webUrlKey } from "./web-sources";
import { monthsIn, yearsIn } from "./years-named";

/** A sentence or table row of the note that cites at least one page the program has. */
export interface CitedSentence {
  id: string;
  chapter: number;
  /** As the reader sees it, with the words its line or table leads in with. */
  text: string;
  /** As the note writes it. */
  raw: string;
  /** The ids of its sources. */
  sources: string[];
  /** Of a table row: the cells with the heads of their columns. */
  cells?: { head: string; cell: string }[];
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

const bare = (text: string): string => asRead(text.replace(ALL_CITATIONS, "")).trim();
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

const pageText = (source: ProofSource): string => (source.status === "read" ? source.text : (source.page ?? ""));

/** The sentences to compare. `workedOut`: the statements the writer tagged as its own calculation. */
export function citedSentences(
  parts: readonly string[],
  citations: NoteCitations,
  sources: readonly ProofSource[],
  workedOut: readonly string[] = []
): CitedSentence[] {
  const own = new Set(workedOut.map(squeezed));
  const out: Omit<CitedSentence, "id">[] = [];
  const sourcesIn = (text: string): string[] => {
    const cited = citations.in(text);
    return cited.unresolved ? [] : sourcesOf(cited, sources).flatMap(item => (item && pageText(item) ? [item.id] : []));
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
        out.push({ chapter: at + 1, text, raw: line, sources: ids, cells: said });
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

/** A passage copied from a page while it was read, which the program found there. */
export interface Passage {
  id: string;
  /** The id of its source. */
  source: string;
  text: string;
  years: string[];
  /** The page's own words that give the year, when they stand elsewhere on the page. */
  yearFrom?: string;
  shown: string;
  find: [string, string?];
}

/** What the passages may add to the prompt, in characters. */
const PASSAGES_MAX_CHARS = 16_000;

/** The copied passages that stand on their page as copied; the others are dropped. */
export function copiedPassages(
  records: readonly FigureRecord[],
  quotes: readonly { url: string; quote: string }[],
  sources: readonly ProofSource[]
): Passage[] {
  const pages = new Map<string, Page>();
  const out: Passage[] = [];
  let room = PASSAGES_MAX_CHARS;
  const sourceFor = (url: string): ProofSource | undefined =>
    sources.find(item => item.url && pageText(item) && webUrlKey(item.url) === webUrlKey(url));
  const pageFor = (source: ProofSource): Page => {
    if (!pages.has(source.id)) pages.set(source.id, pageOfText(pageText(source)));
    return pages.get(source.id)!;
  };
  const add = (source: ProofSource, passage: Omit<Passage, "id" | "source">): void => {
    if (out.some(item => item.source === source.id && item.text === passage.text && item.yearFrom === passage.yearFrom))
      return;
    room -= passage.text.length;
    if (room >= 0) out.push({ id: `R${out.length + 1}`, source: source.id, ...passage });
  };
  for (const record of records.slice(0, FIGURE_RECORDS_MAX)) {
    const source = sourceFor(record.url);
    const proof = source && figureProof(pageFor(source), record);
    if (proof) add(source, proof);
  }
  for (const { url, quote } of quotes) {
    const source = sourceFor(url);
    if (source && onPage(pageFor(source), quote))
      add(source, { text: quote.trim(), years: [...yearsIn(quote)], shown: quote.trim(), find: [quote.trim()] });
  }
  return out;
}

/** The proofread's answer for one sentence. */
export interface SourceAnswer {
  id: string;
  /** same, different or absent. */
  verdict: string;
  /** A passage by its id, or words copied from the text of a source. */
  proofs: { source: string; quote: string }[];
  /** Words copied from the page that give the year, when the proofs do not. */
  year: string;
}

/** A sentence its page holds, and where. */
export interface Backed {
  sentence: CitedSentence;
  url?: string;
  /** What a reader is shown and what a browser looks for. */
  shown: string[];
  find: [string, string?][];
  /** The page's words that give the year, when they stand elsewhere on it. */
  yearFrom?: string;
  /** The sentence names a year and the page names none. */
  undated?: true;
}

const ENGLISH = ["one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten", "eleven", "twelve"];
/** "two-thirds" and "three stores" as the note writes them: 2, 3. */
const digits = (text: string): string =>
  text.replace(new RegExp(`\\b(${ENGLISH.join("|")})\\b`, "gi"), word =>
    String(ENGLISH.indexOf(word.toLowerCase()) + 1)
  );
/** A scale named by a title or a note, not written with a number ("(Thousand 60-kg bags)"). */
const FACTORS: Record<string, number> = { thousand: 1e3, million: 1e6, billion: 1e9, 萬: 1e4, 億: 1e8 };
const titleScale = (text: string): number | undefined => {
  const named = recordScale(text.replace(/\d[\d.,]*\s*(?:thousand|million|billion|[百千]?[萬万億亿]|千)/gi, " "));
  return named ? FACTORS[named] : undefined;
};

/** The numbers of the sentence that the passages do not have. */
function missingNumbers(sentence: CitedSentence, held: string): Written[] {
  const amounts = pageAmountsOf(digits(held));
  const scale = titleScale(held);
  const scaled = new Set(
    scale ? [...amounts].map(amount => String(Number((Number(amount) * scale).toPrecision(12)))) : []
  );
  const has = (number: Written): boolean => holds(amounts, number) || holds(scaled, number);
  const parts = sentence.cells ?? [{ head: "", cell: sentence.text }];
  return parts.flatMap(({ head, cell }) => {
    const unit = headerUnit(head);
    return sourceNumbers(cell, true).filter(number => {
      const [inUnit] = unit ? sourceNumbers(`${number.amount}${unit}`, true) : [];
      return !(inUnit ? has(inUnit) || (!scale && has(number)) : has(number));
    });
  });
}

/** Lines that name a year the page's own numbers do not belong to: a copyright line, the date it was put online. */
const NOT_OF_THE_TEXT = /©|copyright|版權|版权|all rights|發布|发布|更新|刊登|published|updated|posted/i;
const namesNoYear = (page: string): boolean =>
  yearsIn(
    page
      .split("\n")
      .filter(line => !NOT_OF_THE_TEXT.test(line))
      .join("\n")
  ).size === 0;

/** The sentence with its place on the page, when the answer says they mean the same and numbers and years are the page's; else undefined. */
export function backedBy(
  sentence: CitedSentence,
  answer: SourceAnswer | undefined,
  passages: readonly Passage[],
  sources: readonly ProofSource[]
): Backed | undefined {
  if (answer?.verdict !== "same" || !answer.proofs.length) return undefined;
  const found: Omit<Passage, "id">[] = [];
  for (const { source: id, quote } of answer.proofs) {
    const copied = passages.find(item => item.id === id);
    if (copied) {
      found.push(copied);
      continue;
    }
    const source = sources.find(item => item.id === id);
    if (!source || !onPage(pageOfText(pageText(source)), quote)) return undefined;
    found.push({ source: id, text: quote, years: [...yearsIn(quote)], shown: quote.trim(), find: [quote.trim()] });
  }
  if (found.some(item => !sentence.sources.includes(item.source))) return undefined;
  const source = sources.find(item => item.id === found[0].source)!;
  const held = found.map(item => item.text).join("\n");
  if (missingNumbers(sentence, held).length) return undefined;
  const heldPercents = percentsOf(digits(held));
  if ([...percentsOf(sentence.text)].some(percent => !holds(heldPercents, { amount: percent, step: stepOf(percent) })))
    return undefined;
  const months = monthsIn(held);
  const wanted = [...yearsIn(sentence.text)];
  let yearFrom = found.find(item => item.yearFrom)?.yearFrom;
  const years = new Set(found.flatMap(item => item.years));
  const elsewhere = answer.year.trim();
  if (wanted.some(year => !years.has(year)) && elsewhere && onPage(pageOfText(pageText(source)), elsewhere)) {
    // A passage that names its own year is not given another.
    if (years.size) return undefined;
    yearFrom = elsewhere;
    for (const year of yearsIn(elsewhere)) years.add(year);
    for (const month of monthsIn(elsewhere)) months.add(month);
  }
  if (yearFrom) for (const month of monthsIn(yearFrom)) months.add(month);
  const undated = wanted.length > 0 && !years.size && namesNoYear(pageText(source));
  if (!undated && wanted.some(year => !years.has(year))) return undefined;
  if ([...monthsIn(sentence.text)].some(month => !months.has(month))) return undefined;
  return {
    sentence,
    ...(source.url ? { url: source.url } : {}),
    shown: found.map(item => item.shown),
    find: found.map(item => item.find),
    // Said only of a sentence that names a year: nothing else needs one.
    ...(yearFrom && wanted.length ? { yearFrom } : {}),
    ...(undated ? { undated: true as const } : {})
  };
}
const stepOf = (percent: string): number => 10 ** -(percent.split(".")[1]?.length ?? 0);

/** What the proofread gets of a page: nothing beyond the copied passages, the parts that hold the missing numbers and years, or all of it. */
export interface PageShare {
  status: ProofSource["status"] | "copied" | "part";
  text: string;
}
/** A line longer than this is looked at sentence by sentence. */
const UNIT_MAX = 300;
/** The lines sent around a number, before and after it: in a table that is the row and what stands beside it. */
const AROUND = [6, 3] as const;
/** How far above a number its table's title is looked for, and the lines sent from there (title, unit note, heads). */
const TITLE_ABOVE = 200;
const TITLE_LINES = 8;
const TITLE_LIKE = /(?:19|20)\d\d|民[國国]|[(（][^)）]*(?:千|萬|万|億|亿|元|%|thousand|million|billion|1,000)/i;
const FINDS_MAX = 2;
const SCALES = [1, 1e3, 1e4, 1e6, 1e8, 1e9];

/** Whole pages sent for sentences without a number, together at most this many characters: an ordinary article or two, not a long report. */
export const WHOLE_PAGES_MAX = 16_000;

/**
 * What each source's sentences need of its page beside the passages copied from it. A sentence without a number may rest on words nobody
 * copied, and words cannot be looked up in a page of another language: its page goes along whole while it is short enough. The program
 * always checks against the whole page.
 */
export function pageShares(
  sources: readonly ProofSource[],
  sentences: readonly CitedSentence[],
  passages: readonly Passage[]
): PageShare[] {
  const worded = sources
    .filter(source =>
      sentences.some(item => item.sources.includes(source.id) && !sourceNumbers(item.text, true).length)
    )
    .sort((a, b) => pageText(a).length - pageText(b).length);
  const whole = new Set<ProofSource>();
  let room = WHOLE_PAGES_MAX;
  for (const source of worded) {
    // A page cut for its length is not sent whole here either.
    if (source.status !== "read") continue;
    room -= pageText(source).length;
    // With no copied passage at all there is nothing else to compare with.
    if (room >= 0 || !passages.some(item => item.source === source.id)) whole.add(source);
  }
  return sources.map(source =>
    whole.has(source) && pageText(source)
      ? { status: "read", text: pageText(source) }
      : pageShare(source, sentences, passages)
  );
}

function pageShare(source: ProofSource, sentences: readonly CitedSentence[], passages: readonly Passage[]): PageShare {
  const own = sentences.filter(item => item.sources.includes(source.id));
  const page = pageText(source);
  if (!page || !own.length) return { status: page ? "copied" : source.status, text: "" };
  const copied = passages.filter(item => item.source === source.id);
  const held = copied.map(item => item.text).join("\n");
  const years = new Set(copied.flatMap(item => item.years));
  const units = page
    .split("\n")
    .flatMap(line => (line.length > UNIT_MAX ? line.split(/(?<=[。！？])|(?<=[.!?])\s+/) : [line]))
    .filter(line => line.trim());
  const amounts = units.map(unit => pageAmountsOf(digits(unit)));
  const kept = new Set<number>();
  const keep = (from: number, to: number): void => {
    for (let at = Math.max(from, 0); at <= to && at < units.length; at++) kept.add(at);
  };
  for (const sentence of own) {
    const missing = missingNumbers(sentence, held);
    const hits = missing.length
      ? units
          .map((_unit, at) => ({
            at,
            score: missing.filter(number =>
              SCALES.some(scale =>
                holds(amounts[at], {
                  amount: String(Number((Number(number.amount) / scale).toPrecision(12))),
                  step: number.step / scale
                })
              )
            ).length
          }))
          .filter(item => item.score)
          .sort((a, b) => b.score - a.score || a.at - b.at)
          .slice(0, FINDS_MAX)
      : [];
    for (const { at } of hits) {
      keep(at - AROUND[0], at + AROUND[1]);
      for (let title = at; title >= Math.max(at - TITLE_ABOVE, 0); title--)
        if (TITLE_LIKE.test(units[title])) {
          keep(title, Math.min(title + TITLE_LINES, at));
          break;
        }
    }
    for (const year of [...yearsIn(sentence.text)].filter(wanted => !years.has(wanted)))
      units
        .flatMap((unit, at) => (yearsIn(unit).has(year) ? [at] : []))
        .slice(0, FINDS_MAX)
        .forEach(at => keep(at, at));
  }
  if (!kept.size) return { status: "copied", text: "" };
  keep(0, 0);
  const text = units.flatMap((unit, at) => (kept.has(at) ? [kept.has(at - 1) || !at ? unit : `…\n${unit}`] : []));
  return { status: "part", text: text.join("\n") };
}

const YEAR_WORDS_MAX = 60;

/**
 * The note with the way to each passage: the source link beside a sentence opens the page at the passage, and a year that stands elsewhere on
 * the page, or nowhere, is said after the sentence.
 */
export function linkPassages(text: string, backed: readonly Backed[], language: ContentLanguage): string {
  const lines = text.split("\n");
  for (const { sentence, url, find, yearFrom, undated } of backed) {
    const row = !!sentence.cells;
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
              ? `${open}${passageUrl(address, [...find, ...(yearFrom ? [[yearFrom] as [string]] : [])])}`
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
