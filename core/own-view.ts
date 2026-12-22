/**
 * Whether a sentence of a researched note states a fact, or only the writer's own view: a labelled inference or assumption
 * ("（推論）…", "推測：…"), or what the research did not find ("沒有查到繁體中文來源"). No source could hold the second kind, so an
 * unconfirmed one keeps no card below the top trust level. A fact let through as a view would be a false promise to the reader, so
 * every clause must show by itself, as a whole, that it is one. A sentence with both, or with words that only hint at it, is `mixed`:
 * it counts as unconfirmed, but is not to be deleted as if it were a plain fact.
 */
import { linkSafeSentences } from "./number-coverage";

export type SentenceKind = "own" | "mixed" | "fact";

const LABEL = String.raw`(?:推論|推论|推測|推测|推斷|推断|假設|假设|假定|inference|inferred|assumption|assumed|our view)`;
/** "（推論）…", "讀法（推論）：…", "推論：…": the label stands first and covers what follows on its line. */
const LEADS = new RegExp(
  String.raw`^[\s>*_=-]*(?:[（(]\s*${LABEL}\s*[）)]|[^：:，,。；;（()）]{0,12}[（(]\s*${LABEL}\s*[）)]\s*[：:]|${LABEL}\s*[：:])`,
  "i"
);
/** "…（推論）。" or "…（推論，未經查證）。": the label stands last and covers its own clause. */
const TRAILS = new RegExp(String.raw`[（(]\s*${LABEL}(?:[，,：:][^（()）]{0,40})?[）)][\s。.*_=]*$`, "i");
/** A clause that opens by saying it is an inference ("推測會…"); "推測性投資" and "推論統計" name a subject and do not. */
const OPENS =
  /^(?:因此|所以|故|但|而|並|并)?\s*(?:(?:我們|我们|筆者|笔者|本文)\s*(?:推論|推论|推測|推测|推斷|推断|假設|假设)|(?:推測|推测|推斷|推断)(?=會|会|可能|應|应|原因))/;

const SOUGHT =
  "(?:來源|来源|出處|出处|資料|资料|數字|数字|數據|数据|頁面|页面|網頁|网页|原文|來源句|来源句|連結|链接|圖片|图片|影片|视频|圖片或影片|图片或视频)";
/**
 * What the research itself did not get. The whole clause must fit: no subject but the research, and a source as its last word
 * ("沒有查到…來源"), so "沒有取得資料保護認證的公司會被罰款" and "國家圖書館資料不足" stay facts.
 */
const NOT_FOUND = new RegExp(
  [
    String.raw`^(?:也|且|並|并|但|仍|尚|還|还|而|目前|本次|這次|这次|此次|本文)*(?:沒有?|没有?|尚未|未能?|無法|无法)(?:查到|找到|查證|查证|核對過?|核对过?|打開|打开|開啟|开启|讀取|读取|取得)(?:[^的]{0,16}的?${SOUGHT})?$`,
    String.raw`^(?:但|其餘|其余|因此|這部分|这部分)*(?:現有|现有|可核對的|可核对的|已核對的|已核对的)(?:資料|资料)(?:仍|尚)?不足$`,
    String.raw`^[\w.\-]{0,24}\s*(?:PDF|網頁|网页|頁面|页面|來源頁?|来源页?)\s*(?:\d{3}\s*)?(?:目前|仍|都|皆)?(?:(?:無法|无法|沒有?|没有?|未能)(?:打開|打开|開啟|开启|讀取|读取|讀到|读到)|打不開|打不开|讀不到|读不到)$`,
    String.raw`^(?:also |but |and )*no (?:\w+ ){0,3}(?:source|page|figure)s? (?:was|were|could be) (?:found|opened|available)$`
  ].join("|"),
  "i"
);
/** A limit the note sets on itself; the whole clause again. */
const LIMIT =
  /^(?:以上|上述)(?:內容|内容|數字|数字|價格|价格)?(?:都|均|皆)?(?:只|僅|仅)(?:來自|来自).{0,12}(?:網站|网站|網頁|网页|來源|来源|頁面|页面|文章)$|^(?:也|且|並|并|但)?不是(?:權威|权威|官方)(?:標準|标准|資料|资料|數字|数字)$|^(?:也|且|並|并|但|因此|所以|這部分|这部分)*不下(?:定論|定论|結論|结论)$|^不能[當当]作已查[證证]$/;
/** Words that only look like a view: such a sentence is never passed, and never deleted as a plain fact either. */
const HINTS = new RegExp(
  String.raw`${LABEL}|(?:資料|资料)不足|(?:沒有?|没有?|未能?|無法|无法)(?:查到|找到|查證|查证|核對|核对|打開|打开|開啟|开启|讀取|读取|取得|判斷|判断|確認|确认)|不下(?:定論|定论|結論|结论)|\bnot (?:be )?(?:found|opened|verified)\b`,
  "i"
);

const clausesOf = (sentence: string): string[] =>
  sentence
    .replace(/\[\^[^\]\n]+\]|\[([^\]\n]*)\]\([^)\n]*\)|<[^>\n]*>/g, "$1")
    .split(/[，；;。！？!?、（()）]|,\s|\.\s|\.$/)
    .map(clause => clause.replace(/^[\s>*_=「」-]+|[\s*_=「」]+$/g, ""))
    .filter(Boolean);

