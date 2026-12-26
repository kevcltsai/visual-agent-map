import { subtreeIds } from "./subtree-ids";
import type { MapChatAction } from "./steps/map-chat/step";

export type RunMapAction = Extract<MapChatAction, { kind: "run_map_action" }>;
/** Whether a card may get a cover: it has none, it has one, or it is not to be touched (cover turned off, AI lock, a tab). */
export type CoverStand = "open" | "has" | "never";

/**
 * The cards a find_covers works on. "All" and "branch" are worked out here from the map, never from the list the model wrote, so no
 * card is left out; a card with a cover stays out unless the user asked for new ones. `kept`: how many stay as they are. A card the
 * same reply makes (`new:<ref>`) is not on the map yet and passes.
 */
export function coverTargets(
  nodes: readonly { id: string; parentId: string | null }[],
  action: Pick<RunMapAction, "nodeIds" | "all" | "branch" | "rewrite">,
  selected: readonly string[],
  standOf: (id: string) => CoverStand
): { ids: string[]; kept: number } {
  const known = new Set(nodes.map(node => node.id));
  const named = action.nodeIds.length ? action.nodeIds : selected;
  const wanted = action.all ? [...known] : [...(action.branch ? subtreeIds(nodes, named) : new Set(named))];
  if (action.all) wanted.push(...action.nodeIds.filter(id => !known.has(id)));
  const ids = wanted.filter(id => {
    const stand = known.has(id) ? standOf(id) : "open";
    return stand === "open" || (stand === "has" && !!action.rewrite);
  });
  return { ids, kept: wanted.length - ids.length };
}

/** How many cards the find_covers of a reply work on; `selectedCount` stands in for an action that names none. */
export function coverCount(actions: readonly MapChatAction[], selectedCount: number): number {
  let cards = 0;
  for (const action of actions)
    if (action.kind === "run_map_action" && action.action === "find_covers")
      cards += action.covers?.ids.length ?? (action.nodeIds.length || selectedCount);
  return cards;
}
