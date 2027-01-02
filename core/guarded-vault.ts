import { TFile, type App, type TFolder } from "obsidian";
import { movedMeanwhile } from "./moved-paths";
import { isVaultItem, type CardStore } from "./card-store";
import type { VaultWriteRecovery } from "./vault-write-recovery";

export const VAULT_WRITES = new Set([
  "create",
  "createBinary",
  "createFolder",
  "modify",
  "process",
  "append",
  "delete",
  "trash",
  "rename",
  "copy"
]);
export const FILE_MANAGER_WRITES = new Set(["renameFile", "trashFile", "processFrontMatter"]);

/** After these a file, or every file of a folder, may be no card of its map any more. */
const LEAVES = new Set(["delete", "trash", "trashFile", "rename", "renameFile"]);
/** Whether a note moved from `from` to `to` leaves its map: it goes to another place than the `Notes` folder it is in. */
function cardLeaves(from: string, to: string): boolean {
  const at = from.lastIndexOf("/Notes/");
  return at >= 0 && from.endsWith(".md") && !to.startsWith(from.slice(0, at + "/Notes/".length));
}

/** Transaction-local guard, evaluated on the actual preimage inside Vault.process. */
export interface NoteWriteGuard {
  (file: TFile, current: string, change: (content: string) => string): string;
  aroundHostMove?: (origin: string, target: string, move: () => Promise<void>) => Promise<void>;
  acceptsHistory?: (file: TFile, current: string) => boolean;
}

/** What a guarded write goes through besides the check that the plugin still runs. */
export interface WriteRules {
  recovery?: VaultWriteRecovery;
  recoveryErrors?: { conflict: () => Error; backup: () => Error; saveOpenEditors: (file: TFile) => Promise<void> };
  noteGuard?: () => NoteWriteGuard | undefined;
  /** Whether this change may still finish after the plugin stopped. */
  spared?: (change: unknown) => boolean;
  cards?: CardStore;
}

/** A file whose folder is moved while it is being read (a card that was just made, in a map that gets another name) is read where it is now. */
async function readWhereItIs(file: TFile, read: () => Promise<string>): Promise<string> {
  const at = file.path;
  try {
    return await read();
  } catch (error) {
    if (await movedMeanwhile(error, at, () => file.path)) return read();
    throw error;
  }
}

/** A view of `target` whose write methods throw once `disposed()` is true; reads and everything else pass through. */
export function guardWrites<T extends object>(
  target: T,
  writes: Set<string>,
  disposed: () => boolean,
  message: () => string,
  { recovery, recoveryErrors, noteGuard, spared, cards }: WriteRules = {}
): T {
  return new Proxy(target, {
    get(object, property) {
      const value = Reflect.get(object, property, object) as unknown;
      if (typeof property !== "string" || typeof value !== "function") return value;
      const call = value as (this: object, ...args: unknown[]) => unknown;
      if (property === "read" || property === "cachedRead")
        return (file: unknown): unknown => {
          const once = (): Promise<string> => Reflect.apply(call, object, [file]) as Promise<string>;
          if (!(file instanceof TFile)) return once();
          const raw = (): Promise<string> => readWhereItIs(file, once);
          return cards?.active && file.extension === "md" ? cards.read(file, raw) : raw();
        };
      return writes.has(property)
        ? (...args: unknown[]) => {
            // Only this one call may finish after dispose (the last viewport); nothing it sets off inherits that.
            const stopped = spared?.(args[1]) ? (): boolean => false : disposed;
            const renamed = async (item: TFile | TFolder, to: string): Promise<unknown> => {
              const from = item.path;
              const notes = cards!.notesUnder(from);
              const done = await (Reflect.apply(call, object, args) as Promise<unknown>);
              for (const path of notes) cards!.renamed(path, to + path.slice(from.length));
              return done;
            };
            if (stopped()) return Promise.reject(new Error(message()));
            if (property === "process" && args[0] instanceof TFile && typeof args[1] === "function") {
              const guard = noteGuard?.();
              if (guard) {
                const file = args[0];
                const change = args[1] as (content: string) => string;
                args[1] = (current: string) =>
                  guard(file, current, cards?.active ? text => cards.settled(file.path, change(text), text) : change);
              }
              if (cards?.active && args[0].extension === "md")
                return cards.write(args[0], args[1] as (content: string) => string);
            }
            if (cards?.active && LEAVES.has(property) && isVaultItem(args[0])) {
              const item = args[0];
              const target = typeof args[1] === "string" ? args[1] : undefined;
              if (target === undefined || cardLeaves(item.path, target))
                return cards.giveBack(item).then(async () => {
                  try {
                    if (stopped()) throw new Error(message());
                    return await (target === undefined ? Reflect.apply(call, object, args) : renamed(item, target));
                  } catch (error) {
                    await cards.stays(item);
                    throw error;
                  }
                });
              return renamed(item, target);
            }
            if (
              property === "process" &&
              recovery &&
              recoveryErrors &&
              args[0] instanceof TFile &&
              args[0].extension === "md" &&
              typeof args[1] === "function"
            ) {
              const file = args[0];
              const change = args[1] as (content: string) => string;
              const vault = object as unknown as App["vault"];
              return recovery.process({
                path: () => file.path,
                read: async () => {
                  // Unsaved typing in an open editor is not on disk yet; save it so the snapshot and write include it.
                  await recoveryErrors.saveOpenEditors(file);
                  return vault.read(file);
                },
                process: transform =>
                  Reflect.apply(call, object, [file, transform, ...args.slice(2)]) as Promise<string>,
                change,
                stopped,
                stoppedError: () => new Error(message()),
                conflictError: recoveryErrors.conflict,
                backupError: recoveryErrors.backup
              });
            }
            // A process callback can run later, after the vault's own file queue releases it.
            if ((property === "process" || property === "processFrontMatter") && typeof args[1] === "function") {
              const change = args[1] as (...values: unknown[]) => unknown;
              args[1] = (...values: unknown[]): unknown => {
                if (stopped()) throw new Error(message());
                return change(...values);
              };
            }
            return Reflect.apply(call, object, args);
          }
        : (...args: unknown[]): unknown => Reflect.apply(call, object, args);
    }
  });
}
