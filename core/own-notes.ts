import { toSimplifiedFold } from "../i18n/han-fold";

/**
 * Whether a message asks to work from the user's own notes (「把我筆記裡關於睡眠的整理成一張圖」, "make a map from my notes"). Decided by
 * the program, without AI. A card's text is called a note too, so a card's note does not count; nor does writing into a note, changing
 * one, taking notes, or asking how that is done.
 */
const NOT_NOTES = "本|型|(?:的)?(?:软件|方法|方式|工具|范本|模板|技巧|习惯|格式|形式|功能|app)|法";
const ZH_NOTES = `(?:笔记(?!\\s*(?:${NOT_NOTES}))|第二大脑|vault|卡片盒)`;
/** Between 「我」 and the notes: whose, when, about what; not another thing the user wants. */
const ZH_WHOSE =
  "(?:(?!推荐|学会|学着|学怎|需求|需要|(?<![感理])想|(?<![摘重主])要|帮|养成|成一|软件|app|做一|写一|介绍|买|建立|打造)[^，。；！？\\n]){0,12}";
/** Clauses, for what only holds beside its own words; a blank between two Chinese characters parts them too. */
const ZH_CLAUSE = /[，。；！？\n]|(?<=[\u4e00-\u9fff])\s+(?=[\u4e00-\u9fff])/;

const ZH_REFUSES = new RegExp(
  `(?:不要|(?<![特分个类性区差级])别(?![的人])|不用|不必|不需要|不想|不靠|无需|先不)(?!忘|漏|忽略|只)(?:再|去|来|先)?(?:用|看|读|参考|找|查|翻|搜|从|靠|根据|依|照|管|拿|到)[^，。；！？\\n]{0,8}${ZH_NOTES}|不靠${ZH_WHOSE}${ZH_NOTES}`,
  "i"
);
/** Taken out before anything is looked for: taking notes, and the note of a card. */
const ZH_OTHER = [
  /(?:做|记|写|抄)(?:好|完)?笔记/g,
  /(?:这|那|每|选取|选中|某|(?<![个张篇则的]))(?:个|张|篇|则|几张|的)*(?:卡片?|主题|节点|这张图)的?笔记|(?:这|那|每)(?:个|张|篇|则|几张|几篇)的?笔记/g
];
const ZH_WRITES = new RegExp(
  `(?:加|写|存|放|记|贴|复制|导出|汇出|输出|更新|同步|汇|导|整理|整合|归档)[^，。；！？\\n]{0,4}(?:到|进|入|回)[^，。；！？\\n]{0,8}${ZH_NOTES}`,
  "i"
);
const ZH_CHANGES = /笔记[^，。；！？\n]{0,4}(?:改(?!成(?:一|张|心智))|缩|删|精简|翻译|写得|变短|变长|弄短)/;
/** How it is done is another question than what is in them; 「我」 makes them the user's again. */
const ZH_HOW = new RegExp(
  `(?:如何|怎么|怎样|教(?!学|材|育|练)|学会|学习如何)(?:(?!我的|自己的|以前)[^，。；！？\\n]){0,6}${ZH_NOTES}`,
  "i"
);
const ZH = [
  // 用我的筆記…, 從我寫過的筆記…, 看一下我的筆記, 用筆記做…
  new RegExp(
    `(?:用|从|根据|依|照|以|结合|对照|参考|按|基于|看|找|翻|搜|查|读|靠|整理|归纳|汇整|总结|把|拿)[^，。；！？\\n成进到入]{0,6}?(?:我|自己|以前|之前|过去)${ZH_WHOSE}${ZH_NOTES}`,
    "i"
  ),
  new RegExp(
    `(?:用|从|根据|参考|按照|基于|把|拿|找|查|翻|搜|看|整理)\\s*(?:一下)?\\s*(?:以前的|之前的|所有的?|全部的?|的|既有的?|现有的?)?${ZH_NOTES}`,
    "i"
  ),
  // 我筆記裡…, 我的筆記整理成…, 我的筆記中有哪些…
  new RegExp(
    `(?:我|自己|以前|之前)${ZH_WHOSE}${ZH_NOTES}\\s*(?:里|中|内|库|整理|归纳|汇整|总结|做成|变成|弄成|画成|改成|拆|有哪|有什么|有没有|说|提到|写过)`,
    "i"
  ),
  /我的?\s*obsidian\s*(?:里|中|内|库)/i,
  new RegExp(`我(?:有|(?:记|写|存|收集|累积)了)${ZH_WHOSE}${ZH_NOTES}`, "i"),
  /(?:这个|这座|整个|我的?)\s*(?:obsidian\s*)?(?:vault|第二大脑|卡片盒)\s*(?:的|里|中|内|库|有)/i,
  new RegExp(`(?:把|用|找|看|整理|从)[^，。；！？\\n]{0,3}(?:关于|有关)[^，。；！？\\n]{1,12}${ZH_NOTES}`, "i"),
  /我(?:以前|之前|过去)?(?:写过|记过|记录过)的(?:东西|内容|资料|文章)(?!改|缩|删)/
];

