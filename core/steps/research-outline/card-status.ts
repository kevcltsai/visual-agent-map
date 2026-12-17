import { sentencesOf } from "../../book-pipeline/prose-checks";

/** The patterns are written in Traditional Chinese; a map may be in Simplified: each character with its other form. */
const SIMPLIFIED = new Map(
  "這这 張张 個个 幾几 餘余 節节 點点 筆笔 記记 總总 覽览 樹树 層层 標标 題题 還还 沒没 經经 義义 寫写 無无 內内 結结 論论 問问 註注 僅仅 斷断 現现 暫暂 時时 體体 實实 質质 獨独 關关 確确 與与 預预 補补 議议 圍围 雖虽 為为 於于"
    .split(" ")
    .map(pair => [pair[0], pair[1]] as const)
);
const zh = (source: string): RegExp =>
  new RegExp([...source].map(char => (SIMPLIFIED.has(char) ? `(?:${char}|${SIMPLIFIED.get(char)})` : char)).join(""));

/** Names the card, its note or the map itself … */
const SELF = zh(
  "(此|本|該|這張|這個|這份|這篇|一張|幾張|每張|其餘|其他|各|整棵|未研究的|要點的)(?:[^，。；]{0,8}?)(卡|分支|節點|筆記|摘要|總覽|樹)|(上層|下層|子)卡|^(目前|此|本)?(標題|題目)"
);
/** … and says that something is still missing from it. "這張卡沒有年費" names none of these. */
const LACKS = zh(
  "(尚未|還沒有?|未)(被|經)?(研究|定義|寫|界定|完成|整理|建立)|待補|預留|(沒有|尚無|缺少)[^，。；]{0,12}(內容|摘要|筆記|要點|記錄|結論|研究問題)|(只有|只留下|僅有?|只)[^，。；]{0,8}(標題|一句|標記|註明|作參考)|僅能看出|無法(判斷|判定)|尚不[^，。；]{0,4}清楚|要回答的"
);
/** The same with no subject: a whole clause that says only that. */
const BARE = zh(
  "^(目前|現在)?只有標題[，。；]?$|^(目前|現況|現在|暫時|仍|還|[：:])*(沒有|尚無)(任何|具體|實質|獨立|相關|明確|可[^，。；]{1,6}的|的)*(筆記|摘要|要點|子卡|內容)((、|或|與|及)[^，。；]*)?(可供?[^，。；]{0,6})?[，。；]?$|^(目前|仍)*(尚未|還沒)(定義|寫明|界定|確定|指定)[^，。；]{0,8}(問題|主題|題目|議題)[，。；]?$"
);
const SELF_EN =
  /\b(?:this|the|that|another|one|some|other|each|these|those)\s+(?:[\w"'-]+\s+)?(?:cards?|notes?|branch(?:es)?|nodes?|overview)\b/i;
const LACKS_EN =
  /\bnot\s+(?:yet\s+)?(?:been\s+)?(?:researched|written|defined|filled)\b|\bunresearched\b|\byet to be (?:researched|written|defined)\b|\b(?:no|without)\s+(?:any\s+)?(?:content|notes?|summary|text)\b|\bonly (?:has|contains|gives) (?:a|the|its) title\b|\bis (?:only )?a placeholder\b/i;
const BARE_EN =
  /^(?:(?:there (?:is|are)|currently|so far)[\s,]+)*no (?:content|notes?|summary)\b[^.]*\b(?:yet|so far|available)[.,;]?$/i;

const aboutCard = (clause: string): boolean =>
  (SELF.test(clause) && LACKS.test(clause)) ||
  BARE.test(clause) ||
  (SELF_EN.test(clause) && LACKS_EN.test(clause)) ||
  BARE_EN.test(clause);

const OPENS = zh("^(若|如果|雖然|因為|由於|除了)");
const letters = (text: string): number => text.replace(/[^\p{L}\p{N}]/gu, "").length;

/**
 * A text of the deep summary without what it says about the card instead of its subject ("此卡尚未研究…"): a sentence is cut
 * from the clause that says so, and goes when nothing whole is left before it. Anything unclear stays. Table rows stay.
 */
export function withoutCardStatus(text: string): string {
  return text
    .split("\n")
    .map(line => {
      if (line.includes("|")) return line;
      const sentences = sentencesOf(line);
      const kept = sentences.map(sentence => {
        const clauses = sentence.trim().split(/(?<=[，；：;:]|,\s)/);
        const at = clauses.findIndex(clause => aboutCard(clause.trim()));
        if (at < 0) return sentence;
        const before = clauses.slice(0, at).join("").trim();
        if (/[：:]$/.test(before) || OPENS.test(before) || letters(before) < 8) return "";
        return before.replace(/[，；,;]$/, "") + (/[。.]$/.exec(sentence.trim())?.[0] ?? "");
      });
      return kept.every((sentence, at) => sentence === sentences[at]) ? line : kept.join("").trim();
    })
    .join("\n");
}
