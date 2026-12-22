/**
 * The coverage check of a full research: every number that a note's sentence states must be (1) on a page the program read, (2) worked
 * out from numbers the sentence or the tagged claims have, or (3) written by the writer as an assumption. The claim check only looks at
 * what the writer tagged; a number the writer forgot to tag would stay as it is. This pass looks at the whole body, by plain program
 * code (no model call, so no extra tokens).
 *
 * A number is covered when: a tagged claim holds it; any page the program read holds it; it is worked out from the sentence's other
 * numbers; or the sentence says it is an assumption or an estimate. A number that needs no source is never looked at: years and dates,
 * step and ordinal numbers (步驟 3, 第二), counts of things the sentence lists (兩個方法, 3 種), and a bare whole number up to 10.
 * A sentence that cites a page the program could not read is left as it is (the number may be on that page). Headings, code
 * and footnote definitions are never touched; with `only`, just the sentences found in that text are looked at.
 * The number is taken out with its sentence (or its table cell becomes "—") and counted, so the note never keeps a number nothing holds.
 */
import { fencedLines } from "../ai/markdown-blocks";
import { amountsWithStep } from "./evidence-tokens";
import { DEFINITION } from "./steps/research-proof/citations";
import { ESTIMATED } from "./source-quotes";
import {
  holds,
  pageAmountsOf,
  sentencesOf,
  spelled,
  withoutWhen,
  workedOut,
  type Written
} from "./source-number-check";
import { translateNote, type ContentLanguage } from "../i18n";
import { webUrlKey } from "./web-sources";
import type { WriterClaim } from "./claim-check";

/** A sentence that says its number is an assumption (the writer owns it; no page is expected to hold it). */
const ASSUMED = /假設|假设|假定|假如|假想|設想|设想|情境|情景|\bassum(?:e|es|ed|ing|ption)\b|\bhypothetical\b/i;
/** A sentence's own word that a number in it is worked out. */
const DERIVED = /反推|推論|推论|推斷|推断|相減|相减|相加|加總|加总|折合|合計|合计|總計|总计/;
/** A count of the things a sentence lists, a step or an ordinal: no quantity of a source. */
const STRUCTURE = [
  /(?:第|步驟|步骤|Step|step|STEP|方法|方案|階段|阶段|Phase|phase)\s*[0-9一二兩两三四五六七八九十]+/g,
  /[0-9一二兩两三四五六七八九十]{1,2}\s*(?:個|个|種|种|步|項|项|類|类|者|位|條|条|點|点|層|层|大|層面|面向|方面|階段|阶段|角度|原則|原则|招|式|派|組|组|名)/g
];
const CITE = /\[\^[^\]\n]+\]|\[[^\]\n]*\]\([^)\n]*\)|https?:\/\/[^\s<>)\]]+/g;
const BARE_SMALL = 10;
/** A line with a picture or an address that carries a query (…?w=600&…): its digits are no figure of the note, and a ? or ! in it would cut it into pieces. */
const MEDIA_LINE = /!\[[^\]\n]*\]\(|<img\b|https?:\/\/[^\s<>)\]]*[?&=]/i;

/**
 * Whether the pipeline cuts what this pass finds. Off until it has run on real full-research notes with the pages they cited and
 * wrongly cut sentences are near 0; until then the pass only counts (`uncovered` of the proof outcome).
 */
export const COVERAGE_REMOVES = false;

export interface CoverageResult {
  text: string;
  /** How many sentences (or table cells) were taken out. */
  removed: number;
  /** The sentences taken out, as written. */
  dropped: string[];
}

/** The page address behind each footnote label of the note. */
function footnoteUrls(lines: readonly string[]): Map<string, string[]> {
  const out = new Map<string, string[]>();
  for (const line of lines) {
    const match = DEFINITION.exec(line);
    if (!match || match[1] !== "^") continue;
    out.set(
      match[2].trim().toLocaleLowerCase(),
      [...match[3].matchAll(/https?:\/\/[^\s<>)\]]+/g)].map(found => found[0])
    );
  }
  return out;
}

/** The addresses a sentence cites: its footnote marks' pages and its own links. */
function citedBy(sentence: string, byLabel: ReadonlyMap<string, string[]>): string[] {
  const urls: string[] = [];
  for (const mark of sentence.matchAll(/\[\^([^\]\n]+)\]/g))
    urls.push(...(byLabel.get(mark[1].trim().toLocaleLowerCase()) ?? []));
  for (const link of sentence.matchAll(/https?:\/\/[^\s<>)\]]+/g)) urls.push(link[0]);
  return urls;
}

/** The numbers of a sentence that a source could hold (see the head of this file). */
function sourceNumbers(sentence: string): Written[] {
  let text = sentence.replace(CITE, " ").normalize("NFKC");
  for (const pattern of STRUCTURE) text = text.replace(pattern, " ");
  return amountsWithStep(withoutWhen(spelled(text))).filter(
    item => !(Number.isInteger(Number(item.amount)) && Number(item.amount) <= BARE_SMALL) && Number(item.amount) > 0
  );
}

/**
 * `text` without the statements whose numbers nothing holds. `claims` are the writer's tags (any verdict: a tag whose page lacks the
 * number is the claim check's to take out), `pageOf` the page the program read for an address (undefined: not read). `only`: when given,
 * just the sentences that stand in it are looked at (the new text of a run that added to a note the user also wrote in).
 */
