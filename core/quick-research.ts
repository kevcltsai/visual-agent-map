import type { MapChatAction } from "./steps/map-chat/step";

const QUICK = /快速研究|\bquick(?:ly)? research\b/gi;
const FULL =
  /(?:完整|深入|詳細|详细|仔細|仔细|徹底|彻底)地?研究|\b(?:full|deep|in-depth|thorough|detailed)(?:ly)? research\b/gi;
/** What turns the name after it down: only small words stand between, so 「不用太細 快速研究就好」 is still a request. */
const TURNED_DOWN =
  /(?:不要|不用|不需要|不必|不想|不是|無須|无须|(?<![分個个特類类區区])[別别])(?:再|只|用|做|跑|要|是|給我|给我|幫我|帮我|進行|进行|使用|選|选)*\s*$|\b(?:not|no|never|don['’]?t|without|instead of)(?: [a-z]+){0,4} ?$/i;
/** An earlier run is talked about: 「剛才的快速研究沒有核對來源」. */
const EARLIER = /(?:剛才|刚才|剛剛|刚刚|上次|上一次|之前|先前|前面)(?:那次)?的?\s*$|\b(?:last|previous|earlier) $/i;
/** The words after the name turn it down or say what was wrong with it. */
const FAULTED =
  /^\s*(?:的(?:結果|结果|答案|內容|内容))?(?:就|都|也|還是|还是|真的|根本|實在|实在)*(?:(?:不要|不用|不必|不需要)(?:了|吧|啦|$|[\s，,。.;；！!])|不夠|不够|不足|不行|不好|不準|不准|不對|不对|太(?:淺|浅|快|粗|簡單|简单|簡略|简略|短|少|籠統|笼统|草率|隨便|随便)|(?:沒有|没有|沒|没)(?:核對|核对|查|找|寫|写|回答|說|说|列|附|用))|^ (?:was|were|is|isn['’]t|wasn['’]t|did|didn['’]t|does|doesn['’]t|had|has|missed|failed)\b/i;

function named(words: string, name: RegExp): boolean {
  return [...words.matchAll(name)].some(match => {
    // Only the sentence part the name stands in: a comma ends what a "not" governs.
    const before =
      words
        .slice(0, match.index)
        .split(/[，,。.;；：:！!？?\n]/)
        .at(-1) ?? "";
    const after = words.slice(match.index + match[0].length);
    return !TURNED_DOWN.test(before) && !EARLIER.test(before) && !FAULTED.test(after);
  });
}
/**
 * The user asks for 快速研究 by name (the card menu's own name). Naming a fuller research as well ("快速研究 A，深入研究 B") is not
 * taken as one: the reply cannot say which card gets which, and the fuller one loses nothing they asked for.
 */
export function asksQuickResearch(userWords: string): boolean {
  return named(userWords, QUICK) && !named(userWords, FULL);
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
