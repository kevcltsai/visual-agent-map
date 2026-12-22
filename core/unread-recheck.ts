/**
 * What becomes of a full research's statements that nothing backs yet: numbers and sentences that stand on a page the program could not
 * read, and facts the proofread could not confirm. The claim check leaves them alone (the
 * page may well hold them), so they stayed in the note with nothing behind them. Here one more look-up asks for another source, and the
 * program, never the model, sorts each number by what it reads itself:
 *  - confirmed: a page of another source holds it. The citation next to it points there and the source list says so.
 *  - missing: the look-up opened pages and names it among what it could not check. It leaves the note, summary, preview, tables and charts, and the update log
 *    names it.
 *  - unsure: the program cannot tell (no look-up, one that is silent about it, a page it could not read, a figure in another unit). It
 *    stays, and says so.
 * A right number taken out is worse than an unproven one that says so: every doubt is `unsure`, never `missing`.
 */
import { fencedLines } from "../ai/markdown-blocks";
import { isNewSourcesHeading, isOpenQuestionsHeading, updateLogKeys } from "../ai/section-aliases";
import { nothingNewSentences } from "../ai/section-locale";
import { translateNote, type ContentLanguage } from "../i18n";
import { balanced, locateClaim, type ClaimVerdict, type WriterClaim } from "./claim-check";
import {
  ASSUMED,
  citedBy,
  DERIVED,
  footnoteUrls,
  LINK,
  linkSafeSentences,
  scaled,
  sourceNumbers
} from "./number-coverage";
import { ESTIMATED, pageHolds, pageSentence, siteOf } from "./source-quotes";
import { CITE, carriesFigures, smallFigures } from "./sentence-proof";
import { pageAround, withoutAround } from "./page-context";
import { inferred, sentenceKind } from "./own-view";
import type { RecheckFound } from "./steps/research-lookup/step";
import { holds, pageAmountsOf, type Written } from "./source-number-check";
import { DEFINITION } from "./steps/research-proof/citations";
import { asRead } from "./steps/research-proof/outcome";
import { webUrlKey, webUrlsIn } from "./web-sources";

/** At most this many statements, and this much of the note around them, go into the one look-up; the rest stay `unsure`. */
export const RECHECK_MAX = 40;
export const RECHECK_SCOPE_CHARS = 4000;
/** At most this many pages the look-up names are opened by the program. */
export const RECHECK_PAGES = 6;

/** A tagged number (wherever the note repeats it), or one `sentence` of the note, which alone is confirmed, taken out or kept. */
export interface Statement extends WriterClaim {
  sentence?: true;
}

export interface Settled {
  /** `fact`: the whole sentence the look-up put to that page, when the page sentence it copied carries all its figures. */
  confirmed: { claim: Statement; url: string; fact?: string }[];
  missing: Statement[];
  unsure: Statement[];
  /** Of the unsure: a page sentence was found for it that lacks one of its figures. It stays in the summary too, named open. */
  partly?: Statement[];
}

type PageOf = (url: string) => string | undefined;
const TABLE = /^[\s>]*\|/;
const RULE = /^[\s>]*\|?[\s:|-]*-[\s:|-]*$/;
const BAR = /(?<!\\)\|/;
const MEDIA = /!\[[^\]\n]*\]\(|<img\b/i;
const PREFIX = /^[\s>]*(?:[-*+]\s+|\d+[.)]\s+)?/;
const NUMBER = /\d[\d,]*(?:\.\d+)?\s*(?:[%％]|[十百千]*[萬万億亿]|(?:thousand|million|billion|trillion)\b)?/gi;

const CITATIONS = /<a\b[^>\n]*>.*?<\/a>|\[[^\]\n]*\]\(<?[^)\n]*>?\)|\[\^[^\]\n]+\]/g;
const LEADING_CITATION = /^(?:\s*(?:\[[^\]\n]*\]\(<?[^)\n]*>?\)|<a\b[^>\n]*>.*?<\/a>|\[\^[^\]\n]+\]))+/;
const TRAILING_CITATION = /(?:\s*(?:\[[^\]\n]*\]\(<?[^)\n]*>?\)|<a\b[^>\n]*>[^<\n]*<\/a>|\[\^[^\]\n]+\]))+\s*$/;
/** The sentences of a line, each with the citations that follow its full stop ("…185 元。[甲](…)"): joined again they are the line. */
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

const own = (sentence: string): boolean => ASSUMED.test(sentence) || ESTIMATED.test(sentence) || DERIVED.test(sentence);

/** The numbers of a statement as the note writes them, for the lines a reader sees. */
const shownNumbers = (claims: readonly Statement[]): string[] => [
  ...new Set(
    claims.flatMap(claim =>
      [
        ...claim.text
          .replace(LINK, " ")
          .replace(/\[\^[^\]\n]+\]/g, " ")
          .matchAll(NUMBER)
      ]
        .map(match => match[0].trim())
        .filter(text => sourceNumbers(text).length > 0)
    )
  )
];

