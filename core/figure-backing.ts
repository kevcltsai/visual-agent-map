/**
 * Whether a sentence of a note is backed by the page sentences and number records given for it. The figures are compared by
 * {@link carriesFigures}; here each number of the sentence is held to its own year, month, subject and column: the sentence and what backs
 * it are cut into parts with one number's words each, and a number counts only when one proof has it with what its part says. The program
 * compares names of one language only; whether a Chinese sentence means the row of an English page is left to the proofread, and so is what
 * a copied page sentence without a record is about.
 */
import { CHANGE, flat, recordScale, type FigureProof } from "./figure-records";
import { datesIn, periodsIn } from "./years-named";
import { agrees, oneForm } from "./figure-traits";
import { sourceNumbers } from "./number-coverage";
import { carriesFigures, CITE, monthsNamed, plain } from "./sentence-proof";
import { holds, pageAmountsOf } from "./source-number-check";

/** Where a sentence stands: what gives its numbers a unit or year from outside. */
export interface Around {
  /** The header of its table. */
  header?: string;
  /** The words its line starts with. */
  lead?: string;
}

const fold = (text: string): string => flat(oneForm(text));

/** Words of a name that a note leaves out or says in other words. */
const LOOSE = /全年度?|年度|級距|级距|總計|合計|整體|平均|總|約|的/g;
const TOTAL = /^(?:總|合計|整體|全部|全[國體台臺年]|total\b|overall\b|all\b)/i;
const SUM = /總|合計|整體|全部|全[國體台臺球市年]|市場|\b(?:total|overall|all|altogether|market|whole)\b/i;
const FILLER = new Set(
  "the of by and in on at for to an a per from with total average mean global world worldwide overall number size carried".split(
    " "
  )
);
const latin = (text: string): string[] =>
  (
    text
      .normalize("NFKC")
      .toLowerCase()
      .match(/[a-z][a-z]+/g) ?? []
  ).filter(word => !FILLER.has(word));
const alike = (a: string, b: string): boolean => {
  const length = Math.min(5, Math.max(a.length, b.length));
  return a === b || (a.length > 3 && b.length > 3 && a.slice(0, length) === b.slice(0, length));
};
const pairs = (text: string): string[] => [...text].slice(1).map((char, at) => text[at] + char);

/** How much of `wanted`, a name or head, `text` says (0 to 1); undefined when the two are in languages that cannot be compared. */
function match(text: string, wanted: string): number | undefined {
  const said = fold(text).replace(LOOSE, "");
  const han = fold(wanted)
    .replace(/[(（][^)）]*[)）]/g, "")
    .replace(LOOSE, "")
    .replace(/[^\p{Script=Han}]/gu, "")
    // 南投縣, 出口量: the note may leave the last character out.
    .replace(/(?<=..)[縣市區站量率價數額]$/u, "");
  const words = latin(wanted.replace(/[(（][^)）]*[)）]/g, ""));
  const spoken = latin(text);
  const known = words.filter(word => spoken.some(other => alike(word, other)));
  if (words.length && known.length === words.length) return 1;
  if (han.length > 1) {
    if (!/\p{Script=Han}{2}/u.test(said)) return undefined;
    const all = pairs(han);
    return all.filter(pair => said.includes(pair)).length / all.length;
  }
  if (!words.length) return undefined;
  // A Latin name in a Chinese sentence: only when the sentence has a part of it is it known to be another.
  return /\p{Script=Han}{2}/u.test(said) && !known.length ? undefined : known.length / words.length;
}
/** Whether `text` says `wanted`; undefined when that cannot be told. A Latin name must be there whole. */
function names(text: string, wanted: string): boolean | undefined {
  const share = match(text, wanted);
  return share === undefined ? undefined : /\p{Script=Han}{2}/u.test(wanted) ? share > 0.65 : share === 1;
}
/** Which of `subjects` a part speaks of: the ones it says most of; none when it says a little of several alike ("茶葉" of two kinds of it). */
function namedIn(part: string, subjects: readonly string[]): string[] {
  const shares = subjects.map(subject => match(part, subject) ?? 0);
  const most = Math.max(0, ...shares);
  const best = subjects.filter((_subject, at) => most > 0 && shares[at] === most);
  return best.length > 1 && most < 1 ? [] : best;
}

