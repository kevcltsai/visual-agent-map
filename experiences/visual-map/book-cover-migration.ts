import { effectiveOrder, readBookPipeline } from "../../core/book-pipeline/model";
import { addPictureSources } from "../../core/book-pipeline/note-sections";
import {
  coverDeclaredTarget,
  coverLinkOf,
  coverOwnership,
  migrateLegacyCover,
  placeCover,
  readCoverBlock
} from "../../core/book-pipeline/cover-block";
import type { BookPipelinePorts } from "./book-pipeline-run";
import { programStamp } from "../../core/book-pipeline/body-integrity";

const DETAIL_START = "<!-- visual-agent-map:detail:start -->";
const DETAIL_END = "<!-- visual-agent-map:detail:end -->";

/** The old cover block of a picture book's cards, turned into the `book-cover` key. */
export class CoverMigration {
  /** Books (map and run) in which no card holds an old cover block: they are not read for one again in this session. */
  private readonly coversMigrated = new Set<string>();
  constructor(
    private readonly ports: () => BookPipelinePorts,
    /** The plugin ended, or a run or a chapter job owns the cards of this map. */
    private readonly busy: (mapPath: string) => boolean
  ) {}
  /**
   * A map opens: each card of a book that is not running whose text still holds the program's own intact old cover block gets the
   * `book-cover` key and a line in its Sources list instead (the block is taken out); an edited block stays as it is.
   */
  async run(mapPath: string): Promise<void> {
    const ports = this.ports();
    if (this.busy(mapPath)) return;
    const doc = await ports.readMap(mapPath);
    const read = readBookPipeline(doc);
    if (read.kind !== "usable") return;
    const key = `${mapPath}\n${read.data.runId}`;
    if (this.coversMigrated.has(key)) return;
    let complete = true;
    const language = read.data.language ?? ports.config(mapPath).language;
    for (const id of effectiveOrder(read.data)) {
      const path = doc.nodes.find(node => node.id === id)?.path;
      if (!path) continue;
      // A run that started meanwhile owns the cards from here on.
      if (this.busy(mapPath)) return;
      try {
        const card = await ports.readCard(path);
        if (readCoverBlock(card.raw)) complete = false;
        const moved = migrateLegacyCover(card.raw, language, card.title);
        if (!moved || coverOwnership(card.raw) !== "program") continue;
        // A text-only change: the block goes, the record line and the one credit line come in, everything else stays as the owner wrote it.
        const start = card.raw.indexOf(DETAIL_START);
        const end = card.raw.indexOf(DETAIL_END);
        if (moved.credit && (start < 0 || end < start)) continue;
        await ports.updateNoteRawGuarded(
          path,
          content => {
            let next = content;
            if (moved.credit) {
              const from = start + DETAIL_START.length;
              const inner = content.slice(from, end);
              const core = inner.trim();
              const lead = inner.slice(0, inner.indexOf(core));
              const stamped = programStamp(core, addPictureSources(core, [moved.credit], language));
              next = `${content.slice(0, from)}${lead}${stamped}${inner.slice(lead.length + core.length)}${content.slice(end)}`;
            }
            const placed = placeCover(next, moved.record);
            const link = "file" in moved.record ? coverLinkOf(moved.record.file) : undefined;
            return link && coverDeclaredTarget(placed) === undefined && ports.setCoverLink
              ? ports.setCoverLink(placed, link)
              : placed;
          },
          {
            expectedContent: card.raw,
            authorize: () => !this.busy(mapPath)
          }
        );
      } catch {
        // One card that cannot be read or written does not stop the others; it is tried again at the next open.
        complete = false;
      }
    }
    if (complete) this.coversMigrated.add(key);
  }
}
