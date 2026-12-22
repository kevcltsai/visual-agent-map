import { isUiLanguage, translate, type ContentLanguage } from "../../../i18n";
import type { MapChatResult } from "./step";
/** A new tree needs at least this many add_child (a new root among them) before a reply without offers gets the default ones. */
const DEFAULT_UPGRADE_MIN_CARDS = 5;
/** The kind of tree a request builds, from the user's words: the same four kinds as prompt rule 8. */
export const BOOK_REQUEST = /圖文書|图文书|繪本|绘本|圖解書|图解书|插圖書|插图书|picture book|illustrated book/i;
const ATOMIC_REQUEST = /原子(?:概念|化|想法|筆記|笔记)|atomic (?:idea|note|concept)/i;
const DECISION_REQUEST =
  /要不要|該不該|该不该|分析樹|分析树|決策(?!力)|决策(?!力)|取捨|取舍|抉擇|抉择|來判斷|来判断|幫我判斷|帮我判断|\bshould (?:i|we)\b|\bwhether\b|\bdecision\b|\bdecide\b|\bpros and cons\b/i;
/**
 * The program's own offers for a tree that was just built, when the model sent none (the product's default model leaves `upgrades` out about
 * one reply in three): two fixed offers of the tree's kind in the reply's language. Only for a finished new tree: nothing left in
 * `remaining`, changes requested (otherwise the actions are only suggestions), a new root and at least {@link DEFAULT_UPGRADE_MIN_CARDS}
 * cards. A language without a dictionary gets none. An offer the model sent is never replaced, and a reply that fails any condition is unchanged.
 */
export function withDefaultUpgrades(
  result: MapChatResult,
  message: string,
  language: ContentLanguage,
  webOff?: true
): MapChatResult {
  if (result.upgrades?.length || result.remaining || !result.changeRequested || !isUiLanguage(language)) return result;
  const cards = result.actions.filter(action => action.kind === "add_child");
  if (
    cards.length < DEFAULT_UPGRADE_MIN_CARDS ||
    !cards.some(action => action.kind === "add_child" && !action.parentId)
  )
    return result;
  const decided = cards.some(action => action.kind === "add_child" && action.topicKind === "conclusion");
  const kind = BOOK_REQUEST.test(message)
    ? "book"
    : ATOMIC_REQUEST.test(message)
      ? "atomic"
      : decided || DECISION_REQUEST.test(message)
        ? "decision"
        : "knowledge";
  // The decision tree's first offer goes online.
  const numbers = webOff && kind === "decision" ? ([2] as const) : ([1, 2] as const);
  const upgrades = numbers.map(number => ({
    label: translate(language, `ui.map_chat_default_upgrade_${kind}_${number}_label` as const),
    message: translate(language, `ui.map_chat_default_upgrade_${kind}_${number}_message` as const)
  }));
  return { ...result, upgrades };
}
