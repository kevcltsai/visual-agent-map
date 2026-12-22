import { isLookupOverBudget } from "../../ai/context-builder";
import type { AiResult, TaskContext } from "../../ai/types";
import { abortError, untilAborted } from "../../core/abort";
import { retryOverloaded } from "../../core/overload-retry";
import type { ResearchPlanSession } from "../../core/research-plan";
import { ResearchStages, type LookupResult, type StageResult } from "../../core/research-stages";
import type { Note } from "../../core/repository-note-types";
import type { ResearchFiguresRequest } from "../../core/steps/research-figures/step";
import { cleanPlanField } from "../../core/steps/research-plan/step";
import {
  absentFigures,
  lostFigures,
  type CrossCard,
  type CrossFigure,
  type CrossIssue,
  type CrossProofRequest
} from "../../core/steps/research-proof/cross";
import type { ProofSkipReason, ResearchProofOutcome } from "../../core/steps/research-proof/outcome";
import type { ContentLanguage } from "../../i18n";
import type { StagedResearch, StagePorts } from "./topic-run";

/** The proofread between the notes of one tree: what it asks, writes and shows. */
export interface CrossPorts {
  ask(request: CrossProofRequest, signal: AbortSignal): Promise<CrossIssue[] | ProofSkipReason>;
  /** The note after the fix, or null when nothing was written. */
  apply(
    id: string,
    saved: Note,
    issue: CrossIssue,
    known: { figures: readonly CrossFigure[]; others: readonly Note[] },
    signal: AbortSignal
  ): Promise<Note | null>;
  /** Shows the cards as being proofread until the returned function is called. */
  show(ids: readonly string[]): () => void;
  report(outcome: ResearchProofOutcome): void;
}

/** What the run of a card tells the cross proofread. */
export interface CardWatch {
  saved(note: Note): void;
  /** Its own proofread or picture search wrote the note. */
  changed(note: Note): void;
  /** The charts start after the cross proofread, from the note as it is then. */
  holdCharts(start: (note: Note, signal: AbortSignal) => Promise<void>): void;
}

/**
 * The cards of the batch each parent cites without the plan making it wait for them: it starts after they have ended, or they would be
 * written while it is. A wait that would close a circle (they cite each other, or one needs the other) is left out: the card left out
 * of it goes first.
 */
export function citedWaits(
  ids: readonly string[],
  before: (id: string) => readonly string[],
  cited: (id: string) => readonly string[]
): Map<string, string[]> {
  const batch = new Set(ids);
  const waits = new Map(ids.map(id => [id, new Set(before(id).filter(other => batch.has(other)))]));
  const reaches = (from: string, to: string, seen = new Set<string>()): boolean =>
    from === to ||
    (!seen.has(from) && !!seen.add(from) && [...(waits.get(from) ?? [])].some(next => reaches(next, to, seen)));
  const added = new Map<string, string[]>();
  for (const id of ids)
    for (const other of cited(id)) {
      if (!batch.has(other) || waits.get(id)!.has(other) || reaches(other, id)) continue;
      waits.get(id)!.add(other);
      added.set(id, [...(added.get(id) ?? []), other]);
    }
  return added;
}

export interface ResearchFlowInput {
  session: ResearchPlanSession;
  batchIds: readonly string[];
  tree: ReadonlyArray<{ id: string; parentId: string | null }>;
  /** The cards a parent is integrated from (its subtopics and, for a final question, the cards it cites). */
  basisOf: (id: string) => readonly string[];
  /** See {@link citedWaits}. */
  cited: ReadonlyMap<string, readonly string[]>;
  titleOf: (id: string) => string;
  ports: Pick<StagePorts, "settle">;
  base: Pick<ResearchFiguresRequest, "usageMapPath" | "language" | "contentLanguage" | "model" | "reasoning">;
  signal: AbortSignal;
  /** Waits for `ended`, the end of the others, and lets the runs know, so none of them waits for this card. */
  waitForEnds: (id: string, others: readonly string[], ended: Promise<unknown>, signal: AbortSignal) => Promise<void>;
  /** Absent: no proofread between the notes (Quick, a host without proofreading), and nothing waits for it. */
  cross?: CrossPorts;
}

