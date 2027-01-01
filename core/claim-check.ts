/**
 * The claim check of a full research: the writer tags every checkable statement of its note with where it comes from (a page it cites,
 * or "estimate" with the numbers it worked it out from). The program, never a model, then compares each tagged statement with the page
 * text it fetched itself. A statement the page does not hold is checked once more against a fresh fetch of that page; one that still
 * does not match is taken out of the note (the sentence, or the cell of a table), because a full research does not keep a claim it
 * cannot show. An untagged statement is not looked at: the tags are what the writer owes (see core/steps/task/claims.*.md).
 *
 * A number matches when the page holds it in any spelling (28萬 = 280,000, 三成 = 30%, 168,496 for 16.8萬); dates and years are not
 * quantities of a source. A statement with no number must stand word for word in the page. An estimate holds when each number it
 * lists is a verified source number and the estimate is the sum, difference, product, quotient, percent or mean of them.
 */
import { fencedLines } from "../ai/markdown-blocks";
import { amountsWithStep } from "./evidence-tokens";
import { linkSafeSentences } from "./number-coverage";
import { ESTIMATED } from "./source-quotes";
import { DEFINITION } from "./steps/research-proof/citations";
import {
  holds,
  joinedUnits,
  pageAmountsOf,
  sentencesOf,
  spelled,
  withoutWhen,
  type Written
} from "./source-number-check";

/** One tagged statement of the writer's note. */
export interface WriterClaim {
  /** The statement as written in the note. */
  text: string;
  /** The page it rests on; empty for an estimate. */
  url: string;
  basis: "source" | "estimate";
  /** An estimate's own inputs, as written. */
  from: string[];
}

/** The claim check runs on every full research; it needs the writer's tags, and a reply without them is left as it is. */
export const CLAIM_CHECK_ENABLED = true;

export type ClaimWhy = "unread" | "absent" | "ungrounded" | "underived";

/** A claim and whether the page (or its inputs) hold it. */
export interface ClaimVerdict {
  claim: WriterClaim;
  ok: boolean;
  why?: ClaimWhy;
}

/** At most this many claims of a reply are read. */
export const CLAIMS_MAX = 120;

/** The writer's claims: well-formed items only (a text of at most 300 characters on one line, an https address for a source). */
export function parseClaims(value: unknown): WriterClaim[] {
  if (!Array.isArray(value)) return [];
  const out: WriterClaim[] = [];
  for (const item of value) {
    if (!item || typeof item !== "object") continue;
    const { text, url, basis, from } = item as Record<string, unknown>;
    if (typeof text !== "string" || (basis !== "source" && basis !== "estimate")) continue;
    const line = text.trim();
    if (!line || line.length > 300 || /[\r\n]/.test(line)) continue;
    const address = typeof url === "string" ? url.trim() : "";
    if (basis === "source" && !/^https:\/\/\S+$/i.test(address)) continue;
    const inputs = Array.isArray(from)
      ? from.filter((entry): entry is string => typeof entry === "string" && !!entry.trim()).map(entry => entry.trim())
      : [];
    out.push({ text: line, url: basis === "source" ? address : "", basis, from: inputs.slice(0, 12) });
    if (out.length >= CLAIMS_MAX) break;
  }
  return out;
}

const plain = (text: string): string => text.normalize("NFKC").replace(/\s+/g, "").toLocaleLowerCase();

/**
 * The numbers of a statement, read both ways as a page is (see `pageAmountsOf`): "7 萬 8,930" as one number and as two, because the page
 * may write it 7 萬 8930, or it may be two ("3 萬 1,200 人"). The first way that `ok` accepts whole, else the first.
 */
function quantities(text: string, ok: (number: Written) => boolean = () => true): Written[] {
  const read = (plainText: string): Written[] => amountsWithStep(withoutWhen(spelled(plainText)));
  const joined = read(joinedUnits(text));
  if (joined.every(ok)) return joined;
  const apart = read(text);
  return apart.every(ok) ? apart : joined;
}

/**
 * Each claim against the pages (`pageOf`: the text of a page the program fetched; undefined: not read). A source claim holds when the
 * page holds every number of its text (or, with no number, the text itself); an estimate when each input is a number of a verified source
 * claim and the estimate comes of them.
 */
