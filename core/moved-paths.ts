import type { Plugin, TFile, Vault } from "obsidian";

// Where a file is now that the AI work on it began under another path. Renaming a map moves its folder, and with it every card
// note: work that started before remembers the old paths and would otherwise lose its result, its Stop button and its progress.
// Only whole folders and map files are followed here. A single note that gets another name is left to who renamed it.

/** A move, or (`from` is null) something new that now stands where a moved folder used to be. */
interface Step {
  from: string | null;
  to: string;
  /** Stands for `to` in the key of what is new there, so it is never taken for what moved away. */
  mark: string;
}

/** The part of `path` below `folder` ("" for the folder itself), or null when it is not in there. */
const below = (path: string, folder: string): string | null =>
  path === folder ? "" : path.startsWith(`${folder}/`) ? path.slice(folder.length) : null;

/** Keys may hold paths between colons or line breaks (`brief:<map>:n1`): a vault path has none of its own. */
const eachPart = (key: string, change: (part: string) => string): string => key.replace(/[^:\n]+/g, change);

/**
 * The address of a `[[link]]` or of a `](link)`, a quoted text that is the path of a file (lists of paths as JSON), and a line of a
 * list that is one (`source-notes`, with quotes only where YAML needs them). One group, so that `split` keeps the addresses as every
 * second part.
 */
