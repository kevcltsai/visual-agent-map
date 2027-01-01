/**
 * What becomes of the numbers of a full research that no page was found to hold (Kevin, 2026-12-23: a number that is not found is taken
 * out; one whose page could not be read stays and says so). The proofread compared every sentence with the whole pages; this looks once
 * more, by program code and at no cost, for the numbers of each sentence it did not find. A number that stands on a page beside the same
 * subject is never taken out, nor one the sentence says it worked out or assumed.
 */
import { lastCitation } from "./last-citation";
import {
  ASSUMED,
  DERIVED,
  linkSafeSentences,
  numberFinder,
  scaled,
  sourceNumbers,
  speakAlike
} from "./number-coverage";
import { holds, pageAmountsOf, workedOut, type Written } from "./source-number-check";
import { ESTIMATED } from "./source-quotes";
import {
  bare,
  isSourceLine,
  LEAD,
  PREFIX,
  RULE,
  TABLE,
  wasRead,
  type Backed,
  type CitedSentence,
  type SourceAnswer
} from "./source-check";
import { balanced } from "./claim-check";
import { fencedLines } from "../ai/markdown-blocks";
import { nothingNewSentences } from "../ai/section-locale";
import { isOpenQuestionsHeading, updateLogKeys } from "../ai/section-aliases";
import { asksUser, saysNotFound } from "./note-labels";
import { DEFINITION } from "./steps/research-proof/citations";
import type { ProofSource } from "./steps/research-proof/sources";
import { webUrlsIn } from "./web-sources";
import { translateNote, type ContentLanguage } from "../i18n";

/** A small whole number with a unit that a source gives ("5%", "3 倍"); `sourceNumbers` leaves small whole numbers out. */
const SMALL_MEASURE = /(?<![\d.,])([1-9]|10)(?=\s*(?:%|％|倍|元|美元|百分點|百分点|percent\b|times\b))/g;
/** Counts of what a sentence lists, up to ten ("3 種", "第 2 步"). A time ("6 個月", "第 3 年") or a larger count ("45 個據點") is a fact. */
const COUNTED = new RegExp(
  [
    String.raw`第\s*(?:[1-9]|10)(?![\d.,]|\s*(?:[個个]\s*)?(?:年|月|天|日|週|周|季|小時|小时|分鐘|分钟|秒|星期|禮拜|礼拜|世紀|世纪))`,
    String.raw`(?<![\d.,])(?:[1-9]|10)\s*(?:[個个](?!\s*(?:半|多|月|小時|小时|鐘頭|钟头|星期|禮拜|礼拜|工作[天日]|季度|年頭|年头|世紀|世纪))|種|种|步|項|项|類|类|點|点|層|层|階段|阶段)`
  ].join("|"),
  "g"
);

/** The numbers of a sentence that a page should hold; years and dates are not among them. */
export function measuresOf(text: string): Written[] {
  const numbers = sourceNumbers(text);
  for (const [, amount] of text.normalize("NFKC").matchAll(SMALL_MEASURE))
    if (!numbers.some(item => item.amount === amount)) numbers.push({ amount, step: 1 });
  return numbers;
}
/** Whether a sentence states a number or a year at all: then it must be found for the card to be 高. */
export const statesNumber = (text: string): boolean =>
  measuresOf(text).length > 0 || /\d/.test(text.normalize("NFKC").replace(COUNTED, " "));

const HEAD_WITH_UNIT = /^[^\d]{1,30}[(（](?:\s*[^\s\d()（）](?:[^\d()（）]{0,10}[^\s\d()（）])?\s*|\s+)[)）]$/;
const VALUE_LINE = /^[^\p{L}\d]*\d[\d.,/:\s-]*(?:%|％|元|年|月|日|萬|万|億|亿|張|张|倍)*$/u;
const TABLE_REACH = 40;
/**
 * Whether the page has a table about `text` with the names of its columns and no values: they are loaded after the page, so the program
 * never saw them. A page comes one cell a line.
 */
export function emptyTableFor(page: string, text: string): boolean {
  const lines = page
    .split(/\r?\n/)
    .map(line => line.trim())
    .filter(Boolean);
  return lines.some(
    (line, at) =>
      HEAD_WITH_UNIT.test(line) &&
      // One of several columns, and none of them has a value.
      lines.slice(Math.max(at - 3, 0), at + 4).filter(other => HEAD_WITH_UNIT.test(other)).length > 1 &&
      speakAlike(line, text) &&
      !lines.slice(at + 1, at + 1 + TABLE_REACH).some(other => VALUE_LINE.test(other))
  );
}

