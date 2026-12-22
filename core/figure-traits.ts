/**
 * What the words beside a number say it is, for a few closed kinds: its part of the year, what it is compared with, whether it went up or
 * down, by or to that number, what is measured, where, and the prefix of its watts. One rule for all of them, on the page and in the note: when
 * the page says one of these beside the number, the note may not say another. They are few words in each language, so they are also
 * compared between a Chinese sentence and an English page.
 */

import { comparedIn } from "./figure-records";

/** Characters pages write in simplified and notes in traditional form (or as a variant), in pairs. */
const FORMS =
  "产產销銷额額价價总總数數资資车車电電动動业業东東区區县縣台臺进進务務费費国國机機贸貿场場发發线線门門湾灣广廣乡鄉镇鎮岛島龙龍华華长長兰蘭韩韓欧歐亚亞单單积積约約农農药藥盘盤饮飲馆館铁鐵运運货貨艺藝术術医醫师師员員岁歲龄齡间間软軟网網计計余餘占佔纯純净淨储儲设設识識级級层層项項类類组組团團队隊宽寬连連锁鎖钢鋼铜銅锂鋰轻輕轨軌桥橋楼樓环環节節绿綠红紅蓝藍黄黃减減涨漲较較达達为為后後润潤营營卖賣库庫赢贏盈盈罗羅荷荷来來与與购購买買测測试試验驗写寫会會议議报報纸紙图圖书書钟鐘针針";
const TRADITIONAL = new Map([...FORMS].flatMap((char, at, all) => (at % 2 ? [] : [[char, all[at + 1]] as const])));
/** `text` with those characters in one form. */
export const oneForm = (text: string): string =>
  text.normalize("NFKC").replace(/\p{Script=Han}/gu, char => TRADITIONAL.get(char) ?? char);

type Kind = readonly (readonly [string, RegExp])[];

/** A part of a year; "year" ends the part named before it. */
const PERIODS: Kind = [
  ["q1", /第一季|首季|\bq1\b|1q(?!\d)|\bfirst[ -]quarter/gi],
  ["q2", /第二季|\bq2\b|2q(?!\d)|\bsecond[ -]quarter/gi],
  ["q3", /第三季|\bq3\b|3q(?!\d)|\bthird[ -]quarter/gi],
  ["q4", /第四季|末季|\bq4\b|4q(?!\d)|\bfourth[ -]quarter|\bfinal quarter/gi],
  ["h1", /上半年|\bh1\b|1h(?!\d)|\bfirst[ -]half/gi],
  ["h2", /下半年|\bh2\b|2h(?!\d)|\bsecond[ -]half/gi],
  ["9m", /前三季|\bfirst (?:nine months|three quarters)|\bnine months/gi],
  ["spring", /春季|\b(?:in|during|of) (?:the )?spring\b/gi],
  ["summer", /夏季|\b(?:in|during|of) (?:the )?summer\b/gi],
  ["autumn", /秋季|\b(?:in|during|of) (?:the )?(?:autumn|fall)\b/gi],
  ["winter", /冬季|\b(?:in|during|of) (?:the )?winter\b/gi],
  ["year", /全年|(?:19|20)\d\d\s*年(?!\s*(?:第|q|上半|下半|前三|首季|末季|[春夏秋冬]季))|\bfull[ -]year|\bwhole year/gi]
];
export const namesPeriod = (text: string): boolean =>
  PERIODS.some(([id, words]) => id !== "year" && oneForm(text).search(words) >= 0);