const LINK_ADDRESS =
  /((?<=\[\[)[^[\]|#\n\\]+|(?<=\]\(<)[^<>#\n]+|(?<=\]\()[^()<>#\s]+(?:\([^()\s]*\)[^()<>#\s]*)*|(?<=^[ \t]*- )["']?[^"'[\]\s][^"[\]\n\r]*\.\w{1,5}["']?(?=\r?$)|(?<=")[^"\\\n]+\.\w{1,5}(?="))/m;
/** When VAM last wrote the note: it does so too when it gives the lists of paths in there their new folder. */
const STAMP = /^(---\r?\n(?:(?!---).*\n)*?updated: )\d{4}-\d\d-\d\dT[\d:.]+Z(?=\r?\n)/;
const plainAddress = (address: string): string => {
  const plain = address.replace(/^(["'])(.*)\1$/, "$2");
  try {
    return plain.includes("%") ? decodeURIComponent(plain) : plain;
  } catch {
    return plain; // A % that is part of the name.
  }
};
const withoutMd = (path: string): string => path.replace(/\.md$/i, "");

/** The lines of a note, each with where it stands (its properties, a code block or the text) and without the `>` of a quote around it. */
function placedLines(note: string): { place: string; quote: string; text: string }[] {
  let front = note.startsWith("---");
  let fence = "";
  return note.split("\n").map((line, at) => {
    const quote = /^(?:[ \t]*>)+ ?|^/.exec(line)![0];
    const text = line.slice(quote.length);
    const place = front ? "properties " : fence ? "code " : "text ";
    if (front) front = at === 0 || !/^---\s*$/.test(line);
    else {
      const mark = /^\s*(`{3,}|~{3,})/.exec(text)?.[1];
      if (mark && !fence) fence = mark;
      else if (mark?.startsWith(fence)) fence = "";
    }
    return { place, quote, text };
  });
}

export class MovedPaths {
  private steps: Step[] = [];
  private marks = 0;
  /** What {@link key} answered since the last move: a batch of hundreds of cards asks for each of them at every redraw. */
  private readonly keys = new Map<string, string>();

  /** A folder or map file is at `to` now. Said twice (by the folder and by the file in it) it counts once. */
  moved(from: string, to: string): void {
    if (from === to || !from || !to || (this.steps.length && this.now(this.key(from)) === to)) return;
    this.add({ from, to, mark: "" });
  }
  /** Something new was made at `path`: where a folder moved away before, it is not what moved. */
  made(path: string): void {
    if (!this.steps.length || this.forward(path, 0) === path) return;
    // In a folder that is known to be new: a whole map that is made there is one step, not one for each of its cards.
    const key = this.key(path);
    if (key.startsWith("\u0000") && this.now(key) === path) return;
    this.add({ from: null, to: path, mark: `\u0000${++this.marks}\u0000` });
  }
  private add(step: Step): void {
    this.steps.push(step);
    this.keys.clear();
  }
  /** One name for a file through all its moves: two paths with the same key are the same file. */
  key(path: string): string {
    if (!this.steps.length) return path;
    let key = this.keys.get(path);
    if (key === undefined) this.keys.set(path, (key = eachPart(path, part => this.back(part))));
    return key;
  }
  /** Whether two paths are the same file, whenever each of them was written down. */
  same(one: string | null | undefined, other: string | null | undefined): boolean {
    return one === other || (!!one && !!other && this.key(one) === this.key(other));
  }
  /** Whether `paths` names this file. */
  includes(paths: readonly string[], path: string): boolean {
    return paths.some(item => this.same(item, path));
  }
  /**
   * Whether two texts are the same but for links into a folder that moved: renaming a map makes Obsidian rewrite those, in notes
   * nobody changed a word of. Only the address of a link or an item of a list of paths may differ (and the note's own stamp), and only as far as the move explains it: the folder's old and
   * new place, or (a setting of Obsidian) the whole path and the file's name alone. Any other letter that differs is the user's.
   */
  sameText(one: string, other: string): boolean {
    if (one === other) return true;
    if (!this.steps.length) return false;
    const [a, b] = [one, other].map(text => text.replace(STAMP, "$1").split(LINK_ADDRESS));
    // Every second part is an address, what stands around them is the text.
    return (
      a.length === b.length &&
      a.every(
        (part, at) =>
          part === b[at] || (at % 2 === 1 && this.sameAddress(part, b[at], !/\[\[$|\]\(<?$/.test(a[at - 1])))
      )
    );
  }
  /**
   * For a new text that was made from `read` while the links in it got their new addresses (it is `now` in the vault): gives that
   * text the same new addresses, and only where the rename gave them. The same path in a code block or in the user's own words was
   * left alone by it and stays. Null when `now` differs in anything else; the made text is null when it cannot be told which is which.
   */
  followed(read: string, now: string): ((made: string) => string | null) | null {
    if (!this.sameText(read, now)) return null;
    // What a line, or an address by itself, became; null: one thing here and another there.
    const lines = new Map<string, string | null>();
    const addresses = new Map<string, string | null>();
    const became = (all: Map<string, string | null>, was: string, is: string): void => {
      all.set(was, (all.get(was) ?? is) === is && all.get(was) !== null ? is : null);
    };
    const [old, moved] = [read, now].map(text => placedLines(text.replace(STAMP, "$1")));
    old.forEach(({ place, text }, at) => {
      became(lines, place + text, moved[at].text);
      const to = moved[at].text.split(LINK_ADDRESS);
      text.split(LINK_ADDRESS).forEach((part, index) => {
        if (index % 2 === 1) became(addresses, part, to[index]);
      });
    });
    return made => {
      let sure = true;
      const follow = (all: Map<string, string | null>, was: string, text: string): string => {
        const is = all.get(was);
        if (is === null) sure = false;
        return is ?? text;
      };
      const out = placedLines(made).map(({ place, quote, text }) => {
        if (lines.has(place + text)) return quote + follow(lines, place + text, text);
        const parts = text.split(LINK_ADDRESS);
        return quote + parts.map((part, at) => (at % 2 === 1 ? follow(addresses, part, part) : part)).join("");
      });
      return sure ? out.join("\n") : null;
    };
  }
  private sameAddress(one: string, other: string, whole: boolean): boolean {
    const [a, b] = [plainAddress(one), plainAddress(other)];
    if (this.same(a, b)) return true;
    const [short, long] = a.length < b.length ? [a, b] : [b, a];
    return !whole && !short.includes("/") && this.touched(long) && withoutMd(long).endsWith(`/${withoutMd(short)}`);
  }
  /** Whether `path` lies in a folder that moved, at its old or its new place. */
  private touched(path: string): boolean {
    return this.steps.some(({ from, to }) => from !== null && (below(path, from) !== null || below(path, to) !== null));
  }
  /** Where the file that was at `path` (or has this key) is now. */
  now(path: string): string {
    return this.steps.length
      ? eachPart(path, part => {
          const born = this.steps.findIndex(step => step.from === null && part.startsWith(step.mark));
          return born < 0 ? this.forward(part, 0) : this.forward(part.slice(this.steps[born].mark.length), born + 1);
        })
      : path;
  }
  forget(): void {
    this.steps = [];
    this.keys.clear();
  }

  private back(path: string): string {
    let at = path;
    for (let index = this.steps.length - 1; index >= 0; index--) {
      const { from, to, mark } = this.steps[index];
      const rest = below(at, to);
      if (rest === null) continue;
      if (from === null) return mark + at;
      at = from + rest;
    }
    return at;
  }
  private forward(path: string, start: number): string {
    let at = path;
    for (const { from, to } of this.steps.slice(start)) {
      const rest = from === null ? null : below(at, from);
      if (rest !== null) at = to + rest;
    }
    return at;
  }
}

/** The moves of the open vault (the plugin has one, and tells it of every one). */
export const movedPaths = new MovedPaths();

/** Tells {@link movedPaths} of every move in the vault. Before any other listener of the plugin, which may ask for a moved path. */
export function followMoves(plugin: Pick<Plugin, "app" | "registerEvent">): void {
  const { vault } = plugin.app;
  movedPaths.forget();
  plugin.registerEvent(
    vault.on("rename", (file, from) => {
      if ("children" in file || file.name === "Map.md") movedPaths.moved(from, file.path);
    })
  );
  plugin.registerEvent(vault.on("create", file => movedPaths.made(file.path)));
}

/** Where the file is now that stood at `path` when the caller wrote the path down; `path` itself while something stands there. */
export const presentPath = (vault: Pick<Vault, "getAbstractFileByPath">, path: string): string =>
  vault.getAbstractFileByPath(path) ? path : movedPaths.now(path);

/**
 * Changes the text of a note the caller read as `read`. Where only a move changed it since (the addresses of its links), the change is
 * still made from what was read, and the links it keeps get the addresses they have now. Where that cannot be told for sure, `change`
 * is asked about the text as it is now, and its own check refuses it. A link that only the new text has stays as it was written.
 */
export const processRead = (
  vault: Pick<Vault, "process">,
  file: TFile,
  read: string | undefined,
  change: (content: string) => string
): Promise<string> =>
  vault.process(file, content => {
    const follow = read === undefined || read === content ? null : movedPaths.followed(read, content);
    if (!follow) return change(content);
    const made = change(read!);
    return made === read ? content : (follow(made) ?? change(content));
  });

const MOVE_WAIT_MS = 25;
/**
 * Whether what stands at `path` was moved while a read or write of it failed with `error`. Obsidian moves a folder on disk a moment
 * before it tells anyone (`path` still gives the old place then), so a file that is suddenly not there is waited for shortly.
 */
export async function movedMeanwhile(error: unknown, tried: string, path: () => string): Promise<boolean> {
  const gone = (error as { code?: unknown } | null)?.code === "ENOENT" || /ENOENT/.test(String(error));
  for (let round = 0; gone && path() === tried && round < 20; round++)
    await new Promise(resolve => window.setTimeout(resolve, MOVE_WAIT_MS));
  return path() !== tried && movedPaths.same(path(), tried);
}

/** A Map whose keys are paths (or hold one): an entry is found under the path its file had and the one it has now. */
export class PathMap<V> extends Map<string, V> {
  override get(path: string): V | undefined {
    return super.get(movedPaths.key(path));
  }
  override has(path: string): boolean {
    return super.has(movedPaths.key(path));
  }
  override set(path: string, value: V): this {
    return super.set(movedPaths.key(path), value);
  }
  override delete(path: string): boolean {
    return super.delete(movedPaths.key(path));
  }
  override *entries(): MapIterator<[string, V]> {
    for (const [key, value] of super.entries()) yield [movedPaths.now(key), value];
  }
  override *keys(): MapIterator<string> {
    for (const key of super.keys()) yield movedPaths.now(key);
  }
  override [Symbol.iterator](): MapIterator<[string, V]> {
    return this.entries();
  }
  override forEach(use: (value: V, path: string, map: Map<string, V>) => void): void {
    for (const [path, value] of this.entries()) use(value, path, this);
  }
}

/** {@link PathMap} for a set of paths. */
export class PathSet extends Set<string> {
  override has(path: string): boolean {
    return super.has(movedPaths.key(path));
  }
  override add(path: string): this {
    return super.add(movedPaths.key(path));
  }
  override delete(path: string): boolean {
    return super.delete(movedPaths.key(path));
  }
  override *values(): SetIterator<string> {
    for (const key of super.values()) yield movedPaths.now(key);
  }
  override keys(): SetIterator<string> {
    return this.values();
  }
  override [Symbol.iterator](): SetIterator<string> {
    return this.values();
  }
  override forEach(use: (value: string, again: string, set: Set<string>) => void): void {
    for (const path of this.values()) use(path, path, this);
  }
}
