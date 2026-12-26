import type VisualAgentMapPlugin from "../../main";
import { errorMessage } from "../../core/error-message";
import { askAboutOldVersions, obsidianSyncs } from "./note-backup-ask";
import { moveOldBackups, whenLinksRead } from "./note-backup-move";
import { repairNoteTags } from "./note-tag-repair";
import { clearPiledUp, clearVersions, piledUp, type Cleared } from "./note-version-clear";
import { closeGoneVersions, registerOldVersions } from "./old-version-view";

/** Closing Obsidian waits for the versions to be deleted, but not longer than this; the next start does the rest. */
const QUIT_MS = 2000;

/**
 * What keeps VAM's own files and signs out of the user's notes. The earlier versions of notes go when Obsidian is closed, and at the start
 * those that were left; the ones that piled up before are moved out of sight, and deleted only when the user says so. Older cards lose the
 * tags nobody asked for. Nothing else is said on the screen; what could not be done stands in the log and is tried at the next start.
 */
export function startNoteUpkeep(plugin: VisualAgentMapPlugin): void {
  const { app, noteBackups, logs, settings } = plugin;
  registerOldVersions(plugin);
  let ended = false;
  plugin.register(() => (ended = true));
  let quitting = false;
  const stopped = (): boolean => ended || quitting;
  const failed = (error: unknown): void => logs.appendLog("warn", `Note upkeep: ${errorMessage(error)}`);
  const tell = (what: string, { deleted, failed, why }: Cleared): void => {
    if (deleted || failed)
      logs.appendLog(
        failed ? "warn" : "info",
        `${what} deleted: ${deleted}. Not deleted: ${failed}${why ? ` (${why})` : ""}.`
      );
  };
  const move = async (): Promise<void> => {
    const { moved, kept, failed, why } = await moveOldBackups(app, noteBackups, plugin.noteStyles.folder(), stopped);
    if (moved || failed)
      logs.appendLog(
        failed ? "warn" : "info",
        `Earlier versions of notes moved out of the note list: ${moved}. In use, left where they are: ${kept}. Not moved: ${failed}${why ? ` (${why})` : ""}.`
      );
  };
  const clearOld = async (): Promise<void> => {
    const cleared = await clearPiledUp(app, noteBackups, plugin.noteStyles.folder(), stopped);
    tell("Older versions of notes", cleared);
    // The answer was about these: one that was in use, or comes there later, is never deleted without being asked about.
    if (!stopped() && !cleared.failed) noteBackups.answer = "deleted";
  };
  const run = async (): Promise<void> => {
    const left = await noteBackups.leftOver();
    if (left.length) tell("Versions of notes from last time", await clearVersions(app, noteBackups, left, stopped));
    await noteBackups.load();
    await closeGoneVersions(plugin);
    // Obsidian Sync leaves folders with a dot out: a move would take the versions off the user's other devices, so there they stay.
    if (noteBackups.answer !== "delete" && noteBackups.oldFiles().length && !(await obsidianSyncs(app, stopped)))
      await move();
    if (stopped()) return;
    if (noteBackups.answer === "delete") await clearOld();
    else if (!noteBackups.answer) {
      const { length } = await piledUp(app, noteBackups);
      if (length && !stopped())
        askAboutOldVersions(plugin, length, answer => {
          noteBackups.answer = answer;
          if (answer === "delete") void clearOld().catch(failed);
        });
    }
    if (settings.noteTagsRepaired || stopped()) return;
    const tagsLeft = await repairNoteTags(plugin, stopped);
    if (stopped()) return;
    if (tagsLeft) return logs.appendLog("warn", `Tags nobody asked for in older cards, not all repaired: ${tagsLeft}`);
    settings.noteTagsRepaired = true;
    await plugin.saveSettings();
  };
  /** Not before Obsidian has read every link: a version the user linked to would not be known. */
  const clearAtQuit = (): void =>
    plugin.registerEvent(
      app.workspace.on("quit", tasks => {
        quitting = true;
        const until = Date.now() + QUIT_MS;
        tasks.addPromise(clearVersions(app, noteBackups, [noteBackups.now], () => Date.now() > until).catch(failed));
      })
    );
  app.workspace.onLayoutReady(
    () =>
      void plugin.ready
        .then(() => new Promise<void>(resolve => whenLinksRead(app, stop => plugin.register(stop), resolve)))
        .then(() => {
          if (!stopped()) clearAtQuit();
          return run();
        })
        .catch(failed)
  );
}
