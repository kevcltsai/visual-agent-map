import { inertRecord } from "./inert-code";
import type { TFile, Vault } from "obsidian";
import type { NoteLanguage } from "../i18n";
import { parseMap, serializeMap, type MapDocument } from "../map-model";
import type { CardStore } from "./card-store";
import { mapCards, readCardData, withCardBlock, writeCardData, type CardProps } from "./card-data";
import { splitFrontmatter } from "./link-rewrite";
import { linksParents, listedLinks, mapJson, PARENT_LINKS_KEY, writeMapPage } from "./map-page";
import { setFrontmatterKeys } from "./repository-frontmatter";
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
  // Another program may have turned the line ends of the file: read as one kind, and written as it has them.
  if (keeps && content.includes("\r\n")) {
    const text = writeMapContent(content.replace(/\r\n/g, "\n"), map, hasNote);
    return /^[^\n]*\r\n/.test(content) ? text.replace(/\n/g, "\r\n") : text;
  }
  // The first line that starts so may be a comment in the properties.
  const { head, body } = splitFrontmatter(content);
  const title = body.replace(/^# .*$/m, () => `# ${map.title.replace(/\n/g, " ")}`);
  // What the AI said of a book is kept here too, and a Templater tag runs in any file.
  const held = map.bookPipeline ? { ...map, bookPipeline: inertRecord(map.bookPipeline) } : map;
  const data = keeps ? mapJson(held) : JSON.stringify(held, null, 2);
  const text = head + title.replace(/```agent-map\s*\n[\s\S]*?\n```/, () => `\`\`\`agent-map\n${data}\n\`\`\``);
  return keeps ? writeMapPage(text, mapCards(content), map, hasNote) : text;
}
/** What is known when a new map is made: `data` of its cards, or `fromMapId`, the map its cards are taken from. */
export interface NewMap {
  data?: ReadonlyMap<string, CardProps>;
  fromMapId?: string;
}
/**
 * The file of a new map. It keeps the data of its cards itself, unless they come from a map that does not: so both read the same on a
 * computer with an older VAM. Notes that are on it already give theirs up with their next write.
 */
export function newMapContent(
  cards: CardStore,
  map: MapDocument,
  language: NoteLanguage,
  hasNote: (path: string) => boolean,
  { data, fromMapId }: NewMap = {}
): string {
  const content = serializeMap(map, language);
  if (!cards.active || map.aim || (fromMapId !== undefined && !cards.keepsMap(fromMapId))) return content;
  if (!data) cards.enter(map.nodes.map(node => node.path));
  const kept = writeCardData(withCardBlock(content), data ?? new Map());
  return writeMapContent(withParentLinks(kept, cards.linksParents()), map, hasNote);
}
/** The file of a map that keeps its own data with only its list written anew, and `on`: whether its notes link to the card above. */
export function relinked(content: string, on: boolean, hasNote: (path: string) => boolean): string {
  if (content.includes("\r\n")) {
    const text = relinked(content.replace(/\r\n/g, "\n"), on, hasNote);
    return /^[^\n]*\r\n/.test(content) ? text.replace(/\n/g, "\r\n") : text;
  }
  return writeMapPage(withParentLinks(content, on), mapCards(content), parseMap(content), hasNote);
}
/** The map file told whether the notes of its cards link to the card above; its list follows with {@link writeMapContent}. */
export const withParentLinks = (content: string, on: boolean): string =>
  linksParents(content) === on ? content : setFrontmatterKeys(content, { [PARENT_LINKS_KEY]: on || null });
/**
 * Links the cards that have only their name in the list of the map `file`, though their note is there: the map was saved while the note
 * was elsewhere (an undo brings the map back first).
 */
export async function relist(vault: Vault, file: TFile, hasNote: (path: string) => boolean): Promise<void> {
  const listed = (content: string): string => writeMapContent(content, parseMap(content), hasNote);
  // Never the other way: a note that is not here may only not have arrived yet (Sync).
  const content = await vault.read(file);
  if (listedLinks(listed(content)) > listedLinks(content)) await vault.process(file, listed);
}
/** Node id, x and y of every node, sorted by id: the part of a Map.md that a drag or a layout changes (viewport left out). */
export function coordinatePrint(map: MapDocument): string {
  const nodes = [...map.nodes].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  return JSON.stringify(nodes.map(node => [node.id, node.x, node.y]));
}