type CrossInput = Pick<ResearchFlowInput, "tree" | "titleOf" | "base" | "signal">;

/**
 * The proofread between the notes of one tree: asked as soon as every card is saved or over, without waiting for the cards' own
 * proofreads; its fixes and the charts come when all the runs have ended (`finish`).
 */
class CrossProofread {
  /** The notes as first saved and as the batch last left them. */
  private readonly notes = new Map<string, { first: Note; now: Note }>();
  private readonly ended = new Set<string>();
  private readonly charts = new Map<string, (note: Note, signal: AbortSignal) => Promise<void>>();
  private sent: { reply: Promise<CrossIssue[] | ProofSkipReason>; lost: Set<string> } | undefined;

  constructor(
    private readonly ids: readonly string[],
    private readonly settled: () => readonly CrossFigure[],
    private readonly input: CrossInput,
    private readonly ports: CrossPorts
  ) {}

  watch(id: string): CardWatch {
    return {
      saved: note => {
        this.notes.set(id, { first: note, now: note });
        this.end(id);
      },
      changed: note => {
        this.notes.get(id)!.now = note;
      },
      holdCharts: start => void this.charts.set(id, start)
    };
  }

  end(id: string): void {
    this.ended.add(id);
    if (
      !this.sent &&
      !this.input.signal.aborted &&
      this.notes.size >= 2 &&
      this.ids.every(item => this.ended.has(item))
    )
      this.sent = this.ask();
  }

  /** Never rejects. After a stop nothing is written and no chart starts. */
  async finish(): Promise<void> {
    const { signal } = this.input;
    try {
      if (this.sent) {
        const hide = signal.aborted ? undefined : this.ports.show([...this.notes.keys()]);
        try {
          this.ports.report(await this.fix(this.sent));
        } finally {
          hide?.();
        }
      }
    } catch (error) {
      console.error("Visual Agent Map cross proofread", error);
    }
    for (const [id, start] of this.charts)
      if (!signal.aborted)
        await start(this.notes.get(id)!.now, signal).catch(error =>
          console.error("Visual Agent Map batch charts", error)
        );
  }

  /** The settled figures a card's own proofread took out; one that its owner lost is no longer settled. */
  private figures(): { valid: CrossFigure[]; lost: Set<string> } {
    const all = this.settled();
    const lost = lostFigures(all, this.notes);
    return {
      valid: all.filter(figure => !lost.some(([id, item]) => item === figure && id === figure.card)),
      lost: new Set(lost.map(([id, figure]) => JSON.stringify([id, figure.name])))
    };
  }

  private ask(): { reply: Promise<CrossIssue[] | ProofSkipReason>; lost: Set<string> } {
    const { base, tree, titleOf, signal } = this.input;
    const { valid, lost } = this.figures();
    const cards = this.ids.flatMap((id): CrossCard[] => {
      const note = this.notes.get(id)?.now;
      const parentId = tree.find(node => node.id === id)?.parentId ?? null;
      return note ? [{ id, title: titleOf(id), parentId, summary: note.summary, detail: note.detail }] : [];
    });
    const { usageMapPath, model, reasoning } = base;
    const language = base.contentLanguage ?? base.language;
    return { reply: this.ports.ask({ usageMapPath, model, reasoning, language, cards, figures: valid }, signal), lost };
  }

  private async fix(sent: NonNullable<CrossProofread["sent"]>): Promise<ResearchProofOutcome> {
    const { signal } = this.input;
    const outcome: ResearchProofOutcome = { fixed: 0, unverified: 0, unreadable: 0, unchanged: 0, noSources: false };
    let issues = await sent.reply;
    // The reply is about a figure that is gone since: asked again about the notes as they are, once (nothing changes them now).
    if (typeof issues !== "string" && !signal.aborted && [...this.figures().lost].some(item => !sent.lost.has(item)))
      issues = await this.ask().reply;
    if (typeof issues === "string") return { ...outcome, skipped: { phase: "proof", reason: issues } };
    const { valid } = this.figures();
    for (const [id, note] of this.notes)
      for (const issue of issues) {
        if (issue.id !== id || signal.aborted) continue;
        const others = [...this.notes].flatMap(([other, item]) => (other === id ? [] : [item.now]));
        const after = await this.ports.apply(id, note.now, issue, { figures: valid, others }, signal);
        if (!after) continue;
        note.now = after;
        outcome.fixed++;
      }
    outcome.unchanged = issues.length - outcome.fixed;
    return outcome;
  }
}

