/**
 * The goal of a map: what the reader wants from it, and which first-layer branches are nearest to it. A goal only
 * changes how the map is shown (lines of the near branches get thicker, the other branches are folded to their first
 * layer); every card keeps its content. No goal means the map is drawn exactly as before.
 *
 * Folding uses the ordinary `collapsed` flag of a card. The goal remembers which cards it folded itself (`folded`) so
 * clearing or changing the goal gives those back, and which cards the reader folded or unfolded by hand (`touched`) so a
 * goal never overrides the reader's own choice.
 */
export interface MapGoal {
  text: string;
  /** Id of the nearest first-layer branch. */
  focus: string;
  /** Id of at most one second-nearest first-layer branch. */
  second?: string;
  /** Cards this goal folded. */
  folded?: string[];
  /** Cards the reader folded or unfolded by hand while a goal was set. */
  touched?: string[];
  /** Where every card stood ([x, y]) before the first goal closed the gaps; clearing the goal puts the cards back there. */
  places?: Record<string, [number, number]>;
}

export type GoalLine = "primary" | "secondary";
interface GoalNode {
  id: string;
  parentId: string | null;
  collapsed?: boolean;
  x?: number;
  y?: number;
}

const MAX_GOAL_TEXT = 200;

function ids(value: unknown): string[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const list = [...new Set(value.filter((id): id is string => typeof id === "string" && id !== ""))];
  return list.length ? list : undefined;
}

function placesOf(value: unknown): MapGoal["places"] {
  if (!value || typeof value !== "object" || Array.isArray(value)) return undefined;
  const rows = Object.entries(value).filter(
    (row): row is [string, [number, number]] =>
      Array.isArray(row[1]) && row[1].length === 2 && row[1].every(at => Number.isFinite(at))
  );
  return rows.length ? Object.fromEntries(rows) : undefined;
}

/**
 * Reads a goal as saved; anything unreadable is dropped (no goal). Every goal to save also goes through here: its fields
 * must be written in the order they are read back, else Map.md looks changed by someone else and Undo is dropped.
 */
export function sanitizeGoal(raw: unknown): MapGoal | undefined {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return undefined;
  const item = raw as Record<string, unknown>;
  const text = typeof item.text === "string" ? item.text.replace(/\s+/g, " ").trim().slice(0, MAX_GOAL_TEXT) : "";
  if (!text || typeof item.focus !== "string" || !item.focus) return undefined;
  const goal: MapGoal = { text, focus: item.focus };
  if (typeof item.second === "string" && item.second && item.second !== item.focus) goal.second = item.second;
  const folded = ids(item.folded);
  if (folded) goal.folded = folded;
  const touched = ids(item.touched);
  if (touched) goal.touched = touched;
  const places = placesOf(item.places);
  if (places) goal.places = places;
  return goal;
}

/** First-layer branches: the children of a card that has no parent. */
export function firstLayerBranches(nodes: readonly GoalNode[]): string[] {
  const roots = new Set(nodes.filter(node => node.parentId === null).map(node => node.id));
  return nodes.filter(node => node.parentId !== null && roots.has(node.parentId)).map(node => node.id);
}

/**
 * The goal's near branches that still exist as first-layer branches. A branch that was deleted, moved deeper or lost in a
 * rebuilt tree is left out, so a stale goal marks nothing and never marks the wrong branch.
 */
export function liveGoalBranches(
  nodes: readonly GoalNode[],
  goal: MapGoal | undefined
): { focus?: string; second?: string } {
  if (!goal) return {};
  const live = new Set(firstLayerBranches(nodes));
  return {
    focus: live.has(goal.focus) ? goal.focus : undefined,
    second: goal.second && live.has(goal.second) ? goal.second : undefined
  };
}

