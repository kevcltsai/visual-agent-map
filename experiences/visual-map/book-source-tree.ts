import { Modal, type App } from "obsidian";
import { t } from "../../i18n";
import { readBookPipeline } from "../../core/book-pipeline/model";
import { bookRootOf, bookTreeRoots } from "../../core/book-tree";
import { shareTrees, treeCardIds } from "../../core/share-trees";
import type { MapDocument } from "../../map-model";
import { layoutOf } from "../../map-layout";
import { readingOrder } from "./presentation-order";
import { modalActions } from "../../ui/modals/action-bar";

/**
 * The trees a new book tree can grow from, by their root's id: every tree with branches, on a map that has no book yet (neither a book
 * tree nor a run). Empty on any other map: there the book that is on the map is meant.
 */
export function bookSourceTrees(map: MapDocument): string[] {
  const roots = map.nodes.filter(node => !node.parentId);
  if (roots.some(root => root.treeKind === "book") || readBookPipeline(map).kind !== "absent") return [];
  const parents = new Set(map.nodes.map(node => node.parentId));
  return roots.filter(root => parents.has(root.id)).map(root => root.id);
}

/**
 * The book trees to choose from, by their root's id: on a map with several, while the open book is not in the middle of its work.
 * Empty on any other map.
 */
export function bookTreesToPick(map: MapDocument): string[] {
  const roots = bookTreeRoots(map.nodes);
  const read = readBookPipeline(map);
  const free =
    read.kind === "absent" ||
    (read.kind === "usable" && (read.data.phase === "done" || read.data.status === "stopped"));
  return roots.length > 1 && free ? roots.map(root => root.id) : [];
}

/** The tree the owner means without being asked: the one holding every selected card, else the only one there is. */
export function meantSourceTree(
  map: MapDocument,
  trees: readonly string[],
  selected: readonly string[]
): string | undefined {
  if (trees.length === 1) return trees[0];
  const holding = trees.filter(rootId => {
    const cards = treeCardIds(map.nodes, rootId);
    return selected.some(id => cards.has(id));
  });
  return holding.length === 1 ? holding[0] : undefined;
}

/** What the owner gives VAM to make a new book of. */
export interface BookMaterial {
  /** The card the book is about: the tree's root, or the selected branch. */
  sourceId: string;
  /** `all`: the whole tree. `branch`: one selected card and what hangs under it. `picked`: the selected cards. `title`: a card with nothing under it. */
  kind: "all" | "branch" | "picked" | "title";
  /** The research cards the book is made of (`picked` in reading order: they become its chapters). */
  cards: string[];
}

/** `picks` of the book tree plan: hand-picked cards, none for a title alone, and undefined where the branches are the chapters. */
export const picksOf = ({ kind, cards }: BookMaterial): string[] | undefined =>
  kind === "picked" ? cards : kind === "title" ? [] : undefined;

/**
 * What the owner means by the selection when a new book starts. Two cards or more: those cards. One card with cards under it: that branch.
 * One card alone, or none: the whole tree. The tree's own root among the picks is the book's subject, not a chapter. Undefined when
 * several trees are left to choose from, and on a map that already has a book.
 */
export function bookMaterial(
  map: MapDocument,
  selected: readonly string[],
  options: { sourceId?: string; whole?: boolean } = {}
): BookMaterial | undefined {
  const trees = bookSourceTrees(map);
  const all = (sourceId: string): BookMaterial => ({
    sourceId,
    kind: "all",
    cards: [...treeCardIds(map.nodes, sourceId)]
  });
  if (options.sourceId) return all(options.sourceId);
  const roots = map.nodes.filter(node => !node.parentId);
  if (readBookPipeline(map).kind !== "absent") return undefined;
  // Of several book trees only the open one is meant.
  const open = bookRootOf(map);
  const book = bookTreeRoots(map.nodes).filter((root, _, all) => all.length === 1 || root.id === open?.id);
  // A card alone: the only tree there is, or the one selected beside others. An outline's book tree is used as it is.
  const chosen = roots.length === 1 ? roots : roots.filter(root => selected.includes(root.id));
  const lone = (book.length ? book : chosen).filter(root => treeCardIds(map.nodes, root.id).size === 1);
  if (lone.length === 1 && (!trees.length || selected.length === 1))
    return { sourceId: lone[0].id, kind: "title", cards: [lone[0].id] };
  if (!trees.length) return undefined;
  const treeOf = new Map(trees.flatMap(root => [...treeCardIds(map.nodes, root)].map(id => [id, root] as const)));
  const picked = new Set(selected.filter(id => treeOf.has(id)));
  if (!options.whole) {
    const cards = readingOrder(map.nodes, {
      includeHidden: true,
      balanced: layoutOf(map).direction === "balanced"
    }).filter(id => picked.has(id) && !trees.includes(id));
    if (cards.length > 1) {
      const count = (root: string): number => cards.filter(id => treeOf.get(id) === root).length;
      const [sourceId] = [...trees].sort((a, b) => count(b) - count(a));
      return { sourceId, kind: "picked", cards };
    }
    const under = cards.length === 1 ? treeCardIds(map.nodes, cards[0]) : undefined;
    if (under && under.size > 1) return { sourceId: cards[0], kind: "branch", cards: [...under] };
  }
  const tree = meantSourceTree(map, trees, selected);
  return tree ? all(tree) : undefined;
}

/** Several trees and no card selected: asks once which one the book is made from; one click picks it. */
export class BookSourcePick extends Modal {
  constructor(
    app: App,
    private readonly trees: readonly { rootId: string; label: string }[],
    private readonly onPick: (rootId: string) => void
  ) {
    super(app);
  }

  onOpen(): void {
    this.titleEl.setText(t("ui.book_source_title"));
    const list = this.contentEl.createDiv({ cls: "vam-share-tree-list" });
    for (const tree of this.trees) {
      const row = list.createEl("button", { text: tree.label, cls: "vam-share-tree-option" });
      row.addEventListener("click", () => {
        this.close();
        this.onPick(tree.rootId);
      });
    }
    const actions = modalActions(this);
    actions.createEl("button", { text: t("ui.cancel") }).addEventListener("click", () => this.close());
  }

  onClose(): void {
    this.contentEl.empty();
  }
}

/** The rows of {@link BookSourcePick}: the trees' titles; the kind of tree is named only when the kinds differ. */
export function sourceTreeRows(
  map: MapDocument,
  trees: readonly string[],
  titleOf: (id: string) => string
): { rootId: string; label: string }[] {
  const listed = shareTrees(map.nodes, id => titleOf(id).trim() || t("share.tree_untitled")).filter(tree =>
    trees.includes(tree.rootId)
  );
  const mixed = listed.some(tree => tree.type !== listed[0].type);
  const named = { question: "share.tree_option_question_0", knowledge: "share.tree_option_knowledge_0" } as const;
  return listed.map(tree => ({
    rootId: tree.rootId,
    label: mixed ? t(tree.type === "question" ? named.question : named.knowledge, tree.title) : tree.title
  }));
}
