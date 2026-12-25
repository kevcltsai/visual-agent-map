import { type ShallowExpansionCoordinator } from "./expansion-batch";
import { type ResearchBatchResult } from "./multi-research";

/** A batch the chat asked for that has not ended: it runs, or waits for its turn. */
interface OpenBatch {
  ids: ReadonlySet<string>;
  quick: boolean;
  outcome: Promise<ResearchBatchResult>;
}
type Coordinator = Pick<ShallowExpansionCoordinator, "isRunning" | "stateOf" | "whenEnded">;

/**
 * The research the chat asks for on a map that already researches: one batch runs at a time, so the next one waits for its turn.
 * Turning it down instead cost a whole AI round that did nothing, and a continuation went on without waiting for the research.
 */
export class ResearchQueue {
  constructor(private readonly coordinator: () => Coordinator) {}
  /** Per coordinator key, in the order asked. */
  private readonly open = new Map<string, OpenBatch[]>();

  /** The cards of `ids` a batch that has not ended already looks up (at least as thoroughly), and how those batches come out. */
  covered(
    key: string,
    ids: readonly string[],
    quick: boolean
  ): { ids: string[]; outcomes: Promise<ResearchBatchResult>[] } {
    const able = (this.open.get(key) ?? []).filter(batch => quick || !batch.quick);
    const found = ids.filter(id => able.some(batch => batch.ids.has(id)));
    return {
      ids: found,
      outcomes: able.filter(batch => found.some(id => batch.ids.has(id))).map(batch => batch.outcome)
    };
  }

  /** Whether a batch asked for now would have to wait. */
  busy(key: string): boolean {
    return !!this.open.get(key)?.length || this.coordinator().isRunning(key);
  }

  /**
   * Starts the batch at once, or after everything asked for before it. It never starts when what it waited for was stopped
   * (Stop means the research, not only the batch of the moment) or when it is not `wanted` any more.
   */
  enter(
    key: string,
    batch: { ids: readonly string[]; quick: boolean },
    start: () => Promise<ResearchBatchResult>,
    wanted: () => boolean
  ): Promise<ResearchBatchResult> {
    const before = this.open.get(key) ?? [];
    const outcome = this.busy(key) ? this.afterOthers(key, before.at(-1), start, wanted) : start();
    const entry: OpenBatch = { ids: new Set(batch.ids), quick: batch.quick, outcome };
    this.open.set(key, [...before, entry]);
    const leave = (): void => {
      const left = (this.open.get(key) ?? []).filter(other => other !== entry);
      if (left.length) this.open.set(key, left);
      else this.open.delete(key);
    };
    outcome.then(leave, leave);
    return outcome;
  }

  private async afterOthers(
    key: string,
    ahead: OpenBatch | undefined,
    start: () => Promise<ResearchBatchResult>,
    wanted: () => boolean
  ): Promise<ResearchBatchResult> {
    const coordinator = this.coordinator();
    const running = coordinator.isRunning(key);
    const seen = coordinator.stateOf(key);
    await ahead?.outcome.catch(() => undefined);
    while (coordinator.isRunning(key)) await coordinator.whenEnded(key);
    const last = coordinator.stateOf(key);
    // An old batch that was stopped before this one was asked for says nothing about it.
    const stopped = last?.status === "stopped" && (running || last !== seen);
    return stopped || !wanted() ? { kind: "not_started" } : start();
  }
}
