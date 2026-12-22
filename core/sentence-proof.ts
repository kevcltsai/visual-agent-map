/**
 * Whether page sentences the proofread copied carry every figure of a note's sentence. The program cannot judge the words, so it is strict
 * with what it can compare: each amount, percent, year, date, count, rank, multiple, sign, currency and unit of the sentence must stand
 * in the copied sentences themselves, not somewhere else on the page, and the two may not say opposite directions. A figure it cannot
 * place counts as not carried: the sentence is then named open, which is the cheaper mistake.
 */
import { holds, pageAmountsOf, spelled, type Written } from "./source-number-check";
import { sourceNumbers } from "./number-coverage";

/** Links, footnote marks and addresses: a digit in one is no figure of the text. */
export const CITE = /\[\^[^\]\n]+\]|\[[^\]\n]*\]\([^)\n]*\)|<a\b[^>\n]*>|https?:\/\/[^\s<>)\]"']+/g;
const NUMBER = String.raw`(?<![\d.,])\d{1,3}(?:,\d{3})+(?:\.\d+)?|(?<![\d.,])\d+(?:\.\d+)?`;
const PERCENT = new RegExp(
  // "in 2030 to 91.3%": the year is no share.
  String.raw`(?!(?:19|20)\d\d\s*(?:to|and|[至到])\s*\d)(${NUMBER})(?:\s*(?:%|percent|per cent)?\s*(?:[-–—~～至到]|to|and)\s*(${NUMBER}))?\s*(?:%|percent\b|per cent\b|pct\b)`,
  "gi"
);
/** A whole number that no unit, percent sign or decimals follow. */
const PLAIN =
  /(?<![\d.,])\d+(?![\d%]|[.,]\d|\s*(?:[%萬万億亿兆千百十]|(?:thousand|million|billion|trillion|percent|per cent)\b))/gi;
const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
const MONTH =
  /\b(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)(?:uary|ruary|ch|il|e|y|ust|tember|t|ober|ember)?\b/gi;
const WORDS =
  "one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen twenty".split(
    " "
  );
const TENS = "twenty thirty forty fifty sixty seventy eighty ninety".split(" ");
const RANKS =
  "first second third fourth fifth sixth seventh eighth ninth tenth eleventh twelfth thirteenth fourteenth fifteenth sixteenth seventeenth eighteenth nineteenth twentieth".split(
    " "
  );
const HAN = "一二三四五六七八九十";
/** 三層, 兩家: a small count in Chinese; 一 is left out, being mostly grammar (一個). */
const COUNT =
  /([二兩两三四五六七八九十])(?=\s*(?:個|个|家|座|層|层|大|種|种|項|项|次|天|週|周|年|月|位|人|間|间|款|條|条|名|所|處|处|台|張|张|本|件|杯|袋|隻|只|國|国|成|劑|剂|艘|輛|辆|部|棟|栋|頭|头|匹|株|棵|顆|颗|盒|瓶|篇|首|場|场|屆|届|代|度|期|隊|队|架|枚|份|支|組|组|戶|户|對|对|歲|岁|季|章|步))/g;
const isYear = (value: number): boolean => value >= 1000 && value < 2100;

const PARTS: [RegExp, string][] = [
  [/([一二兩两三四五六七八九十])分之([一二兩两三四五六七八九十])/g, "zh"],
  [/\b(one|two|three|a)[\s-](thirds?|quarters?|fifths?|tenths?|sixths?|eighths?)\b/gi, "en"]
];
const han = (char: string): number => (/[兩两]/.test(char) ? 2 : HAN.indexOf(char) + 1);
const PART_NAMES: Record<string, number> = { third: 3, quarter: 4, fifth: 5, sixth: 6, eighth: 8, tenth: 10 };

