/**
 * The editor's structure changes to the book (add, remove, merge, move, rename cards), checked and simulated on a plain tree before anything
 * touches the map, undone one by one, and the Archive moves that go with them. Pure: model text is untrusted, so every title and reason is
 * cleaned here and every op is checked on its own.
 */
import { sanitizeGeneratedTitle } from "../title-safety";
import {
  MAX_STRUCTURE_ADDS,
  MAX_STRUCTURE_OPS,
  type AppliedOp,
  type StructureBefore,
  type StructureNode,
  type StructureOp,
  type StructureRejectCode
} from "./types";

export type StructureInput = { rootId: string; nodes: readonly StructureNode[] };
export type SimulatedStructure = {
  applied: AppliedOp[];
  rejected: { op: StructureOp; code: StructureRejectCode }[];
  result: StructureNode[];
  overCap?: true;
};
export type InverseOp =
  | { kind: "remove"; opId: string; card: string }
  | { kind: "restore"; opId: string; card: string; title: string; parent: string; after?: string }
  | { kind: "move"; opId: string; card: string; parent: string; after?: string }
  | { kind: "rename"; opId: string; card: string; title: string };

/** One line, no characters a file name or a `[[link]]` cannot carry, 1–80 long; undefined when nothing usable is left. */
export function cleanStructureTitle(text: string): string | undefined {
  const out = sanitizeGeneratedTitle(String(text ?? ""))
    .replace(/[\\/:*?"<>|#^[\]]/g, "")
    .replace(/\s+/g, " ")
    .trim();
  return out.length >= 1 && out.length <= 80 ? out : undefined;
}
const cleanReason = (t: string): string =>
  String(t ?? "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 120);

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
  has = (id: string): boolean => this.parent.has(id);
  children = (id: string): string[] => this.kids.get(id) ?? [];
  previousSibling(id: string): string | undefined {
    const list = this.children(this.parent.get(id) ?? "");
    return list[list.indexOf(id) - 1];
  }
  detach(id: string): void {
    const list = this.kids.get(this.parent.get(id) ?? "") ?? [];
    if (list.includes(id)) list.splice(list.indexOf(id), 1);
  }
  attach(id: string, parent: string, after?: string): void {
    const list = this.kids.get(parent) ?? [];
    list.splice((after === undefined ? -1 : list.indexOf(after)) + 1, 0, id);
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
    for (const m of [this.parent, this.kids, this.title] as Map<string, unknown>[]) m.delete(id);
  }
  isUnder(id: string, ancestor: string): boolean {
    for (let cur: string | null | undefined = id; cur; cur = this.parent.get(cur)) if (cur === ancestor) return true;
    return false;
  }
  lockedBelow = (id: string, locked: ReadonlySet<string>): boolean =>
    this.children(id).some(c => locked.has(c) || this.lockedBelow(c, locked));
  nodes(): StructureNode[] {
    const out: StructureNode[] = [];
    const walk = (id: string, parentId: string | null): void => {
      out.push({ id, parentId, title: this.title.get(id) ?? "" });
      this.children(id).forEach(c => walk(c, id));
    };
    walk(this.rootId, null);
    return out;
  }
}
const refsOf = (op: StructureOp): string[] => [
  ...(op.kind !== "add" ? [op.card] : []),
  ...(op.kind === "add" || op.kind === "move" ? [op.parent, ...(op.after !== undefined ? [op.after] : [])] : []),
  ...(op.kind === "merge" ? [op.into] : [])
];
const nameOf = (op: StructureOp): string => (op.kind === "add" ? op.ref : op.card);

/** Runs the ops on a copy of the tree; each is checked alone, one that leans on a turned-down card is turned down too. `locked` cards are never touched. */
export function simulateStructure(
  input: StructureInput,
  ops: readonly StructureOp[],
  locked: ReadonlySet<string>
): SimulatedStructure {
  if (ops.length > MAX_STRUCTURE_OPS || ops.filter(o => o.kind === "add").length > MAX_STRUCTURE_ADDS)
    return { applied: [], rejected: [], result: input.nodes.map(n => ({ ...n })), overCap: true };
  const tree = new Tree(
    input.rootId,
    input.nodes.map(n => ({ ...n }))
  );
  const applied: AppliedOp[] = [];
  const rejected: SimulatedStructure["rejected"] = [];
  const bad = new Set<string>();
  const gone = new Set<string>();
  const place = (parent: string, after?: string): StructureRejectCode | undefined =>
    after !== undefined && tree.parent.get(after) !== parent ? "unknown_card" : undefined;
  const check = (op: StructureOp): StructureRejectCode | undefined => {
    if (refsOf(op).some(r => bad.has(r))) return "depends_on_rejected";
    if (op.kind === "add" && (!op.ref || tree.has(op.ref) || gone.has(op.ref))) return "bad_ref";
    if ((op.kind === "add" || op.kind === "rename") && cleanStructureTitle(op.title) === undefined) return "bad_title";
    if (refsOf(op).some(r => !tree.has(r))) return "unknown_card";
    if (op.kind === "add") return place(op.parent, op.after);
    if (op.card === tree.rootId || (op.kind === "merge" && op.into === tree.rootId)) return "root";
    if (locked.has(op.card) || (op.kind === "merge" && locked.has(op.into))) return "locked";
    const isChapter = tree.parent.get(op.card) === tree.rootId;
    if (op.kind === "remove" || op.kind === "merge") {
      if (op.kind === "merge" && op.into === op.card) return "cycle";
      if (isChapter && tree.lockedBelow(op.card, locked)) return "locked";
      if (tree.children(op.card).length) return "has_children";
    }
    if (op.kind === "move") {
      if (isChapter && op.parent !== tree.rootId) {
        if (tree.lockedBelow(op.card, locked)) return "locked";
        if (tree.children(op.card).length) return "chapter_has_sections";
      }
      if (tree.isUnder(op.parent, op.card)) return "cycle";
      return op.after === op.card ? "unknown_card" : place(op.parent, op.after);
    }
    return undefined;
  };
  for (const raw of ops) {
    const op: StructureOp = { ...raw, reason: cleanReason(raw.reason) };
    const code = check(op);
    if (code) {
      rejected.push({ op, code });
      bad.add(nameOf(op));
      continue;
    }
    if (op.kind === "add") {
      const title = cleanStructureTitle(op.title) as string;
      tree.add(op.ref, title, op.parent, op.after);
      applied.push({ id: op.id, op: { ...op, title }, before: { parent: null, title: "" } });
      continue;
    }
    const before: StructureBefore = {
      parent: tree.parent.get(op.card) ?? null,
      after: tree.previousSibling(op.card),
      title: tree.title.get(op.card) ?? ""
    };
    if (op.kind === "remove" || op.kind === "merge") {
      tree.drop(op.card);
      gone.add(op.card);
    } else if (op.kind === "move") {
      tree.detach(op.card);
      tree.attach(op.card, op.parent, op.after);
    } else tree.title.set(op.card, cleanStructureTitle(op.title) as string);
    applied.push({
      id: op.id,
      op: op.kind === "rename" ? { ...op, title: tree.title.get(op.card) as string } : op,
      before
    });
  }
  return { applied, rejected, result: tree.nodes() };
}

/** The ids to undo when `opIds` are chosen: those, plus every later op that leans on what they made or changed. */
export function undoClosure(applied: readonly AppliedOp[], opIds: Iterable<string>, rootId?: string): Set<string> {
  const picked = new Set(opIds);
  const touched = new Set<string>();
  const named = new Set<string>();
  const touch = (a: AppliedOp): void => {
    named.add(nameOf(a.op));
    if (a.op.kind === "rename") return; // a rename keeps its place: no later add/move/remove leans on it
    touched.add(nameOf(a.op));
    if (a.before.parent && a.before.parent !== rootId) touched.add(a.before.parent);
    if (a.before.after) touched.add(a.before.after);
  };
  applied.filter(a => picked.has(a.id)).forEach(touch);
  for (let grew = true; grew;) {
    grew = false;
    let seen = false;
    for (const a of applied) {
      if (picked.has(a.id)) seen = true;
      else if (seen && refsOf(a.op).some(r => (a.op.kind === "rename" ? named : touched).has(r))) {
        picked.add(a.id);
        touch(a);
        grew = true;
      }
    }
  }
  return new Set(applied.filter(a => picked.has(a.id)).map(a => a.id));
}
/** Operations that undo the chosen applied ops, last first. */
export function inverseOps(applied: readonly AppliedOp[], ids: ReadonlySet<string>): InverseOp[] {
  return [...applied]
    .reverse()
    .filter(a => ids.has(a.id))
    .map((a): InverseOp => {
      const { op, before } = a;
      if (op.kind === "add") return { kind: "remove", opId: a.id, card: op.ref };
      if (op.kind === "remove" || op.kind === "merge")
        return {
          kind: "restore",
          opId: a.id,
          card: op.card,
          title: before.title,
          parent: before.parent ?? "",
          after: before.after
        };
      if (op.kind === "move")
        return { kind: "move", opId: a.id, card: op.card, parent: before.parent ?? "", after: before.after };
      return { kind: "rename", opId: a.id, card: op.card, title: before.title };
    });
}
/**
 * The structure after undoing `ids`: who is on the map and under which parent comes from the inverse ops on `current`; the order inside each
 * parent from replaying the ops that stay on the structure from before the edit, so undoing one at a time lands where undoing together does.
 */
export function structureAfterUndo(
  current: StructureInput,
  original: StructureInput,
  applied: readonly AppliedOp[],
  ids: ReadonlySet<string>,
  undoneBefore: ReadonlySet<string>
): StructureNode[] {
  const tree = new Tree(
    current.rootId,
    current.nodes.map(n => ({ ...n }))
  );
  for (const op of inverseOps(applied, ids)) {
    if (op.kind === "remove") tree.drop(op.card);
    else if (op.kind === "restore") tree.add(op.card, op.title, op.parent, op.after);
    else if (op.kind === "move") {
      tree.detach(op.card);
      tree.attach(op.card, op.parent, op.after);
    } else tree.title.set(op.card, op.title);
  }
  const nodes = tree.nodes();
  const stay = applied.filter(a => !ids.has(a.id) && !undoneBefore.has(a.id)).map(a => a.op);
  const replay = simulateStructure(original, stay, new Set()).result;
  const rank = new Map(replay.map((n, at) => [n.id, at]));
  const seen = new Map(nodes.map((n, at) => [n.id, at]));
  const key = (n: StructureNode): number => rank.get(n.id) ?? replay.length + (seen.get(n.id) ?? 0);
  const out: StructureNode[] = [];
  const walk = (parent: string | null): void => {
    for (const child of nodes.filter(n => n.parentId === parent).sort((a, b) => key(a) - key(b))) {
      out.push(child);
      walk(child.id);
    }
  };
  walk(null);
  return out.length === nodes.length ? out : nodes;
}
/** Cards planned again after a change: the ones put back or added/moved, merge targets of undone merges, and those that switch between chapter and section. */
export function affectedCards(
  rootId: string,
  before: readonly StructureNode[],
  after: readonly StructureNode[],
  applied: readonly AppliedOp[],
  picked?: ReadonlySet<string>
): Set<string> {
  const kind = (list: readonly StructureNode[]): Map<string, string> =>
    new Map(list.map(n => [n.id, n.parentId === null ? "root" : n.parentId === rootId ? "chapter" : "section"]));
  const [kb, ka] = [kind(before), kind(after)];
  const live = new Set(after.map(n => n.id));
  const out = new Set<string>(picked ? after.map(n => n.id).filter(id => !kb.has(id)) : []);
  for (const a of applied) {
    if (picked ? picked.has(a.id) && a.op.kind === "merge" : a.op.kind === "add" && live.has(a.op.ref))
      out.add(a.op.kind === "merge" ? a.op.into : (a.op as { ref: string }).ref);
    if (!picked && a.op.kind === "move" && live.has(a.op.card)) out.add(a.op.card);
  }
  for (const n of after) if (kb.has(n.id) && kb.get(n.id) !== ka.get(n.id)) out.add(n.id);
  return out;
}

// ── Archive: removed and merged chapter notes are parked, never deleted ──
/** A free path in the `Archive` folder next to the note: `Archive/<name>`, then `<name> (2)`, `(3)`… */
export function archiveTarget(path: string, exists: (p: string) => boolean): string {
  const slash = path.lastIndexOf("/") + 1;
  const file = path.slice(slash);
  const dot = file.lastIndexOf(".");
  const [base, ext] = dot > 0 ? [file.slice(0, dot), file.slice(dot)] : [file, ""];
  for (let n = 1; ; n++) {
    const candidate = `${path.slice(0, slash)}Archive/${base}${n > 1 ? ` (${n})` : ""}${ext}`;
    if (!exists(candidate)) return candidate;
  }
}
/** Where an undo puts parked notes back: never over a file that is there now, never from an Archive file that is gone. */
export function planRestore(
  archived: Record<string, string>,
  cards: readonly string[],
  originals: Record<string, string>,
  exists: (p: string) => boolean
): {
  moves: { card: string; from: string; to: string }[];
  blocked: { card: string; code: "target_occupied" | "archive_missing" }[];
} {
  const out: ReturnType<typeof planRestore> = { moves: [], blocked: [] };
  const taken = new Set<string>();
  for (const card of cards.filter(c => archived[c] !== undefined)) {
    const [from, to] = [archived[card], originals[card]];
    if (!exists(from)) out.blocked.push({ card, code: "archive_missing" });
    else if (!to || exists(to) || taken.has(to)) out.blocked.push({ card, code: "target_occupied" });
    else {
      taken.add(to);
      out.moves.push({ card, from, to });
    }
  }
  return out;
}

/** One card change the chat asks for (the parser's `add_child`, `move_topic`, `delete_topic`, `rename_topic`, already kept as valid). */
export type ChatStructureItem =
  | { kind: "add"; parentId: string; title: string; summary: string; beforeId?: string; reason?: string; ref?: string }
  | { kind: "move"; nodeId: string; newParentId: string; beforeId?: string; reason?: string }
  | { kind: "remove"; nodeId: string; branch?: boolean; reason?: string }
  | { kind: "rename"; nodeId: string; title: string; reason?: string };

/**
 * Chat items as structure ops on `input`. `beforeId` (put in front of that child) becomes `after` (the sibling before it), looked up in
 * the tree as the items so far leave it; a branch delete becomes removes, deepest first. Ids are `chat-<stamp>-<i>`, new cards' refs
 * `chat-<stamp>-new<i>`; both are unique among the tree's ids. `simulateStructure` still decides what is allowed.
 */
export function chatStructureOps(
  items: readonly ChatStructureItem[],
  input: StructureInput,
  stamp: string
): StructureOp[] {
  const tree = new Tree(input.rootId, input.nodes);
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
  const deepestFirst = (id: string): string[] => [...tree.children(id).flatMap(deepestFirst), id];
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
      const ids = item.branch && tree.has(item.nodeId) ? deepestFirst(item.nodeId) : [item.nodeId];
      for (const id of ids) {
        push({ kind: "remove", card: id, reason: item.reason });
        if (!tree.children(id).length) tree.drop(id);
      }
    } else push({ kind: "rename", card: item.nodeId, title: item.title, reason: item.reason });
  });
  return ops;
}
