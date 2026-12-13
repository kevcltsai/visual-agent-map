import { type MapNode, type MapDocument } from "../../map-model";
import { type CardDragLines } from "./card-drag-lines";
import { type MapSession } from "./session/map-session";
import { type MapChatPanel } from "./map-chat";
import { type TopicSelection, type SelectionChange } from "./topic-selection";
import { type NoteLoading } from "./note-loading";
import { type MapQueue } from "./map-queue";
import { type MapWrite } from "./map-write";
import { type CanvasHold } from "./canvas-hold";
import { type CanvasItemEdits } from "./canvas-item-edits";
import { type TopicRemoval } from "./topic-removal";
import { type CardDrop } from "./card-drop";
import { Notice } from "obsidian";
import { type AnnotatedImageItem } from "./canvas-items";
import { t } from "../../i18n";
import type VisualAgentMapPlugin from "../../main";

/** What a drag knows when the pointer lets go (read at that moment). */
export interface DragRelease {
  node: MapNode;
  card: HTMLElement;
  onPlainClick?: (
    point: { target: EventTarget | null; clientX: number; clientY: number },
    wasSelected: boolean
  ) => boolean;
  wasSelected: boolean;
  selecting: boolean;
  travelled: boolean;
  moved: boolean;
  overChat: boolean;
  locked: boolean;
  pinned: boolean;
  timelineBlocked: boolean;
  rooted: AnnotatedImageItem | undefined;
  group: Map<string, HTMLElement> | null;
  groupOrigins: Map<string, { x: number; y: number }>;
  delta: { x: number; y: number };
  origin: { x: number; y: number };
  position: { x: number; y: number };
  edges: ReturnType<CardDragLines["dragEdges"]> | null;
  placeGroup: (dx: number, dy: number) => void;
  placePicture: (dx: number, dy: number) => void;
  paint: () => void;
}

export interface CardDragDropHost {
  session(): MapSession;
  plugin(): VisualAgentMapPlugin;
  chat(): MapChatPanel | null;
  selection(): TopicSelection;
  noteLoading(): NoteLoading;
  mapQueue(): MapQueue;
  mapWrite(): MapWrite;
  canvasHold(): CanvasHold;
  canvasItemEdits(): CanvasItemEdits;
  topicRemoval(): TopicRemoval;
  cardDrop(): CardDrop;
  moveBranches(roots: MapNode[], target: MapNode | null, clearSelection?: boolean): Promise<void>;
  applySelectionChange(change: SelectionChange): void;
  openDetails(node: MapNode, intent: "user" | "follow"): void;
  canSelectTopics(): boolean;
}

