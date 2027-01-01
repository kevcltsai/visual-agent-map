/**
 * The run of 全部校對: the families of the picked trees, wave by wave, one proofread per family. Everything outside (notes, AI calls,
 * backups, the `aligned-to` field) comes in through `TreeProofPorts`.
 */
import { retryOverloaded } from "../../core/overload-retry";
import { OVER_BUDGET_MESSAGE, isBookStepError } from "../../core/steps/book-pipeline/base";
import type { NoteText } from "../../core/steps/research-proof/step";
import type { TreeFound, TreeKind, TreeProofReply, TreeProofRequest } from "../../core/steps/tree-proof/step";
import { goneNumbers, maybeOld, numbersIn } from "../../core/old-numbers";
import { cardCiter, proofJudge, type FamilyState, type JudgeFamily } from "../../core/steps/tree-proof/judge";
import { oldPreview, withCardNotes } from "../../core/steps/tree-proof/guards";
import {
  alignmentOf,
  behindCards,
  changedCards,
  families,
  ownEntry,
  topCards,
  withCardsAbove,
  type Family,
  type TreeCard
} from "./tree-changes";

/** The most families asked at the same time. */
export const PROOF_WAVE_LIMIT = 12;

/** A note as it is on disk now. */
export interface ProofRead extends NoteText {
  researched: boolean;
  locked: boolean;
  /** An AI card: read as a basis, never written. */
  /** Whether the Detail is as the AI last wrote it or the user changed it since; absent: not known (an older note). */
  detailBy?: "ai" | "user";
  /** The same of the Summary. */
  summaryBy?: "ai" | "user";
  theirs?: (passage: string) => boolean;
  preview?: string;
}

export interface TreeProofPorts {
  /** Null: the note is gone. */
  read(id: string): Promise<ProofRead | null>;
  /** The card is being researched or is queued. */
  isBusy(id: string): boolean;
  /** Saves a copy of the note; false: it could not be saved (the card is then not written). */
  backup(id: string): Promise<boolean>;
  /** Writes `next` only while the note is still `read`. "edited": it is not (the user changed it). `edits` are the text changes, for the preview. */
  write(
    id: string,
    read: NoteText,
    next: NoteText,
    signal: AbortSignal,
    edits: ReadonlyArray<{ old: string; new: string }>
  ): Promise<"written" | "edited" | "locked" | "failed">;
  /** One text-only call. Throws the step's over-budget error when the request is too long. */
  ask(request: Pick<TreeProofRequest, "kind" | "cards" | "found">, signal: AbortSignal): Promise<TreeProofReply>;
  /** One web call for all the questions of a family. */
  lookUp(about: ReadonlyArray<{ card: string; question: string }>, signal: AbortSignal): Promise<TreeFound[]>;
  /** "skipped": the card cannot take aligned-to (locked, an AI card); the family is no failure, but its head is not aligned. */
  writeAligned(id: string, alignedTo: string[]): Promise<void | "skipped">;
  /** Puts a card back to what it was before the run first wrote it; false: it is no longer as the run left it. */
  restore?(id: string): Promise<boolean>;
  progress(event: TreeProofProgress): void;
}

/** `done` and `total` count cards (the 5／7 of 校對中 5／7); a card in two families counts once. */
export interface TreeProofProgress {
  phase: "checking" | "checked";
  cards: readonly string[];
  /** Of a "checked" event: the cards that must not show 已校對 (a head with no aligned-to, a family that failed or was not proofread). */
  notChecked?: readonly string[];
  /** Of a "checked" event: the head of the family (a card is the head of its own family and a lower card of the one above). */
  head?: string;
  /** Of a "checked" event: nothing came of it. */
  failed?: boolean;
  /** How many families the run has so far. */
  families: number;
  done: number;
  total: number;
}

export interface ProofCard extends TreeCard {
  title: string;
  /** The name of its file, when a link to it may differ from the title. */
  file?: string;
  /** Its path in the vault: a footnote with a folder is this card only at exactly this path. */
  path?: string;
  /** The tree the card belongs to. */
  kind: TreeKind;
}