const squeeze = (text: string): string =>
  text
    .normalize("NFKC")
    .replace(CITATIONS, "")
    .replace(/[\s*_=`「」（()）]+|[。.，,；;]+$/g, "")
    .toLocaleLowerCase();
const isIn = (sentence: string, claim: WriterClaim): boolean => {
  const wanted = squeeze(claim.text);
  return wanted.length > 0 && squeeze(sentence).includes(wanted);
};
/** "以上數字來自…", "數據出處同上表": a sentence that only points at a source states nothing. */
const POINTS_AT =
  /^(?:以上|上述|上表|本表|表中|這些|这些|數字|数字|數據|数据|資料|资料|均|皆|都|的)*(?:來自|来自|出處|出处|來源|来源|sources?[:：])/i;
const pointsOnly = (sentence: string): boolean => {
  const rest = squeeze(sentence);
  return rest.length < 2 || (rest.length < 24 && POINTS_AT.test(rest));
};

/**
 * The statements to look at again: the writer's tags with a number whose page was not read, the note's sentences that cite such a page,
 * and `doubted`, the facts the proofread could not confirm. The writer's own view (core/own-view.ts) is none of them.
 */
export function unreadStatements(
  detail: string,
  verdicts: readonly ClaimVerdict[],
  pageOf: PageOf,
  doubted: readonly string[] = []
): Statement[] {
  const out: Statement[] = verdicts
    .filter(item => item.why === "unread" && sourceNumbers(item.claim.text).length > 0)
    .map(item => item.claim);
  const tagged = amountsOf(out);
  const lines = detail.split("\n");
  const code = fencedLines([...lines]);
  const still = quietLines(lines, code);
  const byLabel = footnoteUrls(lines);
  const add = (sentence: string, url: string): void => {
    const text = sentence.trim();
    const numbers = sourceNumbers(text);
    // Its numbers are asked about by their tags; asking about the sentence too would be the same question twice.
    if (
      numbers.length &&
      numbers.every(mine => tagged.some(item => item.amount === mine.amount || scaled(item.amount, mine.amount)))
    )
      return;
    const claim: Statement = { text, url, basis: "source", from: [], sentence: true };
    if (out.some(item => item.sentence && (isIn(item.text, claim) || isIn(text, item)))) return;
    out.push(claim);
  };
  lines.forEach((line, at) => {
    if (code[at] || still[at] || TABLE.test(line)) return;
    for (const sentence of sentencesOf(line.replace(PREFIX, ""))) {
      const url = citedBy(sentence, byLabel).find(item => !pageOf(item));
      if (url && !pointsOnly(sentence) && sentenceKind(sentence, line) !== "own") add(sentence, url);
    }
  });
  // A tag with no number: its sentence, also when that sentence names no source.
  for (const { claim, why } of verdicts)
    if (why === "unread" && !sourceNumbers(claim.text).length && sentenceKind(claim.text) !== "own")
      add(claim.text, claim.url);
  // A quote may hold several sentences; each is asked about, confirmed or taken out alone.
  for (const quote of doubted)
    for (const sentence of sentencesOf(quote.replace(/\n+/g, " ")))
      if (sentenceKind(sentence, quote) !== "own" && squeeze(sentence).length > 1) add(sentence, "");
  return out;
}

/** Lines whose numbers are no statement of the note: headings, footnotes, pictures, the update log, the sources and the open questions. */
function quietLines(lines: readonly string[], code: readonly boolean[], headings = true): boolean[] {
  const logs = updateLogKeys();
  let level = 0;
  return lines.map((line, at) => {
    const heading = code[at] ? null : /^\s*(#{1,6})\s+(.*?)\s*#*\s*$/.exec(line);
    if (heading) {
      const name = heading[2].replace(/[：:]\s*$/, "").trim();
      if (level && heading[1].length <= level) level = 0;
      if (!level && (logs.has(name.toLowerCase()) || isOpenQuestionsHeading(name) || isNewSourcesHeading(name)))
        level = heading[1].length;
      return headings || level > 0;
    }
    return level > 0 || DEFINITION.test(line) || MEDIA.test(line);
  });
}

/** What the look-up is asked: each statement with the line of the note it stands in (a table row with its header), and the pages to avoid. */
export function recheckScope(
  detail: string,
  claims: readonly Statement[],
  language: ContentLanguage
): { scope: string; asked: Statement[] } {
  const lines = detail.split("\n");
  const code = fencedLines([...lines]);
  let header = "";
  const contexts = lines.map((line, at) => {
    if (code[at] || /^\s*#{1,6}\s/.test(line)) return "";
    if (TABLE.test(line)) {
      if (RULE.test(lines[at + 1] ?? "")) header = line.trim();
      return header && header !== line.trim() ? `${header} → ${line.trim()}` : "";
    }
    return line.replace(PREFIX, "").trim();
  });
  const asked: Statement[] = [];
  const said = new Set<string>();
  let scope = "";
  const urls = new Set<string>();
  for (const claim of claims.slice(0, RECHECK_MAX)) {
    const pattern = locateClaim(claim.text);
    const context = claim.sentence
      ? claim.text
          .replace(CITATIONS, "")
          .replace(/（\s*）|\(\s*\)/g, "")
          .trim()
      : (contexts.find(line => line && pattern.test(line.normalize("NFKC"))) ?? claim.text);
    const item = said.has(context) ? "" : `- ${context.slice(0, 400)}\n`;
    if (scope.length + item.length > RECHECK_SCOPE_CHARS) break;
    said.add(context);
    scope += item;
    if (claim.url) urls.add(claim.url);
    asked.push(claim);
  }
  const avoid = [...urls].map(url => `- ${url}`).join("\n");
  return {
    scope: `${translateNote(language, "research.recheck_statements")}\n${scope}${avoid ? `\n${translateNote(language, "research.recheck_avoid")}\n${avoid}` : ""}`,
    asked
  };
}

const near = (amounts: Iterable<string>, number: Written): boolean =>
  [...amounts].some(amount => scaled(amount, number.amount) || scaled(number.amount, amount));

/**
 * Sorts the statements. `found`: what the look-up brought; undefined when it did not run, failed or opened no page (then
 * nothing is `missing`, and neither is a statement it says nothing about). `asked`: the statements it was asked about. `pageOf` holds the found pages the program read too. A number is confirmed when
 * the look-up's own value or sentence and the page have it; a sentence when the look-up names that very sentence and the page has, word
 * for word, the passage it copied (that the passage means the same is the look-up's judgement; the passage is shown under the source).
 */
export function settleUnread(
  claims: readonly Statement[],
  asked: readonly Statement[],
  found: RecheckFound | undefined,
  pageOf: PageOf,
  otherPages: readonly string[] = [],
  /** A page the proofread has read already: it found nothing there for the sentences it doubted. */
  readBefore: (url: string) => boolean = () => false
): Settled {
  const out: Settled = { confirmed: [], missing: [], unsure: [] };
  const unread = new Set(claims.filter(claim => claim.url).map(claim => webUrlKey(claim.url)));
  const facts = (found?.facts ?? [])
    .filter(item => !unread.has(webUrlKey(item.url)))
    // Never the statement the look-up repeats: it holds its own number.
    .map(item => ({ ...item, amounts: pageAmountsOf(`${item.value} ; ${item.quote}`), page: pageOf(item.url) }));
  const pages = new Map(facts.map(item => [item.url, item.page ? pageAmountsOf(item.page) : undefined]));
  const others = otherPages.map(pageAmountsOf);
  const named = (claim: Statement, numbers: readonly Written[]): boolean =>
    !!found?.notFound.some(item => {
      if (claim.sentence) return squeeze(item).includes(squeeze(claim.text));
      const said = sourceNumbers(item);
      return numbers.every(number =>
        said.some(mine => mine.amount === number.amount || scaled(number.amount, mine.amount))
      );
    });
  // A page or a fact with the same figure, or the same digits in another unit: too close to call the number missing.
  const close = (numbers: readonly Written[]): boolean =>
    numbers.length > 0 &&
    (facts.some(item => numbers.some(number => holds(item.amounts, number) || near(item.amounts, number))) ||
      [...pages.values(), ...others].some(page => page && numbers.every(number => near(page, number))));
  for (const claim of claims) {
    if (!found || !asked.includes(claim)) {
      out.unsure.push(claim);
      continue;
    }
    const numbers = sourceNumbers(claim.text);
    const every = (amounts: ReadonlySet<string>): boolean => numbers.every(number => holds(amounts, number));
    if (claim.sentence) {
      const same = facts
        .filter(item => squeeze(item.fact) === squeeze(claim.text))
        // The page sentence that has all its figures first.
        .sort((a, b) => Number(carriesFigures(claim.text, [b.quote])) - Number(carriesFigures(claim.text, [a.quote])));
      const hit = same.find(
        item => item.page && pageSentence(item.page, item.quote) && every(item.amounts) && every(pages.get(item.url)!)
      );
      const held =
        hit &&
        (figuresIn(claim.text).length
          ? carriesFigures(claim.text, [hit.quote]) ||
            carriesFigures(withoutAround(claim.text, pageAround(hit.page!, hit.quote)) ?? claim.text, [hit.quote])
          : // No figure to compare: another page than the proofread's, and one that names whom the sentence names.
            !readBefore(hit.url) && namesIn(claim.text).every(name => hit.quote.toLowerCase().includes(name)));
      if (hit && held) out.confirmed.push({ claim, url: hit.url });
      else if (hit) {
        out.unsure.push(claim);
        (out.partly ??= []).push(claim);
      } else if (same.length || !named(claim, numbers) || close(numbers) || sentenceKind(claim.text) !== "fact")
        out.unsure.push(claim);
      else out.missing.push(claim);
      continue;
    }
    // A lone small whole number (15) stands on almost any page: finding it proves nothing.
    const telling = numbers.length > 1 || !/^\d{1,2}$/.test(numbers[0].amount) || /[^\d\s.,]/.test(claim.text);
    const hit = facts.find(item => {
      const page = pages.get(item.url);
      return telling && page && every(item.amounts) && every(page);
    });
    if (hit) {
      const whole = pageHolds(hit.page!, hit.quote) && carriesFigures(hit.fact, [hit.quote]);
      out.confirmed.push({ claim, url: hit.url, ...(whole ? { fact: hit.fact } : {}) });
    } else if (!named(claim, numbers) || close(numbers)) out.unsure.push(claim);
    else out.missing.push(claim);
  }
  return out;
}

/** The numbers of the tagged statements: a `sentence` stands or goes by itself, so its numbers say nothing about the rest of the note. */
function amountsOf(claims: readonly Statement[]): Written[] {
  return claims.filter(claim => !claim.sentence).flatMap(claim => sourceNumbers(claim.text));
}
const sentencesIn = (claims: readonly Statement[]): Statement[] => claims.filter(claim => claim.sentence);

/** Whether a text states one of `numbers`; in a table or chart, whose unit stands elsewhere, also without its unit. */
const states = (text: string, numbers: readonly Written[], bare: boolean): boolean =>
  sourceNumbers(text).some(mine =>
    numbers.some(number => mine.amount === number.amount || (bare && scaled(number.amount, mine.amount)))
  );

/** The part of `text` a reader reads as content: no heading, source, log or question line, no citation. */
function proseLength(text: string): number {
  const lines = text.split("\n");
  const quiet = quietLines(lines, fencedLines([...lines]));
  return lines
    .filter((line, at) => !quiet[at])
    .join("")
    .replace(LINK, "")
    .replace(/[\s|>#*`-]+/g, "").length;
}

