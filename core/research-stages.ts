import type { WebSearchEvent } from "../ai/types";
import type { FigureRecord } from "./figure-records";
import { isOverloaded } from "./overload-retry";
import { planPrerequisites, type SettledReport } from "./research-plan";
import type { SettledFigure } from "./steps/research-figures/step";
import type { RecheckFound } from "./steps/research-lookup/step";
import type { ResearchPlan } from "./steps/research-plan/step";

/** What one card's look-up found; the same shape as `TaskContext.lookup`. */
export interface LookupResult {
  text: string;
  webEvents: readonly WebSearchEvent[];
  quotes?: readonly { url: string; quote: string }[];
  records?: readonly FigureRecord[];
  searchedPages?: readonly { url: string; title: string }[];
  recheck?: RecheckFound;
}

export interface ResearchStagesInput {
  plan: ResearchPlan;
  tree: ReadonlyArray<{ id: string; parentId: string | null }>;
  batchIds: readonly string[];
  modes: ReadonlyMap<string, "research" | "integrate">;
  /** The look-up of one card; throws when it fails. */
  lookup(id: string, signal: AbortSignal): Promise<LookupResult>;
  /** The one figures call of one group (cards upstream first); throws when it fails. */
  settle(
    group: { ids: readonly string[]; lookups: ReadonlyMap<string, LookupResult> },
    signal: AbortSignal
  ): Promise<SettledFigure[]>;
}

/** What a card does when it is ready: write with the settled figures, write in the present order, or nothing (the batch stopped). */
export type StageResult =
  | {
      kind: "settled";
      /** The settled figures of the card and of the cards it waits for, by name (a withdrawn one is gone); pass it as `reported` and `settled` of the brief. */
      figures: ReadonlyMap<string, SettledReport>;
      /** The look-ups to write from: the card's own, or for a parent those of every card below. */
      lookups: ReadonlyArray<{ id: string; lookup: LookupResult }>;
    }
  | { kind: "present" }
  | { kind: "stopped" };

interface Group {
  ids: string[];
  state: "pending" | "settled" | "failed";
  lookups: Map<string, LookupResult>;
  figures: Map<string, SettledReport & { card: string }>;
  started: boolean;
}

/**
 * The stages of the fast flow for one batch, pure logic with the look-up and the figures call injected. Per card:
 * `await look(id)` (research cards), `await ready(id)`, write the draft as told, `await maySave(id)`, save, then `done(id, true)`. A card that ends any
 * other way (failed, stopped, busy, skipped, too long for its budget) calls `done(id, false)`; nobody waits for it forever.
 */
export class ResearchStages {
  private readonly groups: Group[] = [];
  private readonly groupOf = new Map<string, Group>();
  /** A parent's groups: the groups of every researched card below it. */
  private readonly parentGroups = new Map<string, Group[]>();
  /** Every card of the flow a card waits for, directly or not. */
  private readonly upstream = new Map<string, string[]>();
  private readonly ended = new Map<string, boolean>();
  private readonly watchers = new Set<() => boolean>();
  private readonly abort = new AbortController();
  private stopped = false;

  constructor(private readonly input: ResearchStagesInput) {
    const prerequisites = planPrerequisites(input.plan, input.tree, input.batchIds, input.modes);
    const research = input.batchIds.filter(id => input.modes.get(id) === "research");
    const link = new Map<string, Set<string>>(research.map(id => [id, new Set([id])]));
    for (const id of research)
      for (const need of prerequisites[id] ?? [])
        if (link.has(need)) {
          const merged = new Set([...(link.get(id) as Set<string>), ...(link.get(need) as Set<string>)]);
          for (const member of merged) link.set(member, merged);
        }
    const belowParent = new Set(
      input.batchIds.filter(id => input.modes.get(id) === "integrate").flatMap(id => prerequisites[id] ?? [])
    );
    for (const members of new Set(link.values())) {
      // A card takes part through `needs` or through a parent in the batch; a card with neither link stays out.
      if (members.size < 2 && ![...members].some(id => belowParent.has(id))) continue;
      const group: Group = {
        ids: this.upstreamFirst([...members], prerequisites),
        state: "pending",
        lookups: new Map(),
        figures: new Map(),
        started: false
      };
      this.groups.push(group);
      for (const id of members) this.groupOf.set(id, group);
    }
    for (const id of input.batchIds) {
      if (input.modes.get(id) !== "integrate") continue;
      const below = (prerequisites[id] ?? []).filter(item => input.modes.get(item) === "research");
      if (!below.length || below.some(item => !this.groupOf.has(item))) continue;
      this.parentGroups.set(id, [...new Set(below.map(item => this.groupOf.get(item) as Group))]);
    }
    for (const id of [...this.groupOf.keys(), ...this.parentGroups.keys()]) {
      const found = new Set<string>();
      const pending = [...(prerequisites[id] ?? [])];
      while (pending.length) {
        const next = pending.pop() as string;
        if (found.has(next) || !this.inFlow(next)) continue;
        found.add(next);
        pending.push(...(prerequisites[next] ?? []));
      }
      this.upstream.set(id, [...found]);
    }
  }

  /** Whether the card takes part in the fast flow; any other card runs in the present order. */
  inFlow(id: string): boolean {
    return this.groupOf.has(id) || this.parentGroups.has(id);
  }

  /** Every settled figure with the card it belongs to; one whose card was not saved with it is gone. */
  settledFigures(): Array<{ card: string; name: string; value: string; note: string }> {
    return this.groups.flatMap(group =>
      [...group.figures].map(([name, { card, value, note }]) => ({ card, name, value, note }))
    );
  }

