import type { ResearchImageOutcome } from "../../core/steps/research-image/outcome";
import { imageMarkdown, noteImageLink, type ImageCandidate } from "../../core/image-candidates";
import { cleanImageTitle, researchImageQuery } from "./chat-image-finder";
import { allowedUrl } from "../../core/argument-map/source-proof";
import type { TaskContext } from "../../ai/types";
import type { DetailTemplate } from "../../ai/detail-templates";
import { dedupeImageEmbeds, imageKey, imageKeysIn, pictureLinksIn } from "../../core/image-keys";
import { type Note } from "../../repository";
import type { MapDocument } from "../../map-model";
import { stopWindow, type GuardedNoteStore, type ResearchGuard } from "./research-guard";

/** The one picture search of a researched card: the existing image search (web search, one call), its thumbnail check and its time limit. */
export interface ImagePorts {
  search(
    query: string,
    model: string,
    signal: AbortSignal,
    run: { admission: TaskContext["admission"]; timeoutMs: number; usageMapPath?: string }
  ): Promise<ImageCandidate[]>;
  /** Keeps the pictures that really load. */
  probe(found: ImageCandidate[], signal: AbortSignal): Promise<ImageCandidate[]>;
  timeoutMs(): number;
}

/** What the picture search reads from the research run's options. */
export interface ImageOptions {
  map?: MapDocument;
  origin?: unknown;
  usageMapPath?: string;
  onImageWritten?: (change: { before: Note; after: Note }) => void;
}

/** What the picture search needs from the run registry. */
export interface ResearchImageHost {
  repository(): (GuardedNoteStore & { linkedFileExists?(target: string, fromPath: string): boolean }) | undefined;
  guard(): ResearchGuard;
}

/** The one picture search of a researched card, and its write. */
export class ResearchImage {
  constructor(private readonly host: ResearchImageHost) {}
  /** The pictures of a note's Detail; a local one counts only when the vault has the file. */
  picturesIn(detail: string, path: string): ReturnType<typeof pictureLinksIn> {
    const repo = this.host.repository();
    return pictureLinksIn(detail, target => repo?.linkedFileExists?.(target, path) ?? false);
  }

  /**
   * The one picture search of a researched card that ended without a picture, callable on its own for any card (`saved` is the note as
   * it is on disk now): the query is the parent card's title and this card's title, nothing else; one search through the existing image
   * search, the first picture that really loads is put at the end of the Detail as its own undo step. It never fails the research: whatever
   * goes wrong leaves the note as it is and is the `skipped` reason. Stop and the time limit end it, and a late reply is dropped.
   * The search is not in the mutation queue; only the write is.
   */
  async findImage(input: {
    path: string;
    saved: Note;
    model: string;
    template: DetailTemplate | undefined;
    options: ImageOptions;
    controller: AbortController;
    ports: ImagePorts;
    admission: TaskContext["admission"];
    /** Called with the note as it is after the picture was written. */
    written?: (after: Note) => void;
  }): Promise<ResearchImageOutcome | undefined> {
    const { path, saved, options, controller, ports } = input;
    const outcome: ResearchImageOutcome = { added: false };
    const limit = ports.timeoutMs();
    const own = stopWindow(controller, limit);
    const { watch, why } = own;
    try {
      if (own.signal.aborted) throw new Error("aborted");
      // A note with a picture that loads (a local one needs no check) gets no search and no line. A dead picture stays as it is.
      const pictures = this.picturesIn(saved.detail, path);
      if (pictures.local) return undefined;
      if (pictures.web.length) {
        let alive: ImageCandidate[] | undefined;
        // An address the model or a page wrote is requested only when it is https and passes the page fetch's check; at most six.
        const safe = pictures.web.filter(
          url => /^data:image\//i.test(url) || (url.startsWith("https://") && allowedUrl(url))
        );
        const probed = safe.slice(0, 6);
        try {
          alive = await watch(
            ports.probe(
              probed.map(url => ({ title: "", url, source: "" })),
              own.signal
            )
          );
        } catch (error) {
          if (own.signal.aborted) throw error;
        }
        if (alive?.length) return undefined;
        // The check itself could not run, or not every picture was checked: the picture may be fine, so no second one is added.
        if (
          !alive ||
          probed.length < pictures.web.length ||
          (typeof navigator !== "undefined" && navigator.onLine === false)
        ) {
          outcome.skipped = "probe_failed";
          return outcome;
        }
      }
      const repo = this.host.repository()!;
      const map = options.map;
      const parentId = map?.nodes.find(node => node.path === path)?.parentId;
      const parent = map?.nodes.find(node => node.id === parentId);
      const parentTitle = parent
        ? await repo.readNote(parent.path, map).then(
            note => note.title,
            () => ""
          )
        : "";
      const query = researchImageQuery(parentTitle, saved.title);
      if (!query) {
        outcome.skipped = "no_title";
        return outcome;
      }
      const found = await watch(
        ports.search(query, input.model, own.signal, {
          admission: input.admission,
          timeoutMs: limit + 2000,
          usageMapPath: options.usageMapPath
        })
      );
      const loadable = (await watch(ports.probe(found, own.signal))).filter(item => item.url.startsWith("https://"));
      const seen = imageKeysIn(saved.detail);
      const picked = loadable.find(item => !seen.has(imageKey(noteImageLink(item.url))));
      if (!picked) {
        outcome.skipped = "none";
        return outcome;
      }
      // The title is a whitelist (see cleanImageTitle); the old Detail stays byte for byte, the picture goes after it.
      const addition = dedupeImageEmbeds(
        imageMarkdown({ ...picked, title: cleanImageTitle(picked.title) || cleanImageTitle(saved.title) }),
        { seen }
      );
      const gap = saved.detail.endsWith("\n\n") || !saved.detail ? "" : saved.detail.endsWith("\n") ? "\n" : "\n\n";
      const wrote = await this.host
        .guard()
        .write(
          path,
          saved,
          { detail: `${saved.detail}${gap}${addition}` },
          input,
          own.signal,
          why,
          options.onImageWritten
        );
      if (typeof wrote === "string") {
        outcome.skipped = wrote === "refused" || wrote === "bad_reply" || wrote === "too_long" ? "failed" : wrote;
        return outcome;
      }
      input.written?.(wrote);
      outcome.added = true;
      return outcome;
    } catch (error) {
      outcome.skipped = why(error);
      return outcome;
    } finally {
      own.end();
    }
  }
}