export interface TreeProofOptions {
  /** Every card of the map (a relation source may be of another tree). */
  cards: readonly ProofCard[];
  /** The cards of the picked trees: only families headed by them run. */
  scope: ReadonlySet<string>;
  /** Only what follows from numbers that changed is read: the cards that quote them, then the cards above those that are behind. */
  numbers?: NumberFollow;
}
/** Which cards still quote a number that went. */
export interface NumberFollow {
  /** The cards whose numbers changed: they count as right. */
  sources: ReadonlySet<string>;
  /** Those of them that an AI run changed: their summaries are not the user's own words. */
  byAi?: ReadonlySet<string>;
  /**
   * `written`: the cards this run wrote, with every text they had before the one of now; what they said may be quoted too.
   * `only`: the one card asked about.
   */
  quoting(
    now: ReadonlyMap<string, NoteText>,
    written: ReadonlyMap<string, readonly NoteText[]>,
    only?: string
  ): Array<{ head: string; sources: string[]; amounts?: number[] }>;
}
/** So many times one card is asked: two cards that quote each other would never end. */
const QUOTE_ROUNDS = 3;

/** "own": the number of the summary is the user's and stays; "cited": the change would differ from the card that number comes from. */
/** "chart": a chart of the card holds a changed number it could not be sure of, so it may be out of date (the text was written); "preview": the same of its preview. */
/** Of a card taken whole or not at all: "old": the answer left an old number; "back": it went back with a card it rests on; "half": it could not go back; "unsure": it was written, and shows a number it changed elsewhere (`unsure` has the sentences). */
export type NotChangedReason =
  | "locked"
  | "readonly"
  | "calc"
  | "source"
  | "refused"
  | "edited"
  | "backup"
  | "failed"
  | "chart"
  | "preview"
  | "own"
  | "cited"
  | "old"
  | "back"
  | "half"
  | "unsure";
export type NotProofreadReason = "busy" | "not researched" | "gone" | "too long" | "failed";

export interface TreeProofResult {
  changed: Array<{ card: string; edits: Array<{ before: string; after: string; why: string }> }>;
  /** Roots of question trees whose answer was changed by a written edit. */
  answerChanged: string[];
  /** Locked cards a reply named: their text may be out of date. */
  outdated: string[];
  notChanged: Array<{ card: string; reason: NotChangedReason }>;
  /** Of the cards that were written: the sentences that may still have an old number. */
  unsure: Array<{ card: string; sentences: string[] }>;
  /** `card` is the head of the family. */
  notProofread: Array<{ card: string; reason: NotProofreadReason }>;
  /** How many families the run had to proofread (a head and the cards right below it). */
  families: number;
  missing: Array<{ card: string; topic: string; why: string }>;
  calls: number;
  stopped: boolean;
}

type Part = Family["members"];
/** "unaligned": it ran, but a write it needed did not go in, so the head must not claim to be aligned. */
type Outcome = "ok" | "stopped" | "unaligned" | NotProofreadReason;

const isOverBudget = (error: unknown): boolean =>
  isBookStepError(error) && (error as Error).message === OVER_BUDGET_MESSAGE;

