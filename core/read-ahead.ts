import { FileSystemAdapter, type App, type TFile } from "obsidian";

/** The first reads of this session, by file. */
const first = new WeakMap<TFile, Promise<void>>();
/** Reads under way that someone looks at, and who waits for them to end. */
let shown = 0;
let after: (() => void)[] = [];

/**
 * Has the computer fetch `file` once, before Obsidian is asked for it. Obsidian reads one file after the other however many are asked
 * for at once, and the first read of a file that is not on this computer yet (iCloud, a network disk) can take a second: with the cards
 * of a map that is a minute. This read does not wait in that line, so a few files are fetched side by side, and Obsidian then finds
 * them ready. What it read is dropped: the text comes from Obsidian, which knows of every write. A failure is left to that read to tell.
 *
 * `now`: the user waits for this file (the map that opens and its cards). The others let those go first.
 */
export async function readAhead(app: App, file: TFile, now = false): Promise<void> {
  const { adapter } = app.vault;
  if (!(adapter instanceof FileSystemAdapter)) return;
  if (!now) while (shown && !first.has(file)) await new Promise<void>(done => after.push(done));
  let read = first.get(file);
  if (!read) {
    read = Promise.resolve()
      .then(() => FileSystemAdapter.readLocalFile(adapter.getFullPath(file.path)))
      .then(
        () => {},
        () => {}
      );
    first.set(file, read);
  }
  if (!now) return read;
  shown++;
  await read;
  // The next card is asked for a moment after this one: only when none is does the rest go on.
  window.setTimeout(() => {
    if (--shown) return;
    const waiting = after;
    after = [];
    for (const go of waiting) go();
  }, 20);
}

/** The text of `file` as Obsidian has it, for a caller that asks for several files at once (see {@link readAhead}). */
export async function readOneOfMany(app: App, file: TFile, now = false): Promise<string> {
  await readAhead(app, file, now);
  return app.vault.cachedRead(file);
}
