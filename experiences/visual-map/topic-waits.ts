import { PathMap, PathSet } from "../../core/moved-paths";
/** Who waits for whom among the topic runs: a run that reads other topics, and a topic whose pictures are written after it. */
export class TopicWaits {
  constructor(
    private readonly topics: {
      running(path: string): boolean;
      /** A background chart step is in flight. */
      charting(path: string): boolean;
      disposed(): boolean;
    }
  ) {}

  /** Callers waiting in {@link whenIdle} and {@link whenUnread}; woken whenever a run or chart step ends. */
  private readonly sleepers = new Set<() => void>();
  /** The topics each waiting run still waits for. */
  private readonly waitingFor = new PathMap<readonly string[]>();
  /** The runs that went on before a topic they cite, because it waited for them. */
  private readonly wentAhead = new PathMap<Set<string>>();
  /** Runs whose note is saved and proofread and that are still looking for pictures. */
  private readonly pictureOnly = new PathSet();
  /** Per such topic, the waiting runs that went on to read it: its pictures are written when they are over. */
  private readonly readers = new PathMap<Set<string>>();

  wake(): void {
    for (const wake of [...this.sleepers]) wake();
  }

  private nextWake(signal?: AbortSignal): Promise<void> {
    return new Promise<void>(resolve => {
      const wake = (): void => {
        this.sleepers.delete(wake);
        signal?.removeEventListener("abort", wake);
        resolve();
      };
      this.sleepers.add(wake);
      signal?.addEventListener("abort", wake, { once: true });
    });
  }

  /** The run of the topic is over. */
  released(path: string): void {
    this.pictureOnly.delete(path);
    this.readers.delete(path);
    for (const reading of this.readers.values()) reading.delete(path);
    this.wentAhead.delete(path);
    for (const ahead of this.wentAhead.values()) ahead.delete(path);
    this.wake();
  }

  /** The topic's text is final; its run goes on only to look for pictures. */
  picturesOnly(path: string): void {
    this.pictureOnly.add(path);
    this.wake();
  }

  /** Resolves once no run that read the topic is still going; from then on a new reader waits for this run again. */
  async whenUnread(path: string, signal: AbortSignal): Promise<void> {
    while (this.readers.get(path)?.size && !signal.aborted && !this.topics.disposed()) await this.nextWake(signal);
    this.pictureOnly.delete(path);
  }

  /**
   * Resolves once none of the topics has a run or a background chart step in flight (or `signal` aborts). A run that
   * reads other topics as its sources calls this first: a child's research writing back during the read-to-save
   * window would otherwise look like an edit and fail the sources check, though the user touched nothing.
   * `waiter` is the topic of the run that waits: a topic that itself waits for it (they cite each other) is not waited
   * for, or neither would ever start. That one then waits for the waiter, also when a card between them is stopped.
   * Nor does a waiter that is a run wait for a topic that only looks for pictures: that topic writes them after the waiter.
   */
  async whenIdle(paths: readonly string[], signal?: AbortSignal, waiter?: string): Promise<void> {
    const runs = (): string[] =>
      [...paths, ...((waiter && this.wentAhead.get(waiter)) || [])].filter(
        path =>
          this.topics.running(path) &&
          !(waiter && (this.waitsFor(path, waiter) || (this.pictureOnly.has(path) && this.topics.running(waiter))))
      );
    const charts = (): boolean => paths.some(path => this.topics.charting(path));
    try {
      for (let left = runs(); (left.length || charts()) && !signal?.aborted && !this.topics.disposed(); left = runs()) {
        // Runs only: a chart step waits for nothing, so it cannot be part of a circle.
        if (waiter) this.waitingFor.set(waiter, left);
        await this.nextWake(signal);
      }
      if (!waiter) return;
      // No await since the last check: what only looks for pictures is read now, and writes them after the waiter.
      if (this.topics.running(waiter))
        for (const path of paths) if (this.pictureOnly.has(path)) add(this.readers, path, waiter);
      // What still runs here was left out: it stays behind this run until the run ends.
      for (const path of paths)
        if (this.topics.running(path) && !this.pictureOnly.has(path)) add(this.wentAhead, path, waiter);
    } finally {
      if (waiter) this.waitingFor.delete(waiter);
    }
  }

  /**
   * The topic waits for `ended`, the end of the other topics: none of them waits for it meanwhile. After that it still
   * waits for the runs that went ahead of it.
   */
  async waitForEnds(
    path: string,
    others: readonly string[],
    ended: Promise<unknown>,
    signal: AbortSignal
  ): Promise<void> {
    this.waitingFor.set(path, others);
    this.wake();
    try {
      await ended;
      await this.whenIdle([], signal, path);
    } finally {
      if (this.waitingFor.get(path) === others) this.waitingFor.delete(path);
    }
  }

  private waitsFor(path: string, target: string, seen = new Set<string>()): boolean {
    if (seen.has(path)) return false;
    seen.add(path);
    return (this.waitingFor.get(path) ?? []).some(next => next === target || this.waitsFor(next, target, seen));
  }
}

const add = (into: Map<string, Set<string>>, key: string, value: string): void => {
  into.set(key, (into.get(key) ?? new Set<string>()).add(value));
};
