import { isLookupOverBudget } from "../../ai/context-builder";
import type { AiResult, TaskContext } from "../../ai/types";
import { abortError, untilAborted } from "../../core/abort";
import { retryOverloaded } from "../../core/overload-retry";
import type { ResearchPlanSession } from "../../core/research-plan";
import { ResearchStages, type LookupResult, type StageResult } from "../../core/research-stages";
import type { ResearchFiguresRequest } from "../../core/steps/research-figures/step";
import { cleanPlanField } from "../../core/steps/research-plan/step";
import type { ContentLanguage } from "../../i18n";
import type { StagedResearch, StagePorts } from "./topic-run";

export interface ResearchFlowInput {
  session: ResearchPlanSession;
  batchIds: readonly string[];
  tree: ReadonlyArray<{ id: string; parentId: string | null }>;
  /** The cards a parent is integrated from (its subtopics and, for a final question, the cards it cites). */
  basisOf: (id: string) => readonly string[];
  titleOf: (id: string) => string;
  ports: Pick<StagePorts, "settle">;
  base: Pick<ResearchFiguresRequest, "usageMapPath" | "language" | "contentLanguage" | "model" | "reasoning">;
  signal: AbortSignal;
}

/** A parent written from the settled figures and the look-ups of the cards below, at the same time as those cards. */
export interface StagedParent {
  planBrief: string;
  /** Absent when no card below was looked up: the parent is then written from the cards it reads. */
  lookup?: TaskContext["lookup"];
  /** The batch cards below it: their notes are being written now, so they are neither read nor compared. */
  below: ReadonlySet<string>;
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
      const before = (id: string): string[] => session.prerequisitesOf(id).filter(other => batch.has(other));
      // A parent that cites a card of the batch it does not wait for would read it while it is written: the present order.
      const cites = (id: string): boolean =>
        session.modeOf(id) === "integrate" &&
        input.basisOf(id).some(other => batch.has(other) && !before(id).includes(other));
      if (ids.some(cites)) continue;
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
      // It builds on a card of the batch that is not in the flow: that card must have ended first.
      for (const id of flow)
        if (before(id).some(other => !stages.inFlow(other))) {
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

  /** The card's run is over: a card that was not saved with the settled figures lets the others go on without it. */
  end(id: string): void {
    this.stages.get(id)?.done(id, false);
    this.ends.get(id)?.resolve();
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
      saved: () => this.stages.get(id)?.done(id, true)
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
    const lookups = ready.lookups.filter(item => below.has(item.id));
    const staged: StagedParent = {
      planBrief: session.brief(id, titleOf, language, ready.figures),
      ...(lookups.length
        ? {
            lookup: {
              text: lookups.map(item => `${cleanPlanField(titleOf(item.id), 120)}\n${item.lookup.text}`).join("\n\n"),
              webEvents: lookups.flatMap(item => item.lookup.webEvents)
            }
          }
        : {}),
      below,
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
    const ends = this.input.session.prerequisitesOf(id).flatMap(other => this.ends.get(other)?.promise ?? []);
    await untilAborted(signal, Promise.all(ends));
  }
}
