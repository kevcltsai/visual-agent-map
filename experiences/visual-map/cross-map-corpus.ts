/**
 * The cards the cross-map search reads (P4.2), on demand only: nothing is indexed in the background and nothing is written. A card
 * is in the corpus under the same four conditions (a note backup is never a map) as a knowledge reference (P4.3): its map carries the marker, the map's own
 * `map.id` is usable (present and held by no other marked map: an id two maps share cannot tell them apart), the card exists in
 * that map as just read, and its note is not an archived VAM note. Titles and text are folded once, here, when they are read; a
 * search then only compares strings. Pure: the vault is reached only through the `KnowledgeRefIO` the caller passes.
 */
import { foldSearchText } from "../../i18n/han-fold";
import { isNoteBackupPath } from "../../core/blocks/block-files";
import { NOTE_READS, mapPool } from "../../core/map-pool";
import { readAiLocked } from "../../note-values";
import { isArchivedVamNote } from "./archived-note";
import type { KnowledgeRefIO } from "./knowledge-refs";

export { foldSearchText } from "../../i18n/han-fold";

export interface CorpusCard {
  mapId: string;
  mapPath: string;
  mapTitle: string;
  nodeId: string;
  notePath: string;
  title: string;
  foldedTitle: string;
  foldedBody: string;
  /** The topic above everything this card belongs to (its own id when it is that topic). */
  rootId?: string;
  /** The note carries `ai-locked`: the cross-map search still lists it, an automatic find does not bring it to the AI. */
  aiLocked: boolean;
}

/** Hits shown at once; the total is still counted and said. */
export const CROSS_MAP_RESULT_LIMIT = 50;

type MapRead = NonNullable<Awaited<ReturnType<KnowledgeRefIO["readMap"]>>>;
type NoteText = Pick<CorpusCard, "title" | "foldedTitle" | "foldedBody">;

/**
 * What was read from the files, kept per file so that the next load reads only the ones that changed. Only file content is kept:
 * which files are maps, whether an id is shared, and a note's archive and AI-lock state are judged again by every load. A file that
 * could not be read is not kept, so the next load tries it again.
 */
export class CorpusReads {
  maps = new Map<string, MapRead | null>();
  notes = new Map<string, NoteText | null>();
  /** The files the last load depended on (maps and the notes of their cards, also missing ones), and the folders of its maps. */
  files = new Set<string>();
  folders: string[] = [];
  /** The titles of every readable map of the last load, in path order. */
  titles: string[] = [];

  forget(paths: Iterable<string>): void {
    for (const path of paths) {
      if (this.maps.has(path)) this.maps.set(path, null);
      if (this.notes.has(path)) this.notes.set(path, null);
    }
  }

  /** Whether a change of one of these files can change what the last load gave: a map, a card note, or any file in a map's folder. */
  touchedBy(paths: Iterable<string>): boolean {
    for (const path of paths)
      if (this.files.has(path) || this.folders.some(folder => path.startsWith(folder))) return true;
    return false;
  }

  /** Records what a finished load read, and lets go of files no map names any more. */
  loaded(mapPaths: readonly string[], maps: readonly (MapRead | null)[]): void {
    this.files = new Set(mapPaths);
    for (const map of maps) for (const node of map?.nodes ?? []) this.files.add(node.path);
    this.folders = [...new Set(mapPaths.map(path => `${path.slice(0, Math.max(0, path.lastIndexOf("/")))}/`))];
    this.titles = maps.flatMap(map => (map ? [map.title] : []));
    this.maps = new Map([...this.maps].filter(([path]) => this.files.has(path)));
    this.notes = new Map([...this.notes].filter(([path]) => this.files.has(path)));
  }
}

/** The topic at the top of each card's branch; a card whose parents run in a circle or are gone ends where the way up ends. */
function rootFinder(nodes: MapRead["nodes"]): (id: string) => string {
  const parents = new Map(nodes.map(node => [node.id, node.parentId]));
  return id => {
    const seen = new Set([id]);
    for (let up = parents.get(id); up && parents.has(up) && !seen.has(up); up = parents.get(up)) {
      seen.add(up);
      id = up;
    }
    return id;
  };
}

/**
 * Every authorised card of every marked map. With `kept`, files it already holds are not read again. An abort stops the reading
 * before the next read and gives `[]`: the caller drops whatever it was waiting for.
 */
export async function loadAuthorizedCards(
  io: KnowledgeRefIO,
  signal: AbortSignal,
  kept = new CorpusReads()
): Promise<CorpusCard[]> {
  if (signal.aborted) return [];
  const paths = [...new Set(await io.mapPaths())].filter(path => !isNoteBackupPath(path));
  const maps = await mapPool(paths, NOTE_READS, async path => {
    if (signal.aborted) return null;
    const held = kept.maps.get(path);
    if (held) return held;
    const map = await io.readMap(path).catch(() => null);
    if (!map) return null;
    // Only what the corpus needs: a whole map document is not kept in memory.
    const read = {
      id: map.id,
      title: map.title,
      nodes: map.nodes.map(({ id, path, parentId }) => ({ id, path, parentId }))
    };
    kept.maps.set(path, read);
    return read;
  });
  const holders = new Map<string, number>();
  for (const map of maps) if (map) holders.set(map.id, (holders.get(map.id) ?? 0) + 1);
  const nodes = maps.flatMap((map, index) => {
    if (!map || typeof map.id !== "string" || !map.id || holders.get(map.id) !== 1) return [];
    const rootOf = rootFinder(map.nodes);
    return map.nodes.map(node => ({ node, map, mapPath: paths[index], rootId: rootOf(node.id) }));
  });
  const cards = await mapPool(nodes, NOTE_READS, async ({ node, map, mapPath, rootId }): Promise<CorpusCard | null> => {
    if (signal.aborted) return null;
    const fm = await io.noteFrontmatter(node.path).catch(() => null);
    if (signal.aborted || isArchivedVamNote(node.path, fm)) return null;
    let text = kept.notes.get(node.path);
    if (!text) {
      const note = await io.readNote(node.path).catch(() => null);
      if (!note) return null;
      text = {
        title: note.title,
        foldedTitle: foldSearchText(note.title),
        foldedBody: foldSearchText(`${note.summary}\n${note.detail}`)
      };
      kept.notes.set(node.path, text);
    }
    return {
      mapId: map.id,
      mapPath,
      mapTitle: map.title,
      nodeId: node.id,
      notePath: node.path,
      ...text,
      rootId,
      aiLocked: fm ? readAiLocked(fm) : false
    };
  });
  if (signal.aborted) return [];
  kept.loaded(paths, maps);
  return cards.filter(card => card !== null);
}

export interface CorpusHits {
  hits: CorpusCard[];
  /** Every match, also those past the shown limit. */
  total: number;
}

/** Cards whose title or text contains the query (folded literal substring): title hits first, then text-only hits. */
export function searchCorpus(cards: readonly CorpusCard[], query: string, limit = CROSS_MAP_RESULT_LIMIT): CorpusHits {
  const needle = foldSearchText(query.trim());
  if (!needle) return { hits: [], total: 0 };
  const inTitle: CorpusCard[] = [];
  const inBody: CorpusCard[] = [];
  for (const card of cards) {
    if (card.foldedTitle.includes(needle)) inTitle.push(card);
    else if (card.foldedBody.includes(needle)) inBody.push(card);
  }
  const all = [...inTitle, ...inBody];
  return { hits: all.slice(0, limit), total: all.length };
}
