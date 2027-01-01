// The editor's structure changes to the book (add, remove, merge, move, rename cards), checked and simulated on a plain tree before anything
// touches the map. Pure: model text is untrusted, so every title and reason is cleaned here and every op is checked one by one.
import { inertCode } from "../inert-code";
import { sanitizeGeneratedTitle } from "../title-safety";

/** Move and rename ops are capped; a remove or merge leaves a card out of the book and never changes the map, so it is uncapped (bounded by the card count). */
export const MAX_STRUCTURE_OPS = 6;
/** A runaway guard only, as many chapters as a book tree starts with: a book is given every chapter it is missing (owner 2026-12-23). */
export const MAX_STRUCTURE_ADDS = 40;
const MAX_TITLE = 80;
const MAX_REASON = 120;

type Base = { id: string; reason: string };
export type StructureOp =
  | (Base & {
      kind: "add";
      title: string;
      summary: string;
      parent: string;
      after?: string;
      ref: string;
      /** The chapter that closes the book. */ role?: "closing";
      /** The research cards of this map it is built on. */ from?: string[];
    })
  | (Base & { kind: "remove"; card: string })
  | (Base & { kind: "merge"; card: string; into: string })
  | (Base & { kind: "move"; card: string; parent: string; after?: string })
  | (Base & { kind: "rename"; card: string; title: string });

export type StructureNode = { id: string; parentId: string | null; title: string };
/** `nodes` in reading order, root included. */
export type StructureInput = { rootId: string; nodes: readonly StructureNode[] };

export type RejectCode =
  | "unknown_card"
  | "root"
  | "locked"
  | "has_children"
  | "last_chapter"
  | "chapter_has_sections"
  | "depends_on_rejected"
  | "cycle"
  | "bad_title"
  | "bad_ref";

/** What the card looked like before an op: where it sat (parent and previous sibling) and its title. */
export type Before = {
  parent: string | null;
  after?: string;
  title: string;
  /** A merged card's summary when it was folded in (the target's plan reads it); set by the caller. */ summary?: string;
  /** A removed or merged card's whole subtree, in reading order (the card itself not in it); an undo puts it back. Set by the simulation. */ subtree?: StructureNode[];
  /** A merged card's materials (names) whose home was this card; an undo points them back. Set by the caller. */ homes?: string[];
};
export type AppliedOp = { id: string; op: StructureOp; before: Before };
export type RejectedOp = { op: StructureOp; code: RejectCode };
export type SimulatedStructure = {
  applied: AppliedOp[];
  rejected: RejectedOp[];
  result: StructureNode[];
  overCap?: true;
};

export type InverseOp =
  | { kind: "remove"; opId: string; card: string }
  | {
      kind: "restore";
      opId: string;
      card: string;
      title: string;
      parent: string;
      after?: string;
      /** The card's whole subtree when it was taken out (reading order); put back with it. */
      subtree?: StructureNode[];
    }
  | { kind: "move"; opId: string; card: string; parent: string; after?: string }
  | { kind: "rename"; opId: string; card: string; title: string };

