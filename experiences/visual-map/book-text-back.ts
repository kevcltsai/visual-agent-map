import { bodyStateRaw, pipelineWroteRaw, programChapterRaw } from "../../core/book-pipeline/body-integrity";
import type { BookPipelineData } from "../../core/book-pipeline/model";
import { findNotes } from "../../core/book-pipeline/book-notes";
import { bookScopeNodes, bookScopeRoot } from "../../core/book-tree";
import { parseCardPrompt } from "../../core/book-pipeline/plan-text";
import { summaryOwner } from "../../core/detail-ai-hash";
import { withoutTextPoints } from "../../core/points-from";
import { isAutoPreview } from "../../core/repository-note-body";
import type { MapDocument } from "../../map-model";
import type { Note, Repository } from "../../repository";
import type { NoteBackups } from "./note-backup";
import { planSummaryKept } from "./run-plan";
import { noteUndoStep } from "./note-undo";

/** What putting back the text from before the book needs. */
export interface TextBackPorts {
  repo: Repository;
  versions: Pick<NoteBackups, "of" | "read" | "save">;
}

/** A card the book wrote: how it reads now and, when it can go back, how it read before. */
interface WrittenCard {
  id: string;
  path: string;
  note: Note;
  raw: string;
  before?: Note;
  /** What the plan had put in place of (see {@link PlanWrote}), as far as the earlier versions tell. */
  plan?: PlanWrote[string];
}
/** The run's own record of what its plan wrote over; only a book with a reading time keeps one. */
export type PlanWrote = NonNullable<BookPipelineData["planWrote"]>;

const bookWrote = (raw: string): boolean => programChapterRaw(raw) || pipelineWroteRaw(raw);

/** The user changed the conclusion or the preview since the book was written: putting the old text back would write over their words. */
function userChanged(now: Note, before: Note): boolean {
  const owner = summaryOwner(now);
  const said = { prompt: now.prompt, summary: withoutTextPoints(now) };
  return (
    (said.summary !== withoutTextPoints(before) &&
      (owner === "user" || (owner === "unknown" && !planSummaryKept(said, before.summary)))) ||
    (now.previewSection !== before.previewSection &&
      !!now.previewSection?.trim() &&
      !isAutoPreview(now.previewSection, now.previewAutoHash ?? ""))
  );
}

/** What the run gives back when no version from before the plan is left: a Prompt that is not a plan was the user's. */
const planOf = ({ prompt }: Note): PlanWrote[string] =>
  prompt.trim() && !Object.keys(parseCardPrompt(prompt)).length ? { prompt } : {};

/**
 * The cards of the map's book with the book's text in them. `before` is there for one whose text is still the book's own (not changed, not
 * locked, no notes of the reader's in it) and that has an earlier version from before the book wrote: the newest without the book's text, so
 * with everything the user had typed until then. Versions are gone once Obsidian was closed (owner decision); then there is no `before`.
 */
async function writtenCards({ repo, versions }: TextBackPorts, map: MapDocument): Promise<WrittenCard[]> {
  const ownTree = bookScopeRoot(map)?.treeKind === "book";
  const cards: WrittenCard[] = [];
  for (const { id, path } of bookScopeNodes(map)) {
    const now = await repo.readNoteSnapshot(path).catch(() => null);
    if (!now || !bookWrote(now.content)) continue;
    const card: WrittenCard = { id, path, note: now.note, raw: now.content };
    cards.push(card);
    if (now.note.aiLocked || bodyStateRaw(now.content) !== "clean" || findNotes(now.note.detail).length) continue;
    let before: Note | undefined;
    let unplanned: Note | undefined;
    for (const version of await versions.of(path)) {
      const raw = await versions.read(version.path).catch(() => null);
      if (raw === null || bookWrote(raw)) continue;
      const note = await repo.noteFromContent(path, raw, map);
      before ??= note;
      if (note.pipelineStage) continue;
      unplanned = note;
      break;
    }
    // A chapter card made for the book held nothing of the user's: there is no text to go back to.
    if (!before || (ownTree && !before.detail.trim()) || userChanged(now.note, before)) continue;
    card.before = before;
    card.plan = unplanned
      ? {
          before: unplanned.summary,
          wrote: before.summary,
          ...(unplanned.prompt.trim() ? { prompt: unplanned.prompt } : {})
        }
      : planOf(before);
  }
  return cards;
}

/** How many cards can get their text from before the book back now. */
export async function textBackCount(ports: TextBackPorts, mapPath: string): Promise<number> {
  return (await writtenCards(ports, await ports.repo.readMap(mapPath))).filter(card => card.before).length;
}

/**
 * Puts the text from before the book back on every card that has one; the book's text is saved as an earlier version first. Such a card is
 * then as the plan left it: `planned` is what the run gives back in its own way (`BookPipelineRuns.abandon`). Inside the write queue.
 */
export async function putTextBack(
  ports: TextBackPorts,
  mapPath: string
): Promise<{ back: number; left: number; planned: PlanWrote }> {
  const { repo, versions } = ports;
  const cards = await writtenCards(ports, await repo.readMap(mapPath));
  const planned: PlanWrote = {};
  let back = 0;
  for (const { id, path, note, raw, before, plan } of cards) {
    if (!before || !(await versions.save(path, raw)).ok) continue;
    try {
      await noteUndoStep({ repo, path, before, after: note, label: "" }).undo();
      await repo.writePipelineFields(path, { pipelineStage: "planned" });
      planned[id] = plan ?? {};
      back++;
    } catch {
      // The user changed it meanwhile: it keeps its text and is counted as left.
    }
  }
  return { back, left: cards.length - back, planned };
}