/**
 * The proofread between the cards of each knowledge tree of a batch: they are written at the same time from one outline, each from its own
 * sources, so nothing else makes them agree.
 */
export class KnowledgeChecks {
  private readonly cross = new Map<string, CrossProofread>();

  constructor(ids: readonly string[], input: CrossInput, ports: CrossPorts) {
    const parents = new Map(input.tree.map(node => [node.id, node.parentId]));
    const trees = new Map<string, string[]>();
    for (const id of ids) {
      let root = id;
      for (let up = parents.get(root); up; up = parents.get(root)) root = up;
      trees.set(root, [...(trees.get(root) ?? []), id]);
    }
    for (const cards of trees.values()) {
      if (cards.length < 2) continue;
      const cross = new CrossProofread(cards, () => [], input, ports);
      for (const id of cards) this.cross.set(id, cross);
    }
  }
  watch(id: string): CardWatch | undefined {
    return this.cross.get(id)?.watch(id);
  }
  end(id: string): void {
    this.cross.get(id)?.end(id);
  }
  async finish(): Promise<void> {
    await Promise.all([...new Set(this.cross.values())].map(cross => cross.finish()));
  }
}

/** A parent written from the settled figures and the look-ups of the cards below, at the same time as those cards. */
export interface StagedParent {
  planBrief: string;
  /** Absent when no card below was looked up: the parent is then written from the cards it reads. */
  lookup?: TaskContext["lookup"];
  /** The batch cards below it: their notes are being written now, so they are neither read nor compared. */
  below: ReadonlySet<string>;
  /** Every look-up below it searched the web and brought something. */
  lookedUp: boolean;
  around: (ask: () => Promise<AiResult>, signal: AbortSignal) => Promise<AiResult>;
  saved: () => void;
  /** Set when the draft was dropped and the cards below have ended: the parent is integrated again in the present way. */
  redo: boolean;
}

/**
 * The fast flow of one planned batch: the look-ups of all its cards at once, one figures call per group, every note written at
 * the same time and saved in order. The order itself is `ResearchStages` (one per tree); this connects it to the runs.
 */
export class ResearchFlow {
  private readonly stages = new Map<string, ResearchStages>();
  /** Cards of the flow that go the present way from the start. */
  private readonly late = new Set<string>();
  private readonly cross = new Map<string, CrossProofread>();
  private readonly looks = new Map<string, () => Promise<LookupResult>>();
  /** Settles when the card's run in this batch is over, however it ended. */
  private readonly ends = new Map<string, { promise: Promise<void>; resolve: () => void }>();

