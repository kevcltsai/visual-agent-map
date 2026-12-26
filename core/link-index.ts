import { isNoteBackupPath } from "./blocks/block-files";
import type { App, CachedMetadata, Plugin, TFile } from "obsidian";
import { mapPool, NOTE_READS } from "./map-pool";
import { frontmatter, marker } from "./repository-frontmatter";

/** What a note says, as far as moving and renaming other notes needs to know. */
export interface KnownNote {
  properties: Record<string, unknown>;
  /** The text that can hold a link: its link targets (or the lines they are on) and its properties. */
  links: string;
  /** Whether it lists source notes or reference materials: plain paths, which a move of such a note changes. */
  listsPaths: boolean;
}

const listsPaths = (properties: Record<string, unknown>): boolean =>
  [properties["source-notes"], properties["reference-materials"]].some(list => Array.isArray(list) && list.length > 0);

/**
 * What the notes of the vault say, from Obsidian's metadata cache only where the cache cannot be behind the file. The cache
 * lags after a write and nothing tells reliably when it has caught up, so a note that was written, created or indexed since
 * VAM started is never answered from it; nor is any note before Obsidian has finished its first indexing. VAM reads such a
 * note itself. Either way the answer is kept until the file changes: a step that moves 20 cards asks about every note 20 times.
 */
export class LinkIndex {
  ready = false;
  private readonly touched = new Set<string>();
  /** Holds while the file has this time and size and no event came for it. */
  private readonly kept = new Map<string, KnownNote & { mtime: number; size: number }>();
  private events = 0;
  constructor(
    private readonly app: App,
    private readonly startedAt = Date.now()
  ) {}

  /** Obsidian has indexed every file once. */
  indexed(): void {
    this.ready = true;
  }

  /** A vault or metadata event for the note at `path`. */
  touch(path: string): void {
    this.touched.add(path);
    this.kept.delete(path);
    this.events++;
  }

  renamed(oldPath: string, path: string): void {
    if (this.touched.has(oldPath)) this.touched.add(path);
    const kept = this.kept.get(oldPath);
    this.kept.delete(oldPath);
    this.kept.delete(path);
    if (kept) this.kept.set(path, kept);
    this.events++;
  }

  /** The indexed data of `file`, or null when it may be behind the file: read the note instead. */
  private cacheOf(file: TFile): CachedMetadata | null {
    // A write VAM just made shows in the file's time before its event arrives; Sync and git keep the old time, but send the event.
    if (!this.ready || this.touched.has(file.path) || !(file.stat?.mtime < this.startedAt)) return null;
    // Obsidian keeps the old entry when its own read of a changed note failed: the entry must be of the file as it is now.
    const entry = (this.app.metadataCache as { fileCache?: Record<string, { mtime?: number; size?: number }> })
      .fileCache?.[file.path];
    if (entry?.mtime !== file.stat.mtime || entry.size !== file.stat.size) return null;
    return this.app.metadataCache.getFileCache(file);
  }

  private keep(path: string, mtime: number | undefined, size: number | undefined, known: KnownNote): KnownNote {
    if (this.ready && mtime !== undefined && size !== undefined) this.kept.set(path, { ...known, mtime, size });
    return known;
  }

  /** What `file` says now, without opening it. Null: {@link read} it. */
  known(file: TFile): KnownNote | null {
    const kept = this.kept.get(file.path);
    if (kept && kept.mtime === file.stat?.mtime && kept.size === file.stat.size) return kept;
    const cache = this.cacheOf(file);
    if (!cache) return null;
    const properties = cache.frontmatter ?? {};
    const links = [...(cache.links ?? []), ...(cache.embeds ?? [])].map(item => item.link);
    return this.keep(file.path, file.stat.mtime, file.stat.size, {
      properties,
      links: linkText(links, properties),
      listsPaths: listsPaths(properties)
    });
  }

