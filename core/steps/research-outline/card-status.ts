import { sentencesOf } from "../../book-pipeline/prose-checks";
import { isPlaceholderTopicTitle } from "../../default-names";

/** The patterns are written in Traditional Chinese; a map may be in Simplified: each character with its other form. */
const SIMPLIFIED = new Map(
  "這这 張张 筆笔 記记 總总 覽览 標标 題题 還还 沒没 經经 義义 寫写 無无 內内 結结 論论 問问 僅仅 斷断 現现 暫暂 時时 體体 實实 質质 關关 確确 與与 補补 議议 餘余 討讨 據据 資资 況况 兩两 幾几 說说 證证"
    .split(" ")
    .map(pair => [pair[0], pair[1]] as const)
);
const zh = (source: string): RegExp =>
  new RegExp([...source].map(char => (SIMPLIFIED.has(char) ? `(?:${char}|${SIMPLIFIED.get(char)})` : char)).join(""));

/** Names the card or its note ("這張卡沒有年費" does too, so it counts only together with LACKS) … */
const SELF = zh("此卡|本卡|這張卡|這(份|篇)(筆記|摘要)|這份[^，。；]{0,4}總覽|未研究的卡");
/** … and says that its content is still missing. */
const LACKS = zh(
  "(尚未|還沒有?|未)(被|經過?)?研究|待補|(沒有|尚無)[^，。；]{0,8}(摘要|筆記|要點|子卡|內容|結論|研究問題|任何資料)((、|或|與)[^，。；]{1,8})?(可供?[^，。；]{0,6})?([，。；]|$)|只有(標題|一句)|僅能看出|(結論|內容)[^，。；]{0,2}無法(判斷|判定)"
);
/** The same with no subject: a whole clause that says only that. */
const BARE = zh(
  "^目前(還|仍|暫時)?(沒有|尚無)(任何|具體|實質|可[^，。；]{1,4}的)?(筆記|摘要|要點|子卡|內容)((、|或|與)[^，。；]{1,8})?(可供?[^，。；]{0,4})?[，。；]?$|^(沒有|尚無)子卡([、，。；]|$)|^目前只有標題[，。；]?$|^(目前)?(尚未|還沒)(定義|寫明|確定)要討論的(問題|主題|議題)[，。；]?$"
);
/** Other cards of the map, with LACKS; and the plain ways to say that some of them are still empty ("兩張子卡尚未補寫"). */
const OTHERS = zh("有一張卡|(其餘|其他)分支");
const EMPTY_CARDS = zh(
  "(子卡|張卡)(尚未|還沒有?|仍未|尚待|仍待|有待)(被|經過?)?(補寫|補充|填寫|填入|寫|寫入|補上|研究|展開)(內容)?([，。；或]|$)|(還|仍|尚|另)有[^，。；]{0,16}張空白?子?卡|(還|仍|尚)有(空白?子?卡|未完成的(子卡|卡片))([，。；]|$)|^目前只有[^，。；]{1,20}(面向|分支|子卡)有內容([，。；]|$)|分支[^，。；]{0,3}已有部分(說明|內容)([，。；]|$)"
);
/** "X, this card does not give it, look it up." */
const NOT_GIVEN = zh("(此卡|本卡|這張卡)(並|也)?(沒有|未)(提供|涉及|說明|列出)");
const LOOK_UP = zh("需要?(另外|另行)查證[。]?$");
/** Such a clause that starts with the card and names nothing: what it does not give is the clause before it. */
const NAMED_BEFORE = zh("^(此卡|本卡|這張卡)(並|也)?(沒有|未)(提供|涉及|說明|列出)[，；]?$");
const SELF_EN = /\bth(?:is|at) (?:card|note)\b/i;
const LACKS_EN =
  /\bnot (?:yet )?been researched\b|\b(?:is|still) (?:not (?:yet )?researched|unresearched)\b|\bhas no (?:content|notes?|summary|details?)\b/i;