export function dropUncovered(
  text: string,
  claims: readonly WriterClaim[],
  pageOf: (url: string) => string | undefined,
  options: { only?: string } = {}
): CoverageResult {
  const lines = text.split("\n");
  const code = fencedLines([...lines]);
  const byLabel = footnoteUrls(lines);
  const pages = new Map<string, Set<string> | undefined>();
  const amountsOf = (url: string): Set<string> | undefined => {
    const key = webUrlKey(url);
    if (!pages.has(key)) {
      const page = pageOf(url);
      pages.set(key, page ? pageAmountsOf(page) : undefined);
    }
    return pages.get(key);
  };
  // Every address the note cites with a page: a number that none of them holds is the one nothing supports.
  const allUrls = [...new Set([...byLabel.values()].flat().concat(claims.map(claim => claim.url).filter(Boolean)))];
  const read = allUrls.map(amountsOf).filter((item): item is Set<string> => !!item);
  const tagged = claims.flatMap(claim =>
    amountsWithStep(withoutWhen(spelled(`${claim.text} ${claim.from.join(" ")}`)))
  );
  const onlyText = options.only?.normalize("NFKC").replace(CITE, "").replace(/\s+/g, "");
  const dropped: string[] = [];
  const isCovered = (sentence: string): boolean => {
    if (onlyText && !onlyText.includes(sentence.normalize("NFKC").replace(/\s+/g, "").replace(CITE, ""))) return true;
    if (ASSUMED.test(sentence) || ESTIMATED.test(sentence) || DERIVED.test(sentence)) return true;
    const numbers = sourceNumbers(sentence);
    if (!numbers.length) return true;
    const urls = citedBy(sentence, byLabel);
    // A page this sentence cites that was not read may hold the number: the sentence is left as it is.
    if (urls.some(url => !amountsOf(url))) return true;
    const pool = [...numbers, ...tagged].map(item => Number(item.amount));
    return numbers.every(
      number =>
        tagged.some(item => item.amount === number.amount) ||
        read.some(amounts => holds(amounts, number)) ||
        workedOut(
          number.amount,
          pool.filter(value => value !== Number(number.amount))
        )
    );
  };
  const out: string[] = [];
  lines.forEach((line, at) => {
    if (code[at] || DEFINITION.test(line) || /^\s*#{1,6}\s/.test(line) || MEDIA_LINE.test(line)) {
      out.push(line);
      return;
    }
    if (/^[\s>]*\|/.test(line)) {
      // A table row: a cell whose number nothing holds becomes "—", the row stays.
      const cells = line.split(/(?<!\\)\|/);
      const next = cells.map(cell => {
        if (!cell.trim() || /^[\s:-]+$/.test(cell) || isCovered(cell)) return cell;
        dropped.push(cell.trim());
        return " — ";
      });
      out.push(next.join("|"));
      return;
    }
    const prefix = line.match(/^[\s>]*(?:[-*+]\s+|\d+[.)]\s+)?/)?.[0] ?? "";
    const sentences = sentencesOf(line.slice(prefix.length));
    const kept = sentences.filter(sentence => {
      if (isCovered(sentence)) return true;
      dropped.push(sentence.trim());
      return false;
    });
    if (kept.length === sentences.length) {
      out.push(line);
      return;
    }
    const joined = kept.join("").replace(/^\s+/, "");
    const next = joined ? (prefix + joined).replace(/[，；;,]\s*$/, "。") : "";
    if (next !== "") out.push(next);
  });
  return { text: out.join("\n"), removed: dropped.length, dropped };
}

/**
 * `text` with a plain mark after each sentence that cites a page the program could not read ("（這個來源沒讀到）"), so a reader sees which
 * sentence stands on a source nobody read. Program only (no model call). A sentence already marked, a table row, a heading, code and a
 * footnote definition are left alone; with `only`, just the sentences found in that text.
 */
export function markUnreadSources(
  text: string,
  pageOf: (url: string) => string | undefined,
  language: ContentLanguage,
  options: { only?: string } = {}
): { text: string; marked: number } {
  const lines = text.split("\n");
  const code = fencedLines([...lines]);
  const byLabel = footnoteUrls(lines);
  const mark = translateNote(language, "note.sentence_source_unread");
  const onlyText = options.only?.normalize("NFKC").replace(CITE, "").replace(/\s+/g, "");
  let marked = 0;
  const out = lines.map((line, at) => {
    if (code[at] || DEFINITION.test(line) || /^\s*#{1,6}\s/.test(line) || /^[\s>]*\|/.test(line)) return line;
    // A mark written before is taken off and put back, so a second pass changes nothing.
    const bare = line.split(mark).join("");
    const prefix = bare.match(/^[\s>]*(?:[-*+]\s+|\d+[.)]\s+)?/)?.[0] ?? "";
    let added = 0;
    const next = sentencesOf(bare.slice(prefix.length)).map(sentence => {
      const urls = citedBy(sentence, byLabel);
      if (!urls.length || !urls.some(url => !pageOf(url))) return sentence;
      if (onlyText && !onlyText.includes(sentence.normalize("NFKC").replace(/\s+/g, "").replace(CITE, "")))
        return sentence;
      added += 1;
      return `${sentence.replace(/\s+$/, "")}${mark}${/\s$/.test(sentence) ? " " : ""}`;
    });
    if (!added) return line;
    const result = prefix + next.join("");
    if (result !== line) marked += added;
    return result;
  });
  return { text: out.join("\n"), marked };
}
