/**
 * Finds a cover for many cards. Pure: every AI call, request, wait and write is a port.
 *
 * One way that finds nothing is never the end of a card (owner 2026-12-26: the only reason a cover may stay empty is that finding
 * one took too long). The ways, over and over until the card's time is up: the AI names phrases (the subject itself, a scene, a
 * symbol for the idea), the program asks Wikimedia Commons, the AI picks among what came or goes another way; a card that Commons
 * did not serve is also looked for by the AI's own web search. The AI looks at up to 20 cards in a call, and the cards left over
 * from several calls are asked about together.
 *
 * One or two cards are looked for on Commons and by the web search at the same time (owner 2026-12-31): the first picture that can be
 * used goes on the card and the other search of that card is stopped; one that finds nothing leaves the card to the other.
 *
 * With more cards Commons goes first. While it is busy nobody waits: the web search takes over, but at most WEB_MAX times in a run,
 * because each costs many tokens (owner 2026-12-31). After that a Commons that stays busy ends the run, and the user starts the next.
 */
import { imageKey } from "./image-keys";
import { mapPool } from "./map-pool";
import { COVER_ASK_CANDIDATES, type CoverAnswer, type CoverAskCard } from "./steps/cover-search/step";

/**
 * How long one card is looked for. Only time spent on it counts: never its place in the queue, a wait Commons asked for, or
 * another AI task that holds its note. Reckoned so that every way gets at least one full turn: three AI calls of about 30 s, one
 * web search of about 60 s and the requests to Commons. Of these only Commons is measured (2026-12-26: 0.4 s a request, at most
 * 0.8 s, and each of 11 phrases for concrete and abstract topics brought 3 pictures to choose from); the AI's times are not.
 */
export const COVER_CARD_MS = 180_000;
/** An AI call counts as at least this long, so that answers that come at once cannot keep a card going for hundreds of calls. */
export const COVER_ASK_FLOOR_MS = 10_000;
/** Groups of cards worked on at the same time; each runs one web search at a time (WEB_AT_ONCE). */
const GROUPS = 4;
/** With more cards than one group takes, the first group is small, so that the first covers appear soon: Commons is asked about one card a second. */
const FIRST_CARDS = 3;
/** Cards in every later group: small enough that covers keep coming while the rest is searched. */
const GROUP_CARDS = 10;
/** With this many candidates a card is searched enough (one answer of Commons holds up to 3): the AI looks before more is asked. */
const ENOUGH = 3;
const WEB_AT_ONCE = 1;
/** Web searches in one run of more than BOTH_WAYS_CARDS cards. */
// Cut: says ui.map_chat_covers_why_web_limit_0
export const WEB_MAX = 20;
/** From this many unsuccessful looks on, the web search helps too (a card Commons has nothing for gets it one look earlier). */
const WEB_FROM_LOOK = 3;
/** Up to this many cards both searches start at once; with more, the web search would cost too much for what Commons finds anyway. */
const BOTH_WAYS_CARDS = 2;
/** This many failures in a row, and a service counts as not working. */
const FAILS_MAX = 3;
const RETRY_MS = 5_000;
const LIMITED_WAIT_MS = 60_000;
const LIMITED_WAITS_MAX = 5;
/** Commons pictures of this many different cards in a row could not be downloaded: it is the connection, not the picture. */
// Cut: says ui.map_chat_covers_why_downloads
const DOWNLOAD_FAILS_MAX = 5;
/** After this long a service that did not answer is tried once more. */
const DOWN_MS = 300_000;
/** While the web cannot be searched: Commons that was only busy for this long ends the run. */
const BUSY_END_MS = 120_000;

export interface CoverCard {
  id: string;
  title: string;
  parent: string;
  summary: string;
}
export interface CoverCandidate {
  title: string;
  url: string;
  source: string;
  about: string;
  /** Author and license, as the file page gives them. */
  credit: string;
}
/** "broken": the note cannot be written. */
export type CoverOutcome = "placed" | "left" | "timeout" | "broken";
/**
 * What a write came to. "left": the card is not to be written any more (locked, gone, or it got a cover meanwhile); "stopped": the
 * run ended first.
 */
