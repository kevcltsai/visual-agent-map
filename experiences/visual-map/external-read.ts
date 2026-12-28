import { abortError as aborted } from "../../core/abort";
import { mapPool, NOTE_READS } from "../../core/map-pool";
import { legacyNoteWithoutManaged } from "../../core/legacy-ai-card";
import { mapCards, readCardData, readNoteText, withoutCardBlock, type CardProps } from "../../core/card-data";
import { isMapFile, noteAuthor } from "../../core/note-author";
import {
  AUTHOR_ORDER,
  notePicker,
  PICK_CHARACTER_LIMIT,
  PICK_MAX_NOTES,
  PICK_NOTE_CHARACTER_LIMIT,
  type MeasuredNote,
  type PickTopic
} from "../../core/source-pick";
import type { ReferenceDocument, ReferenceGroup } from "../../ai/reference-materials";
import {
  cleanExternalInput,
  ExternalSourceError,
  listExternalSource,
  readExternalFile,
  scrubExternalPaths,
  type ExternalFile,
  type ExternalListing,
  type ExternalScope,
  type ExternalSkip,
  type ExternalSource
} from "./external-sources";

/** What one run read of a source, for the data sources panel. Names are relative to the source; never a path of the computer. */
export interface ExternalRead {
  read: { name: string; part: boolean }[];
  /** Notes that could not be opened when it came to reading them. */
  failed: string[];
  /** How many notes were there to read, those that could not be opened among them. */
  total: number;
}

export interface ExternalReadRequest {
  scope: ExternalScope;
  signal: AbortSignal;
  /** Every root of the map's external folders: taken out of all text. */
  roots: readonly string[];
  /** What the task is about: one topic, or one per card of a batch (`card`). */
  topics: readonly (PickTopic & { card?: string })[];
  /** Whether these notes, whole, go into one request of the task that asks. */
  fits(texts: readonly string[]): boolean;
  /** Other sources go along: the picked notes take half the room. */
  beside: boolean;
  /** This vault's own notes, searched together with the folders outside it. */
  own?: NotePlace;
  /** Folders and maps of this vault that are too much to go in whole: searched too. */
  places?: readonly NotePlace[];
}

/** A note in a place that is searched: `key` is one of a kind, `stamp` changes with its text, `name` is its path in that place. */
export interface PlacedNote {
  key: string;
  name: string;
  stamp: string;
  /** The time of the last change, where notes are taken by it. */
  changed?: number;
}
/** Where notes are picked from: a folder outside the vault, or this vault. */
export interface NotePlace {
  label: string;
  files: readonly PlacedNote[];
  /** A note's text, read anew; undefined when it cannot be read. `roots`: folders of this computer to take out of it. */
  text(note: PlacedNote, request: Pick<ExternalReadRequest, "signal" | "roots">): Promise<string | undefined>;
  document(note: PlacedNote, content: string): ReferenceDocument;
  group(documents: ReferenceDocument[]): ReferenceGroup;
  /**
   * The user chose this place itself, so a message no note of it matches (「整理這個資料夾」) still gets some: its notes in this order,
   * as many as fit. Absent: nothing that fits, nothing goes in.
   */
  otherwise?: readonly PlacedNote[];
}

/** More than this many bytes fits no request of any task, so nothing is read to find out. */
const NEVER_WHOLE_BYTES = 600_000;

interface OpenSource {
  source: ExternalSource;
  listing: ExternalListing;
}
interface Candidate {
  place: NotePlace;
  file: PlacedNote;
  note: MeasuredNote;
}

/** The map files of a folder that is read, each opened once: who wrote a card stands in its map, not in the note. */
class FolderMaps {
  private static readonly of = new WeakMap<ExternalListing, FolderMaps>();
  static in(listing: ExternalListing): FolderMaps {
    const maps = this.of.get(listing) ?? new FolderMaps(listing);
    this.of.set(listing, maps);
    return maps;
  }
  private readonly files: ReadonlyMap<string, ExternalFile>;
  private readonly cards = new Map<string, Promise<ReadonlyMap<string, CardProps>>>();
  private constructor(private readonly listing: ExternalListing) {
    const maps = listing.files.filter(file => /(?:^|\/)Map\.md$/.test(file.relative));
    this.files = new Map(maps.map(file => [file.relative, file]));
  }