/** The text with one way of writing each figure: 1/3, 2倍, 第2, 50%. */
export function plain(text: string): string {
  // A full-width comma ends a clause; as a plain one it would belong to the number after it ("2024 年，10.49%").
  let out = text.replace(CITE, " ").replace(/，/g, "， ").normalize("NFKC").replace(/[−﹣]/g, "-");
  for (const [pattern, kind] of PARTS)
    out = out.replace(pattern, (_all, a: string, b: string) =>
      kind === "zh"
        ? ` {${han(b)}/${han(a)}} `
        : ` {${a.toLowerCase() === "a" ? 1 : WORDS.indexOf(a.toLowerCase()) + 1}/${PART_NAMES[b.toLowerCase().replace(/s$/, "")]}} `
    );
  out = out
    .replace(
      /千分之\s*([一二兩两三四五六七八九十]|\d+(?:\.\d+)?)/g,
      (_all, n: string) => ` {${/\d/.test(n) ? n : han(n)}/1000} `
    )
    // 兩成 is 20%, 兩成五 is 25%.
    .replace(
      /([一二兩两三四五六七八九]|(?<![\d.])[1-9])\s*成(五)?(?![長长為为本立功分員员果就熟交份績绩])/g,
      (_all, n: string, five?: string) => ` ${/\d/.test(n) ? n : han(n)}${five ? 5 : 0}% `
    )
    // 3/4 of something; 3/4/2019 and 2026/27 are dates.
    .replace(/(?<![\d/.])([1-9])\s*\/\s*([2-9]|10)(?![\d/])/g, (all, a: string, b: string) =>
      Number(a) < Number(b) ? ` {${a}/${b}} ` : all
    )
    .replace(/\bhalf\b|\{1\/2\}/gi, " 50% ")
    .replace(
      new RegExp(`\\b(${TENS.join("|")})(?:[\\s-](one|two|three|four|five|six|seven|eight|nine))?\\b`, "gi"),
      (_all, tens: string, one?: string) =>
        String((TENS.indexOf(tens.toLowerCase()) + 2) * 10 + (one ? WORDS.indexOf(one.toLowerCase()) + 1 : 0))
    )
    .replace(
      /(?:增加|增長|增长|上漲|上涨|成長|成长|漲|涨)了?\s*一倍|翻(?:了一|了|一)?\s*倍|\b(?:doubl(?:ed?|ing)|twice|twofold)\b/gi,
      "漲 2倍 "
    )
    .replace(/\b(?:tripl(?:ed?|ing)|threefold)\b/gi, " 3倍 ")
    .replace(/\bquadrupl(?:ed?|ing)\b/gi, " 4倍 ")
    .replace(/([二兩两三四五六七八九十])\s*倍/g, (_all, n: string) => `${han(n)}倍`)
    .replace(/(\d+(?:\.\d+)?)[\s-]*(?:times|fold)\b/gi, "$1倍")
    .replace(/第\s*([一二三四五六七八九十])(?![一二三四五六七八九十百])/g, (_all, n: string) => `第${han(n)}`)
    .replace(/\b(\d+)(?:st|nd|rd|th)\b/gi, "第$1 ")
    .replace(/\b[a-z]+\b/gi, word => {
      const rank = RANKS.indexOf(word.toLowerCase());
      return rank >= 0 ? `第${rank + 1} ` : word;
    })
    .replace(/(\d)\s*(?:bn|b)\b/gi, "$1 billion")
    .replace(/([$€£¥]\s*[\d.,]*\d)\s*m\b/gi, "$1 million")
    .replace(/(\d)\s*(?:mn)\b/gi, "$1 million");
  return (
    spelled(out)
      // "USD 183.2 Billion" is 183.2 billion.
      .replace(/\b(?:thousand|million|billion|trillion)\b/gi, word => word.toLowerCase())
  );
}
const written = (text: string, scale = 1): Written => {
  const bare = text.replace(/,/g, "");
  return {
    amount: String(Number((Number(bare) * scale).toPrecision(12))),
    step: Number((scale / 10 ** (bare.split(".")[1]?.length ?? 0)).toPrecision(12))
  };
};
const percentsIn = (text: string): string[] =>
  [...text.matchAll(PERCENT)].flatMap(match => [match[1], match[2]].filter(Boolean));
/** Figures that are compared as they are written: 1/3 and 2倍, and the ranks. */
const MARKED = /\{[\d.]+\/\d+\}|\d+(?:\.\d+)?倍|第\s*\d+/g;
const markedIn = (text: string): string[] => [...text.matchAll(MARKED)].map(match => match[0].replace(/\s/g, ""));
/** Numbers below zero: a minus with no digit or letter before it (20-30 and 2026-27 are none), or 負. */
const below = (text: string): string[] =>
  [
    ...text.matchAll(
      /(?<![\d%\p{L})]\s?)-\s*[$€£¥]?\s*(\d[\d,]*(?:\.\d+)?)|(?<=[\p{Script=Han}])-(\d[\d,]*(?:\.\d+)?)|[負负]\s*(\d[\d,]*(?:\.\d+)?)|\b(?:minus|negative)\s+(\d[\d,]*(?:\.\d+)?)/giu
    )
  ].map(match => String(Number((match[1] ?? match[2] ?? match[3] ?? match[4]).replace(/,/g, ""))));

