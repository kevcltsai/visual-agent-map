import type { App, CachedMetadata, TFile } from "obsidian";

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
    return this.app.metadataCache.getFileCache(file);
  }

  /** The properties of `file`. Null: read the note instead. */
  propertiesOf(file: TFile): Record<string, unknown> | null {
    const cache = this.cacheOf(file);
    return cache && ((cache.frontmatter as Record<string, unknown> | undefined) ?? {});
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
