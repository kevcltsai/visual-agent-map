// What the user has seen of the yellow dots and the first tasks. The lists are in experiences/visual-map/guide/guide-list.ts.

/** "off": never had them (an update, or VAM installed again beside its old maps), or they are over. */
export type FirstTasks = "off" | "on";
interface GuideSettings {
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
/** VAM is installed for the first time: the tasks begin, and what is new to an old user (`features`) is not marked as new. */
export function startFirstTasks(settings: GuideSettings, features: readonly { id: string }[]): void {
  settings.firstTasks = "on";
  settings.guideSeen = features.map(item => item.id);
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