const BASES: Kind = [
  [
    "year",
    /年[增減]|年成長|年增長|同比|去年同期|較[去前]年|比[去前]年|較前一年|比前一年|\byear[ -](?:on|over)[ -]year|\byoy\b|\by\/y\b|\ba year (?:earlier|ago)|\blast year/gi
  ],
  ["quarter", /季[增減]|季成長|環比|上一?季|前一季|\bquarter[ -](?:on|over)[ -]quarter|\bqoq\b|\bprevious quarter/gi],
  ["month", /月[增減]|月成長|上個?月|前一個?月|\bmonth[ -](?:on|over)[ -]month|\bmom\b|\bprevious month/gi]
];
const DIRECTIONS: Kind = [
  [
    "up",
    /(?<!新)增|成長|上升|升[至到為]|攀升|回升|上漲|漲|提高|上調|擴大|\b(?:rise[sn]?|rose|rising|gr[eo]w[sn]?|growth|growing|increas\w+|climb\w*|gain\w*|jump\w*|surg\w+|soar\w*|rais\w+|expand\w*|(?<!made )up)\b/gi
  ],
  [
    "down",
    /減|下降|降[至到為低]|下滑|滑落|下跌|跌|衰退|萎縮|縮減|下修|下調|調降|裁員|\b(?:fall(?:s|en|ing)?|fell|declin\w+|decreas\w+|drop\w*|shr[aiu]nk\w*|slip\w*|slid\w*|plung\w*|plummet\w*|cut(?:s|ting)?|reduc\w+|down)\b/gi
  ]
];
const MEASURES: Kind = [
  ["revenue", /營收|營業額|銷售額|收入|\brevenues?\b|\bturnover\b|\bsales\b/gi],
  ["sales", /銷量|銷售|賣|售出|掛牌|領牌|\bsold\b|\bsales\b|\bsells?\b|\bship(?:ped|ments?)\b|\bregistrations?\b/gi],
  ["profit", /淨利|獲利|盈餘|利潤|\bprofits?\b|\bnet income\b|\bearnings\b/gi],
  ["gross", /毛利|\bgross margin/gi],
  ["operating", /營業利益|\boperating (?:margin|profit|income)/gi],
  ["research", /研發|\br&d\b|\bresearch\b/gi],
  ["capital", /資本支出|\bcapital (?:spending|expenditure)|\bcapex\b/gi],
  ["cost", /成本|費用|支出|\bcosts?\b|\bexpens\w+|\bspen[dt]\w*/gi],
  ["price", /價|租金|月租|店租|\bprices?\b|\bpriced\b|\bfares?\b|\brents?\b|\bcosts?\b/gi],
  ["export", /出口|外銷|\bexport\w*/gi],
  ["import", /進口|\bimport(?!an)\w*/gi],
  ["domestic", /內銷|國內|\bdomestic\b/gi],
  ["output", /產量|生產|年產|產茶|\bproduc(?:tion|ed|es|ing)\b|\boutput\b|\bcrop\b|\bharvest\w*/gi],
  ["use", /消費|用量|喝|\bconsum(?:ption|ed|es|ing|e)\b|\bdemand\b|\bus(?:e|ed|age)\b/gi],
  ["stock", /庫存|\bstocks?\b|\binventor\w+/gi],
  ["staff", /員工|人員|\bstaff\b|\bemployees?\b|\bworkforce\b/gi],
  ["trips", /運量|人次|旅客|載客|\btrips?\b|\bpassengers?\b|\bridership\b/gi],
  ["area", /面積|\barea\b/gi],
  ["share", /佔|\bshares?\b|\baccount(?:s|ed)? for\b|\bmade up\b/gi]
];
const PLACES: Kind = [
  ["world", /(?<!佔)全球|世界|\bglobal(?:ly)?\b|\bworld(?:wide)?\b/gi],
  ["china", /中國|\bchin(?:a|ese)\b/gi],
  ["taiwan", /臺灣|(?<!佔)全臺|\btaiwan(?:ese)?\b/gi],
  ["japan", /日本|\bjapan(?:ese)?\b/gi],
  [
    "us",
    /美國|\bunited states\b|\bamerican?\b|\bu\.s\.(?!\$)|\bus(?=\s+(?:consumption|demand|imports|exports|production|sales|market))/gi
  ],
  ["eu", /歐盟|歐洲|\beuropean union\b|\beurope(?:an)?\b|\beu\b/gi],
  ["korea", /韓國|南韓|\bkorean?\b/gi],
  ["india", /印度(?!尼)|\bindian?\b/gi],
  ["indonesia", /印尼|印度尼西亞|\bindonesian?\b/gi],
  ["vietnam", /越南|\bvietnam(?:ese)?\b/gi],
  ["thailand", /泰國|\bthai(?:land)?\b/gi],
  ["brazil", /巴西|\bbrazil(?:ian)?\b/gi],
  ["colombia", /哥倫比亞|\bcolombian?\b/gi],
  ["ethiopia", /衣索比亞|埃塞俄比亞|\bethiopian?\b/gi],
  ["mexico", /墨西哥|\bmexic(?:o|an)\b/gi],
  ["canada", /加拿大|\bcanad(?:a|ian)\b/gi],
  ["australia", /澳洲|澳大利亞|\baustralian?\b/gi],
  ["germany", /德國|\bgerman(?:y)?\b/gi],
  ["france", /法國|\bfrance\b|\bfrench\b/gi],
  ["uk", /英國|\bunited kingdom\b|\bbrit(?:ain|ish)\b|\buk\b/gi],
  ["russia", /俄羅斯|\brussian?\b/gi],
  ["seasia", /東南亞|\bsoutheast asia/gi],
  ...[..."臺北新北桃園臺中臺南高雄基隆新竹苗栗彰化南投雲林嘉義屏東宜蘭花蓮臺東澎湖金門".matchAll(/../gu)].map(
    ([city]) => [city, new RegExp(city, "g")] as const
  )
];
const PREFIXES: [string, string, string][] = [
  ["9", "吉瓦|十億瓦|\\b[Gg]igawatt", "GW"],
  ["6", "兆瓦|百萬瓦|\\b[Mm]egawatt", "MW"],
  ["3", "千瓦|瓩|\\b[Kk]ilowatt", "[kK]W"],
  ["12", "太瓦|\\b[Tt]erawatt", "TW"]
];
/** Watts, and watt-hours apart from them: how much one of them is. */
const WATTS: Kind = PREFIXES.flatMap(([id, words, short]) => {
  const unit = `(?:${words}|(?<![A-Za-z])${short})`;
  const hours = String.raw`s?(?:\s*[-·]?\s*(?:[Hh]ours?|hrs?\b|h\b|小?時))`;
  return [
    [`${id}h`, new RegExp(unit + hours, "g")],
    [id, new RegExp(`${unit}(?!${hours})`, "g")]
  ] as const;
});

