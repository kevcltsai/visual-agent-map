import { type MapSession } from "./session/map-session";
import { type KeyboardNav } from "./keyboard-nav";
import { type MapCanvas } from "./map-canvas";
import { type NoteLoading } from "./note-loading";
import { type TopicSelection } from "./topic-selection";
import { type SelectionState } from "./selection-state";
import { type TopicChatWindows } from "./topic-chat-window";
import { type HoverCard } from "./hover-card";
import { type MapChatPanel } from "./map-chat";
import { type MapCamera } from "./map-camera";
import { type MapSearchControl } from "./map-search-control";
import { type MapDocument } from "../../map-model";
import {
  type PresentationState,
  startingId,
  type PresentationAction,
  moveInOrder,
  classifyPresentationKey,
  reconcileCurrent
} from "./presentation-mode";
import { layoutOf } from "../../map-layout";
import { readingOrder } from "./presentation-order";
import { treeTextNodes, type TextItem } from "./canvas-items";
import { t } from "../../i18n";
import { isEditableTarget } from "./editable-target";

export interface PresentationSessionHost {
  session(): MapSession;
  keyboardNav(): KeyboardNav;
  mapCanvas(): MapCanvas;
  closed(): boolean;
  noteLoading(): NoteLoading;
  selection(): TopicSelection;
  selectionState(): SelectionState;
  contentEl(): HTMLElement;
  topicChatWindows(): TopicChatWindows;
  hoverPreview(): HoverCard;
  chat(): MapChatPanel | null;
  mapCamera(): MapCamera;
  mapFind(): MapSearchControl;
  keptViewport(): MapDocument["viewport"] | null;
}