/** What the research did not get about a subject it names; the clause must end with it, so "the ministry could not confirm the vaccine is safe" is none. */
const GAP =
  /(?:尚|仍|都|均|也)*(?:未|沒有?|没有?|無法|无法)(?:查到|讀到|读到|查得)$|沒有(?:任何)?(?:已核對|可核對|已查證|查到)的?(?:數字|資料|數據)$|没有(?:任何)?(?:已核对|可核对|已查证|查到)的?(?:数字|资料|数据)$|^(?:現有|现有)(?:已核對|已核对)?(?:資料|资料)(?:不足|(?:無法|无法)(?:判斷|判断|確認|确认))$|^no (?:[\w-]+ ){0,3}(?:figures?|data|numbers?|sources?|statistics|information)\b(?: [\w-]+){0,8} (?:was|were|could be) found$/i;
/** A clause that only asks: it states nothing. */
const ASKS = /^(?:至於|至于)?(?:哪|是否|which\b|whether\b)/i;
/** What a source would have given; "搜救隊未查到" and "No side effects were found" are findings of someone else. */
const DATA =
  /資料|资料|數據|数据|數字|数字|來源|来源|統計|统计|[量額额率數数價价值]|人口|規模|规模|比例|排名|\b(?:figures?|data|numbers?|sources?|statistics|information)\b/i;
/** A word that joins a fact to the gap inside one clause, or someone else who did the looking. */
const JOINS =
  /[是為为且而但因所以]|已經|已经|警方|政府|法院|官方|專家|专家|學者|学者|研究者|科學家|科学家|\b(?:police|court|experts?|scientists?|researchers|government)\b/i;
/**
 * A sentence that says only what the research did not get, in words {@link sentenceKind} does not know ("ICO 各年消費量未查到"). The program
 * cannot tell alone, so it counts only when the proofread says so too: every clause ends in words of not finding or only asks the open
 * question ("哪個較貼近實際，現有資料無法判斷"), and there is no figure but years.
 */
export function saysOnlyGap(sentence: string): boolean {
  // "歐盟、巴西…" lists names; it does not start another clause.
  const clauses = clausesOf(sentence.replaceAll("、", ""));
  const figures = clauses.join(" ").replace(/(?:19|20)\d\d(?:\s*[/／–-]\s*\d{2,4})?/g, "");
  const gap = (clause: string): boolean => GAP.test(clause) && DATA.test(clause) && !JOINS.test(clause);
  return clauses.some(gap) && clauses.every(clause => gap(clause) || ASKS.test(clause)) && !/\d/.test(figures);
}

/** "沒有查到 2025 年店租的資料": what the research did not find, named, so a page can show that it is there after all; the whole clause. */
const NAMED_GAP =
  /^(?:也|且|並|并|但|仍|尚|還|还|而|目前|本次|這次|这次|此次|本文)*(?:沒有?|没有?|未能?|尚未)(?:查到|找到|取得)(?!(?:已|可)?(?:核對|核对)?的?(?:資料|资料|數字|数字|數據|数据)$)[^的]{2,60}的?(?:資料|资料|數字|数字|數據|数据)$|^(?:also |but |and )?no (?:\w+ ){0,2}(?:data|figures?|numbers?|information) (?:on|for|about) .{3,} (?:was|were|could be) found$/i;
const gapClauses = (sentence: string): string[] => clausesOf(sentence.replaceAll("、", ""));
export const namesGap = (sentence: string): boolean => gapClauses(sentence).some(clause => NAMED_GAP.test(clause));
/** "沒有查到日本消費量已跌破 5,000 千袋的資料" says something about Japan while it says that nothing was found. */
const ASSERTS =
  /已|超過|超过|超越|跌破|成為|成为|停止|破產|破产|倒閉|倒闭|原因|導致|导致|\b(?:because|became|overtook|exceed\w*|fell|rose)\b/i;
/** Every clause of it names such a gap: nothing else is said beside it or inside it. */
export const onlyNamesGap = (sentence: string): boolean =>
  gapClauses(sentence).length > 0 &&
  gapClauses(sentence).every(clause => NAMED_GAP.test(clause) && !ASSERTS.test(clause)) &&
  !/\d/.test(sentence.replace(/(?:19|20)\d\d(?:\s*[/／–-]\s*\d{2,4})?|\d{1,2}\s*月/g, ""));

/** What kind of sentence `quote` is, read where it stands in `text` (a quote may leave out the label around it). */
export function sentenceKind(quote: string, text = ""): SentenceKind {
  const wanted = quote.trim();
  const line = text.split("\n").find(item => item.includes(wanted));
  if (line && LEADS.test(line)) return "own";
  const sentence = (line && linkSafeSentences(line).find(item => item.includes(wanted))) || wanted;
  if (LEADS.test(sentence)) return "own";
  const labelled = TRAILS.test(sentence);
  const clauses = clausesOf(labelled ? sentence.replace(TRAILS, "") : sentence);
  if (!clauses.length) return "fact";
  const own = clauses.map(
    (clause, at) =>
      OPENS.test(clause) || NOT_FOUND.test(clause) || LIMIT.test(clause) || (labelled && at === clauses.length - 1)
  );
  return own.every(Boolean) ? "own" : own.some(Boolean) || HINTS.test(sentence) ? "mixed" : "fact";
}

/** A sentence labelled as an inference, not as an assumption. */
export const inferred = (sentence: string): boolean =>
  /[（(]\s*(?:推論|推论|推測|推测|推斷|推断|inference|inferred)|^\s*(?:推論|推论|推測|推测|推斷|推断)/i.test(
    sentence
  ) && !/假設|假设|假定|assum/i.test(sentence);
