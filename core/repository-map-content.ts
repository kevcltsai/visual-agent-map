import type { MapDocument } from "../map-model";
import { rebaseLegacyAimNotePaths } from "./legacy-aim-paths";

/**
 * Point node paths, retained legacy AIM references and the files of canvas pictures (plain and annotated) at moved
 * files. A picture stores its vault path, so a map or folder rename that skipped it left the picture blank. Returns
 * whether anything changed.
 */
export function rebaseMapNotePaths(map: MapDocument, rebase: (path: string, nodeId?: string) => string): boolean {
  let changed = false;
  const move = (path: string): string => {
    const next = rebase(path);
    if (next !== path) changed = true;
    return next;
  };
  // A card's note stays a .md file: a map with any other node path cannot be read at all. A note renamed to another extension is left
  // where the map has it (its card shows "note missing", and renaming it back finds it again by its node id).
  for (const node of map.nodes) {
    const next = rebase(node.path, node.id);
    if (!next.endsWith(".md") || next === node.path) continue;
    node.path = next;
    changed = true;
  }
  for (const item of map.canvasItems ?? [])
    if ((item.kind === "image" || item.kind === "annotated-image") && "path" in item && typeof item.path === "string")
      item.path = move(item.path);
  if (map.aim) rebaseLegacyAimNotePaths(map.aim, move);
  return changed;
}
/** A rebase function that moves exactly one note path. */
export function moveNotePath(oldPath: string, newPath: string): (path: string) => string {
  return path => (path === oldPath ? newPath : path);
}
export function writeMapContent(content: string, map: MapDocument): string {
  return content
    .replace(/^# .*$/m, () => `# ${map.title.replace(/\n/g, " ")}`)
    .replace(/```agent-map\s*\n[\s\S]*?\n```/, () => `\`\`\`agent-map\n${JSON.stringify(map, null, 2)}\n\`\`\``);
}
/** Node id, x and y of every node, sorted by id: the part of a Map.md that a drag or a layout changes (viewport left out). */
export function coordinatePrint(map: MapDocument): string {
  const nodes = [...map.nodes].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  return JSON.stringify(nodes.map(node => [node.id, node.x, node.y]));
}
