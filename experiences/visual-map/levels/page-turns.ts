// The pages of 「閱讀」 in the order of the map, for going to the one before and the one after.
import type { LevelTree } from "./level-tree";

export interface PagesLook {
  /** One card as one page, with the cards below it on it. */
  flows: boolean;
  readsText: boolean;
  /** The card has a text of its own. */
  own: (id: string) => boolean;
}
/** The cards of a tree from its topic down, or with groups those, or the texts alone. */
function pagesOf(trees: ReadonlyMap<string, { tree: LevelTree }>, { flows, readsText, own }: PagesLook): string[] {
  return [...trees].flatMap(([rootId, { tree }]) => {
    const under = (id: string): string[] => [id, ...tree.reads(id).flatMap(under)];
    if (flows && !readsText) return [rootId, ...tree.reads(rootId)].filter(id => tree.there(id).length);
    return flows ? under(rootId).filter(own) : under(rootId);
  });
}
/** The page before this one, or after it; null at either end. */
export function pageNextTo(
  trees: ReadonlyMap<string, { tree: LevelTree }>,
  look: PagesLook,
  at: string | null,
  by: 1 | -1
): string | null {
  const pages = pagesOf(trees, look);
  const here = at === null ? -1 : pages.indexOf(at);
  return here < 0 ? null : (pages[here + by] ?? null);
}
