import { justDoneOf } from "./just-done";
import { type MapSession } from "./session/map-session";
import { type MapSearchControl } from "./map-search-control";
import { type TopicSelection, type SelectionChange } from "./topic-selection";
import { type KeyboardNav } from "./keyboard-nav";
import { type SelectionBar } from "./selection-bar";
import { type MapCanvas } from "./map-canvas";
import { type ChatPicture } from "./chat-picture";
import { type CanvasChrome } from "./canvas-chrome";
import { type CardToolbar } from "./card-toolbar";
import { type MapChatPanel } from "./map-chat";
import { type RelationLines } from "./relation-lines";
import { type MapDocument, type MapNode } from "../../map-model";
import type VisualAgentMapPlugin from "../../main";

export interface SelectionStateHost {
  session(): MapSession;
  closed(): boolean;
  plugin(): VisualAgentMapPlugin;
  selection(): TopicSelection;
  keyboardNav(): KeyboardNav;
  selectionBar(): SelectionBar;
  mapCanvas(): MapCanvas;
  chatPicture(): ChatPicture;
  mapFind(): MapSearchControl;
  canvasChrome(): CanvasChrome;
  cardToolbar(): CardToolbar;
  chat(): MapChatPanel | null;
  relationLines(): RelationLines;
  render(): void;
  /** The selection is painted: what the selected card alone shows follows. */
  selected(): void;
}