/** The months a text names: "May", 5月, 2026-05. A lone "may" or "mar" is a word. */
const monthsIn = (text: string): number[] => [
  ...[...text.matchAll(MONTH)]
    .filter(
      match =>
        /^[A-Z]/.test(match[0]) ||
        /\d\s*$/.test(text.slice(0, match.index)) ||
        /^\s*\d/.test(text.slice(match.index + match[0].length))
    )
    .map(match => MONTHS.indexOf(match[1].toLowerCase()) + 1),
  ...[...text.matchAll(/(?<!\d)(\d{1,2})\s*月/g)].map(match => Number(match[1])),
  ...[...text.matchAll(/(?:19|20)\d\d\s*[-/]\s*(\d{1,2})\s*[-/]\s*\d{1,2}/g)].map(match => Number(match[1]))
];
/** The months a sentence or page sentence names. */
export const monthsNamed = (text: string): number[] => [...new Set(monthsIn(plain(text)))];
/** "the largest", but not "the second-largest" (第2大). */
const LARGEST =
  /(?<!第\s*\d+\s*[- ]?)(?:最大|最多|最高|居首|首位|之冠|\b(?:largest|biggest|top|leading|maximum|max|highest|most)\b)/i;
/** Won the first place: 奪冠, 拿下冠軍, 冠軍仍由…拿下; not 奪冠失利, 丟掉冠軍, 緊追冠軍. */
const WON =
  /奪冠(?!失|未|無|不)|(?:蟬聯|奪得|奪下|拿下|摘下|獲得|贏得|成為|穩坐|坐穩)[^，。；\d]{0,20}冠軍|冠軍[^。；\d]{0,30}(?:拿下|奪得|奪下)|\b(?:won|took|kept|retained) (?:the )?(?:first place|title|championship)/i;
const LOST =
  /丟|失去|失利|失守|緊追|挑戰|落後|輸|不敵|無緣|讓出|未能|沒有?|未(?=蟬|奪|拿)|前任|力拚|目標|有望|可望|\b(?:lost|not|never|nearly|almost)\b/i;
/** The words after "only behind": who leads is another. */
const BEHIND =
  /(?:僅|仅)?次於[^，。；]*|(?:僅|仅)次于[^，。；]*|\b(?:second only to|behind|trail\w*|next to)\b[^,.;]*/gi;
/** Whether a text says that something is first. */
function isFirst(text: string): boolean {
  const own = text.replace(BEHIND, " ");
  const form = own
    .replace(/蝉/g, "蟬")
    .replace(/联/g, "聯")
    .replace(/夺/g, "奪")
    .replace(/军/g, "軍")
    .replace(/获/g, "獲")
    .replace(/赢/g, "贏");
  return LARGEST.test(own) || form.split(/[。；]/).some(sentence => WON.test(sentence) && !LOST.test(sentence));
}
const parts = (text: string): number[] =>
  [...text.matchAll(/\{([\d.]+)\/(\d+)\}/g)].map(match => (Number(match[1]) / Number(match[2])) * 100);

