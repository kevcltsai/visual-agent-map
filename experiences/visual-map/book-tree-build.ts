import { Notice } from "obsidian";
import { t } from "../../i18n";
import { clone, type MapDocument, type MapNode, type TopicRelation } from "../../map-model";
import { layoutOf, type HeightOf } from "../../map-layout";
import { allowsBranchLayout } from "../../layouts/compose";
import { isManagedMapPath, type Note } from "../../repository";
import { clearOfTexts } from "../../map-layout-text";
import { addAnalysisTree } from "../../core/analysis-commit-here";
import { inertCode } from "../../core/inert-code";
import { bookTreeNodes, bookTreeRelations, planBookTree } from "../../core/book-tree";
import { bookTreeOverText } from "./book-pipeline-start-modal";
import type VisualAgentMapPlugin from "../../main";
import type { TopicSelection } from "./topic-selection";

/** What making a book tree needs from the map view. */
export interface BookTreeHost {
  plugin(): VisualAgentMapPlugin;
  map(): MapDocument | null;
  path(): string;
  notes(): Map<string, Note>;
  selection(): TopicSelection;
  /** Writes the new notes and the map edit (cards, links) as one transaction and one history step. */
  writeNewBranches(
    before: MapDocument,
    create: (
      copies: MapNode[],
      pairs: Array<{ from: string; to: string }>,
      relations: TopicRelation[]
    ) => Promise<void>,
    placeTree: (nodes: MapNode[], copies: MapNode[], map: MapDocument) => MapNode[]
  ): Promise<MapNode[]>;
  cardHeightOf(): HeightOf;
  render(): void;
  focusNode(node: MapNode): void;
}

/**
 * "Make a book tree": from the selected topic, a third kind of tree grows on the same map. The book is a new root with one chapter
 * for each branch under the topic, and each of them points back with a "derived from" link. The research tree is not changed, and no
 * text is copied (the chapters are empty cards; writing them is a later step).
 */
export class BookTreeBuild {
  constructor(private readonly host: BookTreeHost) {}

  /** A book tree needs a managed, ordinary map whose direction lets one tree stand on its own (the same rule as a new issue tree). */
  available(): boolean {
    const map = this.host.map();
    if (!map || !isManagedMapPath(this.host.plugin().settings, this.host.path())) return false;
    if (map.aim) return false;
    return allowsBranchLayout(layoutOf(map).direction);
  }

  /** Makes the tree from `sourceId`, else from the selected topic; `picks`: its chapters, instead of the branches. True when it was made. */
  async make(sourceId?: string, picks?: readonly string[]): Promise<boolean> {
    const map = this.host.map();
    if (!map || !this.available()) {
      new Notice(t("ui.book_tree_unavailable"));
      return false;
    }
    const selected = sourceId ?? this.host.selection().state.selected;
    const titleOf = (id: string): string => this.host.notes().get(id)?.title || "";
    const plan = selected
      ? planBookTree(
          map.nodes,
          selected,
          titleOf,
          title => t("ui.book_tree_root_0", title),
          () => crypto.randomUUID(),
          picks
        )
      : null;
    if (!plan) {
      new Notice(t("ui.book_tree_need_topic"));
      return false;
    }
    let made: MapNode | undefined;
    try {
      await this.host.plugin().mutate(async () => {
        const current = this.host.map();
        if (!current) throw new Error("no map");
        const before = clone(current);
        const { model } = this.host.plugin().currentModelChoice();
        const tops = await this.host.writeNewBranches(
          before,
          async (copies, _pairs, relations) => {
            const cards = [plan.root, ...plan.chapters];
            const notes: MapNode[] = [];
            for (const card of cards)
              notes.push(
                await this.host
                  .plugin()
                  .repo.createNote(inertCode(card.title), model, before, this.host.path(), "workspace", {
                    nodeId: card.id
                  })
              );
            copies.push(...bookTreeNodes(plan, notes));
            relations.push(...bookTreeRelations(plan));
          },
          (nodes, copies, now) =>
            clearOfTexts(
              {
                nodes: addAnalysisTree(
                  nodes.filter(node => !copies.some(copy => copy.id === node.id)),
                  copies,
                  this.host.cardHeightOf(),
                  layoutOf(now)
                ),
                items: now.canvasItems ?? []
              },
              new Set(copies.map(copy => copy.id)),
              this.host.cardHeightOf()
            ).nodes
        );
        made = tops[0];
      });
    } catch {
      new Notice(t("ui.book_tree_failed"));
      return false;
    }
    if (!made) return false;
    // Made on the way to a book: the book starts right after, and its own bar says the rest.
    if (!sourceId)
      new Notice(
        [
          t("ui.book_tree_made_0", String(plan.chapters.length)),
          ...(plan.over ? [bookTreeOverText(plan.over)] : [])
        ].join("\n")
      );
    const root = this.host.map()?.nodes.find(node => node.id === made?.id);
    if (!root) return false;
    this.host.selection().setSelected(root.id);
    this.host.render();
    this.host.focusNode(root);
    return true;
  }
}
