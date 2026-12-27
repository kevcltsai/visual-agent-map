import type { TreeProposalDraft } from "../../../ai/types";
import {
  parseStructureReview,
  type StructureNode,
  type StructureSuggestion,
  type StructureSuggestionBasis
} from "./step";

/** What a card research may propose: add and merge/move are the structure review's own (add is its `strengthen`); split is new. */
export type TreeProposalKind = "strengthen" | "move" | "merge" | "split";
export interface TreeProposal extends Omit<StructureSuggestion, "kind"> {
  kind: TreeProposalKind;
  /** split: the 2-4 new subcards under `targetId`. */
  titles?: string[];
  /** merge, move: the title of the card at `mergeIntoId` / `newParentId` when the proposal was made, for the row once that card is gone. */
  otherTitle?: string;
}
export const TREE_PROPOSALS_PER_MAP = 30;
const KINDS: readonly string[] = ["strengthen", "move", "merge", "split"];

export const proposalKey = (proposal: TreeProposal): string =>
  JSON.stringify([
    proposal.kind,
    proposal.targetId,
    proposal.newParentId ?? "",
    proposal.mergeIntoId ?? "",
    proposal.title ?? "",
    proposal.titles ?? []
  ]);

/**
 * The reply's proposals checked against the tree the model saw (`refs`: n1 → card id; `tree`: those cards as they were then).
 * A proposal that names an unknown ref, the root (except to add under it), a cycle, a no-op, a repeat, a title the card
 * already has below it, or that `blocked` refuses (AI lock, a merge the merge window would refuse) drops itself; the
 * structure review's own checks run on add, move and merge. Never throws.
 */
export function resolveTreeProposals(
  drafts: readonly TreeProposalDraft[],
  refs: Readonly<Record<string, string>>,
  tree: ReadonlyArray<StructureNode>,
  blocked: (proposal: TreeProposal) => boolean
): TreeProposal[] {
  const found: TreeProposal[] = [];
  const seen = new Set<string>();
  for (const draft of drafts) {
    try {
      const proposal = resolveOne(draft, refs, tree);
      if (!proposal || blocked(proposal)) continue;
      const key = `${proposal.kind}:${proposal.targetId}`;
      if (seen.has(key)) continue;
      seen.add(key);
      found.push(proposal);
    } catch {
      /* A malformed proposal drops only itself. */
    }
  }
  return found;
}

function resolveOne(
  draft: TreeProposalDraft,
  refs: Readonly<Record<string, string>>,
  tree: ReadonlyArray<StructureNode>
): TreeProposal | null {
  const own = (ref: string): string => (Object.prototype.hasOwnProperty.call(refs, ref) ? refs[ref] : "");
  const targetId = own(draft.ref);
  const target = tree.find(node => node.id === targetId);
  if (!target) return null;
  const below = new Set(tree.filter(node => node.parentId === targetId).map(node => node.title));
  const titles = [...new Set(draft.titles)];
  if (draft.kind === "split") {
    if (target.parentId === null || titles.length < 2 || titles.length > 4 || titles.length !== draft.titles.length)
      return null;
    if (titles.some(title => below.has(title))) return null;
    return {
      kind: "split",
      targetId,
      reason: draft.reason,
      titles,
      basis: { targetTitle: target.title, targetParentId: target.parentId } satisfies StructureSuggestionBasis
    };
  }
  if (draft.kind === "add" && (titles.length !== 1 || below.has(titles[0]))) return null;
  const item = {
    kind: draft.kind === "add" ? "strengthen" : draft.kind,
    targetId,
    reason: draft.reason,
    title: draft.kind === "add" ? titles[0] : "",
    newParentId: draft.kind === "move" ? own(draft.toRef) : "",
    mergeIntoId: draft.kind === "merge" ? own(draft.toRef) : ""
  };
  const [suggestion] = parseStructureReview(JSON.stringify({ suggestions: [item] }), tree, "en").suggestions;
  if (!suggestion) return null;
  const proposal = suggestion as TreeProposal;
  const other = tree.find(node => node.id === (proposal.mergeIntoId || proposal.newParentId));
  return other && (proposal.kind === "merge" || proposal.kind === "move")
    ? { ...proposal, otherTitle: other.title }
    : proposal;
}

/** A stored proposal read back: anything not of this shape is skipped by the store, never blocks the others. */
export function isTreeProposal(value: unknown): value is TreeProposal {
  if (typeof value !== "object" || value === null) return false;
  const item = value as Record<string, unknown>;
  const basis = item.basis as Record<string, unknown> | undefined;
  const text = (field: unknown): boolean => field === undefined || typeof field === "string";
  return (
    typeof item.kind === "string" &&
    KINDS.includes(item.kind) &&
    typeof item.targetId === "string" &&
    typeof item.reason === "string" &&
    text(item.title) &&
    text(item.newParentId) &&
    text(item.mergeIntoId) &&
    text(item.otherTitle) &&
    (item.titles === undefined ||
      (Array.isArray(item.titles) && (item.titles as unknown[]).every(title => typeof title === "string"))) &&
    typeof basis === "object" &&
    basis !== null &&
    typeof basis.targetTitle === "string" &&
    (basis.targetParentId === null || typeof basis.targetParentId === "string")
  );
}

/**
 * The map's stored proposals plus new ones: a repeat replaces the older one. Beyond the cap those that no longer fit (`stale`) go
 * first, then the oldest; `gone` hears how many of the ones that could still be taken went.
 */
export function addTreeProposals(
  existing: readonly TreeProposal[],
  added: readonly TreeProposal[],
  stale: (proposal: TreeProposal) => boolean = () => false,
  gone: (count: number) => void = () => {}
): TreeProposal[] {
  const keys = new Set(added.map(proposalKey));
  const all = [...existing.filter(proposal => !keys.has(proposalKey(proposal))), ...added];
  let over = all.length - TREE_PROPOSALS_PER_MAP;
  if (over <= 0) return all;
  const fits = all.filter(proposal => over <= 0 || !stale(proposal) || !over--);
  if (over > 0) gone(over);
  return fits.slice(-TREE_PROPOSALS_PER_MAP);
}