/** Currencies and units: a kind the sentence names must be named in what was copied. */
const UNITS: RegExp[] = [
  /美元|美金|(?<![A-Z])US\$|\bUSD\b|(?<![A-Z\p{L}])\$|\bdollars?\b/iu,
  /歐元|欧元|€|\bEUR\b|\beuros?\b/i,
  /日圓|日元|日幣|日币|円|\bJPY\b|\byen\b/i,
  /英鎊|英镑|£|\bGBP\b|\bpounds? sterling\b/i,
  /台幣|臺幣|新臺幣|台币|NT\$|\bTWD\b/i,
  /人民幣|人民币|\bCNY\b|\bRMB\b|\byuan\b/i,
  /韓元|韩元|₩|\bKRW\b/i,
  /港元|港幣|港币|HK\$|\bHKD\b/i,
  /澳門元|澳门元|葡幣|\bMOP\b/i,
  /澳元|澳幣|澳币|A\$|\bAUD\b/i,
  /加元|加幣|加币|C\$|\bCAD\b/i,
  /盧比|卢比|₹|\bINR\b|\brupees?\b/i,
  /泰銖|泰铢|฿|\bTHB\b|\bbaht\b/i,
  /瑞士法郎|\bCHF\b|\bfrancs?\b/i,
  /克朗|\bkron[aeo]r?\b|\b(?:SEK|NOK|DKK)\b/i,
  /盧布|卢布|\bRUB\b|\brou?bles?\b/i,
  /新加坡元|新幣|新币|S\$|\bSGD\b/i,
  /公畝|公亩/,
  /公擔|公担|\bquintals?\b/i,
  /台斤|臺斤/,
  /公尺|[\d萬万億亿千百]\s*米|\bmet(?:re|er)s?\b|\d\s*m\b|\(m\)/i,
  /公分|厘米|\bcentimet(?:re|er)s?\b|\bcm\b/i,
  /毫米|公釐|\bmillimet(?:re|er)s?\b|\bmm\b/i,
  /毫克|\bmilligrams?\b|mg\b/i,
  /公克|\d\s*克|(?<!kilo|milli)\bgrams?\b|\d\s*g\b/i,
  /毫升|\bmillilit(?:re|er)s?\b|ml\b/i,
  /公升|\d\s*升|\blit(?:re|er)s?\b/i,
  /千瓦[時时]|\bkWh\b/i,
  /兆瓦[時时]|\bMWh\b/i,
  /攝氏|摄氏|°\s*C\b|celsius/i,
  /公元前|西元前|\bBCE?\b/,
  /平方公里|km²|\bkm2\b|square kilomet/i,
  /公頃|公顷|\bhectares?\b|\d\s*ha\b/i,
  /英畝|英亩|\bacres?\b/i,
  /坪/,
  /(?<!平方)公里|千米|(?<!square )\bkilomet(?:re|er)s?\b|\bkm\b(?!²)/i,
  /英里|\bmiles?\b/i,
  /英尺|英呎|\bfeet\b|\bfoot\b|\d\s*ft\b/i,
  /公斤|千克|(?<![a-z])kg\b|\bkilograms?\b|\bkilos?\b|-kg\b/i,
  /英磅|(?<!英)磅|\blbs?\b|\bpounds?\b(?! sterling)/i,
  /公噸|公吨|\bmetric tons?\b|\btonnes?\b|噸|吨|\btons?\b/i,
  /百分點|百分点|percentage points?|\bpp\b/i,
  /基點|基点|basis points?|\bbps\b/i,
  /華氏|华氏|°\s*F\b|fahrenheit/i,
  /\d\s*(?:個|个)\s*月|\d[\s-]*months?\b/i,
  /\d\s*(?:週|周)(?!年)|\d\s*(?:個|个)\s*(?:星期|禮拜|礼拜)|\d[\s-]*weeks?\b/i,
  /\d\s*天|\d[\s-]*days?\b/i,
  /\d\s*(?:小時|小时|個鐘頭)|\d[\s-]*hours?\b/i,
  /\d\s*(?:分鐘|分钟)|\d[\s-]*min(?:ute)?s?\b/i,
  /(?<!\d)(?<!(?:19|20)\d\d\s?[/–-]\s?)\d{1,3}\s*年(?!代)|(?<!\d)\d{1,3}[\s-]*years?\b/i
];
/** 元 with no country, and what is not such 元: a page in dollars or euros says another amount. */
const PLAIN_YUAN = /(?<=[\d萬万億亿千百]\s*)元(?!人民|美)/;
const FOREIGN = UNITS.filter(unit =>
  ["USD", "€", "JPY", "£", "₩", "₹", "THB", "CHF", "RUB", "SGD", "NOK"].some(sign => unit.test(sign))
);
/** Two words that can't both be meant: the sentence says one, the copied text only the other. */
const OPPOSITES: [RegExp, RegExp][] = [
  [
    /增加|增至|升至|升到|調高|调高|增長|增长|成長|成长|上升|上漲|上涨|提高|攀升|調升|调升|上調|上调|漲|涨|[年季月][增]|\b(?:rise[sn]?|rose|rising|gr[eo]w[sn]?|growth|growing|increas\w+|climb\w*|gain\w*|jump\w*|surg\w+|soar\w*|higher|up)\b/i,
    /減少|减少|減至|减至|降至|降到|下降|下滑|下跌|降低|衰退|萎縮|萎缩|調降|调降|下修|下調|下调|跌|[年季月][減减]|\b(?:fall(?:s|en|ing)?|fell|declin\w+|decreas\w+|drop\w*|slip\w*|plung\w*|shr[aiu]nk\w*|los[et]\w*|lower|down)\b/i
  ],
  [
    /超過|超过|高於|高于|多於|多于|至少|以上|\b(?:more than|over|above|at least|exceed\w*)\b/i,
    /不到|低於|低于|少於|少于|不足|至多|以下|\b(?:less than|under|below|at most|fewer than)\b/i
  ],
  [/獲利|获利|盈利|淨利|净利|\bprofits?\b|\bearn\w*/i, /虧損|亏损|淨損|净亏|\bloss(?:es)?\b/i],
  [/上午|早上|\ba\.?m\b/i, /下午|晚上|\bp\.?m\b/i]
];

