import type { ResearchObserver } from "../ai/research-observer";
import type { CodexWebSearchEvent } from "../ai/runtime/codex-app-server";
import { allowedUrl, fetchableSearches, searchedUrlsFromEvents, type FetchPage } from "./argument-map/source-proof";
import { pageSentence } from "./source-quotes";
import { joinLookupReplies } from "./steps/research-lookup/groups";
import type { LookupFact, LookupMedia, LookupReply, ResearchLookupRequest } from "./steps/research-lookup/step";
import {
  pageStart,
  sectionLines,
  type FindReply,
  type PageGiven,
  type PagesReply,
  type ProposedPage,
  type ReadPagesRequest,
  type SectionsRequest
} from "./steps/research-pages/step";
import { readPage } from "./steps/research-proof/sources";
import { youtubeVideoId } from "./video-embeds";
import { webUrlKey } from "./web-sources";

/**
 * A card's look-up in which the program opens the pages. The AI searches once and names the pages worth reading; the program opens
 * them, drops what cannot be opened, takes a spare instead, and cleans them to plain text; one more call reads them all at once and has
 * no web. The AI no longer goes round and round with everything found so far in front of it, and no second model reads raw pages.
 */
export interface FoundReply {
  reply: LookupReply;
  events: CodexWebSearchEvent[];
}
type Answer<Reply> = Promise<{ reply: Reply; events: CodexWebSearchEvent[] }>;

export interface PageLookupPorts {
  /** Searches only; its events hold the addresses the search returned. */
  find(request: SectionsRequest, signal: AbortSignal | undefined, observer?: ResearchObserver): Answer<FindReply>;
  /** No web. */
  read(request: ReadPagesRequest, signal: AbortSignal | undefined, observer?: ResearchObserver): Answer<PagesReply>;
  /** The look-up in which the AI opens pages itself: takes over what the program could not find. */
  ask(request: SectionsRequest, signal: AbortSignal | undefined, observer?: ResearchObserver): Promise<FoundReply>;
  open: PageOpener;
  /** True when the video exists and can be played. */
  playable(id: string, signal: AbortSignal | undefined): Promise<boolean>;
}

export interface OpenedPage {
  text: string;
  images: { url: string; alt: string }[];
}
/** The page of one address, or null when it cannot be read. */
export type PageOpener = (url: string, signal: AbortSignal | undefined) => Promise<OpenedPage | null>;

/** The most pictures of one page the reader may choose from. */
const PAGE_IMAGES = 12;

/** The pictures of a page that can be shown elsewhere: https, described, and not marked as small as an icon. */
export function pageImages(html: string, address: string): OpenedPage["images"] {
  const parser = (window as unknown as { DOMParser?: new () => DOMParser }).DOMParser;
  if (!parser) return [];
  const found = new Map<string, string>();
  for (const image of Array.from(new parser().parseFromString(html, "text/html").querySelectorAll("img"))) {
    const caption = image.closest("figure")?.querySelector("figcaption")?.textContent;
    const alt = (caption || image.getAttribute("alt") || "").replace(/\s+/g, " ").trim().slice(0, 160);
    const source = image.getAttribute("src") || image.getAttribute("data-src") || "";
    const width = Number(image.getAttribute("width") || NaN);
    if (!alt || !source || width < 200 || /^data:|\.svg(?:$|\?)/i.test(source)) continue;
    let url: URL | null;
    try {
      url = allowedUrl(new URL(source, address).href);
    } catch {
      continue;
    }
    if (url?.protocol === "https:" && !found.has(url.href)) found.set(url.href, alt);
    if (found.size === PAGE_IMAGES) break;
  }
  return [...found].map(([url, alt]) => ({ url, alt }));
}