/** The release of a card drag: put the card back, add it to the chat, change its parent, write its new place, or take it as a click. */
export class CardDragDrop {
  constructor(private readonly host: CardDragDropHost) {}
  private canSelectTopics(): boolean {
    return this.host.canSelectTopics();
  }
  private get map(): MapDocument | null {
    return this.host.session().map;
  }
  private get plugin(): VisualAgentMapPlugin {
    return this.host.plugin();
  }
  private get chat(): MapChatPanel | null {
    return this.host.chat();
  }
  private get selection(): TopicSelection {
    return this.host.selection();
  }
  private get noteLoading(): NoteLoading {
    return this.host.noteLoading();
  }
  private get mapQueue(): MapQueue {
    return this.host.mapQueue();
  }
  private get mapWrite(): MapWrite {
    return this.host.mapWrite();
  }
  private get canvasHold(): CanvasHold {
    return this.host.canvasHold();
  }
  private get canvasItemEdits(): CanvasItemEdits {
    return this.host.canvasItemEdits();
  }
  private get topicRemoval(): TopicRemoval {
    return this.host.topicRemoval();
  }
  private get cardDrop(): CardDrop {
    return this.host.cardDrop();
  }
  private moveBranches(roots: MapNode[], target: MapNode | null, clearSelection?: boolean): Promise<void> {
    return this.host.moveBranches(roots, target, clearSelection);
  }
  private applySelectionChange(change: SelectionChange): void {
    this.host.applySelectionChange(change);
  }
  private openDetails(node: MapNode, intent: "user" | "follow"): void {
    this.host.openDetails(node, intent);
  }
  drop(e: PointerEvent, landed: { node: MapNode; invalid: boolean } | null, drag: DragRelease): void {
    const {
      node,
      card,
      onPlainClick,
      wasSelected,
      selecting,
      travelled,
      moved,
      overChat,
      locked,
      pinned,
      timelineBlocked,
      rooted,
      group,
      groupOrigins,
      delta,
      origin,
      position,
      edges,
      placeGroup,
      placePicture,
      paint
    } = drag;
    // A plain click in selection mode is left to the click handler; a drag there must not toggle the card.
    if (selecting && !travelled) return;
    this.canvasHold.suppressClickUntil = Date.now() + 250;
    // The browser lost the pointer (or it was cancelled) without a release: put the card back.
    const putBack = (): void => {
      if (group) {
        placeGroup(0, 0);
        return;
      }
      card.style.left = `${origin.x}px`;
      card.style.top = `${origin.y}px`;
      edges?.update(origin.x, origin.y);
      placePicture(0, 0);
    };
    if (e.type === "pointercancel" || e.type === "lostpointercapture") {
      putBack();
      return;
    }
    if (overChat) {
      // Dropped on the chat: the card goes back where it was, nothing is written to the map.
      putBack();
      const ids = group ? [...group.keys()] : [node.id];
      for (const id of ids) if (this.map?.nodes.some(item => item.id === id)) this.chat?.addTopicReference(id);
      return;
    }
    if (selecting) {
      if (!group) return;
      if (landed) {
        // On a card: the picked branches become its children (same rule and write as "Move to...").
        putBack();
        if (landed.invalid) new Notice(t("ui.circular_links_are_not_allowed"));
        else if (!this.noteLoading.notesLoading())
          this.mapQueue.enqueue(
            this.canvasHold.holdCanvas(() => this.moveBranches(this.topicRemoval.selectedRoots(), landed.node))
          );
        return;
      }
      if (locked || timelineBlocked) {
        putBack();
        return;
      }
      if (this.cardDrop.groupDroppedInsideOwnBranch(group, groupOrigins, delta)) {
        // A picked card's middle is over a card of a dragged branch that stays put: the same refusal as one card.
        putBack();
        new Notice(t("ui.circular_links_are_not_allowed"));
        return;
      }
      placeGroup(delta.x, delta.y);
      const { x: dx, y: dy } = delta;
      // One change for the whole group, so one undo puts every card back.
      const edit = this.cardDrop.groupDropEdit(groupOrigins, dx, dy);
      this.mapQueue.enqueueDrop(this.canvasHold.holdCanvas(() => this.mapWrite.mapChange(edit)));
      return;
    }
    if (moved && (locked || pinned)) {
      // The Notice already showed when the drag started.
    } else if (moved && rooted) {
      // Dropped bar: the whole picture moved by the same offset, as one undo step (moveCanvasItem docks the root).
      paint();
      const dx = Math.round(position.x - origin.x),
        dy = Math.round(position.y - origin.y);
      this.mapQueue.enqueueDrop(
        this.canvasHold.holdCanvas(() => this.canvasItemEdits.moveCanvasItem(rooted.id, dx, dy))
      );
    } else if (moved && landed) {
      // On a card: the dragged branch becomes its child; the picked cards stay picked.
      putBack();
      const dragged = this.map?.nodes.find(item => item.id === node.id);
      if (landed.invalid) new Notice(t("ui.circular_links_are_not_allowed"));
      else if (dragged && !this.noteLoading.notesLoading())
        this.mapQueue.enqueue(this.canvasHold.holdCanvas(() => this.moveBranches([dragged], landed.node, false)));
    } else if (moved && this.cardDrop.droppedInsideOwnBranch(node.id, position, card)) {
      // Free-dropped with its middle on a card of its own branch (a miss of the hover above must not write it there).
      putBack();
      new Notice(t("ui.circular_links_are_not_allowed"));
    } else if (moved) {
      paint();
      const edit = this.cardDrop.cardDropEdit(node.id, { ...position }, position.x + card.offsetWidth / 2);
      this.mapQueue.enqueueDrop(this.canvasHold.holdCanvas(() => this.mapWrite.mapChange(edit)));
    } else if (e.metaKey || e.ctrlKey) {
      // The press is over: a completed selection may pan, even when the press hold's own timer has not run yet.
      this.canvasHold.pressHoldsCanvas = false;
      this.canvasHold.holdClickPan(node.id, e);
      // "Click A, then Cmd+click B" selects both; two or more picked cards is topic selection (the module decides).
      this.applySelectionChange(this.selection.cmdClick(node.id, { canMultiSelect: this.canSelectTopics() }));
    } else {
      this.canvasHold.pressHoldsCanvas = false;
      // The tool-row pan waits for the gesture to end: a second click landing now must still hit the title, not the row.
      this.canvasHold.holdClickPan(node.id, e);
      this.applySelectionChange(this.selection.click(node.id));
      if (this.noteLoading.notesLoading()) return;
      if (this.plugin.detailsShown()) this.openDetails(node, "follow");
      // A press that never moved is a click: on the title or summary text it opens that text for typing.
      onPlainClick?.(e, wasSelected);
    }
  }
}
