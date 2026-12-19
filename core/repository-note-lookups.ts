import type { App, TFile } from "obsidian";
import type { LinkIndex } from "./link-index";
import { frontmatter, marker } from "./repository-frontmatter";
import { noteLink } from "./repository-note-references";

const citedNow = new WeakMap<App, Set<string>>();

/** Every path a VAM note cites, per the metadata cache. A folder rename asks once per file in one go, so the answer is kept while those events run. */
export function citedPaths(app: App): Set<string> {
  const known = citedNow.get(app);
  if (known) return known;
  const cited = new Set<string>();
  for (const note of app.vault.getMarkdownFiles()) {
    const fm = app.metadataCache.getFileCache(note)?.frontmatter;
    if (!fm || !marker(fm["agent-map-node"])) continue;
    for (const list of [fm["source-notes"], fm["reference-materials"]] as unknown[])
      if (Array.isArray(list)) for (const path of list) if (typeof path === "string") cited.add(path);
  }
  citedNow.set(app, cited);
  void Promise.resolve().then(() => citedNow.delete(app));
  return cited;
}

/** Those of `notes` whose generated references link to one of the map files at `mapPaths`. */
export async function notesLinkedToMaps(
  app: App,
  index: LinkIndex,
  notes: readonly TFile[],
  mapPaths: readonly string[]
): Promise<string[]> {
  const links = mapPaths.map(path => `[[${noteLink(path)}`);
  const linksToMap = (item: unknown): boolean =>
    typeof item === "string" && links.some(link => item.includes(`${link}]]`) || item.includes(`${link}|`));
  const found: string[] = [];
  for (const file of notes) {
    const fm = index.propertiesOf(file) ?? frontmatter(await app.vault.cachedRead(file));
    const references = fm["agent-map-references"];
    if (Array.isArray(references) && references.some(linksToMap)) found.push(file.path);
  }
  return found;
}

/**
 * Maps whose frontmatter does not parse. Obsidian keeps no `frontmatter` for such a note, so markedFiles never sees it,
 * but it still reports where the block is: only those notes are read, and only the ones that name the marker.
 */
export async function unreadableFrontmatterMaps(app: App): Promise<{ path: string; error: string }[]> {
  const failures: { path: string; error: string }[] = [];
  for (const file of app.vault.getMarkdownFiles()) {
    const cache = app.metadataCache.getFileCache(file);
    if (!cache?.frontmatterPosition || cache.frontmatter) continue;
    const content = await app.vault.cachedRead(file);
    const block = content.match(/^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/)?.[1] ?? "";
    if (!/^["']?visual-agent-map["']?\s*:/m.test(block)) continue;
    try {
      frontmatter(content);
    } catch (error) {
      failures.push({ path: file.path, error: error instanceof Error ? error.message : String(error) });
    }
  }
  return failures;
}