const EN_NOTES = "(?:notes(?!\\s+(?:app|template|taking))|vault|second brain|zettelkasten)";
const EN_REFUSES = new RegExp(
  `\\b(?:don['’]?t|do not|never|without|no need to|instead of|rather than|ignore|skip)\\b(?:\\s+(?:use|using|read|reading|look(?:ing)? (?:at|in|into|through)|to look at|check|checking|search|include|touch|rely on|from))?\\s+(?:any of\\s+)?(?:my|this)\\b[^.,;!?\\n]{0,20}\\b${EN_NOTES}`,
  "i"
);
const EN_CARD = /\b(?:this|these|the selected|that|each)\s+(?:card|topic|note)s?(?:['’]s?)?(?:\s+notes?)?\b/gi;
const EN_WRITES = new RegExp(
  `\\b(?:add|put|save|write|copy|paste|export|append|move|send)\\b[^.,;!?\\n]{0,40}\\b(?:to|in|into)\\s+my\\s+(?:\\w+\\s+){0,3}${EN_NOTES}`,
  "i"
);
const EN = [
  new RegExp(
    `\\b(?:use|using|from|in|on|at|through|with|read|search|check|see|scan|over|across|of|turn|summari[sz]e|organi[sz]e|map|combine|connect|review)\\s+(?:out\\s+|only\\s+)?(?:all\\s+|some\\s+)?(?:of\\s+)?my\\s+(?:\\w+\\s+){0,3}${EN_NOTES}\\b`,
    "i"
  ),
  new RegExp(`\\bmy\\s+(?:\\w+\\s+){0,3}${EN_NOTES}\\s+(?:on|about|say|says|have|has|contain|into)\\b`, "i"),
  /\b(?:use|using|from|in|across|search|of)\s+(?:the\s+|all\s+)?(?:notes\s+(?:in|from|of)\s+)?(?:this|the|my)\s+vault\b/i,
  /\b(?:use|using|from|in|on|at|of|see|read|check|through)\s+(?:what|everything|the things|things)\s+(?:i\s+have|i've|i)\s+(?:already\s+)?(?:written|wrote|noted)\b/i,
  new RegExp(`\\bi(?:['’]ve| have)\\s+(?:got\\s+|taken\\s+)?(?:\\w+\\s+){0,3}${EN_NOTES}\\b`, "i"),
  /\bwhat\s+(?:have\s+i|did\s+i)\s+(?:already\s+)?(?:written|write|noted|note)\b/i
];

const fold = (text: string): string => Array.from(text, char => toSimplifiedFold(char)).join("");

/** True: they ask for their notes. False: they say not to use them. Undefined: they say nothing about them. */
export function asksForOwnNotes(message: string): boolean | undefined {
  const english = message
    .slice(0, 4000)
    .replace(EN_CARD, " ")
    .split(/[.,;!?\n]/);
  const chinese = ZH_OTHER.reduce((text, other) => text.replace(other, " "), fold(message.slice(0, 4000))).split(
    ZH_CLAUSE
  );
  const zhUses = (part: string): boolean =>
    ![ZH_REFUSES, ZH_WRITES, ZH_CHANGES, ZH_HOW].some(other => other.test(part)) &&
    ZH.some(pattern => pattern.test(part));
  const enUses = (part: string): boolean =>
    !EN_REFUSES.test(part) && !EN_WRITES.test(part) && EN.some(pattern => pattern.test(part));
  if (chinese.some(zhUses) || english.some(enUses)) return true;
  return chinese.some(part => ZH_REFUSES.test(part)) || english.some(part => EN_REFUSES.test(part)) ? false : undefined;
}
