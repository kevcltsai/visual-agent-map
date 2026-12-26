import { rename, rmdir } from "node:fs/promises";
import type { StoreAdapter } from "./store-adapter";

/** Obsidian's `FileSystemAdapter` surface used here (vault-relative paths in, absolute path out). */
type FileSystemStoreAdapter = Omit<StoreAdapter, "replace"> & { getFullPath(path: string): string };

/**
 * Adds an atomic `replace` (Node `fs.rename` overwrites an existing destination, also on Windows) to a desktop adapter.
 * `onFallback` hears the first failed replace per path: the store then uses the remove-then-rename path, so it is logged.
 */
export function withAtomicReplace(
  adapter: FileSystemStoreAdapter,
  onFallback: (path: string, error: unknown) => void = () => {}
): StoreAdapter {
  const reported = new Set<string>();
  return {
    exists: path => adapter.exists(path),
    read: path => adapter.read(path),
    write: (path, data) => adapter.write(path, data),
    ...(adapter.append ? { append: (path: string, data: string) => adapter.append!(path, data) } : {}),
    rename: (path, newPath) => adapter.rename(path, newPath),
    remove: path => adapter.remove(path),
    replace: async (path, newPath) => {
      try {
        await rename(adapter.getFullPath(path), adapter.getFullPath(newPath));
      } catch (error) {
        if (!reported.has(newPath)) {
          reported.add(newPath);
          onFallback(newPath, error);
        }
        throw error;
      }
    }
  };
}

/**
 * Moves a file without telling Obsidian, for a folder it does not show: its own rename keeps the file's tags and links in the index.
 * The file watcher then sees the old one go. The new path must be free: a file there would be replaced.
 */
export const moveUnseen = (adapter: { getFullPath(path: string): string }, from: string, to: string): Promise<void> =>
  rename(adapter.getFullPath(from), adapter.getFullPath(to));

/** Removes a folder that is empty, and throws for any other. Obsidian's own `rmdir` without its contents fails on every folder (1.16). */
export const removeEmptyFolder = (adapter: { getFullPath(path: string): string }, folder: string): Promise<void> =>
  rmdir(adapter.getFullPath(folder));