/** Repaints what a change of the selection touches, without rebuilding the map where it can. */
export class SelectionState {
  constructor(private readonly host: SelectionStateHost) {}
  private get map(): MapDocument | null {
    return this.host.session().map;
  }
  private get closed(): boolean {
    return this.host.closed();
  }
  private get plugin(): VisualAgentMapPlugin {
    return this.host.plugin();
  }
  get selection(): TopicSelection {
    return this.host.selection();
  }
  private get keyboardNav(): KeyboardNav {
    return this.host.keyboardNav();
  }
  private get selectionBar(): SelectionBar {
    return this.host.selectionBar();
  }
  private get mapCanvas(): MapCanvas {
    return this.host.mapCanvas();
  }
  private get chatPicture(): ChatPicture {
    return this.host.chatPicture();
  }
  private get mapFind(): MapSearchControl {
    return this.host.mapFind();
  }
  private get canvasChrome(): CanvasChrome {
    return this.host.canvasChrome();
  }
  private get cardToolbar(): CardToolbar {
    return this.host.cardToolbar();
  }
  private get chat(): MapChatPanel | null {
    return this.host.chat();
  }
  private get relationLines(): RelationLines {
    return this.host.relationLines();
  }
  private get app(): VisualAgentMapPlugin["app"] {
    return this.host.plugin().app;
  }
  private render(): void {
    this.host.render();
  }
  cardChecks = new Map<string, HTMLInputElement>();
  selectionBarEl: HTMLElement | null = null;
  /** Repaints only the named cards from the current selection state (class, aria-selected, roving tabindex, checkbox). */
  paintCards(ids: Iterable<string | null>): void {
    for (const id of new Set(ids)) {
      const card = id ? this.mapCanvas.cardEls.get(id) : undefined;
      if (!id || !card) continue;
      const on = id === this.selection.state.selected || this.selection.state.multiSelected.has(id);
      card.toggleClass("is-selected", on);
      if (on) this.cardToolbar.alignCardTools(card);
      card.setAttr("aria-selected", String(on));
      card.tabIndex = id === this.selection.state.tabStopId ? 0 : -1;
      const check = this.cardChecks.get(id);
      if (check) check.checked = this.selection.state.multiSelected.has(id);
    }
    this.cardToolbar.syncToolsVisibility();
    this.chat?.refreshSelection();
    this.relationLines.syncRelationClasses();
  }
  /**
   * Moves the selection without rebuilding the map: only the previous and next cards, the changed multi-select
   * cards and the two tab stops are repainted, and the selection bar is refreshed in selection mode.
   */
  applySelectionState(prevId: string | null, nextId: string | null, touched: Iterable<string> = []): void {
    // Picking, clearing or extending the topic selection ends a line selection.
    const shown = (this.map ? this.keyboardNav.canvasNodes() : []).map(node => ({
      id: node.id,
      parentId: node.parentId ?? null
    }));
    const stops: Array<string | null> = [];
    const relation = this.selection.state.selectedRelation;
    if (relation) this.selection.deselectRelation(relation);
    stops.push(...this.selection.resetTabStop(shown).touched);
    this.paintCards([prevId, nextId, ...stops, ...touched]);
    this.host.selected();
    this.refreshBar();
    this.syncOutlineActive(nextId);
  }
  /** What the bar of selection mode says and offers follows the chosen cards. */
  refreshBar(): void {
    const workspace = this.selectionBarEl?.parentElement;
    if (!this.selection.state.multiSelectMode || !this.selectionBarEl?.isConnected || !workspace) return;
    // The keyboard may be on one of its buttons (after a color was picked, or while an AI run draws cards): it stays on that button.
    const active = workspace.ownerDocument?.activeElement ?? null;
    const held = this.selectionBarEl.contains(active) ? this.mapCanvas.describeMapFocus(active) : null;
    const bar = this.selectionBar.renderSelectionBar(workspace);
    this.selectionBarEl.replaceWith(bar);
    this.selectionBarEl = bar;
    if (held) this.mapCanvas.restoreMapFocus(held);
  }
  /** The outline highlights the selected topic; with no selection it falls back to the opened note. */
  private syncOutlineActive(nextId: string | null): void {
    const selected = nextId ? this.map?.nodes.find(node => node.id === nextId)?.path : undefined;
    this.plugin.setOutlineActive(selected ?? this.app?.workspace?.getActiveFile?.()?.path ?? "");
  }
  /** Selection changed: repaint in place, or render fully where selection also drives other chrome (AIM). */
  commitSelection(prevId: string | null, nextId: string | null, touched: Iterable<string> = []): void {
    if (this.map?.aim || !this.mapCanvas.cardEls.size) {
      this.render();
      this.syncOutlineActive(nextId);
      return;
    }
    this.applySelectionState(prevId, nextId, touched);
  }
  /** Mode changed: render the whole map. Only the selection changed: repaint the touched cards, bar and outline. */
  applySelectionChange(change: SelectionChange, options: { keepChatImage?: boolean } = {}): void {
    // Choosing a card ends the picture selection of the chat (D7); taking a card out of the selection (a chip's ×) does not.
    if (change.touched.length && !options.keepChatImage) this.chatPicture.clearChatImage();
    // Every way of choosing a card (pointer release, click, keys) ends here: an outline reveal's opening folds back unless it holds the new pick.
    const picked = this.selection.state.selected;
    const pickedNode = change.touched.length && picked ? this.map?.nodes.find(item => item.id === picked) : undefined;
    if (pickedNode) this.mapFind.foldRevealUnless(pickedNode);
    if (pickedNode && this.map) justDoneOf(this.plugin).see(this.map.id, pickedNode.id);
    if (change.multiSelectModeChanged) {
      if (!this.closed) this.render();
      return;
    }
    this.commitSelection(null, this.selection.state.selected, change.touched);
  }
  selectMapNode(node: MapNode): void {
    // Opening a card is one of the things the canvas hint teaches; mark it first so the repaint does not draw the hint again.
    if (this.canvasChrome.hintEl) this.canvasChrome.markCanvasHintSeen();
    // Clicking a card that is already chosen touches nothing, so applySelectionChange cannot tell: the picture ends here.
    this.chatPicture.clearChatImage();
    this.applySelectionChange(this.selection.selectIfChanged(node.id));
  }
  /** The chat remembers what it researched; a card researched again moves to the end, and a later failure does not undo a success. */
  /** Topic selection (remove, move, copy, synthesize, merge) exists only on editable, non-AIM maps. */
  canSelectTopics(): boolean {
    return !!this.map;
  }
}
