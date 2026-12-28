/**
 * Writes the finished share file to a place the user picks, outside the vault. First choice is the system save
 * dialog (`showSaveFilePicker`, present in Obsidian's Electron; it needs a user gesture, so call this straight from a
 * click handler). If the picker is missing or refuses, a Blob download via an anchor is the fallback. No obsidian import.
 *
 * Work that takes minutes (translating) asks for the place first, with `pickPlace`: that window only gives a path and
 * leaves a file already there as it is, while `showSaveFilePicker` empties it the moment it is picked.
 */
import { rename, rm, writeFile } from "node:fs/promises";
import { basename } from "node:path";

export interface SaveEnvironment {
  showSaveFilePicker?: (options: {
    suggestedName: string;
    types: { description: string; accept: Record<string, string[]> }[];
  }) => Promise<{
    createWritable(): Promise<{ write(data: Blob): Promise<void>; close(): Promise<void>; abort(): Promise<void> }>;
  }>;
  /** The system's save window for work that is not finished yet: the path, or null when it was closed. Absent: ask when the file is ready. */
  pickPlace?: (suggestedName: string) => Promise<string | null>;
  /** Writes the file at a path `pickPlace` gave; what was there stays whole until the new file is. */
  writeAt?: (path: string, html: string) => Promise<void>;
  /** Starts a browser download of `url` under `name`. */
  triggerDownload(url: string, name: string): void;
  createObjectURL(blob: Blob): string;
  revokeObjectURL(url: string): void;
  setTimeout(handler: () => void, ms: number): unknown;
}
export type SaveOutcome = "saved" | "downloaded" | "cancelled";

const isAbort = (error: unknown): boolean => (error as { name?: unknown } | null)?.name === "AbortError";

interface ElectronRemote {
  getCurrentWindow?(): unknown;
  dialog?: {
    showSaveDialog?(window: unknown, options: object): Promise<{ canceled: boolean; filePath?: string }>;
  };
}
function electronRemote(): ElectronRemote | undefined {
  try {
    return (window as unknown as { require?(name: string): { remote?: ElectronRemote } }).require?.("electron").remote;
  } catch {
    return undefined;
  }
}

/** Writes beside the target and then swaps, so a file that is replaced is never left half written. */
export async function writeWhole(path: string, html: string): Promise<void> {
  const part = `${path}.${Date.now().toString(36)}.part`;
  try {
    await writeFile(part, html, "utf8");
    await rename(part, path);
  } catch (error) {
    await rm(part, { force: true }).catch(() => {});
    throw error;
  }
}

export const placeName = (path: string): string => basename(path);

export function browserSaveEnvironment(): SaveEnvironment {
  // Call through `host` so the picker keeps `window` as `this` (a detached call throws "Illegal invocation").
  const host = window as unknown as { showSaveFilePicker: NonNullable<SaveEnvironment["showSaveFilePicker"]> };
  const remote = electronRemote();
  return {
    pickPlace: remote?.dialog?.showSaveDialog
      ? async suggestedName => {
          const answer = await remote.dialog!.showSaveDialog!(remote.getCurrentWindow?.(), {
            defaultPath: suggestedName,
            filters: [{ name: "HTML", extensions: ["html"] }],
            // Linux asks before replacing a file only when told to; the other systems always do.
            properties: ["showOverwriteConfirmation"]
          });
          return answer.canceled ? null : (answer.filePath ?? null);
        }
      : undefined,
    writeAt: writeWhole,
    showSaveFilePicker:
      typeof host.showSaveFilePicker === "function" ? options => host.showSaveFilePicker(options) : undefined,
    triggerDownload: (url, name) => {
      const anchor = createEl("a", { attr: { href: url, download: name } });
      activeDocument.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
    },
    createObjectURL: blob => URL.createObjectURL(blob),
    revokeObjectURL: url => URL.revokeObjectURL(url),
    setTimeout: (handler, ms) => window.setTimeout(handler, ms)
  };
}

/** `shouldWrite` is asked right before any byte is written (after the dialog); false means the dialog was closed meanwhile. */
export async function saveShareFile(
  html: string,
  suggestedName: string,
  shouldWrite: () => boolean,
  env: SaveEnvironment = browserSaveEnvironment()
): Promise<SaveOutcome> {
  const blob = new Blob([html], { type: "text/html;charset=utf-8" });
  if (env.showSaveFilePicker) {
    try {
      const handle = await env.showSaveFilePicker({
        suggestedName,
        types: [{ description: "HTML", accept: { "text/html": [".html"] } }]
      });
      if (!shouldWrite()) return "cancelled";
      const writable = await handle.createWritable();
      try {
        await writable.write(blob);
        await writable.close();
      } catch (error) {
        // Leave no half-written file at the picked place.
        await writable.abort().catch(() => {});
        throw error;
      }
      return "saved";
    } catch (error) {
      if (isAbort(error)) return "cancelled";
      // Any other refusal (no user gesture, no permission, unsupported): fall back to a download.
    }
  }
  if (!shouldWrite()) return "cancelled";
  const url = env.createObjectURL(blob);
  env.triggerDownload(url, suggestedName);
  env.setTimeout(() => env.revokeObjectURL(url), 30_000);
  return "downloaded";
}