/** Whether a sentence may be about the subject of a record; a sum must be called one. */
function about(sentence: string, subject: string): boolean {
  if (names(sentence, subject) === false) return false;
  const [one, other] = [subject, sentence].map(text => /\p{Script=Han}/u.test(text));
  return one !== other || !TOTAL.test(fold(subject)) || SUM.test(`${fold(sentence)} ${sentence}`);
}

const SHARE = /[佔占]|\bshare\b/i;
const SUMMED = /累計|累计|cumulative|year[ -]to[ -]date|\bytd\b/i;
const MOVED =
  /增|減|减|升|降|滑|退|縮|缩|漲|涨|跌|長|长|比|變|变|倍|\b(?:up|down|chang\w*|rose|rise\w*|gr[eo]w\w*|increas\w*|fell|fall\w*|declin\w*|drop\w*|decreas\w*|gain\w*)\b/i;
/** Whether a part of a sentence speaks of the column its number stands in, not of a neighbour. */
function ofColumn(part: string, record: FigureProof): boolean {
  if (SUMMED.test(part) && !SUMMED.test(`${record.text} ${record.column ?? ""}`)) return false;
  if (record.column === undefined) return true;
  // 2031年出口 and 2031年內銷 are told apart by what follows the year.
  const bare = (head: string): string => head.replace(/(?:19|20)\d\d\s*年?/g, "");
  const own = names(part, bare(record.column));
  if (CHANGE.test(record.column)) return MOVED.test(part);
  // A share says what it is a share of.
  if (/[%％]|percent/i.test(record.column) && own === false) return SHARE.test(record.column) && SHARE.test(part);
  return own === true || !(record.others ?? []).some(other => names(part, bare(other)) === true);
}

/** What a sentence may add to a table's number that no cell shows: a rank, a record, a cause, a rate. The other side must say so too. */
const ADDED: [RegExp, RegExp][] = [
  [
    /因為|因为|由於|由于|導致|导致|受[^，。]{1,12}影響|\b(?:because|due to|thanks to|driven by|owing to)\b/i,
    /因|由於|由于|導致|导致|受|\b(?:because|due|after|amid|thanks|driven|owing|result\w*)\b/i
  ],
  [
    /新高|新低|紀錄|纪录|\brecord\b/i,
    /新高|新低|紀錄|纪录|歷史|历史|史上|\b(?:record|highest|lowest|historic\w*|all-time)\b/i
  ],
  [/倍/, /倍|\b(?:doubl\w+|tripl\w+|twice|times|fold)\b/i],
  [/每[天日]|\b(?:daily|per day|a day|every day)\b/i, /[天日]|\b(?:daily|day)\b/i],
  [/每月|每個月|\b(?:monthly|per month|a month)\b/i, /月|\bmonth/i],
  [/每人|人均|\bper (?:capita|person)\b/i, /人|\b(?:capita|person|head)\b/i]
];
const RELATIVE =
  /今年|去年|前年|明年|隔年|次年|翌年|如今|前一年|上一年|\b(?:last|this|next|previous|following) year\b|\ba year (?:earlier|later|ago)\b/i;

/** How heavy one piece is ("60kg bags"): no unit of the count, unless the sentence says the same. */
const SIZE = /(\d+)\s*-?\s*(?:kg|kilograms?|公斤|千克)(?=\s*(?:bags?|sacks?|[袋包])|\s*\/\s*[袋包]|$)[a-z]*/gi;
const digits = (text: string): Set<string> => new Set(text.normalize("NFKC").match(/\d+/g) ?? []);

/** A text without its years, months, days and ranks: what is left of digits are its amounts. */
const undated = (text: string): string =>
  text
    .normalize("NFKC")
    .replace(/(?<![\d.]|\d,)(?:19|20)\d\d(?:\s*[/–~-]\s*(?:(?:19|20)\d\d|\d\d)(?!\d))?(?![\d.,]*\d)/g, " ")
    // Ranks and centuries are compared as they are written, in the whole sentence.
    .replace(/\d{1,2}\s*(?:月|日)|第\s*\d+|\b\d+(?:st|nd|rd|th)\b|\b\d+\s*世紀/gi, " ");
