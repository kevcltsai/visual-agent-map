import type { App, WorkspaceLeaf } from "obsidian";

/** The view of 「讀這本書」 (book-reader-view.ts). Kept apart from it: the map opens a book without loading the whole reader. */
export const BOOK_READER_VIEW = "visual-agent-map-book";

/** Shows the book of the map at `mapPath`, its tab when it is open already, else a new one; with `chapter` (a card's id) at that chapter. */
export async function openBookReader({ workspace }: App, mapPath: string, chapter?: string): Promise<void> {
  const isThisBook = (leaf: WorkspaceLeaf): boolean =>
    (leaf.getViewState().state as { map?: unknown } | undefined)?.map === mapPath;
  const open = workspace.getLeavesOfType(BOOK_READER_VIEW).find(isThisBook);
  const leaf = open ?? workspace.getLeaf("tab");
  if (!open || chapter)
    await leaf.setViewState({
      type: BOOK_READER_VIEW,
      state: { map: mapPath, ...(chapter ? { chapter } : {}) },
      active: true
    });
  await workspace.revealLeaf(leaf);
  workspace.setActiveLeaf(leaf, { focus: true });
}
