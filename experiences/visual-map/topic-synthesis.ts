import type { Suggestion } from "../../ai/types";
import type { ModelChoice } from "../../ai/model-resolution";
import type { MapNode } from "../../map-model";
import type { TaskOptions } from "./modals";

/** A multi-select synthesis the view shows (a selection bar row); its state lives in {@link TopicRuns.syntheses}. */
export interface SelectionSynthesisTask {
  title: string;
  goal: string;
  rules: string;
  sources: MapNode[];
  options: TaskOptions;
  mapPath: string;
  mapId: string;
  sourceContent: string;
  controller: AbortController;
  /** `applying`: the AI result passed its fences and is being written (no Stop; nothing to review). */
  state: "running" | "directions" | "applying" | "failed" | "cancelled";
  /** The step this run is on: the AI's suggested directions, or the draft itself. */
  step: "directions" | "draft";
  directions: Suggestion[];
  progress: string;
  /** The model (and reasoning) this run uses, resolved when it started; a retry asks its usage notice for the same one. */
  model: string;
  reasoning: ModelChoice["reasoning"];
}

/** One topic's integration (directions, then draft) the view shows on the card. */
export interface TopicSynthesisTask {
  mapPath: string;
  mapId: string;
  state: "running" | "directions" | "failed" | "cancelled";
  step: "directions" | "draft";
  controller: AbortController;
  progress: string;
  options: TaskOptions;
  directions: Suggestion[];
  direction: string;
}

/** What one view has in flight: the selection synthesis, a start in progress, and one integration per topic path. */
export interface SynthesisState {
  selection: SelectionSynthesisTask | null;
  /** A multi-select synthesis step is starting (before its task exists), so a second request is refused. */
  selectionStarting: boolean;
  readonly topics: Map<string, TopicSynthesisTask>;
}

/** What each open view has in flight for synthesis, and how a view stops, discards or forgets it. A closed view's entry goes away with the view. */
export class TopicSyntheses {
  private readonly synthesisStates = new WeakMap<object, SynthesisState>();
  /** The redraw hook of each view's selection synthesis, kept for {@link stopSelection}. */
  private readonly selectionChanged = new WeakMap<object, () => void>();

  /** Keeps the redraw hook a view's selection synthesis reports through, for its Stop button. */
  watchSelection(owner: object, changed: () => void): void {
    this.selectionChanged.set(owner, changed);
  }

  /** The synthesis state of one view, created on the first read. The view reads it and tests may write it. */
  syntheses(owner: object): SynthesisState {
    let state = this.synthesisStates.get(owner);
    if (!state) {
      state = { selection: null, selectionStarting: false, topics: new Map() };
      this.synthesisStates.set(owner, state);
    }
    return state;
  }
  /** Stops the topic's running integration through its own controller (a task that is not running has nothing to stop). */
  stopSynthesis(owner: object, path: string): void {
    const task = this.syntheses(owner).topics.get(path);
    if (task?.state === "running") task.controller.abort();
  }
  /** Whether one of the view's single-topic integrations is running. */
  anyRunning(owner: object): boolean {
    for (const task of this.syntheses(owner).topics.values()) if (task.state === "running") return true;
    return false;
  }

  /** Forgets the topic's integration unless it is running; true when it was removed. */
  discardSynthesis(owner: object, path: string): boolean {
    const topics = this.syntheses(owner).topics;
    const task = topics.get(path);
    if (!task || task.state === "running") return false;
    topics.delete(path);
    return true;
  }
  /** The view closed: its running integrations are stopped and every entry goes away. */
  dropSyntheses(owner: object): void {
    const topics = this.syntheses(owner).topics;
    for (const task of topics.values()) if (task.state === "running") task.controller.abort();
    topics.clear();
  }
  /** The selection bar's Stop: aborts the running task's controller and marks it cancelled. */
  stopSelection(owner: object): void {
    const task = this.syntheses(owner).selection;
    if (!task) return;
    task.controller.abort();
    task.state = "cancelled";
    this.selectionChanged.get(owner)?.();
  }
  /** Forgets the selection synthesis unless it is running; true when it was removed. */
  discardSelection(owner: object): boolean {
    const state = this.syntheses(owner);
    const task = state.selection;
    if (!task || task.state === "running") return false;
    state.selection = null;
    return true;
  }
  /** The synthesis was written: its task is no longer shown. */
  clearSelection(owner: object): void {
    this.syntheses(owner).selection = null;
  }
}
