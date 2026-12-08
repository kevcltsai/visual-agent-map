/**
 * The run of 全部校對: the families of the picked trees, wave by wave, one proofread per family. Everything outside (notes, AI calls,
 * backups, the `aligned-to` field) comes in through `TreeProofPorts`.
 */
import { retryOverloaded } from "../../core/overload-retry";
import { OVER_BUDGET_MESSAGE, isBookStepError } from "../../core/steps/book-pipeline/base";
import type { NoteText } from "../../core/steps/research-proof/step";
import {
  applyTreeEdit,
  type TreeEdit,
  type TreeFound,
  type TreeKind,
  type TreeProofReply,
  type TreeProofRequest
} from "../../core/steps/tree-proof/step";
import { syncCharts } from "../../core/steps/tree-proof/chart-sync";
import { syncTotals } from "../../core/steps/tree-proof/totals";
import {
  cardNotes,
  dropsOwnNumber,
  leavesCited,
  linkedNames,
  oldPreview,
  ownNumbers,
  quotesOnly,
  restsOn,
  sentenceOf,
  takesOldQuote,
  withCardNotes,
  type CitedCard,
  type UserSummary
} from "../../core/steps/tree-proof/guards";
import { alignmentOf, changedCards, families, ownEntry, topCards, type Family, type TreeCard } from "./tree-changes";

/** The most families asked at the same time. */
export const PROOF_WAVE_LIMIT = 12;

/** A note as it is on disk now. */
export interface ProofRead extends NoteText {
  researched: boolean;
  locked: boolean;
  /** An AI card: read as a basis, never written. */
  ai: boolean;
  /** Whether the Detail is as the AI last wrote it or the user changed it since; absent: not known (an older note). */
  detailBy?: "ai" | "user";
  /** The same of the Summary. */
  summaryBy?: "ai" | "user";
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
}

/** "own": the number of the summary is the user's and stays; "cited": the change would differ from the card that number comes from. */
/** "chart": a chart of the card holds a changed number it could not be sure of, so it may be out of date (the text was written); "preview": the same of its preview. */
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
  | "cited";
export type NotProofreadReason = "busy" | "not researched" | "gone" | "too long" | "failed";

