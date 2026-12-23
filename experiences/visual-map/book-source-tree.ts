import { Modal, type App } from "obsidian";
import { t } from "../../i18n";
import { readBookPipeline } from "../../core/book-pipeline/model";
import { shareTrees, treeCardIds } from "../../core/share-trees";
import type { MapDocument } from "../../map-model";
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