  /** What `file` says now, from its text. */
  async read(file: TFile): Promise<KnownNote> {
    const { path, stat } = file,
      mtime = stat?.mtime,
      size = stat?.size,
      events = this.events;
    const text = await this.app.vault.cachedRead(file);
    const properties = frontmatter(text);
    const lines = text.split("\n").filter(line => line.includes("[[") || line.includes("](") || line.includes("]:"));
    const known = { properties, links: linkText(lines, properties), listsPaths: listsPaths(properties) };
    // Anything that happened while it was read may have been a change of this note: it is read again next time.
    return events === this.events ? this.keep(path, mtime, size, known) : known;
  }

  /** Every VAM note with what it says now; only notes nothing is known of are opened. Without `failed`, one that cannot be read throws. */
  async vamNotes(failed?: (error: unknown) => void): Promise<Array<{ file: TFile; known: KnownNote }>> {
    type Note = { file: TFile; known: KnownNote };
    const notes: Array<Note | null> = [];
    const unread: Array<{ file: TFile; place: number; isVam: boolean }> = [];
    for (const file of this.app.vault.getMarkdownFiles()) {
      if (isNoteBackupPath(file.path)) continue; // a copy of a card, not a card
      const known = this.known(file);
      if (known) {
        if (marker(known.properties["agent-map-node"])) notes.push({ file, known });
        continue;
      }
      const cache = this.app.metadataCache.getFileCache(file);
      if (cache && !marker(cache.frontmatter?.["agent-map-node"])) continue;
      unread.push({ file, place: notes.push(null) - 1, isVam: !!cache });
    }
    // After a full rebuild this is every VAM note: a few are read at a time.
    await mapPool(unread, NOTE_READS, async ({ file, place, isVam }) => {
      try {
        const known = await this.read(file);
        if (isVam || marker(known.properties["agent-map-node"])) notes[place] = { file, known };
      } catch (error) {
        if (!failed) throw error;
        failed(error);
      }
    });
    return notes.filter((note): note is Note => note !== null);
  }
}

/** One new string: a piece of a note's text would keep the whole note in memory. */
function linkText(links: readonly string[], properties: Record<string, unknown>): string {
  const texts = ["", ...links];
  // The generated references are written again by the rebuild; only the user's own properties can hold another link.
  for (const [key, value] of Object.entries(properties))
    if (key !== "agent-map-references" && value !== null && (typeof value === "string" || typeof value === "object"))
      texts.push(typeof value === "string" ? value : JSON.stringify(value));
  return texts.join("\n");
}

/** Keeps `index` told of what changes. Started when the layout is ready: while the vault loads, Obsidian reports every file as created. */
export function watchLinkIndex(plugin: Plugin, index: LinkIndex): void {
  const touch = (file: { path: string }): void => index.touch(file.path);
  plugin.registerEvent(plugin.app.vault.on("create", touch));
  plugin.registerEvent(plugin.app.vault.on("modify", touch));
  plugin.registerEvent(plugin.app.vault.on("delete", touch));
  plugin.registerEvent(plugin.app.vault.on("rename", (file, oldPath) => index.renamed(oldPath, file.path)));
  // Notes changed while Obsidian was closed may still wait to be indexed, and its "resolved" event comes before they
  // are done: the index counts as complete once no note was indexed for a few seconds and none is waiting.
  const complete = (): void => {
    const waiting = (plugin.app.metadataCache as { inProgressTaskCount?: number }).inProgressTaskCount;
    if (waiting === 0) index.indexed();
    // Without the count (another Obsidian version) nothing tells when the index is complete: the notes are read instead.
    else if (waiting !== undefined) quiet = window.setTimeout(complete, 5000);
  };
  let quiet = window.setTimeout(complete, 5000);
  plugin.register(() => window.clearTimeout(quiet));
  plugin.registerEvent(
    plugin.app.metadataCache.on("changed", file => {
      touch(file);
      if (index.ready) return;
      window.clearTimeout(quiet);
      quiet = window.setTimeout(complete, 5000);
    })
  );
}
