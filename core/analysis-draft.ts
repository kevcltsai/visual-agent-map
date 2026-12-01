import { contentHash } from "./content-hash";

/**
 * The Knowledge Flow analysis draft (spec §5): a transient, immutable model of the tree a Build proposes, a validator for model
 * output (treated as untrusted data), tree edits that each yield a new revision, the approval token and the compiler that turns
 * draft ids into new node ids. Pure: no I/O, no view. Nothing here persists; the draft is never a second knowledge store.
 */

/** Same bounds as the quick outline (outline-import.ts QUICK_OUTLINE_MAX_*), counted on the whole draft: 30 nodes in all, root included. */
export const DRAFT_MAX_LEVELS = 6;
export const DRAFT_MAX_NODES = 30;

export interface BuildRequest {
  sourceMapId: string;
  scopeRootId: string;
  analysisGoal: string;
  userFramework?: readonly string[];
  outputLanguage: string;
  authorizedReadScope: readonly string[];
  sourceSnapshotRevision: string;
}

export interface DraftNode {
  /** Ephemeral and unique inside one draft; carries no authority to create a path. */
  draftId: string;
  parentDraftId: string | null;
  title: string;
  warnings?: readonly string[];
}

export interface DraftReadEntry {
  nodeId: string;
  path: string;
  revision: string;
}

export interface Draft {
  revision: number;
  proposedMapTitle: string;
  analysisGoal: string;
  /** Parent before child is not required; sibling order is the order of this array. */
  nodes: readonly DraftNode[];
  /** The framework dimensions the user required, in order. Each must be a node title, in this order (preorder). */
  requiredFrameworkCoverage: readonly string[];
  sourceCoverage: string;
  readSet: readonly DraftReadEntry[];
  warnings: readonly string[];
}

export type DraftIssueCode =
  | "empty_map_title"
  | "no_root"
  | "multiple_roots"
  | "duplicate_id"
  | "empty_draft_id"
  | "dangling_parent"
  | "cycle"
  | "unreachable"
  | "empty_title"
  | "reference_syntax"
  | "unknown_field"
  | "too_many_nodes"
  | "too_deep"
  | "framework_missing"
  | "framework_order";

export interface DraftIssue {
  code: DraftIssueCode;
  draftId?: string;
  detail?: string;
}

export interface DraftValidation {
  ok: boolean;
  issues: DraftIssue[];
  warnings: string[];
}

const NODE_FIELDS = new Set(["draftId", "parentDraftId", "title", "warnings"]);

/** Wikilinks, embeds, relative markdown links and the frontmatter keys that make a note reference another: none may come from a model. */
const REFERENCE_SYNTAX =
  /\[\[|\]\]|!?\[[^\]\n]*\]\((?!\s*https?:)[^)]*\)|\b(?:living-node-refs|agent-map-id|agent-map-node|agent-map-parent|ai-card)\s*:/i;

/** Drafts are plain JSON, so a JSON round trip is a deep copy. */
const clone = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T;
const text = (value: unknown): string => (typeof value === "string" ? value : "");
const normal = (value: string): string => value.normalize("NFKC").trim().replace(/\s+/g, " ").toLowerCase();

function deepFreeze<T>(value: T): T {
  if (value && typeof value === "object" && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const child of Object.values(value)) deepFreeze(child);
  }
  return value;
}

/** Preorder (siblings in array order) of the nodes reachable from the single root; empty when there is not exactly one root. */
export function draftPreorder(nodes: readonly DraftNode[]): DraftNode[] {
  const roots = nodes.filter(node => node.parentDraftId === null);
  if (roots.length !== 1) return [];
  const children = new Map<string, DraftNode[]>();
  for (const node of nodes) {
    if (node.parentDraftId === null) continue;
    const list = children.get(node.parentDraftId);
    if (list) list.push(node);
    else children.set(node.parentDraftId, [node]);
  }
  const out: DraftNode[] = [];
  const seen = new Set<string>();
  const visit = (node: DraftNode): void => {
    if (seen.has(node.draftId)) return;
    seen.add(node.draftId);
    out.push(node);
    for (const child of children.get(node.draftId) ?? []) visit(child);
  };
  visit(roots[0]);
  return out;
}

