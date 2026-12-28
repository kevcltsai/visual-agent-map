import { hasOwnStamp } from "./card-props";
import type { App, TFile } from "obsidian";
import type { LinkIndex } from "./link-index";
import { mapPool, NOTE_READS } from "./map-pool";
import { frontmatter, marker } from "./repository-frontmatter";
import { noteLink } from "./repository-note-references";
import type { MapDocument } from "../map-model";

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
  const targets = mapPaths.map(noteLink),
    links = targets.map(target => `[[${target}`);
  const linksToMap = (item: unknown): boolean =>
    typeof item === "string" && links.some(link => item.includes(`${link}]]`) || item.includes(`${link}|`));
  const found: string[] = [];
  for (const file of notes) {
    const known = index.known(file) ?? (await index.read(file)),
      references = known.properties["agent-map-references"];
    // A note whose map keeps its data has the link in its text only.
    const inText = !hasOwnStamp(known.properties) && targets.some(target => known.links.includes(target));
    if (Array.isArray(references) ? references.some(linksToMap) : inText) found.push(file.path);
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

/** Reads the maps in `files`, a few at a time: the ones that can be read, and why each of the others cannot, both in the order of `files`. */
export async function readMaps(
  files: readonly TFile[],
  read: (path: string) => Promise<MapDocument>
): Promise<{ readable: { file: TFile; map: MapDocument }[]; failures: { path: string; error: string }[] }> {
  const readable: { file: TFile; map: MapDocument }[] = [],
    failures: { path: string; error: string }[] = [];
  const results = await mapPool(files, NOTE_READS, file =>
    read(file.path).then(
      map => ({ file, map }),
      (error: unknown) => ({ path: file.path, error: error instanceof Error ? error.message : String(error) })
    )
  );
  for (const result of results) {
    if ("map" in result) readable.push(result);
    else failures.push(result);
  }
  return { readable, failures };
}