/** Whether a number the sentence states still has to be found: not one it says it assumed, worked out or did not find. */
export const owesSource = (text: string): boolean =>
  statesNumber(text) &&
  !asksUser(text) &&
  !saysNotFound(text) &&
  !ASSUMED.test(text) &&
  !ESTIMATED.test(text) &&
  !DERIVED.test(text);

/** A sentence with a number that was not found. gone: its page was read and has it not; unread: its page (or table) was not read. */
export interface Unfound {
  sentence: CitedSentence;
  fate: "gone" | "unread";
  numbers: Written[];
  /** The page whose table came without values. */
  emptyPage?: string;
}

export interface UnfoundInput {
  /** The sentences no page was confirmed to hold, as they stand in the note now, with the proofread's answer. */
  open: readonly { sentence: CitedSentence; answer?: SourceAnswer }[];
  sources: readonly ProofSource[];
  /** The other pages the program read. */
  more?: readonly string[];
  /** The page the writer named for a number of a sentence that cites none itself. */
  named?: (sentence: CitedSentence) => ProofSource | undefined;
}

/** Which sentences lose a number, and which stand on a page nobody read. The others keep what they say. */
export function unfoundNumbers({ open, sources, more = [], named }: UnfoundInput): Unfound[] {
  const read = sources.filter(wasRead);
  const find = numberFinder([...read.map(item => item.text), ...more]);
  return open.flatMap(({ sentence, answer }): Unfound[] => {
    // Only what the proofreader looked for and did not find: a sentence it was not asked about, or found, is left.
    if (answer?.verdict !== "absent" && answer?.verdict !== "different") return [];
    const { text } = sentence;
    if (!owesSource(text)) return [];
    const numbers = measuresOf(text);
    const missing = numbers.filter(number => !find(number, text, "", !!sentence.row));
    const found = numbers.filter(number => !missing.includes(number)).map(number => Number(number.amount));
    const unfound = missing.filter(number => !workedOut(number.amount, found));
    if (!unfound.length) return [];
    const own = sentence.sources.length ? undefined : named?.(sentence);
    const ownPages = own ? [own] : read.filter(item => sentence.sources.includes(item.id));
    const empty = (ownPages.length ? ownPages : read).find(item => wasRead(item) && emptyTableFor(item.text, text));
    const closed =
      sentence.closed ||
      (ownPages.length ? ownPages.some(item => !wasRead(item)) : sources.some(item => !wasRead(item)));
    return [
      {
        sentence,
        fate: empty || closed ? "unread" : "gone",
        numbers: unfound,
        ...(empty ? { emptyPage: empty.id } : {})
      }
    ];
  });
}

/**
 * Of the sentences the proofread confirmed, the ones that state a number just taken out elsewhere and that neither the passage copied for
 * them holds nor any page beside their own subject: a sentence with two facts is easily confirmed for one of them. With those numbers.
 */
export function stillStating(
  confirmed: readonly Backed[],
  lost: readonly Written[],
  pages: readonly string[]
): { sentence: CitedSentence; numbers: Written[] }[] {
  const amounts = new Set(lost.map(item => item.amount));
  if (!amounts.size) return [];
  const find = numberFinder(pages);
  return confirmed.flatMap(({ sentence, shown }) => {
    if (!owesSource(sentence.text)) return [];
    const copied = pageAmountsOf(shown.join("\n"));
    const numbers = measuresOf(sentence.text).filter(
      number => amounts.has(number.amount) && !holds(copied, number) && !find(number, sentence.text, "", !!sentence.row)
    );
    return numbers.length ? [{ sentence, numbers }] : [];
  });
}

/** One statement that was taken out: a sentence as written, or the number of a table cell with what it is of. */
export interface Removed {
  text: string;
  cell?: true;
}

const tidy = (line: string): string => line.replace(/[，；;,、]\s*$/, "。");
const paired = (line: string): boolean => balanced(line) && (line.match(/==/g)?.length ?? 0) % 2 === 0;