const percents = (text: string): number[] =>
  [...text.normalize("NFKC").matchAll(/(\d[\d,]*(?:\.\d+)?)\s*(?:%|percent)/gi)].map(match =>
    Number(match[1].replace(/,/g, ""))
  );

interface Part {
  text: string;
  years: string[];
  months: number[];
}
/** `text` cut so that each part has the words of one number; words without a number go with the next one, the last with the one before. */
function partsOf(text: string): Part[] {
  const clean = text.replace(CITE, " ");
  const dates = datesIn(clean);
  const several = dates.length > 1 || new Set(monthsNamed(clean)).size > 1;
  let marked = clean.replace(/[，；;、。]|,(?!\d)|\b(?:and|while|whereas)\b|而(?!且)/g, "$&\u0000");
  if (several)
    marked = marked.replace(
      /(?:增加|減少|减少|成長|增長|增长|下降|上升|回升|提高|擴大|扩大|縮小|缩小|上調|上调|下調|下调|[降減减升增漲涨跌變变])(?:為|为|到|至|成)|\bto\b(?!\s*(?:19|20)\d\d)/g,
      "\u0000$&"
    );
  else marked = marked.replace(/[與与和及跟]/g, "\u0000$&");
  const texts: string[] = [];
  let open = "";
  for (const piece of marked.split("\u0000")) {
    open += piece;
    if (!/\d/.test(undated(open))) continue;
    texts.push(open);
    open = "";
  }
  if (!texts.length) return [];
  texts[texts.length - 1] += open;
  return texts.map(part => ({
    text: part,
    years: periodsIn(part).filter(year => dates.includes(year)),
    months: [...new Set(monthsNamed(part))]
  }));
}
/** The cells of a table row as such parts, each with the head of its column; the row's name may hold the year. */
function cellsOf(row: string, header: string): Part[] {
  const cut = (line: string): string[] =>
    line
      .replace(CITE, " ")
      .trim()
      .replace(/^[>\s]*\||\|\s*$/g, "")
      .split(/(?<!\\)\|/);
  const [heads, cells] = [cut(header), cut(row)];
  const label = `${heads[0] ?? ""} ${cells[0]}`;
  // "Gogoro（市占）" over "64,663 輛（73.9%）": the head's brackets speak of the number in brackets only.
  const split = cells.slice(1).flatMap((cell, at): [string, string][] => {
    const head = heads[at + 1] ?? "";
    const [outer, inner] = [head, cell].map(text => /^([^(（]*)[(（]([^()（）]*)[)）]\s*$/.exec(text));
    const share = /[佔占率%％]|\bshare\b/i;
    if (!outer || !inner || !share.test(outer[2]) || !/[%％]/.test(inner[2]) || /[%％]/.test(inner[1]))
      return [[head, cell]];
    const about = outer[2].split(/[，、,;；]/);
    return [
      [`${outer[1]} ${about.filter(item => !share.test(item)).join(" ")}`, inner[1]],
      [`${outer[1]} ${about.filter(item => share.test(item)).join(" ")}`, inner[2]]
    ];
  });
  return split.flatMap(([head, cell]) => {
    if (!/\d/.test(undated(cell))) return [];
    // The header's unit is the number's: 7,550 under 千袋 is 7,550 thousand.
    const unit = /[%％]|percent/i.test(head) ? "%" : (recordScale(head) ?? "");
    const full = recordScale(cell) || /[%％]/.test(cell) ? cell : cell.replace(/\d[\d,.]*/, `$& ${unit} `);
    const own = `${head}：${full}`;
    const dated = periodsIn(own).length ? own : `${label} ${own}`;
    return [{ text: `${label} ${own}`, years: periodsIn(dated), months: [...new Set(monthsNamed(dated))] }];
  });
}

/** Words that give a number another time than the year its sentence names. */
const OTHER_TIME =
  /去年|前年|隔年|次年|翌年|下一?年|前一年|上一年|今年|同年度|隨後|随后|後來|后来|目前|(?<!出)(?:現在|现在)|現今|如今|至今|迄今|以來|以来|成立於|成立于|創立|创立|創辦|创办|開幕|开幕|\b(?:founded|established|opened|now|currently|today|then|later|since|following year|next year|previous year|last year|this year|year before|year after|ahead of)\b/i;
/** Without 較去年 and 比前一年, which only compare. */
const timeless = (text: string): string =>
  text.replace(
    /(?:相較於|相較|較|较|比|與|与)(?:去年|前年|前一年|上一年)|\bthan (?:last year|the (?:previous year|year before))/gi,
    " "
  );
/** Whether the page gives a number of `part` in a sentence with a year, and with words between the two that name another time. */
function atOtherTime(part: string, text: string): boolean {
  if (OTHER_TIME.test(timeless(part))) return false;
  const sentences = text.split(/(?<=[。！？])|(?<=[a-z\d%)]\.)\s+(?=[A-Z])/);
  const having = sentences.filter(sentence => numbersIn(part, sentence, "some"));
  return (
    having.length > 0 &&
    having.every(sentence => {
      if (!datesIn(sentence).length) return false;
      // From the last year before the number to the stop after it.
      const pieces = sentence.split(/(?<=[，；、])|(?<=,)(?!\d)/);
      const at = pieces.findIndex(piece => numbersIn(part, piece, "some"));
      if (at < 0) return false;
      let from = at;
      while (from > 0 && !datesIn(pieces[from]).length) from--;
      return OTHER_TIME.test(timeless(pieces.slice(from, at + 1).join("")));
    })
  );
}

