/**
 * Finding past cards for a chat message (V3.3 P4.1, exact step): the authorised cards are read once into memory (the same corpus
 * the cross-map search reads), kept until something that could change them happens (a vault event, a change of what is
 * authorised), and a message is matched against them by its words. Nothing is written, no background watcher runs and no
 * database is used: the next message after a change reads the changed files again. Ranking by meaning is a separate step.
 */
import { CorpusReads, foldSearchText, loadAuthorizedCards, type CorpusCard } from "./cross-map-corpus";
import type { KnowledgeRefIO } from "./knowledge-refs";
import { BudgetExhaustedError, type AdmissionContext } from "../../core/admission";
import { MAX_CONDENSE_CALLS } from "../../core/source-gateway";

/** Cards found for one message; the same number the chat sends at most. */
export const RETRIEVAL_RESULT_LIMIT = 5;
/** Cards the exact step hands to the ranking; the chat still takes {@link RETRIEVAL_RESULT_LIMIT} of them. */
export const RETRIEVAL_CANDIDATE_LIMIT = 20;
/** Words of one message that are looked up; a pasted page must not turn into thousands of comparisons per card. */
const MAX_TOKENS = 64;
const STOP_WORDS = new Set(
  "the and for are was were with that this from you your can not but what how who why have has had about please will would could should into than then there their they them its".split(
    " "
  )
);

/** Loads one message may start: a file that changes while a load runs needs another (short) one. */
const MAX_LOADS = 5;

/**
 * The in-memory index: built on first use. A change of a file it depends on drops the result, not what was read from the other files:
 * the next use reads only the changed ones again and judges anew which maps and cards are authorised.
 */
export class KnowledgeIndex {
  private built: Promise<CorpusCard[]> | null = null;
  private controller: AbortController | null = null;
  private reads = new CorpusReads();
  /** What changed while a load is running (looked at when it ends); null while none is. */
  private during: { paths: Set<string>; isMap: boolean } | null = null;

  constructor(private readonly io: () => KnowledgeRefIO) {}

  /** The cards as the vault has them now. Rejects when the vault cannot be read, or when it kept changing while it was read. */
  async get(): Promise<CorpusCard[]> {
    for (let load = 0; load < MAX_LOADS; load++) {
      const built = this.built ?? this.start();
      const cards = await built;
      if (this.built === built) return cards;
    }
    throw new Error(`The maps kept changing while they were read (${MAX_LOADS} times)`);
  }

  /** The titles of every readable map (marked, no backup), in path order. */
  async mapTitles(): Promise<string[]> {
    await this.get();
    return this.reads.titles;
  }

  /** Drops everything that was read (and stops a read in flight). */
  invalidate(): void {
    this.controller?.abort();
    this.controller = null;
    this.built = null;
    this.during = null;
    this.reads = new CorpusReads();
  }

  /**
   * A vault file was changed, created, deleted or renamed (`paths` holds the old and the new path). The result is dropped only when the
   * file is one a card comes from (a map file, a note in a map's folder, a card note) or a map file (`isMap`: a note that just got the
   * marker); any other note cannot change what is in it. Says whether it was dropped; a change during a load is judged when it ends.
   */
  changed(paths: readonly string[], isMap: boolean): boolean {
    if (this.during) {
      for (const path of paths) this.during.paths.add(path);
      this.during.isMap ||= isMap;
      return false;
    }
    this.reads.forget(paths);
    if (!this.built || (!isMap && !this.reads.touchedBy(paths))) return false;
    this.built = null;
    return true;
  }

  private start(): Promise<CorpusCard[]> {
    const controller = new AbortController();
    this.controller = controller;
    this.during = { paths: new Set(), isMap: false };
    const ended = (): void => {
      const { during } = this;
      if (this.built !== built || !during) return;
      this.during = null;
      this.reads.forget(during.paths);
      if (during.isMap || this.reads.touchedBy(during.paths)) this.built = null;
    };
    const built: Promise<CorpusCard[]> = Promise.resolve()
      .then(() => loadAuthorizedCards(this.io(), controller.signal, this.reads))
      .then(
        cards => {
          ended();
          return cards;
        },
        (error: unknown) => {
          ended();
          if (this.built === built) this.built = null;
          throw error;
        }
      );
    this.built = built;
    return built;
  }
}

/** Gives `promise`'s result, or `fallback` at once when `signal` aborts first. */
export function raceAbort<T>(promise: Promise<T>, signal: AbortSignal, fallback: T): Promise<T> {
  if (signal.aborted) {
    // Nobody waits for it any more: a later failure is not an unhandled one.
    promise.catch(() => {});
    return Promise.resolve(fallback);
  }
  return new Promise<T>((resolve, reject) => {
    const stop = (): void => resolve(fallback);
    signal.addEventListener("abort", stop, { once: true });
    promise.then(
      value => {
        signal.removeEventListener("abort", stop);
        resolve(value);
      },
      (error: unknown) => {
        signal.removeEventListener("abort", stop);
        reject(error instanceof Error ? error : new Error(String(error)));
      }
    );
  });
}

/** The words of a message that are looked up: Latin words of three letters or more, and every pair of neighbouring Han characters. Folded, no repeats. */
export function queryTokens(message: string): string[] {
  const folded = foldSearchText(message);
  const tokens = new Set<string>();
  for (const match of folded.matchAll(/\p{Script=Latin}{3,}/gu)) if (!STOP_WORDS.has(match[0])) tokens.add(match[0]);
  for (const match of folded.matchAll(/\p{Script=Han}{2,}/gu)) {
    const run = Array.from(match[0]);
    for (let i = 0; i + 1 < run.length; i++) tokens.add(run[i] + run[i + 1]);
  }
  return [...tokens].slice(0, MAX_TOKENS);
}