/** One line, no characters a file name or a `[[link]]` cannot carry, 1–80 long; undefined when nothing usable is left. */
export function cleanStructureTitle(text: string): string | undefined {
  const out = sanitizeGeneratedTitle(String(text ?? ""))
    .replace(/\s+/g, " ")
    .replace(/[\\/:*?"<>|#^[\]]/g, "")
    .replace(/\s+/g, " ")
    .trim();
  return out.length >= 1 && out.length <= MAX_TITLE ? inertCode(out) : undefined;
}

const cleanReason = (text: string): string =>
  String(text ?? "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, MAX_REASON);

class Tree {
  parent = new Map<string, string | null>();
  kids = new Map<string, string[]>();
  title = new Map<string, string>();
  constructor(
    readonly rootId: string,
    nodes: readonly StructureNode[]
  ) {
    for (const n of nodes) {
      this.parent.set(n.id, n.parentId);
      this.title.set(n.id, n.title);
      this.kids.set(n.id, []);
    }
    for (const n of nodes) if (n.parentId !== null) this.kids.get(n.parentId)?.push(n.id);
  }
  has(id: string): boolean {
    return this.parent.has(id);
  }
  children(id: string): string[] {
    return this.kids.get(id) ?? [];
  }
  previousSibling(id: string): string | undefined {
    const list = this.children(this.parent.get(id) ?? "");
    const i = list.indexOf(id);
    return i > 0 ? list[i - 1] : undefined;
  }
  detach(id: string): void {
    const p = this.parent.get(id);
    if (p) {
      const list = this.kids.get(p) ?? [];
      const i = list.indexOf(id);
      if (i >= 0) list.splice(i, 1);
    }
  }
  attach(id: string, parent: string, after?: string): void {
    const list = this.kids.get(parent) ?? [];
    const i = after === undefined ? -1 : list.indexOf(after);
    list.splice(i + 1, 0, id);
    this.kids.set(parent, list);
    this.parent.set(id, parent);
  }
  add(id: string, title: string, parent: string, after?: string): void {
    this.title.set(id, title);
    this.kids.set(id, []);
    this.attach(id, parent, after);
  }
  drop(id: string): void {
    this.detach(id);
    this.parent.delete(id);
    this.kids.delete(id);
    this.title.delete(id);
  }
  /** The cards below `id` (not itself), reading order. */
  below(id: string): StructureNode[] {
    return this.children(id).flatMap(c => [{ id: c, parentId: id, title: this.title.get(c) ?? "" }, ...this.below(c)]);
  }
  /** Drops the card and everything below it; returns what was below. */
  dropSubtree(id: string): StructureNode[] {
    const sub = this.below(id);
    for (const n of sub) {
      this.parent.delete(n.id);
      this.kids.delete(n.id);
      this.title.delete(n.id);
    }
    this.drop(id);
    return sub;
  }
  /** Puts a subtree back under a card that is already here (reading order: parents first). */
  addBelow(sub: readonly StructureNode[]): void {
    for (const n of sub)
      if (n.parentId !== null && this.has(n.parentId))
        this.add(n.id, n.title, n.parentId, this.children(n.parentId).at(-1));
  }
  isUnder(id: string, ancestor: string): boolean {
    for (let cur: string | null | undefined = id; cur; cur = this.parent.get(cur)) if (cur === ancestor) return true;
    return false;
  }
  hasLockedBelow(id: string, locked: ReadonlySet<string>): boolean {
    return this.children(id).some(c => locked.has(c) || this.hasLockedBelow(c, locked));
  }
  nodes(): StructureNode[] {
    const out: StructureNode[] = [];
    const walk = (id: string, parentId: string | null): void => {
      out.push({ id, parentId, title: this.title.get(id) ?? "" });
      for (const c of this.children(id)) walk(c, id);
    };
    walk(this.rootId, null);
    return out;
  }
}

/**
 * The parent a card has in the book: the nearest ancestor that is in `order` (the root counts). A card the owner moved under a card
 * that is not in the book (left out, ignored) still reads as a child of the nearest card that is; the map keeps its own parent.
 */
export function bookParentOf(
  order: readonly string[],
  parentOf: (id: string) => string | null | undefined,
  rootId: string
): (id: string) => string | null {
  const inBook = new Set(order);
  return id => {
    const seen = new Set<string>([id]);
    let up = parentOf(id) ?? null;
    while (up !== null && up !== rootId && !inBook.has(up)) {
      if (seen.has(up)) return parentOf(id) ?? null;
      seen.add(up);
      up = parentOf(up) ?? null;
    }
    return up;
  };
}

const copyNodes = (nodes: readonly StructureNode[]): StructureNode[] => nodes.map(n => ({ ...n }));

/** The entry of `locked` that says a card is AI locked: no card is added under it or moved there. */
export const lockedInside = (id: string): string => `inside:${id}`;

export function simulateStructure(
  input: StructureInput,
  ops: readonly StructureOp[],
  locked: ReadonlySet<string>,
  /**
   * `closers`: a book that comes out complete. Its closing chapters (these cards, and an added one with that role) stay last, whatever
   * the reply says: a chapter sent behind one goes in front of it, and a closing chapter is only ever moved to the end. A card added
   * without a sibling goes to the end of its parent, not in front of everything.
   */
  options: { uncapped?: boolean; closers?: ReadonlySet<string> } = {}
): SimulatedStructure {
  const original = copyNodes(input.nodes);
  const adds = ops.filter(o => o.kind === "add").length;
  const capped = ops.filter(o => o.kind === "move" || o.kind === "rename").length;
  if (!options.uncapped && (capped > MAX_STRUCTURE_OPS || adds > MAX_STRUCTURE_ADDS))
    return { applied: [], rejected: [], result: original, overCap: true };

  const tree = new Tree(input.rootId, original);
  const applied: AppliedOp[] = [];
  const rejected: RejectedOp[] = [];
  const bad = new Set<string>(); // refs and cards a rejected op named: later ops that lean on them are dropped too
  const gone = new Set<string>();

  const isClosing = (op: StructureOp): boolean => op.kind === "add" && op.role === "closing";
  const closers =
    options.closers &&
    new Set([...options.closers, ...ops.flatMap(op => (op.kind === "add" && isClosing(op) ? [op.ref] : []))]);
  const inOrder = closers ? [...ops.filter(op => !isClosing(op)), ...ops.filter(isClosing)] : ops;
  for (const raw of inOrder) {
    const op = placed({ ...raw, reason: cleanReason(raw.reason) });
    if (!op) continue;
    const code = check(op);
    if (code) {
      rejected.push({ op, code });
      bad.add(op.kind === "add" ? op.ref : op.card);
      continue;
    }
    applied.push(apply(op));
  }
  return { applied, rejected, result: tree.nodes() };

  /** An add or a move of a complete book where it belongs (see `closers`); undefined when that leaves nothing to do. */
  function placed(op: StructureOp): StructureOp | undefined {
    if (!closers || (op.kind !== "add" && op.kind !== "move")) return op;
    if (isClosing(op)) return { ...op, after: tree.children(op.parent).at(-1) };
    if (op.kind === "move" && closers.has(op.card)) {
      const parent = tree.parent.get(op.card);
      if (!parent) return op;
      const siblings = tree.children(parent);
      const behind = siblings.slice(siblings.indexOf(op.card) + 1);
      return behind.some(id => !closers.has(id)) ? { ...op, parent, after: behind.at(-1) } : undefined;
    }
    const toEnd = op.after === undefined ? op.kind === "add" : closers.has(op.after);
    if (!toEnd) return op;
    const open = tree.children(op.parent).filter(id => !closers.has(id) && !(op.kind === "move" && id === op.card));
    return { ...op, after: open.at(-1) };
  }

  function refsOf(op: StructureOp): string[] {
    const list: string[] = [];
    if (op.kind !== "add") list.push(op.card);
    if (op.kind === "add" || op.kind === "move") list.push(op.parent);
    if (op.kind === "merge") list.push(op.into);
    if (op.kind === "add" || op.kind === "move") if (op.after !== undefined) list.push(op.after);
    return list;
  }

  function check(op: StructureOp): RejectCode | undefined {
    if (refsOf(op).some(r => bad.has(r))) return "depends_on_rejected";
    if (op.kind === "add") {
      if (!op.ref || tree.has(op.ref) || gone.has(op.ref)) return "bad_ref";
      if (cleanStructureTitle(op.title) === undefined) return "bad_title";
    }
    if (op.kind === "rename" && cleanStructureTitle(op.title) === undefined) return "bad_title";
    for (const r of refsOf(op)) if (!tree.has(r)) return "unknown_card";
    if (op.kind === "add") return placeProblem(op.parent, op.after);
    if (op.card === tree.rootId || (op.kind === "merge" && op.into === tree.rootId)) return "root";
    if (locked.has(op.card) || (op.kind === "merge" && locked.has(op.into))) return "locked";
    const isChapter = tree.parent.get(op.card) === tree.rootId;
    if (op.kind === "remove" || op.kind === "merge") {
      if (op.kind === "merge" && tree.isUnder(op.into, op.card)) return "cycle";
      // The card leaves the book with everything below it: a locked card anywhere below keeps it in.
      if (tree.hasLockedBelow(op.card, locked)) return "locked";
      if (isChapter && tree.children(tree.rootId).length <= 1) return "last_chapter";
    }
    if (op.kind === "move") {
      if (isChapter && op.parent !== tree.rootId) {
        if (tree.hasLockedBelow(op.card, locked)) return "locked";
        if (tree.children(op.card).length) return "chapter_has_sections";
      }
      if (tree.isUnder(op.parent, op.card)) return "cycle";
      if (op.after === op.card) return "unknown_card";
      return placeProblem(op.parent, op.after);
    }
    return undefined;
  }

  function placeProblem(parent: string, after?: string): RejectCode | undefined {
    if (locked.has(lockedInside(parent))) return "locked";
    if (after !== undefined && tree.parent.get(after) !== parent) return "unknown_card";
    return undefined;
  }

  function apply(op: StructureOp): AppliedOp {
    if (op.kind === "add") {
      const title = cleanStructureTitle(op.title) as string;
      const clean = { ...op, title };
      tree.add(op.ref, title, op.parent, op.after);
      return { id: op.id, op: clean, before: { parent: null, title: "" } };
    }
    const before: Before = {
      parent: tree.parent.get(op.card) ?? null,
      after: tree.previousSibling(op.card),
      title: tree.title.get(op.card) ?? ""
    };
    if (op.kind === "remove" || op.kind === "merge") {
      const subtree = tree.dropSubtree(op.card);
      gone.add(op.card);
      for (const n of subtree) gone.add(n.id);
      if (subtree.length) before.subtree = subtree;
    } else if (op.kind === "move") {
      tree.detach(op.card);
      tree.attach(op.card, op.parent, op.after);
    } else tree.title.set(op.card, cleanStructureTitle(op.title) as string);
    return { id: op.id, op: op.kind === "rename" ? { ...op, title: tree.title.get(op.card) as string } : op, before };
  }
}

/**
 * Where a merged card's subject ends: its target and, when that card was folded into another one itself (a chain A into B, B into C),
 * that one, and so on. Only the merges still in force count (not the undone ones). A card that was not merged is its own end.
 */
export function mergeEndOf(
  applied: readonly AppliedOp[],
  undone: Iterable<string> | undefined
): (id: string) => string {
  const gone = new Set(undone ?? []);
  const into = new Map<string, string>();
  for (const a of applied) if (a.op.kind === "merge" && !gone.has(a.id)) into.set(a.op.card, a.op.into);
  return id => {
    let at = id;
    for (let i = 0; i < 32 && into.has(at); i++) at = into.get(at) as string;
    return at;
  };
}

/** The cards an op names (the card, its target, its parent and the sibling it goes after; an add names its ref). */
const namedBy = (op: StructureOp): string[] => [
  ...(op.kind === "add" ? [op.ref] : [op.card]),
  ...(op.kind === "add" || op.kind === "move" ? [op.parent, ...(op.after !== undefined ? [op.after] : [])] : []),
  ...(op.kind === "merge" ? [op.into] : [])
];

/**
 * Runs `simulate` on `ops` and drops, until none is left, every card the editor added and a later op of the same batch took out of the
 * book again (a removed or merged add, or an add below a chapter that is left out), together with the ops that name such a card. That
 * card never becomes a card of the map, so a saved op about it could never be undone; without it the rest of the batch stands as it is.
 * `simulate` is called again on the shorter list (the program's fit is made again on the tree that is left).
 */
export function withoutPhantoms<T extends SimulatedStructure>(
  ops: readonly StructureOp[],
  simulate: (ops: readonly StructureOp[]) => T | undefined
): T | undefined {
  let list = ops;
  for (;;) {
    const sim = simulate(list);
    if (!sim) return sim;
    const left = new Set(sim.result.map(n => n.id));
    const ghosts = new Set(sim.applied.flatMap(a => (a.op.kind === "add" && !left.has(a.op.ref) ? [a.op.ref] : [])));
    if (!ghosts.size) return sim;
    list = list.filter(op => !namedBy(op).some(id => ghosts.has(id)));
  }
}

/**
 * The ids to undo when `opIds` are chosen: those, plus every later op that could not stand without them. Sharing a parent or a
 * neighbour is not enough (the order inside a parent is made again by `structureAfterUndo`). A card added later, which may hold the
 * owner's own text, goes only when the card it hangs under was itself added by an undone op.
 */
export function undoClosure(applied: readonly AppliedOp[], opIds: Iterable<string>, rootId?: string): Set<string> {
  const picked = new Set(opIds);
  // Cards that leave with the undo, cards the undone ops are about, and the parents a card is put back under.
  const vanish = new Set<string>();
  const named = new Set<string>();
  const homes = new Set<string>();
  const touch = (a: AppliedOp): void => {
    if (a.op.kind === "add") vanish.add(a.op.ref);
    named.add(a.op.kind === "add" ? a.op.ref : a.op.card);
    if (a.op.kind !== "rename" && a.before.parent && a.before.parent !== rootId) homes.add(a.before.parent);
  };
  const leans = ({ op, before }: AppliedOp): boolean => {
    if (op.kind === "add") return vanish.has(op.parent);
    if (named.has(op.card)) return true;
    if (op.kind === "rename") return false;
    if (op.kind === "move" && named.has(op.parent)) return true;
    if (op.kind === "merge" && named.has(op.into)) return true;
    // It took away, or moved, the place an undone card goes back to.
    return [op.card, ...(before.subtree ?? []).map(n => n.id)].some(id => homes.has(id) || named.has(id));
  };
  // Once through, in order: an op leans only on what was done before it, so undoing two at once takes what each would take alone.
  for (const a of applied) {
    if (!picked.has(a.id) && !leans(a)) continue;
    picked.add(a.id);
    touch(a);
  }
  return new Set(applied.filter(a => picked.has(a.id)).map(a => a.id));
}

/** Operations that undo the chosen applied ops, last first. Give it a set from `undoClosure` so no later op is left leaning on one undone. */
export function inverseOps(applied: readonly AppliedOp[], ids: ReadonlySet<string>): InverseOp[] {
  const out: InverseOp[] = [];
  for (const a of [...applied].reverse()) {
    if (!ids.has(a.id)) continue;
    const { op, before } = a;
    if (op.kind === "add") out.push({ kind: "remove", opId: a.id, card: op.ref });
    else if (op.kind === "remove" || op.kind === "merge")
      out.push({
        kind: "restore",
        opId: a.id,
        card: op.card,
        title: before.title,
        parent: before.parent ?? "",
        after: before.after,
        ...(before.subtree?.length ? { subtree: before.subtree } : {})
      });
    else if (op.kind === "move")
      out.push({ kind: "move", opId: a.id, card: op.card, parent: before.parent ?? "", after: before.after });
    else out.push({ kind: "rename", opId: a.id, card: op.card, title: before.title });
  }
  return out;
}

/** Plays inverse ops on a structure and returns the new structure. */
export function applyInverseOps(input: StructureInput, inverse: readonly InverseOp[]): StructureNode[] {
  const tree = new Tree(input.rootId, copyNodes(input.nodes));
  for (const op of inverse) {
    if (op.kind === "remove") tree.drop(op.card);
    else if (op.kind === "restore") {
      tree.add(op.card, op.title, op.parent, op.after);
      tree.addBelow(op.subtree ?? []);
    } else if (op.kind === "move") {
      tree.detach(op.card);
      tree.attach(op.card, op.parent, op.after);
    } else tree.title.set(op.card, op.title);
  }
  return tree.nodes();
}

/**
 * The ops that stay when the `out` ones are undone, to be played again on the structure from before the edit. One that was placed after a
 * card the editor added, and that card is gone, goes where that card had been: after the one before it.
 */
export function opsWithout(applied: readonly AppliedOp[], out: ReadonlySet<string>): StructureOp[] {
  const before = new Map(
    applied.flatMap(({ id, op }) => (out.has(id) && op.kind === "add" ? [[op.ref, op] as const] : []))
  );
  return applied.flatMap(({ id, op }): StructureOp[] => {
    if (out.has(id)) return [];
    if (op.kind !== "add" && op.kind !== "move") return [op];
    let after = op.after;
    for (let gone = before.get(after ?? ""); gone?.parent === op.parent; gone = before.get(after ?? ""))
      after = gone.after;
    return [after === op.after ? op : { ...op, after }];
  });
}

/**
 * The structure after undoing `ids`: who is on the map and under which parent comes from the inverse ops on `current`; the order inside
 * each parent comes from replaying the ops that stay (not undone before, not undone now) on the structure from before the edit, so undoing
 * ops one at a time and in any order lands on the same sibling order as undoing them together. A card the replay does not place keeps
 * its place after the ones it does.
 */
export function structureAfterUndo(
  current: StructureInput,
  original: StructureInput,
  applied: readonly AppliedOp[],
  ids: ReadonlySet<string>,
  undoneBefore: ReadonlySet<string>
): StructureNode[] {
  const nodes = applyInverseOps(current, inverseOps(applied, ids));
  const stay = opsWithout(applied, new Set([...ids, ...undoneBefore]));
  const replay = simulateStructure(original, stay, new Set(), { uncapped: true }).result;
  const rank = new Map(replay.map((n, at) => [n.id, at]));
  const children = new Map<string | null, StructureNode[]>();
  nodes.forEach(n => children.set(n.parentId, [...(children.get(n.parentId) ?? []), n]));
  const seen = new Map(nodes.map((n, at) => [n.id, at]));
  const key = (n: StructureNode): number => rank.get(n.id) ?? replay.length + (seen.get(n.id) ?? 0);
  const out: StructureNode[] = [];
  const walk = (parent: string | null): void => {
    for (const child of [...(children.get(parent) ?? [])].sort((a, b) => key(a) - key(b))) {
      out.push(child);
      walk(child.id);
    }
  };
  walk(null);
  return out.length === nodes.length ? out : nodes;
}

/**
 * The cards that are planned again after an undo: the ones put back, the merge targets of the undone merges, and the ones that change
 * between chapter and section. `current` and `after` are the structure before and after the undo; `picked` the op ids being undone.
 * The runner and the gate's "undo all" estimate both use this.
 */
export function undoAffected(
  rootId: string,
  current: readonly StructureNode[],
  after: readonly StructureNode[],
  applied: readonly AppliedOp[],
  picked: ReadonlySet<string>
): Set<string> {
  const now = new Set(current.map(n => n.id));
  const kindOf = (list: readonly StructureNode[]): Map<string, string> =>
    new Map(list.map(n => [n.id, n.parentId === null ? "root" : n.parentId === rootId ? "chapter" : "section"]));
  const kindBefore = kindOf(current);
  const kindAfter = kindOf(after);
  const affected = new Set<string>(after.map(n => n.id).filter(id => !now.has(id)));
  const live = new Set(after.map(n => n.id));
  const endOf = mergeEndOf(applied, undefined);
  for (const a of applied) {
    if (!picked.has(a.id)) continue;
    if (a.op.kind === "merge") {
      affected.add(a.op.into);
      // Down a chain (A into B, B into C) the subject reached C's plan too.
      if (live.has(endOf(a.op.into))) affected.add(endOf(a.op.into));
    }
    // The page the card was left out of lists it: its plan is made again.
    const page = a.before.parent;
    if ((a.op.kind === "remove" || a.op.kind === "merge") && page && page !== rootId && live.has(page) && now.has(page))
      affected.add(page);
  }
  for (const n of after) if (kindBefore.has(n.id) && kindBefore.get(n.id) !== kindAfter.get(n.id)) affected.add(n.id);
  return affected;
}

/**
 * The cards planned again after a chat structure edit: the added ones, the moved ones, and the ones that change between chapter and
 * section. Removes and renames need no AI call (the program rewrites the neighbour lines). `before` and `after` are the structure
 * before and after the edit; `applied` the ops that were applied.
 */
export function reviewAffected(
  rootId: string,
  before: readonly StructureNode[],
  after: readonly StructureNode[],
  applied: readonly AppliedOp[]
): Set<string> {
  const kindOf = (list: readonly StructureNode[]): Map<string, string> =>
    new Map(list.map(n => [n.id, n.parentId === null ? "root" : n.parentId === rootId ? "chapter" : "section"]));
  const kindBefore = kindOf(before);
  const kindAfter = kindOf(after);
  const live = new Set(after.map(n => n.id));
  const affected = new Set<string>();
  for (const a of applied) {
    if (a.op.kind === "add" && live.has(a.op.ref)) affected.add(a.op.ref);
    if (a.op.kind === "move" && live.has(a.op.card)) affected.add(a.op.card);
    // A merged card's text goes to its target; the page a card was left out of no longer lists it. A left-out card is never planned.
    if (a.op.kind === "merge" && live.has(a.op.into)) affected.add(a.op.into);
    const page = a.before.parent;
    if ((a.op.kind === "remove" || a.op.kind === "merge") && page && page !== rootId && live.has(page))
      affected.add(page);
  }
  for (const n of after) if (kindBefore.has(n.id) && kindBefore.get(n.id) !== kindAfter.get(n.id)) affected.add(n.id);
  return affected;
}

/** One card change the chat asks for (the parser's `add_child`, `move_topic`, `delete_topic`, `rename_topic`, already kept as valid). */
export type ChatStructureItem =
  | { kind: "add"; parentId: string; title: string; summary: string; beforeId?: string; reason?: string; ref?: string }
  | { kind: "move"; nodeId: string; newParentId: string; beforeId?: string; reason?: string }
  | { kind: "remove"; nodeId: string; branch?: boolean; reason?: string }
  | { kind: "rename"; nodeId: string; title: string; reason?: string };

/**
 * Chat items as structure ops on `input`. `beforeId` (put in front of that child) becomes `after` (the sibling before it), looked up in
 * the tree as the items so far leave it; a delete (with or without `branch`) is one remove op that takes the card and everything below it out of the book. Ids are `chat-<stamp>-<i>`, new cards' refs
 * `chat-<stamp>-new<i>`; both are unique among the tree's ids. `simulateStructure` still decides what is allowed.
 */
export function chatStructureOps(
  items: readonly ChatStructureItem[],
  input: StructureInput,
  stamp: string
): StructureOp[] {
  const tree = new Tree(input.rootId, copyNodes(input.nodes));
  const taken = new Set(input.nodes.map(n => n.id));
  const fresh = (base: string): string => {
    let id = base;
    for (let n = 2; taken.has(id); n++) id = `${base}-${n}`;
    taken.add(id);
    return id;
  };
  const ops: StructureOp[] = [];
  const afterOf = (parent: string, beforeId?: string): string | undefined => {
    if (beforeId === undefined) return tree.children(parent).at(-1);
    const list = tree.children(parent);
    const i = list.indexOf(beforeId);
    return i < 0 ? beforeId : i > 0 ? list[i - 1] : undefined;
  };
  type Draft = StructureOp extends infer O
    ? O extends StructureOp
      ? Omit<O, "id" | "reason"> & { reason?: string }
      : never
    : never;
  const push = (op: Draft): void => {
    ops.push({ ...op, id: fresh(`chat-${stamp}-${ops.length}`), reason: op.reason ?? "" });
  };
  items.forEach((item, i) => {
    if (item.kind === "add") {
      const ref = fresh(`chat-${stamp}-new${i}`);
      const after = afterOf(item.parentId, item.beforeId);
      push({
        kind: "add",
        title: item.title,
        summary: item.summary,
        parent: item.parentId,
        ref,
        reason: item.reason,
        ...(after !== undefined ? { after } : {})
      });
      if (tree.has(item.parentId)) tree.add(ref, item.title, item.parentId, after);
    } else if (item.kind === "move") {
      const after = afterOf(item.newParentId, item.beforeId);
      push({
        kind: "move",
        card: item.nodeId,
        parent: item.newParentId,
        reason: item.reason,
        ...(after !== undefined ? { after } : {})
      });
      if (tree.has(item.nodeId) && tree.has(item.newParentId) && after !== item.nodeId) {
        tree.detach(item.nodeId);
        tree.attach(item.nodeId, item.newParentId, after);
      }
    } else if (item.kind === "remove") {
      // One op takes the card with everything below it out of the book; the map keeps every card.
      push({ kind: "remove", card: item.nodeId, reason: item.reason });
      if (tree.has(item.nodeId)) tree.dropSubtree(item.nodeId);
    } else push({ kind: "rename", card: item.nodeId, title: item.title, reason: item.reason });
  });
  return ops;
}
