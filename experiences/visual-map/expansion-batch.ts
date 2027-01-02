import { movedPaths, PathMap, PathSet } from "../../core/moved-paths";
import type { MapNode } from "../../map-model";

/** How many children of one batch hold a slot (are writing) at the same time (argument research allows up to 9). */
export const MAX_BATCH_CONCURRENCY = 12;

/** Thrown by a card's run when the user stopped this card alone: it is neither written nor failed, and the batch goes on. */
export class CardStopped extends Error {
  override name = "CardStopped";
}
export const isCardStopped = (error: unknown): boolean => (error as Error | null)?.name === "CardStopped";

export interface ExpansionBatchState {
  parentPath: string;
  controller: AbortController;
  total: number;
  /** Children processed (succeeded, failed, skipped or aborted). */
  completed: number;
  /** Children that finished successfully (accepted, not aborted, not skipped). */
  succeeded: number;
  currentPath?: string;
  /** Children running now, in start order; emptied when the batch ends. */
  runningPaths: string[];
  /** Children waiting for a free slot, in run order; emptied when the batch stops. */
  queuedPaths: string[];
  failures: string[];
  /** Note paths of children that threw while the batch was not aborted, parallel to `failures`. */
  failedPaths: string[];
  /** Note paths of children the user stopped one by one while the batch went on. */
  stoppedPaths: string[];
  status: "running" | "stopped" | "completed";
}

/** Optional extras of a batch: a step that runs once before any card starts, and which cards each card waits for. */
export interface ExpansionBatchPlan {
  /** Runs after the batch is `running` and before any card starts. A throw (not caused by a stop) fails every card with no start. */
  prepare?: (signal: AbortSignal) => Promise<void>;
  /** The note paths a card waits for. A prerequisite ends when it succeeded, failed, was skipped or never ran. Unknown paths and self edges are ignored. */
  after?: (child: MapNode) => readonly string[];
  /** Asked once per card after `prepare`: a card with a promise stays queued, without a slot, until it resolves (it never rejects). */
  gate?: (child: MapNode) => Promise<void> | undefined;
  /** Runs after the last card ended, stopped or not, while the batch is still `running` (it never rejects and ends with a stop). */
  finish?: () => Promise<void>;
}

/**
 * Stable topological order over `after`: cards keep their given order unless a prerequisite comes later. When nothing is
 * left that is free (a cycle), the first remaining card goes next with its not yet placed prerequisites dropped, so the order
 * always exists. Returns the order and, per path, the prerequisites that remain.
 */
function runOrder(
  children: MapNode[],
  after: (child: MapNode) => readonly string[]
): { order: MapNode[]; waits: Map<string, string[]> } {
  const paths = new Set(children.map(child => child.path));
  const wanted = new Map(
    children.map(child => [
      child.path,
      [...new Set(after(child))].filter(path => paths.has(path) && path !== child.path)
    ])
  );
  const placed = new Set<string>();
  const order: MapNode[] = [];
  const waits = new Map<string, string[]>();
  let rest = children;
  while (rest.length) {
    const free = rest.find(child => (wanted.get(child.path) ?? []).every(path => placed.has(path))) ?? rest[0];
    waits.set(
      free.path,
      (wanted.get(free.path) ?? []).filter(path => placed.has(path))
    );
    placed.add(free.path);
    order.push(free);
    rest = rest.filter(child => child !== free);
  }
  return { order, waits };
}

/**
 * Runs one card of a batch; `accepted` is called once its request was accepted. `saved` is called once its note is written:
 * the card gives up its slot to the next one and goes on (proofread, picture). `ready` is called once the text is final (saved and
 * proofread, only pictures can still be added): the cards that wait for it go on. It has ended only when the promise settles.
 */
export type CardRun = (
  child: MapNode,
  signal: AbortSignal,
  accepted: () => void,
  saved: () => void,
  ready: () => void
) => Promise<void | "skipped" | "written">;

export class ShallowExpansionCoordinator {
  constructor(
    private readonly activeTasks: Map<string, AbortController>,
    private readonly states: Map<string, ExpansionBatchState>
  ) {}
  /** Who waits for the end of a running batch, by key. */
  private readonly waiting = new PathMap<(() => void)[]>();

