/**
 * 「全部研究」 / Research All, map level: the plan over every root of the map, the chain that runs it (leaves once through the
 * multi-research batch, then each parent bottom-up with the existing integrate step, each tree's root last), the per-map run
 * fence and the menu entries. Pure: the view hands in ports. No view, no I/O.
 */
import { basisIds, orderByBasis, supportOf, type BasisLink } from "./question-plan";
import { bottomUpOrder, knowledgeCards, unresearchedLeaves, type PlanNode } from "./subtree-plan";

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
  isFinal: (id: string) => boolean = () => false,
  /** Only these roots (a choice of trees); absent: every root. */
  roots?: readonly string[],
  /** 全部研究筆記: a card that is researched already is not integrated again. */
  onlyNew = false
): ResearchAllPlan {
  const done = new Set(onlyNew ? nodes.filter(node => node.researched && !node.overview).map(node => node.id) : []);
  const leafIds: string[] = [];
  const parentIds: string[] = [];
  for (const root of nodes.filter(node => node.parentId === null && (!roots || roots.includes(node.id)))) {
    leafIds.push(
      ...unresearchedLeaves(
        nodes.map(node => (node.overview ? { ...node, researched: false } : node)),
        root.id
      )
    );
    const order = bottomUpOrder(nodes, root.id);
    if (!order.length && isFinal(root.id) && basisIds(nodes, relations, root.id).length) order.push(root.id);
    parentIds.push(...order.filter(id => !done.has(id)));
  }
  return { leafIds, parentIds: orderByBasis(parentIds, id => basisIds(nodes, relations, id)) };
}

/** The same cards as a run of picked cards plans them: the picked ones are to do, whatever they hold, and every other one is done. */
export function asPicked(nodes: readonly PlanNode[], picked: ReadonlySet<string>): PlanNode[] {
  return nodes.map(node => ({ ...node, researched: !picked.has(node.id), overview: false }));
}

/**
 * The plan of a run of picked cards, and of no other. A picked card with subtopics is written from the cards it rests on; when none of
 * those is researched or picked there is nothing to write it from, so it is looked up itself, with the leaves.
 */
export function planPicked(
  nodes: readonly PlanNode[],
  relations: readonly BasisLink[],
  isFinal: (id: string) => boolean,
  roots: readonly string[] | undefined,
  picked: ReadonlySet<string>
): ResearchAllPlan {
  const plan = planResearchAll(asPicked(nodes, picked), relations, isFinal, roots, true);
  const known = new Set([...nodes.filter(node => node.researched).map(node => node.id), ...plan.leafIds]);
  const leafIds = [...plan.leafIds];
  const parentIds: string[] = [];
  for (const id of plan.parentIds) {
    (basisIds(nodes, relations, id).some(other => known.has(other)) ? parentIds : leafIds).push(id);
    known.add(id);
  }
  return { leafIds, parentIds };
}

/** The same cards, none of them researched: what 全部重新研究 plans from. */
export function asUnresearched(nodes: readonly PlanNode[]): PlanNode[] {
  return nodes.map(node => ({ ...node, researched: false }));
}

export interface ResearchAllSplit {
  /** Cards of the knowledge trees to research, each tree's shallow cards first. */
  knowledgeIds: string[];
  /** The roots of the question trees: they keep the leaves-then-parents chain. */
  questionRoots: string[];
  /** The question roots that rest (through their subtopics, citations or support) on a card of `knowledgeIds`, or that such a root rests on: they start after them. */
  waiting: string[];
}

/**
 * Two flows: a question tree (`isQuestionRoot`: an issue tree or a final question) runs the chain; every other root is a knowledge tree
 * whose unresearched cards are all written from one shared outline. `roots` limits both (absent: every root).
 */
