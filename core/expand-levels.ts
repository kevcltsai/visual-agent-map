/**
 * How many levels an AI expand of a card adds (Kevin 2026-12-20, option A): the first build of a tree stays whole; a card that
 * already has a parent grows one complete level, unless the user named a number of levels or asked for the whole branch.
 * The program decides this, not the model: the outline request asks for one level and the writer keeps only that level.
 */
export type ExpandLevels = number | "full";

/** The most levels a named number may ask for (a larger number reads as the whole branch). */
const LEVEL_LIMIT = 5;

const NUMBER_WORDS: Record<string, number> = {
  一: 1,
  二: 2,
  兩: 2,
  两: 2,
  三: 3,
  四: 4,
  五: 5,
  one: 1,
  two: 2,
  three: 3,
  four: 4,
  five: 5
};

/** Words that ask for the whole branch at once: "to the bottom", "all levels", "fully". */
const FULL_WORDS =
  /拆到底|展開到底|展开到底|長到底|长到底|一路往下|所有層|所有层|全部層|全部层|每一層都|每一层都|長完整|长完整|完整展開|完整展开|全部展開|全部展开|all (?:the )?levels|all the way down|fully|to the bottom|every level/i;

/** The number of levels the user's own words name ("兩層", "3 levels"), "full" for the whole branch; undefined when they name none. */
export function requestedLevels(text: string): ExpandLevels | undefined {
  const words = text.trim();
  if (!words) return undefined;
  if (FULL_WORDS.test(words)) return "full";
  // "一層一層往下" and "一層層" describe going down level after level, not one level: they name no number.
  const named = /((?<!\d)\d+|[一二兩两三四五])\s*(?:層|层)|((?<!\d)\d+|one|two|three|four|five)\s+levels?\b/i.exec(
    words.replace(/[一二兩两三四五\d]\s*[層层]\s*(?:[一二兩两三四五\d]\s*)?[層层]/g, "")
  );
  if (!named) return undefined;
  const raw = (named[1] ?? named[2] ?? "").toLowerCase();
  const count = /^\d+$/.test(raw) ? Number(raw) : NUMBER_WORDS[raw];
  if (!count || count < 1) return undefined;
  return count > LEVEL_LIMIT ? "full" : count;
}

/** The map chat's `levels` field: 0 = not named, -1 = the whole branch, N = that many levels. */
export function levelsFromAction(levels: number | undefined): ExpandLevels | undefined {
  if (levels === undefined || levels === 0 || !Number.isInteger(levels)) return undefined;
  if (levels < 0) return "full";
  return levels > LEVEL_LIMIT ? "full" : levels;
}

/**
 * The levels one expand adds: what was asked (by the action, else by the words), else the whole tree for a root card (the first
 * build of a tree) and for a picture book's map, and one level for every other card.
 */
export function expandDepth(input: {
  asked?: ExpandLevels;
  direction: string;
  isRoot: boolean;
  inBook: boolean;
}): ExpandLevels {
  if (input.asked !== undefined) return input.asked;
  const named = requestedLevels(input.direction);
  if (named !== undefined) return named;
  return input.isRoot || input.inBook ? "full" : 1;
}

/** The proposals within `depth` levels under the root (a proposal's `parentKey` is "" right under the root). */
export function withinLevels<T extends { key?: string; parentKey?: string }>(items: T[], depth: ExpandLevels): T[] {
  if (depth === "full") return items;
  const parentOf = new Map(items.map(item => [item.key ?? "", item.parentKey ?? ""]));
  const levelOf = (item: T): number => {
    let level = 1;
    let parent = item.parentKey ?? "";
    while (parent && level <= depth) {
      level++;
      parent = parentOf.get(parent) ?? "";
    }
    return level;
  };
  return items.filter(item => levelOf(item) <= depth);
}
