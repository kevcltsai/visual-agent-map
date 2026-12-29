/**
 * Undo and redo of one AI write to one note. The caller gives the note before and after; this module finds what the write
 * changed and puts exactly that back, so no caller lists fields.
 */
import { t } from "../../i18n";
import type { Note, NotePatch, Repository } from "../../repository";
import type { Action } from "./session/map-session";

/**
 * Every field an AI write can change. The rest of a Note is derived when it is read (preview, model) or belongs
 * to the user (title, tags, look, lock), and an undo never touches it. A new AI-written field is added here, once.
 */
const TRACKED: readonly (keyof Note)[] = [
  "summary",
  "detail",
  "visualReferences",
  "newFindings",
  "previewSection",
  "previewInitialized",
  "previewAutoHash",
  "detailAiHash",
  "summaryAiHash",
  "summaryTextHash",
  "status",
  "lastError",
  "detailFormatIssues",
  "researchMode",
  "researchOverview",
  "researchDepthMark",
  "researchOutline",
  "webBasis",
  "researchRetrievedAt",
  "titleSuggestion",
  "alignedTo"
];
/** What of the preview a new summary changes, for both undos of a note: {@link noteUndoStep} and the map's own `noteChange`. */
const PREVIEW = ["previewSection", "previewInitialized", "previewAutoHash"] as const;
type PreviewPatch = Pick<NotePatch, (typeof PREVIEW)[number]>;
/** The preview as `noteChange` puts it back: the merged text (callout and dropped pictures), since the write folds those into the callout. */
export const previewBack = (before: Note): PreviewPatch => ({
  previewSection: before.preview,
  previewInitialized: before.previewInitialized,
  previewAutoHash: before.previewAutoHash
});
/** `restore` without the preview when it no longer is what the write left (`after`): a later edit of it stays, and the rest goes back. */
export function keepLaterPreview(restore: NotePatch, after: Note, latest: Note): NotePatch {
  if (latest.preview === after.preview && latest.previewAutoHash === after.previewAutoHash) return restore;
  const rest = { ...restore };
  for (const field of PREVIEW) delete rest[field];
  return rest;
}
/**
 * Fields whose write changes others, so they go back together: a new summary makes the preview follow it and ends the outline
 * mark, visual references are merged into the Detail, and `status: completed` removes the last error.
 */
const TOGETHER: readonly (readonly [keyof Note, readonly (keyof Note)[]])[] = [
  ["summary", [...PREVIEW, "summaryTextHash", "researchOutline"]],
  ["visualReferences", ["detail"]],
  ["status", ["lastError"]]
];

/**
 * The card's text must be as the write left it even when the write did not change it: what the write made (a mark, a
 * diagram) belongs to that text, so it is not taken back over words the user has typed since.
 */
const TEXT: readonly (keyof Note)[] = ["summary", "detail"];

// The overview and outline marks are flags the note reads as absent: a restore of "absent" has to write false (undefined changes
// nothing); for the web basis, its time and the depth it is null.
const valueOf = (note: Note, field: keyof Note): unknown =>
  field === "researchOverview" || field === "researchOutline"
    ? note[field] === true
    : field === "webBasis" || field === "researchRetrievedAt" || field === "researchDepthMark"
      ? (note[field] ?? null)
      : note[field];
const differs = (a: unknown, b: unknown): boolean => JSON.stringify(a) !== JSON.stringify(b);

type Mark = "researchOutline" | "webBasis" | "lastError";
/**
 * The marks a write of `patch` changed that the patch does not name: a new summary ends the mark of an outline sentence, the AI's text
 * says anew what it rests on, a completed card has no error. Any other difference is of another writer (a run that ended meanwhile)
 * and not for this undo to take back.
 */
export function followingMarks(patch: NotePatch, before: Note, after: Note): Mark[] {
  const follow: Mark[] = [
    ...(patch.summary !== undefined ? (["researchOutline"] as const) : []),
    ...(patch.aiDetail ? (["webBasis"] as const) : []),
    ...(patch.status === "completed" ? (["lastError"] as const) : [])
  ];
  return follow.filter(field => !(field in patch) && differs(valueOf(before, field), valueOf(after, field)));
}
/** The patch that puts these marks back as `before` has them, without those that somebody changed since the write (`after`). */
export const marksBack = (marks: readonly Mark[], before: Note, after: Note, latest: Note): NotePatch =>
  Object.fromEntries(
    marks
      .filter(field => !differs(valueOf(latest, field), valueOf(after, field)))
      .map(field => [field, valueOf(before, field)])
  );

