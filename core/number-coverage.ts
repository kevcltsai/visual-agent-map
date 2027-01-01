/**
 * The coverage check of a full research: every number that a note's sentence states must be (1) on a page the program read, (2) worked
 * out from numbers the sentence or the tagged claims have, or (3) written by the writer as an assumption. The claim check only looks at
 * what the writer tagged; a number the writer forgot to tag would stay as it is. This pass looks at the whole body, by plain program
 * code (no model call, so no extra tokens).
 *
 * A number is covered when: a tagged claim holds it; any page the program read holds it; it is worked out from the sentence's other
 * numbers; or the sentence says it is an assumption or an estimate. A number that needs no source is never looked at: years and dates,
 * step and ordinal numbers (步驟 3, 第二), counts of things the sentence lists (兩個方法, 3 種), and a bare whole number up to 10.
 * A sentence that cites a page the program could not read is left as it is (the number may be on that page). Headings, code, pictures,
 * footnote definitions, the update log and the open questions are never touched; with `only`, just the sentences found in that text are looked at.
 * The number is taken out with its sentence (or its table cell becomes "—") and counted, so the note never keeps a number nothing holds.
 */
import { fencedLines } from "../ai/markdown-blocks";
import { isOpenQuestionsHeading, updateLogKeys } from "../ai/section-aliases";
import { amountsWithStep } from "./evidence-tokens";
import { asksUser, saysNotFound } from "./note-labels";
import { DEFINITION } from "./steps/research-proof/citations";
import { ESTIMATED, sourceQuoteMark } from "./source-quotes";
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
import { webUrlKey, webUrlsIn } from "./web-sources";
import type { WriterClaim } from "./claim-check";

/** A sentence that says its number is an assumption (the writer owns it; no page is expected to hold it). */
export const ASSUMED = /假設|假设|假定|假如|假想|設想|设想|情境|情景|\bassum(?:e|es|ed|ing|ption)\b|\bhypothetical\b/i;
/** A sentence's own word that a number in it is worked out. */
export const DERIVED = /反推|推論|推论|推斷|推断|相減|相减|相加|加總|加总|折合|合計|合计|總計|总计/;
/** A count of the things a sentence lists, a step or an ordinal: no quantity of a source. */
const STRUCTURE = [
  /(?:第|步驟|步骤|Step|step|STEP|方法|方案|階段|阶段|Phase|phase)\s*[0-9一二兩两三四五六七八九十]+/g,
  /(?<![\d.,])[0-9一二兩两三四五六七八九十]{1,2}\s*(?:個|个|種|种|步|項|项|類|类|者|位|條|条|點|点|層|层|大|層面|面向|方面|階段|阶段|角度|原則|原则|招|式|派|組|组|名)/g
];
const CITE = /\[\^[^\]\n]+\]|(?<!\[)\[[^\]\n]*\]\([^)\n]*\)|<a\b[^>\n]*>|https?:\/\/[^\s<>)\]"']+/g;
const BARE_SMALL = 10;
/** Words of a sentence about the look-up itself: what was not found, or a page that did not open. */
const LOOKED_FOR =
  /(?:沒有?|没有?|未能?|無法|无法)(?:查到|找到|查證|查证|核對|核对|開啟|开启|打開|打开|取得|讀取|读取|判斷|判断|確認|确认)|查無|查无|(?:資料|资料)不足|打不開|打不开|[讀读]不到|[沒没][讀读]到|\b(?:not found|no (?:source|data)|could ?n[o']t (?:be )?(?:open|find|read|verif|load)\w*|blocked|unavailable|insufficient data)\b/i;
/** A web server's error code. */
const ERROR_CODE =
  /(?<![\d.,])(?:HTTP\s*)?(?:40[0-9]|410|429|451|50[0-4]|52[0-6])(?![\d%％]|[.,]\d|\s*[萬万億亿千百元美人家件個个])/gi;

/** Whether `full` is `bare` with a unit the note names elsewhere (a table's header). */
export const scaled = (full: string, bare: string): boolean =>
  [1, 1e3, 1e4, 1e6, 1e8, 1e9].some(
    scale => Math.abs(Number(full) - Number(bare) * scale) <= Math.abs(Number(full)) * 1e-9
  );
/** A line with a picture: its digits are no figure of the note, and it stands on no sentence. */
const MEDIA_LINE = /!\[[^\]\n]*\]\(|<img\b/i;
/** A link or an address, whole. */
export const LINK = /(?<!\[)\[[^\]\n]*\]\([^)\n]*\)|<a\b[^>\n]*>|https?:\/\/[^\s<>)\]"']+/g;

