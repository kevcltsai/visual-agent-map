import type { AiResult, TaskContext } from "../../ai/types";
import {
  allowedUrl,
  fetchableSearches,
  searchedUrlsFromEvents,
  type FetchPage
} from "../../core/argument-map/source-proof";
import { imageMarkdown, noteImageLink } from "../../core/image-candidates";
import { imageKey, imageKeysIn, pictureLinksIn } from "../../core/image-keys";
import { pagePicturesText, picturesOfPage, type PagePicture } from "../../core/page-pictures";
import { MAX_PICTURE_SLOTS, placePictures } from "../../core/picture-slots";
import { readPage } from "../../core/steps/research-proof/sources";
import type { LookupResult } from "../../core/research-stages";
import { webUrlKey } from "../../core/web-sources";
import type { ContentLanguage } from "../../i18n";
import { cleanImageTitle } from "./chat-image-finder";

/** The pages read for pictures, all at once, and how long the card waits for them. */
const PAGES = 5;
const WAIT_MS = 6_000;
/** The longer side a picture needs to be worth a place in the note. */
const SMALLEST_SHOWN = 250;

export interface PagePicturePorts {
  pageFetch(signal: AbortSignal): FetchPage;
  probe(found: PagePicture[], signal: AbortSignal, minEdge?: number): Promise<PagePicture[]>;
}

/**
 * 快速研究 opens no page, so its look-up never sees a picture. The program reads the pages the look-up named (no model call) and adds
 * their pictures to what the writer gets. A page that cannot be read, or is too slow, only means fewer pictures.
 */
export async function withPagePictures(
  lookup: LookupResult,
  context: TaskContext,
  language: ContentLanguage,
  ports: Pick<PagePicturePorts, "pageFetch">,
  signal: AbortSignal,
  waitMs = WAIT_MS
): Promise<LookupResult> {
  if (!context.switches?.briefPictures || context.researchDepth !== "fast") return lookup;
  // Only an address the search itself returned, never one read out of its text.
  const returned = new Set(searchedUrlsFromEvents(fetchableSearches(lookup.webEvents)).map(webUrlKey));
  const pages = (lookup.searchedPages ?? [])
    .map(page => page.url)
    .filter(url => url.startsWith("https://") && returned.has(webUrlKey(url)) && allowedUrl(url))
    .slice(0, PAGES);
  if (!pages.length) return lookup;
  const own = new AbortController();
  const stop = (): void => own.abort();
  signal.addEventListener("abort", stop, { once: true });
  try {
    const fetch = ports.pageFetch(own.signal);
    const read = await Promise.all(
      pages.map(async url => {
        let address = url;
        let pictures: PagePicture[] = [];
        const text = await readPage(url, {
          fetch: async (request, stopped) => {
            const page = await fetch(request, stopped);
            address = page.url || url;
            return page;
          },
          parseHtml: html => {
            const page = picturesOfPage(html, address);
            pictures = page.pictures;
            return page.text;
          },
          signal: own.signal,
          timeoutMs: waitMs
        });
        // The note links the page the look-up cites, not where a redirect ended.
        return text ? pictures.map(picture => ({ ...picture, source: url })) : [];
      })
    );
    const seen = new Set<string>();
    const pictures = read.flat().filter(picture => {
      const key = imageKey(picture.url);
      return !seen.has(key) && !!seen.add(key);
    });
    if (!pictures.length) return lookup;
    return { ...lookup, text: `${lookup.text}\n\n${pagePicturesText(pictures, language)}`, pagePictures: pictures };
  } finally {
    signal.removeEventListener("abort", stop);
    own.abort();
  }
}

/** Puts the pictures the writer chose into its Detail: those that load, are large enough and are not in the note yet. */
export async function placeChosenPictures(
  result: AiResult,
  pictures: readonly PagePicture[] | undefined,
  context: Pick<TaskContext, "detail" | "detailTemplate">,
  ports: Pick<PagePicturePorts, "probe">,
  signal: AbortSignal
): Promise<void> {
  if (!pictures?.length || !result.chosenPictures?.length) return;
  const seen = imageKeysIn(`${context.detail}\n${result.detail}`);
  const room = MAX_PICTURE_SLOTS - pictureLinksIn(context.detail, () => true).web.length;
  const chosen = result.chosenPictures.flatMap(({ picture, slot }) => {
    const item = pictures[picture - 1];
    return item && !seen.has(imageKey(noteImageLink(item.url))) ? [{ item, slot }] : [];
  });
  if (room <= 0 || !chosen.length) return;
  const loaded = new Set(
    (
      await ports
        .probe(
          chosen.map(({ item }) => item),
          signal,
          SMALLEST_SHOWN
        )
        .catch((): PagePicture[] => [])
    ).map(item => item.url)
  );
  const placed = chosen
    .filter(({ item }) => loaded.has(item.url))
    .slice(0, room)
    .map(({ item, slot }) => ({
      slot,
      markdown: imageMarkdown({ ...item, title: cleanImageTitle(slot.want) || cleanImageTitle(item.title) })
    }));
  if (placed.length) result.detail = placePictures(result.detail, placed, result.decidedTemplate);
}
