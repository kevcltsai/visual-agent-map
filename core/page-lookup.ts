import type { ResearchObserver } from "../ai/research-observer";
import type { CodexWebSearchEvent } from "../ai/runtime/codex-app-server";
import {
  allowedUrl,
  fetchableSearches,
  openedUrlsFromEvents,
  searchedUrlsFromEvents,
  type FetchPage
} from "./argument-map/source-proof";
import { pageSentence } from "./source-quotes";
import {
  joinLookupReplies,
  lookupGroups,
  MAX_LOOKUP_GROUPS,
  runLookupGroups,
  shareObserver
} from "./steps/research-lookup/groups";
import type { LookupFact, LookupMedia, LookupReply, ResearchLookupRequest } from "./steps/research-lookup/step";
import { namedNote, withoutGluedText } from "./steps/research-pages/named";
import {
  cardPages,
  cardSearches,
  NAMED_PAGES,
  namedPageTokens,
  pageStart,
  sectionLines,
  type FindReply,
  type PagesReply,
  type ProposedPage,
  type ReadPagesRequest,
  type SectionsRequest
} from "./steps/research-pages/step";
import { readPage } from "./steps/research-proof/sources";
import { youtubeVideoId } from "./video-embeds";
import { webUrlKey } from "./web-sources";

/**
 * A card's look-up in which the program opens the pages. The AI searches once for the whole card, a set number of times, and names the
 * pages worth reading; the program opens them, drops what cannot be opened, takes a spare instead, and cleans them to plain text; calls
 * without the web then read them, up to three sections' shares at the same time. The pages the user named are opened first and always
 * read, whatever the search finds. The AI no longer goes round and round with everything found so far in front of it, and no second
 * model reads raw pages.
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
  /** The AI opens the pages the user named that the program could not. */
  openNamed(
    request: SectionsRequest,
    signal: AbortSignal | undefined,
    observer?: ResearchObserver
  ): Promise<FoundReply>;
  /** The look-up in which the AI opens pages itself: takes over what the program could not find. */
  ask(request: SectionsRequest, signal: AbortSignal | undefined, observer?: ResearchObserver): Promise<FoundReply>;
  open: PageOpener;
  /** True when the video exists and can be played. */
  playable(id: string, signal: AbortSignal | undefined): Promise<boolean>;
}

export interface OpenedPage {
  title?: string;
  text: string;
  images: { url: string; alt: string }[];
}
/** The page of one address, or null when it cannot be read. */
export type PageOpener = (url: string, signal: AbortSignal | undefined) => Promise<OpenedPage | null>;

/** The most pictures of one page the reader may choose from. */
const PAGE_IMAGES = 12;