interface Held {
  text: string;
  years: readonly string[];
  months: readonly number[];
  record?: FigureProof;
}
/** "2024年為78,757輛，較2023年的79,584輛下滑1.04%": the amount is the compared year's, the change that of the year before it. */
const AGAINST =
  /((?:相較於|相較|較|较|比|\bcompared (?:with|to)\s)\s*(?:19|20)\d\d\s*年?度?的?[^\d，。；]{0,8}\d[\d,]*(?:\.\d+)?\s*[^\d，。；\s增減减升降成下衰微大小略]{0,3})(?=[^\d，。；]{0,6}(?:[增減减升降跌漲涨]|成長|下滑|衰退)[^\d，。；]{0,4}\d)/g;
const withOwnYear = (text: string): string =>
  text.replace(AGAINST, (all, _said: string, at: number) => {
    const own = datesIn(text.slice(0, at)).at(-1);
    return own && /^\d{4}$/.test(own) ? `${all}，${own}年` : all;
  });
/** A copied sentence as proofs: whole, or by its parts when it has several years and every number has a year of its own beside it. */
function heldOf(copied: string): Held[] {
  const text = withOwnYear(copied);
  const years = datesIn(text);
  const whole = { text, years, months: monthsNamed(text) };
  if (years.length < 2 || /respectively|分別|分别/i.test(text)) return [whole];
  const parts = partsOf(text);
  // A number without a year of its own beside it, or of a year only told from another (隔年, 是2030年的成績): the whole gives none. "超過2倍" is no such number.
  const plainly = parts.filter(part => part.years.length === 1 && !OTHER_TIME.test(timeless(part.text)));
  const others = parts.filter(part => !plainly.includes(part));
  const small = others.every(part => !part.years.length && !/\d/.test(part.text.replace(/\d+(?:\.\d+)?\s*倍/g, "")));
  if (
    parts.length < 2 ||
    !plainly.length ||
    !small ||
    parts.some(part => /^\s*(?:是|為|即)\s*(?:19|20)\d\d/.test(part.text))
  )
    return [whole];
  return others.length ? [...plainly, whole] : parts;
}

const RESPECTIVE = /\brespectively\b|分別|分别|依序/i;
/** Whether what `one` lists stands in the same order in `other`: its numbers, and the names both write. */
function sameOrder(one: string, other: string): boolean {
  const listed = (text: string): string[] =>
    oneForm(text)
      .match(/\d[\d,]*(?:\.\d+)?|[A-Z][a-z]+|\p{Script=Han}+/gu)
      ?.flatMap(item => item.split(/[和與及跟的在為是了有]|分別|依序/)) ?? [];
  const [mine, theirs] = [listed(one), listed(other)];
  const shared = (items: string[], among: string[]): string[] =>
    items.filter(item => item && among.includes(item) && items.indexOf(item) === items.lastIndexOf(item));
  const [first, second] = [shared(mine, theirs), shared(theirs, mine)];
  const both = first.filter(item => second.includes(item));
  return both.join("|") === second.filter(item => both.includes(item)).join("|");
}

