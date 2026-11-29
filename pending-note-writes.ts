import { readStoreValue, writeStoreAtomically, type StoreAdapter } from "./store-adapter";

/**
 * Card notes a batch has begun to write whose Map.md write has not happened yet, per Map.md path. It is the only thing
 * that lets startup tell a crash orphan from an old unlisted note (file times cannot: a sync, copy or restore resets
 * them). It lives in the plugin folder, never in a user note. Without an adapter it is memory only.
 */
export class PendingNoteWrites {
  private entries = new Map<string, string[]>();
  private writes: Promise<void> = Promise.resolve();
  private loadFailed = false;
  constructor(
    private readonly adapter?: StoreAdapter,
    private readonly path = "",
    private readonly onError: (error: unknown) => void = () => undefined
  ) {}

  async load(): Promise<void> {
    if (!this.adapter) return;
    try {
      const parsed = await readStoreValue(this.adapter, this.path, text => JSON.parse(text) as unknown);
      if (parsed === null) return;
      if (!Array.isArray(parsed)) throw new Error("pending-note-writes.json is not a list");
      for (const item of parsed as unknown[]) {
        if (!Array.isArray(item) || typeof item[0] !== "string" || !Array.isArray(item[1])) continue;
        this.entries.set(
          item[0],
          item[1].filter((value): value is string => typeof value === "string")
        );
      }
    } catch (error) {
      // An unreadable record adopts nothing (safe) and is not overwritten until the owner repairs it.
      this.loadFailed = true;
      this.onError(error);
    }
  }

  paths(mapPath: string): readonly string[] {
    return this.entries.get(mapPath) ?? [];
  }

  mapPaths(): string[] {
    return [...this.entries.keys()];
  }

  /** Persisted before the caller creates the note. */
  async add(mapPath: string, notePath: string): Promise<void> {
    const list = this.entries.get(mapPath) ?? [];
    if (!list.includes(notePath)) this.entries.set(mapPath, [...list, notePath]);
    await this.save();
  }

  /** Drops `drop` paths of one map; an emptied map entry disappears. */
  async remove(mapPath: string, drop: (notePath: string) => boolean): Promise<void> {
    const list = this.entries.get(mapPath);
    if (!list) return;
    const kept = list.filter(item => !drop(item));
    if (kept.length === list.length) return;
    if (kept.length) this.entries.set(mapPath, kept);
    else this.entries.delete(mapPath);
    await this.save();
  }

  /** A rolled-back batch's notes: whatever the rollback left in place is never adopted later. */
  async forget(paths: readonly string[]): Promise<void> {
    const drop = new Set(paths);
    let changed = false;
    for (const [mapPath, list] of [...this.entries]) {
      const kept = list.filter(item => !drop.has(item));
      if (kept.length === list.length) continue;
      changed = true;
      if (kept.length) this.entries.set(mapPath, kept);
      else this.entries.delete(mapPath);
    }
    if (changed) await this.save();
  }

  private save(): Promise<void> {
    if (!this.adapter || this.loadFailed) return Promise.resolve();
    const snapshot = JSON.stringify([...this.entries]);
    const adapter = this.adapter;
    this.writes = this.writes
      .then(() => writeStoreAtomically(adapter, this.path, snapshot))
      .catch(error => this.onError(error));
    return this.writes;
  }
}
