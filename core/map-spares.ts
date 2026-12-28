import { contentHash } from "./content-hash";
import type { RecoveryAdapter } from "./vault-write-recovery";

/** How a file on disk looked when its text was read: a file that still looks like this needs no new copy. */
export interface FileLook {
  mtime: number;
  size: number;
}
interface Spare {
  /** File name inside the folder: `<hash of the map's path>.<saved at>.<mtime>-<size>.json`. */
  name: string;
  savedAt: number;
  look: string;
}
/** A text a map can be put back to, and when it was the map's text. */
export interface MapSpare {
  content: string;
  savedAt: number;
}

const NAME = /^([0-9a-f]+)\.(\d+)\.(\d+-\d+)\.json$/;
/** A copy that was still being written when Obsidian stopped. */
const PART = ".part";
/** Says since when a map is no longer in the vault. */
const GONE = /^([0-9a-f]+)\.gone-(\d+)$/;
/** Says that a copy of the map holds what it keeps of its cards. */
const CARDS = /^([0-9a-f]+)\.cards$/;
/** The damaged text of a map that was put back. */
const DAMAGED = /^damaged-(\d+)\.md$/;
/** Copies of one map: the newest, and the one before it in case the newest was cut off while it was written. */
const KEPT = 2;
/** How long the copies of a map that is no longer in the vault stay, and a damaged text that was replaced. */
const GONE_DAYS = 30;
/** The pan and zoom of a map: moving around alone is no reason for a new copy. */
const VIEWPORT = /"viewport": \{[^}]*\}/;

const lookOf = ({ mtime, size }: FileLook): string => `${Math.round(mtime)}-${size}`;
const printOf = (content: string): string => contentHash(content.replace(VIEWPORT, ""));

/**
 * The last whole text of every map file, kept in the plugin folder. A card without a note has its title, summary and place
 * nowhere but in the map file, so a map file that is cut off or mixed up would take them along. Every copy is a file of its
 * own that gets its name when it was read back, and is never written over: an interrupted copy is no copy. Only a
 * text `whole` accepts is kept, so a damaged file never takes the place of a good copy.
 */
export class MapSpares {
  private readonly spares = new Map<string, Spare[]>();
  /** Per map: the newest copy's text without its pan and zoom. */
  private readonly prints = new Map<string, string>();
  /** Per map that was not in the vault at a start: since when. */
  private readonly gone = new Map<string, number>();
  private readonly withCards = new Set<string>();
  private queue: Promise<unknown> = Promise.resolve();

  constructor(
    private readonly adapter: RecoveryAdapter,
    readonly folder: string,
    readonly whole: (content: string) => boolean,
    private readonly now: () => number = Date.now,
    /** Whether a text holds what the map keeps of its cards: the last copy that does outlives newer ones that do not. */
    private readonly holdsCards: (content: string) => boolean = () => false
  ) {}

  /** Reads which copies there are (their names only). */
  async load(): Promise<void> {
    this.spares.clear();
    this.gone.clear();
    this.withCards.clear();
    for (const name of await this.names()) {
      if (name.endsWith(PART)) await this.drop({ name });
      const [, goneKey, since] = GONE.exec(name) ?? [];
      if (goneKey) this.gone.set(goneKey, Number(since));
      const cardsKey = CARDS.exec(name)?.[1];
      if (cardsKey) this.withCards.add(cardsKey);
      const [, key, savedAt, look] = NAME.exec(name) ?? [];
      if (key) this.of(key).push({ name, savedAt: Number(savedAt), look });
    }
    for (const list of this.spares.values()) list.sort((a, b) => b.savedAt - a.savedAt);
  }

  has(path: string): boolean {
    return !!this.spares.get(contentHash(path))?.length;
  }
  /** Whether the newest copy was taken of the file as it is now. */
  fresh(path: string, look: FileLook): boolean {
    return this.spares.get(contentHash(path))?.[0]?.look === lookOf(look);
  }

  /** Keeps `content` as the newest copy of the map at `path`. False when it is not a whole map, or only the pan or zoom is new. */
  save(path: string, content: string, look: FileLook): Promise<boolean> {
    return this.serial(async () => {
      if (!this.whole(content)) return false;
      const key = contentHash(path);
      const print = printOf(content);
      if (this.prints.get(key) === print) return false;
      const list = this.of(key);
      const savedAt = Math.max(this.now(), (list[0]?.savedAt ?? 0) + 1);
      const name = `${key}.${savedAt}.${lookOf(look)}.json`;
      const file = `${this.folder}/${name}`;
      const text = JSON.stringify({ version: 1, path, content });
      if (!(await this.adapter.exists(this.folder))) await this.adapter.mkdir(this.folder);
      const part = file + PART;
      await this.adapter.write(part, text);
      if ((await this.adapter.read(part)) !== text) throw new Error(`The copy of ${path} could not be read back.`);
      await this.adapter.rename(part, file);
      list.unshift({ name, savedAt, look: lookOf(look) });
      this.prints.set(key, print);
      await this.dropOld(key, list, this.holdsCards(content));
      return true;
    });
  }