const EMPTY_CARDS_EN =
  /\b(?:child |sub-?)cards? (?:is|are|have|has) (?:still |yet )?(?:not (?:yet )?(?:been )?(?:written|filled|researched)|empty|unwritten|unresearched)(?: yet)?[.,;]?$/i;
const BARE_EN =
  /^(?:there (?:is|are) |currently,? )?no (?:content|notes?|summary)(?: or [a-z]+)?(?: (?:is|are))?(?: available)?(?: yet| so far)?[.,;]?$/i;

const aboutItself = (clause: string): boolean =>
  (SELF.test(clause) && LACKS.test(clause)) ||
  BARE.test(clause) ||
  (SELF_EN.test(clause) && LACKS_EN.test(clause)) ||
  BARE_EN.test(clause);
const aboutOthers = (clause: string): boolean =>
  (OTHERS.test(clause) && LACKS.test(clause)) || EMPTY_CARDS.test(clause) || EMPTY_CARDS_EN.test(clause);

const clausesOf = (sentence: string): string[] => sentence.split(/(?<=[，；：;:]|,\s)/);
/** Whether a text says that the card itself has nothing yet; what it says about other cards does not count. */
export const saysCardIsEmpty = (text: string): boolean =>
  text
    .split("\n")
    .some(
      line =>
        !line.includes("|") && sentencesOf(line).some(one => clausesOf(one).some(clause => aboutItself(clause.trim())))
    );

const OPENS = zh("^(若|如果|雖|因|由於|除了)");
const letters = (text: string): number => text.replace(/[^\p{L}\p{N}]/gu, "").length;

/** A sentence up to the clause that speaks about the card; "" when nothing whole is left before it. */
function cutSentence(sentence: string): string {
  const clauses = clausesOf(sentence);
  const lookUp = LOOK_UP.test(sentence);
  let at = clauses.findIndex(clause => {
    const text = clause.trim();
    return aboutItself(text) || aboutOthers(text) || (lookUp && NOT_GIVEN.test(text));
  });
  if (at < 0) return sentence;
  if (at > 0 && lookUp && NAMED_BEFORE.test(clauses[at].trim())) at--;
  const before = clauses.slice(0, at).join("").trim();
  if (/[：:]$/.test(before) || OPENS.test(before) || letters(before) < 8) return "";
  return before.replace(/[，；,;]$/, "") + (/[。.]$/.exec(sentence)?.[0] ?? "");
}

/**
 * A text of the deep summary without what it says about the card instead of its subject ("此卡尚未研究…"). Only plain cases:
 * anything unclear stays. Table rows stay.
 */
export function withoutCardStatus(text: string): string {
  return text
    .split("\n")
    .map(line => {
      if (line.includes("|")) return line;
      let kept = "";
      let from = 0;
      for (const sentence of sentencesOf(line)) {
        const at = line.indexOf(sentence, from);
        const cut = cutSentence(sentence);
        kept += line.slice(from, at) + cut;
        from = at + sentence.length;
        if (!cut) while (line[from] === " ") from++;
      }
      kept += line.slice(from);
      return kept === line ? line : kept.trim();
    })
    .join("\n");
}

const NO_SUBJECT = zh(
  "^(未命名|未命名的?(主題|議題|卡片)|待補(充|寫)?|待定|待研究|(尚)?未研究(的(卡|卡片|議題))?|空白?卡片?|(這|此)?卡片?待補)\\s*[0-9]*$"
);
const NO_SUBJECT_EN = /^(?:untitled(?: (?:topic|card))?|tbd|to ?do|empty card|placeholder)\s*\d*$/i;
/** Whether a title only holds a place ("新議題", "待補", "未研究的卡"): nothing can be written from it. */
export const namesNoSubject = (title: string): boolean =>
  isPlaceholderTopicTitle(title) || NO_SUBJECT.test(title.trim()) || NO_SUBJECT_EN.test(title.trim());
