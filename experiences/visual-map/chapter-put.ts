import { programStamp, programStampRaw } from "../../core/book-pipeline/body-integrity";
import { unsafeBody, type ExitCheck } from "../../core/book-pipeline/body-safety";
import { putCoverBlock, stripCoverBlock, trustedCoverBlock } from "../../core/book-pipeline/cover-block";
import type { NotePatch } from "../../repository";
import type { GuardOptions, PipelineCard } from "./book-run-types";

/** The two guarded writes of a note. */
export interface ChapterNotes {
  updateNoteGuarded(
    path: string,
    patch: NotePatch,
    options: GuardOptions & { rejectAiCard: true }
  ): Promise<"written" | "discarded">;
  updateNoteRawGuarded(
    path: string,
    transform: (content: string) => string,
    options: GuardOptions & { rejectAiCard: true }
  ): Promise<"written" | "discarded">;
}

/** What a write brings into the chapter that was not in it: its text, and the picture addresses that text may show. */
export interface ChapterAdds {
  text: string;
  pictures: Iterable<string>;
}

/** One change of a chapter by the program. */
export interface ChapterPut {
  /** The chapter as it was read for this change: the note must still be exactly this. */
  read: Pick<PipelineCard, "path" | "raw" | "detail">;
  /** The new Detail (with the Prompt that goes with it), or the whole note. */
  next: { detail: string; prompt?: string } | { raw: string };
  /** Goes through the exit check. `judged`: every word was in the note already, or passed a stricter check of its own. */
  adds: ChapterAdds | "judged";
  /** Is this step still the one that may write? Asked at the commit itself. */
  current: () => boolean;
  /**
   * The write puts other prose in the place of the chapter's: may the program do that to the text it read? Asked at the commit too. Absent:
   * the prose stays (a picture, a record), so a text the reader changed takes the write as well, and stays marked as the reader's.
   */
  mayReplace?: (raw: string) => boolean;
  /** Runs inside the same write on the note about to be saved; null refuses it. */
  finalize?: (content: string) => string | null;
}
/** `unsafe` and `hand_edited`: refused by the exit check, or by `mayReplace`. `discarded`: the note, the lock or the step changed meanwhile. Only `written` changed the note. */
export type ChapterPutAnswer = "written" | "discarded" | "hand_edited" | "unsafe";

/**
 * The one rule under which the program changes a chapter it has read: the exit check of what is new, exactly the note that was read, the
 * step still current, the lock, and the fingerprint, which follows only when the text it started from still had it.
 */
export async function putChapter(
  notes: Pick<ChapterNotes, "updateNoteRawGuarded"> & Partial<ChapterNotes>,
  put: ChapterPut,
  exitCheck: ExitCheck = unsafeBody
): Promise<ChapterPutAnswer> {
  const { read, next, adds } = put;
  // The leading line break: new text that starts with `---` is never read as frontmatter (and so skipped).
  if (adds !== "judged" && exitCheck(`\n${adds.text}`, new Set(adds.pictures))) return "unsafe";
  let handEdited = false;
  const options = {
    expectedContent: read.raw,
    authorize: (): boolean => {
      if (!put.current()) return false;
      handEdited = !!put.mayReplace && !put.mayReplace(read.raw);
      return !handEdited;
    },
    ...(put.finalize ? { finalize: put.finalize } : {}),
    rejectAiCard: true as const
  };
  let written: "written" | "discarded";
  if ("raw" in next) {
    const raw = programStampRaw(read.raw, next.raw);
    written = await notes.updateNoteRawGuarded(read.path, () => raw, options);
  } else
    written = await notes.updateNoteGuarded!(
      read.path,
      { ...next, detail: programStamp(read.detail, next.detail) },
      options
    );
  return written === "discarded" && handEdited ? "hand_edited" : written;
}

/**
 * `change` applied to a note without its cover block (the one directly under the title, as the note has it now): the cover is not the
 * chapter's text, so no cleaning or section rule may touch or move it. It is put back as it was. A cover block anywhere else is just text.
 */
export function underCover<Result extends string | null>(raw: string, change: (bare: string) => Result): Result {
  const cover = trustedCoverBlock(raw);
  if (cover === undefined) return change(raw);
  const next = change(stripCoverBlock(raw));
  return (next === null ? next : putCoverBlock(next, cover)) as Result;
}
