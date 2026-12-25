import type { MapChatAction } from "./steps/map-chat/step";

const QUICK = /快速研究|\bquick(?:ly)? research\b/i;
/** Titles and quoted words name a subject, not a wish: 「請研究「快速研究法」」. */
const QUOTED = /「[^」]*」|『[^』]*』|“[^”]*”|"[^"\n]*"/g;
/** What the research button adds for afterwards (`ui.map_chat_research_ask_then_0`): it says nothing about the research itself. */
const AFTERWARDS = /\n(?:研究完成後|研究完成后|After the research)[:：][\s\S]*$/;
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

const plainWords = (userWords: string): string =>
  userWords.replace(AFTERWARDS, "").replace(QUOTED, " ").replace(HARMLESS, " ");

/**
 * The user asks for 快速研究 by name (the card menu's own name), and nothing they wrote speaks against it. People turn it down in
 * too many ways to list, so any sign of that is enough: a full research nobody needed takes longer, while a quick one instead of the
 * thorough one they asked for gives them an answer nobody checked.
 */
export function asksQuickResearch(userWords: string): boolean {
  const parts = plainWords(userWords).split(/[，,。.;；：:！!？?\n]/);
  if (!parts.some(part => QUICK.test(part))) return false;
  return parts.every(part =>
    QUICK.test(part) ? !DOUBT.test(part) && !MORE.test(part) : !MORE.test(part) && !REFUSED.test(part)
  );
}
export type ResearchKind = "quick" | "full";
/**
 * Words that ask for what only a full research gives: checked facts, their sources, pictures or videos. The bare word is not
 * enough, as it may be the subject: 「研究短影片行銷」 and 「正確的睡姿」 are looked up quickly.
 */
const FULL = new RegExp(
  [
    "審核|审核|核實|核实|查清楚|佐證|佐证|出處|出处|找圖|找图|配圖|配图|附圖|附图",
    "(?:附上?|要有?|有|加上?|列出?|標明?|标明?|給我?|给我?|補上?|补上?|找出?)[^，,。.！!？?\\n]{0,4}(?:來源|来源|引用)",
    "(?:檢查|检查|驗證|验证|確認|确认)[^，,。.！!？?\\n]{0,12}(?:對不對|对不对|正確|正确|來源|来源|引用|數字|数字|事實|事实|真假)",
    "(?:要有?|附上?|加上?|放上?|找)[^，,。.！!？?\\n]{0,3}(?:圖片|图片|照片|影片|视频)",
    "\\b(?:verify|audit|fact[- ]?check|double[- ]check|cite|citations?)\\b",
    "\\b(?:with|include|including|add|find|give|show|list)\\b[^,.!?\\n]{0,20}\\b(?:references|(?<!open[- ])sources|pictures?|images?|photos?|videos?)\\b"
  ].join("|"),
  "i"
);
/** The kind of research the user's own words ask for; null when they only say to research. The name 快速研究 with a doubt beside it asks for a full one. */
export function askedResearchKind(userWords: string): ResearchKind | null {
  if (asksQuickResearch(userWords)) return "quick";
  const words = plainWords(userWords);
  return QUICK.test(words) || MORE.test(words) || FULL.test(words) ? "full" : null;
}
/** A message that only goes on with what was said before it: a yes, or another try. */
const FOLLOWS =
  /^(?:好|好的|好啊|可以|要|對|对|是|沒問題|没问题|開始|开始|繼續|继续|(?:請|请)?(?:再|重)(?:試|试|跑|查|做|研究)?(?:一次|一遍|看看)?|重試|重试|ok|okay|yes|sure|go(?: ahead)?|continue|retry|(?:please )?try(?: it)? again)[\s。.!！~吧啊]*$/i;

/**
 * Which research the map chat runs (Kevin 2026-12-25, assets/marcus/2026-12-25-one-standard in vam-ai-team): the quick
 * one, unless the user asks for the full one: that is for when the outline is there and needs more solid material. Decided by the program from `messages` (the user's own,
 * newest first), as it is for pictures, so no prompt is needed. The plan card and the buttons name the kind and offer the other one.
 */
export function chatResearchKind(
  actions: readonly MapChatAction[],
  messages: readonly string[],
  needs: {
    /** The research is for a picture book: its pages need the pictures only a full research looks for. */
    book: boolean;
    hasFull: (id: string) => boolean;
  }
): ResearchKind {
  const research = actions.filter(isResearch);
  // A quick research never looks for a video.
  if (research.some(action => action.videos)) return "full";
  // A yes or another try means the message it answers.
  const said = messages.find(message => !FOLLOWS.test(message.trim())) ?? "";
  const asked = askedResearchKind(said);
  if (asked) return asked;
  if (needs.book || research.some(action => action.images)) return "full";
  // A rewrite never makes a full research shorter.
  if (research.some(action => action.rewrite && action.nodeIds.some(needs.hasFull))) return "full";
  const ids = research.flatMap(action => action.nodeIds);
  // Every card has a full research already: a quick one would leave them all as they are.
  return ids.length && ids.every(needs.hasFull) ? "full" : "quick";
}

const isResearch = (action: MapChatAction): action is Extract<MapChatAction, { kind: "run_map_action" }> =>
  action.kind === "run_map_action" && action.action === "research_standard";

/** The same actions with every research as 快速研究 (`quick`) or as 完整研究. */
export function withResearchKind(actions: readonly MapChatAction[], quick: boolean): MapChatAction[] {
  return actions.map(action => {
    if (!isResearch(action)) return action;
    const { quick: _quick, ...full } = action;
    return quick ? { ...full, quick: true as const } : full;
  });
}
/** Which research the actions start: the quick one, the full one, or none (null). A reply has one kind only. */
export function researchKindOf(actions: readonly MapChatAction[]): ResearchKind | null {
  const research = actions.filter(isResearch);
  if (!research.length) return null;
  return research.some(action => action.quick) ? "quick" : "full";
}