/** The line without the sentence `raw`: the words that lead a series in, and the citation at its end, stay with what is left of it. */
function withoutSentence(line: string, raw: string, marks: readonly string[]): string | undefined {
  const at = line.indexOf(raw);
  if (at < 0) return undefined;
  let before = line.slice(0, at);
  const rested = line.slice(at + raw.length);
  // A mark behind the sentence goes with it.
  const after = rested.slice(marks.find(mark => rested.startsWith(mark))?.length ?? 0);
  const series = /[；;]\s*$/;
  const prefix = PREFIX.exec(line)?.[0] ?? "";
  const lead = series.test(raw) && after.trim() && before.length <= prefix.length ? (LEAD.exec(raw)?.[0] ?? "") : "";
  if (!series.test(raw) && series.test(before)) {
    const last = lastCitation(raw);
    const cited = last ? raw.slice(last.index).replace(/[。.！!？?；;]\s*$/, "") : "";
    before = `${before.replace(series, "")}${cited}。`;
  }
  const rest = `${before}${lead}${after.replace(/^\s+/, before.trim() ? " " : "")}`;
  if (!rest.slice(prefix.length).trim()) return "";
  const next = tidy(rest.trimEnd());
  return paired(next) || !paired(line) ? next : undefined;
}

const cellsOf = (line: string): string[] => line.split(/(?<!\\)\|/);
/** The row with "—" for each cell whose number was not found; the first cell names the row and stays. */
function withoutCells(line: string, heads: readonly string[], numbers: readonly Written[]): [string, Removed[]] {
  const cells = cellsOf(line);
  const label = bare(cells[1] ?? "");
  const gone: Removed[] = [];
  const next = cells.map((cell, at) => {
    if (at < 2 || !cell.trim()) return cell;
    const said = bare(cell);
    const mine = measuresOf(`${heads[at] ?? ""}: ${said}`);
    if (!mine.some(number => numbers.some(item => item.amount === number.amount || scaled(item.amount, number.amount))))
      return cell;
    gone.push({ text: `${label} ${heads[at] ?? ""} ${said}`.replace(/\s+/g, " ").trim(), cell: true });
    return " — ";
  });
  return [next.join("|"), gone];
}

/** Whether a line says something: not blank, no heading, rule, code fence, callout title alone or source line. */
const says = (line: string): boolean =>
  !!line.replace(/^[\s>]+/, "").trim() &&
  !/^\s*#{1,6}\s/.test(line) &&
  !RULE.test(line) &&
  !DEFINITION.test(line) &&
  !/^[\s>]*\[!\w+\][+-]?/.test(line) &&
  !isSourceLine(line) &&
  !nothingNewSentences().has(line.trim().replace(/[.。]$/, "")) &&
  /[\p{L}\d]/u.test(line);

