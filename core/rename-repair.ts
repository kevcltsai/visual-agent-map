import type { RenamePair } from "./rename-batch";

const WINDOW_MS = 10 * 60 * 1000;
// Cut: inside, only a text too long to compare is left as Obsidian wrote it; the file of a map with some thousand cards is shorter.
const MAX_LENGTH = 4_000_000;
const BASES = 8;
const REFERENCES_START = "visual-agent-map:references:start";
const REFERENCES_END = "visual-agent-map:references:end";

/** The references block markers come as a start and an end. */
export function structureIsHealthy(content: string): boolean {
  const count = (needle: string): number => content.split(needle).length - 1;
  return count(REFERENCES_START) === count(REFERENCES_END);
}

const MARKER = /<!-- (?:visual-agent-map|vam-living-node):[^>]*-->/g;

/** Whether `after` has fewer of some VAM marker comment (Living Node, references, detail ...) than `before`. */
export function markersLost(before: string, after: string): boolean {
  const counts = (text: string): Map<string, number> => {
    const map = new Map<string, number>();
    for (const [marker] of text.matchAll(MARKER)) map.set(marker, (map.get(marker) ?? 0) + 1);
    return map;
  };
  const kept = counts(after);
  for (const [marker, count] of counts(before)) if ((kept.get(marker) ?? 0) < count) return true;
  return !structureIsHealthy(after) && structureIsHealthy(before);
}

const folderOf = (path: string): string => (path.includes("/") ? path.slice(0, path.lastIndexOf("/")) : "");

/**
 * The folders a note lived in while a rename was pending: where it was before the moves `pairs` and where it is now. Its
 * relative links (`../Attachments/x.webp`) were written against either (P31).
 */
export function noteFolders(notePath: string | undefined, pairs: readonly RenamePair[]): string[] {
  if (notePath === undefined) return [];
  let before = notePath;
  for (let i = pairs.length - 1; i >= 0; i--) if (pairs[i][1] === before) before = pairs[i][0];
  return [...new Set([folderOf(before), folderOf(notePath)])];
}

