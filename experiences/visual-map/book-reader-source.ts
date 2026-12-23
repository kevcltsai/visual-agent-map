import { TFile, type App } from "obsidian";
import { bookScopeNodes, bookScopeRoot } from "../../core/book-tree";
import { restrictSourceToTree } from "../../core/share-trees";
import type { MapDocument } from "../../map-model";
import type { Note, Repository } from "../../repository";
import type { ShareSource } from "../sharing/share-exporter";
import { resolveCoverWithFrame } from "./card-cover";

/** The picture a card shows as its cover, as the map finds it. */
function coverPath(app: App, notePath: string): string | null {
  const file = app.vault.getAbstractFileByPath(notePath);
  if (!(file instanceof TFile)) return null;
  const cover = resolveCoverWithFrame(app.metadataCache.getFileCache(file), link =>
    app.metadataCache.getFirstLinkpathDest(link, notePath)
  );
  return cover && "path" in cover ? cover.path : null;
}

/** What the book takes from its map file: the cards, their order and place, and the run. Moving or zooming the map changes none of it. */
export const bookSignature = (map: MapDocument): string =>
  JSON.stringify([
    map.title,
    map.bookPipeline,
    bookScopeNodes(map.nodes).map(({ id, path, parentId, x, y }) => [id, path, parentId, x, y])
  ]);

/** The book on the map at `mapPath`, read from the vault: the reader needs no open map, so it also comes back after a restart. */
export async function readBookSource(
  app: App,
  repo: Pick<Repository, "readMap" | "readNote">,
  mapPath: string
): Promise<{ source: ShareSource; rootId: string; signature: string } | null> {
  const map = await repo.readMap(mapPath);
  const root = bookScopeRoot(map.nodes);
  if (!root) return null;
  const nodes = bookScopeNodes(map.nodes);
  const notes = new Map<string, Note>();
  const covers = new Map<string, string>();
  await Promise.all(
    nodes.map(async node => {
      // A chapter whose file is gone is left out, as on the map; the others are still a book.
      const note = await repo.readNote(node.path).catch(() => null);
      if (!note) return;
      notes.set(node.id, note);
      const cover = coverPath(app, node.path);
      if (cover) covers.set(node.id, cover);
    })
  );
  if (!notes.size) return null;
  const whole: ShareSource = { map, notes, covers, mapPath };
  return {
    source: nodes.length === map.nodes.length ? whole : restrictSourceToTree(whole, root.id),
    rootId: root.id,
    signature: bookSignature(map)
  };
}