const isChart = (line: string): boolean => /^[\s>]*(?:```|~~~)\s*mermaid\b/i.test(line);
/** A chart line without its axis range, whose digits are a scale and no figure. */
const chartFigures = (lines: readonly string[]): string =>
  lines.filter(line => !/^[\s>]*y-axis\b/.test(line)).join("\n");

/** The blocks of a text: a table, a chart or one line. */
function blocksOf(lines: readonly string[]): { kind: "table" | "chart" | "code" | "line"; from: number; to: number }[] {
  const code = fencedLines([...lines]);
  const out: { kind: "table" | "chart" | "code" | "line"; from: number; to: number }[] = [];
  for (let at = 0; at < lines.length; at += 1) {
    const from = at;
    if (code[at]) {
      const close = /^[\s>]*(?:```+|~~~+)\s*$/;
      while (at + 1 < lines.length && code[at + 1]) {
        at += 1;
        if (close.test(lines[at])) break;
      }
      out.push({ kind: isChart(lines[from]) ? "chart" : "code", from, to: at });
    } else if (TABLE.test(lines[at])) {
      while (at + 1 < lines.length && !code[at + 1] && TABLE.test(lines[at + 1])) at += 1;
      out.push({ kind: "table", from, to: at });
    } else out.push({ kind: "line", from, to: at });
  }
  return out;
}

/** Whether a table row has a number beside its name. */
const figures = (row: string): boolean => sourceNumbers(row.split(BAR).slice(2).join(" ")).length > 0;

/** `text` without the numbers of `gone`: their sentence, a table's cell ("—"; the table when nothing is left in it) or the chart. */
export function cutStatements(text: string, gone: readonly Statement[], kept: readonly Statement[] = []): string {
  const held = amountsOf(kept);
  const numbers = amountsOf(gone).filter(number => !held.some(item => item.amount === number.amount));
  const whole = sentencesIn(gone);
  if (!numbers.length && !whole.length) return text;
  const lines = text.split("\n");
  const quiet = quietLines(lines, fencedLines([...lines]));
  const out: string[] = [];
  for (const { kind, from, to } of blocksOf(lines)) {
    const block = lines.slice(from, to + 1);
    if (kind === "chart") {
      if (!states(chartFigures(block), numbers, true)) out.push(...block);
    } else if (kind === "table") {
      let cut = false;
      const body = block.flatMap((line, at) => {
        if (at === 0 || RULE.test(line)) return [line];
        let hit = false;
        const next = line
          .split(BAR)
          .map(cell => {
            if (!states(cell, numbers, true)) return cell;
            hit = true;
            return " — ";
          })
          .join("|");
        cut ||= hit;
        // A row left with its name and nothing else is no row.
        return hit && !figures(next) ? [] : [next];
      });
      const left = body.slice(1).some(figures);
      if (!cut || left) out.push(...body);
    } else if (kind === "code" || quiet[from]) out.push(...block);
    else {
      const line = block[0];
      const prefix = line.match(PREFIX)?.[0] ?? "";
      const sentences = sentencesOf(line.slice(prefix.length));
      const rest = sentences.filter(
        sentence => !whole.some(claim => isIn(sentence, claim)) && (own(sentence) || !states(sentence, numbers, false))
      );
      if (rest.length === sentences.length) {
        out.push(line);
        continue;
      }
      const joined = rest.join("").replace(/^\s+/, "");
      // A cut that would leave half a bold or bracket pair is not made; the caller finds the number still there.
      if (joined && !balanced(joined)) out.push(line);
      else if (joined) out.push(prefix + joined);
    }
  }
  return out.join("\n");
}

