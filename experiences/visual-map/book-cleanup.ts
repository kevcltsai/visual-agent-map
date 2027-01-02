import { movedPaths } from "../../core/moved-paths";
import type { App } from "obsidian";
import type { Repository } from "../../repository";
import { BookPipelineRuns, type PipelineCard } from "./book-pipeline-run";
import { BookCallouts, createNoteWriter } from "./book-pipeline-callouts";
import { BookHandEdits } from "./book-pipeline-handedit";
import { dedupeFiguresStamped } from "../../core/book-pipeline/refind-slot";
import { effectiveOrder, readBookPipeline } from "../../core/book-pipeline/model";
import { repairChapterPaths } from "../../core/book-pipeline/repair-chapters";
import { t } from "../../i18n";
import { Notice, TFile } from "obsidian";
import { cardProperties, cardVault } from "../../core/card-vault";
/** What the callouts, the hand-edit answers and the picture repair need from the plugin. */
export interface BookCleanupHost {
  app(): App;
  readMap: Repository["readMap"];
  readableMaps: Repository["readableMaps"];
  writeFields: Repository["writePipelineFields"];
  readCard(path: string): Promise<PipelineCard>;
  write: ReturnType<typeof createNoteWriter>;
  log(line: string): void;
  rerunCard: BookPipelineRuns["rerunCard"];
  isRunning: BookPipelineRuns["isRunning"];
  isApplyingNotes: BookPipelineRuns["isApplyingNotes"];
  chapterMap(path: string): string | undefined;
}

/** What is written back into the chapter notes of a book: the callouts, the hand-edit answers and the picture repair. */
export class BookCleanup {
  constructor(private readonly host: BookCleanupHost) {}
  readonly bookCallouts = new BookCallouts({
    readMap: path => this.host.readMap(path),
    readCard: path => this.host.readCard(path),
    readText: async path => {
      const file = this.host.app().vault.getAbstractFileByPath(path);
      if (!(file instanceof TFile)) throw new Error("missing");
      return cardVault(this.host.app()).read(file);
    },
    write: (path, transform) => this.host.write(path, transform),
    log: line => this.host.log(line),
    newId: () => crypto.randomUUID()
  });
  /** The reader's two answers on a hand-edited chapter's box (keep; rewrite now or queued behind a running book). */
  readonly bookHandEdits = new BookHandEdits({
    readMap: path => this.host.readMap(path),
    readCard: path => this.host.readCard(path),
    write: (path, transform) => this.host.write(path, transform),
    writeFields: (path, patch) => this.host.writeFields(path, patch),
    rerunCard: (mapPath, nodeId, options) => this.host.rerunCard(mapPath, nodeId, options),
    isRunning: mapPath => this.host.isRunning(mapPath),
    newId: () => crypto.randomUUID(),
    log: line => this.host.log(line)
  });
  /** A card the picture-book engine wrote (any of its front-matter fields), also after the book's pipeline record was archived. */
  engineWrittenNote(path: string): boolean {
    const fm = cardProperties(this.host.app(), path);
    return !!fm && ["pipeline-role", "pipeline-stage", "book-role"].some(key => !!fm[key]);
  }
  /** Repair: removes the repeated pictures (one address stays once) from every chapter of the book the active chapter belongs to. */
  async dedupeBookPictures(path: string): Promise<void> {
    // A book whose pipeline record was archived (back on the old engine) is found by the map that holds the card.
    // A map whose live pipeline holds the card comes first, so the busy check below sees a running book.
    let mapPath = this.host.chapterMap(path);
    if (!mapPath) {
      const holders = (await this.host.readableMaps()).filter(({ map }) =>
        map.nodes.some(node => movedPaths.same(node.path, path))
      );
      const live = holders.find(({ map }) => {
        const read = readBookPipeline(map);
        const node = map.nodes.find(item => movedPaths.same(item.path, path));
        return read.kind === "usable" && !!node && effectiveOrder(read.data).includes(node.id);
      });
      mapPath = (live ?? holders[0])?.file.path;
    }
    if (!mapPath) return;
    if (this.host.isRunning(mapPath) || this.host.isApplyingNotes(mapPath)) {
      new Notice(t("ui.book_refused_drive_running"));
      return;
    }
    const map = await this.host.readMap(mapPath);
    let removed = 0;
    let chapters = 0;
    for (const chapter of repairChapterPaths(map, note => this.engineWrittenNote(note))) {
      let count = 0;
      const result = await this.host.write(chapter, raw => {
        const out = dedupeFiguresStamped(raw);
        count = out?.removed ?? 0;
        return out?.raw ?? raw;
      });
      if (result === "written" && count) {
        removed += count;
        chapters++;
      }
    }
    new Notice(removed ? t("ui.book_dedupe_done_0_1", removed, chapters) : t("ui.book_dedupe_none"));
  }
}
