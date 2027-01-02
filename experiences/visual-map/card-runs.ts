// Which AI work is running on one note or card, for which purpose. Every kind of run registers here once; each question names
// the kinds that answer it, and a kind with `stop` is what stopping the card aborts. `NoteRuns` knows what the plugin runs, by
// note path; `CardRuns` adds what one open map runs, by card. tests/steps-card-runs.cjs pins both tables.
import { movedPaths, PathMap } from "../../core/moved-paths";
import type { TranslationKey } from "../../i18n/en";
import type { ExpansionBatchState } from "./expansion-batch";
import type { TopicRunKind } from "./topic-run-ports";
import type { TopicRuns } from "./topic-run";

/** The i18n key of the Stop button on a card: expanding (proposing subtopics) is not research. */
export function stopLabelKey(
  kind: TopicRunKind | undefined,
  quickExpandPending: boolean
): "ui.stop_expand" | "ui.stop_research" {
  return quickExpandPending || kind === "expand" ? "ui.stop_expand" : "ui.stop_research";
}

export type NoteRunKind =
  | "run" // the note is in the running set
  | "task" // a stoppable AI task is registered for it
  | "expand" // chat or batch expansion holds it
  | "chart" // the background chart step
  | "batch" // the card's own expansion batch
  | "inBatch" // current in, or waiting in, any running batch
  | "queued"; // waiting in a running batch, not running yet

const NOTE_QUESTIONS = {
  /** No research may start on it, and its saved plan may not be written. */
  research: ["run", "expand", "task"],
  /** A step that follows a run may not write it (proofread, deep summary, cover, picture of the chat, integration). */
  followUp: ["run", "task"],
  /** A run has it: it is not moved, split, pasted over, integrated or given its diagrams. */
  running: ["run"],
  /** No subtopics may be proposed for it: a batch still reading its sources has marked it but not registered yet. */
  expandNow: ["batch", "expand"],
  /** It is no branch end to grow one level further. */
  growEnd: ["run", "expand"],
  /** Its research is on or waits for its turn, up to the last diagram: it is not offered to be tried again. */
  researching: ["run", "expand", "chart", "queued"],
  /** Leaving the map would stop something on it. */
  leaveMap: ["run", "expand", "batch", "queued"],
  /** A "running" status of the note is true; otherwise a reload left it. */
  alive: ["run", "task", "expand", "batch", "inBatch"]
} as const satisfies Record<string, readonly NoteRunKind[]>;

export type NoteRunQuestion = keyof typeof NOTE_QUESTIONS;

/** What the plugin holds about its runs, read on every question. */
export interface NoteRunsHost {
  running(): ReadonlySet<string>;
  tasks(): ReadonlyMap<string, unknown>;
  charts(): ReadonlyMap<string, unknown>;
  expanding(): ReadonlySet<string> | undefined;
  batches(): ReadonlyMap<string, ExpansionBatchState> | undefined;
}

export class NoteRuns {
  constructor(private readonly host: NoteRunsHost) {}

  /** True when AI work on the note answers `question`. */
  holds(path: string, question: NoteRunQuestion): boolean {
    return NOTE_QUESTIONS[question].some(kind => this.has(path, kind));
  }

  has(path: string, kind: NoteRunKind): boolean {
    const { host } = this;
    switch (kind) {
      case "run":
        return host.running().has(path);
      case "task":
        return host.tasks().has(path);
      case "expand":
        return !!host.expanding()?.has(path);
      case "chart":
        return host.charts().has(path);
      case "batch":
        return host.batches()?.get(path)?.status === "running";
      case "inBatch":
        return this.runningBatches().some(
          batch => movedPaths.same(batch.currentPath, path) || movedPaths.includes(batch.queuedPaths, path)
        );
      case "queued":
        return (
          !this.has(path, "run") && this.runningBatches().some(batch => movedPaths.includes(batch.queuedPaths, path))
        );
    }
  }

  private runningBatches(): ExpansionBatchState[] {
    return [...(this.host.batches()?.values() ?? [])].filter(batch => batch.status === "running");
  }
}

