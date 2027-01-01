import type { MapChatAction } from "./steps/map-chat/step";

/** 淺研究 is its name; 快速研究 was until 2026-12-28 and is still what many people write. */
const QUICK = /(?:快速|淺|浅)研究|\bquick(?:ly)? research\b/i;
/** Titles and quoted words name a subject, not a wish: 「請研究「快速研究法」」. */
const QUOTED = /「(?<!「[^」』”"]*?「)[^」]*」|『(?<!『[^」』”"]*?『)[^』]*』|“(?<!“[^」』”"]*?“)[^”]*”|"[^"\n]*"/g;
/** What the research button adds for afterwards (`ui.map_chat_research_ask_then_0`): it says nothing about the research itself. */
const AFTERWARDS = /\n(?:研究完成後|研究完成后|After the research)[:：][\s\S]*$/;
/** Everyday words with a "no" in them that turn nothing down, and a "no" to something else: to depth, pictures or videos. */
const HARMLESS = new RegExp(
  [
    "[分個个特類类區区各][別别]|能不能|可不可以|要不要|好不好|是不是|不好意思",
    "深入(?=學習|学习|淺出|浅出)|(?:審核|审核|審查|审查|驗證|验证)(?=流程|制度|標準|标准|機制|机制|員|员|程序|辦法|办法)",
    "改(?:成|用|做|為|为)?(?=(?:快速|淺|浅)研究)",
    "(?:不要|不用|不需要|不必|不想|無須|无须|[別别])(?:花|查|做)?(?:得|到)?(?:太|很|那麼|那么|這麼|这么)?(?:完整|深入|詳細|详细|仔細|仔细|細|细|久|長|长|多|深)",
    "(?:不要|不用|不需要|不必|不想|不是|無須|无须|[別别])(?:做|跑|用)?(?:完整|深入|深度|詳細|详细|仔細|仔细|徹底|彻底)地?研究",
    "(?:不要|不用|不需要|不必|[別别])(?:再)?(?:找|放|加|附|配)?(?:圖|图|影片|视频|照片)",
    "\\b(?:don['’]?t|do not|no need to) (?:go|dig|be|do) (?:too |so |that )?(?:deep|deeper|thorough|detailed)\\b(?! research)",
    "\\b(?:not|nothing) too (?:deep|thorough|detailed|long)\\b",
    "\\b(?:no|without|not a|(?:don['’]?t|do not) (?:need|want|do) a|no need for a) (?:full|deep|thorough|detailed|in-depth) research\\b",
    "\\b(?:no|without) (?:any )?(?:pictures?|images?|photos?|videos?)\\b"
  ].join("|"),
  "gi"
);
/**
 * Before the name: turned down, already done, or compared with something better. What comes after it is mostly the subject
 * (「快速研究比特幣」, 「快速研究停車政策」), so there only words that judge the quick research itself count.
 */
const DOUBT_BEFORE =
  /不(?!同)|沒|没|[別别]|無須|无须|[做查研究跑]過|[做查研究跑]过|已|剛|刚|上次|上一次|之前|先前|前面|比(?!較|较|例|賽|赛)|更(?!新)|取消|跳過|跳过|停|除了|拒絕|拒绝|誰叫|谁叫|為什麼只|为什么只|昨天|\b(?:not|no|never|\w+n['’]t|dont|cannot|without|instead|rather|than|skip|cancel|stop|already|previous|earlier|last|avoid|beyond|after|redo)\b/i;
const DOUBT_AFTER = new RegExp(
  [
    "^\\s*(?:過|过)(?:了|\\s*$)|^\\s*以外|^\\s*(?:的|得)(?:結果|结果|來源|来源|內容|内容)",
    "^\\s*(?:還|还|都|也|就|先|好像|感覺|感觉|真的)*(?:不要|不用|不必|不需要|算了|取消|重做|改成|改用)",
    "^\\s*(?:還|还|都|也|就|好像|感覺|感觉|真的)*(?:不[夠够足對对準准行好滿满]|太[淺浅少短簡简粗差]|有[點点錯错漏問问]|(?:漏|錯|错)(?:了|掉|得)|失敗|失败)",
    "^\\s*(?:還|还|都|也|好像)*[沒没]有?(?:核對|核对|查|找|寫|写|說|说|來源|来源|用)",
    "^\\s*(?:already|was|were|did|is|isn['’]?t|can['’]?t|cannot|missed|failed|gave|left|seems?|needs?|results?|sources?|again)\\b"
  ].join("|"),
  "i"
);
/** The user wants more than a quick look. */
const MORE =
  /完整|深入|深度研究|詳細|详细|仔細|仔细|徹底|彻底|認真|认真|細一點|细一点|重做|補來源|补来源|核對|核对|查證|查证|交叉比對|交叉比对|\bfull(?= (?:research|one|version|look|check|report)\b)|\bin full\b|\b(?:deep|deeper|thorough|thoroughly|properly|careful|carefully|detailed|in[- ]depth|more detail|check (?:the |its )?sources)\b/i;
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
  return parts.every(part => {
    if (MORE.test(part)) return false;
    const name = QUICK.exec(part);
    if (!name) return !REFUSED.test(part);
    return !DOUBT_BEFORE.test(part.slice(0, name.index)) && !DOUBT_AFTER.test(part.slice(name.index + name[0].length));
  });
}
export type ResearchKind = "quick" | "full";
/**
 * Words that ask for what only a full research gives: checked facts and their sources. The bare word is not
 * enough, as it may be the subject: 「正確的睡姿」 is looked up quickly.
 */
const FULL = new RegExp(
  [
    "審核|审核|核實|核实|查清楚|佐證|佐证|出處|出处",
    "(?:附上?|要有?|有|加上?|列出?|標明?|标明?|給我?|给我?|補上?|补上?|找出?)[^，,。.！!？?\\n]{0,4}(?:來源|来源|引用)",
    "(?:檢查|检查|驗證|验证|確認|确认)[^，,。.！!？?\\n]{0,12}(?:對不對|对不对|正確|正确|來源|来源|引用|數字|数字|事實|事实|真假)",
    "\\b(?:verify|audit|fact[- ]?check|double[- ]check|cite|citations?)\\b",
    "\\b(?:with|include|including|add|find|give|show|list)\\b[^,.!?\\n]{0,20}\\b(?:references|(?<!open[- ])sources)\\b"
  ].join("|"),
  "i"
);
/** Words that ask for pictures or videos in the note; as above, the bare word may be the subject: 「研究短影片行銷」. */
const mediaWords = (zh: string, en: string, more = ""): RegExp =>
  new RegExp(
    `${more}(?:要有?|附上?|加上?|放上?|找)[^，,。.！!？?\\n]{0,3}(?:${zh})|` +
      `\\b(?:with|include|including|add|find|give|show)\\b[^,.!?\\n]{0,20}\\b(?:${en})\\b`,
    "i"
  );
const PICTURES = mediaWords("圖片|图片|照片", "pictures?|images?|photos?", "找圖|找图|配圖|配图|附圖|附图|");
const VIDEOS = mediaWords("影片|视频", "videos?");
/**
 * Words that ask for what is written to be compared with its pages: a full research does that only when asked (the owner, 2026-12-29).
 * The same words are often the subject (「AI 怎麼查證假新聞」) or turned down in one of many ways, so the sentence is cut at its
 * joints and a piece counts only when it opens with the check, as an order does: 「（請再）核對…」, 「數字要核對」. Everything else does not:
 * the button stands under what a research wrote, while a check nobody asked for takes time and changes sentences.
 */
const SENTENCES = /[，,。.;；：:！!？?、\n]|但是?|\bbut\b/i;
const PIECES =
  /[+＋]|(?<=\p{Script=Han})\s+(?=\p{Script=Han})|(?<!合)(?:並且|并且|並|并)|然後|然后|而且|同時|同时|(?=順便|顺便|[請请]|[幫帮]我|麻[煩烦])|(?<![不用要必需別别想])(?=再)|加上?(?=核|查[證证核]|交叉)|[和跟](?=(?:核[對对]|查[證证])[這这數数來来])|\b(?:and|then|plus|with(?= (?:a )?(?:fact|double|cross)[- ]?check))\b/iu;
/** Each word can be read in one way only: a long row of them would otherwise be tried in every split. */
const POLITE_WORDS =
  "(?:請|请|幫[我忙]|帮[我忙]|替我|麻[煩烦]|順便|顺便|能不能|可不可以|可以|最好|務必|务必|一定|記得|记得|需要|想|我|你|[這这]次|也|要|都|還|还|先|再|仔[細细]|好好|最[後后]|(?:研究|查|[寫写]|做)(?:完成?|好)了?(?:以[後后]?|[後后]|之)?|之[後后]|做(?:一次?|[個个次])?|全部)*";
/** 「把」 and what it names may stand among them, three times at most. */
const POLITE = `${POLITE_WORDS}(?:把[^不沒没別别免怎如]{1,8}?(?=再|都|一定|核|查|交叉|和|跟)${POLITE_WORDS}){0,3}`;
/** 「數字要核對」, 「這張和網頁比對」: a few words that name what is checked may stand first. */
const NAMED =
  "(?:(?:[這这][次個个])?(?:的)?(?:深度)?研究(?=[要需這这]))?[^不沒没別别免研究怎如何哪什麼么誰谁跳略取]{0,8}";
const CHECKING =
  "(?:交叉(?:比[對对]|核[對对]|[驗验][證证])|核[對对]|查[證证]|核[實实]|(?:事[實实])?查核|" +
  "(?:審核|审核|檢查|检查|驗證|验证|確認|确认)(?=[^\\n]{0,12}(?:[對对]不[對对]|正[確确]|[來来]源|[數数]字|事[實实]|真假)))";
const WITH_PAGES = "[和跟與与]\\s*原?[網网][頁页]\\s*(?:一句一句)?(?:比[對对]|核[對对]|[對对])";
const ORDER = new RegExp(
  `^${POLITE}(?:${CHECKING}|${WITH_PAGES})|^${NAMED}(?:要|需要|都)再?${CHECKING}|^${NAMED}${WITH_PAGES}`
);
const ORDER_EN = new RegExp(
  "^(?:please|also|just|now|finally|afterwards?|carefully|always|(?:can|could|would) you|i(?: want| need|['’]d like) you to|you should|(?:make|be) sure to|help me|let['’]?s|do|with|an?|\\s)*" +
    "(?:(?:verify|audit)(?=\\s*(?:$|please|it|this|these|them|that|the|its|my|your|every\\w*|all|each|numbers?|figures?|facts?|sources?|claims?|against|with)\\b|\\s*$)|" +
    "(?:fact|double|cross)[- ]?check(?:ing)?|check (?:it|this|these|them|everything)(?=\\s*(?:please\\s*)?$)|check\\b.{0,20}\\b(?:against|sources|facts|numbers|figures)|compare\\b.{0,20}\\bwith (?:the |its )?(?:web ?)?pages)\\b",
  "i"
);
/** 「this research should be checked」 */
const ORDER_BE = /^.{0,40}\b(?:should|must|needs? to|has to|have to) be (?:fact[- ]?)?(?:checked|verified)\b/i;
/** After the word: it is the subject or already done. */
const NO_ORDER =
  /^(?:[過过](?!一[次遍](?!了))|[碼码]|的(?!話|话))|[清名]單|[清名]单|方法|技巧|流程|工具|步驟|步骤|方式|機構|机构|機制|机制|平台|制度|標準|标准|怎|如何|什麼|什么|哪|\b(?:methods?|techniques?|process|tools?|organi[sz]ations?|is|are|how)\b/i;
/** Any "no" after the word, before it at the edge of the piece it was joined to, or as the next words: 「核對先跳過」, 「不用順便核對」. */
const NO =
  "不(?!同|動|动|[錯错對对實实]|正[確确]|一致|符)|(?<![分個个特類类區区各級级差性派識识判])[別别](?![的名墅])|免(?!疫|費|费)|[沒没]|" +
  "跳過|跳过|略過|略过|省略|省[了掉]|取消|算了|晚[點点]|(?<![完好成])[之以][後后]|稍[後后]|下次|改天|有空|等一?下|我自己|" +
  "\\b(?:no|not|never|\\w+n['’]t|(?:do|does|did|is|are|was|ca|wo|should|need)nt|without|skip(?:ped)?|cancel|avoid|unnecessary|optional|later|myself)\\b";
const NOT_AFTER = new RegExp(NO, "i");
const NOT_JOINED = new RegExp(
  `^(?:先|[這这]次|我|你|也|就|please\\s)*(?:${NO})|(?:${NO})[要用必需想須须]{0,2}你?\\s*$`,
  "i"
);
const NOT_NEXT = /^(?:先|就|可以|也)*(?:跳過|跳过|免了|[略省]|[別别]做)/;
const EITHER = /[對对]不[對对]|是不是|有[沒没]有|能不能|可不可以/g;
/** Joined on after a question, what is checked has to be the text's own facts: not 「如何採訪並查證新聞」. */
const QUESTION = /如何|怎|為什麼|为什么|\b(?:how|why|what)\b/i;
const OWN_FACTS = /[數数]字|[來来]源|[內内]容|[資资]料|事[實实]|\b(?:the|its|it|all|every|each|these|this|them)\b/i;
/** The kind of research the user's own words ask for; null when they only say to research. The name 快速研究 with a doubt beside it asks for a full one. */
export function askedResearchKind(userWords: string): ResearchKind | null {
  if (asksQuickResearch(userWords)) return "quick";
  const words = plainWords(userWords);
  return QUICK.test(words) || MORE.test(words) || FULL.test(words) || asksForCheck(userWords) ? "full" : null;
}
/** A message that only goes on with what was said before it: a yes, or another try. */
const FOLLOWS =
  /^(?:好|好的|好啊|可以|要|對|对|是|沒問題|没问题|開始|开始|繼續|继续|(?:請|请)?(?:再|重)(?:試|试|跑|查|做|研究)?(?:一次|一遍|看看)?|重試|重试|ok|okay|yes|sure|go(?: ahead)?|continue|retry|(?:please )?try(?: it)? again)[\s。.!！~吧啊]*$/i;

/**
 * Which research the map chat runs (Kevin 2026-12-25, assets/marcus/2026-12-25-one-standard in vam-ai-team): the quick
 * one, unless the user asks for the full one: that is for when the outline is there and needs more solid material. Pictures and videos
 * they ask for are looked for in the quick one too (`askedMedia`). Decided by the program from `messages` (the user's own,
 * newest first), as it is for pictures, so no prompt is needed. The plan card and the buttons name the kind and offer the other one.
 */
export function chatResearchKind(
  actions: readonly MapChatAction[],
  messages: readonly string[],
  needs: {
    /** The research is for a picture book: its pages are written from full researches. */
    book: boolean;
    hasFull: (id: string) => boolean;
  }
): ResearchKind {
  const research = actions.filter(isResearch);
  const asked = askedResearchKind(meant(messages));
  if (asked) return asked;
  if (needs.book) return "full";
  // A rewrite never makes a full research shorter.
  if (research.some(action => action.rewrite && action.nodeIds.some(needs.hasFull))) return "full";
  const ids = research.flatMap(action => action.nodeIds);
  // Every card has a full research already: a quick one would leave them all as they are.
  return ids.length && ids.every(needs.hasFull) ? "full" : "quick";
}
/** The message that says what is wanted: a yes or another try means the one it answers. */
const meant = (messages: readonly string[]): string => messages.find(message => !FOLLOWS.test(message.trim())) ?? "";

/** Whether the user's words ask for what is written to be compared with its pages. */
export function asksForCheck(userWords: string): boolean {
  const cut = (text: string, at: RegExp): string[] =>
    text
      .split(at)
      .map(piece => piece.trim())
      .filter(Boolean);
  const sentences = cut(userWords.replace(AFTERWARDS, "").replace(QUOTED, " "), SENTENCES);
  return sentences.some((sentence, at) => {
    const next = sentences[at + 1] ?? "";
    if (REFUSED.test(next) || NOT_NEXT.test(next)) return false;
    return cut(sentence, PIECES).some((piece, index, pieces) => {
      const order = (ORDER.exec(piece) ?? ORDER_EN.exec(piece) ?? ORDER_BE.exec(piece))?.[0];
      if (!order || (ORDER_BE.test(piece) && (QUESTION.test(piece) || NOT_AFTER.test(piece)))) return false;
      const after = [piece.slice(order.length), ...pieces.slice(index + 1)].join(" ").replace(EITHER, "");
      const joined = (pieces[index - 1] ?? "").replace(EITHER, "");
      if (NO_ORDER.test(piece.slice(order.length)) || NOT_AFTER.test(after) || NOT_JOINED.test(joined)) return false;
      return !QUESTION.test(joined) || OWN_FACTS.test(piece);
    });
  });
}

/** What the user asked for in words besides the text, for the research this answer starts: pictures, videos, a comparison with the pages. */
export function askedMedia(messages: readonly string[]): { images?: true; videos?: true; check?: true } {
  const said = meant(messages);
  const words = plainWords(said);
  return {
    ...(asksForCheck(said) ? { check: true } : {}),
    ...(PICTURES.test(words) ? { images: true } : {}),
    ...(VIDEOS.test(words) ? { videos: true } : {})
  };
}

const isResearch = (action: MapChatAction): action is Extract<MapChatAction, { kind: "run_map_action" }> =>
  action.kind === "run_map_action" && action.action === "research_standard";

/** The same actions with every research as 快速研究 (`quick`) or as 完整研究, looking for the pictures and videos the user's words ask for (`media`). */
export function withResearchKind(
  actions: readonly MapChatAction[],
  quick: boolean,
  media: ReturnType<typeof askedMedia> = {}
): MapChatAction[] {
  return actions.map(action => {
    if (!isResearch(action)) return action;
    const { quick: _quick, ...rest } = action;
    const full = {
      ...rest,
      ...(media.images && !action.imagesOff ? { images: true as const } : {}),
      ...(media.videos && !action.videosOff ? { videos: true as const } : {})
    };
    if (!quick) return media.check ? { ...full, check: true as const } : full;
    const { check: _check, ...brief } = full;
    return { ...brief, quick: true as const };
  });
}
/** Which research the actions start: the quick one, the full one, or none (null). A reply has one kind only. */
export function researchKindOf(actions: readonly MapChatAction[]): ResearchKind | null {
  const research = actions.filter(isResearch);
  if (!research.length) return null;
  return research.some(action => action.quick) ? "quick" : "full";
}