/** The sentences of a line; a ? or a full stop inside a link or an address (…/p?id=9) ends none. */
export function linkSafeSentences(line: string): string[] {
  const links: string[] = [];
  const held = line.replace(LINK, link => `\uE000${links.push(link) - 1}\uE001`);
  return sentencesOf(held).map(sentence =>
    sentence.replace(/\uE000(\d+)\uE001/g, (_all, at: string) => links[Number(at)])
  );
}

/**
 * Per line, whether it stands in a section that states nothing as found: the update log (the program writes it: a date and the name
 * of the backup file) and the open questions (what the note says it does not know, "goodinfo 無法開啟（403）").
 */
function unstatedLines(lines: readonly string[], code: readonly boolean[]): boolean[] {
  const logNames = updateLogKeys();
  let level = 0;
  return lines.map((line, at) => {
    const heading = code[at]
      ? null
      : /^\s*(#{1,6})\s+(?!\s)(.+(?:(?<![\s#])|(?<=#)(?=\s+#))|)\s*(?:#+\s*)?$/.exec(line);
    if (heading) {
      const name = heading[2].replace(/[：:]\s*$/, "").trim();
      if (level && heading[1].length <= level) level = 0;
      if (!level && (logNames.has(name.toLowerCase()) || isOpenQuestionsHeading(name))) level = heading[1].length;
    }
    // A line of the program's own (the page sentence under a source, %%vam-q:9212ebc6%%) is no statement of the note either.
    return level > 0 || sourceQuoteMark(line) !== undefined;
  });
}

/** The detail without the sections that state nothing as found (its update log repeats the summary's words). */
export function statedText(detail: string): string {
  const lines = detail.split("\n");
  const unstated = unstatedLines(lines, fencedLines([...lines]));
  return lines.filter((_line, at) => !unstated[at]).join("\n");
}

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
export function footnoteUrls(lines: readonly string[]): Map<string, string[]> {
  const out = new Map<string, string[]>();
  for (const line of lines) {
    const match = DEFINITION.exec(line);
    if (!match || match[1] !== "^") continue;
    out.set(match[2].trim().toLocaleLowerCase(), webUrlsIn(match[3]));
  }
  return out;
}

/** The addresses a sentence cites: its footnote marks' pages and its own links. */
export function citedBy(sentence: string, byLabel: ReadonlyMap<string, string[]>): string[] {
  const urls: string[] = [];
  for (const mark of sentence.matchAll(/\[\^([^\]\n]+)\]/g))
    urls.push(...(byLabel.get(mark[1].trim().toLocaleLowerCase()) ?? []));
  return [...urls, ...webUrlsIn(sentence)];
}

/** The percents a text writes. */
function percentsOf(page: string): Set<string> {
  const text = page.normalize("NFKC");
  const written = [
    ...text.matchAll(/(?<!\d,*)\d[\d,]*(?:\.\d+)?(?=\s*(?:%|percent\b|per cent\b|個?百分點|个?百分点|pp\b))/gi)
  ];
  const range = [...text.matchAll(/(?<!\d)\d+(?:\.\d+)?(?=\s*(?:-|–|—|~|至|到|to)\s*\d+(?:\.\d+)?\s*%)/g)];
  const tenths =
    text.match(
      /(?<![一二三四五六七八九兩两\d.](?<!成[一二三四五六七八九]))[一二三四五六七八九兩两\d.]+\s*成[一二三四五六七八九半]?/g
    ) ?? [];
  return pageAmountsOf(
    [...written, ...range]
      .map(item => item[0])
      .concat(tenths)
      .join(" ; ")
  );
}

/** Words that say nothing of what a number is about. */
const EMPTY_WORDS =
  /大約|大约|約為|约为|大概|左右|以上|以下|超過|超过|達到|达到|其中|目前|每年|每月|平均|成長|成长|增加|減少|减少|預估|预估|估計|估计|統計|统计|數值|数值|數字|数字|資料|资料|比例|百分|分之|顯示|显示|根據|根据|因此|所以|而且|以及|只有|可以|需要|the|and|for|are|was|were|with|from|that|this|than|about|per|percent|average|year|month|total|more|less|over/gi;