export type CardRunKind =
  | Exclude<NoteRunKind, "inBatch">
  | "starting" // a dialog's run is still on its way in
  | "progress" // research progress is shown
  | "mapBatch" // queued in, or current in, the map's multi-card batch
  | "synthesis" // its topic synthesis is running (on any map)
  | "synthesisHere" // ... on the open map
  | "synthesisSource" // a source of the running selection synthesis
  | "merge" // an AI merge holds it
  | "outline" // a card of the running 深摘要, until the run's one undo step is there
  | "tabWriting" // 深摘要, 全部改寫 or 用 AI 重寫摘要 writes what the card shows
  | "tabQueued"; // ... and has not come to it yet

const WRITE = ["merge", "run", "task", "progress", "chart", "batch", "expand", "starting"] as const;
const MERGE = ["run", "expand", "task", "mapBatch", "synthesisSource", "merge"] as const;
const PAINT = ["merge", "run", "expand", "starting"] as const;

const QUESTIONS = {
  /** The AI may not rewrite the note now (title suggestion, aligned-to write). */
  write: WRITE,
  /** The card may not be merged, moved away or split. */
  merge: MERGE,
  /** The topic chat may not send for it. */
  chat: ["run", "expand", "starting", "synthesis"],
  /** The card is drawn as running. */
  paint: PAINT,
  /** ... or as waiting for its turn. */
  paintOrQueued: [...PAINT, "queued"],
  /** Map chat may not start a synthesis on it. */
  synthesize: ["run", "task", "synthesis"],
  /** The whole-tree proofread leaves it out. */
  treeProof: [...WRITE, "queued"],
  /** One of its tabs is being written, or waits for it. */
  tab: ["tabWriting", "tabQueued"],
  /** Its text is changing now, so its height waits. */
  textChanging: ["tabWriting", "outline"],
  /** Anything at all is on it. Waiting in a batch counts: the card says so in a row of its own. */
  anything: ["outline", ...WRITE, ...MERGE, "queued"]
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
    researchProgress?: { get(path: string): unknown };
    expansionBatches?: ReadonlyMap<string, ExpansionBatchState>;
    abortChartJobs(path: string): void;
  };
  /** The key `TopicRuns.syntheses` holds this view's synthesis state under. */
  owner(): object;
  mapPath(): string;
  mapBatchKey(): string;
  isMerging(nodeId: string, except?: unknown): boolean;
  /** The 深摘要, 全部改寫 and 用 AI 重寫摘要 of this map. */
  levels(): {
    isWriting(id: string): boolean;
    isQueued(id: string): boolean;
    holdsStep(id: string): boolean;
    /** 用 AI 重寫摘要 of this note, when it runs: its Stop. */
    rewriteOf?(path: string): AbortController | undefined;
  };
  /** The whole-tree proofread (or the fit of a moved branch) holds the texts of this map. */
  treeProofRunning(): boolean;
}

export class CardRuns {
  /** Dialog-started runs that are not accepted yet, by card path (or the selection's key). */
  readonly startingTasks = new PathMap<AbortController>();
  private readonly sources: Record<CardRunKind, CardRunSource>;

  constructor(private readonly host: CardRunsHost) {
    const plugin = () => host.plugin();
    const runs = () => plugin().topicRuns;
    const note = (kind: NoteRunKind) => (card: CardRef) => runs().noteRuns.has(card.path, kind);
    const synthesis = (path: string) => runs().synthesis.syntheses(host.owner()).topics.get(path);
    // Stopping a card walks this list in order.
    this.sources = {
      starting: {
        holds: card => this.startingTasks.has(card.path),
        stop: path => this.startingTasks.get(path)?.abort()
      },
      task: {
        holds: note("task"),
        stop: path => runs().taskController(path)?.abort()
      },
      run: {
        holds: note("run"),
        stop: path => runs().stop(path)
      },
      chart: {
        holds: note("chart"),
        stop: path => plugin().abortChartJobs(path)
      },
      synthesis: {
        holds: card => synthesis(card.path)?.state === "running",
        stop: path => runs().synthesis.stopSynthesis(host.owner(), path)
      },
      synthesisHere: {
        holds: card => {
          const task = synthesis(card.path);
          return task?.state === "running" && movedPaths.same(task.mapPath, host.mapPath());
        }
      },
      synthesisSource: {
        holds: card => {
          const task = runs().synthesis.syntheses(host.owner()).selection;
          return (
            task?.state === "running" &&
            movedPaths.same(task.mapPath, host.mapPath()) &&
            task.sources.some(source => source.id === card.id)
          );
        }
      },
      expand: { holds: note("expand") },
      progress: { holds: card => !!plugin().researchProgress?.get(card.path) },
      batch: { holds: note("batch") },
      queued: { holds: note("queued") },
      mapBatch: {
        holds: card => {
          const batch = plugin().expansionBatches?.get(host.mapBatchKey());
          return (
            batch?.status === "running" &&
            (movedPaths.same(batch.currentPath, card.path) || movedPaths.includes(batch.queuedPaths, card.path))
          );
        }
      },
      merge: { holds: (card, except) => host.isMerging(card.id, except) },
      outline: { holds: card => host.levels().holdsStep(card.id) },
      tabWriting: {
        holds: card => host.levels().isWriting(card.id),
        stop: path => host.levels().rewriteOf?.(path)?.abort()
      },
      tabQueued: { holds: card => host.levels().isQueued(card.id) }
    };
  }

