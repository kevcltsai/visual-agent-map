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

  private static async side(ports: RewriteUndoPorts, mapPath: string, node: { id: string; path: string }) {
    const map = await ports.repo.readMap(mapPath);
    const marks = marksOf(map, node.id);
    if (marks) ports.saved(map);
    return marks ? { raw: (await ports.repo.readNoteSnapshot(node.path)).content, marks } : undefined;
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
  async end(): Promise<Action | undefined> {
    await this.ports.settled();
    const after = await RewriteUndo.side(this.ports, this.mapPath, this.node).catch(() => undefined);
    if (!after || words(after.raw) === words(this.before.raw)) return undefined;
    return {
      label: t("ui.book_card_menu_rerun"),
      undo: scope => this.restore(after, this.before, scope),
      redo: scope => this.restore(this.before, after, scope)
    };
  }

  /** Puts `to` back when the note still reads as `from`; a chapter the user changed since is left alone. */
  private async restore(from: Side, to: Side, scope?: Repository): Promise<void> {
    if (this.ports.running()) throw new Error(t("ui.book_rewrite_undo_busy"));
    const repo = scope ?? this.ports.repo;
    const { content } = await repo.readNoteSnapshot(this.node.path);
    const refused = (): Error => new Error(t("ui.book_rewrite_undo_changed"));
    if (words(content) !== words(from.raw)) throw refused();
    if ((await repo.updateNoteRawGuarded(this.node.path, () => to.raw, { expectedContent: content })) !== "written")
      throw refused();
    const saved = await repo.updateMap(this.mapPath, map => {
      if (!marksOf(map, this.node.id)) return;
      const run = map.bookPipeline as Record<string, Record<string, unknown> | undefined>;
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