  /** The look-up of a researched card, tried twice. Never throws; a failure sends the card's group to the present order. */
  async look(id: string): Promise<void> {
    const group = this.groupOf.get(id);
    if (!group || group.state !== "pending" || this.ended.has(id)) return;
    const result = await this.twice(signal => this.input.lookup(id, signal));
    if (this.stopped || group.state !== "pending") return;
    if (!result) return this.fail(group);
    group.lookups.set(id, result);
    if (group.ids.every(member => group.lookups.has(member)) && !group.started) {
      group.started = true;
      void this.settle(group);
    }
  }

  /**
   * Resolves when the card may start writing: its groups are settled (`settled`), a group failed or an upstream card already
   * ended without the settled figures (`present`), or the batch stopped. It does not wait for any upstream card to be saved.
   */
  ready(id: string): Promise<StageResult> {
    const groups = this.groupOf.has(id) ? [this.groupOf.get(id) as Group] : this.parentGroups.get(id);
    if (!groups) return Promise.resolve({ kind: "present" });
    const up = this.upstream.get(id) ?? [];
    return this.wait(() => {
      if (this.stopped) return { kind: "stopped" };
      if (groups.some(group => group.state === "failed") || up.some(item => this.ended.get(item) === false))
        return { kind: "present" };
      if (!groups.every(group => group.state === "settled")) return undefined;
      return {
        kind: "settled",
        figures: new Map(
          groups
            .flatMap(group => [...group.figures])
            // A card it does not wait for may still fail: its value would be cited from a note that does not hold it.
            .filter(([, item]) => item.card === id || up.includes(item.card))
            .map(([name, item]) => [name, { value: item.value, note: item.note, working: item.working }])
        ),
        lookups: groups.flatMap(group =>
          group.ids
            .filter(member => (this.groupOf.has(id) ? member === id : true))
            .map(member => ({ id: member, lookup: group.lookups.get(member) as LookupResult }))
        )
      };
    });
  }

  /**
   * Called with the finished draft in hand. `save` once every upstream card of the flow was saved with the settled figures;
   * `present` as soon as one ended without them (discard the draft and redo it in the present way); `stopped` on stop.
   * An upstream card's `done` never depends on a downstream card, so this cannot deadlock.
   */
  maySave(id: string): Promise<"save" | "present" | "stopped"> {
    const up = this.upstream.get(id) ?? [];
    return this.wait(() => {
      if (this.stopped) return "stopped";
      if (up.some(item => this.ended.get(item) === false)) return "present";
      return up.every(item => this.ended.get(item) === true) ? "save" : undefined;
    });
  }

  private wait<T>(check: () => T | undefined): Promise<T> {
    return new Promise(resolve => {
      const test = (): boolean => {
        const answer = check();
        if (answer === undefined) return false;
        resolve(answer);
        return true;
      };
      if (!test()) this.watchers.add(test);
    });
  }

  /**
   * Called right after the card's note was saved (before its proofread), or when its run ends without saving. `usedSettled` is true only when the note was saved with the settled figures. Otherwise its figures are
   * withdrawn, a group still waiting for its look-up goes to the present order, and what is downstream will not write a draft.
   */
  done(id: string, usedSettled: boolean): void {
    if (this.ended.has(id) || !this.inFlow(id)) return;
    this.ended.set(id, usedSettled);
    const group = this.groupOf.get(id);
    if (group && !usedSettled) {
      for (const [name, figure] of group.figures) if (figure.card === id) group.figures.delete(name);
      if (group.state === "pending") group.state = "failed";
    }
    this.changed();
  }

  /** Every wait ends at once; nothing more is called or written. */
  stop(): void {
    this.stopped = true;
    this.abort.abort();
    this.changed();
  }

  private fail(group: Group): void {
    group.state = "failed";
    this.changed();
  }

  private changed(): void {
    for (const test of [...this.watchers]) if (test()) this.watchers.delete(test);
  }

  /** One more try after a failure, unless the batch stopped. */
  private async twice<T>(call: (signal: AbortSignal) => Promise<T>): Promise<T | undefined> {
    for (let attempt = 0; attempt < 2 && !this.stopped; attempt++)
      try {
        return await call(this.abort.signal);
      } catch (error) {
        // Its waits are used up: a second round would only double them.
        if (isOverloaded(error)) break;
      }
    return undefined;
  }

  private async settle(group: Group): Promise<void> {
    const assigned = new Map(
      group.ids.map(id => [
        id,
        new Set(this.input.plan.figures.filter(item => item.owner === id).map(item => item.name))
      ])
    );
    if (![...assigned.values()].some(names => names.size)) {
      group.state = "settled";
      return this.changed();
    }
    const figures = await this.twice(async signal => {
      const reply = await this.input.settle({ ids: group.ids, lookups: group.lookups }, signal);
      const kept = reply.filter(item => assigned.get(item.card)?.has(item.name));
      if (!kept.length) throw new Error("no planned figure was settled");
      return kept;
    });
    if (this.stopped || group.state !== "pending") return;
    if (!figures) return this.fail(group);
    for (const item of figures)
      if (!group.figures.has(item.name))
        group.figures.set(item.name, { card: item.card, value: item.value, note: item.note, working: item.working });
    group.state = "settled";
    this.changed();
  }

  private upstreamFirst(ids: string[], prerequisites: Record<string, string[]>): string[] {
    const out: string[] = [];
    const visit = (id: string): void => {
      if (out.includes(id) || !ids.includes(id)) return;
      for (const need of prerequisites[id] ?? []) visit(need);
      out.push(id);
    };
    ids.forEach(visit);
    return out;
  }
}