  /** True when AI work on the card answers `question`; `exceptMerge` is the merge that is asking about its own cards. */
  holds(card: CardRef, question: CardRunQuestion, exceptMerge?: unknown): boolean {
    return QUESTIONS[question].some(kind => this.sources[kind].holds(card, exceptMerge));
  }

  /** One kind on its own, for what is drawn or said about just that kind. */
  has(card: CardRef, kind: CardRunKind): boolean {
    return this.sources[kind].holds(card);
  }

  /** What 深摘要, 全部改寫 or 用 AI 重寫摘要 does to the tab the card shows, for its tag. */
  tabState(id: string): "writing" | "queued" | undefined {
    const levels = this.host.levels();
    return levels.isWriting(id) ? "writing" : levels.isQueued(id) ? "queued" : undefined;
  }

  /** A whole-tree proofread or the fit of a moved branch is on in this map; it holds no single card. */
  treeProofRunning(): boolean {
    return this.host.treeProofRunning();
  }

  /** Stops the AI runs on the topic through the same handles its Stop buttons use. */
  stop(path: string): void {
    for (const source of Object.values(this.sources)) source.stop?.(path);
  }

  /**
   * The card header's one Stop: 用 AI 重寫摘要, a dialog's run still starting, guided expand, and research. A batch and a synthesis show
   * their own Stop; a child researched by a running batch (`batchChild`) is stopped through its batch.
   */
  headerStop(card: CardRef, batchChild: boolean): { label: TranslationKey; abort: () => void } | null {
    const rewrite = this.host.levels().rewriteOf?.(card.path);
    if (rewrite) return { label: "ui.plain_rewrite_stop", abort: () => rewrite.abort() };
    const starting = this.has(card, "starting");
    const expanding = this.has(card, "expand");
    if (!(starting || expanding || (this.has(card, "run") && this.has(card, "task") && !batchChild))) return null;
    if (this.has(card, "batch") || this.has(card, "synthesisHere")) return null;
    const runs = this.host.plugin().topicRuns;
    return {
      label: stopLabelKey(runs.runKind(card.path), expanding),
      abort: () => (this.startingTasks.get(card.path) ?? runs.taskController(card.path))?.abort()
    };
  }

  /** A dialog's run is on its way: it replaces (and aborts) an earlier one on the same key. */
  beginStarting(key: string, controller: AbortController): void {
    const previous = this.startingTasks.get(key);
    this.startingTasks.set(key, controller);
    if (previous !== controller) previous?.abort();
  }

  /** Ends `own`'s start; false when another run has taken the key since. */
  endStarting(key: string, own: AbortController | undefined): boolean {
    if (!own || this.startingTasks.get(key) !== own) return false;
    this.startingTasks.delete(key);
    return true;
  }

  hasStarting(): boolean {
    return this.startingTasks.size > 0;
  }

  /** Forgets every start and hands their controllers back, for the closing view to abort. */
  takeStarting(): AbortController[] {
    const taken = [...this.startingTasks.values()];
    this.startingTasks.clear();
    return taken;
  }
}