  async start(
    parentPath: string,
    children: MapNode[],
    startChild: CardRun,
    changed: () => void,
    externalSignal?: AbortSignal,
    extras?: ExpansionBatchPlan
  ): Promise<void> {
    if (this.isRunning(parentPath)) throw new Error("Shallow research is already running for this topic.");
    const controller = new AbortController();
    const state: ExpansionBatchState = {
      parentPath,
      controller,
      total: children.length,
      completed: 0,
      succeeded: 0,
      queuedPaths: children.map(child => child.path),
      runningPaths: [],
      failures: [],
      failedPaths: [],
      stoppedPaths: [],
      status: "running"
    };
    this.activeTasks.set(parentPath, controller);
    const abortFromOwner = (): void => controller.abort();
    if (externalSignal?.aborted) controller.abort();
    else externalSignal?.addEventListener("abort", abortFromOwner, { once: true });
    // Last in the list, also when these cards ran before: who asks what a card failed in last reads the order.
    this.states.delete(parentPath);
    this.states.set(parentPath, state);
    changed();
    let acceptFirst: () => void = () => {};
    let rejectFirst: (error: unknown) => void = () => {};
    const accepted = new Promise<void>((resolve, reject) => {
      acceptFirst = resolve;
      rejectFirst = reject;
    });
    void (async () => {
      let dispatchAccepted = false;
      let queue = [...children];
      // By path, and a rename of the map in the middle changes the path of every card: what was put in before it is found after it.
      let waits = new PathMap<string[]>();
      // Settles when a card's text is final, or it has ended for good (failed, skipped, never run); cards that wait for it hear it.
      const release = new PathMap<() => void>();
      const readyPromise = new PathMap<Promise<void>>();
      for (const child of children)
        readyPromise.set(child.path, new Promise<void>(resolve => release.set(child.path, resolve)));
      const aborted = new Promise<void>(resolve =>
        controller.signal.aborted
          ? resolve()
          : controller.signal.addEventListener("abort", () => resolve(), { once: true })
      );
      const runningPaths = new PathSet();
      const readyPaths = new PathSet();
      const makeReady = (path: string): void => {
        readyPaths.add(path);
        release.get(path)?.();
      };
      // The cards still behind their gate (`extras.gate`).
      const gates = new PathMap<Promise<void>>();
      const updateCurrent = (): void => {
        state.runningPaths = [...runningPaths];
        state.currentPath = state.runningPaths[0];
        changed();
      };
      /** One card from its start to its end; `saved` frees its slot earlier. */
      const runCard = async (child: MapNode, saved: () => void): Promise<void> => {
        let acceptedChild = false;
        try {
          const outcome = await startChild(
            child,
            controller.signal,
            () => {
              acceptedChild = true;
              if (!dispatchAccepted) {
                dispatchAccepted = true;
                externalSignal?.removeEventListener("abort", abortFromOwner);
                acceptFirst();
              }
            },
            saved,
            () => makeReady(child.path)
          );
          if (!acceptedChild) throw new Error("Shallow research did not start.");
          if (outcome !== "skipped" && (outcome === "written" || !controller.signal.aborted)) state.succeeded++;
        } catch (error) {
          if (isCardStopped(error) && !controller.signal.aborted) state.stoppedPaths.push(child.path);
          else if (!controller.signal.aborted) {
            const message = error instanceof Error ? error.message : String(error);
            state.failures.push(`${child.path}: ${message}`);
            state.failedPaths.push(child.path);
          }
        } finally {
          state.completed++;
          runningPaths.delete(child.path);
          makeReady(child.path);
          updateCurrent();
        }
      };
      // Every started card, also one that gave up its slot: the batch ends after the last of them.
      const cards: Promise<void>[] = [];
      const worker = async (): Promise<void> => {
        // `running` ends the loop too: after a throw outside a card the batch is over and nothing is left to wait for.
        while (queue.length && !controller.signal.aborted && state.status === "running") {
          // The first card with nothing left to wait for: a card that still waits never holds a slot.
          const ready = queue.findIndex(
            child => !gates.has(child.path) && (waits.get(child.path) ?? []).every(path => readyPaths.has(path))
          );
          if (ready < 0) {
            const pending = [...runningPaths].filter(path => !readyPaths.has(path)).map(path => readyPromise.get(path));
            await Promise.race([...pending, ...gates.values(), aborted]);
            continue;
          }
          const [child] = queue.splice(ready, 1);
          state.queuedPaths = state.queuedPaths.filter(path => !movedPaths.same(path, child.path));
          runningPaths.add(child.path);
          updateCurrent();
          let free: () => void = () => {};
          const saved = new Promise<void>(resolve => (free = resolve));
          const card = runCard(child, free);
          // A throw from the card's own end (the redraw) is heard by `Promise.all(cards)`, not as an unhandled rejection.
          card.catch(() => undefined);
          cards.push(card);
          await Promise.race([card, saved]);
        }
      };
      try {
        let prepared = true;
        if (extras?.prepare) {
          try {
            await extras.prepare(controller.signal);
          } catch (error) {
            prepared = false;
            if (!controller.signal.aborted) {
              const message =
                error instanceof Error ? error.message : String((error as { message?: unknown })?.message ?? error);
              for (const child of children) {
                state.failures.push(`${child.path}: ${message}`);
                state.failedPaths.push(child.path);
              }
              state.completed = children.length;
            }
          }
        }
        if (prepared && !controller.signal.aborted) {
          if (extras?.after) {
            const sorted = runOrder(children, extras.after);
            queue = sorted.order;
            waits = new PathMap();
            for (const [path, others] of sorted.waits) waits.set(path, others);
            state.queuedPaths = queue.map(child => child.path);
          }
          for (const child of queue) {
            const opened = extras?.gate?.(child);
            if (opened)
              gates.set(
                child.path,
                opened.then(() => void gates.delete(child.path))
              );
          }
          await Promise.all(Array.from({ length: Math.min(MAX_BATCH_CONCURRENCY, queue.length) }, () => worker()));
          await Promise.all(cards);
          await extras?.finish?.();
        }
      } finally {
        for (const settle of release.values()) settle();
        state.status = controller.signal.aborted ? "stopped" : "completed";
        state.currentPath = undefined;
        state.runningPaths = [];
        state.queuedPaths = [];
        if (!dispatchAccepted) rejectFirst(new Error("Shallow research stopped before launch."));
        if (this.activeTasks.get(parentPath) === controller) this.activeTasks.delete(parentPath);
        for (const heard of this.waiting.get(parentPath) ?? []) heard();
        this.waiting.delete(parentPath);
        externalSignal?.removeEventListener("abort", abortFromOwner);
        changed();
      }
    })();
    return accepted;
  }

