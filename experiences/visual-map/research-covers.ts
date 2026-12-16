import { searchCommons, type CommonsQueue, type CommonsRunBudget } from "../../core/book-pipeline/commons-search";
import { coverCandidates, coverDownloadUrl } from "../../core/book-pipeline/cover";
import { CARD_COVER_KEY, withCardCover, withoutCardCover, type CardCover } from "../../core/card-cover-note";
import { frontmatter } from "../../core/repository-frontmatter";
import type { Repository } from "../../repository";
import type { CommonsPorts } from "./commons-ports";

export interface CoverJob {
  path: string;
  title: string;
  /** Where the copy is kept. */
  folder: string;
  /** The English words the AI named for the picture. */
  search: string;
}
export type CoverStore = Pick<Repository, "updateNoteRawGuarded">;
export interface ResearchCoversPorts extends CommonsPorts {
  repository(): CoverStore;
  readRaw(path: string): Promise<string>;
  mutate(work: () => Promise<void>): Promise<void>;
  /** Both switches a cover needs (上網研究 and 研究時找圖) are still on. */
  wanted(): boolean;
  /** Another run works on the card: its result must not find the note changed. */
  busy(path: string): boolean;
  log(line: string): void;
  queue?: CommonsQueue;
}

/** The covers one run looks for. `take` and `put` follow the undo and the redo of a card's text (they run inside its write). */
export interface CoverRun {
  take(path: string, scope: CoverStore): Promise<void>;
  put(path: string, scope: CoverStore): Promise<void>;
  finished: Promise<void>;
}

/**
 * The covers of 全部研究深摘要: the program searches Wikimedia Commons with the words the AI named, one card after another and after all
 * text is written, saves a copy and names it in the note. No AI call. A card without a fitting picture stays as it is.
 */
export class ResearchCovers {
  private readonly ended = new AbortController();
  constructor(private readonly ports: ResearchCoversPorts) {}
  dispose(): void {
    this.ended.abort();
  }
  start(jobs: readonly CoverJob[]): CoverRun {
    const undone = new Set<string>();
    const found = new Map<string, CardCover>();
    // The note gets the cover in its own short write; a card that another run holds, or that is locked, is left alone.
    const place = async (path: string, cover: CardCover): Promise<boolean> => {
      let placed = false;
      await this.ports.mutate(async () => {
        try {
          const outcome = await this.ports.repository().updateNoteRawGuarded(
            path,
            content => {
              const next = withCardCover(content, cover);
              placed = next !== content;
              return next;
            },
            {
              rejectAiCard: true,
              authorize: () => !this.ended.signal.aborted && !undone.has(path) && !this.ports.busy(path)
            }
          );
          if (outcome !== "written") placed = false;
        } catch {
          placed = false;
        }
        // Inside the write, so an undo that waits for it finds the cover.
        if (placed) found.set(path, cover);
      });
      return placed;
    };
    const all = async (): Promise<void> => {
      let placed = 0;
      // All cards together wait on a busy Commons at most as long as one book does.
      const run: CommonsRunBudget = { waited: 0, spent: false };
      for (const job of jobs) {
        if (this.ended.signal.aborted || !this.ports.wanted()) break;
        if (undone.has(job.path)) continue;
        try {
          const cover = await this.find(job, run);
          if (!cover || undone.has(job.path)) continue;
          if (await place(job.path, cover)) placed++;
        } catch {
          // A cover is optional: one that fails leaves the card as it is.
        }
      }
      if (jobs.length) this.ports.log(`research-covers asked=${jobs.length} placed=${placed}`);
    };
    return {
      take: async (path, scope) => {
        undone.add(path);
        const cover = found.get(path);
        if (cover) await scope.updateNoteRawGuarded(path, content => withoutCardCover(content, cover));
      },
      put: async (path, scope) => {
        undone.delete(path);
        const cover = found.get(path);
        if (cover) await scope.updateNoteRawGuarded(path, content => withCardCover(content, cover));
      },
      finished: all()
    };
  }
  private async find(job: CoverJob, run: CommonsRunBudget): Promise<CardCover | undefined> {
    const signal = this.ended.signal;
    // A cover that is there already (the user's, or one found before) stays: nothing is asked.
    if (Object.hasOwn(frontmatter(await this.ports.readRaw(job.path)), CARD_COVER_KEY)) return undefined;
    const search = await searchCommons(
      [{ index: 0, kind: "photo", explains: job.search, terms: [job.search], search: job.search }],
      this.ports.fetchCommons,
      { signal, skip: () => false, run, ...(this.ports.queue ? { queue: this.ports.queue } : {}) }
    );
    for (const candidate of coverCandidates(search.bySlot.get(0) ?? [])) {
      const url = coverDownloadUrl(candidate.url);
      if (!url || signal.aborted || !this.ports.wanted()) return undefined;
      const download = await this.ports.fetchCoverImage(url, signal);
      if (!download.ok) continue;
      const saved = await this.ports.saveCover(job.folder, job.title, candidate.url, download, signal);
      if (!saved.ok) continue;
      const credit = [candidate.author, candidate.license].filter(Boolean).join(" · ");
      return { file: saved.path, source: candidate.source, credit };
    }
    return undefined;
  }
}