/** Validates a draft. Never throws and never repairs: a draft with any issue is rejected whole. */
export function validateDraft(draft: Draft): DraftValidation {
  const issues: DraftIssue[] = [];
  const warnings: string[] = [];
  const nodes = draft.nodes;
  if (!text(draft.proposedMapTitle).trim()) issues.push({ code: "empty_map_title" });

  const byId = new Map<string, DraftNode>();
  for (const node of nodes) {
    const id = text(node.draftId);
    if (!id) {
      issues.push({ code: "empty_draft_id" });
      continue;
    }
    if (byId.has(id)) issues.push({ code: "duplicate_id", draftId: id });
    else byId.set(id, node);
  }

  for (const node of nodes) {
    const id = node.draftId;
    for (const key of Object.keys(node))
      if (!NODE_FIELDS.has(key)) issues.push({ code: "unknown_field", draftId: id, detail: key });
    if (!text(node.title).trim()) issues.push({ code: "empty_title", draftId: id });
    if (REFERENCE_SYNTAX.test(text(node.title))) issues.push({ code: "reference_syntax", draftId: id });
    if (node.parentDraftId !== null && !byId.has(node.parentDraftId))
      issues.push({ code: "dangling_parent", draftId: id, detail: String(node.parentDraftId) });
  }

  const roots = nodes.filter(node => node.parentDraftId === null);
  if (roots.length === 0) issues.push({ code: "no_root" });
  else if (roots.length > 1) issues.push({ code: "multiple_roots" });

  // Every node must reach the one root; a walk that loops is a cycle, one that ends at a missing parent is already dangling.
  if (roots.length === 1) {
    const rootId = roots[0].draftId;
    const reaches = new Map<string, boolean>([[rootId, true]]);
    for (const node of nodes) {
      const path: string[] = [];
      let current: DraftNode | undefined = node;
      let verdict: boolean | "cycle" | undefined;
      while (current) {
        const known = reaches.get(current.draftId);
        if (known !== undefined) {
          verdict = known;
          break;
        }
        if (path.includes(current.draftId)) {
          verdict = "cycle";
          break;
        }
        path.push(current.draftId);
        current = current.parentDraftId === null ? undefined : byId.get(current.parentDraftId);
      }
      if (verdict === undefined) verdict = false;
      if (verdict === "cycle") {
        for (const id of path) reaches.set(id, false);
        if (!issues.some(issue => issue.code === "cycle" && path.includes(issue.draftId ?? "")))
          issues.push({ code: "cycle", draftId: node.draftId });
      } else for (const id of path) reaches.set(id, verdict);
    }
    for (const node of nodes)
      if (
        !reaches.get(node.draftId) &&
        !issues.some(issue => issue.draftId === node.draftId && ["cycle", "dangling_parent"].includes(issue.code))
      )
        issues.push({ code: "unreachable", draftId: node.draftId });
  }

  if (nodes.length > DRAFT_MAX_NODES)
    issues.push({ code: "too_many_nodes", detail: `${nodes.length}>${DRAFT_MAX_NODES}` });
  const order = draftPreorder(nodes);
  if (order.length === nodes.length) {
    const level = new Map<string, number>();
    let deepest = 0;
    for (const node of order) {
      const here = node.parentDraftId === null ? 0 : (level.get(node.parentDraftId) ?? 0) + 1;
      level.set(node.draftId, here);
      deepest = Math.max(deepest, here);
    }
    if (deepest > DRAFT_MAX_LEVELS) issues.push({ code: "too_deep", detail: `${deepest}>${DRAFT_MAX_LEVELS}` });

    let cursor = -1;
    for (const dimension of draft.requiredFrameworkCoverage) {
      const wanted = normal(dimension);
      const at = order.findIndex((node, index) => index > cursor && normal(text(node.title)) === wanted);
      if (at >= 0) cursor = at;
      else
        issues.push({
          code: order.some(node => normal(text(node.title)) === wanted) ? "framework_order" : "framework_missing",
          detail: dimension
        });
    }
  }

  if (roots.length === 1 && nodes.length === 1) warnings.push("root_has_no_children");
  return { ok: issues.length === 0, issues, warnings };
}

