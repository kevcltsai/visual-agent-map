import type { MapChatAction } from "./steps/map-chat/step";

const QUICK = /快速研究|\bquick(?:ly)? research\b/gi;
/** Words before the name that turn it down, or that ask about the feature instead of using it. */
const NOT_QUICK =
  /(?:不要|不用|不是|不想|別|别|而不是|\bnot?\b|\bno\b|\bdon['’]?t\b|\bwithout\b|\binstead of\b)[^。，,.;；\n]{0,6}$/i;
/**
 * The user named 快速研究 (the card menu's own name) in this request: the research they get is that one, not the full one, which takes
 * longer and uses more. The program decides it from `userWords`, as it does for pictures, so no prompt is needed. Naming the full
 * research as well leaves the reply as it is.
 */
export function applyUserQuickResearch(actions: readonly MapChatAction[], userWords: string): MapChatAction[] {
  const asked = [...userWords.matchAll(QUICK)].some(({ index }) => !NOT_QUICK.test(userWords.slice(0, index)));
  if (!asked || /完整研究|\bfull research\b/i.test(userWords)) return [...actions];
  return actions.map(action =>
    action.kind === "run_map_action" && action.action === "research_standard"
      ? { ...action, quick: true as const }
      : action
  );
}