/** A card is found only when at least this many different words of the message hit it. */
export const RETRIEVAL_MIN_WORDS = 2;

/**
 * The cards with the most hits: a word counts once for the title and once for the text. A card needs at least two different words
 * (a single common word is no evidence), and a word that is in more than half of all cards says nothing and is not used. Cards of the
 * map being talked to, cards in `skip` (`mapId\0nodeId`) and AI-locked cards are left out. Equal hits keep the order the corpus was read in.
 */
export function findCards(
  cards: readonly CorpusCard[],
  message: string,
  skip: { mapId: string; keys: ReadonlySet<string> },
  limit = RETRIEVAL_RESULT_LIMIT
): CorpusCard[] {
  const tokens = usefulTokens(cards, queryTokens(message));
  if (tokens.length < RETRIEVAL_MIN_WORDS) return [];
  const scored: { card: CorpusCard; score: number; order: number }[] = [];
  cards.forEach((card, order) => {
    if (card.aiLocked || card.mapId === skip.mapId || skip.keys.has(`${card.mapId}\u0000${card.nodeId}`)) return;
    let score = 0;
    let words = 0;
    for (const token of tokens) {
      const inTitle = card.foldedTitle.includes(token);
      const inBody = card.foldedBody.includes(token);
      if (inTitle) score++;
      if (inBody) score++;
      if (inTitle || inBody) words++;
    }
    if (words >= RETRIEVAL_MIN_WORDS) scored.push({ card, score, order });
  });
  return scored
    .sort((a, b) => b.score - a.score || a.order - b.order)
    .slice(0, limit)
    .map(item => item.card);
}

/** The words that are in at most half of the cards (all cards count, also the ones that will be skipped). */
function usefulTokens(cards: readonly CorpusCard[], tokens: readonly string[]): string[] {
  return tokens.filter(token => {
    let inCards = 0;
    for (const card of cards) if (card.foldedTitle.includes(token) || card.foldedBody.includes(token)) inCards++;
    return inCards * 2 <= cards.length;
  });
}

/** Characters of one found card that go to the AI (summary and the parts of the text that matched); the whole text is never sent. */
export const FOUND_CARD_CHAR_LIMIT = 800;
const EXCERPT_AROUND = 120;
const EXCERPT_PARTS = 3;

/**
 * What of a found card is sent: its summary and the places in its text where the message's words are, a little before and after
 * each, together within {@link FOUND_CARD_CHAR_LIMIT}. `cut` is true when any of the text was left out.
 */
export function excerptOf(
  summary: string,
  detail: string,
  message: string
): { summary: string; detail: string; cut: boolean } {
  const head = summary.length > 200 ? `${summary.slice(0, 200)}…` : summary;
  const room = Math.max(0, FOUND_CARD_CHAR_LIMIT - head.length);
  if (detail.length <= room) return { summary: head, detail, cut: head !== summary };
  const folded = foldSearchText(detail);
  const spots: number[] = [];
  for (const token of queryTokens(message)) {
    const at = folded.indexOf(token);
    if (at >= 0) spots.push(at);
  }
  spots.sort((a, b) => a - b);
  const windows: [number, number][] = [];
  for (const at of spots.slice(0, EXCERPT_PARTS * 3)) {
    const from = Math.max(0, at - EXCERPT_AROUND);
    const to = Math.min(detail.length, at + EXCERPT_AROUND);
    const last = windows[windows.length - 1];
    if (last && from <= last[1]) last[1] = Math.max(last[1], to);
    else if (windows.length < EXCERPT_PARTS) windows.push([from, to]);
  }
  if (!windows.length) windows.push([0, Math.min(detail.length, 240)]);
  let text = windows
    .map(([from, to]) => `${from > 0 ? "…" : ""}${detail.slice(from, to)}${to < detail.length ? "…" : ""}`)
    .join("\n");
  if (text.length > room) text = `${text.slice(0, Math.max(0, room - 1))}…`;
  return { summary: head, detail: text, cut: true };
}

/**
 * The call budget of one chat turn: {@link MAX_CONDENSE_CALLS} requests in all, of which `used` were already spent this turn (the source
 * condensing, counted at its worst case). Each reservation takes one; the one after the last is refused with `BudgetExhaustedError`.
 */
export function turnAdmission(used: number): AdmissionContext {
  let taken = used;
  return {
    reserve(): Promise<void> {
      if (taken >= MAX_CONDENSE_CALLS) return Promise.reject(new BudgetExhaustedError());
      taken++;
      return Promise.resolve();
    }
  };
}

/**
 * The cards the chat takes from `candidates` (in the order the exact step gave them). Up to `limit` candidates need no ranking and no call.
 * More: `rank` is asked once for the ids best first; the ones it leaves out follow in the exact order. A refusal (budget), a failure or a
 * stop gives the exact order and says so (`byWords`) - the user is never shown an error for it.
 */
export async function pickRanked<T>(
  candidates: readonly T[],
  keyOf: (item: T) => string,
  rank: (ids: string[]) => Promise<string[]>,
  limit = RETRIEVAL_RESULT_LIMIT
): Promise<{ cards: T[]; byWords: boolean }> {
  if (candidates.length <= limit) return { cards: [...candidates], byWords: false };
  try {
    const order = await rank(candidates.map(keyOf));
    const byKey = new Map(candidates.map(item => [keyOf(item), item]));
    const first: T[] = [];
    for (const id of new Set(order)) {
      const item = byKey.get(id);
      if (item !== undefined) first.push(item);
    }
    const rest = candidates.filter(item => !first.includes(item));
    return { cards: [...first, ...rest].slice(0, limit), byWords: false };
  } catch {
    return { cards: candidates.slice(0, limit), byWords: true };
  }
}