  private async dropOld(key: string, list: Spare[], cards: boolean): Promise<void> {
    if (cards && !this.withCards.has(key)) {
      await this.adapter.write(`${this.folder}/${key}.cards`, "");
      this.withCards.add(key);
    }
    let last = !cards && this.withCards.has(key);
    const kept: Spare[] = [];
    for (const [index, spare] of list.entries()) {
      const holds = last && this.holdsCards((await this.contentOf(`${this.folder}/${spare.name}`)) ?? "");
      if (index < KEPT || holds) kept.push(spare);
      else await this.drop(spare);
      if (holds) last = false;
    }
    list.splice(0, list.length, ...kept);
  }

  /** The newest copy that holds what the map keeps of its cards. */
  findCards(path: string): Promise<MapSpare | null> {
    return this.withCards.has(contentHash(path)) ? this.find(path, this.holdsCards) : Promise.resolve(null);
  }
  /** The newest copy that is whole (and as `wanted`), or null. */
  find(path: string, wanted: (content: string) => boolean = () => true): Promise<MapSpare | null> {
    return this.serial(async () => {
      for (const { name, savedAt } of this.spares.get(contentHash(path)) ?? []) {
        const content = await this.contentOf(`${this.folder}/${name}`);
        if (content !== null && wanted(content)) return { content, savedAt };
      }
      return null;
    });
  }

  /** The map text in a copy, or in a write-recovery snapshot (same form); null when it is cut off or for another path. */
  async contentOf(file: string, path?: string): Promise<string | null> {
    try {
      const saved = JSON.parse(await this.adapter.read(file)) as { path?: unknown; content?: unknown };
      if (typeof saved.content !== "string" || (path !== undefined && saved.path !== path)) return null;
      return this.whole(saved.content) ? saved.content : null;
    } catch {
      return null;
    }
  }

  /** The map file was moved or renamed: its copies go with it. */
  moved(from: string, to: string): Promise<void> {
    return this.serial(async () => {
      const old = contentHash(from),
        key = contentHash(to);
      const list = this.spares.get(old);
      if (!list?.length || old === key) return;
      this.spares.delete(old);
      this.prints.delete(old);
      this.prints.delete(key);
      const target = this.of(key);
      for (const spare of list) {
        const name = spare.name.replace(old, key);
        await this.adapter.rename(`${this.folder}/${spare.name}`, `${this.folder}/${name}`);
        target.push({ ...spare, name });
      }
      target.sort((a, b) => b.savedAt - a.savedAt);
      if (!this.withCards.delete(old)) return;
      this.withCards.add(key);
      await this.adapter.write(`${this.folder}/${key}.cards`, "");
      await this.drop({ name: `${old}.cards` });
    });
  }

  /** Keeps the replaced damaged text of a map beside the copies. False when it could not be read back. */
  async keepDamaged(text: string): Promise<boolean> {
    let at = this.now();
    while (await this.adapter.exists(`${this.folder}/damaged-${at}.md`)) at++;
    const file = `${this.folder}/damaged-${at}.md`;
    await this.adapter.write(file, text);
    return (await this.adapter.read(file)) === text;
  }

  /** Called at a start: removes the copies of maps that have been at none of `paths` for a month, and damaged texts as old. */
  forgetGone(paths: Iterable<string>): Promise<void> {
    return this.serial(async () => {
      const here = new Set([...paths].map(path => contentHash(path)));
      const limit = this.now() - GONE_DAYS * 86_400_000;
      for (const [key, list] of [...this.spares]) {
        const since = this.gone.get(key);
        if (here.has(key)) {
          if (since !== undefined) await this.drop({ name: `${key}.gone-${since}` });
          this.gone.delete(key);
        } else if (since === undefined) {
          await this.adapter.write(`${this.folder}/${key}.gone-${this.now()}`, "");
          this.gone.set(key, this.now());
        } else if (since <= limit) {
          this.spares.delete(key);
          this.gone.delete(key);
          for (const spare of list) await this.drop(spare);
          await this.drop({ name: `${key}.gone-${since}` });
          if (this.withCards.delete(key)) await this.drop({ name: `${key}.cards` });
        }
      }
      for (const name of await this.names()) {
        const at = DAMAGED.exec(name)?.[1];
        if (at && Number(at) <= limit) await this.drop({ name });
      }
    });
  }

  private of(key: string): Spare[] {
    const list = this.spares.get(key) ?? [];
    this.spares.set(key, list);
    return list;
  }
  private async names(): Promise<string[]> {
    if (!(await this.adapter.exists(this.folder))) return [];
    return (await this.adapter.list(this.folder)).files.map(path => path.slice(path.lastIndexOf("/") + 1));
  }
  /** A copy too many does no harm: a file that cannot be removed is left. */
  private async drop({ name }: { name: string }): Promise<void> {
    await this.adapter.remove(`${this.folder}/${name}`).catch(() => undefined);
  }
  private serial<T>(work: () => Promise<T>): Promise<T> {
    const run = this.queue.then(work, work);
    this.queue = run.catch(() => undefined);
    return run;
  }
}
