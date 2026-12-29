import { TFile } from "obsidian";
import { parseMap, type MapDocument } from "../map-model";
import {
  canSplit,
  holdsRecord,
  inShortLines,
  joinNote,
  keepingProperties,
  mapCards,
  readCardData,
  readNoteText,
  splitNote,
  withCardBlock,
  withoutCardBlock,
  writeCardData,
  type CardChange
} from "./card-data";
import { PUT_BACK_KEY, type CardStore } from "./card-store";
import { isRecord } from "./is-record";
import { mapPool, NOTE_READS, writePool } from "./map-pool";
import { PARENT_LINKS_KEY, plainPage } from "./map-page";
import { frontmatter, setFrontmatterKeys } from "./repository-frontmatter";
import { withParentLinks, writeMapContent } from "./repository-map-content";
import { withoutPlaceLines } from "./repository-note-references";
import type { UnfinishedWork } from "./unfinished-work";
import { withUsersSummary } from "./users-summary";

/**
 * Moves what VAM notes down about the cards of a map out of their notes into the map file, or back (core/card-data.ts says how it stands
 * there). The user asks for either; both change many files, so what the notes hold is kept first, and an Obsidian that is closed in the
 * middle goes on at its next start. At every moment in between each card reads the same: what a note says itself wins over its map.
 */
export interface DataMove {
  /** The id of the map. */
  id: string;
  /** Only the computer that began goes on: another one may not have all files yet. */
  device: string;
  mapPath: string;
  back: boolean;
  /** Everything is written; the texts stay until Obsidian is closed, so what was not changed can come back byte for byte. */
  done: boolean;
  /** The map without its camera, as it was: when it is the same later, the notes' lines about their place still fit. */
  place: string;
  notes: MovedNote[];
}
interface MovedNote {
  id: string;
  /** The note's text before. */
  before: string;
  /** What the card reads as once this very text is cleaned: when it still reads so, nothing of it was changed since. */
  after?: string;
}
export function readDataMove(value: unknown): DataMove | null {
  if (!isRecord(value) || !Array.isArray(value.notes)) return null;
  const texts = [value.id, value.device, value.mapPath, value.place].every(part => typeof part === "string");
  const whole = value.notes.every(
    note => isRecord(note) && [note.id, note.before].every(part => typeof part === "string")
  );
  return texts && whole ? (value as unknown as DataMove) : null;
}

export interface DataMovePorts {
  cards: CardStore;
  file(path: string): TFile | null;
  hasNote(path: string): boolean;
  /** What VAM makes of the text of a note of `map` that keeps its own data: its properties and the lines about its place. */
  deriver(map: MapDocument, mapPath: string): (path: string, text: string) => string;
  kept: UnfinishedWork<DataMove>;
  /** Keeps a copy of the map file as it is, for notes that are not here now; fails when it cannot. */
  keepCopy(path: string, content: string): Promise<void>;
  device: string;
  /** Why it stops: what the notes hold could not be kept. */
  notKept(): Error;
  /** Why it stops: a note does not say what was written to it, so its map keeps the data. */
  notWritten(): Error;
}
/** What a move does to the notes of a map. */
export interface MoveCount {
  /** Notes it writes. */
  notes: number;
  /** Paths of notes it cannot write: their properties cannot be read, or, on the way back, they are not there. */
  left: string[];
}

/** The note as its file is afterwards; the same text when there is nothing to take out. */
const cleaned = (path: string, raw: string): string =>
  canSplit(raw) ? withoutPlaceLines(splitNote(withUsersSummary(path, raw)).note) : raw;
/** What a card reads as whose note had the text `raw` when it was cleaned. */
function readsAfter(path: string, raw: string): string | undefined {
  if (!canSplit(raw)) return undefined;
  const { note, props } = splitNote(withUsersSummary(path, raw));
  return readNoteText(withoutPlaceLines(note), props);
}
/** The note with what VAM says in it of the card's name and place. */
function placed(text: string, derive: (text: string) => string): string {
  const titled = "title" in frontmatter(text) ? text : setFrontmatterKeys(text, { title: "" });
  return keepingProperties(text, derive(titled));
}
/** Obsidian leaves the sign some editors put at the start of a file out when it reads it, but not when it changes it. */
const SIGN = /^\uFEFF/;
/** Cards, their order and what hangs between them: what the lines in the notes tell of a map. */
const placeOf = (map: MapDocument): string =>
  JSON.stringify([
    map.id,
    map.title,
    map.nodes.map(({ id, path, parentId }) => [id, path, parentId]),
    map.topicRelations,
    map.canvasItems
  ]);