/** True when an undo sees no difference between the two: a write may then join the step that ended with `a`. */
export const sameForUndo = (a: Note, b: Note): boolean =>
  TRACKED.every(field => !differs(valueOf(a, field), valueOf(b, field)));

/** The note file before and after a write, as bytes (they may still be being read). */
export type ExactBytes = { bytes: Promise<{ before: string; after: string } | undefined> };

// The time stamp changes with every write, so it does not tell whether the user changed the file.
const withoutStamp = (text: string): string => text.replace(/^updated: .*\n/m, "");

/**
 * Puts the other side of the write back byte for byte (the user's own spacing, properties and all), only when the file now is
 * the side being undone. A file the user or a later step changed is left to the field restore, which refuses on the text.
 */
async function restoreBytes(
  repo: Repository,
  path: string,
  exact: ExactBytes | undefined,
  undoing: boolean
): Promise<boolean> {
  const bytes = await exact?.bytes;
  if (!bytes || !repo.readNoteSnapshot || !repo.updateNoteRawGuarded) return false;
  const { content } = await repo.readNoteSnapshot(path);
  const [from, to] = undoing ? [bytes.after, bytes.before] : [bytes.before, bytes.after];
  if (withoutStamp(content) !== withoutStamp(from)) return false;
  return (await repo.updateNoteRawGuarded(path, () => to, { expectedContent: content })) === "written";
}

/**
 * The undo and redo of one note write, not pushed: a run may collect them into one step. Each direction refuses, and writes
 * nothing, when the card's text or a field it would put back has changed since.
 *
 * `followsAligned`: a mark is made after this step (the card saw its basis). `aligned-to` then is not part of the write; what
 * the card last saw goes back and forth with the text instead.
 */
export function noteUndoStep(input: {
  /** The whole note file before and after the write: when the file still is the one side, undo or redo puts the other back byte for byte. */
  exact?: ExactBytes;
  repo: Repository;
  path: string;
  before: Note;
  after: Note;
  label: string;
  followsAligned?: boolean;
}): Action & { label: string } {
  const { path, before, after, label, followsAligned, exact } = input;
  const changed = new Set(TRACKED.filter(field => differs(valueOf(before, field), valueOf(after, field))));
  for (const [field, others] of TOGETHER) if (changed.has(field)) for (const other of others) changed.add(other);
  if (followsAligned) changed.delete("alignedTo");
  const fields = [...changed];
  const guarded = [...new Set([...TEXT, ...fields])];
  const valuesOf = (note: Note, list: readonly (keyof Note)[]): Record<string, unknown> =>
    Object.fromEntries(list.map(field => [field, valueOf(note, field)]));
  const refused = (): Error => new Error(t("ui.the_topic_changed_the_synthesis_draft_was_not_saved"));
  let aligned = before.alignedTo;
  const restore = async (from: Note, to: Note, scope?: Repository): Promise<void> => {
    const repo = scope ?? input.repo;
    const latest = await repo.readNote(path);
    if (guarded.some(field => differs(valueOf(latest, field), valueOf(from, field)))) throw refused();
    if (await restoreBytes(repo, path, exact, from === after)) return;
    // `aligned-to` goes back through the same key-only write that made it (a card that had none loses the key: an empty list), so the bytes are the ones it had.
    const { alignedTo, ...rest } = valuesOf(to, fields) as NotePatch;
    // A write in another output language relabels the headings (see `structure`): they go back with the text.
    const structure = to.headingLanguage !== latest.headingLanguage ? to.headingLanguage : undefined;
    if (Object.keys(rest).length || structure)
      await repo.updateNote(path, { ...rest, tagNames: to.tagNames }, structure ? { structure } : {});
    // The user's undo: a lock is against the AI, so it does not hold the mark back.
    if (changed.has("alignedTo")) {
      if ((await repo.writeAlignedTo(path, alignedTo ?? [], { byUser: true })) === "skipped") throw refused();
    } else if (followsAligned) {
      const now = latest.alignedTo;
      await repo.writeAlignedTo(path, aligned ?? [], { byUser: true });
      aligned = now;
    }
  };
  return {
    label,
    undo: scope => restore(after, before, scope),
    redo: scope => restore(before, after, scope)
  };
}
