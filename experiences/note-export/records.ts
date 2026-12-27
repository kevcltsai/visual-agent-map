/**
 * What was exported from a map, on this computer and outside every vault: the user's notes carry no mark of VAM, and the map's vault is only
 * read. One file for each map; a step that is about to be written stands in it first, so an export that was cut off can be taken back.
 */
import { createHash, randomUUID } from "node:crypto";
import { mkdir, readFile, rename, unlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { deviceDir } from "../visual-map/external-sources";
import type { NoteRecord } from "./types";

export type ExportStep =
  | { kind: "note"; path: string; text: string }
  | { kind: "update"; path: string; before: string; after: string; titled: boolean }
  /** A copied picture or file. */
  | { kind: "file"; path: string; hash: string };
export interface ExportBatch {
  /** The vault it went to. */
  root: string;
  at: number;
  steps: ExportStep[];
  /** The folders it had to make. */
  folders: string[];
  /** The records of its cards from before; null: there was none. */
  before: Record<string, NoteRecord | null>;
}
interface Stored {
  version: 1;
  vaults: Record<string, Record<string, NoteRecord>>;
  /** By vault: an export that did not end, because Obsidian was closed or the vault went away. */
  pending?: Record<string, ExportBatch>;
}

/** One at a time for each file of records: an export goes on when its window is gone, and another tab can start one. */
const turns = new Map<string, Promise<unknown>>();

export class ExportRecords {
  private readonly file: string;
  private stored: Stored = { version: 1, vaults: {} };
  constructor(sourceRoot: string, mapId: string) {
    const name = createHash("sha256").update(`${sourceRoot}\n${mapId}`).digest("hex").slice(0, 32);
    this.file = join(deviceDir(), "note-exports", `${name}.json`);
  }
  /** Reads the file. One that can't be read stops the export: without it a note could be written twice. */
  async load(): Promise<void> {
    let text: string;
    try {
      text = await readFile(this.file, "utf8");
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
      this.stored = { version: 1, vaults: {} };
      return;
    }
    const parsed = JSON.parse(text) as Stored;
    if (parsed?.version !== 1 || !parsed.vaults) throw new Error(`${this.file}: not a record of exports`);
    this.stored = parsed;
  }
  of(root: string): Readonly<Record<string, NoteRecord>> {
    return this.stored.vaults[root] ?? {};
  }
  /** The exports that did not end, of one vault or of all. */
  pending(root?: string): ExportBatch[] {
    return Object.values(this.stored.pending ?? {}).filter(batch => root === undefined || batch.root === root);
  }
  /** Notes what is about to be written. */
  async setPending(batch: ExportBatch): Promise<void> {
    await this.save({ ...this.stored, pending: { ...this.stored.pending, [batch.root]: batch } });
  }
  /** Runs `work` with the records as they are now, after everything else that writes them. */
  async alone<T>(work: () => Promise<T>): Promise<T> {
    const before = turns.get(this.file);
    const turn = (async () => {
      await before?.catch(() => undefined);
      await this.load();
      return await work();
    })();
    turns.set(this.file, turn);
    try {
      return await turn;
    } finally {
      if (turns.get(this.file) === turn) turns.delete(this.file);
    }
  }
  /** The new records of a vault (null: none any more), and nothing half done. */
  async commit(root: string, records: Readonly<Record<string, NoteRecord | null>>): Promise<void> {
    const notes = { ...this.of(root) };
    for (const [id, record] of Object.entries(records)) {
      if (record) notes[id] = record;
      else delete notes[id];
    }
    const pending = { ...this.stored.pending };
    delete pending[root];
    await this.save({ version: 1, vaults: { ...this.stored.vaults, [root]: notes }, pending });
  }
  private async save(next: Stored): Promise<void> {
    const temp = `${this.file}.${randomUUID()}.tmp`;
    await mkdir(join(deviceDir(), "note-exports"), { recursive: true, mode: 0o700 });
    try {
      await writeFile(temp, JSON.stringify(next), { mode: 0o600 });
      await rename(temp, this.file);
    } catch (error) {
      await unlink(temp).catch(() => undefined);
      throw error;
    }
    this.stored = next;
  }
}