/** The amounts a record stands for: its number with the scale that goes with it. */
function amountsOf(record: FigureProof): string {
  const at = record.words?.indexOf(record.value) ?? -1;
  return at >= 0
    ? record.words!.slice(at, at + record.value.length + 24)
    : `${record.value} ${record.scale ?? ""}; ${record.value}`;
}
/** Whether `proof` has every (or some) number of a part. */
function numbersIn(part: string, proof: string, way: "every" | "some"): boolean {
  const [text, page] = [plain(part), plain(proof)];
  const amounts = pageAmountsOf(page);
  const shares = percents(page);
  const found = [
    ...sourceNumbers(undated(text)).map(number => holds(amounts, number)),
    ...percents(text).map(share => shares.some(other => Math.abs(other - share) < 0.06))
  ];
  return way === "some" ? found.some(Boolean) : found.every(Boolean);
}
/** "…，出現在 9 月", ", its best September": said of the number before it. */
const OF_THE_LAST =
  /^\s*(?:出現在|出现在|落在|發生在|发生在|為|为|是|即|[這这此](?:只|僅|仅)?是|創|创|就在|也是|its\b|the (?:best|highest|lowest|worst)\b|in\b|for\b|a record\b)/i;
/** 單月最高: a number of one month, whichever it is. */
const ONE_MONTH = /單月|单月|\b(?:single|one) month\b|\bmonthly (?:high|low|record|peak)\b/i;
/**
 * The months a copied text gives the numbers of `part`: the last it names before each, until it speaks of a whole year or another year, or the
 * one a clause right after it adds. 0: of one month that it does not name.
 */
function monthsOf(part: string, text: string): readonly number[] {
  const own: number[] = [];
  let [found, last, months]: [boolean, boolean, number[]] = [false, false, []];
  for (const clause of text.split(/[，；;。、]|,(?!\d)|\band\b/)) {
    const named = monthsNamed(clause);
    const back = named.length > 0 && OF_THE_LAST.test(clause) && !numbersIn(part, clause, "some");
    if (back) {
      if (last) own.splice(0, own.length, ...own.filter(month => month > 0), ...named);
      last = false;
      continue;
    }
    if (named.length) months = named;
    else if (periodsIn(clause).length || /全年|\b(?:full|whole)[ -]year\b/i.test(clause)) months = [];
    if (!/\d/.test(undated(clause))) continue;
    last = numbersIn(part, clause, "some");
    if (!last) continue;
    found = true;
    own.push(...(months.length ? months : ONE_MONTH.test(clause) && !ONE_MONTH.test(part) ? [0] : []));
  }
  return found ? own : monthsNamed(text);
}
/** Whether `sentence` has the number of a record: the ones of a page to compare it with. */
export const says = (sentence: string, record: FigureProof): boolean => numbersIn(sentence, amountsOf(record), "some");

/** `text` with the number `value` taken out wherever it stands by itself. */
const without = (text: string, value: string): string =>
  text.normalize("NFKC").replace(
    new RegExp(
      `(?<![\\d.,])${value
        .normalize("NFKC")
        .trim()
        .replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![\\d]|[.,]\\d)`,
      "g"
    ),
    " "
  );

