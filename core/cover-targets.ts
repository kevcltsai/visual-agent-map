import { subtreeIds } from "./subtree-ids";
import type { CoverTargets } from "./steps/cover-search/step";
import type { MapChatAction } from "./steps/map-chat/step";

export type RunMapAction = Extract<MapChatAction, { kind: "run_map_action" }>;
/** Whether a card may get a cover: it has none, it has one, it is not to be touched (cover turned off, AI lock), or its tree shows a tab. */
export type CoverStand = "open" | "has" | "never" | "tab";

/**
 * The cards a find_covers works on. "All" and "branch" are worked out here from the map, never from the list the model wrote, so no
 * card is left out; a card with a cover stays out unless the user asked for new ones. A card the
 * same reply makes (`new:<ref>`) is not on the map yet and passes.
 */
export function coverTargets(
  nodes: readonly { id: string; parentId: string | null }[],
  action: Pick<RunMapAction, "nodeIds" | "all" | "branch" | "rewrite">,
  selected: readonly string[],
  standOf: (id: string) => CoverStand
): CoverTargets {
  const known = new Set(nodes.map(node => node.id));
  const named = action.nodeIds.length ? action.nodeIds : selected;
  const wanted = action.all ? [...known] : [...(action.branch ? subtreeIds(nodes, named) : new Set(named))];
  if (action.all) wanted.push(...action.nodeIds.filter(id => !known.has(id)));
  const out: CoverTargets = { ids: [], replaced: 0, kept: 0, never: [], tab: [] };
  for (const id of wanted) {
    const stand = known.has(id) ? standOf(id) : "open";
    if (stand === "never" || stand === "tab") out[stand].push(id);
    else if (stand === "has" && !action.rewrite) out.kept++;
    else {
      out.ids.push(id);
      if (stand === "has") out.replaced++;
    }
  }
  return out;
}

/** How many cards the find_covers of a reply work on; `selectedCount` stands in for an action that names none. */
export function coverCount(actions: readonly MapChatAction[], selectedCount: number): number {
  let cards = 0;
  for (const action of actions)
    if (action.kind === "run_map_action" && action.action === "find_covers")
      cards += action.covers?.ids.length ?? (action.nodeIds.length || selectedCount);
  return cards;
}

/** What the find_covers of a reply leave alone and what they replace, for the plan that asks first. */
export function coverSides(actions: readonly MapChatAction[]): {
  replaced: number;
  kept: number;
  never: number;
  tab: number;
} {
  const sides = { replaced: 0, kept: 0, never: 0, tab: 0 };
  for (const action of actions)
    if (action.kind === "run_map_action" && action.covers) {
      sides.replaced += action.covers.replaced;
      sides.kept += action.covers.kept;
      sides.never += action.covers.never.length;
      sides.tab += action.covers.tab.length;
    }
  return sides;
}