/** A `./` or `../` link target as a vault path from `folder`, or undefined for any other target or one that leaves the vault. */
export function resolveRelative(target: string, folder: string): string | undefined {
  const text = target.trim();
  if (!/^\.{1,2}\//.test(text)) return undefined;
  const parts = folder ? folder.split("/") : [];
  for (const segment of text.split("/")) {
    if (segment === "." || segment === "") continue;
    if (segment === "..") {
      if (!parts.length) return undefined;
      parts.pop();
    } else parts.push(segment);
  }
  return parts.join("/");
}

/** `path` written relative to `folder` (`../Attachments/x.webp`). */
function relativeTo(folder: string, path: string): string {
  const from = folder ? folder.split("/") : [];
  const to = path.split("/");
  let shared = 0;
  while (shared < from.length && shared < to.length - 1 && from[shared] === to[shared]) shared++;
  return [...from.slice(shared).map(() => ".."), ...to.slice(shared)].join("/");
}

const bare = (path: string): string =>
  path
    .trim()
    .replace(/^\.?\//, "")
    .replace(/\.md$/i, "");

/**
 * The length of the link text Obsidian's updater writes at `at` for a note now at one of `targets`, or 0. The live updater
 * also writes the old bare name as target with the new name as alias (`[[ph-A|ph-A renamed]]`), so `targets` may hold both.
 */
function linkLength(text: string, at: number, targets: readonly string[], folders: readonly string[] = []): number {
  const wiki = /!?\[\[([^\]|#^\n]+)(?:[#^|][^\]\n]*)?\]\]/y;
  const markdown = /!?\[[^\]\n]*\]\(<?([^)#>\n]+)(?:#[^)\n]*)?>?\)/y;
  for (const [pattern, decode] of [
    [wiki, false],
    [markdown, true]
  ] as const) {
    pattern.lastIndex = at;
    const match = pattern.exec(text);
    if (!match) continue;
    let target = match[1];
    if (decode) {
      try {
        target = decodeURIComponent(target);
      } catch {
        /* keep the text as written */
      }
    }
    const found = bare(target);
    // A target holding `[[` is an earlier replacement that the next one cut into (`[[Sour[[S1|x]]`).
    if (found.includes("[[") || targets.some(to => to === found || to.endsWith(`/${found}`))) return match[0].length;
    // A relative target (`../Attachments/x.webp`) points at a renamed note from the note's own folder.
    for (const folder of folders) {
      const resolved = resolveRelative(target, folder);
      if (resolved !== undefined && targets.includes(bare(resolved))) return match[0].length;
    }
  }
  return 0;
}

/** The `[start, end)` offsets of the links in `content` that point at a note a pair moved away from: what Obsidian's updater collects. */
export function linkSpans(content: string, pairs: readonly RenamePair[], notePath?: string): [number, number][] {
  const olds = pairs.filter(([from, to]) => from !== to).map(([from]) => bare(from));
  const folders = noteFolders(notePath, pairs);
  const matches = (target: string): boolean => {
    const found = bare(target);
    if (olds.some(old => old === found || old.endsWith(`/${found}`))) return true;
    return folders.some(folder => {
      const resolved = resolveRelative(target, folder);
      return resolved !== undefined && olds.includes(bare(resolved));
    });
  };
  const spans: [number, number][] = [];
  for (const m of content.matchAll(/(?:(?<!\[\[)!|(?<![![]))\[\[([^\]|#^\n]+)(?:[#^|][^\]\n]*)?\]\]/g))
    if (matches(m[1])) spans.push([m.index, m.index + m[0].length]);
  for (const m of content.matchAll(/(?:(?<!\[)!|(?<![![]))\[[^\]\n]*\]\(<?([^)#>\n]+)(?:#[^)\n]*)?>?\)/g)) {
    let target = m[1];
    try {
      target = decodeURIComponent(target);
    } catch {
      /* keep the text as written */
    }
    if (matches(target)) spans.push([m.index, m.index + m[0].length]);
  }
  return spans.sort((x, y) => x[0] - y[0]);
}

/**
 * Whether `after` is `before` with one or more of `spans` (the offsets Obsidian took before VAM's write) replaced by
 * link texts that point at a renamed note, and nothing else changed: exactly what Obsidian's updater does with stale
 * positions. A replaced stretch anywhere else is not an Obsidian write.
 */
export function isStaleLinkWrite(
  before: string,
  after: string,
  pairs: readonly RenamePair[],
  spans: readonly (readonly [number, number])[],
  replaced?: [number, number][],
  notePath?: string
): boolean {
  if (before === after || before.length > MAX_LENGTH || after.length > MAX_LENGTH) return false;
  const targets = pairs.flatMap(([from, to]) => [bare(to), bare(from)]);
  const folders = noteFolders(notePath, pairs);
  const starts = new Map<number, number[]>();
  for (const [start, end] of spans) if (end <= before.length) starts.set(start, [...(starts.get(start) ?? []), end]);
  const seen = new Set<string>();
  // before[i..] must become after[j..]: copy equal text, or swap one recorded span for a link text.
  const walk = (start: number, from: number): boolean => {
    let i = start,
      j = from;
    for (;;) {
      if (j === after.length) return i === before.length;
      const key = `${i}:${j}`;
      if (seen.has(key)) return false;
      const ends = starts.get(i);
      if (ends) {
        seen.add(key);
        const length = linkLength(after, j, targets, folders);
        if (length)
          for (const end of ends) {
            if (walk(end, j + length)) {
              replaced?.push([i, end]);
              return true;
            }
          }
      }
      if (i < before.length && before[i] === after[j]) {
        i++;
        j++;
      } else return false;
    }
  };
  return walk(0, 0);
}

const PROTECTED = [
  /^---\r?\n[\s\S]*?\r?\n---(?:\r?\n|$)/g,
  /<!-- visual-agent-map:references:start -->[\s\S]*?<!-- visual-agent-map:references:end -->/g,
  /<!-- vam-living-node:begin v1 -->[\s\S]*?<!-- vam-living-node:end v1 -->/g,
  // The file of a map: its list of cards and its data.
  /<!-- visual-agent-map:contents:start -->[\s\S]*?<!-- visual-agent-map:contents:end -->/g,
  /^```agent-map[^\n]*\n[\s\S]*?^```/gm
];

/**
 * What Obsidian's link update would have done: links (wiki or markdown) to a renamed note, as written with its old path
 * or its bare old name, now point at the new one. The references block, the Living Node region and the frontmatter's
 * plain path lists are VAM's and already followed the rename, so they are left as they are; frontmatter wikilinks follow.
 */
export function followRenamedLinks(content: string, pairs: readonly RenamePair[], notePath?: string): string {
  const keep: [number, number][] = [];
  for (const pattern of PROTECTED)
    for (const m of content.matchAll(new RegExp(pattern))) keep.push([m.index, m.index + m[0].length]);
  const inside = (at: number): boolean => keep.some(([start, end]) => at >= start && at < end);
  const rename = (target: string, encoded: boolean): string => {
    let decoded = target;
    if (encoded) {
      try {
        decoded = decodeURIComponent(target);
      } catch {
        return target;
      }
    }
    const folders = noteFolders(notePath, pairs);
    const relative = folders.length ? resolveRelative(decoded, folders[0]) : undefined;
    if (relative !== undefined) {
      // Written relative to the note's old folder: follow the moves exactly, and write it relative to where the note is now.
      let chased = bare(relative);
      let changed = false;
      for (const [from, to] of pairs) {
        if (bare(from) !== chased) continue;
        chased = bare(to);
        changed = true;
      }
      if (!changed) return target;
      const path = relativeTo(folders[folders.length - 1], chased) + (/\.md$/i.test(decoded) ? ".md" : "");
      return encoded ? encodeURI(path) : path;
    }
    let found = bare(decoded);
    const extension = /\.md$/i.test(decoded) ? ".md" : "";
    // The moves apply in order, as a chain: after A -> B and back B -> A, a link at A (VAM already wrote the final
    // place) stays at A instead of following only the first move.
    let moved = false;
    for (const [from, to] of pairs) {
      const old = bare(from),
        next = bare(to);
      let replacement: string | undefined;
      if (found === old) replacement = next;
      else if (old.endsWith(`/${found}`)) replacement = next.slice(next.lastIndexOf("/") + 1);
      if (replacement === undefined) continue;
      found = replacement;
      moved = true;
    }
    if (!moved) return target;
    return encoded ? encodeURI(found + extension) : found + extension;
  };
  const wiki = /((?:(?<!\[\[)!|(?<![![]))\[\[)([^\]|#^\n]+)((?:[#^|][^\]\n]*)?\]\])/g;
  const followed = content
    .replace(wiki, (all, open: string, target: string, rest: string, at: number) =>
      inside(at) ? all : `${open}${rename(target, false)}${rest}`
    )
    .replace(
      /((?<!\[)!?\[[^\]\n]*\]\(<?)([^)#>\n]+)((?:#[^)\n]*)?>?\))/g,
      (all, open: string, target: string, rest: string, at: number) =>
        inside(at) ? all : `${open}${rename(target, true)}${rest}`
    );
  // The frontmatter was left alone above, but its wikilinks (`topic-cover: "[[...]]"`) are Obsidian's to update, not VAM's
  // (P31): follow them here, last, so no offset above moved. VAM's own path lists there are plain paths.
  const head = new RegExp(PROTECTED[0]).exec(followed);
  if (!head || head.index !== 0) return followed;
  // A new target that would need escaping in its YAML scalar (a quote or backslash) is left as it was: a broken
  // frontmatter would lose the card's own properties, a stale cover only shows "picture not found".
  const block = head[0].replace(wiki, (all, open: string, target: string, rest: string) => {
    const next = rename(target, false);
    return /['"\\]/.test(next) ? all : `${open}${next}${rest}`;
  });
  return block + followed.slice(head[0].length);
}

/**
 * Remembers what VAM wrote into a note when it followed a rename. If the note's next modification is exactly an
 * Obsidian link update applied at stale positions that broke the note's structure, VAM's version is put back; any other
 * change ends the watch. A harmless stale write becomes the new baseline.
 */
export class RenameRepairWatch {
  private readonly watched = new Map<
    string,
    { content: string; pairs: RenamePair[]; spans: [number, number][][]; bases: string[]; at: number }
  >();

  /** Where a repair is logged unless the caller passes its own; the plugin connects it to its log. */
  log: (line: string) => void = () => {};

  constructor(
    private readonly io: {
      /** Null when the file is gone: the check waits behind VAM's own work, which may be deleting this very file. */
      read(path: string): Promise<string | null>;
      process(path: string, change: (content: string) => string): Promise<unknown>;
      /** The file's own text for a note's text as VAM reads it, and back: Obsidian's offsets are places in the file. */
      inFile?(path: string, text: string): string;
      asRead?(path: string, text: string): string;
    },
    private readonly now: () => number = Date.now
  ) {}

  /**
   * `spans`: where the links to the renamed notes were in the note before VAM rewrote it (see `linkSpans`); `before` is
   * that text. A later rename's update may have been measured on any earlier text VAM rewrote, so the new pairs' links
   * are also looked up in those.
   */
  remember(
    path: string,
    content: string,
    pairs: readonly RenamePair[],
    spans: [number, number][] | undefined,
    before?: string
  ): void {
    content = this.inFile(path, content);
    before = before && this.inFile(path, before);
    spans ??= linkSpans(before ?? "", pairs, path);
    if (!structureIsHealthy(content)) {
      this.watched.delete(path);
      return;
    }
    // Another rename of the same note while it is watched adds to the watch: Obsidian may still apply either update.
    const earlier = this.watched.get(path);
    const live = earlier && this.now() - earlier.at <= WINDOW_MS ? earlier : undefined;
    const bases = [...(live?.bases ?? []), ...(before !== undefined ? [before] : [])].slice(-BASES);
    const older = (live?.bases ?? []).map(base => linkSpans(base, pairs, path)).filter(found => found.length);
    this.watched.set(path, {
      content,
      pairs: [...(live?.pairs ?? []), ...pairs],
      spans: [...(live?.spans ?? []), spans, ...older],
      bases,
      at: this.now()
    });
  }

  private inFile(path: string, text: string): string {
    return this.io.inFile?.(path, text) ?? text;
  }

  /**
   * VAM itself rewrote a watched note again (the rebuild of derived data right after a rename): `after` becomes the text
   * Obsidian's stale offsets are measured against, and the watch survives. Any other text is not VAM's write.
   */
  followWrite(path: string, before: string, after: string): void {
    const watch = this.watched.get(path);
    before = this.inFile(path, before);
    after = this.inFile(path, after);
    if (!watch || watch.content !== before) return;
    if (!structureIsHealthy(after)) return void this.watched.delete(path);
    watch.bases = [...watch.bases, before].slice(-BASES);
    watch.content = after;
  }

  /** VAM rewrote `path` (`before` to `after`) while the moves `pairs` may still be pending in Obsidian: start or follow the watch. */
  rewritten(path: string, before: string, after: string, pairs: readonly RenamePair[]): void {
    if (this.watching(path)) return this.followWrite(path, before, after);
    const spans = pairs.length ? linkSpans(this.inFile(path, before), pairs, path) : [];
    if (spans.length) this.remember(path, after, pairs, spans, before);
  }

  /** A write of a map file, which moved the cards of `renamed` to other paths. */
  wrote(path: string, before: string, after: string, renamed: RenamePair[]): void {
    if (renamed.length) this.remember(path, after, renamed, undefined, before);
    else this.followWrite(path, before, after);
  }

  watching(path: string): boolean {
    return this.watched.has(path);
  }

  /**
   * What a watched note's `current` text is: VAM's own (`same`), an Obsidian stale write that does no harm (`harmless`,
   * the new baseline), one that cut into VAM's text (`repair`, with VAM's text followed through the moves), or not an
   * Obsidian write at all (`foreign`, the watch ends).
   */
  private judge(
    path: string,
    watch: { content: string; pairs: RenamePair[]; spans: [number, number][][] },
    current: string
  ): { kind: "same" } | { kind: "foreign" } | { kind: "harmless" } | { kind: "repair"; repaired: string } {
    if (current === watch.content) return { kind: "same" };
    let replaced: [number, number][] = [];
    const stale = watch.spans.some(spans => {
      replaced = [];
      return isStaleLinkWrite(watch.content, current, watch.pairs, spans, replaced, path);
    });
    if (!stale) return { kind: "foreign" };
    // A replaced stretch of VAM's text that is not a link to the renamed note (the offsets were taken before VAM's rewrite
    // shifted the text) cut into something else, such as a citation footnote's id and revision.
    const links = linkSpans(watch.content, watch.pairs, path);
    const cutIntoText = replaced.some(([start, end]) => !links.some(([s, e]) => s === start && e === end));
    if (!cutIntoText && !markersLost(watch.content, current)) return { kind: "harmless" };
    // Obsidian's update was meant for every link to the renamed note, so the user's own links follow it too.
    return { kind: "repair", repaired: followRenamedLinks(watch.content, watch.pairs, path) };
  }

  /**
   * VAM is about to rewrite a watched note whose text is not the one it remembers (Obsidian's stale write landed first):
   * returns the text to derive from, with a damaging stale write already put right. The repair is made inside VAM's own
   * write, so the rebuild never builds on a damaged note (P31: the rebuild came 14 ms after Obsidian's write, before `check`).
   */
  heal(path: string, text: string, log: (line: string) => void = this.log): string {
    const watch = this.watched.get(path);
    if (!watch || this.now() - watch.at > WINDOW_MS) return text;
    const current = this.inFile(path, text);
    const verdict = this.judge(path, watch, current);
    if (verdict.kind === "foreign") this.watched.delete(path);
    else if (verdict.kind === "harmless") watch.content = current;
    else if (verdict.kind === "repair") {
      watch.content = verdict.repaired;
      log(`rename_stale_link_write_repaired path=${path}`);
      return this.io.asRead?.(path, verdict.repaired) ?? verdict.repaired;
    }
    return text;
  }

  async check(path: string, log: (line: string) => void = this.log): Promise<void> {
    const watch = this.watched.get(path);
    if (!watch) return;
    if (this.now() - watch.at > WINDOW_MS) return void this.watched.delete(path);
    const text = await this.io.read(path);
    if (text === null) return void this.watched.delete(path);
    const current = this.inFile(path, text);
    const verdict = this.judge(path, watch, current);
    if (verdict.kind === "same") return;
    if (verdict.kind === "foreign") return void this.watched.delete(path);
    if (verdict.kind === "harmless") {
      watch.content = current;
      return;
    }
    const repaired = verdict.repaired;
    let restored = false;
    await this.io.process(path, text => {
      // Put right on the way in, by a write that heals what it is given.
      restored = text === current || text === repaired;
      return text === current ? repaired : text;
    });
    if (restored) {
      watch.content = repaired;
      log(`rename_stale_link_write_repaired path=${path}`);
    } else this.watched.delete(path);
  }
}