/** For each card, whether the line into it belongs to the primary or the secondary branch. Empty without a live goal. */
export function goalLines(nodes: readonly GoalNode[], goal: MapGoal | undefined): Map<string, GoalLine> {
  const lines = new Map<string, GoalLine>();
  const { focus, second } = liveGoalBranches(nodes, goal);
  if (!focus && !second) return lines;
  const children = new Map<string, string[]>();
  for (const node of nodes)
    if (node.parentId !== null) children.set(node.parentId, [...(children.get(node.parentId) ?? []), node.id]);
  const mark = (start: string, kind: GoalLine): void => {
    const stack = [start];
    while (stack.length) {
      const id = stack.pop() as string;
      if (lines.has(id)) continue;
      lines.set(id, kind);
      stack.push(...(children.get(id) ?? []));
    }
  };
  if (focus) mark(focus, "primary");
  if (second) mark(second, "secondary");
  return lines;
}

function unfoldGivenBack(nodes: GoalNode[], goal: MapGoal | undefined): void {
  if (!goal?.folded) return;
  const touched = new Set(goal.touched ?? []);
  for (const id of goal.folded) {
    const node = nodes.find(item => item.id === id);
    if (node && node.collapsed && !touched.has(id)) node.collapsed = false;
  }
}

/**
 * Sets or changes the goal: gives back what the previous goal folded, then folds the first-layer branches that are neither
 * the nearest nor the second. A branch that is already folded, or that the reader toggled by hand, is left as it is.
 * Mutates `nodes`; returns the goal to save.
 */
export function applyGoal(
  nodes: GoalNode[],
  previous: MapGoal | undefined,
  next: { text: string; focus: string; second?: string }
): MapGoal | undefined {
  const clean = sanitizeGoal({ text: next.text, focus: next.focus, second: next.second });
  if (!clean) return undefined;
  const live = new Set(firstLayerBranches(nodes));
  if (!live.has(clean.focus)) return undefined;
  if (clean.second && !live.has(clean.second)) delete clean.second;
  const places =
    previous?.places ??
    placesOf(Object.fromEntries(nodes.map(node => [node.id, [Math.round(node.x ?? NaN), Math.round(node.y ?? NaN)]])));
  if (places) clean.places = places;
  unfoldGivenBack(nodes, previous);
  const touched = (previous?.touched ?? []).filter(id => nodes.some(node => node.id === id));
  const touchedSet = new Set(touched);
  const folded: string[] = [];
  for (const id of live) {
    if (id === clean.focus || id === clean.second || touchedSet.has(id)) continue;
    const node = nodes.find(item => item.id === id);
    if (!node || node.collapsed || !nodes.some(item => item.parentId === id)) continue;
    node.collapsed = true;
    folded.push(id);
  }
  if (folded.length) clean.folded = folded;
  if (touched.length) clean.touched = touched;
  return sanitizeGoal(clean);
}

/**
 * Clears the goal: gives back the cards it folded (except the ones the reader toggled) and puts the cards back where they
 * stood before it. False when a card was added or removed meanwhile, or no places are known: the caller lays the map out.
 * Mutates `nodes`.
 */
export function clearGoal(nodes: GoalNode[], goal: MapGoal | undefined): boolean {
  unfoldGivenBack(nodes, goal);
  const places = goal?.places;
  if (!places || Object.keys(places).length !== nodes.length || !nodes.every(node => places[node.id])) return false;
  for (const node of nodes) [node.x, node.y] = places[node.id];
  return true;
}

/** Records that the reader folded or unfolded these cards by hand, so the goal never overrides it. Returns the goal to save. */
export function noteUserToggle(goal: MapGoal | undefined, ...toggled: string[]): MapGoal | undefined {
  if (!goal) return goal;
  const next: MapGoal = { ...goal, touched: [...new Set([...(goal.touched ?? []), ...toggled])] };
  const folded = (goal.folded ?? []).filter(item => !toggled.includes(item));
  if (folded.length) next.folded = folded;
  else delete next.folded;
  return sanitizeGoal(next);
}