const FROM_TO = new RegExp(
  String.raw`(?:[從从由]|\bfrom\b)[^\d]{0,8}(\d[\d,]*(?:\.\d+)?)([^\d，。；]*?)(?:到|至|為|为|成|\bto\b)[^\d，。；]{0,8}(\d[\d,]*(?:\.\d+)?)`,
  "i"
);
const amount = (text: string): number => Number(text.replace(/,/g, ""));
/** "從 47.2% 降到 55.8%": the word goes the other way than the two numbers. */
function wrongWay(sentence: string): boolean {
  const text = sentence.normalize("NFKC");
  const match = FROM_TO.exec(text);
  if (!match || recordScale(match[2]) || /[萬万億亿千]/.test(text.slice(match.index + match[0].length).slice(0, 2)))
    return false;
  if ([match[1], match[3]].some(number => /^(?:19|20)\d\d$/.test(number))) return false;
  const said = `${text.slice(Math.max(0, match.index - 20), match.index)} ${match[2]}`;
  const [up, down] = [
    /[升增漲涨]|成長|提高|\b(?:rose|grew|up|climbed|increased)\b/i,
    /[降減减跌]|下滑|衰退|縮小|\b(?:fell|dropped|down|declined|decreased|slipped)\b/i
  ].map(way => way.test(said));
  const change = amount(match[3]) - amount(match[1]);
  return up !== down && ((up && change < 0) || (down && change > 0));
}
/** "從 71.23% 降到 57.3%" without a year: the first number is of the earlier one, of the same subject, and no span of time is told. */
function rising(sentence: string, records: readonly FigureProof[]): boolean {
  const text = sentence.normalize("NFKC");
  if (!FROM_TO.test(text) || records.length !== 2 || flat(records[0].subject) !== flat(records[1].subject))
    return false;
  if (/[年月季天週周]|\b(?:years?|months?|quarters?|weeks?|decades?|days?)\b/i.test(text)) return false;
  if (records.some(record => record.periods.length !== 1 || monthsNamed(record.text).length)) return false;
  const [first, second] = records
    .map(record => ({ at: text.indexOf(record.value.normalize("NFKC")), year: record.periods[0] }))
    .sort((one, other) => one.at - other.at);
  return first.at >= 0 && first.at < second.at && first.year < second.year;
}

/** A longer sentence or quote is not compared: the work grows with the square of its length, and nobody writes one figure in so much text. */
const SENTENCE_MAX = 1000;
const QUOTE_MAX = 2000;

