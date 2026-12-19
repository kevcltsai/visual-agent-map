import type { MapDocument } from "../map-model";

/**
 * Which notes a rebuild of derived data may rewrite. There is no default: "all" reads every VAM note of the vault (seconds
 * on a large one), so a change to one map names that map and "all" is for first setup and the owner's Refresh command.
 */
export type RebuildScope =
  | "all"
  | {
      /** Folders. A map's own folder stands for the whole map, as `mapIds` does. */
      roots: string[];
      paths?: Iterable<string>;
      /** Maps by id: their cards, and the notes kept anywhere that belong to them (parked or archived elsewhere). */
      mapIds?: Iterable<string>;
      onWrite?: (path: string, before: string, after: string) => void;
    };

/**
 * The notes of one map whose derived fields a change can alter: a note's references name its map, its parent, its children
 * (in order) and its relations, so only a card for which one of those differs. A card added or taken off counts, a card
 * only moved on the canvas does not. A change of the map's own name or kind reaches every card.
 */
export function changedNotePaths(before: MapDocument, after: MapDocument): string[] {
  const all = [...new Set([...before.nodes, ...after.nodes].map(node => node.path))];
  const whole = (map: MapDocument): string => JSON.stringify([map.id, map.title, map.aim, map.outputLanguage]);
  if (whole(before) !== whole(after)) return all;
  const links = (map: MapDocument): Map<string, string> => {
    const paths = new Map(map.nodes.map(node => [node.id, node.path]));
    const near = new Map<string, unknown[]>(map.nodes.map(node => [node.path, [node.id]]));
    const note = (id: string | null | undefined, value: unknown): void => {
      near.get(paths.get(id ?? "") ?? "")?.push(value);
    };
    for (const node of map.nodes) {
      note(node.id, ["parent", paths.get(node.parentId ?? "")]);
      note(node.parentId, ["child", node.path]);
    }
    for (const relation of map.topicRelations ?? []) {
      const value = [relation.kind, paths.get(relation.from), paths.get(relation.to)];
      note(relation.from, value);
      note(relation.to, value);
    }
    return new Map([...near].map(([path, values]) => [path, JSON.stringify(values)]));
  };
  const was = links(before),
    is = links(after);
  return all.filter(path => was.get(path) !== is.get(path));
}
