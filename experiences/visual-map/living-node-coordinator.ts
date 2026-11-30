/** Shared per-vault coordinator. A formal round owns all of its potential target paths until settlement; paths never overlap. */
export interface LivingLease {
  readonly signal: AbortSignal;
  current(): boolean;
  stop(): void;
  release(): void;
}

interface ActiveLease {
  mapId: string;
  viewSession: string;
  paths: Set<string>;
  controller: AbortController;
  formal: boolean;
  /** The formal run this lease belongs to, so a Run Card that needs one of its paths can follow it. */
  run?: LivingRun;
}

/** Progress of one formal run on a map, shared by every view that shows the map. */
export type LivingRunEvent =
  /** `total` counts only the cards to process (`queued`); `excluded` (blocked before the start, locked) settle at once, outside it. */
  | { kind: "start"; total: number; excluded: readonly string[]; queued: readonly string[] }
  | { kind: "running"; id: string }
  | { kind: "settled"; id: string; result: string }
  | { kind: "failure"; id: string; reason: string }
  /** Trial cards are an execution boundary: `frozen` valid ones are used as-is, `blocked` ones block their dependents. */
  | { kind: "trial"; skipped: string[]; frozen: string[]; blocked: string[] }
  | { kind: "done"; error?: boolean };

/**
 * One formal run of a map. A map may have several at once when their cards do not overlap; a view or a Run that needs
 * cards one of them holds subscribes to it instead of starting another.
 * Any subscriber may cancel; leaving only unsubscribes, and the last one to leave cancels.
 */
export class LivingRun {
  readonly controller = new AbortController();
  private readonly events: LivingRunEvent[] = [];
  private readonly subscribers = new Set<(event: LivingRunEvent) => void>();
  private ended?: LivingRunEvent;

  constructor(private readonly onEnd: () => void) {}

  get signal(): AbortSignal {
    return this.controller.signal;
  }

  emit(event: LivingRunEvent): void {
    if (this.ended) return;
    if (event.kind === "done") this.ended = event;
    else this.events.push(event);
    for (const subscriber of [...this.subscribers]) {
      try {
        subscriber(event);
      } catch {
        // One view's repaint failure cannot affect the run or the other views.
      }
    }
    if (this.ended) this.onEnd();
  }

  /** Replays what already happened (its end too, for a run that ended meanwhile), then follows the run. Returns the leave function. */
  subscribe(subscriber: (event: LivingRunEvent) => void): () => void {
    this.subscribers.add(subscriber);
    for (const event of [...this.events]) subscriber(event);
    if (this.ended) subscriber(this.ended);
    return () => {
      if (!this.subscribers.delete(subscriber)) return;
      if (!this.subscribers.size && !this.ended) this.controller.abort();
    };
  }

  cancel(): void {
    this.controller.abort();
  }
}

/** A formal round could not take its paths; `holder` is the formal run holding one of them, when there is one. */
export class LivingBusyError extends Error {
  constructor(readonly holder?: LivingRun) {
    super("living-node-busy");
  }
}

export class LivingCoordinator {
  private readonly runs = new Map<string, Set<LivingRun>>();
  private readonly active = new Set<ActiveLease>();
  private readonly byPath = new Map<string, ActiveLease>();
  /** Background work holding no path (the chart step after a commit); stopped on unload. */
  private readonly background = new Set<AbortController>();
  private closed = false;

  /** A path is held by one lease at a time; formal rounds of one map with disjoint paths run side by side. */
  acquire(
    mapId: string,
    viewSession: string,
    paths: readonly string[],
    formal: boolean,
    run?: LivingRun
  ): LivingLease | undefined {
    const unique = new Set(paths);
    if (
      this.closed ||
      !mapId ||
      !viewSession ||
      !unique.size ||
      [...unique].some(path => !path || this.byPath.has(path))
    )
      return undefined;
    const entry: ActiveLease = { mapId, viewSession, paths: unique, controller: new AbortController(), formal, run };
    this.active.add(entry);
    for (const path of unique) this.byPath.set(path, entry);
    return {
      signal: entry.controller.signal,
      current: () => !entry.controller.signal.aborted && this.active.has(entry) && !this.closed,
      stop: () => entry.controller.abort(),
      release: () => this.release(entry)
    };
  }

  busy(path: string): boolean {
    return this.byPath.has(path);
  }

  /** A trial (non-formal) lease holds the path: the card is an execution boundary for Run All. */
  trialBusy(path: string): boolean {
    const entry = this.byPath.get(path);
    return !!entry && !entry.formal;
  }

  formalBusy(path: string): boolean {
    return this.byPath.get(path)?.formal === true;
  }

  /** The formal runs going on a map, oldest first. */
  runsOf(mapPath: string): LivingRun[] {
    return [...(this.runs.get(mapPath) ?? [])];
  }

  /** The formal run whose lease holds one of these paths. */
  runHolding(paths: readonly string[]): LivingRun | undefined {
    for (const path of paths) {
      const run = this.byPath.get(path)?.run;
      if (run) return run;
    }
    return undefined;
  }

  /** Registers a new formal run of a map; undefined once unloaded. */
  beginRun(mapPath: string): LivingRun | undefined {
    if (this.closed || !mapPath) return undefined;
    let runs = this.runs.get(mapPath);
    if (!runs) this.runs.set(mapPath, (runs = new Set()));
    const run: LivingRun = new LivingRun(() => {
      runs.delete(run);
      if (!runs.size && this.runs.get(mapPath) === runs) this.runs.delete(mapPath);
    });
    runs.add(run);
    return run;
  }

  /** Follows background work until the returned function is called; unload aborts it (at once when already unloaded). */
  track(controller: AbortController): () => void {
    if (this.closed) controller.abort();
    this.background.add(controller);
    return () => this.background.delete(controller);
  }

  stopView(viewSession: string): void {
    for (const entry of this.active) if (entry.viewSession === viewSession) entry.controller.abort();
  }

  unload(): void {
    this.closed = true;
    for (const runs of this.runs.values()) for (const run of runs) run.cancel();
    for (const entry of this.active) entry.controller.abort();
    for (const controller of this.background) controller.abort();
  }

  private release(entry: ActiveLease): void {
    if (!this.active.delete(entry)) return;
    entry.controller.abort();
    for (const path of entry.paths) if (this.byPath.get(path) === entry) this.byPath.delete(path);
  }
}
