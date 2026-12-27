// What the user has seen of the yellow dots and the first tasks. The lists are in experiences/visual-map/guide/guide-list.ts.

/** "off": never had them (an update, or VAM installed again beside its old maps), or they are over. */
export type FirstTasks = "off" | "on";
export interface GuideSettings {
  guideSeen: string[];
  firstTasks: FirstTasks;
}
export interface GuideStore {
  settings: GuideSettings;
  saveSettings(): Promise<void>;
}

export function readGuide(saved: Partial<GuideSettings> | null): GuideSettings {
  const seen: unknown = saved?.guideSeen;
  return {
    guideSeen: Array.isArray(seen) ? seen.filter((id): id is string => typeof id === "string") : [],
    firstTasks: saved?.firstTasks === "on" ? "on" : "off"
  };
}
export const guideSaw = ({ settings }: GuideStore, id: string): boolean => settings.guideSeen.includes(id);

/** Remembers these as seen; false when they all were. */
export function markGuideSeen(store: GuideStore, ids: readonly string[]): boolean {
  const added = ids.filter(id => !guideSaw(store, id));
  if (!added.length) return false;
  store.settings.guideSeen = [...store.settings.guideSeen, ...added];
  void store.saveSettings();
  return true;
}