  constructor(private readonly input: ResearchFlowInput) {
    const { session, batchIds } = input;
    const batch = new Set(batchIds);
    const trees = new Map<unknown, string[]>();
    for (const id of batchIds) {
      let resolve = (): void => {};
      const promise = new Promise<void>(done => (resolve = done));
      this.ends.set(id, { promise, resolve });
      const plan = session.planOf(id)?.plan;
      if (plan) trees.set(plan, [...(trees.get(plan) ?? []), id]);
    }
    for (const ids of trees.values()) {
      const { plan, modes } = session.planOf(ids[0])!;
      if (input.cross) {
        const figures = (): CrossFigure[] =>
          ids
            .map(id => this.stages.get(id))
            .find(Boolean)
            ?.settledFigures() ?? [];
        const cross = new CrossProofread(ids, figures, input, input.cross);
        for (const id of ids) this.cross.set(id, cross);
      }
      const before = (id: string): string[] => session.prerequisitesOf(id).filter(other => batch.has(other));
      // A parent that cites a card of the batch it does not wait for would read it while it is written.
      const cites = (id: string): boolean =>
        session.modeOf(id) === "integrate" &&
        input.basisOf(id).some(other => batch.has(other) && !before(id).includes(other));
      const stages = new ResearchStages({
        plan,
        tree: input.tree,
        batchIds: ids,
        modes,
        lookup: id => this.looks.get(id)?.() ?? Promise.reject(abortError()),
        settle: (group, signal) =>
          retryOverloaded(signal, () =>
            input.ports.settle(
              {
                ...input.base,
                plan,
                ids: group.ids,
                titleOf: input.titleOf,
                written: session.outsideNotes(group.ids[0], input.titleOf),
                lookups: new Map([...group.lookups].map(([id, lookup]) => [id, lookup.text]))
              },
              signal
            )
          )
      });
      const flow = ids.filter(id => stages.inFlow(id));
      for (const id of flow) this.stages.set(id, stages);
      // A card of the plan that is not in this batch never runs: the briefs name it as skipped.
      for (const id of flow)
        for (const other of session.prerequisitesOf(id))
          if (!batch.has(other) && !session.outcomeOf(other)) session.settle(other, "skipped");
      // The present order too: it cites such a card, or builds on a card of the batch that is not in the flow and must have ended first.
      for (const id of flow)
        if (cites(id) || before(id).some(other => !stages.inFlow(other))) {
          this.late.add(id);
          stages.done(id, false);
        }
      if (input.signal.aborted) stages.stop();
      else input.signal.addEventListener("abort", () => stages.stop(), { once: true });
    }
  }

  has(id: string): boolean {
    return this.stages.has(id);
  }

  /** A parent stays queued until it can be written: with the settled figures, or after the cards below in the present way. */
  gate(id: string): Promise<void> | undefined {
    if (!this.has(id) || this.input.session.modeOf(id) !== "integrate") return undefined;
    return this.ready(id, this.input.signal)
      .then(ready => (ready.kind === "settled" ? undefined : this.upstreamEnded(id, this.input.signal)))
      .catch(() => undefined);
  }

  /** Its note is saved and proofread (only a picture search is left): the cards that wait for it go on. */
  textFinal(id: string): void {
    this.ends.get(id)?.resolve();
  }

  /** The card's run is over: a card that was not saved with the settled figures lets the others go on without it. */
  end(id: string): void {
    this.stages.get(id)?.done(id, false);
    this.ends.get(id)?.resolve();
    this.cross.get(id)?.end(id);
  }

  /** Undefined: no cross proofread follows this card, so its charts start as for any card. */
  watch(id: string): CardWatch | undefined {
    return this.cross.get(id)?.watch(id);
  }

  /** After the last run: the fixes of the cross proofread, then the charts. Never rejects; the batch runs until it is over. */
  async finish(): Promise<void> {
    await Promise.all([...new Set(this.cross.values())].map(cross => cross.finish()));
  }

  /** The stages of one researched card; `presentBrief` is called only when the cards it waits for have ended. */
  research(id: string, language: ContentLanguage, presentBrief: () => string): StagedResearch {
    const { session, titleOf } = this.input;
    return {
      look: async (lookUp, signal) => {
        // Ended as soon as the look-up is of no more use: the group went the present way while this card was still looking.
        const own = new AbortController();
        const stop = (): void => own.abort();
        signal.addEventListener("abort", stop, { once: true });
        this.looks.set(id, () =>
          own.signal.aborted || signal.aborted
            ? Promise.reject(abortError())
            : lookUp(session.lookupScope(id, titleOf, language), own.signal)
        );
        try {
          void this.stages.get(id)?.look(id);
          const ready = await this.ready(id, signal);
          if (ready.kind !== "settled") return null;
          return {
            planBrief: session.brief(id, titleOf, language, ready.figures),
            lookup: ready.lookups.find(item => item.id === id)!.lookup
          };
        } finally {
          signal.removeEventListener("abort", stop);
          own.abort();
        }
      },
      maySave: signal => this.maySave(id, signal),
      present: async signal => {
        await this.goPresent(id, signal);
        return { planBrief: presentBrief() };
      },
      // Saved without one of its own settled figures: nothing may cite them from it.
      saved: note => {
        const stages = this.stages.get(id);
        const own = stages?.settledFigures().filter(figure => figure.card === id) ?? [];
        const absent = absentFigures(own, note).map(figure => figure.name);
        stages?.done(id, !absent.length);
        return absent;
      }
    };
  }

