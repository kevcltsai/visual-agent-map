import { TFile, type App } from "obsidian";
import { isRecord } from "./is-record";
import { writePool } from "./map-pool";
import { foldEntryName } from "./repository-names";
import type { UnfinishedWork } from "./unfinished-work";

/** One note of a copied map whose file is still to be written. */
export interface PendingNote {
  /** The card of the new map it belongs to. */
  id: string;
  path: string;
  text: string;
}
/** A copied map that is on screen while its note files are written behind it. */
export interface PendingCopy {
  version: 1;
  id: string;
  mapId: string;
  /** The folder of the new map. */
  root: string;
  /** Files besides the notes that the copy put in that folder: a copy that never became a map is cleaned up by them. */
  files: string[];
  notes: PendingNote[];
}

/** How many note files are written at a time: more gains nothing (637 notes, 2026-12-25). */
const NOTE_WRITES = 16;

/** A stored copy, or null when the value is none. */
export function readPendingCopy(value: unknown): PendingCopy | null {
  if (!isRecord(value) || value.version !== 1 || !Array.isArray(value.notes) || !Array.isArray(value.files))
    return null;
  if (![value.id, value.mapId, value.root].every(part => typeof part === "string" && part)) return null;
  const whole = value.notes.every(
    note => isRecord(note) && [note.id, note.path, note.text].every(part => typeof part === "string")
  );
  return whole ? (value as unknown as PendingCopy) : null;
}

/**
 * The notes of copied maps that have no file yet. The new map opens at once and reads them from here; each leaves when its file is
 * written. Every copy is kept ({@link UnfinishedWork}) until its last file is written, so a closed Obsidian loses nothing: the next start
 * reads it back and writes the rest.
 */
export class PendingNotes {
  private readonly texts = new Map<string, PendingNote>();
  private readonly folded = new Set<string>();
  private readonly writing = new Map<string, Promise<void>>();
  /** Where the copies are kept; without it (a test) they live in memory only. */
  store?: UnfinishedWork<PendingCopy>;
  /** Such a note as the program reads it, with what its map keeps of it (core/card-store.ts). */
  joined?: (path: string, text: string) => string;

  constructor(
    private readonly app: () => App,
    private readonly stopped: () => boolean
  ) {}

  /** The text of a note whose file is not written yet. A file that is there always wins. */
  text(path: string): string | undefined {
    const text = this.fileText(path);
    return text === undefined ? undefined : (this.joined?.(path, text) ?? text);
  }
  private fileText(path: string): string | undefined {
    const note = this.texts.get(path);
    return note && !(this.app().vault.getAbstractFileByPath(path) instanceof TFile) ? note.text : undefined;
  }
  has(path: string): boolean {
    return this.text(path) !== undefined;
  }
  /** A name one of these notes will take, whatever its case or Unicode form. */
  takes(path: string): boolean {
    return this.folded.size > 0 && this.folded.has(foldPath(path));
  }

  /** Keeps a copy safe before its map and its first note are in the vault. */
  async begin(copy: PendingCopy): Promise<void> {
    await this.store?.keep(copy);
    this.hold(copy);
  }
  hold(copy: PendingCopy): void {
    for (const note of copy.notes) {
      this.texts.set(note.path, note);
      this.folded.add(foldPath(note.path));
    }
  }
  /** Lets go of a copy: all its files are written, or it is given up. With `left`, only these of its notes are still held, and it stays kept. */
  async end(copy: PendingCopy, left?: readonly PendingNote[]): Promise<void> {
    for (const note of copy.notes) this.release(note.path);
    if (left) return this.hold({ ...copy, notes: [...left] });
    await this.store?.done(copy.id);
  }

  /** Writes the files of `copy` that are still missing. The first failure rejects; what is not written stays held. */
  writeAll(copy: PendingCopy): Promise<void> {
    return writePool(copy.notes, NOTE_WRITES, note => this.write(note.path));
  }
  /** Writes one note now, for whoever needs its file before its turn comes. */
  write(path: string): Promise<void> {
    const under = this.writing.get(path);
    if (under) return under;
    const text = this.fileText(path);
    // A plugin that is being unloaded stops here; the next start goes on.
    if (text === undefined || this.stopped()) return Promise.resolve();
    const write = this.app()
      .vault.create(path, text)
      .then(() => this.release(path))
      .finally(() => this.writing.delete(path));
    this.writing.set(path, write);
    return write;
  }
  private release(path: string): void {
    this.texts.delete(path);
    this.folded.delete(foldPath(path));
  }
}

const foldPath = (path: string): string => {
  const slash = path.lastIndexOf("/");
  return `${path.slice(0, slash + 1)}${foldEntryName(path.slice(slash + 1), true)}`;
};
