import type { MapChatAction } from "./steps/map-chat/step";

const QUICK = /快速研究|\bquick(?:ly)? research\b/i;
/** Titles and quoted words name a subject, not a wish: 「請研究「快速研究法」」. */
const QUOTED = /「[^」]*」|『[^』]*』|“[^”]*”|"[^"\n]*"/g;
/** Everyday words with a "no" in them that turn nothing down, and a "no" to something else: to depth, pictures or videos. */
const HARMLESS = new RegExp(
  [
    "[分個个特類类區区各][別别]|能不能|可不可以|要不要|好不好|是不是|不好意思",
    "改(?:成|用|做|為|为)?(?=快速研究)",
    "(?:不要|不用|不需要|不必|不想|無須|无须|[別别])(?:花|查|做)?(?:得|到)?(?:太|那麼|那么|這麼|这么)(?:完整|深入|詳細|详细|仔細|仔细|細|细|久|長|长|多|深)",
    "(?:不要|不用|不需要|不必|不想|不是|無須|无须|[別别])(?:做|跑|用)?(?:完整|深入|詳細|详细|仔細|仔细|徹底|彻底)地?研究",
    "(?:不要|不用|不需要|不必|[別别])(?:再)?(?:找|放|加|附|配)?(?:圖|图|影片|视频|照片)",
    "\\b(?:don['’]?t|do not|no need to) (?:go|dig|be|do) (?:too |so |that )?(?:deep|deeper|thorough|detailed)\\b(?! research)",
    "\\b(?:not|nothing) too (?:deep|thorough|detailed|long)\\b",
    "\\b(?:no|without|not a|(?:don['’]?t|do not) (?:need|want|do) a|no need for a) (?:full|deep|thorough|detailed|in-depth) research\\b",
    "\\b(?:no|without) (?:any )?(?:pictures?|images?|photos?|videos?)\\b"
  ].join("|"),
  "gi"
);
/** Beside the name: turned down, already done, found wanting, or compared with something better. */
const DOUBT =
  /不(?!同)|沒|没|[別别]|無須|无须|過了|过了|[做查研究跑]過|[做查研究跑]过|已|剛|刚|上次|上一次|之前|先前|前面|比(?!較|较|例|賽|赛)|更(?!新)|錯|错|漏|改|取消|跳過|跳过|停|差|太(?!平|陽|阳|空|極|极)|失敗|失败|而非|重做|昨天|除了|以外|拒絕|拒绝|誰叫|谁叫|為什麼只|为什么只|有問題|有问题|有[點点][淺浅少粗]|來源|来源|檢查|检查|研究的|研究結果|研究结果|\b(?:not|no|never|\w+n['’]t|dont|cannot|without|instead|rather|than|skip|cancel|stop|already|previous|earlier|last (?:time|one|quick)|too (?:shallow|short|thin|brief)|was|were|did|missed|failed|wrong|redo|avoid|beyond|gave|seems?|left|needs?|results?|sources?)\b/i;
/** Elsewhere in the message: the user wants more than a quick look. */
const MORE =
  /完整|深入|詳細|详细|仔細|仔细|徹底|彻底|認真|认真|細一點|细一点|重做|補來源|补来源|核對|核对|查證|查证|\b(?:full|deep|deeper|thorough|thoroughly|properly|careful|carefully|detailed|in[- ]depth|more detail|check (?:the |its )?sources)\b/i;
/** A sentence part that only turns down what came before it: 「快速研究，不用」. */
const REFUSED =
  /^\s*(?:先|還是|还是|就)?(?:不要|不用|不必|不需要|算了|取消)(?:了|吧|啦)?\s*$|^\s*(?:no|nope|no thanks|never mind)\s*$/i;

/**
 * The user asks for 快速研究 by name (the card menu's own name), and nothing they wrote speaks against it. People turn it down in
 * too many ways to list, so any sign of that is enough: a full research nobody needed takes longer, while a quick one instead of the
 * thorough one they asked for gives them an answer nobody checked.
 */
export function asksQuickResearch(userWords: string): boolean {
  const parts = userWords
    .replace(QUOTED, " ")
    .replace(HARMLESS, " ")
    .split(/[，,。.;；：:！!？?\n]/);
  if (!parts.some(part => QUICK.test(part))) return false;
  return parts.every(part =>
    QUICK.test(part) ? !DOUBT.test(part) && !MORE.test(part) : !MORE.test(part) && !REFUSED.test(part)
  );
}
/**
 * The research they get is then the quick one, not the full one, which takes longer and uses more. The program decides it from
 * `userWords`, as it does for pictures, so no prompt is needed.
 */
export function applyUserQuickResearch(actions: readonly MapChatAction[], userWords: string): MapChatAction[] {
  if (!asksQuickResearch(userWords)) return [...actions];
  return actions.map(action =>
    action.kind === "run_map_action" && action.action === "research_standard"
      ? { ...action, quick: true as const }
      : action
  );
}
