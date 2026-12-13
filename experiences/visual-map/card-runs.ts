// Which AI work is running on one card, for which purpose. Every kind of run registers here once; each question names the
// kinds that answer it, and a kind with `stop` is what stopping the card aborts. tests/steps-card-runs.cjs pins the table.
import type { TranslationKey } from "../../i18n/en";
import type { ExpansionBatchState } from "./expansion-batch";
import { stopLabelKey, type TopicRuns } from "./topic-run";

export type CardRunKind =
  | "run" // the card is in the running set
  | "task" // a stoppable AI task is registered for it
  | "expand" // chat or batch expansion holds it
  | "starting" // a dialog's run is still on its way in
  | "progress" // research progress is shown
  | "chart" // the background chart step
  | "batch" // the card's own expansion batch
  | "mapBatch" // queued in, or current in, the map's multi-card batch
  | "synthesis" // its topic synthesis is running (on any map)
  | "synthesisHere" // ... on the open map
  | "directions" // its synthesis waits for a direction
  | "synthesisSource" // a source of the running selection synthesis
  | "merge" // an AI merge holds it
  | "prompt"; // an AI card run of this view

const QUESTIONS = {
  /** The AI may not rewrite the note now (title suggestion, aligned-to write). */
  write: ["merge", "run", "task", "progress", "chart", "batch", "expand", "starting"],
  /** The card may not be merged, moved away or split. */
  merge: ["run", "expand", "task", "mapBatch", "synthesisSource", "merge"],
  /** The topic chat may not send for it. */
  chat: ["run", "expand", "starting", "synthesis"],
  /** An AI card shows as running. */
  aiCard: ["prompt", "merge", "run", "expand", "starting", "progress"],
  /** The card is drawn as running. */
  paint: ["merge", "run", "expand", "starting"],
  /** Map chat may not start a synthesis on it. */
  synthesize: ["run", "task", "synthesis", "directions"]
} as const satisfies Record<string, readonly CardRunKind[]>;

export type CardRunQuestion = keyof typeof QUESTIONS;

export interface CardRef {
  id: string;
  path: string;
}

interface CardRunSource {
  holds(card: CardRef, exceptMerge?: unknown): boolean;
  stop?(path: string): void;
}

export interface CardRunsHost {
  plugin(): {
    topicRuns: TopicRuns;
    quickExpandPending?: ReadonlySet<string>;
    researchProgress?: { get(path: string): unknown };
    expansionBatches?: ReadonlyMap<string, ExpansionBatchState>;
    abortChartJobs(path: string): void;
  };
  /** The key `TopicRuns.syntheses` holds this view's synthesis state under. */
  owner(): object;
  mapPath(): string;
  mapBatchKey(): string;
  isMerging(nodeId: string, except?: unknown): boolean;
  promptRunning(nodeId: string): boolean;
}

export class CardRuns {
  /** Dialog-started runs that are not accepted yet, by card path (or the selection's key). */
  readonly startingTasks = new Map<string, AbortController>();
  /** Keys in `startingTasks` whose run is an expansion (its Stop reads "Stop expanding"). */
  readonly startingExpand = new Set<string>();
  private readonly sources: Record<CardRunKind, CardRunSource>;

