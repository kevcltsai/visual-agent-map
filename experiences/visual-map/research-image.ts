import { movedPaths } from "../../core/moved-paths";
import type { ResearchImageOutcome } from "../../core/steps/research-image/outcome";
import { imageMarkdown, noteImageLink, type ImageCandidate } from "../../core/image-candidates";
import { cleanImageTitle, researchImageQuery } from "./chat-image-finder";
import { allowedUrl } from "../../core/argument-map/source-proof";
import type { TaskContext } from "../../ai/types";
import type { DetailTemplate } from "../../ai/detail-templates";
import { MAX_PICTURE_SLOTS, placePictures, type PictureSlot } from "../../core/picture-slots";
import { dedupeImageEmbeds, imageKey, imageKeysIn, pictureLinksIn } from "../../core/image-keys";
import { type Note } from "../../repository";
import type { MapDocument } from "../../map-model";
import type { AiNoteWriter, GuardedNoteStore } from "./ai-note-write";
import { followUpWrite, stopWindow, writeSkipped } from "./research-guard";

/** The one picture search of a researched card: the existing image search (web search, one call), its thumbnail check and its time limit. */
export interface ImagePorts {
  search(
    query: string,
    model: string,
    signal: AbortSignal,
    run: {
      admission: TaskContext["admission"];
      timeoutMs: number;
      usageMapPath?: string;
      /** Search for these pictures in the one call. */
      slots?: readonly PictureSlot[];
    }
  ): Promise<ImageCandidate[]>;
  /** Keeps the pictures that really load. */
  probe(found: ImageCandidate[], signal: AbortSignal, minEdge?: number): Promise<ImageCandidate[]>;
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
  writer(): AiNoteWriter;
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
   * search, the first picture that really loads is put at the end of the text (before the sources) as its own undo step. With `slots`
   * the one search also carries what each picture shows, and each goes after its paragraph. It never fails the research: whatever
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
    /** Where the writer wants its pictures; without them one picture is searched for by the titles. */
    slots?: readonly PictureSlot[];
    /** Called with the note as it is after the picture was written. */
    written?: (after: Note) => void;
    /**
     * The picture is found; resolves when the note may be written, with the note as it is by then when something else wrote it
     * during the search. The time limit does not run meanwhile.
     */
    beforeWrite?: (signal: AbortSignal) => Promise<Note | void>;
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
      // With slots the note's own pictures only take up room; without them one working picture means no search.
      let room = input.slots?.length ? MAX_PICTURE_SLOTS - (pictures.local ? 1 : 0) : 1;
      if (pictures.local && !input.slots?.length) return undefined;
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
        if (input.slots?.length) room -= alive?.length ?? pictures.web.length;
        else if (alive?.length) return undefined;
        if (room <= 0) return undefined;
        // The check itself could not run, or not every picture was checked: the picture may be fine, so no second one is added.
        if (
          !input.slots?.length &&
          (!alive ||
            probed.length < pictures.web.length ||
            (typeof navigator !== "undefined" && navigator.onLine === false))
        ) {
          outcome.skipped = "probe_failed";
          return outcome;
        }
      }
      const repo = this.host.repository()!;
      const map = options.map;
      const parentId = map?.nodes.find(node => movedPaths.same(node.path, path))?.parentId;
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
          usageMapPath: options.usageMapPath,
          slots: input.slots?.length ? input.slots.slice(0, room) : undefined
        })
      );
      const loadable = (await watch(ports.probe(found, own.signal))).filter(item => item.url.startsWith("https://"));
      const seen = imageKeysIn(saved.detail);
      const slots = input.slots?.slice(0, room);
      // The first picture of each slot that the note does not have yet; without slots, the first one of the search.
      const picked: Array<{ slot?: PictureSlot; markdown: string }> = [];
      for (let number = 1; number <= (slots?.length || 1); number++) {
        // With one slot, a candidate that lost its number can only be for it.
        const item = loadable.find(
          found =>
            (!slots || (found.slot ?? (slots.length === 1 ? 1 : 0)) === number) &&
            !seen.has(imageKey(noteImageLink(found.url)))
        );
        if (!item) continue;
        // The title is a whitelist (see cleanImageTitle).
        const markdown = dedupeImageEmbeds(
          imageMarkdown({ ...item, title: cleanImageTitle(item.title) || cleanImageTitle(saved.title) }),
          { seen }
        );
        seen.add(imageKey(noteImageLink(item.url)));
        picked.push({ slot: slots?.[number - 1], markdown });
      }
      // Several slots and no number to tell them apart: one picture still goes into the note, at the end of the text.
      if (!picked.length && slots) {
        const item = loadable.find(found => found.slot === undefined && !seen.has(imageKey(noteImageLink(found.url))));
        if (item)
          picked.push({
            markdown: dedupeImageEmbeds(
              imageMarkdown({ ...item, title: cleanImageTitle(item.title) || cleanImageTitle(saved.title) }),
              { seen }
            )
          });
      }
      if (!picked.length) {
        outcome.skipped = "none";
        return outcome;
      }
      own.disarm();
      const now = (await input.beforeWrite?.(own.signal)) ?? saved;
      // The old text stays as it was; only paragraphs are added.
      const detail = placePictures(now.detail, picked, input.template);
      const wrote = await this.host.writer().write(
        followUpWrite({
          path,
          saved: now,
          patch: { detail },
          options,
          template: input.template,
          signal: own.signal,
          written: options.onImageWritten
        })
      );
      if (wrote.answer !== "written") {
        outcome.skipped = writeSkipped(wrote.answer, () => why(undefined));
        return outcome;
      }
      input.written?.(wrote.after);
      outcome.added = true;
      if (picked.length > 1) outcome.count = picked.length;
      return outcome;
    } catch (error) {
      outcome.skipped = why(error);
      return outcome;
    } finally {
      own.end();
    }
  }
}
