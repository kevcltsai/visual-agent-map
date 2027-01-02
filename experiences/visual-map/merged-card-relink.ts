import { finishInterruptedMoves } from "../../core/interrupted-move";
import { Notice, TFile } from "obsidian";
import { t } from "../../i18n";
import type { MapDocument } from "../../map-model";
import type { Repository } from "../../repository";
import { rebaseMapNotePaths } from "../../core/repository-map-content";
import { frontmatter } from "../../core/repository-frontmatter";

/** Copies a file into VAM's backup folder; the plugin's `backupBookNote`. */
type Backup = (path: string, content: string) => Promise<{ ok: boolean }>;

/** How far apart the writes of one merge may be: a parked note written later than this was changed on purpose. */
const MERGE_WRITES_MS = 10_000;

/**
 * Up to 0.39.0 a merge that kept a source card's name left the merged card on that source's parked note, with the merged note in
 * no map; the next edit of the card then wrote over the source's only text. Puts such a card on its own note again and tells the
 * cards' names. Only an unmistakable case is touched: the card's note is in Unassigned/ and carries another card's `node-id`,
 * exactly one note under Notes/ carries the card's, that note is on no map and names the parked one as a source, and all its sources
 * are still parked as the merge left them (see {@link untouchedSince}). No text is changed, only Map.md and the generated references, and
 * only after a copy of Map.md was saved: without one, nothing is done.
 */
export async function relinkMergedCards(
  repo: Repository,
  backup: Backup,
  relinked: (title: string) => void,
  failed: (error: unknown) => void = () => undefined
): Promise<void> {
  const maps = await repo.readableMaps();
  const listed = new Set(maps.flatMap(({ map }) => map.nodes.map(node => node.path)));
  // One map that cannot be written must not keep the others, or the notice about them, back.
  for (const { file, map } of maps)
    await relinkMap(repo, backup, file.path, map, listed)
      .then(moved => moved.forEach(relinked))
      .catch(failed);
}

async function relinkMap(
  repo: Repository,
  backup: Backup,
  mapPath: string,
  map: MapDocument,
  listed: ReadonlySet<string>
): Promise<string[]> {
  const root = repo.topicRoot(mapPath);
  const parked = map.nodes.filter(node => node.path.startsWith(`${root}/Unassigned/`));
  if (!parked.length) return [];
  // Read from the files: at startup Obsidian's cache may not hold them yet.
  const notes = new Map<string, TFile[]>();
  for (const note of repo.app.vault.getMarkdownFiles()) {
    if (!note.path.startsWith(`${root}/Notes/`) || listed.has(note.path)) continue;
    const id = (await properties(repo, note.path))?.["node-id"];
    if (typeof id === "string") notes.set(id, [...(notes.get(id) ?? []), note]);
  }
  const moves = new Map<string, { from: string; to: string }>();
  for (const node of parked) {
    const own = notes.get(node.id) ?? [];
    const old = (await properties(repo, node.path))?.["node-id"];
    if (own.length !== 1 || typeof old !== "string" || !old || old === node.id) continue;
    const sources = (await properties(repo, own[0].path))?.["source-notes"];
    if (!Array.isArray(sources) || !sources.includes(node.path)) continue;
    if (await untouchedSince(repo, sources, `${root}/Unassigned/`))
      moves.set(node.id, { from: node.path, to: own[0].path });
  }
  if (!moves.size) return [];
  const saved = await backup(mapPath, await repo.app.vault.read(repo.file(mapPath)));
  if (!saved.ok) throw new Error(`${mapPath}: not backed up, so its merged cards were left as they are`);
  await repo.updateMap(mapPath, current => {
    rebaseMapNotePaths(current, (path, id) => {
      const move = id === undefined ? undefined : moves.get(id);
      return move?.from === path ? move.to : path;
    });
  });
  // The map is written: what follows may fail without the owner missing the notice.
  await repo.rebuildDerivedData({ roots: [root] }).catch(() => undefined);
  return [...moves.values()].map(({ to }) => to.slice(to.lastIndexOf("/") + 1).replace(/\.md$/, ""));
}

/**
 * Whether the `sources` of a merge are all still parked and as the merge left them: it stamped them (`updated`) one after another, so
 * a later stamp of VAM on one, or a later file time (text typed in Obsidian), shows. The merged note's own times do not: moving a
 * source stamps it again, and a synced file has the time of its copy.
 */
async function untouchedSince(repo: Repository, sources: unknown[], folder: string): Promise<boolean> {
  const times: number[] = [];
  for (const path of sources) {
    const file = typeof path === "string" ? repo.app.vault.getAbstractFileByPath(path) : null;
    if (!(file instanceof TFile) || !file.path.startsWith(folder)) return false;
    times.push(Date.parse(String((await properties(repo, file.path))?.updated)), file.stat.mtime);
  }
  return sources.length > 1 && Math.max(...times) - Math.min(...times) < MERGE_WRITES_MS;
}

/** {@link relinkMergedCards} as VAM starts: the notice stays until it is closed, because the cards show another text now. */
export async function relinkAtStartup(
  repo: Repository,
  log: (line: string) => void,
  plugin: { backupBookNote: Backup }
): Promise<void> {
  const names: string[] = [];
  const failed = (error: unknown): void => log(error instanceof Error ? error.message : String(error));
  // First: a map whose notes it cannot find has no cards to relink.
  await finishInterruptedMoves(repo, failed);
  await relinkMergedCards(
    repo,
    (path, text) => plugin.backupBookNote(path, text),
    title => names.push(title),
    failed
  ).catch(failed);
  if (names.length) new Notice(t("ui.merged_cards_relinked_0", names.join(t("ui.list_separator"))), 0);
}

/** The front matter of the note at `path`; none when it cannot be read or parsed. */
async function properties(repo: Repository, path: string): Promise<Record<string, unknown> | null> {
  try {
    return frontmatter(await repo.app.vault.read(repo.file(path)));
  } catch {
    return null;
  }
}