/** Whether taking `gone` out of a text leaves less than half of what it says. */
export const wouldEmpty = (text: string, gone: readonly Statement[], kept: readonly Statement[]): boolean => {
  const before = proseLength(text);
  return before > 0 && proseLength(cutStatements(text, gone, kept)) * 2 < before;
};

const link = (url: string): string => `[${siteOf(url)}](<${url}>)`;

/** In each sentence whose numbers another page confirmed, the citation of the unread page points to that page. */
export function pointToConfirmed(text: string, settled: Settled): string {
  if (!settled.confirmed.length) return text;
  const lines = text.split("\n");
  const code = fencedLines([...lines]);
  const quiet = quietLines(lines, code);
  const byLabel = footnoteUrls(lines);
  const open = amountsOf([...settled.unsure, ...settled.missing]);
  return lines
    .map((line, at) => {
      if (code[at] || quiet[at] || TABLE.test(line)) return line;
      const prefix = line.match(PREFIX)?.[0] ?? "";
      return (
        prefix +
        sentencesOf(line.slice(prefix.length))
          .map(sentence => {
            if (states(sentence, open, false)) return sentence;
            const hit = settled.confirmed.filter(item =>
              item.claim.sentence ? isIn(sentence, item.claim) : states(sentence, amountsOf([item.claim]), false)
            );
            const old = new Set(hit.filter(item => item.claim.url).map(item => webUrlKey(item.claim.url)));
            const next = [...new Set(hit.map(item => item.url))].map(link).join(" ");
            if (!hit.length) return sentence;
            const stale = (urls: readonly string[]): boolean => urls.some(url => old.has(webUrlKey(url)));
            const moved = sentence
              .replace(/<a\b[^>\n]*>.*?<\/a>|\[[^\]\n]*\]\([^)\n]*\)/g, whole =>
                stale(webUrlsIn(whole)) ? next : whole
              )
              .replace(/\[\^([^\]\n]+)\]/g, (whole, name: string) =>
                stale(byLabel.get(name.trim().toLocaleLowerCase()) ?? []) ? ` ${next}` : whole
              );
            // A sentence with no citation of its own gets the page that backs it.
            return moved === sentence && hit.some(item => item.claim.sentence)
              ? `${sentence.trimEnd()} ${next}`
              : moved;
          })
          .join("")
      );
    })
    .join("\n");
}

/** The lines under tables and charts and after the source list that say what became of the numbers. */
export function noteSettled(text: string, settled: Settled, language: ContentLanguage): string {
  const lines = text.split("\n");
  const out: string[] = [];
  const confirmedLine = (items: Settled["confirmed"]): string[] =>
    [...new Set(items.map(item => item.url))].map(url =>
      translateNote(
        language,
        "note.number_rechecked_0_1",
        shownNumbers(items.filter(item => item.url === url).map(item => item.claim)).join(joiner(language)),
        link(url)
      )
    );
  const inBlock = (block: string, claim: WriterClaim): boolean => states(block, amountsOf([claim]), true);
  for (const { kind, from, to } of blocksOf(lines)) {
    const block = lines.slice(from, to + 1);
    out.push(...block);
    if (kind !== "table" && kind !== "chart") continue;
    const body = kind === "chart" ? chartFigures(block) : block.slice(1).join("\n");
    const unsure = settled.unsure.filter(claim => !claim.sentence && inBlock(body, claim));
    const confirmed = settled.confirmed.filter(item => !item.claim.sentence && inBlock(body, item.claim));
    const quote = block[0].match(/^[\s>]*/)?.[0] ?? "";
    const said: string[] = confirmedLine(confirmed);
    if (unsure.length) {
      const names = [...new Map(unsure.map(claim => [webUrlKey(claim.url), claim.url])).values()].map(link).join(" ");
      const open = amountsOf(unsure);
      const all = sourceNumbers(body).every(mine => open.some(number => scaled(number.amount, mine.amount)));
      said.unshift(
        all
          ? translateNote(language, kind === "chart" ? "note.unread_chart_0" : "note.unread_table_0", names)
          : translateNote(language, "note.unread_numbers_0_1", shownNumbers(unsure).join(joiner(language)), names)
      );
    }
    for (const line of said) out.push(quote.trimEnd(), quote + line);
    if (said.length && (lines[to + 1] ?? "").trim()) out.push(quote.trimEnd());
  }
  const tagged = settled.confirmed.filter(item => !item.claim.sentence);
  if (!tagged.length) return out.join("\n");
  // The source list: what the unread page's numbers rest on now, at the last place that names the page.
  const code = fencedLines([...out]);
  const byPage = new Map<string, Settled["confirmed"]>();
  for (const item of tagged) {
    const key = webUrlKey(item.claim.url);
    byPage.set(key, [...(byPage.get(key) ?? []), item]);
  }
  for (const [key, items] of byPage) {
    let at = -1;
    out.forEach((line, index) => {
      if (
        !code[index] &&
        (DEFINITION.test(line) || /^\s*(?:[-*+]|\d+[.)])\s/.test(line)) &&
        webUrlsIn(line).some(url => webUrlKey(url) === key)
      )
        at = index;
    });
    if (at >= 0) out[at] = `${out[at].trimEnd()} ${confirmedLine(items).join(" ")}`;
  }
  return out.join("\n");
}

const joiner = (language: ContentLanguage): string => translateNote(language, "note.list_separator");