  /** The note of a card joined with what its map keeps of it (core/card-store.ts). Without its map here, nobody knows who wrote it. */
  async joined(content: string, note: ExternalFile): Promise<string> {
    if (!/^agent-map-node:/m.test(content)) return content;
    // <map folder>/Notes/<card>.md, or Unassigned/ or Archive/ beside it.
    const map = this.files.get([...note.relative.split("/").slice(0, -2), "Map.md"].join("/"));
    if (!map) return content;
    const cards = this.cards.get(map.relative) ?? this.read(map);
    this.cards.set(map.relative, cards);
    try {
      const props = (await cards).get(note.relative.split("/").slice(-2).join("/"));
      return props ? readNoteText(content, props) : content;
    } catch {
      return content;
    }
  }

  private async read(map: ExternalFile): Promise<ReadonlyMap<string, CardProps>> {
    try {
      const text = await readExternalFile(map.absolute, this.listing.real);
      const { cards } = readCardData(text);
      // By the place of the note, as in this vault: its own `node-id` may be another card's. The folder read may lie anywhere in its vault.
      const at = (path: string): string => path.split("/").slice(-2).join("/");
      return new Map(
        mapCards(text).nodes.flatMap(({ id, path }) => (cards.has(id) ? [[at(path), cards.get(id)!]] : []))
      );
    } catch {
      return new Map();
    }
  }
}

/** One note's text, ready for a request: no managed parts and no path of this computer. A note that cannot be read is undefined. */
async function noteText(
  file: ExternalFile,
  { source, listing }: OpenSource,
  { signal, roots }: Pick<ExternalReadRequest, "signal" | "roots">
): Promise<string | undefined> {
  if (signal.aborted) throw aborted();
  try {
    const stored = await readExternalFile(file.absolute, listing.real);
    const content = isMapFile(stored) ? withoutCardBlock(stored) : await FolderMaps.in(listing).joined(stored, file);
    const own = [source.path, cleanExternalInput(source.path), listing.real, ...roots];
    return scrubExternalPaths(legacyNoteWithoutManaged(content), own);
  } catch (error) {
    if (error instanceof ExternalSourceError) return undefined;
    throw error;
  }
}

/**
 * The texts of the last search, so the next chat message does not open thousands of notes again. Only for choosing: a chosen note is
 * always read anew, with every check. Let go ten minutes after the last use.
 */
const KEPT_CHARACTERS = 40_000_000;
const KEPT_MS = 10 * 60_000;
let kept = new Map<string, { stamp: string; text: string }>();
let keptTimer: number | undefined;
function keepTexts(texts: typeof kept): void {
  let room = KEPT_CHARACTERS;
  kept = new Map([...texts].filter(([, { text }]) => (room -= text.length) >= 0));
  window.clearTimeout(keptTimer);
  keptTimer = window.setTimeout(() => (kept = new Map()), KEPT_MS);
}

/** Named `label/relative path` (`external: true`, so the citation is that plain text). */
function documentOf(source: ExternalSource, file: ExternalFile, content: string, byAi: boolean): ReferenceDocument {
  const path = `${source.label}/${file.relative}`;
  return { path, content, external: true, key: `external:${path}`, ...(byAi ? { byAi: true as const } : {}) };
}
const groupOf = (source: ExternalSource, documents: ReferenceDocument[], picked: boolean): ReferenceGroup => ({
  id: `external:${source.label}`,
  name: source.label,
  location: source.label,
  documents,
  ...(picked ? { picked: true as const } : {})
});

export const newestFirst = (notes: readonly PlacedNote[]): PlacedNote[] =>
  [...notes].sort((a, b) => (b.changed ?? 0) - (a.changed ?? 0));

function externalPlace(item: OpenSource): NotePlace {
  const files = new Map(item.listing.files.map(file => [file.absolute, file]));
  const placed = item.listing.files.map(file => ({
    key: file.absolute,
    name: file.relative,
    stamp: file.stamp,
    changed: file.changed
  }));
  return {
    label: item.source.label,
    files: placed,
    ...(item.source.auto ? {} : { otherwise: newestFirst(placed) }),
    text: (note, request) => noteText(files.get(note.key)!, item, request),
    document: (note, content) => documentOf(item.source, files.get(note.key)!, content, false),
    group: documents => groupOf(item.source, documents, true)
  };
}

