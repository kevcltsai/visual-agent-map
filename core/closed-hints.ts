import { contentHash } from "./content-hash";

/** How many closed hints are remembered; the oldest go first. What is closed in one press is always kept whole. */
const KEPT = 5000;

/** Names one hint by what it says, so a closed one stays closed after a reload and a new one still shows. */
export const hintKey = (
  kind: "title" | "tree" | "unsourced" | "book" | "change" | "format",
  ...says: readonly string[]
): string => `${kind}:${contentHash(JSON.stringify(says))}`;

export const readClosedHints = (saved: unknown): string[] =>
  Array.isArray(saved) ? saved.filter((key): key is string => typeof key === "string") : [];

/** The remembered keys with `keys` added as the newest. */
export const withClosedHints = (closed: readonly string[], keys: readonly string[]): string[] => {
  const added = new Set(keys);
  return [...closed.filter(key => !added.has(key)), ...added].slice(-Math.max(KEPT, added.size));
};

/** The settings a hint is closed in: what the views need of the plugin. */
export interface ClosedHintsStore {
  settings: { closedHints: string[] };
  saveSettings(): Promise<void>;
}

/** One look-up table per list: every card asks on every paint, and a changed list is a new array. */
const tables = new WeakMap<readonly string[], ReadonlySet<string>>();

/** Whether every one of these hints was closed. */
export const hintsClosed = (store: ClosedHintsStore, keys: readonly string[]): boolean => {
  const list = store.settings.closedHints;
  let closed = tables.get(list);
  if (!closed) tables.set(list, (closed = new Set(list)));
  return keys.every(key => closed.has(key));
};

/** Shows closed hints again. */
export function reopenHints(store: ClosedHintsStore, keys: readonly string[]): void {
  const again = new Set(keys);
  store.settings.closedHints = store.settings.closedHints.filter(item => !again.has(item));
  void store.saveSettings();
}

export function closeHints(store: ClosedHintsStore, keys: readonly string[]): void {
  store.settings.closedHints = withClosedHints(store.settings.closedHints, keys);
  void store.saveSettings();
}