async function notesOf(
  ports: DataMovePorts,
  content: string
): Promise<{ id: string; path: string; raw: string | null }[]> {
  return mapPool(mapCards(content).nodes, NOTE_READS, async ({ id, path }) => {
    const file = ports.file(path);
    return { id, path, raw: file ? await ports.cards.readFile(file) : null };
  });
}

/** What {@link moveData} would do now. */
export async function countMove(ports: DataMovePorts, mapPath: string, back: boolean): Promise<MoveCount> {
  const file = ports.file(mapPath);
  if (!file) return { notes: 0, left: [] };
  const notes = await notesOf(ports, await ports.cards.readFile(file));
  const left = notes.filter(({ raw }) => (raw === null ? back : !canSplit(raw))).map(note => note.path);
  const written = notes.filter(
    note => note.raw !== null && canSplit(note.raw) && (back || cleaned(note.path, note.raw) !== note.raw)
  );
  return { notes: written.length, left };
}

export function moveData(ports: DataMovePorts, mapPath: string, back: boolean): Promise<MoveCount> {
  return back ? moveBack(ports, mapPath) : moveOut(ports, mapPath);
}

async function moveOut(ports: DataMovePorts, mapPath: string): Promise<MoveCount> {
  const { cards } = ports;
  const file = mapFile(ports, mapPath);
  await cards.stateOf(mapPath);
  const content = await cards.readFile(file);
  const map = parseMap(content);
  const notes = await notesOf(ports, content);
  const work: DataMove = {
    id: map.id,
    device: ports.device,
    mapPath,
    back: false,
    done: false,
    place: placeOf(map),
    notes: notes.flatMap(({ id, path, raw }) => (raw === null ? [] : { id, before: raw, after: readsAfter(path, raw) }))
  };
  await keep(ports, work);
  const data = new Map<string, CardChange>();
  // A note that is not here, or came back late, may have its data in a copy only, from the last time it was moved.
  for (const { id, path, raw } of notes) {
    const own = raw !== null && holdsRecord(raw);
    data.set(id, own ? splitNote(withUsersSummary(path, raw)).props : cards.recordOf(mapPath, id, raw ?? ""));
  }
  const links = cards.linksParents();
  await cards.writeFile(file, raw => {
    if (readCardData(raw).state !== "none") return raw;
    const kept = writeCardData(withCardBlock(raw, cards.nextRound(mapPath, raw)), data);
    return writeMapContent(withParentLinks(kept, links), parseMap(raw), path => ports.hasNote(path));
  });
  return cleanNotes(ports, work);
}

/** The second half of {@link moveOut}: the map has everything, the notes let go of it. Can be done again. */
async function cleanNotes(ports: DataMovePorts, work: DataMove): Promise<MoveCount> {
  const { cards } = ports;
  const result: MoveCount = { notes: 0, left: [] };
  await mustKeep(ports, work.mapPath);
  const { nodes } = mapCards(await cards.readFile(mapFile(ports, work.mapPath)));
  await writePool(nodes, NOTE_READS, async ({ path }) => {
    const note = ports.file(path);
    if (!note) return;
    const before = await cards.readFile(note);
    if (!canSplit(before)) {
      result.left.push(path);
      return;
    }
    const text = await cards.takeRecord(note, text => cards.placed(path, withoutPlaceLines(text)));
    if (text.replace(SIGN, "") !== before) result.notes++;
  });
  await cards.settle(work.mapPath);
  await ports.kept.keep({ ...work, done: true }).catch(() => undefined);
  return result;
}
/** Which notes are its cards is known from the map file: just started, nobody may have read it yet. */
async function mustKeep(ports: DataMovePorts, mapPath: string): Promise<void> {
  if ((await ports.cards.stateOf(mapPath)) !== "own") throw ports.notWritten();
}