  constructor(private readonly host: CardRunsHost) {
    const plugin = () => host.plugin();
    const runs = () => plugin().topicRuns;
    const synthesis = (path: string) => runs().synthesis.syntheses(host.owner()).topics.get(path);
    // Stopping a card walks this list in order.
    this.sources = {
      starting: {
        holds: card => this.startingTasks.has(card.path),
        stop: path => this.startingTasks.get(path)?.abort()
      },
      task: {
        holds: card => runs().hasTask(card.path),
        stop: path => runs().taskController(path)?.abort()
      },
      run: {
        holds: card => runs().isBusy(card.path),
        stop: path => runs().stop(path)
      },
      chart: {
        holds: card => runs().charts.chartJobs.has(card.path),
        stop: path => plugin().abortChartJobs(path)
      },
      synthesis: {
        holds: card => synthesis(card.path)?.state === "running",
        stop: path => runs().synthesis.stopSynthesis(host.owner(), path)
      },
      synthesisHere: {
        holds: card => {
          const task = synthesis(card.path);
          return task?.state === "running" && task.mapPath === host.mapPath();
        }
      },
      directions: { holds: card => synthesis(card.path)?.state === "directions" },
      synthesisSource: {
        holds: card => {
          const task = runs().synthesis.syntheses(host.owner()).selection;
          return (
            task?.state === "running" &&
            task.mapPath === host.mapPath() &&
            task.sources.some(source => source.id === card.id)
          );
        }
      },
      expand: { holds: card => !!plugin().quickExpandPending?.has(card.path) },
      progress: { holds: card => !!plugin().researchProgress?.get(card.path) },
      batch: { holds: card => plugin().expansionBatches?.get(card.path)?.status === "running" },
      mapBatch: {
        holds: card => {
          const batch = plugin().expansionBatches?.get(host.mapBatchKey());
          return (
            batch?.status === "running" && (batch.currentPath === card.path || batch.queuedPaths.includes(card.path))
          );
        }
      },
      merge: { holds: (card, except) => host.isMerging(card.id, except) },
      prompt: { holds: card => host.promptRunning(card.id) }
    };
  }

  /** True when AI work on the card answers `question`; `exceptMerge` is the merge that is asking about its own cards. */
  holds(card: CardRef, question: CardRunQuestion, exceptMerge?: unknown): boolean {
    return QUESTIONS[question].some(kind => this.sources[kind].holds(card, exceptMerge));
  }

  private has(card: CardRef, kind: CardRunKind): boolean {
    return this.sources[kind].holds(card);
  }

  /** Stops the AI runs on the topic through the same handles its Stop buttons use. */
  stop(path: string): void {
    for (const source of Object.values(this.sources)) source.stop?.(path);
  }

  /**
   * The card header's one Stop: a dialog's run still starting, guided expand, and research. A batch and a synthesis show
   * their own Stop; a child researched by a running batch (`batchChild`) is stopped through its batch.
   */
  headerStop(card: CardRef, batchChild: boolean): { label: TranslationKey; abort: () => void } | null {
    const starting = this.has(card, "starting");
    const expanding = this.has(card, "expand");
    if (!(starting || expanding || (this.has(card, "run") && this.has(card, "task") && !batchChild))) return null;
    if (this.has(card, "batch") || this.has(card, "synthesisHere")) return null;
    const runs = this.host.plugin().topicRuns;
    return {
      label: stopLabelKey(runs.runKind(card.path), expanding, starting && this.startingExpand.has(card.path)),
      abort: () => (this.startingTasks.get(card.path) ?? runs.taskController(card.path))?.abort()
    };
  }

  /** A dialog's run is on its way: it replaces (and aborts) an earlier one on the same key. */
  beginStarting(key: string, controller: AbortController, expanding: boolean): void {
    const previous = this.startingTasks.get(key);
    this.startingTasks.set(key, controller);
    if (previous !== controller) previous?.abort();
    if (expanding) this.startingExpand.add(key);
    else this.startingExpand.delete(key);
  }

  /** Ends `own`'s start; false when another run has taken the key since. */
  endStarting(key: string, own: AbortController | undefined): boolean {
    if (!own || this.startingTasks.get(key) !== own) return false;
    this.startingTasks.delete(key);
    this.startingExpand.delete(key);
    return true;
  }

  hasStarting(): boolean {
    return !!(this.startingTasks.size || this.startingExpand.size);
  }

  /** Forgets every start and hands their controllers back, for the closing view to abort. */
  takeStarting(): AbortController[] {
    const taken = [...this.startingTasks.values()];
    this.startingTasks.clear();
    this.startingExpand.clear();
    return taken;
  }
}
