import { isEditableTarget } from "./editable-target";
import {
  addFreeTextNode,
  addTextNode,
  cleanText,
  linkTextNode,
  moveTextNode,
  removeTextNode,
  setTextNodeWidth,
  clampTextWidth,
  TEXT_WIDTH_MIN,
  TEXT_WIDTH_MAX,
  TEXT_AUTO_WIDTH_MAX,
  treeTextNodes,
  updateTextNode,
  LINK_LIMIT,
  TEXT_LIMIT,
  type CanvasItem,
  type TextItem
} from "./canvas-items";
import { MapCanvas } from "./map-canvas";
import { MapLayout, estimateTextWidth, TEXT_NODE_HEIGHT } from "./map-layout";
import { MapWrite } from "./map-write";
import { CanvasItemEdits } from "./canvas-item-edits";
import { type PresentationState } from "./presentation-mode";
import { TopicSelection } from "./topic-selection";
import { randomUUID } from "node:crypto";
import { t } from "../../i18n";
import { Notice } from "obsidian";
import { followPointerDrag } from "./pointer-drag";
import { MapSession } from "./session/map-session";
import { type MapDocument, type MapNode } from "../../map-model";
import { CARD_WIDTH_STEP } from "../../map-graph";
import { layoutOf } from "../../map-layout";
import { sideFromOffset, sideFromTextBox } from "../../layouts/balanced";
import { branchDirectionResolver } from "./tree-edge-rules";

/** Width guess for a text block that is not drawn yet (an automatic block is as wide as its text, at most this). */
export const TEXT_NODE_WIDTH = TEXT_AUTO_WIDTH_MAX;
/**
 * A text block's x after its width changed from `from` to `to`: the edge or center facing its topic stays where it was
 * (left: right edge; up/down: horizontal center). Right layouts and free blocks keep x.
 */
function textXAfterWidth(direction: string | undefined, x: number, from: number, to: number): number {
  if (direction === "left") return x + from - to;
  if (direction === "up" || direction === "down") return x + (from - to) / 2;
  return x;
}
/**
 * A text block's width as fitted to its text: measured with the inline width and `has-width` taken off for a moment, so a
 * drag in progress (which sets both) cannot change the answer.
 */
function fittedTextWidth(el: HTMLElement): number {
  const inline = el.style.width,
    had = el.hasClass("has-width");
  el.style.removeProperty("width");
  el.removeClass("has-width");
  const fitted = el.offsetWidth || TEXT_NODE_WIDTH;
  if (inline) el.style.width = inline;
  if (had) el.addClass("has-width");
  return fitted;
}

/** What drawing and editing the text blocks needs from the map view. */
export interface TextNodeLayerHost {
  session(): MapSession;
  canvasItemEdits(): CanvasItemEdits;
  mapCanvas(): MapCanvas;
  selection(): TopicSelection;
  mapLayout(): MapLayout;
  mapWrite(): MapWrite;
  presentation(): PresentationState | null;
  textAddLocked(): boolean;
  enqueue(work: () => Promise<void>): void;
  drawEdges(): void;
  promoteTextNode(id: string): Promise<void>;
  openAddMenu(event: MouseEvent, parent: MapNode | null, afterTextId?: string): void;
  openUnlinkMenu(id: string, anchor: HTMLElement): void;
  liveLinks(text: TextItem): string[];
  suppressClicksUntil(time: number): void;
}

/** What was typed in an open text editor and what was selected in it, for the editor a repaint opens again. */
interface TextDraft {
  id: string;
  value: string;
  selection: [number, number];
}