export function createDraft(input: {
  proposedMapTitle: string;
  analysisGoal: string;
  nodes: readonly DraftNode[];
  requiredFrameworkCoverage?: readonly string[];
  sourceCoverage?: string;
  readSet?: readonly DraftReadEntry[];
  warnings?: readonly string[];
}): Draft {
  return deepFreeze(
    clone({
      revision: 1,
      proposedMapTitle: input.proposedMapTitle,
      analysisGoal: input.analysisGoal,
      nodes: input.nodes,
      requiredFrameworkCoverage: input.requiredFrameworkCoverage ?? [],
      sourceCoverage: input.sourceCoverage ?? "",
      readSet: input.readSet ?? [],
      warnings: input.warnings ?? []
    })
  );
}

export class DraftEditError extends Error {
  constructor(readonly reason: "unknown_node" | "cannot_delete_root") {
    super(`draft edit rejected: ${reason}`);
    this.name = "DraftEditError";
  }
}

export interface DraftEdit {
  draft: Draft;
  validation: DraftValidation;
}

/**
 * Every edit lands here: a new frozen revision, revalidated. The old revision stays as it was. The framework check belongs to the
 * AI reply only (analysis-tree-v2 decision 4), so an edit drops the required dimensions: the user's own outline is checked for
 * structure alone.
 */
function revise(draft: Draft, patch: Partial<Pick<Draft, "nodes" | "proposedMapTitle">>): DraftEdit {
  const next = deepFreeze(clone({ ...draft, ...patch, requiredFrameworkCoverage: [], revision: draft.revision + 1 }));
  return { draft: next, validation: validateDraft(next) };
}

const need = (draft: Draft, draftId: string): DraftNode => {
  const node = draft.nodes.find(candidate => candidate.draftId === draftId);
  if (!node) throw new DraftEditError("unknown_node");
  return node;
};

export function addChild(draft: Draft, parentDraftId: string, child: { draftId: string; title: string }): DraftEdit {
  need(draft, parentDraftId);
  return revise(draft, { nodes: [...draft.nodes, { ...child, parentDraftId }] });
}

/** A new topic at the same level, right after `afterDraftId` (sibling order is array order). The root has no sibling. */
export function addSibling(draft: Draft, afterDraftId: string, child: { draftId: string; title: string }): DraftEdit {
  const target = need(draft, afterDraftId);
  if (target.parentDraftId === null) throw new DraftEditError("cannot_delete_root");
  const nodes = [...draft.nodes];
  nodes.splice(nodes.indexOf(target) + 1, 0, { ...child, parentDraftId: target.parentDraftId });
  return revise(draft, { nodes });
}

/** Removes the node and everything below it. The root cannot be deleted (a draft without one is not editable further). */
export function deleteSubtree(draft: Draft, draftId: string): DraftEdit {
  const target = need(draft, draftId);
  if (target.parentDraftId === null) throw new DraftEditError("cannot_delete_root");
  const gone = new Set([draftId]);
  for (let grew = true; grew;) {
    grew = false;
    for (const node of draft.nodes)
      if (node.parentDraftId !== null && gone.has(node.parentDraftId) && !gone.has(node.draftId)) {
        gone.add(node.draftId);
        grew = true;
      }
  }
  return revise(draft, { nodes: draft.nodes.filter(node => !gone.has(node.draftId)) });
}

function moveAmongSiblings(draft: Draft, draftId: string, step: -1 | 1): DraftEdit {
  const target = need(draft, draftId);
  const siblings = draft.nodes
    .map((node, index) => ({ node, index }))
    .filter(entry => entry.node.parentDraftId === target.parentDraftId);
  const at = siblings.findIndex(entry => entry.node.draftId === draftId);
  const other = siblings[at + step];
  if (!other) return revise(draft, {});
  const nodes = [...draft.nodes];
  [nodes[siblings[at].index], nodes[other.index]] = [nodes[other.index], nodes[siblings[at].index]];
  return revise(draft, { nodes });
}

