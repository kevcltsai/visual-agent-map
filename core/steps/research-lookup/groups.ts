import type { ResearchObserver, ResearchSource, SteerSender } from "../../../ai/research-observer";
import type { LookupReply, ResearchLookupRequest } from "./step";

/** The look-ups one card runs at the same time, at most. Each is a process of its own on the user's computer. */
export const MAX_LOOKUP_GROUPS = 3;
/** The pages one card may open in all; groups share them. */
export const LOOKUP_PAGES = 15;

/** One look-up's share of the settled sections. */
export interface LookupGroup {
  /** The question and this share's sections, as `outlineText` writes them. */
  settled: string;
  /** The names of the sections the other look-ups take. */
  others: string[];
  /** This share holds the first section that needs a picture (the first share when none does): only it is asked for pictures and videos. */
  media: boolean;
}

/** The settled sections (`outlineText`) shared out in their order, as evenly as they go, in at most `most` groups; one group when there is only one section. */
export function lookupGroups(settled: string, most = MAX_LOOKUP_GROUPS): LookupGroup[] {
  const lines = settled.split("\n");
  const sections = lines.filter(line => line.startsWith("- "));
  const count = Math.min(most, sections.length);
  if (count < 2) return [{ settled, others: [], media: true }];
  const head = lines.filter(line => !line.startsWith("- "));
  const parts = Array.from({ length: count }, (_, i) =>
    sections.slice(Math.ceil((i * sections.length) / count), Math.ceil(((i + 1) * sections.length) / count))
  );
  const media = Math.max(
    0,
    parts.findIndex(part => part.some(line => line.split(" | ")[1] === "figure"))
  );
  return parts.map((part, i) => ({
    settled: [...head, ...part].join("\n"),
    others: sections.filter(line => !part.includes(line)).map(line => line.slice(2).split(" | ")[0]),
    media: i === media
  }));
}

/** The replies of one card's look-ups as one, in the order of the sections; the same fact from the same page counts once. */
export function joinLookupReplies(replies: readonly LookupReply[]): LookupReply {
  const once = <Item>(items: Item[], key: (item: Item) => string): Item[] => [
    ...new Map(items.map(item => [key(item), item])).values()
  ];
  return {
    facts: once(
      replies.flatMap(reply => reply.facts),
      item => JSON.stringify([item.fact, item.value, item.url])
    ),
    media: once(
      replies.flatMap(reply => reply.media),
      item => item.url
    ),
    notFound: once(
      replies.flatMap(reply => reply.notFound),
      item => item
    )
  };
}

/**
 * One observer for look-ups that run at the same time: the card shows them as a single attempt. Its searches and pages are
 * those of all; "writing" only once every look-up writes; an addition of the user goes to each that still runs; the slow notice
 * stays until no look-up is waiting, and its re-send replaces the waiting ones only.
 */
export function shareObserver(observer: ResearchObserver, count: number): (index: number) => ResearchObserver {
  let id = "";
  const writing = new Set<number>();
  const slow = new Map<number, (() => void) | undefined>();
  const steers = new Map<number, SteerSender>();
  const showSlow = (): void =>
    observer.onSlow?.(
      id,
      slow.size > 0,
      slow.size ? () => [...slow.values()].forEach(resend => resend?.()) : undefined
    );
  return index => ({
    onAttempt: attemptId => {
      writing.delete(index);
      // Sent again: it waits no longer.
      if (slow.delete(index)) showSlow();
      if (id) return;
      id = attemptId;
      observer.onAttempt?.(id, 1);
    },
    onStage: (_, stage, query) => {
      if (stage === "writing") writing.add(index);
      else writing.delete(index);
      if (stage === "writing" && writing.size < count) return;
      observer.onStage?.(id, stage, query);
    },
    ...(observer.onSource
      ? { onSource: (_: string, source: ResearchSource): void => observer.onSource?.(id, source) }
      : {}),
    ...(observer.onSlow
      ? {
          onSlow: (_: string, waiting: boolean, resend?: () => void): void => {
            if (waiting) slow.set(index, resend);
            else slow.delete(index);
            showSlow();
          }
        }
      : {}),
    ...(observer.onSteer
      ? {
          onSteer: (_: string, steer: SteerSender): void => {
            steers.set(index, steer);
            observer.onSteer?.(id, async text => {
              const sent = await Promise.allSettled([...steers.values()].map(send => send(text)));
              const refused = sent.find(result => result.status === "rejected");
              if (refused && sent.every(result => result.status === "rejected")) throw refused.reason;
            });
          }
        }
      : {}),
    ...(observer.onStreamMode
      ? {
          onStreamMode: (_: string, mode: "stream-json" | "json" | "json-fallback"): void =>
            observer.onStreamMode?.(id, mode)
        }
      : {})
  });
}

/**
 * Runs `look` for every group (or other share of the work) at the same time and joins what they found; one that fails ends the others,
 * because the writer needs every section. The card shows them as one attempt.
 */
export async function runLookupGroups<Event, Group = LookupGroup>(
  groups: readonly Group[],
  look: (
    group: Group,
    signal: AbortSignal,
    observer: ResearchObserver | undefined
  ) => Promise<{ reply: LookupReply; events: Event[] }>,
  signal: AbortSignal | undefined,
  observer: ResearchObserver | undefined
): Promise<{ reply: LookupReply; events: Event[] }> {
  const own = new AbortController();
  const stop = (): void => own.abort();
  signal?.addEventListener("abort", stop, { once: true });
  const share = observer && shareObserver(observer, groups.length);
  const all = groups.map((group, at) => look(group, own.signal, share?.(at)));
  try {
    const parts = await Promise.all(all);
    return { reply: joinLookupReplies(parts.map(part => part.reply)), events: parts.flatMap(part => part.events) };
  } catch (error) {
    stop();
    await Promise.allSettled(all);
    throw error;
  } finally {
    signal?.removeEventListener("abort", stop);
  }
}

/** The look-up in which the AI searches and opens pages itself: settled sections are shared out, and searches and pages with them. */
export function askInGroups<Event>(
  request: ResearchLookupRequest,
  ask: (
    part: ResearchLookupRequest,
    signal: AbortSignal | undefined,
    observer: ResearchObserver | undefined
  ) => Promise<{ reply: LookupReply; events: Event[] }>,
  signal: AbortSignal | undefined,
  observer: ResearchObserver | undefined
): Promise<{ reply: LookupReply; events: Event[] }> {
  // A deep research decides by itself how far it goes, so it stays one look-up.
  const groups = request.settled && request.researchDepth !== "deep" ? lookupGroups(request.settled) : [];
  if (groups.length < 2) return ask(request, signal, observer);
  const share = (total: number): number => Math.ceil(total / groups.length);
  const look = ({ media, others, settled }: LookupGroup, stop: AbortSignal, watch: ResearchObserver | undefined) =>
    ask(
      {
        ...request,
        settled,
        others: [...(request.others ?? []), ...others],
        pages: share(request.pages ?? LOOKUP_PAGES),
        ...(request.searches ? { searches: share(request.searches) } : {}),
        ...(media ? {} : { pictures: false, videos: false })
      },
      stop,
      watch
    );
  return runLookupGroups(groups, look, signal, observer);
}
