import { normalizePath, type FileSystemAdapter } from "obsidian";
import { errorMessage } from "./core/error-message";
import { CHECKED_TEXTS_FILE } from "./core/checked-texts";
import type { Repository } from "./repository";
import { withAtomicReplace } from "./store-fs-adapter";
import { USER_WORDS_FILE } from "./core/user-words-store";

/** Opens the texts the plugin keeps beside the notes, in its own folder. */
export async function loadTextStores(
  repo: Repository,
  files: FileSystemAdapter,
  folder: string,
  failed: (line: string) => void
): Promise<void> {
  for (const [store, file] of [
    [repo.userWords, USER_WORDS_FILE],
    [repo.checkedTexts, CHECKED_TEXTS_FILE]
  ] as const) {
    const adapter = withAtomicReplace(files, () => undefined);
    await store.load(adapter, normalizePath(`${folder}/${file}`), error => failed(`${file}: ${errorMessage(error)}`));
  }
}
