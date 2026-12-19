import { readStoreValue, writeStoreAtomically, type StoreAdapter } from "../../../store-adapter";
import type { Annotation, AnnotationFailure } from "./model";

/**
 * The annotations of every note, kept in `<plugin folder>/markdown-annotations.json` (`{version: 1, notes: {path: [...]}}`),
 * never in the note text or `data.json`. Writes are queued and atomic; a file that cannot be read is never overwritten
 * (the store then works in memory only and reports the error). With no adapter (not desktop) it is memory only.
 */
export const ANNOTATION_STORE_VERSION = 1;
const FAILURES: readonly AnnotationFailure[] = ["changed", "unsupported", "no_result", "locked", "closed", "picture"];

export class AnnotationStore {
  private readonly notes = new Map<string, Annotation[]>();
  private writes: Promise<void> = Promise.resolve();
  private loadError: unknown = null;
  private refusalReported = false;
  private writeFailed = false;
  private timer: number | null = null;

  constructor(
    private readonly adapter: StoreAdapter | null,
    private readonly path: string,
    private readonly onError: (error: unknown) => void
  ) {}

  async load(): Promise<void> {
    if (!this.adapter) return;
    try {
      const notes = await readStoreValue(this.adapter, this.path, decodeAnnotations);
      for (const [path, list] of notes ?? []) if (list.length) this.notes.set(path, list);
      this.loadError = null;
    } catch (error: unknown) {
      this.loadError = error;
      this.onError(error);
    }
  }

  get(path: string): Annotation[] {
    return this.notes.get(path) ?? [];
  }
  paths(): string[] {
    return [...this.notes.keys()];
  }
  set(path: string, list: readonly Annotation[]): void {
    // Typing in the note passes the same list again; only a list that differs (or was not stored) is written.
    const stored = this.notes.get(path);
    if (stored && !this.writeFailed && JSON.stringify(stored) === JSON.stringify(list)) return;
    if (list.length) this.notes.set(path, [...list]);
    else if (!this.notes.delete(path)) return;
    this.saveSoon();
  }
  renamed(oldPath: string, path: string): void {
    const list = this.notes.get(oldPath);
    if (!list) return;
    this.notes.delete(oldPath);
    this.notes.set(path, list);
    this.saveSoon();
  }
  deleted(path: string): void {
    if (this.notes.delete(path)) this.saveSoon();
  }

  /** Writes now what is waiting (plugin unload). */
  async flush(): Promise<void> {
    if (this.timer !== null) {
      window.clearTimeout(this.timer);
      this.timer = null;
      this.save();
    }
    await this.writes;
  }

  /** Edits arrive per keystroke: one write per quiet second. */
  private saveSoon(): void {
    if (this.timer !== null) window.clearTimeout(this.timer);
    this.timer = window.setTimeout(() => {
      this.timer = null;
      this.save();
    }, 1000);
  }

  private save(): void {
    const adapter = this.adapter;
    if (!adapter) return;
    if (this.loadError) {
      // The first refused save is reported, not one per quiet second of editing.
      if (!this.refusalReported) this.onError(this.loadError);
      this.refusalReported = true;
      return;
    }
    const snapshot = JSON.stringify({ version: ANNOTATION_STORE_VERSION, notes: Object.fromEntries(this.notes) });
    this.writes = this.writes
      .then(() => writeStoreAtomically(adapter, this.path, snapshot))
      .then(() => {
        this.writeFailed = false;
      })
      .catch(error => {
        this.writeFailed = true;
        this.onError(error);
      });
  }
}

/** Reads the store file; throws on anything that is not version 1 with well-formed annotations. */
export function decodeAnnotations(text: string): Array<[string, Annotation[]]> {
  const parsed: unknown = JSON.parse(text);
  if (!parsed || typeof parsed !== "object") throw new Error("markdown-annotations.json: not an object");
  const { version, notes } = parsed as { version?: unknown; notes?: unknown };
  if (version !== ANNOTATION_STORE_VERSION)
    throw new Error(`markdown-annotations.json: unknown version ${String(version)}`);
  if (!notes || typeof notes !== "object" || Array.isArray(notes))
    throw new Error("markdown-annotations.json: bad notes");
  const out: Array<[string, Annotation[]]> = [];
  for (const [path, list] of Object.entries(notes as Record<string, unknown>)) {
    if (!Array.isArray(list)) throw new Error("markdown-annotations.json: bad note entry");
    out.push([path, list.map(readAnnotation)]);
  }
  return out;
}

function readAnnotation(value: unknown): Annotation {
  const item = (value && typeof value === "object" ? value : {}) as Record<string, unknown>;
  const { id, from, to, text, prefix, suffix, instruction, failure, failureNote } = item;
  if (
    typeof id !== "string" ||
    typeof from !== "number" ||
    typeof to !== "number" ||
    typeof text !== "string" ||
    typeof prefix !== "string" ||
    typeof suffix !== "string" ||
    typeof instruction !== "string" ||
    (failure !== undefined && !FAILURES.includes(failure as AnnotationFailure)) ||
    (failureNote !== undefined && typeof failureNote !== "string")
  )
    throw new Error("markdown-annotations.json: bad annotation");
  return {
    id,
    from,
    to,
    text,
    prefix,
    suffix,
    instruction,
    ...(failure ? { failure: failure as AnnotationFailure } : {}),
    ...(typeof failureNote === "string" ? { failureNote } : {})
  };
}