/** The map's text blocks: drawing them, typing in them, linking them to cards, moving, resizing and adding them. */
export class TextNodeLayer {
  constructor(private readonly host: TextNodeLayerHost) {}
  private get session(): MapSession {
    return this.host.session();
  }
  private get canvasItemEdits(): CanvasItemEdits {
    return this.host.canvasItemEdits();
  }
  private get mapCanvas(): MapCanvas {
    return this.host.mapCanvas();
  }
  private get selection(): TopicSelection {
    return this.host.selection();
  }
  private get mapLayout(): MapLayout {
    return this.host.mapLayout();
  }
  private get mapWrite(): MapWrite {
    return this.host.mapWrite();
  }
  private get presentation(): PresentationState | null {
    return this.host.presentation();
  }
  private get map(): MapDocument | null {
    return this.session.map;
  }
  private textAddLocked(): boolean {
    return this.host.textAddLocked();
  }
  private enqueue(work: () => Promise<void>): void {
    return this.host.enqueue(work);
  }
  private drawEdges(): void {
    return this.host.drawEdges();
  }
  private promoteTextNode(id: string): Promise<void> {
    return this.host.promoteTextNode(id);
  }
  private openAddMenu(event: MouseEvent, parent: MapNode | null, afterTextId?: string): void {
    return this.host.openAddMenu(event, parent, afterTextId);
  }
  private openUnlinkMenu(id: string, anchor: HTMLElement): void {
    return this.host.openUnlinkMenu(id, anchor);
  }
  private liveLinks(text: TextItem): string[] {
    return this.host.liveLinks(text);
  }
  /** After a text block's width changed (the canvas repaints), its handle takes the keyboard focus back. */
  private focusTextResizeId: string | null = null;
  /** A text node that opens its editor as soon as the next paint has it (a new node, or Enter on a focused one). */
  private pendingTextEditId: string | null = null;
  editingTextId: string | null = null;
  /** The free text block waiting for a card to connect to (link mode, canvas-text-node decision #5); null when not linking. */
  linkingTextId: string | null = null;
  /** Removes the link-mode listeners from the stage they were put on. */
  private endLinkListeners: (() => void) | null = null;
  /** Detaches the open text editor without saving and returns its draft, so a repaint can reopen it (null when none is open). */
  suspendTextEdit: (() => TextDraft) | null = null;
  /** Draft carried across a repaint; renderTextNodes reopens the editor with it. */
  textEditDraft: TextDraft | null = null;
  private canAddText(): boolean {
    return this.canvasItemEdits.canEditText() && !this.textAddLocked();
  }
  /**
   * Draws the text nodes (decisions #1, #5): a node under a shown, unfolded topic, or a free one (orphan, parent gone) at
   * its own place. A node under a folded topic is not drawn. Text goes in through textContent only; the editor is a
   * textarea, so nothing the user writes is ever parsed as markup.
   */
  renderTextNodes(stage: HTMLElement, items: readonly CanvasItem[]): void {
    if (this.suspendTextEdit) this.textEditDraft = this.suspendTextEdit();
    if (!this.map) return;
    const { attached } = treeTextNodes(
      items,
      this.map.nodes.map(node => node.id)
    );
    const attachedIds = new Set(attached.map(text => text.id));
    const texts = items.filter((item): item is TextItem => item.kind === "text");
    if (!texts.length) {
      this.textEditDraft = null;
      if (this.linkingTextId) this.cancelLinking(false);
      return;
    }
    const editable = this.canvasItemEdits.canEditText();
    const layer = stage.createDiv("vam-text-nodes");
    layer.setAttr("role", "group");
    layer.setAttr("aria-label", t("ui.text_nodes_group"));
    for (const text of texts) {
      if (attachedIds.has(text.id)) {
        const parent = this.map.nodes.find(node => node.id === text.parentId);
        if (!parent || parent.collapsed || !this.mapCanvas.cardEls.has(parent.id)) continue;
      }
      const el = layer.createDiv("vam-text-node");
      el.dataset.itemId = text.id;
      if (!attachedIds.has(text.id)) el.addClass("is-free");
      el.setAttr("role", "note");
      const free = !attachedIds.has(text.id),
        liveLinks = free ? this.liveLinks(text) : [];
      el.setAttr(
        "aria-label",
        liveLinks.length
          ? t("ui.text_node_label_linked", text.text.slice(0, 60), String(liveLinks.length))
          : t("ui.text_node_label", text.text.slice(0, 60))
      );
      el.tabIndex = 0;
      el.style.left = `${text.x}px`;
      el.style.top = `${text.y}px`;
      // No stored width: the block is as wide as its text (CSS max-content, capped); a stored one is fixed and the text wraps.
      if (text.width !== undefined) {
        el.style.width = `${text.width}px`;
        el.addClass("has-width");
      }
      el.createDiv({ cls: "vam-text-node-body", text: text.text });
      this.mapCanvas.textEls.set(text.id, el);
      el.addEventListener("focus", () => el.addClass("is-selected"));
      el.addEventListener("blur", () => el.removeClass("is-selected"));
      if (!editable) continue;
      this.attachTextResizeHandle(el, text);
      el.addEventListener("dblclick", event => {
        event.stopPropagation();
        this.startTextEdit(text.id);
      });
      // A real button, so Tab and Enter/Space reach it (decision #2); the action itself is one undo step.
      const promote = el.createEl("button", {
        cls: "vam-text-node-promote",
        text: t("ui.text_node_promote"),
        attr: { type: "button", "aria-label": t("ui.text_node_promote_label") }
      });
      promote.addEventListener("click", event => {
        event.stopPropagation();
        this.enqueue(() => this.promoteTextNode(text.id));
      });
      promote.addEventListener("keydown", event => event.stopPropagation());
      promote.addEventListener("dblclick", event => event.stopPropagation());
      // A block that hangs on a topic has a + like a card: it adds a topic that follows the block (not on a free block).
      if (!free && !this.selection.state.multiSelectMode) {
        const add = el.createEl("button", {
          cls: "vam-text-add",
          text: "+",
          attr: { type: "button", "aria-label": t("ui.text_node_add_topic_label"), "aria-haspopup": "menu" }
        });
        add.addEventListener("click", event => {
          event.stopPropagation();
          const owner = this.map?.nodes.find(node => node.id === text.parentId);
          if (owner) this.openAddMenu(event, owner, text.id);
        });
        add.addEventListener("keydown", event => event.stopPropagation());
        add.addEventListener("dblclick", event => event.stopPropagation());
      }
      if (free) this.addFreeTextControls(el, text, liveLinks);
      el.addEventListener("keydown", event => {
        if (event.target !== el || event.isComposing || event.ctrlKey || event.metaKey || event.altKey) return;
        const step = event.shiftKey ? 50 : 10,
          arrow = (
            { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] } as Record<
              string,
              [number, number]
            >
          )[event.key];
        if (free && arrow) {
          event.preventDefault();
          event.stopPropagation();
          this.mapCanvas.focusItemId = text.id;
          this.enqueue(() =>
            this.canvasItemEdits.changeCanvasItems(text.id, items => moveTextNode(items, text.id, arrow[0], arrow[1]))
          );
        } else if (free && !event.shiftKey && (event.key === "l" || event.key === "L")) {
          event.preventDefault();
          event.stopPropagation();
          this.startLinking(text.id);
        } else if (event.key === "Enter" && !event.shiftKey) {
          event.preventDefault();
          event.stopPropagation();
          this.startTextEdit(text.id);
        } else if (event.key === "Delete" || event.key === "Backspace") {
          event.preventDefault();
          event.stopPropagation();
          this.enqueue(() => this.removeTextItem(text.id));
        }
      });
    }
    // Link mode survives a repaint only while its block is still there (decision #5: nothing half-written is left).
    if (this.linkingTextId && !this.mapCanvas.textEls.has(this.linkingTextId)) this.cancelLinking(false);
    else if (this.linkingTextId) this.bindLinking(stage);
    const wanted = this.pendingTextEditId ?? this.mapCanvas.focusItemId;
    const pending = this.pendingTextEditId;
    this.pendingTextEditId = null;
    const draft = this.textEditDraft;
    this.textEditDraft = null;
    if (draft && !pending && this.mapCanvas.textEls.has(draft.id)) {
      this.mapCanvas.focusItemId = null;
      this.mapCanvas.focusNodeId = null; // the editor owns focus; paint must not hand it back to a card (that blur would commit and close)
      this.mapCanvas.focusResizeNodeId = null;
      this.startTextEdit(draft.id, draft.value, draft.selection);
    } else if (pending && this.mapCanvas.textEls.has(pending)) {
      this.mapCanvas.focusItemId = null;
      this.mapCanvas.focusNodeId = null; // the editor owns focus; paint must not hand it back to a card (that blur would commit and close)
      this.mapCanvas.focusResizeNodeId = null;
      this.startTextEdit(pending);
    } else if (wanted && this.mapCanvas.textEls.has(wanted)) {
      this.mapCanvas.focusItemId = null;
      if (this.mapCanvas.mapWindowIsActive()) this.mapCanvas.textEls.get(wanted)?.focus({ preventScroll: true });
    }
    const resizeId = this.focusTextResizeId;
    this.focusTextResizeId = null;
    if (resizeId && this.mapCanvas.mapWindowIsActive())
      this.mapCanvas.textEls
        .get(resizeId)
        ?.querySelector<HTMLElement>(".vam-text-resize")
        ?.focus({ preventScroll: true });
  }
  /**
   * The width handle on a text block's right edge (same behaviour as the card's): drag, arrows (CARD_WIDTH_STEP), Home/End,
   * Enter or double click back to automatic width. Dragging shows the width and the lines live; release writes once.
   */
  private attachTextResizeHandle(el: HTMLElement, text: TextItem): void {
    const handle = el.createSpan({
      cls: "vam-text-resize",
      attr: {
        role: "separator",
        "aria-orientation": "vertical",
        "aria-label": t("ui.text_resize_label"),
        "aria-valuemin": String(TEXT_WIDTH_MIN),
        "aria-valuemax": String(TEXT_WIDTH_MAX)
      }
    });
    handle.tabIndex = 0;
    const storedWidth = (): number | undefined =>
      (this.map?.canvasItems ?? []).find((item): item is TextItem => item.kind === "text" && item.id === text.id)
        ?.width;
    const shownWidth = (): number => storedWidth() ?? fittedTextWidth(el);
    const sync = (width: number): void => handle.setAttr("aria-valuenow", String(width));
    sync(shownWidth());
    /** `from` is the width before this change, read before anything touched the element (a drag sets the inline width). */
    const commit = (width: number | undefined, from: number): void => {
      this.focusTextResizeId = text.id;
      this.enqueue(() => this.resizeText(text.id, width, from));
    };
    handle.addEventListener("pointerdown", event => {
      if (event.button !== 0 || !this.map || this.presentation) return;
      event.stopPropagation();
      event.preventDefault();
      const startX = event.clientX,
        zoom = this.map.viewport.zoom || 1,
        from = shownWidth(),
        before = storedWidth();
      let width = from,
        drawnWidth: number | undefined;
      handle.setPointerCapture?.(event.pointerId);
      const move = (e: PointerEvent): void => {
        width = clampTextWidth(from + (e.clientX - startX) / zoom) ?? from;
        el.style.width = `${width}px`;
        el.addClass("has-width");
        // The edge or center facing the topic stays; the commit asks the same helper with the same `from`.
        el.style.left = `${this.textAnchoredX(text.id, from, width)}px`;
        sync(width);
        // At a width limit, or on a sideways-still move, the block and its lines are already where they belong.
        if (width === drawnWidth) return;
        drawnWidth = width;
        this.drawEdges();
      };
      const restore = (): void => {
        if (before === undefined) {
          el.style.removeProperty("width");
          el.removeClass("has-width");
        } else el.style.width = `${before}px`;
        el.style.left = `${this.textAnchoredX(text.id, from, from)}px`;
        sync(from);
        this.drawEdges();
      };
      followPointerDrag(handle, {
        move,
        release: (): void => {
          if (width === from) return restore();
          this.host.suppressClicksUntil(Date.now() + 250);
          commit(width, from);
        },
        cancel: (): void => {
          restore();
        }
      });
    });
    handle.addEventListener("click", event => event.stopPropagation());
    handle.addEventListener("dblclick", event => {
      if (this.presentation) return;
      event.stopPropagation();
      event.preventDefault();
      if (storedWidth() !== undefined) commit(undefined, shownWidth());
    });
    handle.addEventListener("keydown", event => {
      if (this.presentation) return;
      const current = shownWidth();
      let next: number | undefined | null = null;
      if (event.key === "ArrowRight") next = current + CARD_WIDTH_STEP;
      else if (event.key === "ArrowLeft") next = current - CARD_WIDTH_STEP;
      else if (event.key === "Home") next = TEXT_WIDTH_MIN;
      else if (event.key === "End") next = TEXT_WIDTH_MAX;
      else if (event.key === "Enter") next = undefined;
      else return;
      event.preventDefault();
      event.stopPropagation();
      if (next === undefined) {
        if (storedWidth() !== undefined) commit(undefined, current);
        return;
      }
      const width = clampTextWidth(next) ?? current;
      if (width === storedWidth() || (storedWidth() === undefined && width === current)) return;
      commit(width, current);
    });
  }
  /**
   * The x a text block takes when its width goes from `from` to `to`: the edge or center facing its topic stays (left: right
   * edge; up/down: center; right and free blocks keep x). The one source for the live drag, cancel and the committed write.
   * In a balanced map the side is that of the block's first-level topic against the root (`sideFromOffset`, the rule the
   * layouts use); a topic too close to the root to have a side keeps x.
   */
  textAnchoredX(id: string, from: number, to: number): number {
    const item = (this.map?.canvasItems ?? []).find(
      (entry): entry is TextItem => entry.kind === "text" && entry.id === id
    );
    if (!item) return 0;
    if (!this.map || !item.parentId || this.mapCanvas.textEls.get(id)?.hasClass("is-free")) return item.x;
    let direction: string | undefined = branchDirectionResolver(
      this.map.nodes,
      layoutOf(this.map).direction,
      undefined,
      this.mapLayout.ringDirections(this.map)
    )(item.parentId);
    if (direction === "balanced") {
      const byId = new Map(this.map.nodes.map(node => [node.id, node]));
      let topic = byId.get(item.parentId);
      // Hanging on the root itself: the side is that of the block's own box against the root card (same rule as the layout).
      if (topic && !topic.parentId) return textXAfterWidth(sideFromTextBox(item.x, from, topic.x), item.x, from, to);
      for (let guard = 0; topic?.parentId && byId.get(topic.parentId)?.parentId && guard < 10000; guard++)
        topic = byId.get(topic.parentId);
      const root = topic?.parentId ? byId.get(topic.parentId) : undefined;
      direction = topic && root ? sideFromOffset(topic.x - root.x) : undefined;
    }
    return textXAfterWidth(direction, item.x, from, to);
  }
  /**
   * Sets (or clears) a text block's width and, in the same undo step, moves only this block (see `textAnchoredX`).
   * `from` is the width before the change; resetting to automatic measures the fitted width for `to`.
   */
  private async resizeText(id: string, width: number | undefined, from: number): Promise<void> {
    // Both boxes are measured, never read from the element: a drag has already put the new width on it, a key press has not.
    const el = this.mapCanvas.textEls.get(id);
    // The block as it was is measured at its stored width (a drag cannot change that), never at `from`: for an automatic width
    // `from` is the rounded offsetWidth, narrower than the real text, and a probe that narrow wraps to one line too many.
    const stored = (this.map?.canvasItems ?? []).find(
      (item): item is TextItem => item.kind === "text" && item.id === id
    );
    const before = this.mapLayout.textBoxOf(id, { width: stored?.width ?? null }) ?? {
      width: from,
      height: el?.offsetHeight || TEXT_NODE_HEIGHT
    };
    const after = this.mapLayout.textBoxOf(id, { width: width ?? null });
    // Nothing to measure with (no text layer): the drawn block's fitted width, as before.
    const to = width ?? after?.width ?? (el ? fittedTextWidth(el) : from);
    const x = this.textAnchoredX(id, from, to);
    const follows = this.mapLayout.followersOf(this.map!, id).size > 0;
    await this.canvasItemEdits.changeCanvasItems(
      id,
      items =>
        setTextNodeWidth(items, id, width).map(entry =>
          // With followers the one rule in `relayoutFollowers` places the block.
          entry.kind === "text" && (entry as TextItem).id === id && !follows ? { ...(entry as TextItem), x } : entry
        ),
      map =>
        this.mapLayout.relayoutFollowers(
          map,
          id,
          { width: from, height: before.height },
          { width: to, height: after?.height ?? before.height }
        )
    );
  }
  /** The buttons and drag of a free text block: connect to a card, remove a connection, drag with the pointer. */
  private addFreeTextControls(el: HTMLElement, text: TextItem, liveLinks: readonly string[]): void {
    const bar = el.createDiv("vam-text-node-links");
    // The buttons hang below the text in one row, so they never change the block's height (its line stays on its middle).
    const promote = el.querySelector(".vam-text-node-promote");
    if (promote) bar.appendChild(promote);
    const connect = bar.createEl("button", {
      cls: "vam-text-node-connect",
      text: t("ui.text_link_start"),
      attr: { type: "button", "aria-label": t("ui.text_link_start_label") }
    });
    connect.addEventListener("click", event => {
      event.stopPropagation();
      this.startLinking(text.id);
    });
    const unlink = bar.createEl("button", {
      cls: "vam-text-node-unlink",
      text: t("ui.text_unlink"),
      attr: { type: "button", "aria-label": t("ui.text_unlink_label"), "aria-haspopup": "menu" }
    });
    if (!liveLinks.length) unlink.disabled = true;
    unlink.addEventListener("click", event => {
      event.stopPropagation();
      this.openUnlinkMenu(text.id, unlink);
    });
    for (const button of [connect, unlink]) {
      button.addEventListener("keydown", event => event.stopPropagation());
      button.addEventListener("dblclick", event => event.stopPropagation());
    }
    this.enableTextDrag(el, text);
  }
  /** One gesture, one undo step: the block follows the pointer and the map is written on release (a click moves nothing). */
  private enableTextDrag(el: HTMLElement, text: TextItem): void {
    el.addEventListener("pointerdown", event => {
      const target = event.target as Element | null;
      if (
        event.button !== 0 ||
        this.editingTextId ||
        this.linkingTextId ||
        !this.map ||
        target?.closest?.("button, textarea")
      )
        return;
      event.stopPropagation();
      const start = { x: event.clientX, y: event.clientY },
        zoom = this.map.viewport.zoom || 1;
      let dx = 0,
        dy = 0;
      el.setPointerCapture?.(event.pointerId);
      const move = (e: PointerEvent): void => {
        dx = (e.clientX - start.x) / zoom;
        dy = (e.clientY - start.y) / zoom;
        el.style.left = `${text.x + dx}px`;
        el.style.top = `${text.y + dy}px`;
      };
      const restore = (): void => {
        el.style.left = `${text.x}px`;
        el.style.top = `${text.y}px`;
      };
      followPointerDrag(el, {
        move,
        release: (): void => {
          if (Math.hypot(dx, dy) >= 3) {
            this.mapCanvas.focusItemId = text.id;
            this.enqueue(() =>
              this.canvasItemEdits.changeCanvasItems(text.id, items =>
                moveTextNode(items, text.id, Math.round(dx), Math.round(dy))
              )
            );
          } else restore();
        },
        cancel: (): void => {
          restore();
        }
      });
    });
  }
  /** Enters link mode for a free block (decision #5): the next card clicked, or confirmed with Enter, is connected; Esc cancels. */
  private startLinking(id: string): void {
    if (!this.canvasItemEdits.canEditText() || !this.mapCanvas.stageEl || !this.mapCanvas.textEls.has(id)) return;
    this.cancelLinking(false);
    this.linkingTextId = id;
    this.bindLinking(this.mapCanvas.stageEl);
    this.mapCanvas.announcer?.setText(t("ui.text_link_mode"));
  }
  /** Puts the link-mode listeners on the current stage (a repaint makes a new one). */
  private bindLinking(stage: HTMLElement): void {
    this.endLinkListeners?.();
    stage.addClass("is-linking");
    const cardIdOf = (target: EventTarget | null): string | null => {
      for (const [cardId, card] of this.mapCanvas.cardEls)
        if (card === target || card.contains?.(target as Node)) return cardId;
      return null;
    };
    const down = (event: Event): void => {
      if (cardIdOf(event.target)) event.stopPropagation(); // a card is picked on click; no card drag starts
    };
    const click = (event: Event): void => {
      const cardId = cardIdOf(event.target);
      if (!cardId) {
        this.cancelLinking(true);
        return;
      }
      event.preventDefault();
      event.stopPropagation();
      this.finishLinking(cardId);
    };
    const key = (event: Event): void => {
      const e = event as KeyboardEvent;
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        this.cancelLinking(true);
      } else if (e.key === "Enter" && !e.isComposing) {
        const cardId = cardIdOf(e.target);
        if (!cardId) return;
        e.preventDefault();
        e.stopPropagation();
        this.finishLinking(cardId);
      }
    };
    // The stage is 1px; a click on the empty canvas lands on the viewport, so that cancels too.
    const viewport = this.mapCanvas.viewportEl;
    const blank = (event: Event): void => {
      if (event.target === viewport) this.cancelLinking(true);
    };
    viewport?.addEventListener("click", blank, true);
    stage.addEventListener("pointerdown", down, true);
    stage.addEventListener("click", click, true);
    stage.addEventListener("keydown", key, true);
    this.endLinkListeners = () => {
      stage.removeEventListener("pointerdown", down, true);
      stage.removeEventListener("click", click, true);
      stage.removeEventListener("keydown", key, true);
      viewport?.removeEventListener("click", blank, true);
      stage.removeClass("is-linking");
      this.endLinkListeners = null;
    };
  }
  /** Leaves link mode without writing anything; `announce` tells a screen reader it was cancelled. */
  cancelLinking(announce: boolean, restoreFocus = true): void {
    const id = this.linkingTextId;
    this.endLinkListeners?.();
    this.linkingTextId = null;
    if (!id) return;
    if (announce) this.mapCanvas.announcer?.setText(t("ui.text_link_cancelled"));
    if (restoreFocus) this.mapCanvas.textEls.get(id)?.focus?.({ preventScroll: true });
  }
  /** Writes the link as one undo step, then leaves link mode; a repeat is announced and not written twice. */
  private finishLinking(cardId: string): void {
    const id = this.linkingTextId;
    this.endLinkListeners?.();
    this.linkingTextId = null;
    if (!id) return;
    this.mapCanvas.focusItemId = id;
    this.enqueue(async () => {
      const text = (this.map?.canvasItems ?? []).find(
        (item): item is TextItem => item.kind === "text" && item.id === id
      );
      if (!text || !this.map?.nodes.some(node => node.id === cardId)) return;
      if (text.links?.includes(cardId)) {
        this.mapCanvas.announcer?.setText(t("ui.text_link_exists"));
        this.mapCanvas.textEls.get(id)?.focus?.({ preventScroll: true });
        return;
      }
      if ((text.links?.length ?? 0) >= LINK_LIMIT) {
        this.mapCanvas.announcer?.setText(t("ui.text_link_full", String(LINK_LIMIT)));
        return;
      }
      await this.canvasItemEdits.changeCanvasItems(id, items => linkTextNode(items, id, cardId));
      this.mapCanvas.announcer?.setText(t("ui.text_link_added"));
    });
  }
  /** Adds a free text block at a stage point and opens its editor; one undo step. */
  async addFreeText(point: { x: number; y: number } | null): Promise<void> {
    if (!this.map || !this.canAddText()) return;
    const id = `txt-${randomUUID().slice(0, 8)}`,
      at = point ?? { x: 0, y: 0 };
    this.pendingTextEditId = id;
    await this.mapWrite.mapChange(map => {
      map.canvasItems = addFreeTextNode(map.canvasItems ?? [], {
        id,
        text: t("ui.text_node_placeholder"),
        x: Math.round(at.x),
        y: Math.round(at.y)
      });
    }, false);
    this.pendingTextEditId = null;
    this.mapCanvas.announcer?.setText(t("ui.text_node_added"));
  }
  /** Swaps the node's text for a textarea: Cmd/Ctrl+Enter or leaving it saves, Esc cancels, an empty text removes the node. */
  private startTextEdit(id: string, draft?: string, selection?: TextDraft["selection"]): void {
    const el = this.mapCanvas.textEls.get(id);
    const text = (this.map?.canvasItems ?? []).find((item): item is TextItem => item.kind === "text" && item.id === id);
    if (!el || !text || !this.canvasItemEdits.canEditText() || this.editingTextId) return;
    this.editingTextId = id;
    const body = el.querySelector<HTMLElement>(".vam-text-node-body");
    body?.addClass("vam-sr-only");
    const input = el.createEl("textarea", {
      cls: "vam-text-node-input",
      attr: { rows: "1", maxlength: String(TEXT_LIMIT), "aria-label": t("ui.text_node_edit_label") }
    });
    input.value = draft ?? text.text;
    // The field is as tall as its text, so the block keeps its place and its line stays on its middle while typing.
    // Without a set width the field also grows with the text (same limits as the drawn block); a set width stays as it is.
    const grows = text.width === undefined;
    const measure = grows ? el.createSpan({ cls: "vam-text-node-measure", attr: { "aria-hidden": "true" } }) : null;
    const fitWidth = (): void => {
      if (!measure) return;
      measure.setText(`${input.value}\u200b`);
      const chrome = el.offsetWidth - input.offsetWidth;
      const want = (measure.offsetWidth || 0) + (Number.isFinite(chrome) ? chrome : 14) + 2;
      el.style.width = `${Math.min(TEXT_AUTO_WIDTH_MAX, Math.max(TEXT_WIDTH_MIN, Math.ceil(want)))}px`;
      el.addClass("has-width");
    };
    let drawnBox: string | undefined;
    const fitHeight = (): void => {
      fitWidth();
      input.style.removeProperty("height");
      input.style.height = `${input.scrollHeight}px`;
      // The lines end on the block's box: a key that leaves the box as it is moves none of them.
      const box = [el.offsetLeft, el.offsetTop, el.offsetWidth, el.offsetHeight].join();
      if (box === drawnBox) return;
      drawnBox = box;
      this.drawEdges();
    };
    input.addEventListener("input", fitHeight);
    fitHeight();
    let done = false;
    const close = (): void => {
      done = true;
      this.editingTextId = null;
      this.suspendTextEdit = null;
      input.remove();
      if (measure) {
        measure.remove();
        el.style.removeProperty("width");
        el.removeClass("has-width");
      }
      body?.removeClass("vam-sr-only");
      // Back to its text's height: the line to its topic follows (an unchanged text writes nothing, so no repaint does it).
      this.drawEdges();
    };
    this.suspendTextEdit = () => {
      done = true;
      this.editingTextId = null;
      this.suspendTextEdit = null;
      return { id, value: input.value, selection: [input.selectionStart, input.selectionEnd] };
    };
    const commit = (): void => {
      if (done) return;
      const value = input.value;
      const mapId = this.map?.id;
      close();
      this.enqueue(async () => {
        try {
          await this.saveTextItem(id, value);
        } catch (error) {
          if (this.map?.id === mapId) this.reopenTextEdit(id, value);
          throw error;
        }
      });
    };
    input.addEventListener("keydown", event => {
      // The field owns its keys: Delete, arrows and shortcuts must not reach the canvas.
      event.stopPropagation();
      if (event.isComposing) return;
      if (event.key === "Escape") {
        event.preventDefault();
        close();
        el.focus({ preventScroll: true });
      } else if (event.key === "Enter" && (event.ctrlKey || event.metaKey)) {
        event.preventDefault();
        commit();
      }
    });
    input.addEventListener("blur", commit);
    if (!this.mapCanvas.mapWindowIsActive()) return;
    input.focus({ preventScroll: true });
    if (selection) input.setSelectionRange?.(...selection);
    else input.select?.();
  }
  /** A save that failed gives the typed text back in the editor, unless it was stored or the user is typing somewhere else. */
  private reopenTextEdit(id: string, value: string): void {
    const stored = (this.map?.canvasItems ?? []).find(
      (item): item is TextItem => item.kind === "text" && item.id === id
    );
    if (!stored || stored.text === cleanText(value)) return;
    if (isEditableTarget(this.mapCanvas.textEls.get(id)?.ownerDocument?.activeElement)) return;
    this.startTextEdit(id, value);
  }
  /** Saves edited text as one undo step; an empty text removes the node (still one undo step). */
  private async saveTextItem(id: string, value: string): Promise<void> {
    const current = (this.map?.canvasItems ?? []).find(
      (item): item is TextItem => item.kind === "text" && item.id === id
    );
    if (!current) return;
    this.mapCanvas.focusItemId = id;
    if (cleanText(value) === null) {
      await this.removeTextItem(id);
    } else if (cleanText(value) !== current.text) {
      // The block may be wider or taller now: both sizes are measured here, before the DOM has the new text.
      const text = cleanText(value) as string;
      const before = this.mapLayout.textBoxOf(id);
      const after = this.mapLayout.textBoxOf(id, { text });
      await this.canvasItemEdits.changeCanvasItems(
        id,
        items => updateTextNode(items, id, value),
        // The topics after it are laid out again against the new size in the same step; a block with none keeps its facing edge alone.
        map => {
          if (!before || !after) return;
          if (this.mapLayout.followersOf(map, id).size) {
            this.mapLayout.relayoutFollowers(map, id, before, after);
            return;
          }
          const x = this.textAnchoredX(id, before.width, after.width);
          map.canvasItems = (map.canvasItems ?? []).map(item =>
            item.kind === "text" && (item as TextItem).id === id ? { ...(item as TextItem), x } : item
          );
        }
      );
    }
  }
  /**
   * Deletes a text block. The topics that follow it stay: they are direct children of the block's topic again and are laid
   * out there. Only the canvas item and those fields change; notes are never touched. One undo step.
   */
  private async removeTextItem(id: string): Promise<void> {
    this.mapCanvas.focusItemId = null;
    await this.canvasItemEdits.changeCanvasItems(
      id,
      items => removeTextNode(items, id),
      map => this.releaseFollowers(map, id)
    );
    this.mapCanvas.announcer?.setText(t("ui.text_node_removed"));
  }
  /** Text block `textId` is gone from `map.canvasItems`: its followers become direct children of the topic and are placed again. */
  private releaseFollowers(map: MapDocument, textId: string): void {
    const followers = map.nodes.filter(node => node.afterTextId === textId);
    if (!followers.length) return;
    const parentId = followers[0].parentId;
    const brought = this.mapLayout.followersOf(map, textId);
    for (const node of followers) delete node.afterTextId;
    if (parentId && map.nodes.some(node => node.id === parentId)) this.mapLayout.arrangeBranch(map, parentId, brought);
  }
  /** Adds a text node under `parent` (or the selected topic) and opens its editor; one undo step. */
  addTextNodeUnder(parent?: MapNode | null): void {
    this.enqueue(async () => {
      if (!this.map) return;
      if (!this.canAddText()) {
        // Selection mode blocks canvas edits; say so instead of doing nothing (other reasons stay silent).
        if (this.selection.state.multiSelectMode) new Notice(t("ui.text_node_add_multiselect"));
        return;
      }
      const target = parent ?? this.map.nodes.find(node => node.id === this.selection.state.selected);
      const owner = target && this.map.nodes.find(node => node.id === target.id);
      if (!owner) {
        // No topic selected: a free block in the middle of the view (canvas-text-node decision #4).
        const center = this.mapCanvas.stagePoint(null);
        // The new block shows the placeholder, as wide as that text; centre on that, not on the 300 limit.
        await this.addFreeText(
          center && { x: center.x - estimateTextWidth(t("ui.text_node_placeholder")) / 2, y: center.y }
        );
        return;
      }
      if (this.canvasItemEdits.offTab([owner.id])) return;
      const id = `txt-${randomUUID().slice(0, 8)}`;
      this.pendingTextEditId = id;
      await this.mapWrite.mapChange(map => {
        const topic = map.nodes.find(node => node.id === owner.id);
        if (!topic) throw new Error(t("ui.text_node_select_topic"));
        topic.collapsed = false;
        map.canvasItems = addTextNode(map.canvasItems ?? [], {
          id,
          text: t("ui.text_node_placeholder"),
          parentId: topic.id,
          x: topic.x + TEXT_NODE_WIDTH,
          y: topic.y
        });
        this.mapLayout.arrangeBranch(map, topic.id, new Set([id]));
      }, false);
      this.pendingTextEditId = null;
      this.mapCanvas.announcer?.setText(t("ui.text_node_added"));
    });
  }
  /** The drawn text blocks hanging on a topic: text id -> topic id (the lines of a topic that follows a block start at the block). */
  drawnTextParents(): Map<string, string> {
    const parents = new Map<string, string>();
    for (const item of this.map?.canvasItems ?? []) {
      const text = item as TextItem;
      const el = text.kind === "text" ? this.mapCanvas.textEls.get(text.id) : undefined;
      if (el && text.parentId && !el.classList.contains("is-free")) parents.set(text.id, text.parentId);
    }
    return parents;
  }
}
