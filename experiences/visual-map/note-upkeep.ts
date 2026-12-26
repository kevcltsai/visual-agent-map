import type VisualAgentMapPlugin from "../../main";
import { errorMessage } from "../../core/error-message";
import { moveOldBackups, whenLinksRead } from "./note-backup-move";
import { repairNoteTags } from "./note-tag-repair";
import { registerOldVersions } from "./old-version-view";

/**
 * What keeps VAM's own files and signs out of the user's notes, at the start: older backups move out of sight, and older cards lose the
 * tags nobody asked for. Nothing is said on the screen; what could not be done stands in the log and is tried at the next start.
 */
export function startNoteUpkeep(plugin: VisualAgentMapPlugin): void {
  const { app, noteBackups, logs } = plugin;
  registerOldVersions(plugin);
  let stopped = false;
  plugin.register(() => (stopped = true));
  const run = async (): Promise<void> => {
    await noteBackups.load();
    const { moved, kept, failed, why } = await moveOldBackups(
      app,
      noteBackups,
      plugin.noteStyles.folder(),
      () => stopped
    );
    if (moved || failed)
      logs.appendLog(
        failed ? "warn" : "info",
        `Earlier versions of notes moved out of the note list: ${moved}. In use, left where they are: ${kept}. Not moved: ${failed}${why ? ` (${why})` : ""}.`
      );
    if (plugin.settings.noteTagsRepaired || stopped) return;
    const left = await repairNoteTags(plugin, () => stopped);
    if (stopped) return;
    if (left) return logs.appendLog("warn", `Tags nobody asked for in older cards, not all repaired: ${left}`);
    plugin.settings.noteTagsRepaired = true;
    await plugin.saveSettings();
  };
  app.workspace.onLayoutReady(
    () =>
      void plugin.ready
        .then(() => new Promise<void>(resolve => whenLinksRead(app, stop => plugin.register(stop), resolve)))
        .then(run)
        .catch((error: unknown) => logs.appendLog("warn", `Note upkeep at the start: ${errorMessage(error)}`))
  );
}
