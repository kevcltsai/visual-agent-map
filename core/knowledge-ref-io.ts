import { type App, TFile } from "obsidian";
import { sourceRevision } from "../ai/reference-materials";
import type { MapDocument } from "../map-model";
import { linkedCardFacts } from "./card-trust";
import { frontmatter } from "./repository-frontmatter";

/** The part of the repository this reads through. */
interface KnowledgeRefReads {
  app: App;
  mapFiles(): Promise<TFile[]>;
  readMap(path: string): Promise<MapDocument>;
  readNoteSnapshot(path: string): Promise<{ note: Parameters<typeof linkedCardFacts>[0]; content: string }>;
}

/**
 * The vault as the knowledge-reference resolver reads it (P4.3): only maps that carry the marker, each read fresh, a
 * failure reported as null. Nothing here writes.
 */
export function knowledgeRefIO(repo: KnowledgeRefReads) {
  const { app } = repo;
  return {
    mapPaths: async () => (await repo.mapFiles()).map(file => file.path),
    readMap: (path: string) => repo.readMap(path).catch(() => null),
    noteFrontmatter: async (path: string) => {
      const file = app.vault.getAbstractFileByPath(path);
      if (!(file instanceof TFile)) return null;
      const cached = app.metadataCache.getFileCache(file)?.frontmatter;
      return cached ?? frontmatter(await app.vault.cachedRead(file));
    },
    readNote: async (path: string) => {
      try {
        const { note, content } = await repo.readNoteSnapshot(path);
        return { ...linkedCardFacts(note), revision: sourceRevision(content) };
      } catch {
        return null;
      }
    }
  };
}