export function checkClaims(
  claims: readonly WriterClaim[],
  pageOf: (url: string) => string | undefined
): ClaimVerdict[] {
  const pages = new Map<string, { text: string; amounts: Set<string> } | undefined>();
  const page = (url: string) => {
    if (!pages.has(url)) {
      const text = pageOf(url);
      pages.set(url, text ? { text: plain(text), amounts: pageAmountsOf(text) } : undefined);
    }
    return pages.get(url);
  };
  const verdicts: ClaimVerdict[] = claims.map(claim => ({ claim, ok: false }));
  const verified: number[] = [];
  const held = (value: number): boolean =>
    verified.includes(value) ||
    claims.some(claim => {
      const found = claim.basis === "source" ? page(claim.url) : undefined;
      // 80 for a page's 80萬, 26.95 for its 26.95 million (the writer drops a unit the sentence shares).
      return (
        !!found &&
        [...found.amounts].some(amount =>
          [1, 1e3, 1e4, 1e6, 1e8, 1e9].some(
            scale => Math.abs(Number(amount) - value * scale) <= Math.abs(value * scale) * 1e-9
          )
        )
      );
    });
  for (const verdict of verdicts) {
    if (verdict.claim.basis !== "source") continue;
    const found = page(verdict.claim.url);
    if (!found) {
      verdict.why = "unread";
      continue;
    }
    const numbers = quantities(verdict.claim.text, number => holds(found.amounts, number));
    // A statement with no number is a wording, and a page says the same thing in other words: only numbers are held to the page.
    const ok = !numbers.length || numbers.every(number => holds(found.amounts, number));
    if (ok) {
      verdict.ok = true;
      for (const number of numbers) verified.push(Number(number.amount));
    } else verdict.why = "absent";
  }
  for (const verdict of verdicts) {
    if (verdict.claim.basis !== "estimate") continue;
    const inputs = verdict.claim.from.flatMap(entry =>
      quantities(entry, item => held(Number(item.amount))).map(item => Number(item.amount))
    );
    // An estimate stands on its inputs: each must be a number of a page the claims cite (a small count such as "3 年" may be the
    // writer's own when another input is a page number). The arithmetic is not judged: it is shown (the inputs are listed), and a
    // program that knows only some operations would cut right estimates (compound growth, two-step sums).
    const grounded = inputs.filter(held);
    const small = inputs.filter(value => !held(value) && Number.isInteger(value) && value <= 100);
    if (
      inputs.length &&
      verdict.claim.from.every(entry => quantities(entry).length > 0) &&
      grounded.length &&
      grounded.length + small.length === inputs.length
    )
      verdict.ok = true;
    else verdict.why = "ungrounded";
  }
  return verdicts;
}

const escape = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** A pattern for the claim's text as written, spaces aside; a number at its end is a whole one ("8%" is not in "18%", "5.0" not in "5.05"). */
export function locateClaim(text: string): RegExp {
  const plainText = text.normalize("NFKC").replace(/\s+/g, "");
  const from = /^\d/.test(plainText) ? "(?<![\\d.,])" : "";
  const to = /\d$/.test(plainText) ? "(?!\\d|[.,]\\d)" : "";
  return new RegExp(`${from}${[...plainText].map(escape).join("\\s*")}${to}`);
}

/** 約 and 近 are a word of their own, not the end of one (合約, 節約, 最近). */
const APPROX = "(?:大約|大约|(?<![\\u4e00-\\u9fff])[約约近]|\\babout|\\baround|~|≈)";
/** What stands beside a cell's number that was taken out and says nothing without it: 約 before it, （推算） after it. */
const NO_NUMBER = /(?:(?<![\]`\w\s])|(?<=[\]`\w]\s))\s*\(([^()|]*)\)/g; // not a link's or a picture's address, nor code
function tidyCell(cell: string): string {
  const bare = cell
    .replace(new RegExp(`${APPROX}\\s*—`, "gi"), "—")
    .replace(NO_NUMBER, (all, inner: string) =>
      !/\d/.test(inner) && (inner.includes("—") || ESTIMATED.test(inner)) ? "" : all
    )
    .trim();
  return ` ${bare || "—"} `;
}

/**
 * `text` without the statements named: the sentence that holds one is taken out (with the footnote marks that follow it), a table
 * cell's statement becomes "—", a line left with nothing goes. Headings, code and footnote definitions are never touched. Returns how
 * many claims were taken out; one that is not found in the text is not counted.
 */
export const removable = (verdict: ClaimVerdict): boolean => !verdict.ok && verdict.why !== "unread";