const STOP = /[，；;。、|\n]|,(?!\d)|\b(?:and|while|whereas|but)\b/gi;
const found = (text: string, kind: Kind): { id: string; at: number }[] =>
  kind
    .flatMap(([id, words]) => [...text.matchAll(words)].map(match => ({ id, at: match.index + match[0].length })))
    .sort((a, b) => a.at - b.at);
const nearest = (before: string, after: string, kind: Kind): string | undefined =>
  found(before, kind).at(-1)?.id ?? found(after, kind)[0]?.id;

interface Traits {
  period?: string;
  base?: string;
  way?: string;
  move?: "by" | "to";
  watts?: string;
  under: boolean;
  /** The year it is compared with. */
  against?: string;
  measures: Set<string>;
  places: Set<string>;
}

const HEDGE = String.raw`(?:約|大約|近|了|\b(?:about|around|nearly|almost|some|a|an|a record|the equivalent of)\b|新臺幣|[A-Za-z]{2,3}\$?(?=\s*[\d$€£¥])|[$€£¥]|\s)*$`;
const TO = new RegExp(String.raw`(?:[至到為達成]|\bto|\breach(?:ed|es|ing)?)` + HEDGE, "i");
const BY = new RegExp(
  String.raw`(?:\bby|[增減升降跌漲長少加滑退縮]|裁員|\b(?:rose|fell|grew|dropped|declined|gained|slipped|cut|up|down|increased|decreased))` +
    HEDGE,
  "i"
);
/** 成長幅度達94.4%: the size of a change, not what it came to; 衰退達37.62% may be read either way. */
const SIZE_OF =
  /(?:增|減|成長|增長|長|升|降|跌|漲|滑|退|縮)(?:幅度?|率)(?:更|高|則|已|也)*(?:達到?|為|是|至)?\s*(?:約|近|\s)*$/;
const EITHER = /(?:衰退|減少|增加|成長|增長|下滑|下跌|萎縮)(?:更|高|已)*達\s*(?:約|近|\s)*$/;
const UNDER = /(?:不到|未達|沒有達到|沒達到|低於|少於|不足|\b(?:less than|under|below|fewer than))[^\d]{0,6}$/i;

