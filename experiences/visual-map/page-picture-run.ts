import type { AiResult, TaskContext } from "../../ai/types";
import {
  allowedUrl,
  fetchableSearches,
  searchedUrlsFromEvents,
  type FetchPage
} from "../../core/argument-map/source-proof";
import { imageMarkdown, noteImageLink } from "../../core/image-candidates";
import { imageKey, imageKeysIn, pictureLinksIn } from "../../core/image-keys";
import { pagePicturesText, picturesForSlots, picturesOfPage, type PagePicture } from "../../core/page-pictures";
import { MAX_PICTURE_SLOTS, placePictures } from "../../core/picture-slots";
import { readPage } from "../../core/steps/research-proof/sources";
import { fencedLines } from "../../ai/markdown-blocks";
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
  ports: Pick<PagePicturePorts, "pageFetch"> | undefined,
  signal: AbortSignal,
  waitMs = WAIT_MS
): Promise<LookupResult> {
  if (!ports || !context.switches?.briefPictures || context.researchDepth !== "fast") return lookup;
  // Only an address the search itself returned, never one read out of its text.
  const returned = new Set(searchedUrlsFromEvents(fetchableSearches(lookup.webEvents)).map(webUrlKey));
  const pictures = await picturesOn(
    (lookup.searchedPages ?? []).map(page => page.url).filter(url => returned.has(webUrlKey(url))),
    ports,
    signal,
    waitMs
  );
  if (!pictures.length) return lookup;
  return {
    ...lookup,
    text: `${lookup.text}\n\n${pagePicturesText(pictures, context.outputLanguage ?? language)}`,
    pagePictures: pictures
  };
}

/** The pictures the first pages of `urls` show, read by the program; a page that cannot be read brings none. */
async function picturesOn(
  urls: readonly string[],
  ports: Pick<PagePicturePorts, "pageFetch">,
  signal: AbortSignal,
  waitMs: number
): Promise<PagePicture[]> {
  // Cut: inside, only fewer pictures to choose from; every page stays listed in the note.
  const pages = urls.filter(url => url.startsWith("https://") && allowedUrl(url)).slice(0, PAGES);
  if (!pages.length) return [];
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
            await nextTurn();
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
    return read.flat().filter(picture => {
      const key = imageKey(picture.url);
      return !seen.has(key) && !!seen.add(key);
    });
  } finally {
    signal.removeEventListener("abort", stop);
    own.abort();
  }
}

/**
 * A 淺研究 that looked up and wrote in one call: the writer said where a picture belongs and what it must show, and the program looks for
 * it on the pages the note cites, by the words the page has beside each picture (no model call). Nothing that fits: no picture.
 */
export async function placeCitedPictures(
  result: AiResult,
  context: TaskContext,
  ports: { proof?: Pick<PagePicturePorts, "pageFetch">; pictures?: Pick<PagePicturePorts, "probe"> },
  signal: AbortSignal,
  waitMs = WAIT_MS
): Promise<AiResult> {
  const slots = result.pictureSlots;
  // Asked for by this step alone: a slot left here would start a picture search.
  delete result.pictureSlots;
  if (!slots?.length || !result.citedPages?.length || !ports.proof || !ports.pictures) return result;
  const pictures = await picturesOn(result.citedPages, ports.proof, signal, waitMs);
  result.chosenPictures = picturesForSlots(slots, pictures);
  return placeChosenPictures(result, pictures, context, ports.pictures, signal);
}

/** The text without this picture where it stands on a line of its own, and without the link to the same page right under it. */
function withoutPicture(detail: string, markdown: string): string {
  const [picture = "", , link = ""] = markdown.split("\n");
  const target = (line: string): string => line.slice(line.indexOf("]("));
  const lines = detail.split("\n");
  const code = fencedLines(lines);
  const at = lines.findIndex(
    (line, index) => !code[index] && line.startsWith("![") && target(line) === target(picture)
  );
  if (at < 0) return detail;
  const next = lines.findIndex((line, index) => index > at && !!line.trim());
  const end = next > 0 && lines[next]?.startsWith("[") && target(lines[next]) === target(link) ? next + 1 : at + 1;
  return [...lines.slice(0, at), ...lines.slice(end)].join("\n").replace(/\n{3,}/g, "\n\n");
}

/** One page at a time, each in a task of its own: twelve cards bring dozens of pages at once, and reading them in one go stops the window. */
let turn: Promise<void> = Promise.resolve();
const nextTurn = (): Promise<void> => (turn = turn.then(() => new Promise(done => window.setTimeout(done, 0))));

/** Puts the pictures the writer chose into its Detail: those that load, are large enough and are not in the note yet. */
export async function placeChosenPictures(
  result: AiResult,
  pictures: readonly PagePicture[] | undefined,
  context: Pick<TaskContext, "detail" | "updateMode">,
  ports: Pick<PagePicturePorts, "probe"> | undefined,
  signal: AbortSignal
): Promise<AiResult> {
  if (!ports || !pictures?.length || !result.chosenPictures?.length) return result;
  // The old text of a "top" update stays below the reply as it is; otherwise a picture it had moves to where the writer wants it now.
  const old = imageKeysIn(context.detail);
  const seen =
    context.updateMode === "top" ? old : new Set([...imageKeysIn(result.detail)].filter(key => !old.has(key)));
  const chosen = result.chosenPictures.flatMap(({ picture, slot }) => {
    const item = pictures[picture - 1];
    return item && !seen.has(imageKey(noteImageLink(item.url))) ? [{ item, slot }] : [];
  });
  const again = new Set(chosen.map(({ item }) => imageKey(noteImageLink(item.url))));
  const stay = pictureLinksIn(context.detail, () => true).web.filter(link => !again.has(imageKey(link)));
  const room = MAX_PICTURE_SLOTS - stay.length;
  if (room <= 0 || !chosen.length) return result;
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
  if (!placed.length) return result;
  const detail = placed.reduce((text, { markdown }) => withoutPicture(text, markdown), result.detail);
  result.detail = placePictures(detail, placed, result.decidedTemplate);
  return result;
}