/**
 * The reference groups of a map's external folders. Folders the user added here go in whole while they fit a request, as they always
 * did; everything else (more than that, or a vault that came with a new map) is searched for the notes that bear on the task. No AI
 * takes part. A folder that cannot be read at all is in `unreadable`; a single note that cannot is left out and named in `reads`.
 */
export async function readExternalSources(
  sources: readonly ExternalSource[],
  request: ExternalReadRequest
): Promise<{ groups: ReferenceGroup[]; unreadable: ExternalSource[]; reads: Map<string, ExternalRead> }> {
  const { signal, scope } = request;
  const opened: OpenSource[] = [];
  const unreadable: ExternalSource[] = [];
  for (const source of sources) {
    try {
      opened.push({ source, listing: await listExternalSource(source, scope, signal) });
    } catch (error) {
      if (!(error instanceof ExternalSourceError)) throw error;
      unreadable.push(source);
    }
  }
  const reads = new Map<string, ExternalRead>();
  const whole = await wholeSources(
    opened.filter(item => !item.source.auto),
    request
  );
  const groups = whole?.groups ?? [];
  whole?.reads.forEach((read, label) => reads.set(label, read));
  const searched = (whole ? opened.filter(item => item.source.auto) : opened).map(externalPlace);
  searched.unshift(...(request.own ? [request.own] : []), ...(request.places ?? []));
  if (searched.length)
    groups.push(...(await pickedNotes(searched, { ...request, beside: request.beside || !!groups.length }, reads)));
  if (signal.aborted) throw aborted();
  return { groups, unreadable, reads };
}

/** Every note of the folders, or null when they are too much for one request. */
async function wholeSources(
  opened: readonly OpenSource[],
  request: ExternalReadRequest
): Promise<{ groups: ReferenceGroup[]; reads: Map<string, ExternalRead> } | null> {
  const bytes = opened.reduce((sum, { listing }) => listing.files.reduce((size, file) => size + file.size, sum), 0);
  if (bytes > NEVER_WHOLE_BYTES) return null;
  const groups: ReferenceGroup[] = [];
  const reads = new Map<string, ExternalRead>();
  for (const item of opened) {
    const read: ExternalRead = { read: [], failed: [], total: item.listing.files.length };
    if (read.total) reads.set(item.source.label, read);
    const texts = await mapPool(item.listing.files, NOTE_READS, file => noteText(file, item, request));
    const documents = texts.flatMap((content, index) => {
      const file = item.listing.files[index];
      if (content === undefined) {
        read.failed.push(file.relative);
        return [];
      }
      read.read.push({ name: file.relative, part: false });
      return [documentOf(item.source, file, content, noteAuthor(content) === "ai")];
    });
    if (documents.length) groups.push(groupOf(item.source, documents, false));
  }
  return request.fits(groups.flatMap(group => group.documents.map(document => document.content)))
    ? { groups, reads }
    : null;
}

