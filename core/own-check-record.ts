import { frontmatter, setFrontmatterKeys } from "./repository-frontmatter";
import type { Note } from "./repository-note-types";
import { ownCheckMarks } from "./research-checked";

/** The one write of the repository this needs. */
export interface RawNoteWrite {
  updateNoteRawGuarded(
    path: string,
    transform: (content: string) => string,
    options: { expectedContent: string }
  ): Promise<unknown>;
}

/**
 * What a 核對 leaves on a card whose text it did not change: its record, and no other byte of the file. Nothing when the file is not the
 * one that was compared (`read`), or the card is locked.
 */
export async function recordOwnCheck(
  repo: RawNoteWrite,
  path: string,
  read: { note: Pick<Note, "summary" | "detail" | "aiLocked">; content: string },
  as: "own" | "own-part",
  clean: boolean
): Promise<void> {
  if (read.note.aiLocked) return;
  await repo.updateNoteRawGuarded(
    path,
    content => setFrontmatterKeys(content, ownCheckMarks(frontmatter(content), read.note, as, clean)),
    { expectedContent: read.content }
  );
}
