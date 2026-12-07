/**
 * 「全部研究」 / Research All, map level: the plan over every root of the map, the chain that runs it (leaves once through the
 * multi-research batch, then each parent bottom-up with the existing integrate step, each tree's root last), the per-map run
 * fence and the menu entries. Pure: the view hands in ports. No view, no I/O.
 */
import { basisIds, orderByBasis, type BasisLink } from "./question-plan";
import { bottomUpOrder, unresearchedLeaves, type PlanNode } from "./subtree-plan";

export interface ResearchAllPlan {
  /** Unresearched leaves of every root's tree, deepest first within a tree. A leaf that is a root has no tree and is not here. */
  leafIds: string[];
  /** Nodes that integrate their children, in run order: per root, deeper first, the root last. */
  parentIds: string[];
}

/**
 * Roots are the nodes with no parent; the plan reads each tree with the subtree-plan helpers. A root with no subtopics that cites
 * other cards integrates too only when it is a final question (`isFinal`); a multi-select integration card or a hand-written cited
 * root is left alone. A card runs after the cards it rests on, across trees.
 */
export function planResearchAll(
  nodes: readonly PlanNode[],
  relations: readonly BasisLink[] = [],
  isFinal: (id: string) => boolean = () => false
): ResearchAllPlan {
  const leafIds: string[] = [];
  const parentIds: string[] = [];
  for (const root of nodes.filter(node => node.parentId === null)) {
    leafIds.push(...unresearchedLeaves(nodes, root.id));
    const order = bottomUpOrder(nodes, root.id);
    if (!order.length && isFinal(root.id) && basisIds(nodes, relations, root.id).length) order.push(root.id);
    parentIds.push(...order);
  }
  return { leafIds, parentIds: orderByBasis(parentIds, id => basisIds(nodes, relations, id)) };
}

/** A card integrates only when at least one card it rests on (a subtopic or a cited card) has been researched. */
export function hasResearchedBasis(nodes: readonly PlanNode[], relations: readonly BasisLink[], id: string): boolean {
  const researched = new Set(nodes.filter(node => node.researched).map(node => node.id));
  return basisIds(nodes, relations, id).some(other => researched.has(other));
}

export interface ResearchAllMenuEntry {
  kind: "start" | "stop";
}

/** The toolbar key's entries: while a run is on one stop entry; else one start entry (no web choice: the AI decides). */
export function researchAllMenu(running: boolean): ResearchAllMenuEntry[] {
  return running ? [{ kind: "stop" }] : [{ kind: "start" }];
}

/** One run per key (research-all:<map path>), each with its own AbortController. */
export class ResearchAllRuns {
  private readonly runs = new Map<string, AbortController>();
  isRunning(key: string): boolean {
    return this.runs.has(key);
  }
  /** Null when a run with this key is already on: nothing starts. */
  begin(key: string): AbortController | null {
    if (this.runs.has(key)) return null;
    const controller = new AbortController();
    this.runs.set(key, controller);
    return controller;
  }
  /** Aborts the run; true when there was one. */
  stop(key: string): boolean {
    const controller = this.runs.get(key);
    if (!controller) return false;
    controller.abort();
    return true;
  }
  end(key: string, controller: AbortController): void {
    if (this.runs.get(key) === controller) this.runs.delete(key);
  }
}

export type ResearchAllLeafOutcome =
  { kind: "not_started" } | { kind: "settled"; succeeded: number; failed: number; stopped: number };

/** How one parent's integration came out: `written` (the note was rewritten), `failed`, or `none` (nothing written, no error). */
export type ResearchAllParentOutcome = "written" | "failed" | "none";

export interface ResearchAllPorts {
  /** Current nodes of the map as the plan reads them (re-read before each step: notes change while the run goes). */
  nodes(): PlanNode[];
  /** The map's card links; absent: none. */
  relations?(): BasisLink[];
  /** Whether this card is the map's final question (the only childless root the plan rewrites). */
  isFinalQuestion?(id: string): boolean;
  /** False once the view is closed or shows another map. */
  live(): boolean;
  /** Researches these leaves through the multi-research batch; resolves when it has ended (or never started). */
  research(ids: string[], signal: AbortSignal): Promise<ResearchAllLeafOutcome>;
  /** `missing` (gone from the map), `locked` (AI lock), `busy` (an AI run is on it) or `ready`. */
  state(id: string): "missing" | "locked" | "busy" | "ready";
  /** Integrates the node's children; never writes after the signal aborted. Refreshes the view's notes when it returns. */
  integrate(id: string, signal: AbortSignal): Promise<ResearchAllParentOutcome>;
  /** Re-reads the view's notes (they lag the writes by a debounce); awaited after the leaf batch, before the parents are judged. */
  refresh(): Promise<void>;
}

export interface ResearchAllResult {
  done: number;
  skipped: number;
  failed: number;
  stopped: boolean;
  /** The leaf batch never started (usage notice refused, a batch already running, aborted before the start). */
  notStarted: boolean;
}

/** Runs the plan. One failure never stops the rest; the signal or a dead view stops it before the next step. */
export async function runResearchAll(ports: ResearchAllPorts, signal: AbortSignal): Promise<ResearchAllResult> {
  const result: ResearchAllResult = { done: 0, skipped: 0, failed: 0, stopped: false, notStarted: false };
  const halted = (): boolean => signal.aborted || !ports.live();
  const plan = planResearchAll(ports.nodes(), ports.relations?.() ?? [], id => ports.isFinalQuestion?.(id) ?? false);
  // Leaves that are AI-locked or busy are skipped and counted; the rest go through one batch.
  const readyLeaves: string[] = [];
  for (const id of plan.leafIds) {
    const state = ports.state(id);
    if (state === "ready") readyLeaves.push(id);
    else if (state !== "missing") result.skipped++;
  }
  if (readyLeaves.length) {
    const outcome = await ports.research(readyLeaves, signal);
    if (outcome.kind === "not_started") {
      // A stop pressed before the batch began is a stop, not a failed start.
      if (halted()) result.stopped = true;
      else result.notStarted = true;
      return result;
    }
    result.done += outcome.succeeded;
    result.failed += outcome.failed;
    result.skipped += Math.max(0, readyLeaves.length - outcome.succeeded - outcome.failed - outcome.stopped);
    if (halted()) {
      result.stopped = true;
      return result;
    }
    await ports.refresh();
  }
  // The parents of the plan as it stands now (a leaf that failed leaves its parent with fewer researched children).
  for (const id of plan.parentIds) {
    if (halted()) {
      result.stopped = true;
      return result;
    }
    const state = ports.state(id);
    if (state === "missing") continue;
    if (state !== "ready" || !hasResearchedBasis(ports.nodes(), ports.relations?.() ?? [], id)) {
      result.skipped++;
      continue;
    }
    let outcome: ResearchAllParentOutcome;
    try {
      outcome = await ports.integrate(id, signal);
    } catch {
      outcome = "failed";
    }
    if (halted()) {
      // A parent that was written before the stop still counts; nothing is started after it.
      if (outcome === "written") result.done++;
      result.stopped = true;
      return result;
    }
    if (outcome === "written") result.done++;
    else if (outcome === "failed") result.failed++;
    else result.skipped++;
  }
  return result;
}
