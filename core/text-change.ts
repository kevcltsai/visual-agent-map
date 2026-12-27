import { amountsIn } from "./evidence-tokens";
import { wordsUnits, type WordsUnit } from "./user-words";

/** The two parts of a card a proofread holds against the pages. */
export interface CardText {
  summary: string;
  detail: string;
}
/**
 * What somebody did to a checked text, told by the program:
 *  wording   nothing that is stated changed: spaces, marks, the order of the sentences, a sentence taken out, or other words in one that
 *            states no number. A Chinese name without title marks (台北 for 台中) looks like any other word: that one is not seen
 *  sentence  other words in a sentence that keeps its numbers, one that lost or got a name, or a limit (only, except) taken out or put in:
 *            whether it still says the same, no program can tell
 *  content   a number (in digits or in words), a name or a web address is another one or stands elsewhere in its sentence, a sentence was
 *            added or is another one, a "not" came or went, or a word turned round (more for less)
 */
export type TextChange = "wording" | "sentence" | "content";

const NOT = /不|沒|没|無|无|未|非|\b(?:no|not|never|none|without|cannot)\b|n't/gi;
/** Names a program can see: words in Latin letters with a capital, and what stands in title marks. */
const NAME = /\b[A-Z][\w-]*|[「『《“][^」』》”]+[」』》”]/g;
const ADDRESS = /https?:\/\/[^\s<>）)\]]+/g;
/** A longer change makes it another sentence. */
const CHANGED_SHARE = 0.4;

/** Words that say where a sentence holds: 只適用台北. */
const LIMIT =
  /只|僅|仅|除了|除非|如果|假如|但|不過|不过|可是|\b(?:only|just|except|unless|if|but|however|although|though)\b/gi;
const NO_LIMIT = /不只|不僅|不仅|不但/g;

/** Words that only hold one of these signs. */
const NO_NOT = /不過|不过|不僅|不仅|不但|不只|非常|無論|无论|未來|未来|沒錯|没错/g;

/** Numbers written in words, but not the 一 of 一樣 or the 十 of 十分. */
const NUMBER_WORD =
  /[零〇一二兩两三四五六七八九十百千萬万億亿半倍]+|\b(?:one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|twenty|thirty|forty|fifty|hundred|thousand|million|billion|half|twice|double|triple|third|quarter)s?\b/gi;
const NO_NUMBER =
  /一(?:樣|样|起|定|般|直|些|點|点|旦|切|致|向|再|邊|边|方面|下)|(?:統|统|唯|第|逐|進|进|萬|万|單|单)一|十分|千萬|千万|萬一|万一|多半|半途|百分|\bone(?= (?:of|can|should|may|must|has|is)\b)|\b(?:this|that|no|any|every|some|which|each) one\b/gi;
/** Words that say more, later or for, and those that say the opposite: one for the other turns the sentence round, one for its like does not. */
const ONE_WAY =
  /提高|提升|增加|增長|增长|上升|上漲|上涨|成長|成长|擴大|扩大|高於|高于|多於|多于|超過|超过|以上|以後|以后|之後|之后|最多|最高|最大|支持|贊成|赞成|容易|便宜|較高|较高|較多|较多|\b(?:more|higher|increas\w*|ris(?:es|ing|en)|rose|above|after|over|most|best|up|for)\b/gi;
const OTHER_WAY =
  /降低|減少|减少|下降|下跌|衰退|縮小|缩小|低於|低于|少於|少于|不足|以下|以前|之前|最少|至少|最低|最小|反對|反对|困難|困难|昂貴|昂贵|較低|较低|較少|较少|\b(?:less|fewer|lower|decreas\w*|fall(?:s|ing|en)?|fell|below|before|under|least|worst|down|against)\b/gi;