/** Opens each address once however many look-ups of the card ask for it; `fetch` must be a transport that refuses private addresses. */
export function pageOpener(
  fetch: (signal?: AbortSignal) => FetchPage,
  parseHtml: (html: string) => string
): PageOpener {
  const opened = new Map<string, Promise<OpenedPage | null>>();
  return (url, signal) => {
    const key = webUrlKey(url);
    let page = opened.get(key);
    if (!page) {
      let images: OpenedPage["images"] = [];
      page = readPage(url, {
        fetch: fetch(signal),
        signal,
        parseHtml: html => {
          images = pageImages(html, url);
          return parseHtml(html);
        }
      }).then(
        text => (text ? { text, images } : null),
        () => null
      );
      opened.set(key, page);
    }
    return page;
  };
}

const completed = (url: string): CodexWebSearchEvent => ({
  method: "item/completed",
  params: { item: { id: `program:${url}`, type: "webSearch", action: { type: "openPage", url } } }
});

/** The proposed pages in the order to open them: the best page of every section first, then the second of each, each address once. */
export function openingOrder(pages: readonly ProposedPage[], sections: number): ProposedPage[] {
  const lists = Array.from({ length: sections }, (_, at) => pages.filter(page => page.sections.includes(at + 1)));
  const longest = Math.max(0, ...lists.map(list => list.length));
  const rounds = Array.from({ length: longest }, (_, round) => lists.flatMap(list => list[round] ?? [])).flat();
  const seen = new Set<string>();
  return [...rounds, ...pages].filter(page => {
    const key = webUrlKey(page.url);
    return !seen.has(key) && !!seen.add(key);
  });
}

/** Opens pages in `order`, `want` at a time, until `want` were read or none is left: one that cannot be read gives its place to the next. */
async function openPages(
  order: readonly ProposedPage[],
  want: number,
  open: PageOpener,
  signal: AbortSignal | undefined
): Promise<(ProposedPage & OpenedPage)[]> {
  const read: (ProposedPage & OpenedPage)[] = [];
  let next = 0;
  while (read.length < want && next < order.length) {
    const batch = order.slice(next, next + want - read.length);
    next += batch.length;
    const pages = await Promise.all(batch.map(async page => ({ page, opened: await open(page.url, signal) })));
    signal?.throwIfAborted();
    for (const { page, opened } of pages) if (opened) read.push({ ...page, ...opened });
  }
  return read;
}

/** Only searching and reading are shown while the pages are found; the attempt's id is the one the card already shows. */
function finding(observer: ResearchObserver | undefined, seen: (id: string) => void): ResearchObserver | undefined {
  return (
    observer && {
      ...observer,
      onAttempt: (id, attempt) => {
        seen(id);
        observer.onAttempt?.(id, attempt);
      },
      onStage: (id, stage, query) => observer.onStage?.(id, stage === "writing" ? "reading" : stage, query)
    }
  );
}