export type CoverPlaced = "placed" | "left" | "broken" | "stopped";
export type CommonsAnswer = { found: CoverCandidate[] } | { limited: true } | { down: true };
/** What the run is doing: "busy" is a wait because Commons is busy, "webBusy" the web search that goes on meanwhile. */
export type CoverStep = "words" | "commons" | "busy" | "pick" | "download" | "web" | "webBusy" | "place";
/** Why the program itself ended a run. */
export class CoverHuntStop extends Error {
  constructor(readonly why: "downloads" | "webLimit") {
    super(why);
  }
}
/** A `signal` given to a port ends that one call: the run was stopped, or the card it is for got its cover another way. */
export interface CoverHuntPorts<File> {
  ask(cards: readonly CoverAskCard[], signal: AbortSignal): Promise<Map<string, CoverAnswer>>;
  /** `ms`: how long the request itself took, without its wait in the queue. */
  commons(phrase: string, skip: (url: string) => boolean, signal: AbortSignal): Promise<CommonsAnswer & { ms: number }>;
  /** The AI's web search: only pictures whose own page names what was asked for. */
  web(words: string, signal: AbortSignal): Promise<CoverCandidate[]>;
  /** The checked picture file, or null when it cannot be used. */
  download(candidate: CoverCandidate, signal: AbortSignal): Promise<File | null>;
  /** Waits while another task holds the note. A rejection is about this one note: the others go on. */
  place(card: CoverCard, candidate: CoverCandidate, file: File): Promise<CoverPlaced>;
  settled(card: CoverCard, outcome: CoverOutcome): void;
  /** The newest step that is still going on. */
  doing?(step: CoverStep): void;
  /** A step brought its result (a retry or a refusal does not count). `searched`: cards that a search has answered for. */
  moved?(searched: number): void;
  now(): number;
  sleep(ms: number, signal: AbortSignal): Promise<void>;
  signal: AbortSignal;
}
/** `failed`: the run ended because a service did not work, not because time ran out; cards without an outcome were not looked for to the end. */
export type CoverHuntEnd = { kind: "done" } | { kind: "stopped" } | { kind: "failed"; error: unknown };

interface Work {
  card: CoverCard;
  spent: number;
  looks: number;
  webs: number;
  tried: string[];
  /** The phrase the AI thought of last, for the web search. */
  idea: string;
  candidates: CoverCandidate[];
  refused: Set<string>;
  /** Ends what is still being done for this card. */
  signal: AbortSignal;
  /** A picture was chosen: whatever comes later for this card is dropped. */
  done: boolean;
  /** Commons asked to wait, and the card goes on without it. */
  busy: boolean;
  /** The web search that runs beside Commons, until it ended. It never rejects. */
  beside: Promise<void> | null;
}

class HuntEnded extends Error {}

