import { contentHash } from "./content-hash";

/** How many closed hints are remembered; the oldest go first. */
const KEPT = 500;

/** Names one hint by what it says, so a closed one stays closed after a reload and a new one still shows. */
export const hintKey = (kind: "title" | "tree" | "unsourced" | "book" | "change", ...says: readonly string[]): string =>
  `${kind}:${contentHash(JSON.stringify(says))}`;

export const readClosedHints = (saved: unknown): string[] =>
  Array.isArray(saved) ? saved.filter((key): key is string => typeof key === "string").slice(-KEPT) : [];

/** The remembered keys with `keys` added as the newest. */
export const withClosedHints = (closed: readonly string[], keys: readonly string[]): string[] =>
  [...new Set([...closed.filter(key => !keys.includes(key)), ...keys])].slice(-KEPT);

/** The settings a hint is closed in: what the views need of the plugin. */
export interface ClosedHintsStore {
  settings: { closedHints: string[] };
  saveSettings(): Promise<void>;
}

/** Whether every one of these hints was closed. */
export const hintsClosed = (store: ClosedHintsStore, keys: readonly string[]): boolean => {
  const closed = new Set(store.settings.closedHints);
  return keys.every(key => closed.has(key));
};

/** Shows a closed hint again. */
export function reopenHint(store: ClosedHintsStore, key: string): void {
  store.settings.closedHints = store.settings.closedHints.filter(item => item !== key);
  void store.saveSettings();
}

export function closeHints(store: ClosedHintsStore, keys: readonly string[]): void {
  store.settings.closedHints = withClosedHints(store.settings.closedHints, keys);
  void store.saveSettings();
}
