import { TFile, type App } from "obsidian";
import type { CardStore } from "../../core/card-store";
import { mapCards } from "../../core/card-data";
import { cardText, cardVault } from "../../core/card-vault";
import { mapPool, NOTE_READS } from "../../core/map-pool";
import { readAhead, readOneOfMany } from "../../core/read-ahead";
import type VisualAgentMapPlugin from "../../main";
import type { Repository } from "../../repository";
import type { OpenNoteView } from "./book-pipeline-callouts";

/** Maps that keep their own data (core/card-store.ts) are read and written as such from here on. */
export function startCardStore(plugin: VisualAgentMapPlugin): void {
  const { cards } = plugin.repo;
  const { vault, metadataCache } = plugin.app;
  const touch = (file: { path: string }): void => cards.touch(file.path);
  plugin.registerEvent(vault.on("create", touch));
  plugin.registerEvent(vault.on("modify", touch));
  plugin.registerEvent(vault.on("delete", touch));
  plugin.registerEvent(vault.on("rename", (file, from) => cards.renamed(from, file.path)));
  plugin.registerEvent(metadataCache.on("changed", file => cards.touch(file.path, true)));
  cards.spare = path => plugin.mapRescue.cardsOf(path);
  cards.keepDamaged = content => plugin.mapRescue.keepDamaged(content);
  cards.failed = (path, error) => plugin.recordFailure(path, error);
  // What a map keeps of a card changed: whoever goes by the note's file is told as if that had changed.
  cards.changed = paths => {
    for (const path of paths) {
      const file = vault.getAbstractFileByPath(path);
      if (!(file instanceof TFile)) continue;
      plugin.dropKnowledgeIndex(file);
      plugin.noteModified(file);
    }
  };
  cards.start();
}

/**
 * Has the computer fetch what {@link Repository.adoptOrphanNodeNotes} reads at a start: every map and the notes on none of them. That
 * one holds the write queue, in which a map also waits to be opened; on a slow disk it would keep the first map from the screen for as
 * long as all of this takes. Nothing is written or kept here, and a file that cannot be read is left to those that need it.
 */
export async function fetchMaps(repo: Repository): Promise<void> {
  const listed = new Set<string>();
  const { app } = repo;
  try {
    await mapPool(await repo.mapFiles(), NOTE_READS, async (file: TFile) => {
      const text = await readOneOfMany(app, file).catch(() => "");
      for (const node of mapCards(text).nodes) listed.add(node.path);
    });
    const unlisted = (await repo.markedFiles("agent-map-node")).filter(file => !listed.has(file.path));
    await mapPool(unlisted, NOTE_READS, file => readAhead(app, file));
  } catch {
    // Only to be faster.
  }
}

/** The open editors of a note, each with the whole text of the card; what the map keeps goes there when one is changed. */
export const wholeNoteViews = (cards: CardStore, path: string, views: readonly OpenNoteView[]): OpenNoteView[] =>
  views.map(view => ({
    text: () => cards.joined(path, view.text()),
    replace: next => view.replace(cards.edited(path, next))
  }));

/** The whole text of a card, from its open editor when there is one. */
export async function readWholeNote(app: App, path: string, open: OpenNoteView | undefined): Promise<string> {
  if (open) return cardText(app, path, open.text());
  const file = app.vault.getAbstractFileByPath(path);
  if (!(file instanceof TFile)) throw new Error("missing");
  return cardVault(app).read(file);
}