interface Figures {
  text: string;
  amounts: ReadonlySet<string>;
  percents: ReadonlySet<string>;
  plain: ReadonlySet<number>;
  marked: ReadonlySet<string>;
  below: ReadonlySet<string>;
  months: ReadonlySet<number>;
}

function figuresOf(quotes: readonly string[]): Figures {
  const text = quotes.map(plain).join("\n");
  const numbers = new Set([...text.replace(MARKED, " ").matchAll(PLAIN)].map(match => Number(match[0])));
  // 2026/27 and 2026-2027 are the same years.
  for (const match of text.matchAll(/(?<!\d)((?:19|20)\d\d)(?:\s*[/–-]\s*(\d{2})(?!\d))?/g)) {
    numbers.add(Number(match[1])).add(Number(match[1]) % 100);
    if (match[2]) numbers.add(Number(match[2])).add(Number(match[1].slice(0, 2) + match[2]));
  }
  const months = new Set(monthsIn(text));
  for (const month of months) numbers.add(month);
  for (const match of text.toLowerCase().matchAll(/[a-z]+/g))
    if (WORDS.includes(match[0])) numbers.add(WORDS.indexOf(match[0]) + 1);
  for (const match of text.matchAll(COUNT)) numbers.add(han(match[1]));
  // A page that calls it the largest ranks it first.
  const marked = new Set(markedIn(text));
  if (isFirst(text)) marked.add("第1");
  for (const rank of marked) if (rank.startsWith("第")) numbers.add(Number(rank.slice(1)));
  return {
    text,
    amounts: pageAmountsOf(text.replace(PERCENT, " ").replace(MARKED, " ")),
    percents: new Set([...percentsIn(text).map(number => written(number).amount), ...parts(text).map(String)]),
    plain: numbers,
    marked,
    below: new Set(below(text)),
    months
  };
}

const sameSide = (said: string, held: string): boolean =>
  OPPOSITES.every(([up, down]) => {
    const [a, b, c, d] = [up.test(said), down.test(said), up.test(held), down.test(held)];
    return !(a && !b && d && !c) && !(b && !a && c && !d);
  });

function carries(sentence: string, held: Figures, unitsIn = sentence): boolean {
  const text = plain(sentence);
  const percents = percentsIn(text);
  if (!percents.every(number => holds(held.percents, written(number)))) return false;
  // A third is 33% too.
  const part = (item: string): boolean =>
    item.startsWith("{") &&
    parts(item).every(value => [...held.percents].some(other => Math.abs(Number(other) - value) < 0.5));
  if (!markedIn(text).every(item => held.marked.has(item) || part(item))) return false;
  if (/最大|\b(?:largest|biggest)\b/i.test(text) && LARGEST.test(text) && !held.marked.has("第1")) return false;
  if (
    !monthsIn(text).every(
      month => held.months.has(month) || (held.plain.has(month) && /\d\s*[/.]\s*\d/.test(held.text))
    )
  )
    return false;
  const signed = below(text);
  const [up, down] = OPPOSITES[0];
  // "-6%" is "fell by 6%".
  if (!signed.every(number => held.below.has(number) || (down.test(held.text) && !up.test(held.text)))) return false;
  const rest = text.replace(PERCENT, " ").replace(MARKED, " ");
  const plains = [...rest.matchAll(PLAIN)].map(match => match[0]);
  // A page's -4.5% is not the note's 4.5%, unless the note says it went down.
  const all = [...percents, ...plains].map(number => String(Number(number.replace(/,/g, ""))));
  if (all.some(number => held.below.has(number) && !signed.includes(number)) && !down.test(text)) return false;
  const units = plain(unitsIn);
  if (UNITS.some(unit => unit.test(units) && !unit.test(held.text))) return false;
  if (
    PLAIN_YUAN.test(units) &&
    !/元|幣|币|NT\$|TWD|CNY|RMB|yuan/i.test(held.text) &&
    FOREIGN.some(unit => unit.test(held.text))
  )
    return false;
  if (!sameSide(text, held.text)) return false;
  return (
    plains.every(number => {
      const value = Number(number);
      return held.plain.has(value) || (!isYear(value) && holds(held.amounts, written(number)));
    }) &&
    [...rest.matchAll(COUNT)].every(match => held.plain.has(han(match[1]))) &&
    [...rest.toLowerCase().matchAll(/[a-z]+/g)].every(match => {
      const at = WORDS.indexOf(match[0]);
      return at < 1 || held.plain.has(at + 1);
    }) &&
    sourceNumbers(rest).every(number => held.plain.has(Number(number.amount)) || holds(held.amounts, number))
  );
}

