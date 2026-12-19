import { SUMMARY_MANUAL } from "../../core/detail-ai-hash";
import { t } from "../../i18n";
import type VisualAgentMapPlugin from "../../main";
import { descendants, type MapDocument, type MapNode } from "../../map-model";
import { type Note } from "../../repository";
import { cardsOfItem, type CanvasItemEdits } from "./canvas-item-edits";
import { removeTextNode, unlinkTextNode, type TextItem } from "./canvas-items";
import { type MapCanvas } from "./map-canvas";
import { type MapLayout } from "./map-layout";
import { type MapQueue } from "./map-queue";
import { type MapWrite } from "./map-write";
import { type RunAvailability } from "./run-availability";
import { type MapSession } from "./session/map-session";
import { type TopicSelection } from "./topic-selection";
import { type UiParts } from "./ui-parts";

/** What the text block menus need from the map view. */
export interface TextMenuHost {
  session(): MapSession;
  plugin(): VisualAgentMapPlugin;
  canvasItemEdits(): CanvasItemEdits;
  uiParts(): UiParts;
  mapCanvas(): MapCanvas;
  mapQueue(): MapQueue;
  runAvailability(): RunAvailability;
  mapWrite(): MapWrite;
  mapLayout(): MapLayout;
  selection(): TopicSelection;
  addNode(parent: MapNode | null, title: string, edit: boolean, focus: boolean): Promise<void>;
  liveLinks(text: TextItem): string[];
  updateHistoryButtons(): void;
}

/** The menu that lists a free text block's connected cards, and the promotion of a text block to a topic card. */
export class TextMenu {
  constructor(private readonly host: TextMenuHost) {}
  private get map(): MapDocument | null {
    return this.host.session().map;
  }
  private get notes(): Map<string, Note> {
    return this.host.session().notes;
  }
  /** Lists the connected cards of a free block under its button; choosing one removes that connection (one undo step). */
  openUnlinkMenu(id: string, anchor: HTMLElement): void {
    const text = (this.map?.canvasItems ?? []).find((item): item is TextItem => item.kind === "text" && item.id === id);
    if (!text || !this.host.canvasItemEdits().canEditText()) return;
    const menu = this.host.uiParts().newMenu();
    for (const cardId of this.host.liveLinks(text)) {
      const title = this.notes.get(cardId)?.title ?? cardId;
      menu.addItem(item =>
        item
          .setTitle(t("ui.text_unlink_item", title))
          .setIcon("unlink")
          .onClick(() => {
            this.host.mapCanvas().focusItemId = id;
            this.host.mapQueue().enqueue(async () => {
              await this.host.canvasItemEdits().changeCanvasItems(id, items => unlinkTextNode(items, id, cardId));
              this.host.mapCanvas().announcer?.setText(t("ui.text_link_removed"));
            });
          })
      );
    }
    const rect = anchor.getBoundingClientRect();
    menu.showAtPosition({ x: rect.left, y: rect.bottom });
  }
  /**
   * Turns a text node into a topic card (decision #2): the first line (at most 80 characters) is the title, the whole text the
   * Current Summary, the card hangs under the same topic (a free node becomes a top-level card at its own place) and the text
   * item goes away. Built from the normal add-subtopic flow; the whole thing is one undo step.
   */
  async promoteTextNode(id: string): Promise<void> {
    if (!this.map || !this.host.canvasItemEdits().canEditText()) return;
    const text = (this.map.canvasItems ?? []).find((item): item is TextItem => item.kind === "text" && item.id === id);
    if (!text) return;
    const parent = this.map.nodes.find(node => node.id === text.parentId) ?? null;
    const title = text.text
      .split(/\r?\n/)
      .map(line => line.trim())
      .find(Boolean);
    if (!title) return;
    if (this.host.canvasItemEdits().offTab(cardsOfItem(text))) return;
    // The topics after the block become the new card's children: none of them may be a card that is mid-merge.
    const followerIds = this.map.nodes.filter(node => node.afterTextId === id).map(node => node.id);
    if (followerIds.length && !this.host.runAvailability().mergeUnlocked(followerIds)) return;
    const historyMark = this.host.session().history.mark();
    try {
      const before = new Set(this.map.nodes.map(node => node.id));
      await this.host.addNode(parent, [...title].slice(0, 80).join(""), false, false);
      const child = this.map.nodes.find(node => !before.has(node.id));
      if (!child) return;
      await this.host.mapWrite().noteChange(child, { summary: text.text, summaryTextHash: SUMMARY_MANUAL });
      // The text node (and its focus) is gone after this repaint: focus lands on the new card, not on body.
      this.host.mapCanvas().focusNodeId = child.id;
      await this.host.mapWrite().mapChange(map => {
        map.canvasItems = removeTextNode(map.canvasItems ?? [], id);
        if (!map.canvasItems.length) delete map.canvasItems;
        const created = map.nodes.find(node => node.id === child.id);
        if (!created) return;
        // The topics that followed the block hang under the new card now (they follow nothing any more).
        const adopted = new Set<string>([created.id]);
        for (const node of map.nodes)
          if (node.afterTextId === id) {
            node.parentId = created.id;
            delete node.afterTextId;
            adopted.add(node.id);
            for (const below of descendants(map.nodes, node.id)) adopted.add(below);
          }
        if (parent) this.host.mapLayout().arrangeBranch(map, parent.id, adopted);
        else {
          created.x = text.x;
          created.y = text.y;
        }
      }, false);
      await this.host.plugin().rebuildDerivedData({ roots: [], mapIds: [this.map.id] });
      this.host.selection().setSelected(child.id);
      this.host.mapCanvas().announcer?.setText(t("ui.text_node_promoted"));
    } finally {
      this.host.mapCanvas().focusNodeId = null;
      this.host.session().history.collapseSince(historyMark);
      this.host.updateHistoryButtons();
    }
  }
}
