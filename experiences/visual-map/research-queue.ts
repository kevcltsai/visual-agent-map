import { type ShallowExpansionCoordinator } from "./expansion-batch";
import { type ResearchBatchResult } from "./multi-research";

/** What a research is asked to do. */
export interface Asked {
  quick: boolean;
  /** The words that go with it; empty: the card as a whole. */
  words: string;
  images: boolean;
  videos: boolean;
  /** The round of the chat it was asked in. */
  round: unknown;
  /** The program's own next round, not an answer to what the user just wrote. */
  going?: boolean;
}
/** A batch the chat asked for that has not ended: it runs, or waits for its turn. */
interface OpenBatch extends Asked {
  ids: ReadonlySet<string>;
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

  /**
   * The cards of `ids` a batch that has not ended already looks up, and how those batches come out. It has to be as thorough and to
   * do what is asked now: another question about the same card is a research of its own. Only a round the program goes on with by
   * itself takes an earlier round's research as it is, for it brings no new wish of the user.
   */
  covered(
    key: string,
    ids: readonly string[],
    asked: Asked
  ): { ids: string[]; outcomes: Promise<ResearchBatchResult>[] } {
    const does = (batch: OpenBatch): boolean =>
      (asked.going === true && batch.round !== asked.round) ||
      ((!asked.words || asked.words === batch.words) &&
        (!asked.images || batch.images) &&
        (!asked.videos || batch.videos));
    const able = (this.open.get(key) ?? []).filter(batch => (asked.quick || !batch.quick) && does(batch));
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
    batch: Asked & { ids: readonly string[] },
    start: () => Promise<ResearchBatchResult>,
    wanted: () => boolean
  ): Promise<ResearchBatchResult> {
    const before = this.open.get(key) ?? [];
    const outcome = this.busy(key) ? this.afterOthers(key, before.at(-1), start, wanted) : start();
    const entry: OpenBatch = { ...batch, ids: new Set(batch.ids), outcome };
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
