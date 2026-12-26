import { Notice, type App } from "obsidian";
import { t } from "../../i18n";
import { errorNotice } from "./note-style-picker";

/** The view of an earlier version of a note (old-version-view.ts). Kept apart from it, so the map loads no view to open one. */
export const OLD_VERSION_VIEW = "visual-agent-map-old-version";

/** Shows the version kept at `path` in a tab. */
export async function openNoteVersion({ workspace }: App, path: string | null | undefined): Promise<void> {
  if (!path) return void new Notice(t("ui.old_version_gone"));
  try {
    const leaf = workspace.getLeaf("tab");
    await leaf.setViewState({ type: OLD_VERSION_VIEW, state: { version: path }, active: true });
    await workspace.revealLeaf(leaf);
  } catch (error) {
    errorNotice(error);
  }
}