  /** What a parent is written from, or undefined when it goes the present way (the cards below have ended then). */
  async parent(id: string, language: ContentLanguage, signal: AbortSignal): Promise<StagedParent | undefined> {
    const { session, titleOf } = this.input;
    const ready = await this.ready(id, signal);
    if (ready.kind !== "settled") {
      await this.goPresent(id, signal);
      return undefined;
    }
    const parents = new Map(this.input.tree.map(node => [node.id, node.parentId]));
    const isBelow = (other: string): boolean => {
      const parent = parents.get(other);
      return !!parent && (parent === id || isBelow(parent));
    };
    // What it needs from elsewhere comes with the settled figures: only the cards below it are its material.
    const below = new Set(this.input.batchIds.filter(isBelow));
    // A look-up that brought nothing (web switched off) is no material.
    const beneath = ready.lookups.filter(item => below.has(item.id));
    const lookups = beneath.filter(item => item.lookup.text);
    const staged: StagedParent = {
      planBrief: session.brief(id, titleOf, language, ready.figures),
      ...(lookups.length
        ? {
            lookup: {
              text: lookups.map(item => `${cleanPlanField(titleOf(item.id), 120)}\n${item.lookup.text}`).join("\n\n"),
              webEvents: lookups.flatMap(item => item.lookup.webEvents),
              ...(lookups.some(item => item.lookup.quotes?.length)
                ? { quotes: lookups.flatMap(item => item.lookup.quotes ?? []) }
                : {}),
              ...(lookups.some(item => item.lookup.records?.length)
                ? { records: lookups.flatMap(item => item.lookup.records ?? []) }
                : {}),
              ...(lookups.some(item => item.lookup.searchedPages)
                ? { searchedPages: lookups.flatMap(item => item.lookup.searchedPages ?? []) }
                : {})
            }
          }
        : {}),
      below,
      lookedUp:
        beneath.length > 0 &&
        beneath.every(
          item => item.lookup.text && item.lookup.webEvents.some(event => event.method === "item/completed")
        ),
      around: async (ask, askSignal) => {
        try {
          const draft = await ask();
          if (await this.maySave(id, askSignal)) return draft;
        } catch (error) {
          if (!isLookupOverBudget(error)) throw error;
        }
        await this.goPresent(id, askSignal);
        staged.redo = true;
        throw abortError();
      },
      saved: () => this.stages.get(id)?.done(id, true),
      redo: false
    };
    return staged;
  }

  private async ready(id: string, signal: AbortSignal): Promise<StageResult> {
    if (this.late.has(id)) return { kind: "present" };
    const ready = await untilAborted(signal, this.stages.get(id)!.ready(id));
    if (ready.kind === "stopped") throw abortError();
    return ready;
  }

  private async maySave(id: string, signal: AbortSignal): Promise<boolean> {
    const answer = await untilAborted(signal, this.stages.get(id)!.maySave(id));
    if (answer === "stopped") throw abortError();
    return answer === "save";
  }

  /** The others hear at once that this card will not bring the settled figures; then it waits for what it builds on. */
  private async goPresent(id: string, signal: AbortSignal): Promise<void> {
    this.stages.get(id)?.done(id, false);
    await this.upstreamEnded(id, signal);
  }

  private async upstreamEnded(id: string, signal: AbortSignal): Promise<void> {
    const { session, waitForEnds, cited } = this.input;
    const before = (other: string): string[] => [...session.prerequisitesOf(other), ...(cited.get(other) ?? [])];
    const ends = before(id).flatMap(other => this.ends.get(other)?.promise ?? []);
    // A queued card waits for its own prerequisites: they count too.
    const all = new Set(before(id));
    for (const other of all) for (const next of before(other)) all.add(next);
    await waitForEnds(id, [...all], untilAborted(signal, Promise.all(ends)), signal);
    if (signal.aborted) throw abortError();
  }
}
