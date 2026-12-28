import type { TFile, Vault } from "obsidian";
import { parseMap, type MapDocument } from "../map-model";
import { mapCards, readCardData } from "./card-data";
import { mapJson, writeMapPage } from "./map-page";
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
/** `hasNote`: which cards of a map that keeps its own data can be linked in its list. */
export function writeMapContent(content: string, map: MapDocument, hasNote: (path: string) => boolean): string {
  const keeps = readCardData(content).state !== "none";
  const text = content
    .replace(/^# .*$/m, () => `# ${map.title.replace(/\n/g, " ")}`)
    .replace(
      /```agent-map\s*\n[\s\S]*?\n```/,
      () => `\`\`\`agent-map\n${keeps ? mapJson(map) : JSON.stringify(map, null, 2)}\n\`\`\``
    );
  return keeps ? writeMapPage(text, mapCards(content), map, hasNote) : text;
}
/**
 * Links the cards that have only their name in the list of the map `file`, though their note is there: the map was saved while the note
 * was elsewhere (an undo brings the map back first).
 */
export async function relist(vault: Vault, file: TFile, hasNote: (path: string) => boolean): Promise<void> {
  const listed = (content: string): string => writeMapContent(content, parseMap(content), hasNote);
  // Never the other way: a note that is not here may only not have arrived yet (Sync).
  const links = (text: string): number => text.split("- [[").length;
  const content = await vault.read(file);
  if (links(listed(content)) > links(content)) await vault.process(file, listed);
}
/** Node id, x and y of every node, sorted by id: the part of a Map.md that a drag or a layout changes (viewport left out). */
export function coordinatePrint(map: MapDocument): string {
  const nodes = [...map.nodes].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  return JSON.stringify(nodes.map(node => [node.id, node.x, node.y]));
}
