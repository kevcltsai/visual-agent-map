import { Notice, TFile } from "obsidian";
import { t } from "../../i18n";
import type { Repository } from "../../repository";
import { rebaseMapNotePaths } from "../../core/repository-map-content";
import { frontmatter } from "../../core/repository-frontmatter";

/** How long the writes of one merge may take: a parked note written later than this after the merged note was changed on purpose. */
const MERGE_WRITES_MS = 10_000;

/**
 * Up to 0.39.0 a merge that kept a source card's name left the merged card on that source's parked note, with the merged note in
 * no map; the next edit of the card then wrote over the source's only text. Puts such a card on its own note again and returns
 * the cards' names. Only an unmistakable case is touched: the card's note is in Unassigned/ and carries another card's
 * `node-id`, exactly one note under Notes/ carries the card's, that note is on no map, and the parked one has not been written
 * since the merge (text added to it since stays on the card). No note is changed, only Map.md.
 */
export async function relinkMergedCards(repo: Repository): Promise<string[]> {
  const maps = await repo.readableMaps();
  const listed = new Set(maps.flatMap(({ map }) => map.nodes.map(node => node.path)));
  const vault = repo.app.vault;
  const names: string[] = [];
  for (const { file, map } of maps) {
    const root = repo.topicRoot(file.path);
    const parked = map.nodes.filter(node => node.path.startsWith(`${root}/Unassigned/`));
    if (!parked.length) continue;
    // Read from the files: at startup Obsidian's cache may not hold them yet.
    const notes = new Map<string, TFile[]>();
    for (const note of vault.getMarkdownFiles()) {
      if (!note.path.startsWith(`${root}/Notes/`) || listed.has(note.path)) continue;
      const id = (await properties(repo, note))["node-id"];
      if (typeof id === "string") notes.set(id, [...(notes.get(id) ?? []), note]);
    }
    const moves = new Map<string, { from: string; to: string }>();
    for (const node of parked) {
      const at = vault.getAbstractFileByPath(node.path);
      const own = notes.get(node.id) ?? [];
      if (!(at instanceof TFile) || own.length !== 1) continue;
      const old = await properties(repo, at);
      if (typeof old["node-id"] !== "string" || !old["node-id"] || old["node-id"] === node.id) continue;
      // `updated` is VAM's own stamp, the file time also shows text typed in Obsidian.
      // The merged note's own stamp can be later than the merge (a moved source rewrites its list), its creation time cannot.
      const merged = Math.min(Date.parse(String((await properties(repo, own[0])).updated)), own[0].stat.ctime);
      const written = Math.max(Date.parse(String(old.updated)), at.stat.mtime);
      if (!(written - merged < MERGE_WRITES_MS)) continue;
      moves.set(node.id, { from: node.path, to: own[0].path });
    }
    if (!moves.size) continue;
    await repo.updateMap(file.path, current => {
      rebaseMapNotePaths(current, (path, id) => {
        const move = id === undefined ? undefined : moves.get(id);
        return move?.from === path ? move.to : path;
      });
    });
    for (const { to } of moves.values()) names.push((await repo.readNote(to)).title);
    await repo.rebuildDerivedData({ roots: [root] });
  }
  return names;
}

/** {@link relinkMergedCards} as VAM starts: the notice stays until it is closed, because the cards show another text now. */
export async function relinkAtStartup(repo: Repository, log: (line: string) => void): Promise<void> {
  try {
    const names = await relinkMergedCards(repo);
    if (names.length) new Notice(t("ui.merged_cards_relinked_0", names.join(t("ui.list_separator"))), 0);
  } catch (error) {
    log(error instanceof Error ? error.message : String(error));
  }
}

/** The front matter of a note; one that cannot be read or parsed has none. */
async function properties(repo: Repository, file: TFile): Promise<Record<string, unknown>> {
  try {
    return frontmatter(await repo.app.vault.read(file));
  } catch {
    return {};
  }
}
