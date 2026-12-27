/**
 * Which sentences of each AI-written Detail the AI wrote, kept in the plugin's own folder: a note carries nothing for the program but the
 * `detail-ai-hash` it always had, which names the entry here. The text that hash was made from never changes, so an entry cannot be out of
 * date, and it goes along when a card is renamed, moved, copied or undone. Without an entry (another computer, a new install) nobody knows
 * who wrote a sentence of a changed card, and an AI write then keeps all of them.
 */
import { readStoreText, writeStoreAtomically, type StoreAdapter } from "../store-adapter";
import { readWordsRecord, storedWords, type WordsRecord } from "./user-words";

/** About 8,000 AI writes; only what no card names any more is likely to be that old. */
const MOST = 6_000_000;
/** The full stop at the end tells a whole line from one that broke off. */
const LINE = /^(v[12]:[0-9a-f]{14}) (v1:[\w.-]*) \.$/;
const lineOf = (hash: string, stored: string): string => `\n${hash} ${stored} .`;

export const USER_WORDS_FILE = "ai-words.txt";

export class UserWordsStore {
  private readonly entries = new Map<string, string>();
  private adapter: StoreAdapter | undefined;
  private path = "";
  private waiting: string[] = [];
  private writes: Promise<void> = Promise.resolve();
  private onError: (error: unknown) => void = () => undefined;

  async load(adapter: StoreAdapter, path: string, onError: (error: unknown) => void): Promise<void> {
    this.onError = onError;
    try {
      const lines = ((await readStoreText(adapter, path)) ?? "").split("\n");
      for (const line of lines) this.keep(...((LINE.exec(line)?.slice(1) ?? []) as [string?, string?]));
      this.path = path;
      this.adapter = adapter;
      const size = lines.reduce((sum, line) => sum + line.length + 1, 0);
      if (size > MOST) await this.shorten();
    } catch (error: unknown) {
      // The file is left as it is, and this session keeps its records in memory only.
      this.adapter = undefined;
      onError(error);
    }
  }

  get(hash: string | undefined): string | undefined {
    return hash ? this.entries.get(hash) : undefined;
  }

  put(hash: string, record: WordsRecord): void {
    const stored = storedWords(record);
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
    if (!hash || !readWordsRecord(stored)) return;
    this.entries.delete(hash);
    this.entries.set(hash, stored!);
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
      if (left <= MOST / 2) break;
      left -= hash.length + stored.length + 4;
      this.entries.delete(hash);
    }
    await this.writeAll();
  }
}