/** No picture serves two cards of a run. */
export async function huntCovers<File>(
  cards: readonly CoverCard[],
  ports: CoverHuntPorts<File>,
  limitMs = COVER_CARD_MS
): Promise<CoverHuntEnd> {
  const bothWays = cards.length <= BOTH_WAYS_CARDS;
  const stops = new Map<string, AbortController>();
  if (bothWays)
    for (const card of cards) {
      // Stop: nothing lost, it only ends the slower of two searches for a card that has its cover
      const stop = new AbortController();
      stops.set(card.id, stop);
      if (ports.signal.aborted) stop.abort();
      else ports.signal.addEventListener("abort", () => stop.abort(), { once: true });
    }
  const queue: Work[] = cards.map(card => ({
    card,
    spent: 0,
    looks: 0,
    webs: 0,
    tried: [],
    idea: "",
    candidates: [],
    refused: new Set(),
    signal: stops.get(card.id)?.signal ?? ports.signal,
    done: false,
    busy: false,
    beside: null
  }));
  const works = bothWays ? [...queue] : [];
  const used = new Set<string>();
  const fails = { ask: 0, commons: 0, web: 0, place: 0 };
  let commonsAgainAt = 0;
  let webAgainAt = 0;
  let webError: unknown;
  /** A card ran out of time while the web search did not work (its last try failed): that is not "nothing fits", and the run ends by saying so. */
  let short = false;
  let limitedWaits = 0;
  let askFailedAt = 0;
  let webs = 0;
  const webFull = (): boolean => !bothWays && webs >= WEB_MAX;
  /** The web searches going on, with the download of what they found. */
  const searching = new Set<Promise<boolean>>();
  /** Until when Commons is left alone because it was busy (not because it did not answer). */
  let busyUntil = 0;
  /** Since when every answer was "busy" while the web could not be searched; the groups wait at the same time, so time counts, not waits. */
  let busySince: number | null = null;
  let busyToEnd = false;
  /** The run is about to end: nothing new is started. */
  let closing = false;
  const undownloaded = new Set<string>();
  const searched = new Set<string>();
  let failure: { error: unknown } | null = null;
  const placing: Promise<void>[] = [];

  const steps: { step: CoverStep }[] = [];
  const during = async <T>(step: CoverStep, run: () => Promise<T>): Promise<T> => {
    const now = { step };
    steps.push(now);
    ports.doing?.(step);
    try {
      return await run();
    } finally {
      steps.splice(steps.indexOf(now), 1);
      const last = steps.at(-1);
      if (last) ports.doing?.(last.step);
    }
  };
  const moved = (work?: Work): void => {
    if (work) searched.add(work.card.id);
    ports.moved?.(searched.size);
  };

  const going = (): void => {
    if (ports.signal.aborted || failure) throw new HuntEnded();
  };
  const fail = (error: unknown): never => {
    failure ??= { error };
    throw new HuntEnded();
  };
  /** What the web searches that still go on find is put on its card first. Never called from inside one of them. */
  const searchesEnd = async (): Promise<void> => {
    while (searching.size) await Promise.allSettled(searching);
    going();
  };
  const end = async (error: unknown): Promise<never> => {
    closing = true;
    await searchesEnd();
    return fail(error);
  };
  /** A failure ends the run for every card, so it waits for the searches beside Commons: each may still bring its card a cover. */
  const besides = async (): Promise<void> => {
    for (const work of works) await work.beside;
    going();
  };
  const timed = async <T>(work: Work, run: () => Promise<T>): Promise<T> => {
    const start = ports.now();
    try {
      return await run();
    } finally {
      work.spent += ports.now() - start;
    }
  };
  const ask = async (group: readonly Work[]): Promise<Map<string, CoverAnswer>> => {
    // Cards that are looked for both ways come one at a time, so the call can end with its card.
    const signal = group.length === 1 && group[0] ? group[0].signal : ports.signal;
    for (;;) {
      going();
      if (group.every(work => work.done)) return new Map();
      const start = ports.now();
      try {
        const answers = await during(group.some(work => work.candidates.length) ? "pick" : "words", () =>
          ports.ask(
            group.map(work => ({
              ...work.card,
              tried: work.tried,
              candidates: work.candidates.map(({ title, about }) => ({ title, about }))
            })),
            signal
          )
        );
        moved();
        fails.ask = 0;
        const took = Math.max(ports.now() - start, COVER_ASK_FLOOR_MS);
        for (const work of group) work.spent += took;
        return answers;
      } catch (error) {
        going();
        if (group.every(work => work.done)) return new Map();
        // Calls of several groups that fail together are one failure, not several in a row.
        if (start >= askFailedAt) {
          fails.ask++;
          askFailedAt = ports.now();
        }
        if (fails.ask >= FAILS_MAX) {
          await besides();
          if (group.every(work => work.done)) return new Map();
          await end(error);
        }
        await ports.sleep(RETRY_MS * fails.ask, signal);
      }
    }
  };
  /** True when the card has its cover, from `picks` or from its other search. Takes the first of `picks` that downloads. The write goes on by itself: a note held by another task must not hold up the rest. */
  const take = async (work: Work, picks: readonly CoverCandidate[], fromCommons = false): Promise<boolean> => {
    let lost = false;
    for (const candidate of picks) {
      going();
      if (work.done) return true;
      const key = imageKey(candidate.url);
      work.refused.add(key);
      if (used.has(key)) continue;
      used.add(key);
      const file = await during("download", () => timed(work, () => ports.download(candidate, work.signal))).catch(
        () => null
      );
      going();
      if (!file || work.done) {
        used.delete(key);
        lost ||= !file && !work.done;
        continue;
      }
      undownloaded.clear();
      moved();
      work.done = true;
      stops.get(work.card.id)?.abort();
      placing.push(
        during("place", () => ports.place(work.card, candidate, file)).then(
          outcome => {
            fails.place = 0;
            if (outcome === "placed") moved();
            if (outcome !== "stopped") ports.settled(work.card, outcome);
          },
          (error: unknown) => {
            // One note that cannot be written is its own matter; several in a row are the disk's.
            if (++fails.place >= FAILS_MAX) failure ??= { error };
            ports.settled(work.card, "broken");
          }
        )
      );
      return true;
    }
    if (lost && fromCommons && !work.done) {
      undownloaded.add(work.card.id);
      if (undownloaded.size >= DOWNLOAD_FAILS_MAX) await end(new CoverHuntStop("downloads"));
    }
    return work.done;
  };
  const webDown = (): boolean => webFull() || (fails.web >= FAILS_MAX && ports.now() < webAgainAt);
  /** Many cards and no web search to go on with: a Commons that is only busy is waited for, also when it was left alone before. */
  const onlyCommons = (): boolean => !bothWays && webDown();
  const commonsDown = (): boolean =>
    busyToEnd ||
    (fails.commons >= FAILS_MAX && ports.now() < commonsAgainAt) ||
    (ports.now() < busyUntil && !onlyCommons());
  const timeUp = (work: Work): boolean => {
    if (work.spent < limitMs) return false;
    // With the web searches used up a failed last one says nothing about this card.
    if (fails.web && !webFull()) short = true;
    else ports.settled(work.card, "timeout");
    return true;
  };
  /** The card is finished: it has its cover, or its time is up and the search beside it brought nothing either. */
  const over = async (work: Work): Promise<boolean> => {
    if (work.spent >= limitMs) await work.beside;
    return work.done || timeUp(work);
  };
  const searchCommons = async (work: Work, phrases: readonly string[]): Promise<void> => {
    work.idea = phrases.at(-1) ?? work.idea;
    work.busy = false;
    const skip = (url: string): boolean => used.has(imageKey(url)) || work.refused.has(imageKey(url));
    for (const phrase of phrases) {
      for (;;) {
        if (work.done || commonsDown() || work.candidates.length >= ENOUGH) return;
        going();
        const answer = await during("commons", () => ports.commons(phrase, skip, work.signal)).catch(
          (error: unknown) => {
            if (work.done) return null;
            throw error;
          }
        );
        going();
        if (!answer || work.done) return;
        work.spent += answer.ms;
        if ("limited" in answer) {
          if (onlyCommons()) {
            busySince ??= ports.now();
            if (ports.now() - busySince >= BUSY_END_MS) {
              busyToEnd = true;
              return;
            }
            await during("busy", () => ports.sleep(LIMITED_WAIT_MS, work.signal));
            continue;
          }
          busySince = null;
          if (++limitedWaits > LIMITED_WAITS_MAX) {
            limitedWaits = LIMITED_WAITS_MAX - 1;
            busyUntil = ports.now() + DOWN_MS;
            return;
          }
          if (!webDown()) {
            // No empty wait while the web search can go on looking for this card.
            work.busy = true;
            return;
          }
          await during("busy", () => ports.sleep(LIMITED_WAIT_MS, work.signal));
          continue;
        }
        if ("down" in answer) {
          if (++fails.commons >= FAILS_MAX) commonsAgainAt = ports.now() + DOWN_MS;
        } else {
          fails.commons = 0;
          // Its search is often busy for a moment (2 of 3 tries on 2026-12-26): only waits in a row count.
          limitedWaits = 0;
          busyUntil = 0;
          busySince = null;
          busyToEnd = false;
          work.tried.push(phrase);
          moved(work);
          const have = new Set(work.candidates.map(item => item.url));
          work.candidates.push(...answer.found.filter(item => !have.has(item.url)));
          work.candidates.splice(COVER_ASK_CANDIDATES);
        }
        break;
      }
    }
  };
  /** Neither service answers: nothing is left to look with, unless one came back while the last searches ended. */
  const nothingLeft = async (work: Work): Promise<void> => {
    if (!commonsDown() || !webDown()) return;
    await besides();
    await searchesEnd();
    if (!work.done && commonsDown() && webDown()) fail(webFull() ? new CoverHuntStop("webLimit") : webError);
  };
  const searchWeb = async (work: Work): Promise<boolean> => {
    const beside = !work.looks;
    if (closing) return false;
    if (webDown()) {
      if (!beside) await nothingLeft(work);
      return work.done;
    }
    going();
    // The card's own words first; after that what the AI thought of last (the way to a picture of an abstract idea).
    const own = [work.card.parent, work.card.title].filter(Boolean).join(" ");
    const words = work.webs++ % 2 ? work.idea || own : own;
    webs++;
    const run = webSearch(work, words, beside);
    searching.add(run);
    try {
      if (await run) return true;
    } finally {
      searching.delete(run);
    }
    if (!beside) await nothingLeft(work);
    return work.done;
  };
  const webSearch = async (work: Work, words: string, beside: boolean): Promise<boolean> => {
    let found: CoverCandidate[];
    try {
      // Only a search that worked is time spent on the card.
      const start = ports.now();
      found = await during(limitedWaits || commonsDown() ? "webBusy" : "web", () => ports.web(words, work.signal));
      // The one that runs beside Commons shares its time with that search, which is counted there.
      if (!beside) work.spent += ports.now() - start;
      fails.web = 0;
      if (!webFull()) {
        // There is a way to go on with again: how long Commons was busy counts anew.
        busySince = null;
        busyToEnd = false;
      }
      moved(work);
    } catch (error) {
      going();
      if (work.done) return true;
      webError = error;
      if (++fails.web >= FAILS_MAX) webAgainAt = ports.now() + DOWN_MS;
      return work.done;
    }
    return take(
      work,
      found.filter(item => !work.refused.has(imageKey(item.url)))
    );
  };

  /** One look at a group: what the AI says about each card's candidates, then the next search for the ones still without a cover. */
  const look = async (group: readonly Work[]): Promise<void> => {
    if (bothWays)
      for (const work of group)
        // The run's end (HuntEnded) is seen by the search that waits for this one.
        if (!work.looks)
          work.beside = searchWeb(work).then(
            () => void (work.beside = null),
            () => void (work.beside = null)
          );
    const answers = await ask(group);
    const open: Work[] = [];
    for (const work of group) {
      if (work.done) continue;
      const answer = answers.get(work.card.id) ?? { pick: [], search: [] };
      const offered = work.candidates;
      work.candidates = [];
      work.looks++;
      if (
        await take(
          work,
          answer.pick.flatMap(index => offered[index] ?? []),
          true
        )
      )
        continue;
      for (const item of offered) work.refused.add(imageKey(item.url));
      if (await over(work)) continue;
      open.push(work);
      const tried = new Set(work.tried.map(item => item.toLowerCase()));
      const fresh = answer.search.filter(item => !tried.has(item.toLowerCase()));
      await searchCommons(work, fresh);
    }
    const left = await mapPool(open, WEB_AT_ONCE, async work => {
      const turn = work.candidates.length ? work.looks >= WEB_FROM_LOOK : work.looks >= WEB_FROM_LOOK - 1;
      const needed = turn || ((commonsDown() || work.busy) && !work.candidates.length);
      if (work.done) return null;
      // The AI looks at what Commons brought while the search beside it goes on; another web search waits for that one.
      if (!needed || (work.beside && work.candidates.length)) return work;
      await work.beside;
      return work.done || (await searchWeb(work)) ? null : work;
    });
    // Cards with something to choose from go first, so that covers appear from the start and not after the last card was searched.
    const ready: Work[] = [];
    for (const work of left) {
      if (!work || work.done) continue;
      if (work.candidates.length) ready.push(work);
      else if (!(await over(work))) queue.push(work);
    }
    queue.unshift(...ready);
  };
  let first = cards.length > GROUP_CARDS;
  const groups = async (): Promise<void> => {
    try {
      while (queue.length && !closing) {
        going();
        const size = bothWays ? 1 : first ? FIRST_CARDS : GROUP_CARDS;
        first = false;
        await look(queue.splice(0, size));
      }
    } catch (error) {
      if (!(error instanceof HuntEnded)) failure ??= { error };
    }
  };
  await Promise.all(Array.from({ length: GROUPS }, groups));
  for (const stop of stops.values()) stop.abort();
  await Promise.all(placing);
  // `failure` is set inside the closures above, which the compiler does not follow.
  const ended = (failure as { error: unknown } | null) ?? (short ? { error: webError } : null);
  if (ports.signal.aborted) return { kind: "stopped" };
  return ended ? { kind: "failed", error: ended.error } : { kind: "done" };
}
