import { instructionLanguageOf, isUiLanguage, translate, type ContentLanguage } from "../../../i18n";
import type { MapChatResult } from "./step";

/** Wording that recommends one offer (not any mention of "suggest" or "recommendation" in the topic): the reply already has its recommendation. */
const RECOMMENDS =
  /(推薦|推荐)(你)?(先|從|从|第|「|『|：|:)|建議(你)?(先|從|優先)|建议(你)?(先|从|优先)|最值得先|\bI (would |'d )?(recommend|suggest)\b|\brecommend(ed)? (starting|that you|the|you)\b|\bstart(ing)? with ["“]/i;
/** The words of an offer's label without its marks, such as "（推薦）": a reply that names the offer already recommends it. */
const labelCore = (label: string): string =>
  label.replace(/(?<![（(])[（(][^）)]*[）)]/g, "").replace(/[\s「」『』"“”]/g, "");
/** Whether a reply already recommends: it uses recommending wording, or it names the first offer (so "建議選「…」" counts). The eval check shares this. */
export function replyRecommends(reply: string, firstLabel: string): boolean {
  const core = labelCore(firstLabel);
  return RECOMMENDS.test(reply) || (!!core && reply.replace(/[\s「」『』"“”]/g, "").includes(core));
}

/**
 * The model cannot both keep a one-sentence reply and write a recommendation (they pull against each other), so the program writes it:
 * a reply with upgrade offers and no recommendation gets one sentence naming the first offer (the prompt puts the recommended one first).
 * Only in an interface language (the ones with a dictionary); an output-only language, or one that follows the input, keeps the reply.
 */
export function withUpgradeRecommendation(result: MapChatResult, language: ContentLanguage): MapChatResult {
  const first = result.upgrades?.[0];
  if (!first || !isUiLanguage(language)) return result;
  const reply = result.reply.trimEnd();
  if (replyRecommends(reply, first.label)) return result;
  const zh = instructionLanguageOf(language) === "zh";
  const stop = /[。.!?！？…」』"”)）]$/.test(reply) ? "" : zh ? "。" : ".";
  return {
    ...result,
    reply: `${reply}${stop}${zh ? "" : " "}${translate(language, "ui.map_chat_upgrade_recommend", first.label)}`
  };
}
