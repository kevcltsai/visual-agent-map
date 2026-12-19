import type { App, CachedMetadata, Plugin, TFile } from "obsidian";

/**
 * The links of notes from Obsidian's metadata cache, only where the cache cannot be behind the file. The cache lags after
 * a write and nothing tells reliably when it has caught up, so a note that was written, created or indexed since VAM
 * started is never answered from it; nor is any note before Obsidian has finished its first indexing.
 */
export class LinkIndex {
  ready = false;
  private readonly touched = new Set<string>();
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
  }

  renamed(oldPath: string, path: string): void {
    if (this.touched.has(oldPath)) this.touched.add(path);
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

  /** The properties of `file`. Null: read the note instead. */
  propertiesOf(file: TFile): Record<string, unknown> | null {
    const cache = this.cacheOf(file);
    return cache && (cache.frontmatter ?? {});
  }

  /** The texts of `file` that can hold a link: its link targets and its properties. Null: read the note instead. */
  linksOf(file: TFile): string[] | null {
    const cache = this.cacheOf(file);
    if (!cache) return null;
    const texts = [...(cache.links ?? []), ...(cache.embeds ?? [])].map(item => item.link);
    // The generated references are written again by the rebuild; only the user's own properties can hold another link.
    for (const [key, value] of Object.entries(cache.frontmatter ?? {}))
      if (key !== "agent-map-references" && value !== null && (typeof value === "string" || typeof value === "object"))
        texts.push(typeof value === "string" ? value : JSON.stringify(value));
    return texts;
  }
}

/** Keeps `index` told of what changes. Started when the layout is ready: while the vault loads, Obsidian reports every file as created. */
export function watchLinkIndex(plugin: Plugin, index: LinkIndex): void {
  const touch = (file: { path: string }): void => index.touch(file.path);
  plugin.registerEvent(plugin.app.vault.on("create", touch));
  plugin.registerEvent(plugin.app.vault.on("modify", touch));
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