/** A sentence in quotation marks for the log: no links, no footnotes, no emphasis, no full stop. */
const plainSentence = (text: string): string =>
  `「${text
    .replace(LINK, "")
    .replace(/\[\^[^\]\n]+\]|\*\*|`/g, "")
    .trim()
    .replace(/[。.；;]+$/, "")}」`;

/** Lines in the update log (made when the note has none) that name the numbers and sentences taken out: a reader is told what is gone. */
export function logRemoved(text: string, gone: readonly Statement[], language: ContentLanguage, date: string): string {
  const numbers = shownNumbers(gone.filter(claim => !claim.sentence));
  const sentences = sentencesIn(gone).map(claim => plainSentence(claim.text));
  const said = [
    ...(numbers.length
      ? [translateNote(language, "note.numbers_removed_0_1", numbers.length, numbers.join(joiner(language)))]
      : []),
    ...(sentences.length
      ? [translateNote(language, "note.sentences_removed_0_1", sentences.length, sentences.join(joiner(language)))]
      : [])
  ];
  if (!said.length) return text;
  const entry = said.map(line => `- ${date} ${line}`).join("\n");
  const lines = text.trimEnd().split("\n");
  const code = fencedLines([...lines]);
  const logs = updateLogKeys();
  const heading = lines.findIndex((line, at) => {
    const match = code[at] ? null : /^\s*#{1,6}\s+(.*?)\s*#*\s*$/.exec(line);
    return !!match && logs.has(match[1].toLowerCase());
  });
  if (heading < 0) return `${lines.join("\n")}\n\n### ${translateNote(language, "detail.update_log")}\n\n${entry}`;
  let end = heading + 1;
  while (end < lines.length && (code[end] || !/^\s*#{1,6}\s/.test(lines[end])) && !DEFINITION.test(lines[end]))
    end += 1;
  while (end > heading + 1 && !lines[end - 1].trim()) end -= 1;
  const before = end === heading + 1 || !/^\s*[-*+]\s/.test(lines[end - 1]) ? [""] : [];
  lines.splice(end, 0, ...before, entry, ...(lines[end]?.trim() ? [""] : []));
  return lines.join("\n");
}

/**
 * The summary, and the preview: a sentence with a number nothing holds goes (missing and unsure alike, the card face states only what
 * stands); when less than half would be left, it stays whole and those sentences say that their source was not read.
 */
export function settleSummary(text: string, settled: Settled, language: ContentLanguage): string {
  const partly = settled.partly ?? [];
  const open = [...settled.missing, ...settled.unsure.filter(claim => !partly.includes(claim))];
  const kept = [...settled.confirmed.map(item => item.claim), ...partly];
  if (!open.length) return text;
  if (!wouldEmpty(text, open, kept)) return cutStatements(text, open, kept);
  return markNumbers(text, open, language);
}

/** `text` with the unread mark after each sentence that states a number of `claims` and has no mark yet. */
export function markNumbers(text: string, claims: readonly Statement[], language: ContentLanguage): string {
  const numbers = amountsOf(claims);
  const whole = sentencesIn(claims).filter(claim => claim.url);
  if (!numbers.length && !whole.length) return text;
  const mark = translateNote(language, "note.sentence_source_unread");
  const lines = text.split("\n");
  const code = fencedLines([...lines]);
  const quiet = quietLines(lines, code);
  return lines
    .map((line, at) => {
      if (code[at] || quiet[at] || TABLE.test(line) || line.includes(mark)) return line;
      const prefix = line.match(PREFIX)?.[0] ?? "";
      return (
        prefix +
        sentencesOf(line.slice(prefix.length))
          .map(sentence =>
            !whole.some(claim => isIn(sentence, claim)) && (own(sentence) || !states(sentence, numbers, false))
              ? sentence
              : // Inside a line the mark stands before the semicolon, or it would read as the next clause's.
                sentence.replace(/([；;]?)(\s*)$/, (_all, stop: string, space: string) => mark + stop + (space && " "))
          )
          .join("")
      );
    })
    .join("\n");
}

/**
 * The sentences and table rows of the note that nothing backs yet, for the reason a card is not at the top level: those with an unsure or
 * missing statement that still stands, and every one that cites a page nobody read. Read before marks and log lines are added.
 */
function openAfter(settled: Settled, texts: readonly string[], pageOf: PageOf): string[] {
  const left = [...settled.unsure, ...settled.missing];
  const numbers = amountsOf(left);
  const whole = sentencesIn(left);
  const out: string[] = [];
  const byLabel = footnoteUrls(texts.join("\n").split("\n"));
  const unread = (text: string): boolean => citedBy(text, byLabel).some(url => !pageOf(url));
  for (const text of texts) {
    const lines = text.split("\n");
    const quiet = quietLines(lines, fencedLines([...lines]));
    for (const { kind, from, to } of blocksOf(lines)) {
      const block = lines.slice(from, to + 1);
      if (kind === "chart") {
        const drawn = left.filter(claim => !claim.sentence && states(chartFigures(block), amountsOf([claim]), true));
        out.push(...drawn.map(claim => claim.text).filter(shown => !out.some(said => said.includes(shown))));
      } else if (kind === "table") {
        for (const row of block.slice(1))
          if (
            !RULE.test(row) &&
            (states(row, numbers, true) ||
              whole.some(claim => isIn(rowText(row), claim) || isIn(row, claim)) ||
              unread(row))
          )
            out.push(
              row
                .split(BAR)
                .map(cell => cell.trim())
                .filter(Boolean)
                .join(" ")
            );
      } else if (kind === "line" && !quiet[from]) {
        const line = block[0].replace(PREFIX, "");
        for (const sentence of sentencesOf(line))
          if (
            whole.some(claim => isIn(sentence, claim)) ||
            (!own(sentence) && states(sentence, numbers, false)) ||
            (unread(sentence) && !pointsOnly(sentence) && sentenceKind(sentence, line) !== "own")
          )
            out.push(sentence.trim());
      }
    }
  }
  // As the reader sees them, without the source names after the full stop.
  return [...new Set(out.map(text => asRead(text.replace(TRAILING_CITATION, ""))).filter(Boolean))];
}

/** A table row as one line: its cells without the bars. */
const rowText = (row: string): string =>
  asRead(
    row
      .split(BAR)
      .map(cell => cell.trim())
      .filter(Boolean)
      .join(" ")
  );

export interface StatedFact {
  text: string;
  /** The line of the note it stands in. */
  line: string;
  /** As the note writes it, with its own sources. */
  raw: string;
  /** Of a table row: the header of its table. */
  header?: string;
}

/** The sentences and table rows of a note text that state something, each once: what the proofread is asked to answer for, one by one. */
export function statedFacts(text: string): StatedFact[] {
  const out = new Map<string, StatedFact>();
  // The same words under another header, line or source are another statement.
  silentFacts(text, [], [], true, fact => out.set([fact.raw, fact.header, fact.line].join("\n"), fact));
  return [...out.values()];
}

/**
 * Facts nobody looked at: a sentence with no source on its line, no label that it is the writer's own view, and none of the sentences
 * the proofread confirmed (it reports the most important ones, not all). A number the pages hold does not vouch for the words around it
 * ("4,500 元，排名第三"), nor does a limit for the fact beside it ("打不開，但它是官方網站"). They are named open and never taken out: nothing was
 * found wrong with them.
 */
export function silentFacts(
  detail: string,
  confirmed: readonly string[],
  verdicts: readonly ClaimVerdict[] = [],
  /** The proofread answered for every sentence it was given: one with a source, and a table row, needs its answer too. */
  every = false,
  /** Told of each one and where it stands. */
  found?: (fact: StatedFact) => void
): string[] {
  const lines = detail.split("\n");
  const code = fencedLines([...lines]);
  const quiet = quietLines(lines, code);
  // The update log, the sources and the open questions, their headings included.
  const logged = every ? quietLines(lines, code, false) : [];
  const byLabel = footnoteUrls(lines);
  const known = confirmed.map(squeeze).filter(Boolean);
  const worked = verdicts
    .filter(item => item.ok && item.claim.basis === "estimate")
    .map(item => squeeze(item.claim.text))
    .filter(Boolean);
  // Asked sentence by sentence, a tag vouches for its own words only, not for a sentence it is a small part of.
  const covers = (said: string, tag: string): boolean =>
    said.includes(tag) && (!every || tag.length >= said.length * 0.7);
  // A heading, a title or a lead-in repeats what the note says; one with a figure no sentence or table of the note has says it itself.
  let told: ReadonlySet<string> | undefined;
  const placeOf = (text: string): [string, number] | undefined => {
    const found = DECIMAL.exec(text);
    return found ? [found[1], Number(found[2])] : undefined;
  };
  const places = every
    ? lines.flatMap(line => (/^\s*#{1,6}\s/.test(line) ? [placeOf(line.replace(/^\s*#{1,6}/, ""))] : []))
    : [];
  const alone = (text: string, at: number): boolean => {
    told ??= new Set(
      lines.flatMap((line, at) =>
        code[at] || quiet[at] || /[:：]\s*$/.test(line) || /^[\s>]*\[!/.test(line)
          ? []
          : figuresIn(line.replace(/^[\s>]*\d+[.)]\s/, ""))
      )
    );
    const place = placeOf(text);
    const placed = places.some(other => place && other?.[0] === place[0] && Math.abs(other[1] - place[1]) === 1);
    const said = placed ? text.replace(DECIMAL, "") : text;
    const bare = said.replace(NUMBERING, "");
    if (onlyCounts(bare)) return false;
    const count = figuresIn(POINTS.exec(bare)?.[0].replace(/^top\s*/i, "") ?? "");
    const follow = count.length ? countsAfter(lines, at) : undefined;
    const rest = count.some(figure => follow?.has(Number(figure))) ? bare.replace(POINTS, "") : bare;
    return figuresIn(rest).some(figure => !told!.has(figure));
  };
  const nothing = new Set([...nothingNewSentences()].map(squeeze));
  const out: string[] = [];
  const add = (fact: StatedFact): void => {
    out.push(fact.text);
    found?.(fact);
  };
  let header: string | undefined;
  lines.forEach((line, at) => {
    // A heading with a figure states it, unless the figure only numbers the heading.
    const heading = every && !code[at] && !logged[at] ? /^\s*#{1,6}\s+(.*?)\s*#*\s*$/.exec(line)?.[1] : undefined;
    if (heading && alone(asRead(heading), at) && !/[?？]$/.test(heading) && !known.includes(squeeze(asRead(heading)))) {
      add({ text: asRead(heading), line, raw: heading });
    }
    if (code[at] || quiet[at]) return;
    if (!TABLE.test(line)) header = undefined;
    else if (RULE.test(lines[at + 1] ?? "")) header = line;
    if (TABLE.test(line)) {
      // A row is one statement; the header (the row above the rule) and the rule are none.
      if (!every || RULE.test(line) || RULE.test(lines[at + 1] ?? "")) return;
      const row = rowText(line);
      if (row && !known.includes(squeeze(row)) && !worked.some(item => covers(squeeze(row), item)))
        add({ text: row, line, raw: line, ...(header ? { header } : {}) });
      return;
    }
    if (!every && citedBy(line, byLabel).length) return;
    const callout = /^\s*\[!\w+\][+-]?\s*/.exec(line.replace(PREFIX, ""))?.[0];
    const body = line.replace(PREFIX, "").slice(callout?.length ?? 0);
    // A callout's own title is a word or two ("重點"); a longer one says something.
    if (
      (callout !== undefined && !(every && (squeeze(body).length > 10 || alone(asRead(body), at)))) ||
      body.includes("%%vam-")
    )
      return;
    for (const sentence of sentencesOf(body)) {
      const said = squeeze(sentence);
      // "開店前要準備：" leads in a list; a longer lead-in, or one with clauses, can hide a fact.
      if (
        /[:：]\s*$/.test(sentence) &&
        said.length <= 14 &&
        !/[，,；;]/.test(sentence) &&
        !(every && alone(asRead(sentence), at))
      )
        continue;
      if (pointsOnly(sentence) || nothing.has(said)) continue;
      // Worked out by the writer from numbers the pages hold.
      if (worked.some(item => covers(said, item))) continue;
      // Asked one by one, a label in front covers its own sentence, not the next.
      // An inference with a figure is asked about too: a label is no source. A number written as an assumption is one.
      if (
        sentenceKind(sentence, every ? sentence : body) === "own" &&
        !(every && inferred(sentence) && figuresIn(sentence).length)
      )
        continue;
      const text = asRead(sentence.replace(TRAILING_CITATION, ""));
      // With an answer for every sentence, only its own counts: "X causes Y" is not confirmed by "nothing shows that X causes Y".
      const answered = every
        ? known.includes(squeeze(text))
        : known.some(item => item.includes(said) || (said.includes(item) && item.length >= said.length * 0.7));
      if (!answered) add({ text, line, raw: sentence });
    }
  });
  if (every)
    for (const text of chartOnly(lines)) if (!known.includes(squeeze(text))) add({ text, line: text, raw: text });
  return out;
}

/** The number a heading has as its place ("一、", "3.", "(2)", "步驟 3", "第二章", "案例 1："), which says nothing. "40 countries" has none. */
const NUMBERING =
  /^\s*(?:[（(][\d一二三四五六七八九十]{1,2}[)）]\s*|[\d一二三四五六七八九十]{1,2}(?:[)）、．:：]\s*|\.\s+)|(?:步驟|步骤|step)\s*[\d一二三四五六七八九十]+(?=\s|[:：.、-]|$)|(?:階段|阶段|方法|案例|情境|選項|选项|方案|表|圖|图|phase|part|case|option|table|figure)\s*[\d一二三四五六七八九十]+(?=\s*(?:[:：.、-]|$))|第\s*[\d一二三四五六七八九十]+\s*(?:章|節|节|步|部分)(?=\s|[:：、]|$)|第\s*[\d一二三四五六七八九十]+\s*(?:階段|阶段|週|周|天)(?=\s*(?:[:：、]|$)))/i;
/** "1.1 租金": a place only where the note has the number before or after it too; "4.5 億元虧損" is an amount. */
const DECIMAL = /^\s*(\d{1,2}(?:\.\d{1,2})*)\.(\d{1,2})\s+/;
/** A heading that only counts what follows, whole ("三大重點", "Top 10", "Three main reasons"), or a year ("2024 年"). */
const POINTS =
  /([\d二兩两三四五六七八九十]+)\s*(?:大|個|个|種|种|項|项|條|条|點|点)?\s*(?:關鍵|关键|主要|常見|常见|重要)?(?:重點|重点|步驟|步骤|原因|理由|方法|階段|阶段|原則|原则|技巧|建議|建议|面向|方面|類型|类型|風險|风险|特色|優點|优点|缺點|缺点|結論|结论)|\btop\s*(\d+)|\b(two|three|four|five|six|seven|eight|nine|ten|\d+)\s+(?:(?:main|key|common|simple|basic|important)\s+)?(?:steps?|ways?|reasons?|tips?|parts?|types?|stages?|factors?|points?|things?|rules?|questions?)\b/i;
const onlyCounts = (text: string): boolean =>
  /^\s*(?:19|20)\d\d\s*年?\s*$/.test(text) || (POINTS.test(text) && !/[\p{L}\d]/u.test(text.replace(POINTS, "")));
/** How many points follow a line, however they are written: list items, table rows, headings one level down. */
function countsAfter(lines: readonly string[], at: number): Set<number> {
  const level = (line: string): number => /^\s*(#{1,6})\s/.exec(line)?.[1].length ?? 0;
  const own = level(lines[at]);
  const counts = new Set<number>();
  let items = 0;
  let indent = 0;
  let rows = 0;
  const heads = new Map<number, number>();
  for (const line of lines.slice(at + 1)) {
    const depth = level(line);
    if (depth && (!own || depth <= own)) break;
    if (depth) heads.set(depth, (heads.get(depth) ?? 0) + 1);
    const item = /^[>\s]*?(\s*)(?:[-*+]|\d+[.)])\s+\S/.exec(line);
    if (item && !items) indent = item[1].length;
    if (item && item[1].length <= indent) items++;
    if (TABLE.test(line) && !RULE.test(line)) rows++;
    if (!item && line.trim() && !/^\s{2,}/.test(line)) {
      if (items) counts.add(items);
      items = 0;
      // A lead-in counts the list right under it.
      if (!own && !TABLE.test(line)) break;
    }
  }
  if (items) counts.add(items);
  if (rows > 1) counts.add(rows - 1);
  if (heads.size) counts.add(heads.get(Math.min(...heads.keys()))!);
  return counts;
}
/** Amounts in words: 上千家, 半數, a dozen. */
const VAGUE =
  /[上數数幾几近][十百千萬万億亿]+|[十百千萬万億亿]{2,}|半[數数]|[近約约][半百千萬万]|(?<!\p{Script=Han})[百千萬万](?=[人家戶户店])|腰斬|腰斩|減半|减半|[逾超]半|過半|过半|一半|倍|\b(?:dozens?|hundreds?|thousands?|millions?|billions?|half|halv\w+|\w+fold|twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety|doubl\w+|tripl\w+|twice)\b/giu;
/** The names a Chinese or English sentence writes in Latin letters: GVR, Mordor, "Grand View". */
const namesIn = (text: string): string[] =>
  /\p{Script=Han}/u.test(text)
    ? [...text.replace(CITE, " ").matchAll(/[A-Za-z][A-Za-z.&-]+/g)].map(match => match[0].toLowerCase())
    : [...text.replace(CITE, " ").matchAll(/(?<=\s)[A-Z][A-Za-z.&-]+/g)].map(match => match[0].toLowerCase());
/** Every figure of a text, as strings to compare; more than the claims know, for a number with no unit they know still says something. */
const figuresIn = (text: string): string[] => {
  // The 2024 of a link or the 3 of [^3] is no figure of the note.
  const said = text
    .replace(/<!--.*?-->|<a\b[^>]*>[^<]*<\/a>|<[a-z/][^>\n]*>|!?\[\[[^\]\n]*\]\]|%%[^%\n]*%%|\s\^[\w-]+\s*$/gi, " ")
    .replace(CITE, " ")
    .normalize("NFKC");
  return [
    ...smallFigures(said),
    ...sourceNumbers(said).map(number => number.amount),
    ...[...said.matchAll(/\d+(?:[.,]\d+)*/g)].map(match => match[0].replace(/,/g, "")),
    ...[...said.matchAll(VAGUE)].map(match => match[0].toLowerCase())
  ];
};

/** The lines of a chart with a figure the note states nowhere else: a chart draws what the note says, so what it alone says has no source. */
function chartOnly(lines: readonly string[]): string[] {
  const blocks = blocksOf(lines);
  const text = blocks
    .filter(({ kind }) => kind === "line" || kind === "table")
    .flatMap(({ from, to }) => lines.slice(from, to + 1))
    .join("\n");
  const said = sourceNumbers(text);
  const small = new Set(smallFigures(text));
  return blocks
    .filter(({ kind }) => kind === "chart")
    .flatMap(({ from, to }) => lines.slice(from + 1, to))
    .filter(line => !/^[\s>]*(?:y-axis\b|style\b|classDef\b|class\b|linkStyle\b|%%)/.test(line))
    .filter(
      line =>
        smallFigures(line).some(figure => !small.has(figure)) ||
        sourceNumbers(line).some(
          number =>
            !said.some(
              mine =>
                mine.amount === number.amount ||
                scaled(mine.amount, number.amount) ||
                scaled(number.amount, mine.amount)
            )
        )
    )
    .map(line => line.trim());
}

/** The numbers of the note that a page the program read holds: a cut never takes them. */
function heldNumbers(text: string, claims: readonly ClaimVerdict[], pageOf: PageOf): Statement[] {
  const out: Statement[] = claims.filter(item => item.ok).map(item => item.claim);
  const lines = text.split("\n");
  const byLabel = footnoteUrls(lines);
  for (const line of lines)
    for (const sentence of sentencesOf(line))
      for (const url of citedBy(sentence, byLabel)) {
        const page = pageOf(url);
        if (!page) continue;
        const amounts = pageAmountsOf(page);
        if (sourceNumbers(sentence).every(number => holds(amounts, number)))
          out.push({ text: sentence, url, basis: "source", from: [] });
      }
  return out;
}

/** The sentences of the note the second look confirmed whole: a number of a sentence found somewhere says nothing about its other words. */
function foundSentences(text: string, settled: Settled): string[] {
  return statedFacts(text)
    .map(fact => fact.text)
    .filter(sentence =>
      settled.confirmed.some(
        item => squeeze(item.claim.sentence ? item.claim.text : (item.fact ?? "")) === squeeze(sentence)
      )
    );
}

export interface NoteSettled {
  summary: string;
  detail: string;
  preview?: string;
  /** What still stands in the note with nothing behind it; empty: every statement has its page. */
  open: string[];
  /** Statements taken out. */
  removed: number;
}

/**
 * The note after the second look. A missing number that something right leans on (a page holds the same number, an estimate is worked
 * out from it) is kept and counted open, and so is every missing statement when taking them out would leave less than half the note.
 */
export function settleNote(input: {
  summary: string;
  detail: string;
  preview?: string;
  verdicts: readonly ClaimVerdict[];
  settled: Settled;
  pageOf: PageOf;
  language: ContentLanguage;
  date: string;
  /** The sentences the proofread found right. */
  checked?: readonly string[];
  /** The proofread was asked about every sentence, so `checked` is all that has an answer. */
  answered?: boolean;
  /** Writes the unread mark after the sentences that cite a page nobody read. */
  mark(text: string): string;
}): NoteSettled {
  const { language, pageOf } = input;
  const held = heldNumbers(input.detail, input.verdicts, pageOf);
  const leaning = [
    ...held,
    ...input.settled.confirmed.map(item => item.claim),
    ...input.verdicts
      .filter(item => item.claim.basis === "estimate")
      .flatMap(item => item.claim.from.map((text): Statement => ({ text, url: "", basis: "source", from: [] })))
  ];
  const needed = amountsOf(leaning);
  const sentences = input.detail
    .split("\n")
    .flatMap(line => sentencesOf(line.replace(PREFIX, "")))
    .map(squeeze);
  // A quote that is a small part of its sentence: the rest of that sentence may be right.
  const part = (claim: Statement): boolean => {
    const wanted = squeeze(claim.text);
    return sentences.some(sentence => sentence.includes(wanted) && wanted.length < sentence.length * 0.7);
  };
  // Only the proofread called these unsupported, and there is something to say for them: the page they cite was read, a page that was
  // read says the very words, or the writer worked them out. They are named open, not taken out.
  const byLabel = footnoteUrls(input.detail.split("\n"));
  const readPage = (claim: Statement): boolean =>
    // "開店有三個步驟：" leads what follows it.
    /[:：][\s*_]*$/.test(claim.text) ||
    webUrlsIn(input.detail).some(url => pageHolds(pageOf(url) ?? "", claim.text)) ||
    input.verdicts.some(item => item.ok && item.claim.basis === "estimate" && isIn(claim.text, item.claim)) ||
    input.detail.split("\n").some(line =>
      sentencesOf(line.replace(PREFIX, "")).some(sentence => {
        const own = citedBy(sentence, byLabel);
        // A sentence with no source of its own rests on its line's, as in the proofread.
        return isIn(sentence, claim) && (own.length ? own : citedBy(line, byLabel)).some(url => !!pageOf(url));
      })
    );
  const leans = (claim: Statement): boolean =>
    claim.sentence
      ? part(claim)
      : sourceNumbers(claim.text).some(number => needed.some(item => item.amount === number.amount));
  const keep = (claim: Statement): boolean => leans(claim) || (!!claim.sentence && readPage(claim));
  // Measured with the sentences a read page speaks for: keeping those is no reason to cut the others.
  const empties = wouldEmpty(
    input.detail,
    input.settled.missing.filter(claim => !leans(claim)),
    held
  );
  let settled: Settled = {
    ...input.settled,
    missing: input.settled.missing.filter(claim => !keep(claim)),
    unsure: [...input.settled.unsure, ...input.settled.missing.filter(keep)]
  };
  if (empties) settled = { ...settled, missing: [], unsure: [...settled.unsure, ...settled.missing] };
  const cut = cutStatements(input.detail, settled.missing, held);
  const pointed = pointToConfirmed(cut, settled);
  const summary = settleSummary(input.summary, settled, language);
  // The mark is the program's own text, no sentence of the note.
  const read = [summary, pointed].map(text =>
    text.split(translateNote(language, "note.sentence_source_unread")).join("")
  );
  const open = [
    ...new Set([
      ...openAfter(settled, read, pageOf),
      ...read.flatMap(text =>
        silentFacts(
          text,
          // A sentence whose source the second look found has its page.
          [...(input.checked ?? []), ...(input.answered ? foundSentences(text, settled) : [])],
          input.verdicts,
          input.answered
        )
      )
    ])
  ];
  // What a cut could not take (it would have broken the line) still stands: it is not logged as gone.
  const standing = new Set(statedFacts(pointed).map(fact => squeeze(fact.text)));
  const gone = settled.missing.filter(
    claim =>
      !(claim.sentence && standing.has(squeeze(claim.text))) &&
      // A sentence of the summary alone, which the summary keeps.
      !(
        claim.sentence &&
        squeeze(summary).includes(squeeze(claim.text)) &&
        !squeeze(input.detail).includes(squeeze(claim.text))
      ) &&
      !openAfter({ confirmed: [], unsure: [claim], missing: [] }, [pointed], () => "read").length
  );
  const stays = settled.missing.filter(claim => !gone.includes(claim));
  const noted = noteSettled(input.mark(pointed), { ...settled, unsure: [...settled.unsure, ...stays] }, language);
  return {
    summary,
    detail: logRemoved(noted, gone, language, input.date),
    ...(input.preview === undefined ? {} : { preview: settleSummary(input.preview, settled, language) }),
    open,
    removed: gone.length
  };
}