async function moveBack(ports: DataMovePorts, mapPath: string): Promise<MoveCount> {
  const { cards } = ports;
  const file = mapFile(ports, mapPath);
  await cards.stateOf(mapPath);
  // An older file took the place of the map's own (Sync): what is known of its cards goes in it first.
  if (readCardData(await cards.readFile(file)).state === "none") await cards.write(file, text => text);
  const content = await cards.readFile(file);
  const map = parseMap(content);
  const earlier = await ports.kept.kept(map.id);
  const known = earlier?.device === ports.device ? earlier : null;
  await ports.keepCopy(mapPath, content);
  const work: DataMove = {
    id: map.id,
    device: ports.device,
    mapPath,
    back: true,
    done: false,
    place: known?.place ?? "",
    notes: known?.notes ?? []
  };
  await keep(ports, work);
  return putBack(ports, work);
}

async function putBack(ports: DataMovePorts, work: DataMove): Promise<MoveCount> {
  const { cards } = ports;
  const file = mapFile(ports, work.mapPath);
  const content = await cards.readFile(file);
  const map = parseMap(content);
  const result: MoveCount = { notes: 0, left: [] };
  const same = new Set<string>();
  if (readCardData(content).state !== "none") {
    await mustKeep(ports, work.mapPath);
    const earlier = new Map(work.notes.map(note => [note.id, note]));
    await writePool(map.nodes, NOTE_READS, async ({ id, path }) => {
      const note = ports.file(path);
      if (!note || !canSplit(await cards.readFile(note))) {
        result.left.push(path);
        return;
      }
      const was = earlier.get(id);
      const text = await cards.writeFile(note, file => {
        const sign = SIGN.exec(file)?.[0] ?? "";
        const raw = file.slice(sign.length);
        if (
          was &&
          holdsRecord(was.before) &&
          (raw === was.before || cards.joined(path, withoutPlaceLines(raw)) === was.after)
        ) {
          same.add(path);
          return sign + was.before;
        }
        return joinNote(file, cards.recordOf(work.mapPath, id, raw));
      });
      // Asked of the disk: only what stands there may leave the map.
      if ((await cards.readFile(note)).replace(SIGN, "") !== text.replace(SIGN, "")) throw ports.notWritten();
      result.notes++;
    });
    await cards.writeFile(file, raw => {
      const { round } = readCardData(raw);
      return setFrontmatterKeys(plainPage(withoutCardBlock(raw)), { [PUT_BACK_KEY]: round, [PARENT_LINKS_KEY]: null });
    });
  }
  // The notes say again where they stand. Nothing else of them changes: not the user's comments, nor how a value is written.
  const fits = placeOf(map) === work.place;
  const derive = ports.deriver(map, work.mapPath);
  await writePool(map.nodes, NOTE_READS, async ({ path }) => {
    const note = ports.file(path);
    if (!note || (fits && same.has(path))) return;
    await cards.writeFile(note, file => {
      const sign = SIGN.exec(file)?.[0] ?? "";
      const raw = file.slice(sign.length);
      // One without a record waits for it: it came here after its map.
      if (!canSplit(raw) || !holdsRecord(raw)) return file;
      return sign + inShortLines(raw, text => placed(text, note => derive(path, note)));
    });
  });
  await ports.kept.done(work.id);
  return result;
}

/** Goes on with what a closed Obsidian cut off, in the direction it had. What is done is let go of. */
export async function finishMoves(
  ports: DataMovePorts,
  failed: (work: DataMove, error: unknown) => void
): Promise<void> {
  for (const work of await ports.kept.left()) {
    if (work.device !== ports.device) continue;
    try {
      const file = ports.file(work.mapPath);
      if (work.done || !file) await ports.kept.done(work.id);
      else if (work.back) await putBack(ports, work);
      else if (readCardData(await ports.cards.readFile(file)).state === "none") await moveOut(ports, work.mapPath);
      else await cleanNotes(ports, work);
    } catch (error) {
      failed(work, error);
    }
  }
}

async function keep(ports: DataMovePorts, work: DataMove): Promise<void> {
  await ports.kept.keep(work);
  if (JSON.stringify(await ports.kept.kept(work.id)) !== JSON.stringify(work)) throw ports.notKept();
}
function mapFile(ports: DataMovePorts, path: string): TFile {
  const file = ports.file(path);
  if (!file) throw new Error(path);
  return file;
}