  stop(parentPath: string): void {
    const state = this.states.get(parentPath);
    if (!state) return;
    state.queuedPaths = [];
    state.controller.abort();
  }
  /** Whether a running batch is still waiting to start this note. */
  isQueued(path: string): boolean {
    for (const state of this.states.values())
      if (state.status === "running" && movedPaths.includes(state.queuedPaths, path)) return true;
    return false;
  }
  /** Whether any AI call or batch is on, for whatever card. */
  get anyRunning(): boolean {
    return this.activeTasks.size > 0 || [...this.states.values()].some(state => state.status === "running");
  }
  isRunning(parentPath: string): boolean {
    return this.states.get(parentPath)?.status === "running";
  }
  /** The batch that ran last under this key, or runs now. */
  stateOf(parentPath: string): ExpansionBatchState | undefined {
    return this.states.get(parentPath);
  }
  /** Resolves when the batch that runs under this key has ended; at once when none runs. */
  whenEnded(parentPath: string): Promise<void> {
    if (!this.isRunning(parentPath)) return Promise.resolve();
    return new Promise(resolve =>
      this.waiting.set(parentPath, [...(this.waiting.get(parentPath) ?? []), () => resolve()])
    );
  }
  stopAll(): void {
    for (const state of this.states.values())
      if (state.status === "running") {
        state.queuedPaths = [];
        state.controller.abort();
      }
  }
}
