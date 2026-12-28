import { bookKindFieldsOfNote } from "../../core/book-pipeline/model";
import { withoutTextPoints } from "../../core/points-from";
import { frontmatter } from "../../core/repository-frontmatter";
import type { Note } from "../../core/repository-note-types";
import { inUserWords } from "../../core/user-words-write";
import { readAiLocked } from "../../note-values";
import type { PipelineCard } from "./book-pipeline-run";

/** A card note as the picture-book runner reads it: its fields, its text and the raw file. */
export function bookCardOf(path: string, note: Note, raw: string): PipelineCard {
  return {
    path,
    title: note.title,
    summary: withoutTextPoints(note),
    prompt: note.prompt,
    detail: note.detail,
    raw,
    // The write fence's own read (the file's bytes): the runner calls no AI for a locked note.
    ...(readAiLocked(frontmatter(raw)) ? { aiLocked: true } : {}),
    theirs: inUserWords(note),
    settings: note.bookSettings ?? {},
    sourceCheck: note.bookSourceCheck ?? "summary",
    ...(note.bookTokenLimit !== undefined ? { tokenLimit: note.bookTokenLimit } : {}),
    ...(note.bookReadingMinutes !== undefined ? { readingMinutes: note.bookReadingMinutes } : {}),
    ...bookKindFieldsOfNote(note),
    fields: {
      ...(note.pipelineStage ? { pipelineStage: note.pipelineStage } : {}),
      ...(note.bookRole ? { bookRole: note.bookRole } : {}),
      ...(note.pipelineRole ? { pipelineRole: note.pipelineRole } : {}),
      ...(note.bookRoleBy ? { bookRoleBy: note.bookRoleBy } : {}),
      ...(note.pipelineIssue ? { pipelineIssue: note.pipelineIssue } : {}),
      ...(note.pipelineSeam ? { pipelineSeam: note.pipelineSeam } : {})
    }
  };
}