/** The title a page gives itself; empty when it has none. */
const pageTitle = (html: string): string =>
  (/<title\b[^>]*>([^<]*)/i.exec(html)?.[1] ?? "")
    .replace(/&amp;/g, "&")
    .replace(/&#?\w+;/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 160);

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
      let title = "";
      page = readPage(url, {
        fetch: fetch(signal),
        signal,
        parseHtml: html => {
          images = pageImages(html, url);
          title = pageTitle(html);
          return parseHtml(html);
        }
      }).then(
        text => (text ? { text, images, title } : null),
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

/**
 * Up to `count` pages of `left` to open next, taken out of it: each time the best one for the section that has the fewest so far, so a
 * section whose page could not be opened gets its spare before another gets a second page. Once every section has one, the pages picked
 * for the other side of a dispute come before second pages. `have`: the pages each section has already.
 */
export function nextPages(left: ProposedPage[], have: readonly number[], count: number): ProposedPage[] {
  const has = [...have];
  const next: ProposedPage[] = [];
  while (next.length < count && left.length) {
    const order = has.map((_, at) => at + 1).sort((a, b) => has[a - 1] - has[b - 1] || a - b);
    const section = order.find(at => left.some(page => page.sections.includes(at)));
    const best = left.find(it => section === undefined || it.sections.includes(section)) as ProposedPage;
    const page = (section !== undefined && !has[section - 1] ? undefined : left.find(it => it.otherSide)) ?? best;
    left.splice(left.indexOf(page), 1);
    next.push(page);
    for (const at of page.sections) has[at - 1]++;
  }
  return next;
}

type ReadPage = ProposedPage & OpenedPage;

/** Opens pages until `want` were read or none is left. */
async function openPages(
  pages: readonly ProposedPage[],
  sections: number,
  want: number,
  open: PageOpener,
  signal: AbortSignal | undefined
): Promise<ReadPage[]> {
  const left = [...pages];
  const read: ReadPage[] = [];
  while (read.length < want && left.length) {
    const have = Array.from({ length: sections }, (_, at) => read.filter(it => it.sections.includes(at + 1)).length);
    const batch = nextPages(left, have, want - read.length);
    const opened = await Promise.all(batch.map(async page => ({ page, opened: await open(page.url, signal) })));
    signal?.throwIfAborted();
    for (const it of opened) if (it.opened) read.push({ ...it.page, ...it.opened, title: it.page.title });
  }
  return read;
}

/** Only searching and reading are shown while the pages are found: the answer is not being written yet. */
const finding = (observer: ResearchObserver | undefined): ResearchObserver | undefined =>
  observer && {
    ...observer,
    onStage: (id, stage, query) => observer.onStage?.(id, stage === "writing" ? "reading" : stage, query)
  };

/** A page the user named: `url` is the one that was read, `retry` the addresses the AI is to open because the program could not. */
type NamedPage = { url: string; opened: OpenedPage | null; retry: string[] };

/** One call of those that run at the same time once the pages are open. */
type Share = (signal: AbortSignal, observer: ResearchObserver | undefined) => Promise<FoundReply>;

/** The look-up of a card's settled sections; the sections that end without a fact are looked up once more by an AI that opens pages itself. */
export async function lookUpPages(
  request: SectionsRequest,
  ports: PageLookupPorts,
  signal: AbortSignal | undefined,
  observer?: ResearchObserver
): Promise<FoundReply> {
  const sections = sectionLines(request.settled);
  const every = sections.map((_, at) => at + 1);
  const only = (wanted: readonly number[]): string =>
    request.settled
      .split("\n")
      .filter(line => !line.startsWith("- ") || wanted.some(at => sections[at - 1] === line))
      .join("\n");
  // The calls follow each other, the card shows one attempt.
  const card = observer && shareObserver(observer, 1)(0);
  const named = (request.named ?? []).slice(0, NAMED_PAGES);
  const isVideo = (url: string): boolean => youtubeVideoId(url) !== null;
  const openingNamed = Promise.all(
    named.map(async (asked): Promise<NamedPage> => {
      const page = await ports.open(asked, signal);
      if (page) return { url: asked, opened: page, retry: [] };
      const cut = withoutGluedText(asked);
      const opened = cut ? await ports.open(cut, signal) : null;
      // The address may be right as it stands, so the AI tries it too, and the reader hears which page was read.
      return cut && opened
        ? { url: cut, opened, retry: [asked] }
        : { url: asked, opened: null, retry: cut ? [asked, cut] : [asked] };
    })
  );
  const found = await ports.find(
    { ...request, named, searches: cardSearches(sections.length, !!request.videos) },
    signal,
    finding(card)
  );
  // Only an address the search itself returned: one the model made up, or a page's text slipped in, is never requested.
  const searched = new Map<string, string>();
  for (const url of searchedUrlsFromEvents(fetchableSearches(found.events)))
    if (!searched.has(webUrlKey(url))) searched.set(webUrlKey(url), url);
  const taken = new Set(named.flatMap(url => [url, withoutGluedText(url) ?? url]).map(webUrlKey));
  const real = <Item extends { url: string }>(items: readonly Item[]): Item[] =>
    items.flatMap(item => {
      const url = searched.get(webUrlKey(item.url));
      return url ? [{ ...item, url }] : [];
    });
  const proposed = real(found.reply.pages).flatMap((page): ProposedPage[] => {
    const key = webUrlKey(page.url);
    if (!page.url.startsWith("https://") || !allowedUrl(page.url) || isVideo(page.url) || taken.has(key)) return [];
    taken.add(key);
    const at = every.filter(section => page.sections.includes(section));
    return [{ ...page, sections: at.length ? at : every }];
  });
  card?.onStage?.("", "reading");
  const [namedPages, playable] = await Promise.all([
    openingNamed,
    request.videos
      ? Promise.all(
          real(found.reply.videos)
            .filter(video => isVideo(video.url))
            .slice(0, 2)
            .map(async video => ((await ports.playable(youtubeVideoId(video.url) as string, signal)) ? [video] : []))
        ).then(videos => videos.flat())
      : []
  ]);
  const own = namedPages.flatMap(({ url, opened }): ReadPage[] =>
    opened ? [{ ...opened, url, title: opened.title || new URL(url).hostname, sections: every }] : []
  );
  signal?.throwIfAborted();
  const unopened = namedPages.flatMap(it => it.retry);
  const otherSides = Math.min(2, proposed.filter(page => page.otherSide).length);
  const pages = await openPages(
    proposed,
    sections.length,
    Math.max(sections.length + otherSides, cardPages(sections.length) - own.length),
    ports.open,
    signal
  );
  signal?.throwIfAborted();
  for (const { url } of [...own, ...pages]) card?.onSource?.("", { kind: "page", url });
  const events = [
    ...found.events,
    ...[...own, ...pages].map(page => completed(page.url)),
    ...playable.map(it => completed(it.url))
  ];
  const videos: LookupMedia[] = playable.map(({ url, title }) => ({ kind: "video", title, url, sourceUrl: url }));

  const answered = new Set<number>();
  /** What each share did not find, with its sections. */
  const gaps: { at: readonly number[]; notFound: string[] }[] = [];
  const cutShort = new Set<string>();
  const openNamed: Share = async (stop, eye) => {
    const nothing: FoundReply = { reply: { facts: [], media: [], notFound: [] }, events: [] };
    try {
      const { reply, events } = await ports.openNamed({ ...request, named: unopened }, stop, eye);
      const asked = new Set(unopened.map(webUrlKey));
      // Only from a page that was really opened: a fact from a search or from memory would hide that the page was not read.
      const read = new Set(openedUrlsFromEvents(events).map(webUrlKey));
      const facts = reply.facts.filter(({ url }) => asked.has(webUrlKey(url)) && read.has(webUrlKey(url)));
      return { reply: { ...nothing.reply, facts }, events };
    } catch (error) {
      // The note does not hang on these pages: it says that they were not read.
      if (stop.aborted) throw error;
      return nothing;
    }
  };
  /** One call that reads `given` for the sections `at`. */
  const reading =
    (given: readonly ReadPage[], at: readonly number[], pictures: boolean, tokens?: number): Share =>
    async (stop, eye) => {
      const { reply } = await ports.read(
        {
          ...request,
          settled: only(at),
          pictures: !!request.pictures && pictures,
          given: given.map((page, index) => {
            const start = pageStart(page.text, tokens);
            if (start.cut) cutShort.add(webUrlKey(page.url));
            return {
              id: `P${index + 1}`,
              title: page.title,
              ...start,
              images: page.images.map(({ alt }, image) => ({ id: `P${index + 1}-${image + 1}`, alt }))
            };
          })
        },
        stop,
        eye
      );
      const pageOf = (id: string): ReadPage | undefined => given.find((_, index) => id === `P${index + 1}`);
      const facts = reply.facts.flatMap(({ section, page: id, quote, ...fact }): LookupFact[] => {
        const page = pageOf(id);
        if (!page) return [];
        if (at[section - 1]) answered.add(at[section - 1]);
        const { url, title, text } = page;
        return [{ ...fact, url, title, opened: true, quote: pageSentence(text, quote) ? quote : "" }];
      });
      const media = reply.pictures.flatMap(({ image, title }): LookupMedia[] => {
        const page = pageOf(image.split("-")[0]);
        const picture = page?.images[Number(image.split("-")[1]) - 1];
        return page && picture ? [{ kind: "picture", title, url: picture.url, sourceUrl: page.url }] : [];
      });
      // What the named pages lack is no gap of the note: the other pages are there for it.
      if (given !== own) gaps.push({ at, notFound: reply.notFound });
      return { reply: { facts, media, notFound: [] }, events: [] };
    };

  let result: FoundReply;
  if (!own.length && !pages.length) {
    // Nothing the program can open: the AI opens the named pages, then the whole card goes the AI's own way.
    const mine = unopened.length
      ? [await runLookupGroups([openNamed], (it, stop, eye) => it(stop, eye), signal, card)]
      : [];
    const all = await ports.ask({ ...request, ...(videos.length ? { videos: false } : {}) }, signal, card);
    const parts = [...mine, { reply: { facts: [], media: videos, notFound: [] }, events: [] }, all];
    result = { reply: joinLookupReplies(parts.map(part => part.reply)), events: parts.flatMap(part => part.events) };
  } else {
    const shares: Share[] = [];
    if (own.length) shares.push(reading(own, every, true, namedPageTokens(own.length)));
    if (unopened.length) shares.push(openNamed);
    // Each call is a process on the user's computer: with these the card keeps to the same number.
    for (const group of lookupGroups(request.settled, MAX_LOOKUP_GROUPS - shares.length)) {
      const lines = sectionLines(group.settled);
      const at = every.filter(section => lines.includes(sections[section - 1]));
      const given = pages.filter(page => page.sections.some(section => at.includes(section)));
      if (given.length) shares.push(reading(given, at, group.media));
    }
    result = await runLookupGroups(shares, (share, stop, eye) => share(stop, eye), signal, card);
    result.reply.media.push(...videos);
    // A share that found nothing for any of its sections: they are looked up again, and only that look-up's gaps count.
    for (const { at, notFound } of gaps)
      if (at.some(section => answered.has(section))) result.reply.notFound.push(...notFound);
    const missing = every.filter(at => !answered.has(at));
    if (missing.length) {
      const names = (at: number): string => sections[at - 1].slice(2).split(" | ")[0];
      const again = await ports.ask(
        {
          ...request,
          settled: only(missing),
          others: every.filter(at => answered.has(at)).map(names),
          pages: Math.min(cardPages(sections.length), missing.length * 2),
          searches: cardSearches(missing.length, false),
          pictures: false,
          videos: false
        },
        signal,
        card
      );
      result = {
        reply: joinLookupReplies([result.reply, again.reply]),
        events: [...result.events, ...again.events]
      };
    }
  }
  const all = [...events, ...result.events];
  const opened = new Set(openedUrlsFromEvents(all).map(webUrlKey));
  const { facts, media } = result.reply;
  // Which pages were opened comes from the events, never from what the model says about itself.
  const used = new Set(
    [...facts.map(fact => fact.url), ...media.map(it => it.sourceUrl)].map(webUrlKey).filter(key => opened.has(key))
  );
  const language = request.contentLanguage ?? request.language;
  const notes = (request.named ?? []).flatMap((asked, at) => {
    const itself = webUrlKey(asked);
    if (used.has(itself)) return [];
    if (at >= NAMED_PAGES) return opened.has(itself) ? [] : [namedNote("over", asked, language)];
    const { url, opened: read, retry } = namedPages[at];
    const key = webUrlKey(url);
    const tried = retry.map(webUrlKey);
    if (!tried.length) return used.has(key) ? [] : [namedNote(cutShort.has(key) ? "part" : "empty", asked, language)];
    // Only the address without the text behind it was read: it may be another page than the one meant.
    if (read || tried.some(it => used.has(it))) return [namedNote("parent", asked, language)];
    // An address that only sends on counts as opened too, so without a fact nobody knows whether the AI saw the page.
    return [namedNote(tried.some(it => opened.has(it)) ? "asked" : "unopened", asked, language)];
  });
  return { reply: { ...result.reply, notFound: [...notes, ...result.reply.notFound] }, events: all };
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