/** Per line, the section it stands in as [start, end), or undefined before the first heading. */
function sections(lines: readonly string[], code: readonly boolean[]): { from: number; to: number; level: number }[] {
  const heads = lines.flatMap((line, at) => {
    const match = code[at] ? null : /^\s*(#{1,6})\s/.exec(line);
    return match ? [{ from: at, level: match[1].length }] : [];
  });
  return heads.map(({ from, level }, index) => ({
    from,
    level,
    to: heads.slice(index + 1).find(next => next.level <= level)?.from ?? lines.length
  }));
}

/** The note without what a cut left empty: a table with no row, a callout with only its title, a heading with nothing under it. */
function withoutEmpty(lines: string[], touched: ReadonlySet<number>): string[] {
  const drop = new Set<number>();
  lines.forEach((line, at) => {
    if (!touched.has(at)) return;
    // The table this row stood in.
    if (TABLE.test(line)) {
      let from = at;
      while (from > 0 && TABLE.test(lines[from - 1])) from--;
      let to = at;
      while (to + 1 < lines.length && TABLE.test(lines[to + 1])) to++;
      const rows = lines.slice(from, to + 1).map((row, index) => ({ row, at: from + index }));
      const data = rows.slice(2);
      const empty = ({ row }: { row: string }): boolean =>
        cellsOf(row)
          .slice(2, -1)
          .every(cell => !cell.trim() || cell.trim() === "—");
      for (const item of data) if (touched.has(item.at) && empty(item)) drop.add(item.at);
      if (data.every(item => drop.has(item.at))) {
        rows.forEach(item => drop.add(item.at));
        const under = lines.findIndex((next, index) => index > to && !!next.trim());
        if (under > 0 && isSourceLine(lines[under]) && webUrlsIn(lines[under]).length) drop.add(under);
      }
    } else if (!line.replace(/^[\s>]+/, "").trim()) {
      drop.add(at);
      if (!/^\s*>/.test(line)) return;
      let from = at;
      while (from > 0 && /^\s*>/.test(lines[from - 1])) from--;
      let to = at;
      while (to + 1 < lines.length && /^\s*>/.test(lines[to + 1])) to++;
      const body = lines.slice(from, to + 1);
      if (/^[\s>]*\[!/.test(body[0]) && !body.slice(1).some(says))
        body.forEach((_line, index) => drop.add(from + index));
    }
  });
  const kept = (at: number): boolean => !drop.has(at);
  const code = fencedLines([...lines]);
  for (const { from, to } of sections(lines, code).reverse()) {
    const inside = lines.slice(from + 1, to).map((line, index) => ({ line, at: from + 1 + index }));
    if (inside.some(item => touched.has(item.at)) && !inside.some(item => kept(item.at) && item.line.trim()))
      drop.add(from);
  }
  return lines
    .filter((_line, at) => kept(at))
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .split("\n");
}

/** A text without the statements that lose a number. `left`: the ones a cut would have broken, which stay. */
export function removeUnfound(
  text: string,
  chapter: number,
  unfound: readonly Unfound[],
  marks: readonly string[] = []
): { text: string; removed: Removed[]; left: Unfound[] } {
  const lines = text.split("\n");
  const removed: Removed[] = [];
  const left: Unfound[] = [];
  const touched = new Set<number>();
  for (const item of unfound) {
    const { sentence, numbers } = item;
    if (item.fate !== "gone" || sentence.chapter !== chapter) continue;
    const at = lines.findIndex(line => (sentence.row ? line === sentence.raw : line.includes(sentence.raw)));
    if (at < 0) continue;
    if (sentence.row) {
      let rule = at - 1;
      while (rule > 0 && !RULE.test(lines[rule])) rule--;
      const [next, cells] = withoutCells(lines[at], cellsOf(lines[rule - 1] ?? "").map(bare), numbers);
      if (cells.length) {
        lines[at] = next;
        touched.add(at);
        removed.push(...cells);
      } else left.push(item);
      continue;
    }
    const next = withoutSentence(lines[at], sentence.raw, marks);
    if (next === undefined) {
      left.push(item);
      continue;
    }
    lines[at] = next || (/^\s*>/.test(lines[at]) ? ">" : "");
    touched.add(at);
    removed.push({ text: bare(sentence.raw) });
  }
  return { text: removed.length ? withoutEmpty(lines, touched).join("\n") : text, removed, left };
}

/** Whether a note's text says nothing any more: only headings, sources, its update log and open questions are left. */
export function saysNothing(text: string): boolean {
  const lines = text.split("\n");
  const code = fencedLines([...lines]);
  const logs = updateLogKeys();
  const quiet = new Set<number>();
  for (const { from, to } of sections(lines, code)) {
    const name = lines[from]
      .replace(/^\s*#{1,6}\s+|(?<![\s#])\s*(?:#+\s*)?$|(?<=#)\s+#+\s*$|(?<!#)#+\s*$(?<=^\s*#{1,6}\s+#+\s*)|$/g, "")
      .replace(/[：:]$/, "");
    if (
      logs.has(name.toLowerCase()) ||
      isOpenQuestionsHeading(name) ||
      /^(?:來源|来源|參考資料|参考资料|sources|references)$/i.test(name)
    )
      for (let at = from; at < to; at++) quiet.add(at);
  }
  return !lines.some((line, at) => !code[at] && !quiet.has(at) && says(line));
}

/** `text` with `mark` after each of the sentences; the rows of a table get it once, on the line under it that names the source. */
export function markSentences(
  text: string,
  chapter: number,
  sentences: readonly CitedSentence[],
  mark: string,
  marks: readonly string[] = [mark],
  onRow = false
): string {
  const lines = text.split("\n");
  const has = (line: string): boolean => marks.some(item => line.includes(item));
  for (const sentence of sentences) {
    if (sentence.chapter !== chapter) continue;
    const at = lines.findIndex(line => (sentence.row ? line === sentence.raw : line.includes(sentence.raw)));
    if (at < 0) continue;
    if (sentence.row) {
      const under = lines.findIndex((line, index) => index > at && !!line.trim() && !TABLE.test(line));
      if (!onRow && under > 0 && isSourceLine(lines[under]) && webUrlsIn(lines[under]).length) {
        if (!has(lines[under])) lines[under] = lines[under].replace(/([。.]|(?<![\s。.]))(\s*)$/, `${mark}$1$2`);
      } else if (!has(lines[at])) lines[at] = lines[at].replace(/((?<!\s)\s*\|\s*)$/, `${mark}$1`);
      continue;
    }
    const start = lines[at].indexOf(sentence.raw);
    const end = start + sentence.raw.length;
    const after = lines[at].slice(end);
    if (marks.some(item => after.trimStart().startsWith(item))) continue;
    lines[at] = `${lines[at].slice(0, end)}${mark}${after}`;
  }
  return lines.join("\n");
}

/** A longer preview without the sentences that state one of `amounts`; undefined when less than half of it would be left. */
export function withoutAmounts(text: string, amounts: ReadonlySet<string>): string | undefined {
  if (!measuresOf(text).some(item => amounts.has(item.amount))) return text;
  const next = text
    .split("\n")
    .map(line =>
      linkSafeSentences(line)
        .filter(sentence => !measuresOf(sentence).some(item => amounts.has(item.amount)))
        .join("")
        .trimEnd()
    )
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  return next.length * 2 >= text.length ? next : undefined;
}

/** Without the charts that still draw a number that was taken out and stands nowhere else in the note. */
export function withoutStaleCharts(text: string, numbers: readonly Written[]): string {
  if (!numbers.length) return text;
  const lines = text.split("\n");
  const code = fencedLines([...lines]);
  const prose = new Set(measuresOf(lines.filter((_line, at) => !code[at]).join("\n")).map(item => item.amount));
  const lost = numbers.filter(item => !prose.has(item.amount) && Number(item.amount) > 10);
  if (!lost.length) return text;
  const out: string[] = [];
  for (let at = 0; at < lines.length; at++) {
    if (!/^\s*(?:```+|~~~+)\s*mermaid\b/.test(lines[at])) {
      out.push(lines[at]);
      continue;
    }
    let end = at + 1;
    while (end < lines.length && !/^\s*(?:```+|~~~+)\s*$/.test(lines[end])) end++;
    const block = lines.slice(at, end + 1);
    const drawn = new Set(sourceNumbers(block.join("\n")).map(item => item.amount));
    if (!lost.some(item => drawn.has(item.amount))) out.push(...block);
    at = end;
  }
  return out.join("\n").replace(/\n{3,}/g, "\n\n");
}

/** Lines in the update log (made when the note has none) that name what was taken out, so the reader is told what is gone. */
export function logRemoved(text: string, removed: readonly Removed[], language: ContentLanguage, date: string): string {
  const separator = translateNote(language, "note.list_separator");
  const plain = (item: Removed): string => bare(item.text).replace(/(?<![。.；;])[。.；;]+$/, "");
  const cells = [...new Set(removed.filter(item => item.cell).map(plain))];
  const sentences = [...new Set(removed.filter(item => !item.cell).map(plain))];
  const said = [
    ...(cells.length ? [translateNote(language, "note.numbers_removed_0_1", cells.length, cells.join(separator))] : []),
    ...(sentences.length
      ? [
          translateNote(
            language,
            "note.sentences_removed_0_1",
            sentences.length,
            sentences.map(item => `「${item}」`).join(separator)
          )
        ]
      : [])
  ];
  if (!said.length) return text;
  const entry = said.map(line => `- ${date} ${line}`).join("\n");
  const lines = text.trimEnd().split("\n");
  const code = fencedLines([...lines]);
  const logs = updateLogKeys();
  const heading = lines.findIndex((line, at) => {
    const match = code[at] ? null : /^\s*#{1,6}\s+(?!\s)(.+(?:(?<![\s#])|(?<=#)(?=\s+#))|)\s*(?:#+\s*)?$/.exec(line);
    return !!match && logs.has(match[1].toLowerCase());
  });
  if (heading < 0) return `${lines.join("\n")}\n\n### ${translateNote(language, "detail.update_log")}\n\n${entry}`;
  let end = heading + 1;
  while (end < lines.length && (code[end] || !/^\s*#{1,6}\s/.test(lines[end])) && !DEFINITION.test(lines[end])) end++;
  while (end > heading + 1 && !lines[end - 1].trim()) end--;
  const before = end === heading + 1 || !/^\s*[-*+]\s/.test(lines[end - 1]) ? [""] : [];
  lines.splice(end, 0, ...before, entry, ...(lines[end]?.trim() ? [""] : []));
  return lines.join("\n");
}