export function splitResearchAll(
  nodes: readonly PlanNode[],
  relations: readonly BasisLink[],
  isQuestionRoot: (id: string) => boolean,
  roots?: readonly string[]
): ResearchAllSplit {
  const chosen = nodes.filter(node => node.parentId === null && (!roots || roots.includes(node.id)));
  const questionRoots = chosen.filter(node => isQuestionRoot(node.id)).map(node => node.id);
  const knowledgeIds = chosen.filter(node => !isQuestionRoot(node.id)).flatMap(node => knowledgeCards(nodes, node.id));
  const wanted = new Set(knowledgeIds);
  const support = new Map(questionRoots.map(id => [id, new Set([id, ...supportOf(nodes, relations, id)])]));
  const waiting = questionRoots.filter(id => [...support.get(id)!].some(other => wanted.has(other)));
  // Trees that share a card run in one chain, in the order of what rests on what.
  for (const id of waiting)
    for (const other of questionRoots)
      if (!waiting.includes(other) && [...support.get(other)!].some(card => support.get(id)!.has(card)))
        waiting.push(other);
  return { knowledgeIds, questionRoots, waiting };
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
  get anyRunning(): boolean {
    return this.runs.size > 0;
  }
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
  | { kind: "not_started" }
  | {
      kind: "settled";
      succeeded: number;
      failed: number;
      stopped: number;
      /** The parents that were written (or failed) with the leaves; they are in the counts. */
      parents?: readonly string[];
    };

/** How one parent's integration came out: `written` (the note was rewritten), `failed`, `stopped` (by the user, this card alone), or `none` (nothing written, no error). */
export type ResearchAllParentOutcome = "written" | "failed" | "stopped" | "none";

/**
 * How the research plan of a run came out: `planned` (go on; the view keeps the plan), `not_started` (the usage notice was
 * refused), `stopped` (stopped or closed while planning) or `failed` (nothing may start; `cards` is how many cards the plan covered).
 */
export type ResearchAllPlanOutcome =
  { kind: "planned" } | { kind: "not_started" } | { kind: "stopped" } | { kind: "failed"; cards: number };

export interface ResearchAllPorts {
  /** Current nodes of the map as the plan reads them (re-read before each step: notes change while the run goes). */
  nodes(): PlanNode[];
  /** Only these roots run (a choice of trees, or the question trees of a mixed map); absent: every root. */
  roots?: readonly string[];
  /** 全部重新研究: cards already researched are planned as if they were not. */
  again?: boolean;
  /** 全部研究筆記: researched cards are left alone, parents included. */
  onlyNew?: boolean;
  /** 全部研究 of picked cards: these and no others, researched or not. */
  picked?: ReadonlySet<string>;
  /** The map's card links; absent: none. */
  relations?(): BasisLink[];
  /** Whether this card is the map's final question (the only childless root the plan rewrites). */
  isFinalQuestion?(id: string): boolean;
  /** False once the view is closed or shows another map. */
  live(): boolean;
  /**
   * Plans the cards once, before any research starts: the leaves to research and the parents that will integrate. Asks the usage
   * notice first. Called only when there are two or more cards (a tree with one card is left unplanned by the view).
   */
  plan(cards: { research: string[]; integrate: string[] }, signal: AbortSignal): Promise<ResearchAllPlanOutcome>;
  /**
   * The check a run with exactly one card makes (nothing to plan): `failed` stops it before any AI call (two plan blocks in the
   * card or its root). Absent: no check.
   */
  preflight?(cards: { research: string[]; integrate: string[] }, signal: AbortSignal): Promise<ResearchAllPlanOutcome>;
  /**
   * Researches these leaves (maybe none) through the multi-research batch; resolves when it has ended (or never started). `parents` may be written
   * in it too, each after what it rests on; the ones it did not take come one by one after it.
   */
  research(ids: string[], signal: AbortSignal, parents: string[]): Promise<ResearchAllLeafOutcome>;
  /** `missing` (gone from the map), `locked` (AI lock), `busy` (an AI run is on it) or `ready`. */
  state(id: string): "missing" | "locked" | "busy" | "ready";
  /** Integrates the node's children; never writes after the signal aborted. Refreshes the view's notes when it returns. */
  integrate(id: string, signal: AbortSignal): Promise<ResearchAllParentOutcome>;
  /** A card the run leaves alone, and why; every one of them is in the result's `skipped`. */
  onSkip?(id: string, reason: "locked" | "busy" | "nothing" | "stopped"): void;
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

/** The results of two chains of question trees as one; a chain that never started has nothing to add beside one that did. */
export function joinChains(first: ResearchAllResult | undefined, second: ResearchAllResult): ResearchAllResult {
  if (!first) return second;
  return {
    done: first.done + second.done,
    skipped: first.skipped + second.skipped,
    failed: first.failed + second.failed,
    stopped: first.stopped || second.stopped,
    notStarted: first.notStarted && second.notStarted
  };
}

/**
 * The result with the knowledge trees' batch added: `cards` is how many it was for, `blocked` how many of them could not be written
 * (locked or busy), `alone` that no question tree ran beside it. A batch that never started is a stop, skipped cards, or not started.
 */
export function joinKnowledge(
  done: ResearchAllResult,
  outcome: ResearchAllLeafOutcome,
  batch: { cards: number; blocked: number; alone: boolean; aborted: boolean }
): ResearchAllResult {
  const stopped = done.stopped || batch.aborted;
  if (outcome.kind === "settled") {
    const ran = outcome.succeeded + outcome.failed + outcome.stopped;
    return {
      done: done.done + outcome.succeeded,
      failed: done.failed + outcome.failed,
      skipped: done.skipped + Math.max(0, batch.cards - ran),
      stopped,
      notStarted: false
    };
  }
  if (!batch.cards || stopped) return { ...done, stopped };
  if (batch.alone && batch.blocked < batch.cards) return { ...done, notStarted: true };
  return { ...done, skipped: done.skipped + batch.cards };
}

/** Runs the plan. One failure never stops the rest; the signal or a dead view stops it before the next step. */
export async function runResearchAll(ports: ResearchAllPorts, signal: AbortSignal): Promise<ResearchAllResult> {
  const result: ResearchAllResult = { done: 0, skipped: 0, failed: 0, stopped: false, notStarted: false };
  const halted = (): boolean => signal.aborted || !ports.live();
  const isFinal = (id: string): boolean => ports.isFinalQuestion?.(id) ?? false;
  const plan = ports.picked
    ? planPicked(ports.nodes(), ports.relations?.() ?? [], isFinal, ports.roots, ports.picked)
    : planResearchAll(
        ports.again ? asUnresearched(ports.nodes()) : ports.nodes(),
        ports.relations?.() ?? [],
        isFinal,
        ports.roots,
        ports.onlyNew
      );
  // Leaves that are AI-locked or busy are skipped and counted; the rest go through one batch.
  const readyLeaves: string[] = [];
  for (const id of plan.leafIds) {
    const state = ports.state(id);
    if (state === "ready") readyLeaves.push(id);
    else if (state !== "missing") {
      result.skipped++;
      ports.onSkip?.(id, state);
    }
  }
  // The parents that will integrate: a direct child is researched, in the leaf batch, or itself integrates (bottom-up order).
  const known = new Set(readyLeaves);
  for (const node of ports.nodes()) if (node.researched) known.add(node.id);
  const nodesNow = ports.nodes();
  const integrating: string[] = [];
  for (const id of plan.parentIds) {
    if (ports.state(id) !== "ready") continue;
    if (!nodesNow.some(node => node.parentId === id && known.has(node.id))) continue;
    integrating.push(id);
    known.add(id);
  }
  const count = readyLeaves.length + integrating.length;
  const cards = { research: readyLeaves, integrate: integrating };
  if (count >= 2 || (count === 1 && ports.preflight)) {
    const planned = count >= 2 ? await ports.plan(cards, signal) : await ports.preflight!(cards, signal);
    if (planned.kind === "failed") {
      result.failed += planned.cards;
      return result;
    }
    if (planned.kind === "stopped" || halted()) {
      result.stopped = true;
      return result;
    }
    if (planned.kind === "not_started") {
      result.notStarted = true;
      return result;
    }
  }
  const taken = new Set<string>();
  // A card that comes one by one (a final question over cited cards only) is written after the batch: what rests on it too.
  const later = new Set(plan.parentIds.filter(id => !integrating.includes(id) && ports.state(id) === "ready"));
  const together = integrating.filter(
    id => !supportOf(nodesNow, ports.relations?.() ?? [], id).some(other => later.has(other))
  );
  // Parents alone (every leaf is written already) are a batch too: cards that do not rest on each other do not queue.
  if (readyLeaves.length || together.length >= 2) {
    const outcome = await ports.research(readyLeaves, signal, together);
    if (outcome.kind === "not_started") {
      // A stop pressed before the batch began is a stop, not a failed start.
      if (halted()) result.stopped = true;
      else result.notStarted = true;
      return result;
    }
    result.done += outcome.succeeded;
    result.failed += outcome.failed;
    for (const id of outcome.parents ?? []) taken.add(id);
    result.skipped += Math.max(
      0,
      readyLeaves.length + taken.size - outcome.succeeded - outcome.failed - outcome.stopped
    );
    if (halted()) {
      result.stopped = true;
      return result;
    }
    await ports.refresh();
  }
  // The parents of the plan as it stands now (a leaf that failed leaves its parent with fewer researched children).
  for (const id of plan.parentIds) {
    if (taken.has(id)) continue;
    if (halted()) {
      result.stopped = true;
      return result;
    }
    const state = ports.state(id);
    if (state === "missing") continue;
    if (state !== "ready" || !hasResearchedBasis(ports.nodes(), ports.relations?.() ?? [], id)) {
      result.skipped++;
      ports.onSkip?.(id, state === "ready" ? "nothing" : state);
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
    else {
      result.skipped++;
      ports.onSkip?.(id, outcome === "stopped" ? "stopped" : "nothing");
    }
  }
  return result;
}
