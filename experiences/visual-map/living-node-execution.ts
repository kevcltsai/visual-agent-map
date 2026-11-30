import { shouldRunLivingNode, type LivingNodePlan } from "./living-node-plan";

export type LivingValidity = "none" | "valid" | "stale";
export type LivingSettlement = "changed" | "no-change" | "reused" | "failed" | "blocked" | "cancelled" | "not-run";

export interface LivingDispatchState {
  validity: LivingValidity;
  locked: boolean;
  /** False when the original execution snapshot is no longer applicable. */
  current: boolean;
}

export interface LivingExecutionPort {
  signal: AbortSignal;
  /** Re-read after upstream settlement; must evaluate derived staleness against actual output revisions. */
  inspect(id: string): Promise<LivingDispatchState>;
  /** Must validate the frozen execution snapshot and commit atomically, or throw without writing. */
  execute(id: string, signal: AbortSignal): Promise<"changed" | "no-change">;
  /** A read-only observation of progress; never a knowledge write. */
  onSettled?(id: string, result: LivingSettlement): void;
}

const usable = (state: LivingSettlement | undefined): boolean =>
  state === "changed" || state === "no-change" || state === "reused";

/** At most this many AI cards of one round run at once (the same cap as the research pool). */
export const LIVING_RUN_CONCURRENCY = 9;

/**
 * Dependency-aware parallel dispatch: a card starts once every card it depends on has settled, with at most
 * {@link LIVING_RUN_CONCURRENCY} running at once. The port owns snapshots, provider cancellation and the atomic commit boundary.
 */
export async function executeLivingPlan(
  plan: LivingNodePlan,
  port: LivingExecutionPort,
  concurrency = LIVING_RUN_CONCURRENCY
) {
  const results = new Map<string, LivingSettlement>();
  const settle = (id: string, result: LivingSettlement): void => {
    results.set(id, result);
    try {
      port.onSettled?.(id, result);
    } catch {
      // A repaint failure cannot turn a committed result into a failed AI run.
    }
  };
  for (const id of plan.blocked.keys()) settle(id, "blocked");
  for (const id of plan.lockedTargets) settle(id, "not-run");
  const frozen = new Set(plan.frozen);
  let free = Math.max(1, concurrency);
  const waiting: (() => void)[] = [];
  const slot = async (): Promise<void> => {
    if (free > 0) {
      free--;
      return;
    }
    await new Promise<void>(resolve => waiting.push(resolve));
  };
  const release = (): void => {
    const next = waiting.shift();
    if (next) next();
    else free++;
  };
  const runOne = async (item: LivingNodePlan["order"][number]): Promise<void> => {
    if (port.signal.aborted) {
      settle(item.id, "not-run");
      return;
    }
    try {
      let blocked = false;
      for (const dep of plan.dependencies.get(item.id) ?? []) {
        if (frozen.has(dep)) {
          const state = await port.inspect(dep);
          if (!state.current || !state.locked || state.validity === "none") {
            blocked = true;
            break;
          }
        } else if (!usable(results.get(dep))) {
          blocked = true;
          break;
        }
      }
      if (port.signal.aborted) {
        settle(item.id, "not-run");
        return;
      }
      if (blocked) {
        settle(item.id, "blocked");
        return;
      }
      const state = await port.inspect(item.id);
      if (port.signal.aborted) {
        settle(item.id, "not-run");
        return;
      }
      if (!state.current || state.locked) {
        settle(item.id, "blocked");
        return;
      }
      if (!shouldRunLivingNode(item.forced, state.validity)) {
        settle(item.id, "reused");
        return;
      }
      // A returned success denotes an already committed result. Stop cannot undo that commit.
      const result = await port.execute(item.id, port.signal);
      settle(item.id, result);
    } catch {
      settle(item.id, port.signal.aborted ? "cancelled" : "failed");
    }
  };
  // `order` is in dependency order, so every dependency in the round already has its promise when its consumer is scheduled.
  const settled = new Map<string, Promise<void>>();
  for (const item of plan.order) {
    const deps = (plan.dependencies.get(item.id) ?? [])
      .map(dep => settled.get(dep))
      .filter((dep): dep is Promise<void> => dep !== undefined);
    settled.set(
      item.id,
      Promise.all(deps).then(async () => {
        await slot();
        try {
          await runOne(item);
        } finally {
          release();
        }
      })
    );
  }
  await Promise.all(settled.values());
  return results;
}