export async function runTreeProofs(
  ports: TreeProofPorts,
  options: TreeProofOptions,
  signal: AbortSignal
): Promise<TreeProofResult> {
  const byId = new Map(options.cards.map(card => [card.id, card]));
  /** The latest text the run read or wrote of each card, and the `aligned-to` it wrote. */
  const texts = new Map(options.cards.map(card => [card.id, { summary: card.summary, detail: card.detail }]));
  const alignedTo = new Map(options.cards.map(card => [card.id, card.alignedTo]));
  /** How many times the run wrote each card. */
  const writes = new Map<string, number>();
  const backedUp = new Set<string>();
  /** What the run last backed up or wrote of each card (a read that differs means someone else changed it since). */
  const lastWritten = new Map<string, NoteText>();
  const result: TreeProofResult = {
    changed: [],
    answerChanged: [],
    outdated: [],
    notChanged: [],
    unsure: [],
    notProofread: [],
    missing: [],
    families: 0,
    calls: 0,
    stopped: false
  };
  const wanted = new Set<string>();
  const { numbers } = options;
  const judge = proofJudge(
    options.cards,
    new Set([...changedCards(options.cards), ...(numbers?.sources ?? [])]),
    numbers?.byAi
  );
  /** The cards this run wrote, as they were before its first write. */
  const original = new Map<string, NoteText>();
  const finished = new Set<string>();
  const stateCards = (): TreeCard[] =>
    options.cards.map(card => ({
      ...card,
      ...texts.get(card.id),
      ...(alignedTo.get(card.id) ? { alignedTo: alignedTo.get(card.id) } : {})
    }));

  /** One call, sent again when the server is overloaded; a request over the limit is no call. */
  const call = <T>(work: () => Promise<T>): Promise<T> =>
    retryOverloaded(signal, async () => {
      result.calls++;
      try {
        return await work();
      } catch (error) {
        if (isOverBudget(error)) result.calls--;
        throw error;
      }
    });

  /** The cards as `NumberFollow.quoting` takes them. */
  const were = new Map<string, NoteText[]>();
  const wasOnce = (id: string, text: NoteText): void => void were.set(id, [...(were.get(id) ?? []), text]);

  const notChanged = (card: string, reason: NotChangedReason): void => void result.notChanged.push({ card, reason });
  const named = (list: string[], id: string): void => void (list.includes(id) || list.push(id));

  interface Seen {
    /** What the calls read of the basis cards, plus what this run wrote to them. */
    basis: Map<string, NoteText>;
    /** The write count of each basis card when it was read (and after the family's own writes). */
    versions: Map<string, number>;
    started: boolean;
    /** The card only follows the cards it quotes: what those say is known, so nothing is looked up. */
    quoting?: true;
    /** The head as it was before the first write of this family; absent when it was not written. */
    headBefore?: NoteText;
  }

  async function part(head: string, members: Part, seen: Seen, quotes = true): Promise<Outcome> {
    if (members.some(member => ports.isBusy(member.id))) return "busy";
    const reads = new Map<string, ProofRead>();
    for (const member of members) {
      const read = await ports.read(member.id);
      if (signal.aborted) return "stopped";
      if (!read) return "gone";
      if (read.researched) reads.set(member.id, read);
    }
    // The call reads the notes as they are now, including what a lower family has just changed.
    for (const [id, read] of reads) {
      texts.set(id, { summary: read.summary, detail: read.detail });
      if (id !== head) {
        seen.basis.set(id, { summary: read.summary, detail: read.detail });
        seen.versions.set(id, writes.get(id) ?? 0);
      }
    }
    if (!reads.has(head) || reads.size < 2) return "not researched";
    const inPart = members.filter(member => reads.has(member.id));
    if (!seen.started) {
      seen.started = true;
      ports.progress({
        phase: "checking",
        cards: inPart.map(member => member.id),
        done: finished.size,
        total: wanted.size,
        families: result.families
      });
    }
    const state: FamilyState = {
      now: texts,
      changed: seen.quoting
        ? new Set(members.filter(member => member.readonly).map(member => member.id))
        : new Set([...changedCards(stateCards()), ...(numbers?.sources ?? [])]),
      written: id => writes.has(id),
      quote: quotes,
      ...(numbers
        ? {
            whole: (id: string, next: NoteText) => numbers.quoting(new Map(texts).set(id, next), were, id).length > 0
          }
        : {})
    };
    const judged = judge.family(members, reads, state);
    const { asked } = judged;
    const kind = (byId.get(head) as ProofCard).kind;
    let reply: TreeProofReply;
    let found: TreeFound[] | undefined;
    try {
      reply = await call(() => ports.ask({ kind, cards: asked }, signal));
      if (signal.aborted) return "stopped";
      if (reply.lookup.length && !seen.quoting) {
        found = await call(() =>
          ports.lookUp(
            reply.lookup.map(item => ({ card: item.id, question: item.question })),
            signal
          )
        );
        if (signal.aborted) return "stopped";
        reply = await call(() => ports.ask({ kind, cards: asked, found }, signal));
        if (signal.aborted) return "stopped";
      }
    } catch (error) {
      if (signal.aborted) return "stopped";
      if (!isOverBudget(error)) return "failed";
      // Too long: without the cited cards, then the lower cards in halves, each with the head.
      if (judged.quotes) return part(head, members, seen, false);
      const below = members.slice(1);
      if (below.length < 2) return "too long";
      const middle = Math.ceil(below.length / 2);
      let outcome: Outcome = "ok";
      for (const half of [below.slice(0, middle), below.slice(middle)]) {
        const next = await part(head, [members[0], ...half], seen);
        if (next === "unaligned") outcome = next;
        else if (next !== "ok") return next;
      }
      return outcome;
    }
    for (const item of reply.missing)
      if (!result.missing.some(old => old.topic === item.topic)) result.missing.push({ card: head, ...item });
    let verdicts = judged.verdicts(head, reply.edits, found ?? []);
    if (seen.quoting) {
      // One number left behind would waste all the right ones: the card is read once more as it would be, by the one who can tell whether
      // two numbers are the same thing.
      const first = verdicts.card(head, texts);
      const right = first.held ?? first.write;
      if (right && (first.held || maybeLeft(head, right.next).summary.length)) {
        try {
          const cards = asked.map(card => (card.id === head ? { ...card, ...right.next } : card));
          const more = await call(() => ports.ask({ kind, cards }, signal));
          if (signal.aborted) return "stopped";
          // Judged against the text it was written for, by the same rules.
          const again = judge
            .family(members, new Map(reads).set(head, { ...(reads.get(head) as ProofRead), ...right.next }), state)
            .verdicts(head, more.edits, [], reply.edits);
          const second = again.card(head, texts).write;
          if (second) {
            const write = {
              read: right.read,
              next: second.next,
              edits: [...right.edits, ...second.edits],
              changes: [...right.changes, ...second.changes],
              chartStale: right.chartStale || second.chartStale,
              answerChanged: right.answerChanged || second.answerChanged
            };
            const both = { refused: [], outdated: false, unaligned: false, write };
            const one = verdicts;
            verdicts = { ...one, card: (id, now) => (id === head ? both : one.card(id, now)) };
          }
        } catch {
          if (signal.aborted) return "stopped";
          // The first answer stands.
        }
      }
    }
    return apply(head, verdicts, seen);
  }

  async function apply(head: string, verdicts: ReturnType<JudgeFamily["verdicts"]>, seen: Seen): Promise<Outcome> {
    let outcome: Outcome = "ok";
    for (const id of verdicts.order) {
      const { refused, outdated, unaligned, write } = verdicts.card(id, texts);
      if (outdated) named(result.outdated, id);
      // Asked again: what came of it the last time no longer counts.
      // An edit of a card it was only to read, or one that takes back a right number, says nothing about the card.
      const about = refused.filter(reason => reason !== "cited" && reason !== "readonly");
      // A chart that was left behind still is: no later edit reads it.
      if (numbers && (about.length || write))
        result.notChanged = result.notChanged.filter(item => item.card !== id || item.reason === "chart");
      refused.forEach(reason => notChanged(id, reason));
      if (unaligned) outcome = "unaligned";
      if (!write) continue;
      const { read, next, edits, changes } = write;
      if (signal.aborted) return "stopped";
      // One backup per card per run; text the run did not write itself (the user changed it since) gets a new one.
      const own = lastWritten.get(id);
      if (!backedUp.has(id) || (own && (own.summary !== read.summary || own.detail !== read.detail))) {
        if (!(await ports.backup(id))) {
          edits.forEach(() => notChanged(id, "backup"));
          outcome = "unaligned";
          continue;
        }
        backedUp.add(id);
        lastWritten.set(id, read);
      }
      if (signal.aborted) return "stopped";
      const wrote = await ports.write(
        id,
        read,
        next,
        signal,
        (numbers ? changes : edits).map(item => ({ old: item.before, new: item.after }))
      );
      if (signal.aborted && wrote !== "written") return "stopped";
      if (wrote !== "written") {
        if (wrote === "locked") named(result.outdated, id);
        edits.forEach(() => notChanged(id, wrote === "failed" ? "failed" : wrote));
        // The family is not aligned to a card it could not write.
        if (wrote !== "locked") outcome = "unaligned";
        continue;
      }
      if (id === head) seen.headBefore ??= read;
      if (!original.has(id)) {
        original.set(id, read);
      }
      wasOnce(id, read);
      texts.set(id, next);
      lastWritten.set(id, next);
      writes.set(id, (writes.get(id) ?? 0) + 1);
      if (seen.basis.has(id)) {
        seen.basis.set(id, next);
        seen.versions.set(id, writes.get(id) as number);
      }
      result.changed.push({ card: id, edits: changes });
      if (write.chartStale) notChanged(id, "chart");
      if (write.answerChanged) named(result.answerChanged, id);
    }
    for (const id of verdicts.ownStayed(texts)) {
      if (!result.notChanged.some(item => item.card === id && item.reason === "own")) notChanged(id, "own");
      outcome = "unaligned";
    }
    return outcome;
  }

  /** A card nobody is built on keeps its own text in its `aligned-to` (as the run read or wrote it). */
  const tops = topCards(options.cards);
  const ownOf = (id: string, text = texts.get(id) as NoteText): string[] =>
    tops.has(id) ? alignmentOf([{ id, ...text }]) : [];

  /** What the run wrote of a head that did not come out aligned is not the user's change: its own entry follows, the rest stays. */
  async function followHead(id: string, before: NoteText): Promise<void> {
    const old = alignedTo.get(id);
    const own = ownEntry(id, old);
    if (!old || !own || own !== ownOf(id, before)[0]) return;
    const next = [...old.filter(item => item !== own), ...ownOf(id)];
    try {
      if ((await ports.writeAligned(id, next)) !== "skipped") alignedTo.set(id, next);
    } catch {
      // It shows as changed until the next proofread.
    }
  }

  /** One family; the head takes the `aligned-to` of what its calls read only when everything it needed went well. */
  async function family(item: Family, kept: Map<string, Seen>): Promise<void> {
    const seen: Seen = { basis: new Map(), versions: new Map(), started: false };
    let outcome: Outcome;
    let headAligned = false;
    try {
      outcome = await part(item.head, item.members, seen);
    } catch {
      outcome = signal.aborted ? "stopped" : "failed";
    }
    if (outcome === "ok" && !signal.aborted) {
      const aligned = [...alignmentOf([...seen.basis].map(([id, text]) => ({ id, ...text }))), ...ownOf(item.head)];
      const old = alignedTo.get(item.head);
      try {
        const wrote = old?.join("\n") !== aligned.join("\n") ? await ports.writeAligned(item.head, aligned) : undefined;
        if (wrote !== "skipped") {
          headAligned = true;
          alignedTo.set(item.head, aligned);
          kept.set(item.head, seen);
        }
      } catch {
        outcome = signal.aborted ? "stopped" : "failed";
      }
    }
    if (!headAligned && seen.headBefore) await followHead(item.head, seen.headBefore);
    if (outcome !== "ok" && outcome !== "stopped" && outcome !== "unaligned")
      result.notProofread.push({ card: item.head, reason: outcome });
    if (outcome === "stopped") return;
    const cards = item.members.map(member => member.id);
    for (const id of cards) finished.add(id);
    const notChecked =
      outcome === "unaligned" || (outcome === "ok" && !headAligned) ? [item.head] : outcome === "ok" ? [] : cards;
    ports.progress({
      phase: "checked",
      cards,
      notChecked,
      head: item.head,
      done: finished.size,
      total: wanted.size,
      families: result.families,
      failed: outcome !== "ok" && outcome !== "unaligned"
    });
  }

  async function inPool<T>(items: readonly T[], work: (item: T) => Promise<void>): Promise<void> {
    const queue = [...items];
    const worker = async (): Promise<void> => {
      for (let next = queue.shift(); next && !signal.aborted; next = queue.shift()) await work(next);
    };
    await Promise.all(Array.from({ length: Math.min(PROOF_WAVE_LIMIT, items.length) }, worker));
  }

  async function waves(list: Family[][], kept: Map<string, Seen>): Promise<void> {
    for (const wave of list) {
      await inPool(wave, item => family(item, kept));
      if (signal.aborted) return;
    }
  }

  /** One card that quotes others: it is read beside them and only it is written. Its own basis is another family, so it takes no aligned-to. */
  async function quoteFamily({ head, sources }: { head: string; sources: string[] }): Promise<void> {
    const cards = [head, ...sources];
    const read = await ports.read(head);
    if (signal.aborted) return;
    let outcome: Outcome = "ok";
    // Not asked about: the answer could not be written.
    if (read?.locked) named(result.outdated, head);
    else {
      const seen: Seen = { basis: new Map(), versions: new Map(), started: false, quoting: true };
      const members = [{ id: head, readonly: false }, ...sources.map(id => ({ id, readonly: true }))];
      try {
        outcome = await part(head, members, seen);
      } catch {
        outcome = signal.aborted ? "stopped" : "failed";
      }
    }
    if (outcome === "stopped") return;
    if (outcome !== "ok" && outcome !== "unaligned") result.notProofread.push({ card: head, reason: outcome });
    finished.add(head);
    ports.progress({
      phase: "checked",
      cards,
      notChecked: cards,
      head,
      done: finished.size,
      total: wanted.size,
      families: result.families,
      failed: outcome !== "ok" && outcome !== "unaligned"
    });
  }

  /** Without the cards that quote, also through others, one that is still to be asked: they are read once, when all they quote is settled. */
  function readyFirst<T extends { head: string }>(behind: T[]): T[] {
    const { citedIn, notesOf } = cardCiter(options.cards);
    const cites = new Map<string, string[]>();
    const citesOf = (id: string): string[] => {
      let found = cites.get(id);
      if (!found) {
        const note = texts.get(id) as NoteText;
        const text = withCardNotes(`${note.summary}\n${note.detail}`, notesOf(note), name => `[[${name}]]`);
        cites.set(id, (found = citedIn(text)));
      }
      return found;
    };
    const reached = new Map(
      behind.map(({ head }) => {
        const seen = new Set<string>();
        const queue = [head];
        while (queue.length)
          for (const id of citesOf(queue.pop() as string))
            if (!seen.has(id)) {
              seen.add(id);
              queue.push(id);
            }
        return [head, seen] as const;
      })
    );
    // Of those that quote each other in a circle the one that quotes the most waits: it is the longest to ask again.
    const quotes = (id: string): number => citesOf(id).filter(other => other !== id && reached.has(other)).length;
    return behind.filter(({ head }) =>
      [...reached].every(
        ([other, seen]) =>
          other === head || !reached.get(head)!.has(other) || (seen.has(head) && quotes(head) <= quotes(other))
      )
    );
  }

  const { citedIn: citesIn, notesOf: footnotes } = cardCiter(options.cards);
  const citedBy = (text: string, note: NoteText): string[] =>
    citesIn(withCardNotes(text, footnotes(note), name => `[[${name}]]`));
  /** The old numbers of other cards that each card had when it was asked. */
  const quotedOld = new Map<string, Set<number>>();
  /** Where the card would still show a number that it has changed in another sentence. */
  function maybeLeft(id: string, next: NoteText): ReturnType<typeof maybeOld> {
    const was: NoteText = original.get(id) ?? (texts.get(id) as NoteText);
    return maybeOld(
      was,
      next,
      (sentence, amounts) =>
        citedBy(sentence, next).some(other => other !== id && numbersIn(texts.get(other) as NoteText, amounts) > 0),
      quotedOld.get(id)
    );
  }
  /** The cards the run wrote that took a number from `id`, which has just lost it, and that no other card they rest on shows. */
  function tookFrom(id: string, lost: readonly number[]): string[] {
    return [...original].flatMap(([other, was]) => {
      const now = texts.get(other) as NoteText;
      const rests = new Set([
        ...(byId.get(other) as ProofCard).basisIds,
        ...citedBy(`${now.summary}\n${now.detail}`, now)
      ]);
      const took = (value: number): boolean =>
        numbersIn(now, [value]) > 0 &&
        !numbersIn(was, [value]) &&
        ![...rests].some(card => card !== other && numbersIn(texts.get(card) as NoteText, [value]));
      return other !== id && rests.has(id) && lost.some(took) ? [other] : [];
    });
  }

  /** The cards the run wrote that are not in line after all go back to what they were: a card is all new or all old. */
  async function putBack(follow: NumberFollow): Promise<void> {
    const left = new Set<string>();
    const took = new Set<string>();
    const returned = new Set<string>();
    for (;;) {
      const quoting = new Map(follow.quoting(texts, were).map(item => [item.head, item.sources]));
      const behind = new Set([...took, ...quoting.keys()]);
      const half = [...original.keys()].filter(id => !left.has(id) && behind.has(id));
      if (!half.length) return;
      for (const id of half) {
        const back = await ports.restore?.(id);
        // What was told of the text that goes: its chart.
        result.notChanged = result.notChanged.filter(item => item.card !== id || item.reason !== "chart");
        if (!back) result.notChanged = result.notChanged.filter(item => item.card !== id);
        if (
          !result.notChanged.some(item => item.card === id && item.reason !== "cited" && item.reason !== "readonly")
        ) {
          const why = took.has(id) || quoting.get(id)?.some(source => returned.has(source)) ? "back" : "old";
          notChanged(id, back ? why : "half");
        }
        if (!back) {
          left.add(id);
          continue;
        }
        returned.add(id);
        const now = texts.get(id) as NoteText;
        const was: NoteText = original.get(id) ?? now;
        texts.set(id, was);
        const lost = goneNumbers(now, was);
        original.delete(id);
        tookFrom(id, lost).forEach(card => took.add(card));
        wasOnce(id, now);
        result.changed = result.changed.filter(item => item.card !== id);
        result.answerChanged = result.answerChanged.filter(item => item !== id);
      }
    }
  }

  const asked = new Set<string>();
  const times = new Map<string, number>();
  /** The cards that quote an old number and are to be asked: not one that was read beside these sources and kept its sentence. */
  const toAsk = (follow: NumberFollow): ReturnType<NumberFollow["quoting"]> =>
    follow
      .quoting(texts, were)
      .filter(
        ({ head, sources }) =>
          (times.get(head) ?? 0) < QUOTE_ROUNDS &&
          sources.some(source => !asked.has(`${head} ${source} ${writes.get(source) ?? 0}`))
      );
  async function followNumbers(follow: NumberFollow): Promise<Set<string>> {
    const before = new Map(writes);
    for (;;) {
      const behind = toAsk(follow);
      if (!behind.length) break;
      const next = readyFirst(behind);
      for (const { head } of next) times.set(head, (times.get(head) ?? 0) + 1);
      for (const { head, sources, amounts = [] } of next) {
        quotedOld.set(head, new Set([...(quotedOld.get(head) ?? []), ...amounts]));
        wanted.add(head);
        for (const source of sources) asked.add(`${head} ${source} ${writes.get(source) ?? 0}`);
      }
      result.families += next.length;
      await inPool(next, quoteFamily);
      if (signal.aborted) break;
    }
    // The cards above them, but only those that have not seen what is there now.
    const now = stateCards();
    const behind = behindCards(now);
    const wrote = [...writes.keys()].filter(id => writes.get(id) !== before.get(id));
    return new Set(
      [...withCardsAbove(now, [...(before.size ? [] : follow.sources), ...wrote])].filter(id => behind.has(id))
    );
  }

  async function round(): Promise<void> {
    const scope = numbers ? await followNumbers(numbers) : options.scope;
    const first = signal.aborted ? [] : families(numbers ? stateCards() : options.cards, scope);
    result.families += first.flat().length;
    for (const item of first.flat()) for (const member of item.members) wanted.add(member.id);
    const kept = new Map<string, Seen>();
    await waves(first, kept);
    if (signal.aborted) return;
    // A family whose basis this run wrote after the family read it is run once more; it is not looked at again after that.
    const behind = new Set(
      [...kept]
        .filter(([, seen]) => [...seen.versions].some(([id, version]) => (writes.get(id) ?? 0) > version))
        .map(([head]) => head)
    );
    if (behind.size) await waves(families(options.cards, behind), new Map());
  }
  await round();
  // A card above may have changed only now, and others quote it: they are asked too, once.
  if (numbers && !signal.aborted && toAsk(numbers).length) await round();
  if (numbers) await putBack(numbers);
  if (numbers)
    for (const id of original.keys()) {
      const { summary, detail } = maybeLeft(id, texts.get(id) as NoteText);
      if (!summary.length && !detail.length) continue;
      notChanged(id, "unsure");
      result.unsure.push({ card: id, sentences: [...new Set([...summary, ...detail].map(item => item.trim()))] });
    }
  // A preview takes only the changes that are certain: where an old number is left in it, the user is told.
  for (const [id, text] of original) {
    const read = await ports.read(id);
    if (read?.preview && oldPreview(text, read, read.preview)) notChanged(id, "preview");
  }
  result.stopped = signal.aborted;
  return result;
}
