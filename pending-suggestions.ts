import { readStoreValue, writeStoreAtomically, type StoreAdapter } from "./store-adapter";
import { t } from "./i18n";

/**
 * Entries waiting for a decision, keyed by note path (or by map id for tree proposals) and saved to one file.
 * An entry that does not pass `accept` is skipped on load; the rest load and save. A file that is not a JSON list
 * stops all saving (the file is kept as it is).
 */
export class PendingSuggestions<T> extends Map<string, T[]> {
  private writes: Promise<void> = Promise.resolve();
  private writeError: unknown = null;
  private loadError: unknown = null;
  constructor(
    private readonly adapter: StoreAdapter,
    private readonly path: string,
    private readonly onError: (error: unknown) => void,
    private readonly accept: (value: unknown) => value is T
  ) {
    super();
  }

  async load(): Promise<void> {
    try {
      const entries = await readStoreValue(this.adapter, this.path, text => {
        const parsed: unknown = JSON.parse(text);
        if (!Array.isArray(parsed)) throw new Error(t("error.pending_suggestions_invalid"));
        const entries: Array<[string, T[]]> = [];
        for (const item of parsed as unknown[]) {
          if (Array.isArray(item) && item.length === 2 && typeof item[0] === "string" && Array.isArray(item[1]))
            entries.push([item[0], (item[1] as unknown[]).filter(this.accept)]);
        }
        return entries;
      });
      if (entries === null) return;
      for (const [key, suggestions] of entries) if (suggestions.length) super.set(key, suggestions);
      this.loadError = null;
    } catch (error: unknown) {
      this.loadError = error;
      this.onError(error);
    }
  }

  override set(key: string, value: T[]): this {
    super.set(key, value);
    this.save();
    return this;
  }
  override delete(key: string): boolean {
    const removed = super.delete(key);
    if (removed) this.save();
    return removed;
  }
  override clear(): void {
    if (!this.size) return;
    super.clear();
    this.save();
  }
  async flush(): Promise<void> {
    await this.writes;
    if (this.writeError)
      throw this.writeError instanceof Error ? this.writeError : new Error(t("error.pending_suggestions_save_failed"));
  }
  private save(): void {
    if (this.loadError) {
      this.writeError = this.loadError;
      this.onError(this.loadError);
      return;
    }
    const snapshot = JSON.stringify([...this.entries()]);
    this.writes = this.writes
      .then(() => writeStoreAtomically(this.adapter, this.path, snapshot))
      .then(
        () => {
          this.writeError = null;
        },
        error => {
          this.writeError = error;
          this.onError(error);
        }
      );
  }
}
