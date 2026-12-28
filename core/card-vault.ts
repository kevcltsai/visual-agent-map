import type { App, TAbstractFile, TFile } from "obsidian";
import type { CardStore } from "./card-store";

/** The store of an app, and of the vaults {@link cardVault} gives for it. */
const stores = new WeakMap<object, { store: CardStore; vault: () => App["vault"] }>();
export function useCardStore(app: App, store: CardStore, vault: () => App["vault"]): void {
  stores.set(app, { store, vault });
}
/** The vault to read a card's note from: a note of a map that keeps its own data reads whole. Its writes stop with the plugin. */
export function cardVault(app: App): App["vault"] {
  const held = stores.get(app);
  if (!held?.store.active) return app.vault;
  const vault = held.vault();
  stores.set(vault, held);
  return vault;
}
/** The whole text of the note at `path` whose open editor holds `text`. */
export const cardText = (app: App, path: string, text: string): string =>
  stores.get(app)?.store.joined(path, text) ?? text;
/** What a card's note will read as once `text` was written to it. */
export const settledCard = (app: App, path: string, text: string, was: string): string =>
  stores.get(app)?.store.settled(path, text, was) ?? text;
/** What goes in the open editor of the note at `path` for the whole text `text`; the map gets the rest. */
export const editedCard = (app: App, path: string, text: string): string =>
  stores.get(app)?.store.edited(path, text) ?? text;
/** What the map keeps of the note at `path`, for whoever goes by the look of the file whether a note changed. */
export const cardStamp = (from: App | App["vault"], path: string): string => stores.get(from)?.store.stamp(path) ?? "";
/** Changes whenever the text of the card at `path` does; "" when nobody can tell. */
export const noteStamp = (vault: App["vault"], file: TAbstractFile | null): string => {
  const { stat } = (file ?? {}) as Partial<TFile>;
  return file && stat ? `${stat.mtime}:${stat.size}:${cardStamp(vault, file.path)}` : "";
};
/** The properties of a note as Obsidian has them indexed, with what its map keeps. */
export function cardProperties(app: App, path: string): Record<string, unknown> | undefined {
  const own = app.metadataCache.getCache(path)?.frontmatter;
  return stores.get(app)?.store.properties(path, own ?? {}) ?? own;
}
/** Takes an item away with `work`, past the vault: its cards get everything their map keeps first, as with any other way to leave. */
export async function takeAway(app: App, item: TAbstractFile, work: () => Promise<void>): Promise<void> {
  const store = stores.get(app)?.store;
  if (!store?.active) return work();
  await store.giveBack(item);
  try {
    await work();
  } catch (error) {
    await store.stays(item);
    throw error;
  }
}