export interface TreeProofResult {
  changed: Array<{ card: string; edits: Array<{ before: string; after: string; why: string }> }>;
  /** Roots of question trees whose answer was changed by a written edit. */
  answerChanged: string[];
  /** Locked cards a reply named: their text may be out of date. */
  outdated: string[];
  notChanged: Array<{ card: string; reason: NotChangedReason }>;
  /** `card` is the head of the family. */
  notProofread: Array<{ card: string; reason: NotProofreadReason }>;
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
    notProofread: [],
    missing: [],
    calls: 0,
    stopped: false
  };
  const wanted = new Set<string>();
  /** The cards changed before this run (what the run itself writes is not the user's), as they were. */
  const changedBefore = changedCards(options.cards);
  const before = new Map(options.cards.map(card => [card.id, { summary: card.summary, detail: card.detail }]));
  /** The cards whose summary is the user's: a hash says so (its own, or the Detail's: the card changed and the Detail is the AI's), or it only looks so (an older note). */
  const userSummaries = new Map<string, UserSummary>();
  const unique = (title: string): boolean => options.cards.filter(card => card.title === title).length === 1;
  /** The researched cards that `text` links to; with `named`, also the ones it names by their title (the longest name counts). */
  const citedIn = (text: string, named = false): string[] => {
    const links = linkedNames(text);
    const titles = options.cards
      .map(card => card.title)
      .filter(title => named && title.length > 1 && text.includes(title));
    return options.cards
      .filter(
        card =>
          card.researched &&
          (links.has(card.file ?? card.title) ||
            (unique(card.title) &&
              (links.has(card.title) ||
                (titles.includes(card.title) &&
                  !titles.some(title => title !== card.title && title.includes(card.title))))))
      )
      .map(card => card.id);
  };
  /** The footnotes that are cards of this map. A link with a folder is the card at that path, or the moved one with its id: never a namesake. */
  const notesOf = (note: NoteText): Record<string, string> =>
    cardNotes(note, (target, nodeId) => {
      const bare = target.includes("/") ? [] : citedIn(`[[${target}]]`);
      const card =
        options.cards.find(item => item.path?.replace(/\.md$/, "") === target) ??
        options.cards.find(item => item.id === (bare.length === 1 ? bare[0] : nodeId));
      return card?.researched ? (card.file ?? card.title) : undefined;
    });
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

  const notChanged = (card: string, reason: NotChangedReason): void => void result.notChanged.push({ card, reason });
  const named = (list: string[], id: string): void => void (list.includes(id) || list.push(id));

  interface Seen {
    /** What the calls read of the basis cards, plus what this run wrote to them. */
    basis: Map<string, NoteText>;
    /** The write count of each basis card when it was read (and after the family's own writes). */
    versions: Map<string, number>;
    started: boolean;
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
        total: wanted.size
      });
    }
    const changed = changedCards(stateCards());
    for (const [id, read] of reads) {
      if (writes.has(id) || userSummaries.has(id) || read.summaryBy === "ai") continue;
      if (read.summaryBy === "user") userSummaries.set(id, { all: true, calc: !changedBefore.has(id) });
      else if (changedBefore.has(id) && read.detailBy === "ai") userSummaries.set(id, { all: true, calc: false });
      else if (changedBefore.has(id) && ownNumbers(read).length) userSummaries.set(id, { all: false, calc: true });
      before.set(id, { summary: read.summary, detail: read.detail });
    }
    const cards = inPart.map(member => {
      const read = reads.get(member.id) as ProofRead;
      const card = byId.get(member.id) as ProofCard;
      return {
        id: member.id,
        title: card.title,
        parentId: card.parentId,
        summary: read.summary,
        detail: read.detail,
        changed: changed.has(member.id),
        locked: read.locked,
        readonly: member.readonly || read.ai,
        ...(userSummaries.has(member.id) && read.detailBy === "ai" && ownNumbers(read).length
          ? { userSummary: true }
          : {}),
        ...(Object.keys(notesOf(read)).length ? { cardNotes: notesOf(read) } : {})
      };
    });
    // The cards the family quotes from, as they are now: a number copied from an older version of them is no basis.
    const cited = new Set([...reads.values()].flatMap(read => citedIn(`${read.summary}\n${read.detail}`)));
    const quoted = [...cited]
      .filter(id => quotes && !members.some(member => member.id === id))
      .map(id => ({
        id,
        title: (byId.get(id) as ProofCard).title,
        parentId: null,
        summary: (texts.get(id) as NoteText).summary,
        detail: "",
        changed: changedBefore.has(id),
        locked: false,
        readonly: true
      }));
    const asked = [...cards, ...quoted];
    const kind = (byId.get(head) as ProofCard).kind;
    let reply: TreeProofReply;
    let found: TreeFound[] | undefined;
    try {
      reply = await call(() => ports.ask({ kind, cards: asked }, signal));
      if (signal.aborted) return "stopped";
      if (reply.lookup.length) {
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
      if (quoted.length) return part(head, members, seen, false);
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
    return apply(head, reply, found ?? [], cards, reads, seen, quoted);
  }

  async function apply(
    head: string,
    reply: TreeProofReply,
    found: readonly TreeFound[],
    cards: ReadonlyArray<{ id: string; readonly: boolean }>,
    reads: ReadonlyMap<string, ProofRead>,
    seen: Seen,
    quoted: readonly NoteText[]
  ): Promise<Outcome> {
    let outcome: Outcome = "ok";
    const facts = found.flatMap(item => item.facts);
    // A card after the ones it cites, the head last: it is checked against what they were really given.
    const ids = new Set(reply.edits.map(edit => edit.id));
    const order = new Set<string>();
    const visited = new Set<string>([head]);
    const visit = (id: string): void => {
      if (visited.has(id) || !ids.has(id)) return;
      visited.add(id);
      const read = reads.get(id);
      if (read) citedIn(`${read.summary}\n${read.detail}`).forEach(visit);
      order.add(id);
    };
    ids.forEach(visit);
    if (ids.has(head)) order.add(head);
    const open = new Set(
      [...order].filter(id => reads.get(id)?.locked === false && !cards.find(card => card.id === id)?.readonly)
    );
    for (const id of order) {
      open.delete(id);
      const read = reads.get(id);
      // A card that is only quoted is never written.
      if (!read) continue;
      // The summary last: it may follow a number only when the Detail did.
      const inSummary = (edit: { old: string }): boolean => read.summary.includes(edit.old);
      const all = reply.edits.filter(edit => edit.id === id);
      const edits = [...all.filter(edit => !inSummary(edit)), ...all.filter(inSummary)];
      if (read.locked) {
        named(result.outdated, id);
        edits.forEach(() => notChanged(id, "locked"));
        continue;
      }
      if ((cards.find(card => card.id === id) as { readonly: boolean }).readonly) {
        edits.forEach(() => notChanged(id, "readonly"));
        continue;
      }
      const others = [...cards.filter(card => card.id !== id).map(card => reads.get(card.id) as ProofRead), ...quoted];
      const trusted = cards
        .filter(card => card.id !== id && changedBefore.has(card.id))
        .map(card => reads.get(card.id) as ProofRead);
      const citedCards = (sentence: string, named: boolean): CitedCard[] =>
        citedIn(sentence, named)
          .filter(card => card !== id)
          .map(card => ({
            ...(texts.get(card) as NoteText),
            // Only an edit that may still be written; of a card that had its turn, the text says it.
            next: open.has(card) ? reply.edits.filter(item => item.id === card).map(item => item.new) : []
          }));
      /** A footnote that is a card reads as a link to it. */
      const linked = (text: string, note: NoteText, see = ""): string =>
        withCardNotes(text, notesOf(note), name => `${see}[[${name}]]`);
      const leaves = (edit: TreeEdit): boolean =>
        // The card the number is cited from, in the same sentence; or the new number is an old quote of a card.
        leavesCited(edit, citedCards(quotesOnly(linked(sentenceOf(read, edit.old), read, "見 ")), true), trusted) ||
        takesOldQuote(
          edit,
          others
            .filter(note => !quoted.includes(note))
            .map(note => ({ summary: linked(note.summary, note), detail: linked(note.detail, note) })),
          sentence => citedCards(sentence, false)
        );
      const astray = restsOn(edits, edits.filter(leaves));
      let note: NoteText = { summary: read.summary, detail: read.detail };
      const applied: Array<{ before: string; after: string; why: string; answer: boolean }> = [];
      for (const edit of edits) {
        const reason = astray.includes(edit)
          ? "cited"
          : userSummaries.has(id) &&
              dropsOwnNumber(before.get(id) as NoteText, note, edit, userSummaries.get(id) as UserSummary)
            ? "own"
            : undefined;
        if (reason) {
          notChanged(id, reason);
          outcome = "unaligned";
          continue;
        }
        const done = applyTreeEdit({ ...note, locked: false, readonly: false, cardNotes: notesOf(read) }, edit, {
          others,
          found: facts,
          calcs: edits.map(item => item.calc),
          // The Detail may take the user's number from the summary.
          ...(userSummaries.has(id)
            ? { figures: [{ card: "", name: "", value: (before.get(id) as NoteText).summary, note: "" }] }
            : {})
        });
        if (done.note) {
          note = done.note;
          applied.push({ before: edit.old, after: edit.new, why: edit.why, answer: edit.answerChanged });
        } else {
          notChanged(id, done.reason);
          // The guard refused: the family's head is known to be out of step, so it must not claim to be aligned.
          if (done.reason === "calc" || done.reason === "source" || done.reason === "refused") outcome = "unaligned";
        }
      }
      if (!applied.length) continue;
      /** The text edits only: a chart line is not counted as one. */
      const written = [...applied];
      // A total that was the sum of its rows follows them; like a chart line it is the program's own change.
      const totals = syncTotals(read, note);
      note = totals.note;
      for (const line of totals.lines) applied.push({ ...line, why: "chart", answer: false });
      // The charts follow the numbers the applied edits replaced, where that is certain.
      const charts = syncCharts(
        note,
        applied.map(item => ({ old: item.before, new: item.after }))
      );
      note = charts.note;
      for (const line of charts.lines) applied.push({ ...line, why: "chart", answer: false });
      if (signal.aborted) return "stopped";
      // One backup per card per run; text the run did not write itself (the user changed it since) gets a new one.
      const own = lastWritten.get(id);
      if (!backedUp.has(id) || (own && (own.summary !== read.summary || own.detail !== read.detail))) {
        if (!(await ports.backup(id))) {
          written.forEach(() => notChanged(id, "backup"));
          outcome = "unaligned";
          continue;
        }
        backedUp.add(id);
        lastWritten.set(id, { summary: read.summary, detail: read.detail });
      }
      if (signal.aborted) return "stopped";
      const wrote = await ports.write(
        id,
        { summary: read.summary, detail: read.detail },
        note,
        signal,
        written.map(item => ({ old: item.before, new: item.after }))
      );
      if (signal.aborted && wrote !== "written") return "stopped";
      if (wrote !== "written") {
        if (wrote === "locked") named(result.outdated, id);
        written.forEach(() => notChanged(id, wrote === "failed" ? "failed" : wrote));
        // The family is not aligned to a card it could not write.
        if (wrote !== "locked") outcome = "unaligned";
        continue;
      }
      if (id === head) seen.headBefore ??= { summary: read.summary, detail: read.detail };
      if (!original.has(id)) original.set(id, { summary: read.summary, detail: read.detail });
      texts.set(id, note);
      lastWritten.set(id, note);
      writes.set(id, (writes.get(id) ?? 0) + 1);
      if (seen.basis.has(id)) {
        seen.basis.set(id, note);
        seen.versions.set(id, writes.get(id) as number);
      }
      result.changed.push({ card: id, edits: applied.map(({ before, after, why }) => ({ before, after, why })) });
      if (charts.stale) notChanged(id, "chart");
      const card = byId.get(id) as ProofCard;
      if (card.kind === "question" && card.parentId === null && applied.some(item => item.answer))
        named(result.answerChanged, id);
    }
    // The summary keeps the user's number; where the Detail did not follow, the user is told and the card stays marked.
    for (const { id } of cards) {
      if (!userSummaries.get(id)?.all || !changedBefore.has(id)) continue;
      const mine = ownNumbers(before.get(id) as NoteText);
      if (!ownNumbers(texts.get(id) as NoteText).some(value => mine.includes(value))) continue;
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
    ports.progress({ phase: "checked", cards, notChecked, head: item.head, done: finished.size, total: wanted.size });
  }

  async function waves(list: Family[][], kept: Map<string, Seen>): Promise<void> {
    for (const wave of list) {
      const queue = [...wave];
      const worker = async (): Promise<void> => {
        for (let next = queue.shift(); next && !signal.aborted; next = queue.shift()) await family(next, kept);
      };
      await Promise.all(Array.from({ length: Math.min(PROOF_WAVE_LIMIT, wave.length) }, worker));
      if (signal.aborted) return;
    }
  }

  const first = families(options.cards, options.scope);
  for (const item of first.flat()) for (const member of item.members) wanted.add(member.id);
  const kept = new Map<string, Seen>();
  await waves(first, kept);
  if (!signal.aborted) {
    // A family whose basis this run wrote after the family read it is run once more; it is not looked at again after that.
    const behind = new Set(
      [...kept]
        .filter(([, seen]) => [...seen.versions].some(([id, version]) => (writes.get(id) ?? 0) > version))
        .map(([head]) => head)
    );
    if (behind.size) await waves(families(options.cards, behind), new Map());
  }
  // A preview takes only the changes that are certain: where an old number is left in it, the user is told.
  for (const [id, text] of original) {
    const read = await ports.read(id);
    if (read?.preview && oldPreview(text, read, read.preview)) notChanged(id, "preview");
  }
  result.stopped = signal.aborted;
  return result;
}
