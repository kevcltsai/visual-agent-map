import { Modal, Notice, type App } from "obsidian";
import { t } from "../../i18n";
import { bookTreeKind, restrictSourceToTree, shareTrees, treeCardIds, type ShareTree } from "../../core/share-trees";
import type { BookKind } from "../../core/book-pipeline/book-kind";
import { modalActions } from "../../ui/modals/action-bar";
import type { ShareSource } from "./share-exporter";

const KIND_KEY = {
  illustrated: "ui.book_kind_illustrated",
  figures: "ui.book_kind_figures",
  atlas: "ui.book_kind_atlas"
} as const;

/** One row of the first step: what the owner reads, and the tree it stands for (absent = the whole map). */
export interface TreeChoice {
  label: string;
  /** Short name the share dialog shows under its title: "title・kind" for a book. */
  shown: string;
  tree?: ShareTree;
  kind?: BookKind | "unknown";
}

/** The rows of the first step; empty when the map has one tree (no step). */
export function treeChoices(source: ShareSource): TreeChoice[] {
  const titleOf = (id: string): string => source.notes.get(id)?.title?.trim() || t("share.tree_untitled");
  const trees = shareTrees(source.map.nodes, titleOf);
  if (!trees.length) return [];
  const rows = trees.map((tree): TreeChoice => {
    if (tree.type === "book") {
      const ids = treeCardIds(source.map.nodes, tree.rootId);
      const kind = bookTreeKind(source.map, ids, source.notes.get(tree.rootId));
      return kind === "unknown"
        ? { tree, kind, label: t("share.tree_option_book_unknown_0", tree.title), shown: tree.title }
        : {
            tree,
            kind,
            label: t("share.tree_option_book_0_1", tree.title, t(KIND_KEY[kind])),
            shown: `${tree.title}・${t(KIND_KEY[kind])}`
          };
    }
    const key = tree.type === "question" ? "share.tree_option_question_0" : "share.tree_option_knowledge_0";
    return { tree, label: t(key, tree.title), shown: tree.title };
  });
  return [...rows, { label: t("share.tree_option_all"), shown: t("share.tree_option_all") }];
}

/** The source the chosen row shares, or null (with a notice) when its kind cannot be told: nothing is shared by a default. */
export function sourceForChoice(source: ShareSource, choice: TreeChoice): ShareSource | null {
  if (choice.kind === "unknown") {
    new Notice(t("share.tree_kind_unknown_0", choice.tree?.title ?? ""));
    return null;
  }
  return choice.tree ? restrictSourceToTree(source, choice.tree.rootId) : { ...source, everyTree: true };
}

/** The first step of the share dialog: every tree of the map, one click picks the one to share. */
export class ShareTreePick extends Modal {
  constructor(
    app: App,
    private readonly choices: readonly TreeChoice[],
    private readonly onPick: (choice: TreeChoice) => boolean
  ) {
    super(app);
  }

  onOpen(): void {
    this.titleEl.setText(t("share.tree_step_title"));
    this.contentEl.createEl("p", { text: t("share.tree_step_desc"), cls: "vam-modal-intro" });
    const list = this.contentEl.createDiv({ cls: "vam-share-tree-list" });
    for (const choice of this.choices) {
      const row = list.createEl("button", { text: choice.label, cls: "vam-share-tree-option" });
      row.addEventListener("click", () => {
        if (this.onPick(choice)) this.close();
      });
    }
    const actions = modalActions(this);
    actions.createEl("button", { text: t("ui.cancel") }).addEventListener("click", () => this.close());
  }

  onClose(): void {
    this.contentEl.empty();
  }
}

/** Opens the share dialog for a tree: its source, and what the dialog says about the tree (absent when the whole map is shared as it is). */
export type ShareOpener = (source: ShareSource, tree?: { treeLabel: string; onChangeTree: () => void }) => void;

/** The start of a share: says why a map cannot be shared, else opens the dialog directly (one tree) or after the first step (several). */
export function startShareFlow(
  app: App,
  snapshot: ShareSource | "none" | "empty" | undefined,
  open: ShareOpener
): void {
  if (!snapshot || snapshot === "none") return void new Notice(t("share.unavailable_no_map"));
  if (snapshot === "empty") return void new Notice(t("share.unavailable_empty"));
  const choices = treeChoices(snapshot);
  if (!choices.length) return open(snapshot);
  const pick = (): void =>
    void new ShareTreePick(app, choices, choice => {
      const source = sourceForChoice(snapshot, choice);
      if (source) open(source, { treeLabel: choice.shown, onChangeTree: pick });
      return source !== null;
    }).open();
  pick();
}
