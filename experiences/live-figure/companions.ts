import { TFile, type Plugin } from "obsidian";
import { figureFilesOf } from "../../core/live-figure-files";
import { errorNotice } from "../visual-map/note-style-picker";
import { toTrash } from "../visual-map/session/map-notes-trash";

/** Files are followed once they have been quiet for this long: a folder that moves tells of each file, before the others have arrived. */
const QUIET_MS = 300;

/** Whoever renames, moves or trashes the picture of a figure, its dark picture and its code go along; `done` is told when they have. */
export function keepFigureFilesTogether(plugin: Plugin, done: () => void): void {
  const { vault } = plugin.app;
  let events: { from: string; to: string | null }[] = [];
  let timer: number | undefined;
  let work = Promise.resolve();
  /** A figure whose name the others could not take -> the name they still have. */
  const apart = new Map<string, string>();
  const follow = async (from: string, to: string | null): Promise<void> => {
    const had = figureFilesOf(apart.get(from) ?? from)!;
    if (!vault.getFileByPath(had.code)) return;
    // Taken away only to be written anew (Sync, an editor of pictures): still the picture of this figure.
    if (to === null && vault.getFileByPath(from)) return;
    const kept = apart.get(from) ?? from;
    apart.delete(from);
    const next = to === null ? null : figureFilesOf(to);
    // A dark picture without code there is an ordinary picture of the user's: this one stays an ordinary picture too, until it has a
    // name of its own again.
    const inTheWay =
      next && next.code !== had.code && !vault.getFileByPath(next.code) && vault.getFileByPath(next.dark);
    if (inTheWay && next.dark !== had.dark) return void apart.set(to!, kept);
    for (const part of ["dark", "code"] as const) {
      const file = vault.getFileByPath(had[part]);
      if (!file) continue;
      if (to === null) await toTrash(plugin.app, file);
      else if (next) {
        // The picture's new name was free, so this belongs to a figure that is gone.
        const left = vault.getFileByPath(next[part]);
        // "x.png" became "x.PNG": the others are called the same as before.
        if (left === file) continue;
        if (left) await toTrash(plugin.app, left);
        await vault.rename(file, next[part]);
      }
    }
  };
  const later = (from: string, to: string | null): void => {
    if (!figureFilesOf(from)) return;
    events.push({ from, to });
    window.clearTimeout(timer);
    timer = window.setTimeout(() => {
      const now = events;
      events = [];
      work = work
        .then(async () => {
          // One that cannot follow does not keep the others from it.
          for (const { from, to } of now) await follow(from, to).catch(error => void errorNotice(error));
          done();
        })
        .catch(error => void errorNotice(error));
    }, QUIET_MS);
  };
  plugin.registerEvent(
    vault.on("rename", (file, from) => {
      if (file instanceof TFile) later(from, file.path);
    })
  );
  plugin.registerEvent(
    vault.on("delete", file => {
      if (file instanceof TFile) later(file.path, null);
    })
  );
}