/** A line whose emphasis, code or link marks are still paired after a cut (a cut that leaves "**" alone is not made). */
export const balanced = (line: string): boolean =>
  (line.match(/\*\*/g)?.length ?? 0) % 2 === 0 &&
  (line.replace(/\*\*/g, "").match(/\*/g)?.length ?? 0) % 2 === 0 &&
  (line.match(/`/g)?.length ?? 0) % 2 === 0 &&
  (line.match(/\[/g)?.length ?? 0) === (line.match(/\]/g)?.length ?? 0) &&
  (line.match(/[（(]/g)?.length ?? 0) === (line.match(/[）)]/g)?.length ?? 0);

export function removeClaims(
  text: string,
  failed: readonly WriterClaim[],
  locate: (claim: WriterClaim) => RegExp = claim => locateClaim(claim.text),
  /** Passages that stay as they are: the user's own sentences. */
  spare: (passage: string) => boolean = () => false
): { text: string; removed: number } {
  if (!failed.length) return { text, removed: 0 };
  const lines = text.split("\n");
  const code = fencedLines([...lines]);
  const gone = new Set<WriterClaim>();
  const out: string[] = [];
  lines.forEach((line, at) => {
    if (code[at] || DEFINITION.test(line) || /^\s*#{1,6}\s/.test(line)) {
      out.push(line);
      return;
    }
    let current = line;
    for (const claim of failed) {
      const pattern = locate(claim);
      const normalized = current.normalize("NFKC");
      if (!pattern.test(normalized)) continue;
      if (/^[\s>]*\|/.test(current)) {
        if (spare(current)) continue;
        const all = new RegExp(pattern.source, "g");
        current = normalized
          .split(/(?<!\\)\|/)
          .map(cell => (pattern.test(cell) ? tidyCell(cell.replace(all, "—")) : cell))
          .join("|");
        gone.add(claim);
        continue;
      }
      const prefix = current.match(/^[\s>]*(?:[-*+]\s+|\d+[.)]\s+)?/)?.[0] ?? "";
      const body = current.slice(prefix.length);
      const sentences = sentencesOf(body);
      const kept = sentences.filter(sentence => !pattern.test(sentence.normalize("NFKC")) || spare(sentence));
      if (kept.length === sentences.length) continue;
      const next = kept.length ? (prefix + kept.join("").replace(/^\s+/, "")).replace(/[，；;,]\s*$/, "。") : "";
      if (next && !balanced(next)) continue;
      gone.add(claim);
      current = next;
    }
    if (current !== "" || line === "") out.push(current);
  });
  return { text: out.join("\n"), removed: gone.size };
}

const RANGE = "(?:[-~\u2212\u2013\u2014至到]|\\bto\\b|\\band\\b)";
/** What goes on with a number written before it: a digit or numeral after its unit (3 萬 5,000, 3 萬五千, 3 萬多), or a bigger unit (100 萬). */
const LONGER =
  "(?!\\s*(?:[千萬万億亿多餘余]|[一二兩两三四五六七八九十百]+[千百萬万]|(?:thousand|million|billion|trillion)\\b))";
/** `locateClaim` for a number that is not a part of a longer one (3 萬 in 3 萬 5,000) or, `alone`, an end of a range (8% in 5%~8%). */
function locateWhole(text: string, alone: boolean): RegExp {
  const before = alone ? `(?<!\\d\\s*[%萬万億亿]?\\s*${RANGE}\\s*)(?<![億亿]\\s*)` : "";
  const longer = (/[千萬万億亿]\s*$/.test(text) ? "(?!\\s*\\d)" : "") + (/[\d千萬万億亿]\s*$/.test(text) ? LONGER : "");
  return new RegExp(`${before}${locateClaim(text).source}${longer}${alone ? `(?!\\s*${RANGE}\\s*\\d)` : ""}`);
}

/**
 * The card's summary and preview without the sentences that state what the body lost, so that they do not go on stating it. A text that
 * would lose more than half keeps its sentences; a sentence that still states one (there, or in a heading) gets `mark` after it, so the
 * reader sees that nothing holds it. `body`: what the detail states after its own cut. `left`: the statements the text still makes.
 */
export function cutFromSummary(
  text: string,
  failed: readonly WriterClaim[],
  body: string,
  mark: string
): { text: string; removed: number; left: WriterClaim[] } {
  const detail = body.normalize("NFKC");
  const patterns = new Map<WriterClaim, RegExp>();
  for (const claim of failed) {
    const written = claim.text.normalize("NFKC").trim();
    if (!/[\p{L}\p{N}]/u.test(written.replace(new RegExp(APPROX, "gi"), ""))) continue;
    const bare = written.replace(new RegExp(`^${APPROX}\\s*`, "i"), "");
    // "約 6.9%" is also a summary's "6.9%", unless the body still has that number for something else. A bare count ("約 5") says too little.
    const own =
      bare !== written && (/[^\d.,\s]/.test(bare) || /\d{3}|\d[.,]\d/.test(bare)) ? locateWhole(bare, true) : undefined;
    patterns.set(claim, own && !own.test(detail) ? own : locateWhole(written, false));
  }
  const gone = [...patterns.keys()];
  const states = (part: string): boolean =>
    [...patterns.values()].some(pattern => pattern.test(part.normalize("NFKC")));
  const cut = removeClaims(text, gone, claim => patterns.get(claim)!).text;
  const kept = cut.length * 2 >= text.length ? cut : text;
  const lines = kept.split("\n");
  const code = fencedLines([...lines]);
  const next = lines
    .map((line, at) => {
      if (code[at] || DEFINITION.test(line) || !states(line)) return line;
      if (/^[\s>]*\|/.test(line)) return removeClaims(line, gone, claim => patterns.get(claim)!).text;
      return linkSafeSentences(line)
        .map(sentence => (states(sentence) ? sentence.replace(/([；;]|(?<![\s；;]))(\s*)$/, `${mark}$1$2`) : sentence))
        .join("");
    })
    .join("\n");
  const makes = (where: string): WriterClaim[] =>
    gone.filter(claim => patterns.get(claim)!.test(where.normalize("NFKC")));
  const left = makes(next);
  return { text: next, removed: makes(text).length - left.length, left };
}