/** Presentation mode on the open map: its state, its bar and its keys (presentation-session.ts). */
export class PresentationSession {
  constructor(private readonly host: PresentationSessionHost) {}
  private get map(): MapDocument | null {
    return this.host.session().map;
  }
  private get notes(): MapSession["notes"] {
    return this.host.session().notes;
  }
  private get keyboardNav(): KeyboardNav {
    return this.host.keyboardNav();
  }
  private get mapCanvas(): MapCanvas {
    return this.host.mapCanvas();
  }
  private get closed(): boolean {
    return this.host.closed();
  }
  private get noteLoading(): NoteLoading {
    return this.host.noteLoading();
  }
  private get selection(): TopicSelection {
    return this.host.selection();
  }
  private get selectionState(): SelectionState {
    return this.host.selectionState();
  }
  private get contentEl(): HTMLElement {
    return this.host.contentEl();
  }
  private get topicChatWindows(): TopicChatWindows {
    return this.host.topicChatWindows();
  }
  private get hoverPreview(): HoverCard {
    return this.host.hoverPreview();
  }
  private get chat(): MapChatPanel | null {
    return this.host.chat();
  }
  private get mapCamera(): MapCamera {
    return this.host.mapCamera();
  }
  private get mapFind(): MapSearchControl {
    return this.host.mapFind();
  }
  /** Presentation mode: null while not presenting. Lives in memory only; Map.md is never written by it. */
  presentation: PresentationState | null = null;
  private presentationBarEl: HTMLElement | null = null;
  /** The topics a presentation visits: the reading order of what is drawn (folded branches are one stop, not their descendants). */
  /** The selection a presentation session keeps (the presentation state stores a plain array). */
  private stashSelection(): { selected: string | null; multiSelected: string[] } {
    const stash = this.selection.stash();
    return { selected: stash.selected, multiSelected: [...stash.multiSelected] };
  }
  private presentationOrder(): string[] {
    if (!this.map) return [];
    const shown = new Set(this.keyboardNav.canvasNodes().map(node => node.id));
    const direction = layoutOf(this.map).direction;
    const vertical = ["down", "up"].includes(direction);
    return readingOrder(
      this.map.nodes.filter(node => shown.has(node.id)),
      {
        siblingAxis: vertical ? "x" : "y",
        // A balanced map reads its right half, then its left half: the picture book's order (bookReadingOrder).
        balanced: direction === "balanced",
        textNodes: treeTextNodes(
          this.map.canvasItems ?? [],
          this.map.nodes.map(node => node.id)
        ).attached.flatMap(text =>
          text.parentId !== undefined && shown.has(text.parentId) && this.mapCanvas.textEls.has(text.id)
            ? [{ id: text.id, parentId: text.parentId, x: text.x, y: text.y }]
            : []
        )
      }
    );
  }
  /** The start button is on only when there is something to show and the map is not in select mode. */
  canPresent(): boolean {
    return (
      !!this.map &&
      !this.closed &&
      !this.noteLoading.notesLoading() &&
      !this.selection.state.multiSelectMode &&
      this.keyboardNav.canvasNodes().length > 0
    );
  }
  startPresentation(): void {
    if (this.presentation || !this.map || !this.canPresent()) return;
    const order = this.presentationOrder();
    const first = startingId(order, this.selection.state.selected);
    if (first === null) return;
    const active = (this.contentEl.ownerDocument?.activeElement ?? null) as HTMLElement | null;
    const card = active
      ? [...this.mapCanvas.cardEls.entries()].find(([, el]) => el === active || el.contains(active))
      : undefined;
    this.mapFind.closeMapSearch(false);
    // The small window closes (a task it started keeps running and tells its result by Notice).
    this.topicChatWindows.closeTopicChatWindow();
    this.hoverPreview.clearHoverTimer();
    this.hoverPreview.hoverCard?.remove();
    this.hoverPreview.hoverCard = null;
    this.presentation = {
      order,
      currentId: first,
      viewport: { ...(this.host.keptViewport() ?? this.map.viewport) },
      ...this.stashSelection(),
      returnNodeId: card ? card[0] : null,
      returnEl: card ? null : active
    };
    this.applyPresentationMarks(true);
    // A waiting plan cannot be applied while the map is presented: its Apply greys and says why.
    this.chat?.refreshPlan();
  }
  /** One key of a presentation. Everything it does is in memory: the camera follows, nothing is saved. */
  private stepPresentation(action: PresentationAction): void {
    const session = this.presentation;
    if (!session) return;
    if (action === "exit") {
      this.exitPresentation(true);
      return;
    }
    if (action === "block") return;
    const move = moveInOrder(session.order, session.currentId, action);
    if (!move) return;
    if (move.kind === "edge") {
      this.mapCanvas.announcer?.setText(t(move.edge === "first" ? "ui.presentation_first" : "ui.presentation_last"));
      return;
    }
    session.currentId = move.id;
    this.applyPresentationMarks(true);
  }
  /** Capture-phase keydown: a presentation takes its keys and the read-only ones, and nothing reaches the cards. */
  presentationKey(event: KeyboardEvent): void {
    if (!this.presentation || this.closed) return;
    const target = event.target as HTMLElement | null;
    const inBar = !!target?.closest?.(".vam-presentation-bar");
    if (!inBar && target && (isEditableTarget(target) || target.closest?.(".vam-map-chat"))) return;
    // On the bar's own button Enter and Space click it.
    if (inBar && (event.key === "Enter" || event.key === " ")) return;
    const action = classifyPresentationKey(event);
    if (!action) return;
    event.preventDefault();
    event.stopPropagation();
    this.stepPresentation(action);
  }
  /**
   * Called at the end of every paint and after each step: re-reads the order (a repaint may have removed the current
   * topic), marks the current card, draws the bar, centres the card and keeps DOM focus on it.
   * `announce` speaks the position; a plain repaint speaks only when the topic changed under it.
   */
  applyPresentationMarks(announce = false): void {
    const session = this.presentation;
    if (!session || !this.map) return;
    const order = this.presentationOrder();
    const currentId = reconcileCurrent(session.order, order, session.currentId);
    if (currentId === null) {
      this.exitPresentation(this.mapCanvas.cardEls.size > 0);
      return;
    }
    if (currentId !== session.currentId) announce = true;
    session.order = order;
    session.currentId = currentId;
    this.contentEl.dataset.presenting = "true";
    if (this.mapCanvas.stageEl) this.mapCanvas.stageEl.dataset.presenting = "true";
    for (const [id, card] of this.mapCanvas.cardEls) card.toggleClass("is-presenting", id === currentId);
    for (const [id, el] of this.mapCanvas.textEls) el.toggleClass("is-presenting", id === currentId);
    this.presentationBarEl?.remove();
    this.presentationBarEl = null;
    const overlay = this.contentEl.querySelector?.<HTMLElement>(".vam-canvas-overlay");
    const index = order.indexOf(currentId);
    if (overlay) {
      const bar = overlay.createDiv({ cls: "vam-presentation-bar", attr: { role: "group" } });
      bar.createSpan({ cls: "vam-presentation-count", text: t("ui.presentation_count_0_1", index + 1, order.length) });
      const exit = bar.createEl("button", {
        cls: "vam-presentation-exit",
        text: t("ui.presentation_exit"),
        attr: { type: "button" }
      });
      exit.addEventListener("click", event => {
        event.stopPropagation();
        this.exitPresentation(true);
      });
      this.presentationBarEl = bar;
    }
    const target = this.map.nodes.find(node => node.id === currentId);
    if (target) this.mapCamera.focusNode(target, false);
    const textStop = (this.map.canvasItems ?? []).find(
      (item): item is TextItem => item.kind === "text" && item.id === currentId
    );
    if (textStop) {
      this.mapCamera.focusNode(
        {
          id: textStop.id,
          path: "",
          parentId: textStop.parentId ?? null,
          x: textStop.x,
          y: textStop.y,
          collapsed: false
        },
        false
      );
      const el = this.mapCanvas.textEls.get(currentId);
      const active = this.contentEl.ownerDocument?.activeElement ?? null;
      if (el && (announce || !active || !this.contentEl.contains(active)) && active !== el)
        el.focus({ preventScroll: true });
      if (announce)
        this.mapCanvas.announcer?.setText(
          t(
            "ui.presentation_position_0_1_2",
            index + 1,
            order.length,
            t("ui.text_node_label", textStop.text.slice(0, 60))
          )
        );
      return;
    }
    const card = this.mapCanvas.cardEls.get(currentId);
    const active = this.contentEl.ownerDocument?.activeElement ?? null;
    const lost = !active || active === this.contentEl || !this.contentEl.contains(active);
    if (card && (announce || lost) && active !== card) card.focus({ preventScroll: true });
    const title = this.notes.get(currentId)?.title ?? "";
    // A write-back can rename the current card under the presentation: read the new title, once.
    if (session.spokenTitle !== undefined && session.spokenTitle !== title) announce = true;
    session.spokenTitle = title;
    if (announce)
      this.mapCanvas.announcer?.setText(t("ui.presentation_position_0_1_2", index + 1, order.length, title));
  }
  /**
   * Leaves the presentation. `restore` puts back the viewport (in memory, never saved), the selection and the focus;
   * switching maps or closing the view passes false because nothing of the old map is worth restoring.
   */
  exitPresentation(restore = true): void {
    const session = this.presentation;
    if (!session) return;
    this.presentation = null;
    delete this.contentEl.dataset.presenting;
    if (this.mapCanvas.stageEl) delete this.mapCanvas.stageEl.dataset.presenting;
    this.presentationBarEl?.remove();
    this.presentationBarEl = null;
    for (const card of this.mapCanvas.cardEls.values()) card.toggleClass("is-presenting", false);
    this.chat?.refreshPlan();
    if (!restore || this.closed || !this.map) return;
    const ids = new Set(this.map.nodes.map(node => node.id));
    const previous = this.selection.state.selected,
      touched = [...this.selection.state.multiSelected];
    this.selection.restore(session, ids);
    const restored = this.selection.state;
    this.selectionState.commitSelection(previous, restored.selected, [...touched, ...restored.multiSelected]);
    if (!this.map) return;
    this.map.viewport = { ...session.viewport };
    this.mapCamera.transform();
    const card = session.returnNodeId ? this.mapCanvas.cardEls.get(session.returnNodeId) : undefined;
    const back =
      card ?? (session.returnEl?.isConnected && this.contentEl.contains(session.returnEl) ? session.returnEl : null);
    (back ?? this.contentEl).focus({ preventScroll: true });
    this.mapCanvas.announcer?.setText(t("ui.presentation_exited"));
  }
}
