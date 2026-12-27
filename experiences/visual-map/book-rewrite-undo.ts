import { effectiveOrder, readBookPipeline, type BookPipelineData } from "../../core/book-pipeline/model";
import { t } from "../../i18n";
import type { MapDocument } from "../../map-model";
import type { Repository } from "../../repository";
import { alignCallouts } from "./book-pipeline-callouts";
import type { Action } from "./session/map-session";

/** What the undo of a chapter's rewrite needs. */
export interface RewriteUndoPorts {
  repo: Pick<Repository, "readNoteSnapshot" | "updateNoteRawGuarded" | "readMap" | "updateMap">;
  /** The book (or another chapter of it) is being written now. */
  running(): boolean;
  /** Resolves when the program's boxes in the notes are up to date. */
  settled(): Promise<void>;
  /** The run as saved now: the open map takes it, or its next read-back would take the change for an outside one and drop the undo steps. */
  saved(map: MapDocument): void;
}

/** One side of a rewrite: the whole note file and what the run knows about that text. */
interface Side {
  raw: string;
  marks: Pick<BookPipelineData, "revisions" | "aiProof" | "autoFixes">;
  book: BookCheck;
}

/** How the whole-book check stood, and the text of the other chapters it stood on (their revisions). */
interface BookCheck {
  proof: BookPipelineData["bookProof"];
  others: string;
}

/** What the run holds about one chapter's text: it goes back and forth with the text, or the boxes would speak of the other one. */
const PER_CHAPTER = ["revisions", "aiProof", "autoFixes"] as const;

function marksOf(map: MapDocument, nodeId: string): Side["marks"] | undefined {
  const read = readBookPipeline(map);
  if (read.kind !== "usable" || !effectiveOrder(read.data).includes(nodeId)) return undefined;
  const marks: Record<string, unknown> = {};
  for (const field of PER_CHAPTER) {
    const value = read.data[field]?.[nodeId];
    marks[field] = value === undefined ? {} : { [nodeId]: value };
  }
  return marks as Side["marks"];
}

function bookCheckOf(run: BookPipelineData, nodeId: string): BookCheck {
  const others = Object.entries(run.revisions ?? {}).filter(([id]) => id !== nodeId);
  return { proof: run.bookProof, others: JSON.stringify(others.sort(([a], [b]) => (a < b ? -1 : 1))) };
}

/**
 * The whole-book check as it stood on the text that comes back: the rewrite had left it "not checked since", and that is untrue once the
 * text it read is back. Kept as it is now when another chapter was written, or the book was checked again, in between.
 */
function bookProofFor(now: BookCheck, from: BookCheck, to: BookCheck): BookPipelineData["bookProof"] {
  const only = JSON.stringify(now.proof) === JSON.stringify(from.proof) && now.others === to.others;
  return only ? to.proof : now.proof;
}

// The program's own boxes and the time stamp come and go without the user: they do not tell whether the user changed the text.
const words = (raw: string): string => alignCallouts(raw, undefined).replace(/^updated: .*\n/m, "");

/** One chapter's rewrite as an undo step. Take it before the rewrite, close it after. */
export class RewriteUndo {
  private constructor(
    private readonly ports: RewriteUndoPorts,
    private readonly mapPath: string,
    private readonly node: { id: string; path: string },
    private readonly before: Side
  ) {}

  private static async side(
    ports: RewriteUndoPorts,
    mapPath: string,
    node: { id: string; path: string }
  ): Promise<Side | undefined> {
    const map = await ports.repo.readMap(mapPath);
    const marks = marksOf(map, node.id);
    if (!marks) return undefined;
    ports.saved(map);
    const book = bookCheckOf(map.bookPipeline as BookPipelineData, node.id);
    return { raw: (await ports.repo.readNoteSnapshot(node.path)).content, marks, book };
  }

  static async begin(
    ports: RewriteUndoPorts,
    mapPath: string,
    node: { id: string; path: string }
  ): Promise<RewriteUndo | undefined> {
    const before = await RewriteUndo.side(ports, mapPath, node).catch(() => undefined);
    return before && new RewriteUndo(ports, mapPath, node, before);
  }

  /** The step, or undefined when the rewrite changed no word (or the chapter can no longer be read). */
  end(): Promise<Action | undefined> {
    return RewriteUndo.endAll([this], t("ui.book_card_menu_rerun"));
  }

  /** One step for chapters rewritten in one go: all of them go back, or (the user changed one since) none. */
  static async endAll(chapters: readonly RewriteUndo[], label: string): Promise<Action | undefined> {
    const written: { chapter: RewriteUndo; after: Side }[] = [];
    for (const chapter of chapters) {
      await chapter.ports.settled();
      const after = await RewriteUndo.side(chapter.ports, chapter.mapPath, chapter.node).catch(() => undefined);
      if (after && words(after.raw) !== words(chapter.before.raw)) written.push({ chapter, after });
    }
    if (!written.length) return undefined;
    const go = async (undoing: boolean, scope?: Repository): Promise<void> => {
      const steps = written.map(({ chapter, after }) =>
        undoing ? { chapter, from: after, to: chapter.before } : { chapter, from: chapter.before, to: after }
      );
      for (const { chapter, from } of steps) await chapter.content(from, scope);
      for (const { chapter, from, to } of steps) await chapter.restore(from, to, scope);
    };
    return { label, undo: scope => go(true, scope), redo: scope => go(false, scope) };
  }

  /** The note as it is now; refused when it no longer reads as `from`: a chapter the user changed since is left alone. */
  private async content(from: Side, scope?: Repository): Promise<string> {
    if (this.ports.running()) throw new Error(t("ui.book_rewrite_undo_busy"));
    const { content } = await (scope ?? this.ports.repo).readNoteSnapshot(this.node.path);
    if (words(content) !== words(from.raw)) throw new Error(t("ui.book_rewrite_undo_changed"));
    return content;
  }

  /** Puts `to` back when the note still reads as `from`. */
  private async restore(from: Side, to: Side, scope?: Repository): Promise<void> {
    const repo = scope ?? this.ports.repo;
    const content = await this.content(from, scope);
    if ((await repo.updateNoteRawGuarded(this.node.path, () => to.raw, { expectedContent: content })) !== "written")
      throw new Error(t("ui.book_rewrite_undo_changed"));
    const saved = await repo.updateMap(this.mapPath, map => {
      if (!marksOf(map, this.node.id)) return;
      const run = map.bookPipeline as Record<string, Record<string, unknown> | undefined>;
      const proof = bookProofFor(bookCheckOf(map.bookPipeline as BookPipelineData, this.node.id), from.book, to.book);
      if (proof) (map.bookPipeline as BookPipelineData).bookProof = proof;
      for (const field of PER_CHAPTER) {
        const all = { ...run[field] };
        delete all[this.node.id];
        Object.assign(all, to.marks[field]);
        if (Object.keys(all).length || field === "revisions") run[field] = all;
        else delete run[field];
      }
    });
    this.ports.saved(saved);
  }
}
