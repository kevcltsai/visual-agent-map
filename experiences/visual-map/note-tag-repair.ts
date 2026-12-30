import type VisualAgentMapPlugin from "../../main";
import { isNoteBackupPath } from "../../core/blocks/block-files";
import { matchesAiHash, summaryOwner } from "../../core/detail-ai-hash";
import { errorMessage } from "../../core/error-message";
import { repairTags } from "../../core/note-tags";
import { cardVault } from "../../core/card-vault";

/**
 * Goes once through the cards written before VAM kept its `#` from becoming tags, and gives those a backslash. Only cards that show a
 * tag in their text are opened; each is saved as an earlier version first, and what a reader sees stays the same. Null: all done; else why not.
 */
export async function repairNoteTags(plugin: VisualAgentMapPlugin, stopped: () => boolean): Promise<string | null> {
  const { metadataCache } = plugin.app;
  const vault = cardVault(plugin.app);
  let failed: string | null = null;
  // A tag the user has in a note that is no card is one of their own: the AI may only have kept it.
  const own = new Set<string>();
  for (const file of vault.getMarkdownFiles()) {
    const cache = metadataCache.getFileCache(file);
    if (!cache || cache.frontmatter?.["agent-map-node"] || isNoteBackupPath(file.path)) continue;
    for (const { tag } of cache.tags ?? []) own.add(tag.slice(1));
    const listed: unknown = cache.frontmatter?.tags;
    for (const tag of Array.isArray(listed) ? listed : typeof listed === "string" ? listed.split(/[\s,]+/) : [])
      own.add(String(tag).replace(/^#/, ""));
  }
  for (const file of vault.getMarkdownFiles()) {
    if (stopped()) return "stopped";
    const cache = metadataCache.getFileCache(file);
    if (!cache?.tags?.length || !cache.frontmatter?.["agent-map-node"] || isNoteBackupPath(file.path)) continue;
    try {
      const raw = await vault.read(file);
      const note = await plugin.repo.readNote(file.path);
      const ai = [
        ...(matchesAiHash(note) ? [note.detail] : []),
        ...(summaryOwner(note) === "ai" ? [note.summary] : [])
      ];
      const next = repairTags(raw, ai, own);
      // Under a locked card the note is left as it is, like the locked card itself.
      if (next === raw || (await plugin.repo.lockedAbove(file.path))) continue;
      if (!(await plugin.backupBookNote(file.path, raw)).ok) throw new Error(`${file.path}: no backup`);
      if (
        (await plugin.repo.updateNoteRawGuarded(file.path, () => next, { expectedContent: raw, byAi: true })) !==
        "written"
      )
        throw new Error(`${file.path}: changed meanwhile`);
    } catch (error) {
      failed = errorMessage(error);
    }
  }
  return failed;
}
