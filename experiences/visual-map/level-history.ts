import type { LevelShow } from "./levels/reading-page";

/** Obsidian leaf history for 閱讀模式. The running app has these methods; the public types do not. */
interface LevelHistoryLeaf {
  history?: { pushState(state: unknown): void };
  getHistoryState?: () => unknown;
}

interface LevelPlaceHost {
  readingId: string | null;
  readingShow: LevelShow;
  restorePlace(id: string | null, show: LevelShow): void;
}

/** Records and restores the open level so Obsidian's back button can return to it. */
export class LevelHistory {
  private restoring = false;
  remember(leaf: LevelHistoryLeaf | null | undefined): void {
    if (this.restoring || !leaf?.history?.pushState || !leaf.getHistoryState) return;
    leaf.history.pushState(leaf.getHistoryState());
  }
  restore(state: Record<string, unknown>, levels: LevelPlaceHost): void {
    const id = typeof state.level === "string" ? state.level : null;
    const show = state.show === "text" || state.show === "related" || state.show === "kids" ? state.show : "kids";
    if ((levels.readingId ?? null) === id && (!id || levels.readingShow === show)) return;
    this.restoring = true;
    try {
      levels.restorePlace(id, show);
    } finally {
      this.restoring = false;
    }
  }
}
