import type { MapDocument } from "../map-model";
import { parentPath } from "./repository-paths";

interface ReadableMap {
  path: string;
  map: Pick<MapDocument, "id" | "nodes">;
}

/**
 * True when the map at `mapPath` is a copy made by copying its folder outside Obsidian (Finder): another map has the same
 * id, and this map's cards still point into that other map's folder while that map's own cards stay in its folder.
 * A folder that was only moved or renamed has no second map with its id, so it is never taken for a copy.
 * `exists` answers whether a card note is in the vault.
 */
export function isFolderCopy(
  maps: readonly ReadableMap[],
  mapPath: string,
  exists: (path: string) => boolean
): boolean {
  const mine = maps.find(item => item.path === mapPath);
  if (!mine) return false;
  const inside = (root: string, path: string): boolean => path.startsWith(`${root}/`);
  const count = (item: ReadableMap, root: string, wantInside: boolean): number =>
    item.map.nodes.filter(node => exists(node.path) && inside(root, node.path) === wantInside).length;
  const myRoot = parentPath(mine.path);
  for (const other of maps) {
    if (other.path === mapPath || other.map.id !== mine.map.id) continue;
    const otherRoot = parentPath(other.path);
    const pointsAtOther = mine.map.nodes.some(node => exists(node.path) && inside(otherRoot, node.path));
    if (pointsAtOther && count(mine, myRoot, true) === 0 && count(other, otherRoot, true) > 0) return true;
  }
  return false;
}