/** Whether page sentences and records together back every figure of `sentence`, each number with its own year, month, subject and column. */
export function backs(
  sentence: string,
  quotes: readonly string[],
  records: readonly FigureProof[] = [],
  around: Around = {}
): boolean {
  if (sentence.length > SENTENCE_MAX || quotes.some(quote => quote.length > QUOTE_MAX)) return false;
  const said = digits(sentence);
  const scaleAround = recordScale(`${around.lead ?? ""} ${around.header ?? ""}`);
  const texts = records.map(record => {
    const text = record.text.replace(SIZE, (all, size: string) => (said.has(size) ? all : " "));
    // A bare number under a lead-in or header in thousands is the cell of a table in thousands.
    return record.scale && record.scale === scaleAround ? `${text}; ${record.value}` : text;
  });
  const all = [...quotes, ...texts];
  // "41,000 and 38,500 respectively": whose number is whose is told by the order alone.
  if (quotes.some(quote => RESPECTIVE.test(`${sentence} ${quote}`) && !sameOrder(sentence, quote))) return false;
  if (wrongWay(sentence) || !carriesFigures(sentence, all, around.header)) return false;
  const bare = sentence.replace(CITE, " ");
  // Each record is about the sentence and gives it a number.
  for (const record of records) {
    if (!about(`${bare} ${around.lead ?? ""}`, record.subject)) return false;
    const less = all.map(text => without(text, record.value));
    if (carriesFigures(sentence, less, around.header)) return false;
  }
  if (!quotes.length && ADDED.some(([added, shown]) => added.test(bare) && !texts.some(text => shown.test(text))))
    return false;

  const held: Held[] = [
    ...quotes.flatMap(heldOf),
    ...records.map((record, at): Held => {
      const own = record.periods.length > 1 && record.words ? heldOf(record.words) : [];
      const part = own.length > 1 ? own.find(item => numbersIn(item.text, amountsOf(record), "some")) : undefined;
      return {
        text: texts[at],
        years: part?.years ?? record.periods,
        months: part?.months ?? monthsNamed(texts[at]),
        record
      };
    })
  ];
  const row = sentence.trimStart().startsWith("|");
  const parts = row ? cellsOf(sentence, around.header ?? "") : partsOf(bare);
  const every = datesIn(row ? `${around.header ?? ""}\n${bare}` : bare);
  // Numbers of different years without a word about it: which came first is not said, and may be told the wrong way round.
  const times = held.filter(proof => proof.record).map(proof => `${proof.years.join()} ${proof.months.join()}`);
  if (!every.length && !monthsNamed(bare).length && new Set(times).size > 1 && !rising(bare, records)) return false;
  // No amount: years, ranks and small counts, which only the whole can be held to.
  if (!parts.length) parts.push({ text: bare, years: every, months: [...new Set(monthsNamed(bare))] });

  let [year, month, subject]: [string | undefined, number[], string | undefined] = [undefined, [], undefined];
  const subjects = [...new Set(records.map(record => record.subject))];
  const used = new Set<Held>();
  let passed = 0;
  for (const part of parts) {
    // Where the part stands in the sentence; a cell is read by itself.
    const place = row ? -1 : bare.indexOf(part.text, passed);
    const [told, from] = place < 0 ? [part.text, 0] : [bare, place];
    passed = from + (place < 0 ? 0 : part.text.length);
    if (part.years.length > 1) return false;
    if (part.years.length) [year, month] = [part.years[0], part.months];
    else if (part.months.length) month = part.months;
    const at = year ?? (every.length === 1 ? every[0] : undefined);
    if (every.length && !at) return false;
    if (RELATIVE.test(part.text) && !part.years.length && !all.some(text => RELATIVE.test(text))) return false;
    // Whom the part names, among the subjects of the records; nobody: the one before.
    const named = namedIn(part.text, subjects);
    if (named.length === 1) subject = named[0];
    const fits = held.filter(proof => {
      if (!numbersIn(part.text, proof.record ? amountsOf(proof.record) : proof.text, "some")) {
        // Small counts and ranks are no amounts to look for: the whole was compared above.
        if (sourceNumbers(undated(plain(part.text))).length || percents(plain(part.text)).length) return false;
      }
      if (at && (proof.years.length > 1 || (proof.years.length ? proof.years[0] !== at : proof.record !== undefined)))
        return false;
      if (at && atOtherTime(part.text, proof.record ? (proof.record.words ?? "") : proof.text)) return false;
      const months = proof.record ? proof.months : monthsOf(part.text, proof.text);
      if (month.length ? months.some(item => !month.includes(item)) : at && months.length) return false;
      // The copied text has a month, but not for this number.
      if (month.length && !months.length && proof.months.length) return false;
      const whole = proof.record ? proof.text : (quotes.find(quote => quote.includes(proof.text)) ?? proof.text);
      const same = (one: string, other: string): boolean => numbersIn(one, other, "some");
      const record = proof.record && {
        value: proof.record.value,
        changes: CHANGE.test(proof.record.column ?? "")
      };
      const lead = around.lead && !told.includes(around.lead) ? `${around.lead} ` : "";
      if (!agrees(lead + told, [lead.length + from, lead.length + from + part.text.length], whole, same, record))
        return false;
      if (!proof.record) return true;
      const own = proof.record.subject;
      if (
        named.length
          ? !named.includes(own) && names(part.text, own) !== undefined
          : subject && subject !== own && names(bare, own) !== undefined
      )
        return false;
      return ofColumn(row ? part.text : `${part.text} ${around.lead ?? ""}`, proof.record);
    });
    if (!fits.length) return false;
    const shown = fits
      .map(proof => (proof.record ? `${amountsOf(proof.record)}\n${proof.record.text}` : proof.text))
      .join("\n");
    if (!numbersIn(part.text, shown, "every")) return false;
    // The year of a copied sentence without one must stand in another copied sentence, and in no other way.
    const dated = (proof: Held): boolean => proof.years.length === 1 && proof.years[0] === at;
    if (
      at &&
      !fits.some(dated) &&
      !(held.some(proof => !proof.record && dated(proof)) && held.every(proof => !proof.years.length || dated(proof)))
    )
      return false;
    if (
      month.length &&
      !fits.some(proof => proof.months.length) &&
      !held.some(proof => month.every(item => proof.months.includes(item)))
    )
      return false;
    fits.forEach(proof => used.add(proof));
  }
  return held.every(proof => !proof.record || used.has(proof));
}
