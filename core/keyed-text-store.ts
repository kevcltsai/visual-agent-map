import { readStoreText, writeStoreAtomically, type StoreAdapter } from "../store-adapter";

/** The full stop at the end tells a whole line from one that broke off. */
const LINE = /^(v[12]:[0-9a-f]{14}) (.*) \.$/;
const lineOf = (hash: string, stored: string): string => `\n${hash} ${stored} .`;

/**
 * Short texts by a hash, one a line, in a file of the plugin's own folder. A line is only ever added; past `most` letters the oldest half
 * goes. What a hash was made from never changes, so an entry cannot be out of date.
 */
export class KeyedTextStore {
  private readonly entries = new Map<string, string>();
  private adapter: StoreAdapter | undefined;
  private path = "";
  private waiting: string[] = [];
  private writes: Promise<void> = Promise.resolve();
  private onError: (error: unknown) => void = () => undefined;

  constructor(
    private readonly most: number,
    /** Whether a line holds what this store keeps. */
    private readonly valid: (stored: string) => boolean
  ) {}

  async load(adapter: StoreAdapter, path: string, onError: (error: unknown) => void): Promise<void> {
    this.onError = onError;
    try {
      const lines = ((await readStoreText(adapter, path)) ?? "").split("\n");
      for (const line of lines) this.keep(...((LINE.exec(line)?.slice(1) ?? []) as [string?, string?]));
      this.path = path;
      this.adapter = adapter;
      const size = lines.reduce((sum, line) => sum + line.length + 1, 0);
      if (size > this.most) await this.shorten();
    } catch (error: unknown) {
      // The file is left as it is, and this session keeps its records in memory only.
      this.adapter = undefined;
      onError(error);
    }
  }

  get(hash: string | undefined): string | undefined {
    return hash ? this.entries.get(hash) : undefined;
  }

  putText(hash: string, stored: string): void {
    if (this.entries.get(hash) === stored) return;
    this.keep(hash, stored);
    if (!this.adapter) return;
    this.waiting.push(lineOf(hash, stored));
    if (this.waiting.length > 1) return;
    this.writes = this.writes.then(() => this.save());
  }

  /** Writes what is waiting (plugin unload). */
  flush(): Promise<void> {
    return this.writes;
  }

  private keep(hash?: string, stored?: string): void {
    if (!hash || stored === undefined || !this.valid(stored)) return;
    this.entries.delete(hash);
    this.entries.set(hash, stored);
  }

  private async save(): Promise<void> {
    const text = this.waiting.join("");
    this.waiting = [];
    try {
      if (this.adapter!.append && (await this.adapter!.exists(this.path))) await this.adapter!.append(this.path, text);
      else await this.writeAll();
    } catch (error: unknown) {
      this.onError(error);
    }
  }

  private writeAll(): Promise<void> {
    return writeStoreAtomically(
      this.adapter!,
      this.path,
      [...this.entries].map(([hash, stored]) => lineOf(hash, stored)).join("")
    );
  }

  /** Drops the oldest half. */
  private async shorten(): Promise<void> {
    let left = [...this.entries].reduce((sum, [hash, stored]) => sum + hash.length + stored.length + 4, 0);
    for (const [hash, stored] of this.entries) {
      if (left <= this.most / 2) break;
      left -= hash.length + stored.length + 4;
      this.entries.delete(hash);
    }
    await this.writeAll();
  }
}