const found = (text: string, pattern: RegExp): string[] => text.match(pattern) ?? [];
const nots = ({ raw }: WordsUnit): string => found(raw.replace(NO_NOT, ""), NOT).sort().join("\n");
const limits = ({ raw }: WordsUnit): number => found(raw.replace(NO_LIMIT, ""), LIMIT).length;
const numberWords = ({ raw }: WordsUnit): string[] => found(raw.replace(NO_NUMBER, "").toLowerCase(), NUMBER_WORD);
/** The amounts in their order, for two of them can change places. */
const amounts = (unit: WordsUnit): string => [...amountsIn(unit.raw), "|", ...numberWords(unit)].join(" ");
const turns = ({ raw }: WordsUnit): string => `${found(raw, ONE_WAY).length}|${found(raw, OTHER_WAY).length}`;
/** 一次 and 一個 count nothing worth a check of its own. */
const states = (unit: WordsUnit): boolean =>
  amountsIn(unit.raw).length > 0 || numberWords(unit).some(word => !/^(?:一|ones?)$/.test(word));

/** How many letters have to change to make `b` of `a`; `most` + 1 when it is more than that. */
function lettersChanged(a: string, b: string, most: number): number {
  if (Math.abs(a.length - b.length) > most) return most + 1;
  let row = Array.from({ length: b.length + 1 }, (_, at) => at);
  for (let i = 1; i <= a.length; i++) {
    const next = [i];
    for (let j = 1; j <= b.length; j++)
      next.push(Math.min(row[j] + 1, next[j - 1] + 1, row[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1)));
    if (Math.min(...next) > most) return most + 1;
    row = next;
  }
  return row[b.length];
}

/** A name that is written another way: a letter or two of a longer one, or its capitals. */
const sameName = (a: string, b: string): boolean =>
  lettersChanged(a.toLowerCase(), b.toLowerCase(), Math.floor(Math.max(a.length, b.length) / 5)) <=
  Math.floor(Math.max(a.length, b.length) / 5);

function nameChange(was: WordsUnit, now: WordsUnit): TextChange {
  // The capital of an English sentence's first word names nothing.
  const names = ({ raw }: WordsUnit): string[] => found(raw.replace(/^\W*[A-Z][a-z]*(?= [a-z])/, ""), NAME);
  const [a, b] = [names(was), names(now)];
  if (a.length === b.length) return a.every((name, at) => sameName(name, b[at])) ? "wording" : "content";
  return "sentence";
}

/** What is in `a` and not in `b`, one for one. */
function without(a: readonly WordsUnit[], b: readonly WordsUnit[]): WordsUnit[] {
  const left = new Map<string, number>();
  for (const { code } of b) left.set(code, (left.get(code) ?? 0) + 1);
  return a.filter(({ code }) => {
    const count = left.get(code) ?? 0;
    left.set(code, count - 1);
    return count <= 0;
  });
}

function sentenceChange(was: WordsUnit, now: WordsUnit): TextChange {
  if (was.kind !== now.kind || was.kind === "block") return "content";
  if (amounts(was) !== amounts(now) || nots(was) !== nots(now) || turns(was) !== turns(now)) return "content";
  const names = nameChange(was, now);
  return names === "wording" && (states(now) || limits(was) !== limits(now)) ? "sentence" : names;
}

/** What was done to `was`; both texts as the card reads them. */
export function textChange(was: CardText, now: CardText): TextChange {
  const [before, after] = [was, now].map(text => [...wordsUnits(text.summary), ...wordsUnits(text.detail)]);
  const known = new Set(`${was.summary}\n${was.detail}`.match(ADDRESS) ?? []);
  if ((`${now.summary}\n${now.detail}`.match(ADDRESS) ?? []).some(address => !known.has(address))) return "content";
  const gone = without(before, after);
  let change: TextChange = "wording";
  for (const unit of without(after, before)) {
    let nearest: { at: number; letters: number } | undefined;
    gone.forEach((old, at) => {
      const most = Math.floor(Math.max(old.words.length, unit.words.length) * CHANGED_SHARE);
      const letters = lettersChanged(old.words, unit.words, Math.min(most, (nearest?.letters ?? Infinity) - 1));
      if (letters <= most && letters < (nearest?.letters ?? Infinity)) nearest = { at, letters };
    });
    if (!nearest) return "content";
    const one = sentenceChange(gone[nearest.at], unit);
    gone.splice(nearest.at, 1);
    if (one === "content") return one;
    if (one === "sentence") change = one;
  }
  // What is left was taken out; without a limit the rest says more than was checked.
  return gone.some(unit => limits(unit)) ? "sentence" : change;
}