export const moveUp = (draft: Draft, draftId: string): DraftEdit => moveAmongSiblings(draft, draftId, -1);
export const moveDown = (draft: Draft, draftId: string): DraftEdit => moveAmongSiblings(draft, draftId, 1);

export function editTitle(draft: Draft, draftId: string, title: string): DraftEdit {
  need(draft, draftId);
  return revise(draft, { nodes: draft.nodes.map(node => (node.draftId === draftId ? { ...node, title } : node)) });
}

/** Tab: the topic becomes the last child of the sibling above it. Null when it has no sibling above (the root never moves). */
export function indent(draft: Draft, draftId: string): DraftEdit | null {
  const target = need(draft, draftId);
  if (target.parentDraftId === null) return null;
  const siblings = draft.nodes.filter(node => node.parentDraftId === target.parentDraftId);
  const above = siblings[siblings.indexOf(target) - 1];
  if (!above) return null;
  const rest = draft.nodes.filter(node => node !== target);
  let at = rest.indexOf(above);
  rest.forEach((node, index) => {
    if (node.parentDraftId === above.draftId) at = Math.max(at, index);
  });
  rest.splice(at + 1, 0, { ...target, parentDraftId: above.draftId });
  return revise(draft, { nodes: rest });
}

/** Shift+Tab: the topic becomes the sibling right after its parent. Null at the top level (a second root is not allowed). */
export function outdent(draft: Draft, draftId: string): DraftEdit | null {
  const target = need(draft, draftId);
  const parent = draft.nodes.find(node => node.draftId === target.parentDraftId);
  if (!parent || parent.parentDraftId === null) return null;
  const rest = draft.nodes.filter(node => node !== target);
  rest.splice(rest.indexOf(parent) + 1, 0, { ...target, parentDraftId: parent.parentDraftId });
  return revise(draft, { nodes: rest });
}
export const editMapTitle = (draft: Draft, proposedMapTitle: string): DraftEdit => revise(draft, { proposedMapTitle });

/** Binds an approval to exactly one revision and its content; any later edit makes it stale. */
export interface DraftApproval {
  revision: number;
  digest: string;
}

const digestOf = (draft: Draft): string => contentHash(JSON.stringify(draft));

export type ApproveResult =
  { ok: true; approval: DraftApproval } | { ok: false; reason: "stale_revision" | "invalid"; issues: DraftIssue[] };

/** Approves `revision` of `draft`: only the current revision, and only when it validates. */
export function approve(draft: Draft, revision: number): ApproveResult {
  if (revision !== draft.revision) return { ok: false, reason: "stale_revision", issues: [] };
  const validation = validateDraft(draft);
  if (!validation.ok) return { ok: false, reason: "invalid", issues: validation.issues };
  return { ok: true, approval: { revision: draft.revision, digest: digestOf(draft) } };
}

export function approvalCurrent(draft: Draft, approval: DraftApproval | null | undefined): boolean {
  return !!approval && approval.revision === draft.revision && approval.digest === digestOf(draft);
}

export interface CompiledNode {
  /** The new node id (never the draft id). */
  id: string;
  parentId: string | null;
  title: string;
  draftId: string;
}

/**
 * Turns a valid draft into nodes with newly allocated ids; parent links come only from parentDraftId. No other reference is
 * produced (a parent reads its direct children through the map structure). Throws on an invalid draft or a repeated allocated id.
 */
export function compileDraft(draft: Draft, allocateId: (draftId: string) => string): CompiledNode[] {
  const validation = validateDraft(draft);
  if (!validation.ok)
    throw new Error(`cannot compile an invalid draft: ${validation.issues.map(issue => issue.code).join(",")}`);
  const ids = new Map<string, string>();
  for (const node of draftPreorder(draft.nodes)) {
    const id = allocateId(node.draftId);
    if (!id || [...ids.values()].includes(id)) throw new Error("allocated node id is empty or repeated");
    ids.set(node.draftId, id);
  }
  return draftPreorder(draft.nodes).map(node => ({
    id: ids.get(node.draftId)!,
    parentId: node.parentDraftId === null ? null : ids.get(node.parentDraftId)!,
    title: node.title.trim(),
    draftId: node.draftId
  }));
}