/** The figures of a text that `sourceNumbers` leaves out or that are compared as written: years, small counts, ranks, multiples, parts. */
export function smallFigures(text: string): string[] {
  const made = plain(text);
  const rest = made.replace(MARKED, " ");
  return [
    ...markedIn(made),
    ...percentsIn(made).map(number => `${Number(number.replace(/,/g, ""))}%`),
    ...[...rest.toLowerCase().matchAll(/[a-z]+/g)]
      .map(match => WORDS.indexOf(match[0]) + 1)
      .filter(value => value > 1)
      .map(String),
    ...[...rest.matchAll(PLAIN)]
      .filter(
        match => !/[a-z_]/i.test(rest[match.index - 1] ?? "") && (Number(match[0]) <= 31 || isYear(Number(match[0])))
      )
      .map(match => String(Number(match[0]))),
    ...[...rest.matchAll(COUNT)].map(match => String(han(match[1])))
  ];
}

const SCALES: [RegExp, number][] = [
  [/兆|trillion/i, 1e12],
  [/十\s*[億亿]|billion|\bbn\b/i, 1e9],
  [/[億亿]/, 1e8],
  [/百\s*[萬万]|million|\bmn\b/i, 1e6],
  [/[萬万]/, 1e4],
  [/千(?!米|克)|thousand/i, 1e3]
];
/** A cell that is one bare number, a currency sign or a word aside. */
const BARE = new RegExp(String.raw`^[^\d%萬万億亿兆千]*(${NUMBER})[^\d%萬万億亿兆千a-z]*$`, "i");
const cellsOf = (row: string): string[] =>
  row
    .trim()
    .replace(/^[>\s]*\||\|\s*$/g, "")
    .split(/(?<!\\)\|/);

/** Whether `quotes` hold every figure of `line`: a sentence, or a table row whose units stand in `header`. */
export function carriesFigures(line: string, quotes: readonly string[], header?: string): boolean {
  const held = figuresOf(quotes);
  if (!line.trimStart().startsWith("|")) return carries(line, held);
  const heads = cellsOf(header ?? "");
  return cellsOf(line).every((cell, column) => {
    const head = heads[column] ?? "";
    const text = cell.replace(CITE, " ").normalize("NFKC").replace(/[−﹣]/g, "-").trim();
    const number = BARE.exec(text)?.[1];
    if (!number) return carries(cell, held);
    if (/排名|名次|\brank/i.test(head)) return held.marked.has(`第${Number(number)}`) || held.plain.has(Number(number));
    const percent = /[%％]|percent/i.test(head);
    const scale = percent ? undefined : SCALES.find(([unit]) => unit.test(head))?.[1];
    // A year named in the header belongs to the cell.
    const year = /(?<!\d)(?:19|20)\d\d(?!\d)/.exec(head)?.[0];
    if (year && !held.plain.has(Number(year))) return false;
    if (!percent && !scale) return carries(cell, held, `${head} ${cell}`);
    const bare = String(Number(number.replace(/,/g, "")));
    if (below(text).length ? !held.below.has(bare) : held.below.has(bare)) return false;
    if (UNITS.some(unit => unit.test(head) && !unit.test(held.text))) return false;
    return holds(percent ? held.percents : held.amounts, written(number, scale));
  });
}

/** The longest copied piece that still points at a sentence; a whole paragraph holds too many figures to prove one of them. */
export const QUOTE_MAX = 600;
/** A copied piece must be a sentence, not a name that stands on every page of the subject ("The tower") or a torn-out date ("down in 1930"). */
export const tellsSomething = (quote: string): boolean => {
  const text = quote.replace(/\s/g, "");
  // A short page sentence, whole: "It has 12 floors."
  if (/\d/.test(text) && /^[\p{Lu}\p{Script=Han}\d]/u.test(text) && /[.。!！?？]$/.test(text)) return true;
  return text.length >= (/\p{Script=Han}{2}/u.test(text) ? 10 : 20);
};