async function pickedNotes(
  places: readonly NotePlace[],
  request: ExternalReadRequest,
  reads: Map<string, ExternalRead>
): Promise<ReferenceGroup[]> {
  const { topics, signal } = request;
  const picker = notePicker(topics);
  const candidates: Candidate[] = [];
  const texts: typeof kept = new Map();
  // Kept texts are measured without any waiting for the disk: the window draws in between. All readers wait together.
  let rested = Date.now();
  let resting: Promise<void> | undefined;
  const rest = async (): Promise<void> => {
    if (!resting && Date.now() - rested > 30)
      resting = new Promise(resolve =>
        window.setTimeout(() => {
          resting = undefined;
          rested = Date.now();
          resolve();
        }, 0)
      );
    await resting;
    if (signal.aborted) throw aborted();
  };
  for (const place of places) {
    let readable = 0;
    const failed: string[] = [];
    // Read and measured one after another, so the window keeps answering; the text itself is not kept.
    const measured = await mapPool(place.files, NOTE_READS, async file => {
      const before = kept.get(file.key);
      const text = before?.stamp === file.stamp ? before.text : await place.text(file, { signal, roots: [] });
      if (text === undefined) {
        failed.push(file.name);
        return undefined;
      }
      await rest();
      texts.set(file.key, { stamp: file.stamp, text });
      if (isMapFile(text)) return undefined;
      readable++;
      return picker.measure(file.name.slice(0, -3), text, noteAuthor(text));
    });
    measured.forEach((note, index) => {
      if (note) candidates.push({ place, file: place.files[index], note });
    });
    reads.set(place.label, { read: [], failed, total: readable + failed.length });
  }
  keepTexts(texts);
  const notes = candidates.map(candidate => candidate.note);
  const room = request.beside ? PICK_CHARACTER_LIMIT / 2 : PICK_CHARACTER_LIMIT;
  // Per note the topics that take it, best notes of each topic first.
  const taken = new Map<number, number[]>();
  for (let topic = 0; topic < topics.length; topic++) {
    await rest();
    let left = room;
    let count = 0;
    const ranked = picker.rank(notes, topic);
    // Only for a message: a card that nothing bears on is better written without the notes.
    for (const index of ranked.length || !topics[topic].message ? ranked : unranked(places, candidates)) {
      const length = Math.min(notes[index].length, PICK_NOTE_CHARACTER_LIMIT);
      if (count >= PICK_MAX_NOTES) break;
      if (length > left) continue;
      left -= length;
      count++;
      taken.set(index, [...(taken.get(index) ?? []), topic]);
    }
  }
  const chosen = [...taken.keys()].sort((a, b) => AUTHOR_ORDER[notes[a].author] - AUTHOR_ORDER[notes[b].author]);
  const contents = await mapPool(chosen, NOTE_READS, index =>
    candidates[index].place.text(candidates[index].file, request)
  );
  const documents = new Map<NotePlace, ReferenceDocument[]>();
  chosen.forEach((index, at) => {
    const content = contents[at];
    const { place, file, note } = candidates[index];
    if (content === undefined) return void reads.get(place.label)!.failed.push(file.name);
    const document = place.document(file, content);
    if (note.author === "ai") document.byAi = true;
    const wanted = taken.get(index)!;
    if (topics.some(topic => topic.card !== undefined)) {
      document.forCards = Object.fromEntries(
        wanted.map(topic => [topics[topic].card!, picker.excerpt(content, topic)])
      );
      document.content = "";
    } else document.content = picker.excerpt(content, wanted[0]);
    documents.set(place, [...(documents.get(place) ?? []), document]);
    reads.get(place.label)!.read.push({ name: file.name, part: content.length > PICK_NOTE_CHARACTER_LIMIT });
  });
  return [...documents].map(([place, list]) => place.group(list));
}

/** The candidates of the places the user chose themselves, in the order of each place. */
function unranked(places: readonly NotePlace[], candidates: readonly Candidate[]): number[] {
  const at = new Map(candidates.map(({ place, file }, index) => [`${places.indexOf(place)}\n${file.key}`, index]));
  return places.flatMap((place, nth) => (place.otherwise ?? []).flatMap(({ key }) => at.get(`${nth}\n${key}`) ?? []));
}

/** What the last run of each map read, by source label, and how many places could not be opened. Kept while Obsidian is open, on nothing but this memory. */
interface LastRun {
  reads: Map<string, ExternalRead>;
  unreadable: number;
}
const lastRuns = new WeakMap<object, Map<string, LastRun>>();
export function keepExternalReads(app: object, mapId: string, reads: Map<string, ExternalRead>, unreadable = 0): void {
  const maps = lastRuns.get(app) ?? new Map<string, LastRun>();
  lastRuns.set(app, maps);
  maps.set(mapId, { reads, unreadable });
}
const lastRun = (app: object, mapId: string | undefined): LastRun | undefined =>
  mapId === undefined ? undefined : lastRuns.get(app)?.get(mapId);
export const lastExternalRead = (app: object, mapId: string | undefined, label: string): ExternalRead | undefined =>
  lastRun(app, mapId)?.reads.get(label);

/** Before a run that must tell what it read: an older run's numbers are not its own. */
export const forgetExternalReads = (app: object, mapId: string | undefined): void =>
  void (mapId !== undefined && lastRuns.get(app)?.delete(mapId));

/** How many notes the last run looked through in every place together, and whether one could not be read (a run that broke off too). */
export function notesLookedThrough(app: object, mapId: string | undefined): { searched: number; broken: boolean } {
  const run = lastRun(app, mapId);
  const reads = [...(run?.reads.values() ?? [])];
  return { searched: reads.reduce((sum, read) => sum + read.total, 0), broken: !run || run.unreadable > 0 };
}

export type { ExternalSkip };