/** What a text is about: pairs of neighbouring Han characters, and Latin words of three letters or more. */
function subjectsOf(text: string): Set<string> {
  const plain = text.normalize("NFKC").replace(CITE, " ").replace(/佔/g, "占").replace(/臺/g, "台").toLocaleLowerCase();
  const out = new Set<string>();
  for (const [word] of plain.matchAll(/[a-z][a-z'-]{2,}/g)) if (word.replace(EMPTY_WORDS, "")) out.add(word);
  for (const [run] of plain.replace(EMPTY_WORDS, " ").matchAll(/\p{Script=Han}{2,}/gu))
    for (let at = 0; at + 2 <= run.length; at += 1) out.add(run.slice(at, at + 2));
  return out;
}

interface Passage {
  amounts: Set<string>;
  /** Of them the percents; all of them on a page whose tables name the unit in a header ("殖利率(%)"). */
  percents: Set<string>;
  subjects: Set<string>;
  /** Of them those that are not the topic of the whole page. */
  telling: Set<string>;
}

const CELL_MAX = 40;
/** What more than this share of a page's passages say is the topic of the page. */
const COMMON = 0.4;
const RUN_TOP = 8;
const ROW_BEFORE = 10;
/**
 * A page as passages: its sentences, and each short line of a table that came out one cell a line, with what names it: the cells before
 * it (its row), the top of the run (the column names) and the line above the run.
 */
function passagesOf(page: string): Passage[] {
  const lines = page
    .split(/\r?\n/)
    .map(line => line.trim())
    .filter(Boolean);
  const unitInHeader = /\(\s*%\s*\)|(?:\||(?<![|\t])\t)\s*%\s*[|\t]/.test(page.normalize("NFKC"));
  const out: Passage[] = [];
  let top = 0;
  lines.forEach((line, at) => {
    const cell = line.length < CELL_MAX;
    if (!cell) top = at + 1;
    for (const part of cell ? [line] : linkSafeSentences(line)) {
      const amounts = pageAmountsOf(part);
      if (!amounts.size) continue;
      const names = cell
        ? [...lines.slice(Math.max(top - 1, 0), top + RUN_TOP), ...lines.slice(Math.max(at - ROW_BEFORE, top), at)]
        : [];
      const subjects = subjectsOf([part, ...names].join("\n"));
      out.push({
        amounts,
        percents: unitInHeader ? amounts : percentsOf(part),
        subjects,
        telling: subjects
      });
    }
  });
  // What many passages say (the topic of the page) tells no number from another.
  if (out.length >= 8) {
    const count = new Map<string, number>();
    for (const { subjects } of out) for (const item of subjects) count.set(item, (count.get(item) ?? 0) + 1);
    for (const passage of out)
      passage.telling = new Set([...passage.subjects].filter(item => count.get(item)! <= out.length * COMMON));
  }
  return out;
}

/** Whether a passage speaks of the same thing: two shared pairs of characters, or one shared word. */
const sameSubject = (subjects: ReadonlySet<string>, about: ReadonlySet<string>): boolean => {
  let shared = 0;
  for (const item of about) if (subjects.has(item)) shared += /[a-z]/.test(item) ? 2 : 1;
  return shared >= 2;
};

/** Whether two texts speak of the same thing. */
export const speakAlike = (text: string, other: string): boolean => sameSubject(subjectsOf(text), subjectsOf(other));

/**
 * Whether one of `texts` (whole pages) has a number of `sentence` where it speaks of the same thing. `beside`: more words of the note
 * that name it (a table's header); `cell`: the unit may stand in the header.
 */
export function numberFinder(
  texts: readonly string[]
): (number: Written, sentence: string, beside?: string, cell?: boolean) => boolean {
  const pages = texts.map(text => ({ passages: passagesOf(text), han: /\p{Script=Han}{2}/u.test(text) }));
  return (number, sentence, beside = "", cell = false) => {
    const about = subjectsOf(`${sentence} ${beside}`);
    const han = [...about].some(item => !/[a-z]/.test(item));
    const plain = sentence.normalize("NFKC").replace(/(?<=\d),(?=\d{3})/g, "");
    const percent = new RegExp(`(?<![\\d.])${number.amount}\\s*%`).test(plain);
    // One or two digits stand somewhere on nearly every page: more than the topic must agree.
    const common = /^\d{1,2}$/.test(number.amount);
    return pages.some(page =>
      page.passages.some(passage => {
        const amounts = percent ? passage.percents : passage.amounts;
        return (
          (holds(amounts, number) || (cell && [...amounts].some(amount => scaled(amount, number.amount)))) &&
          (han !== page.han || sameSubject(common ? passage.telling : passage.subjects, about))
        );
      })
    );
  };
}

/** The numbers of a sentence that a source could hold (see the head of this file). */
export function sourceNumbers(sentence: string): Written[] {
  let text = sentence.replace(CITE, " ").normalize("NFKC");
  // "頁面 403 無法開啟": the code of a page that did not open is no figure of the note.
  if (LOOKED_FOR.test(text)) text = text.replace(ERROR_CODE, " ");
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
  const unstated = unstatedLines(lines, code);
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
  const allUrls = [...new Set([...webUrlsIn(text), ...claims.map(claim => claim.url).filter(Boolean)])];
  const passages = new Map<string, Passage[]>();
  const passagesAt = (url: string): Passage[] => {
    const key = webUrlKey(url);
    if (!passages.has(key)) passages.set(key, passagesOf(pageOf(url) ?? ""));
    return passages.get(key)!;
  };
  const tagged = claims.flatMap(claim =>
    amountsWithStep(withoutWhen(spelled(`${claim.text} ${claim.from.join(" ")}`)))
  );
  const onlyText = options.only?.normalize("NFKC").replace(CITE, "").replace(/\s+/g, "");
  const dropped: string[] = [];
  const isCovered = (sentence: string, cell = false, beside = ""): boolean => {
    if (onlyText && !onlyText.includes(sentence.normalize("NFKC").replace(/\s+/g, "").replace(CITE, ""))) return true;
    if (asksUser(sentence) || saysNotFound(sentence)) return true;
    if (ASSUMED.test(sentence) || ESTIMATED.test(sentence) || DERIVED.test(sentence)) return true;
    const numbers = sourceNumbers(sentence);
    if (!numbers.length) return true;
    const plainText = sentence.normalize("NFKC").replace(/(?<=\d),(?=\d{3})/g, "");
    const urls = citedBy(sentence, byLabel);
    // A page this sentence cites that was not read may hold the number: the sentence is left as it is.
    if (urls.some(url => !amountsOf(url))) return true;
    // Only the sentence's own numbers: among all numbers of a note some pair gives almost any percent.
    const pool = numbers.map(item => Number(item.amount));
    // The same number on some page proves nothing (a bare 35 stands on nearly every one): a sentence or line there must have it and
    // speak of the same thing, and have a percent as a percent. A page in another script cannot be compared by words: there the
    // number alone counts, and only for a sentence that cites that page.
    const about = subjectsOf(`${sentence} ${beside}`);
    const han = [...about].some(item => !/[a-z]/.test(item));
    const heldBy = (url: string, number: Written): boolean => {
      const percent = new RegExp(`(?<![\\d.])${number.amount}\\s*%`).test(plainText);
      // One or two digits stand somewhere on nearly every page: more than the topic must agree.
      const common = /^\d{1,2}$/.test(number.amount);
      const foreign = han !== /\p{Script=Han}{2}/u.test(pageOf(url) ?? "");
      return passagesAt(url).some(passage => {
        const amounts = percent ? passage.percents : passage.amounts;
        return (
          (holds(amounts, number) || (cell && [...amounts].some(amount => scaled(amount, number.amount)))) &&
          (sameSubject(common ? passage.telling : passage.subjects, about) ||
            (foreign && urls.some(cited => webUrlKey(cited) === webUrlKey(url))))
        );
      });
    };
    return numbers.every(
      number =>
        // 249.3 in a table whose header says 十億美元 is the tag's 249.3十億.
        tagged.some(item => scaled(item.amount, number.amount)) ||
        allUrls.some(url => heldBy(url, number)) ||
        workedOut(
          number.amount,
          pool.filter(value => value !== Number(number.amount))
        )
    );
  };
  const out: string[] = [];
  let header = "";
  lines.forEach((line, at) => {
    if (/^(?=[^-]*-)[\s>]*(?:[:|-][\s:|-]*)?$/.test(lines[at + 1] ?? "")) header = line;
    if (code[at] || unstated[at] || DEFINITION.test(line) || /^\s*#{1,6}\s/.test(line) || MEDIA_LINE.test(line)) {
      out.push(line);
      return;
    }
    if (/^[\s>]*\|/.test(line)) {
      // A table row: a cell whose number nothing holds becomes "—", the row stays.
      const cells = line.split(/(?<!\\)\|/);
      const next = cells.map(cell => {
        if (!cell.trim() || /^[\s:-]+$/.test(cell) || isCovered(cell, true, `${header} ${line}`)) return cell;
        dropped.push(cell.trim());
        return " — ";
      });
      out.push(next.join("|"));
      return;
    }
    const prefix = line.match(/^[\s>]*(?:[-*+]\s+|\d+[.)]\s+)?/)?.[0] ?? "";
    const sentences = linkSafeSentences(line.slice(prefix.length));
    const kept = sentences.filter(sentence => {
      if (isCovered(sentence, false, line)) return true;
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

/** A sentence that may state an amount, also in words: 八成, 半數, 倍增, ten percent. One mark too many is better than one too few. */
const AMOUNT =
  /[\d二兩两三四五六七八九十百千萬万億亿半倍折]|一[成倍折]|\b(?:two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|\w+teen|(?:twen|thir|for|fif|six|seven|eigh|nine)ty|hundreds?|thousands?|[mb]illions?|dozens?|half|halved|twice|double[ds]?|triple[ds]?|percent|per cent|thirds?|quarters?)\b/i;

/** Earlier wordings of the marks, in notes already written. */
const OLD_MARKS = ["（這頁太長，沒有讀）", "（这页太长，没有读）", "(this page was too long to read)"];

/**
 * `text` with a plain mark after each sentence that cites a page the program could not read ("（這個來源沒讀到）"), so a reader sees which
 * sentence stands on a source nobody read. Said once per section for the same source; a sentence that states a number always says it,
 * since that is what a reader would look up. Program only (no model call). A sentence already marked, a table row, a heading, code and
 * a footnote definition are left alone; with `only`, just the sentences found in that text.
 */
export function markUnreadSources(
  text: string,
  pageOf: (url: string) => string | undefined,
  language: ContentLanguage,
  options: { only?: string; tooLong?: (url: string) => boolean } = {}
): { text: string; marked: number } {
  const lines = text.split("\n");
  const code = fencedLines([...lines]);
  const byLabel = footnoteUrls(lines);
  const unread = translateNote(language, "note.sentence_source_unread");
  const long = translateNote(language, "note.sentence_source_too_long");
  const markOf = (urls: readonly string[]): string =>
    urls.filter(url => !pageOf(url)).every(url => options.tooLong?.(url)) ? long : unread;
  const onlyText = options.only?.normalize("NFKC").replace(CITE, "").replace(/\s+/g, "");
  let marked = 0;
  /** The unread pages this section (with its #### parts) has already named. */
  let named = new Set<string>();
  const isDue = (sentence: string, urls: readonly string[]): boolean => {
    const missing = urls.filter(url => !pageOf(url)).map(webUrlKey);
    if (!missing.length) return false;
    const isNew = missing.some(key => !named.has(key));
    for (const key of missing) named.add(key);
    return isNew || AMOUNT.test(sentence.normalize("NFKC").replace(CITE, ""));
  };
  const out = lines.map((line, at) => {
    if (!code[at] && /^\s*#{1,3}\s/.test(line)) named = new Set();
    if (code[at] || DEFINITION.test(line) || /^\s*#{1,6}\s/.test(line) || MEDIA_LINE.test(line)) return line;
    // A mark written before is taken off and put back, so a second pass changes nothing.
    const bare = [unread, long, ...OLD_MARKS].reduce((rest, mark) => rest.split(mark).join(""), line);
    if (/^[\s>]*\|/.test(line)) {
      if (onlyText && !onlyText.includes(bare.normalize("NFKC").replace(/\s+/g, "").replace(CITE, ""))) return line;
      // In a table the cell that names the source says it.
      const row = bare
        .split(/(?<!\\)\|/)
        .map(cell =>
          isDue(cell, citedBy(cell, byLabel))
            ? `${cell.trimEnd()}${markOf(citedBy(cell, byLabel))}${/\s$/.test(cell) ? " " : ""}`
            : cell
        )
        .join("|");
      if (row !== line && row !== bare) marked += 1;
      return row;
    }
    const prefix = bare.match(/^[\s>]*(?:[-*+]\s+|\d+[.)]\s+)?/)?.[0] ?? "";
    let added = 0;
    const next = linkSafeSentences(bare.slice(prefix.length)).map(sentence => {
      const urls = citedBy(sentence, byLabel);
      if (onlyText && !onlyText.includes(sentence.normalize("NFKC").replace(/\s+/g, "").replace(CITE, "")))
        return sentence;
      if (!isDue(sentence, urls)) return sentence;
      added += 1;
      return `${sentence.trimEnd()}${markOf(urls)}${/\s$/.test(sentence) ? " " : ""}`;
    });
    // The section has said it already: the mark of an earlier run goes. Any other line is left as it is.
    if (!added) return !onlyText && citedBy(bare, byLabel).some(url => !pageOf(url)) ? bare : line;
    const result = prefix + next.join("");
    if (result !== line) marked += added;
    return result;
  });
  return { text: out.join("\n"), marked };
}