/** What `text` says of the number that stands from `start` to `end` in it. */
function traitsOf(text: string, start: number, end: number): Traits {
  const [before, after] = [text.slice(0, start), text.slice(end)];
  const cut = [...before.matchAll(STOP)].at(-1);
  const left = cut ? before.slice(cut.index + cut[0].length) : before;
  const right = after.slice(0, after.search(STOP) < 0 ? undefined : after.search(STOP));
  const period = nearest(left, right, PERIODS) ?? nearest(before, after, PERIODS);
  const way = nearest(left, right, DIRECTIONS);
  // 較2030年衰退21.4%, "grew 8.3% compared with 2030"; "Compared with 2030, it grew 8.3%" when no number stands between.
  const lead = before.slice([...before.replace(/(?:19|20)\d\d/g, "    ").matchAll(/\d/g)].at(-1)?.index ?? 0);
  const against = comparedIn(left).at(-1) ?? comparedIn(right)[0] ?? comparedIn(lead).at(-1);
  // A piece that does not say it goes on from the one before it.
  const within = (kind: Kind): Set<string> => {
    const own = found(`${left} ${right}`, kind).map(item => item.id);
    const last = found(before, kind).at(-1)?.id;
    return new Set(own.length ? own : last ? [last] : []);
  };
  return {
    ...(period && period !== "year" ? { period } : {}),
    base: nearest(left, right, BASES),
    way,
    ...(!way || (EITHER.test(left) && !/[佔率]|\bshare\b/i.test(left) && /^\s*%/.test(right))
      ? {}
      : SIZE_OF.test(left)
        ? { move: "by" as const }
        : TO.test(left)
          ? { move: "to" as const }
          : BY.test(left)
            ? { move: "by" as const }
            : {}),
    watts: found(right, WATTS)[0]?.id ?? found(before, WATTS).at(-1)?.id,
    under: UNDER.test(left),
    ...(against ? { against } : {}),
    measures: within(MEASURES),
    places: within(PLACES)
  };
}

const apart = (page: ReadonlySet<string>, note: ReadonlySet<string>): boolean =>
  page.size > 0 && note.size > 0 && ![...note].some(id => page.has(id));
/** Whether the page's words and the note's may be about the same number. `changes`: it stands in a column of changes. */
function alike(page: Traits, note: Traits, changes: boolean): boolean {
  if (page.period !== note.period || page.under !== note.under) return false;
  if (page.base && note.base ? page.base !== note.base : (page.base ?? note.base ?? "year") !== "year" && !!note.way)
    return false;
  if (page.against && note.against && page.against !== note.against) return false;
  if (page.way && note.way && page.way !== note.way) return false;
  if (page.move && note.move ? page.move !== note.move : note.move === "by" && !page.way && !changes) return false;
  // The size of a change is no share: 成長幅度達12.6% does not say 市占12.6%.
  if (page.move === "by" && !note.way && note.measures.has("share") && !page.measures.has("share")) return false;
  if (page.watts && note.watts && page.watts !== note.watts) return false;
  return !apart(page.measures, note.measures) && !apart(page.places, note.places);
}

const NUMBER = /\d[\d,]*(?:\.\d+)?/g;
/** The numbers of `text` with the few characters after each that may scale it. */
const numbersOf = (text: string): { start: number; end: number; text: string }[] =>
  [...text.matchAll(NUMBER)].map(match => {
    const end = match.index + match[0].length;
    return { start: match.index, end, text: match[0] + (/^[^\d，；;。、|\n]{0,14}/.exec(text.slice(end))?.[0] ?? "") };
  });

/**
 * Whether each number of `sentence` between `from` and `to` that `proof` has too is said there to be the same thing. `same`: whether two
 * numbers, each with what follows it, are one amount. `value`: the only number of `proof` that counts (a record's).
 */
export function agrees(
  sentence: string,
  [from, to]: readonly [number, number],
  proof: string,
  same: (said: string, held: string) => boolean,
  { value, changes = false }: { value?: string; changes?: boolean } = {}
): boolean {
  const [note, page] = [oneForm(sentence), oneForm(proof)];
  const wanted = value?.replace(/[^\d.,]/g, "");
  const held = numbersOf(page).filter(number => wanted === undefined || number.text.startsWith(wanted));
  return numbersOf(note)
    .filter(number => number.start >= from && number.end <= to)
    .every(number => {
      const places = held.filter(other => same(number.text, other.text));
      return (
        !places.length ||
        places.some(other =>
          alike(traitsOf(page, other.start, other.end), traitsOf(note, number.start, number.end), changes)
        )
      );
    });
}
