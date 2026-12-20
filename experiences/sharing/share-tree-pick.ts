import { Modal, Setting, type App } from "obsidian";
import { t } from "../../i18n";
import type { BookKind } from "../../core/book-pipeline/book-kind";
import type { ShareSource } from "./share-exporter";
import { ShareModal, type ShareModalOptions } from "./share-modal";
import { bookKindConflict, shareTrees, sourceForTree, type ShareTree } from "./share-trees";

const kindLabel = (kind: BookKind): string => t(`ui.book_kind_${kind}`);

/** How a tree is named in the list: its root title and its type (a book: its kind, or "kind to check" when the two sources disagree). */
export function shareTreeLabel(tree: ShareTree): string {
  const title = tree.title || t("share.tree_untitled");
  const type =
    tree.type === "analysis"
      ? t("ui.tree_kind_analysis")
      : tree.type === "knowledge"
        ? t("ui.tree_kind_topdown")
        : bookKindConflict(tree)
          ? t("share.tree_book_unsure")
          : kindLabel(tree.rootKind ?? "illustrated");
  return `${title} · ${type}`;
}

/**
 * The share dialog's first step on a map with several trees: which tree to share and, for a book whose root card and progress record
 * name different kinds (or whose record cannot be read), which kind to export it as. `onPick` gets the source cut down to that tree.
 */
export class ShareTreePickModal extends Modal {
  private picked = false;

  constructor(
    app: App,
    private readonly source: ShareSource,
    private readonly trees: readonly ShareTree[],
    private readonly onPick: (source: ShareSource) => void
  ) {
    super(app);
  }

  onOpen(): void {
    this.titleEl.setText(t("share.title"));
    if (this.trees.length === 1) this.choose(this.trees[0]);
    else this.showList();
  }

  onClose(): void {
    this.contentEl.empty();
  }

  private showList(): void {
    this.contentEl.empty();
    this.contentEl.createEl("p", { text: t("share.tree_pick_intro"), cls: "vam-modal-intro" });
    for (const tree of this.trees)
      new Setting(this.contentEl)
        .setName(shareTreeLabel(tree))
        .addButton(button => button.setButtonText(t("share.tree_pick_button")).onClick(() => this.choose(tree)));
  }

  private choose(tree: ShareTree): void {
    if (bookKindConflict(tree)) this.showConflict(tree);
    else this.finish(tree);
  }

  private showConflict(tree: ShareTree): void {
    this.contentEl.empty();
    const root = tree.rootKind ?? "illustrated";
    const run = tree.runKind === "unreadable" || tree.runKind === undefined ? undefined : tree.runKind;
    this.contentEl.createEl("p", {
      text: t(
        "share.tree_kind_conflict_0_1_2",
        tree.title || t("share.tree_untitled"),
        kindLabel(root),
        run ? kindLabel(run) : t("share.tree_kind_unreadable")
      ),
      cls: "vam-modal-intro"
    });
    const setting = new Setting(this.contentEl).addButton(button =>
      button.setButtonText(t("share.tree_kind_use_0", kindLabel(root))).onClick(() => this.finish(tree, root))
    );
    if (run)
      setting.addButton(button =>
        button.setButtonText(t("share.tree_kind_use_0", kindLabel(run))).onClick(() => this.finish(tree, run))
      );
    setting.addButton(button => button.setButtonText(t("share.tree_back")).onClick(() => this.showList()));
  }

  private finish(tree: ShareTree, kind?: BookKind): void {
    if (this.picked) return;
    this.picked = true;
    this.close();
    this.onPick(sourceForTree(this.source, tree, kind));
  }
}

/**
 * Opens the share dialog. A map with one tree opens it as before; with several, the owner first picks the tree (a finished book's
 * "Save as HTML" takes the active book's tree without asking, unless its kinds disagree).
 */
export function openShareFor(app: App, options: ShareModalOptions): void {
  const open = (source: ShareSource): void => new ShareModal(app, { ...options, source }).open();
  const trees = shareTrees(options.source);
  if (trees.length < 2) return open(options.source);
  const active = options.saveOnly
    ? trees.find(tree => tree.record !== undefined && tree.record === options.source.map.bookPipeline)
    : undefined;
  if (active && !bookKindConflict(active)) return open(sourceForTree(options.source, active));
  new ShareTreePickModal(app, options.source, active ? [active] : trees, open).open();
}