/** One share of a card's settled sections; the sections that end without a fact are looked up once more by an AI that opens pages itself. */
export async function lookUpPages(
  request: SectionsRequest,
  ports: PageLookupPorts,
  signal: AbortSignal | undefined,
  observer?: ResearchObserver
): Promise<FoundReply> {
  const sections = sectionLines(request.settled);
  const wantPages = request.pages ?? sections.length * 2 + 1;
  let attempt = "";
  const found = await ports.find(
    request,
    signal,
    finding(observer, id => (attempt = id))
  );
  // Only an address the search itself returned: one the model made up, or a page's text slipped in, is never requested.
  const searched = new Map<string, string>();
  for (const url of searchedUrlsFromEvents(fetchableSearches(found.events)))
    if (!searched.has(webUrlKey(url))) searched.set(webUrlKey(url), url);
  const real = <Item extends { url: string }>(items: readonly Item[]): Item[] =>
    items.flatMap(item => {
      const url = searched.get(webUrlKey(item.url));
      return url ? [{ ...item, url }] : [];
    });
  const isVideo = (url: string): boolean => youtubeVideoId(url) !== null;
  const order = openingOrder(
    real(found.reply.pages).filter(
      page => page.url.startsWith("https://") && allowedUrl(page.url) && !isVideo(page.url)
    ),
    sections.length
  );
  observer?.onStage?.(attempt, "reading");
  const [pages, playable] = await Promise.all([
    openPages(order, wantPages, ports.open, signal),
    request.videos
      ? Promise.all(
          real(found.reply.videos)
            .filter(video => isVideo(video.url))
            .slice(0, 2)
            .map(async video => ((await ports.playable(youtubeVideoId(video.url) as string, signal)) ? [video] : []))
        ).then(videos => videos.flat())
      : []
  ]);
  for (const { url } of pages) observer?.onSource?.(attempt, { kind: "page", url });
  const events = [...found.events, ...pages.map(page => completed(page.url)), ...playable.map(it => completed(it.url))];
  const media: LookupMedia[] = playable.map(({ url, title }) => ({ kind: "video", title, url, sourceUrl: url }));

  let reply: LookupReply = { facts: [], media, notFound: [] };
  let missing = sections.map((_, at) => at + 1);
  if (pages.length) {
    const given: PageGiven[] = pages.map((page, at) => ({
      id: `P${at + 1}`,
      title: page.title,
      ...pageStart(page.text),
      images: page.images.map(({ alt }, image) => ({ id: `P${at + 1}-${image + 1}`, alt }))
    }));
    const read = await ports.read({ ...request, given }, signal, observer);
    const pageOf = (id: string): (ProposedPage & OpenedPage) | undefined => pages[given.findIndex(it => it.id === id)];
    const facts = read.reply.facts.flatMap(
      ({ section, page: id, quote, ...fact }): (LookupFact & { section: number })[] => {
        const page = pageOf(id);
        if (!page) return [];
        return [
          {
            ...fact,
            section,
            url: page.url,
            title: page.title,
            opened: true,
            quote: pageSentence(page.text, quote) ? quote : ""
          }
        ];
      }
    );
    const pictures = read.reply.pictures.flatMap(({ image, title }): LookupMedia[] => {
      const page = pageOf(image.split("-")[0]);
      const picture = page?.images[Number(image.split("-")[1]) - 1];
      return page && picture ? [{ kind: "picture", title, url: picture.url, sourceUrl: page.url }] : [];
    });
    missing = missing.filter(at => !facts.some(fact => fact.section === at));
    reply = {
      facts: facts.map(({ section: _, ...fact }) => fact),
      media: [...pictures, ...media],
      notFound: read.reply.notFound
    };
  }
  if (!missing.length) return { reply, events };
  const names = sections.map(line => line.slice(2).split(" | ")[0]);
  const lost = missing.map(at => sections[at - 1]);
  const again = await ports.ask(
    {
      ...request,
      settled: request.settled
        .split("\n")
        .filter(line => !line.startsWith("- ") || lost.includes(line))
        .join("\n"),
      others: [...(request.others ?? []), ...names.filter((_, at) => !missing.includes(at + 1))],
      pages: Math.min(wantPages, missing.length * 2),
      ...(pages.length ? { pictures: false, videos: false } : {})
    },
    signal,
    observer
  );
  // What the first reader missed in these sections is what the second one was sent for: only its own list counts for them.
  const kept = missing.length === sections.length ? { ...reply, notFound: [] } : reply;
  return { reply: joinLookupReplies([kept, again.reply]), events: [...events, ...again.events] };
}

/** How a full research reads pages: the AI opens them (`ai`), the program does (`program`), or half of the cards each, by chance (`half`). */
export type PageReading = "ai" | "program" | "half";

/** Whether the program opens the pages of this look-up; a look-up without settled sections, a quick or a deep one keeps the AI's way. */
export function programReads(
  reading: PageReading | undefined,
  request: Pick<ResearchLookupRequest, "searchOnly" | "researchDepth">,
  settled: string,
  chance: () => number = Math.random
): boolean {
  if (!settled || request.searchOnly || request.researchDepth === "deep") return false;
  return reading === "program" || (reading === "half" && chance() < 0.5);
}
