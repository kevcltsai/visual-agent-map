import { plainErrorText } from "../../ui/error-notice-log";
import { errorNotice } from "./note-style-picker";
import { isEditableTarget } from "./editable-target";
import {
  addSummary,
  boundaryBounds,
  checkSummaryMembers,
  cleanText,
  effectiveSummaryRange,
  removeSummary,
  pruneBoundaries,
  setSummaryMembers,
  setSummaryText,
  TEXT_LIMIT,
  type BoundaryItem,
  type CanvasItem,
  type SummaryItem,
  type SummaryRefusal
} from "./canvas-items";
import {
  avoidBracketObstacles,
  bracketGeometry,
  type BracketRect,
  type BracketResult
} from "./summary-bracket-geometry";
import { wrapText } from "./map-export";
import { boxOf, MapCanvas } from "./map-canvas";
import { MapLayout } from "./map-layout";
import { MapWrite } from "./map-write";
import { cardsOfItem, type CanvasItemEdits } from "./canvas-item-edits";
import { type PresentationState } from "./presentation-mode";
import { TopicSelection } from "./topic-selection";
import { randomUUID } from "node:crypto";
import { t, type TranslationKey } from "../../i18n";
import { Menu, Notice } from "obsidian";
import { MapSession } from "./session/map-session";
import { type MapDocument } from "../../map-model";
import { type LevelView } from "./levels/level-view";

/** A card's distance from its root (a root is 0); only the fishbone edge reads it. */
export const BOUNDARY_PAD = 16;

/** What the summaries and boundaries need from the map view. */
export interface SummariesHost {
  session(): MapSession;
  canvasItemEdits(): CanvasItemEdits;
  mapCanvas(): MapCanvas;
  mapLayout(): MapLayout;
  mapWrite(): MapWrite;
  selection(): TopicSelection;
  presentation(): PresentationState | null;
  enqueue(work: () => Promise<void>): void;
  render(): void;
  /** Moves the canvas just enough to show this element of the stage. */
  reveal(el: HTMLElement): void;
  newMenu(nodeId?: string): Menu;
  notesLoading(): boolean;
  /** The card stands on a tab (a tab changes no tree). */
  onTab(id: string): boolean;
  /** 逐層看 steps back while a name or a bracket's text is typed among the map's own cards, and comes back afterwards. */
  levels(): Pick<LevelView, "drawsOnMap" | "comesBack">;
}

/** Summary brackets and boundaries: drawing them, choosing what they cover, editing their text and removing them. */
export class Summaries {
  constructor(private readonly host: SummariesHost) {}
  private get session(): MapSession {
    return this.host.session();
  }
  private get canvasItemEdits(): CanvasItemEdits {
    return this.host.canvasItemEdits();
  }
  private get mapCanvas(): MapCanvas {
    return this.host.mapCanvas();
  }
  private get mapLayout(): MapLayout {
    return this.host.mapLayout();
  }
  private get mapWrite(): MapWrite {
    return this.host.mapWrite();
  }
  private get selection(): TopicSelection {
    return this.host.selection();
  }
  private get presentation(): PresentationState | null {
    return this.host.presentation();
  }
  private get map(): MapDocument | null {
    return this.session.map;
  }
  private enqueue(work: () => Promise<void>): void {
    return this.host.enqueue(work);
  }
  private render(): void {
    return this.host.render();
  }
  private newMenu(nodeId?: string): Menu {
    return this.host.newMenu(nodeId);
  }
  private notesLoading(): boolean {
    return this.host.notesLoading();
  }
  /** A summary bracket being created: nothing is written until it has text, so Esc or an empty text leaves no trace (Critical Path). */
  pendingSummary: { id: string; members: string[] } | null = null;
  private editingSummaryId: string | null = null;
  /** Detaches the open bracket editor without saving and returns its draft, so a repaint can reopen it. */
  suspendSummaryEdit: (() => { id: string; value: string }) | null = null;
  summaryEditDraft: { id: string; value: string } | null = null;
  /** Rects of the drawn cards that are not in `members`: a frame keeps its padding off them (ticket 31). */
  otherCardRects(members: readonly string[]): { x: number; y: number; w: number; h: number }[] {
    const own = new Set(members);
    const rects: { x: number; y: number; w: number; h: number }[] = [];
    for (const [id, card] of this.mapCanvas.cardEls) {
      if (own.has(id)) continue;
      const b = boxOf(card);
      rects.push({ x: b.x, y: b.y, w: b.width, h: b.height });
    }
    return rects;
  }
  /**
   * Frames (ticket 43). Each frame is measured from the cards drawn right now (`boundaryBounds` over `cardEls`), so a new
   * layout or a moved card is followed without writing anything; a frame whose members are all absent is not drawn (D8).
   * The layer comes after the image layer, so Tab reaches the frames last, and is painted behind the images (CSS z-index).
   * The label is text only. Only the label chip takes the pointer; the frame area stays click-through.
   */
  renderBoundaries(stage: HTMLElement, items: readonly CanvasItem[], editable: boolean): void {
    const boundaries = items.filter((item): item is BoundaryItem => item.kind === "boundary");
    if (!boundaries.length) return;
    const rectOf = (id: string): { x: number; y: number; w: number; h: number } | null => {
      const card = this.mapCanvas.cardEls.get(id);
      if (!card) return null;
      const box = boxOf(card);
      return { x: box.x, y: box.y, w: box.width, h: box.height };
    };
    let layer: HTMLElement | null = null;
    for (const boundary of boundaries) {
      const box = boundaryBounds(boundary.members, rectOf, BOUNDARY_PAD, this.otherCardRects(boundary.members));
      if (!box) continue;
      if (!layer) {
        layer = stage.createDiv("vam-boundaries");
        layer.setAttr("role", "group");
        layer.setAttr("aria-label", t("ui.canvas_boundaries_group"));
      }
      const label = boundary.label ?? "",
        el = layer.createDiv("vam-boundary");
      el.dataset.itemId = boundary.id;
      el.setAttr("role", "group");
      el.setAttr("aria-label", label ? t("ui.canvas_boundary_label", label) : t("ui.canvas_boundary_default"));
      el.tabIndex = 0;
      el.style.left = `${box.x}px`;
      el.style.top = `${box.y}px`;
      el.style.width = `${box.w}px`;
      el.style.height = `${box.h}px`;
      const chip = el.createSpan({ cls: "vam-boundary-label", text: label });
      if (!label) chip.addClass("is-empty");
      if (this.labelEdit?.id === boundary.id) this.paintLabelField(el, chip, boundary);
      el.addEventListener("focus", () => el.addClass("is-selected"));
      el.addEventListener("blur", () => el.removeClass("is-selected"));
      chip.addEventListener("pointerdown", event => {
        if (event.button === 0) el.focus({ preventScroll: true });
      });
      if (!editable) continue;
      chip.addEventListener("dblclick", event => {
        event.stopPropagation();
        this.editBoundaryLabel(boundary.id);
      });
      chip.addEventListener("contextmenu", event => {
        event.preventDefault();
        event.stopPropagation();
        const menu = this.newMenu();
        menu.addItem(item =>
          item
            .setTitle(t("ui.canvas_boundary_edit"))
            .setIcon("pencil")
            .onClick(() => this.editBoundaryLabel(boundary.id))
        );
        menu.addItem(item =>
          item
            .setTitle(t("ui.canvas_boundary_remove"))
            .setIcon("trash")
            .onClick(() => this.enqueue(() => this.canvasItemEdits.removeCanvasItem(boundary.id)))
        );
        menu.showAtMouseEvent(event);
      });
      el.addEventListener("keydown", event => {
        if (event.isComposing || event.ctrlKey || event.metaKey || event.altKey) return;
        if (!event.shiftKey && (event.key === "Delete" || event.key === "Backspace")) {
          event.preventDefault();
          event.stopPropagation();
          this.enqueue(() => this.canvasItemEdits.removeCanvasItem(boundary.id));
        } else if (!event.shiftKey && (event.key === "Enter" || event.key === "F2")) {
          event.preventDefault();
          event.stopPropagation();
          this.editBoundaryLabel(boundary.id);
        }
      });
      if (this.mapCanvas.focusItemId === boundary.id) {
        this.mapCanvas.focusItemId = null;
        el.focus({ preventScroll: true });
      }
    }
  }
  // ---- Summary brackets (summary-bracket plan, decisions #1, #2, #4) -------------------------------------------------
  /** Brackets change on a map the user may edit (topic selection mode included, where they are created), never while presenting. */
  canEditSummary(): boolean {
    return !!this.map && !this.notesLoading() && !this.presentation;
  }
  /** The rectangles of the cards drawn for a run of siblings and everything shown under them; null when none is drawn (folded away). */
  summaryGeometry(parentId: string, range: readonly string[], text?: string): BracketResult | null {
    if (!this.map || !range.length) return null;
    const nodes = this.map.nodes,
      children = new Map<string, string[]>();
    for (const node of nodes)
      if (node.parentId) children.set(node.parentId, [...(children.get(node.parentId) ?? []), node.id]);
    const rectOf = (id: string): BracketRect | null => {
      const card = this.mapCanvas.cardEls.get(id);
      if (!card) return null;
      const box = boxOf(card);
      return { x: box.x, y: box.y, w: box.width, h: box.height };
    };
    const rangeRects: BracketRect[] = [],
      all: BracketRect[] = [],
      members = new Set<string>();
    for (const id of range) {
      const own = rectOf(id);
      if (!own) continue;
      rangeRects.push(own);
      const stack = [id],
        seen = new Set<string>();
      while (stack.length) {
        const current = stack.pop()!;
        if (seen.has(current)) continue;
        seen.add(current);
        members.add(current);
        const rect = rectOf(current);
        if (rect) all.push(rect);
        stack.push(...(children.get(current) ?? []));
      }
    }
    if (!rangeRects.length) return null;
    const parentCard = rectOf(parentId),
      direction = this.mapLayout.directionOf(this.map, range[0]);
    const geometry = bracketGeometry(direction, all, parentCard, rangeRects);
    if (!geometry.ok || text === undefined) return geometry;
    // The layout does not make room for a bracket, so its text steps outward past the cards that are not part of the run.
    const obstacles: BracketRect[] = [];
    for (const id of this.mapCanvas.cardEls.keys()) {
      if (members.has(id)) continue;
      const rect = rectOf(id);
      if (rect) obstacles.push(rect);
    }
    const lines = wrapText(text, 200 - 12).length || 1;
    return {
      ...geometry,
      label: avoidBracketObstacles(geometry.side, geometry.label, { w: 200, h: lines * 18 + 4 }, obstacles)
    };
  }
  /** Whether these topics can be bracketed now; a refusal carries the i18n key that says why (shown, announced, and the button's title). */
  private summaryEntryCheck(
    ids: readonly string[]
  ): { ok: true; parentId: string; members: string[] } | { ok: false; reason: TranslationKey } {
    if (!this.map || !this.canEditSummary()) return { ok: false, reason: "ui.summary_unavailable" };
    if (!ids.length) return { ok: false, reason: "ui.summary_select_first" };
    if (ids.some(id => this.host.onTab(id))) return { ok: false, reason: "ui.card_action_off_plain_tab" };
    const check = checkSummaryMembers(ids, this.map.nodes);
    if (!check.ok) return { ok: false, reason: this.summaryRefusalKey(check.reason) };
    const geometry = this.summaryGeometry(check.parentId, check.members);
    if (geometry && !geometry.ok) {
      if (geometry.reason === "unsupported") return { ok: false, reason: "ui.summary_layout_unsupported" };
      if (geometry.reason === "cross-side") return { ok: false, reason: "ui.summary_cross_side" };
    }
    return check;
  }
  private summaryRefusalKey(reason: SummaryRefusal): TranslationKey {
    switch (reason) {
      case "root":
        return "ui.summary_refused_root";
      case "cross-parent":
        return "ui.summary_refused_cross_parent";
      case "not-adjacent":
        return "ui.summary_refused_not_adjacent";
      case "too-many":
        return "ui.summary_refused_too_many";
      default:
        return "ui.summary_refused_unknown";
    }
  }
  /** The topics a summary entry acts on: the multi-selection, or the one selected topic. */
  private summaryTargets(): string[] {
    return this.selection.state.multiSelected.size
      ? [...this.selection.state.multiSelected]
      : this.selection.state.selected
        ? [this.selection.state.selected]
        : [];
  }
  /** Entry for the toolbar, command and context menu: starts a bracket over the topics and opens its text editor (nothing is written yet). */
  addSummaryOver(ids: readonly string[] = this.summaryTargets()): void {
    const check = this.summaryEntryCheck(ids);
    const reason = !check.ok ? check.reason : this.foldedAway(check.members) ? "ui.level_folded_in_all" : null;
    if (!check.ok || reason) {
      this.mapCanvas.announcer?.setText(t(reason!));
      new Notice(t(reason!));
      return;
    }
    if (this.suspendSummaryEdit) this.suspendSummaryEdit();
    this.summaryEditDraft = null;
    this.host.levels().drawsOnMap();
    this.pendingSummary = { id: `sum-${randomUUID().slice(0, 8)}`, members: check.members };
    this.render();
    const { cardEls, summaryEls } = this.mapCanvas;
    if (this.pendingSummary && cardEls.size && !summaryEls.has(this.pendingSummary.id)) {
      // It could not be drawn: nothing to type in, so the map must not wait for it.
      this.pendingSummary = null;
      this.render();
    }
  }
  /** None of these cards is drawn on the map itself: 逐層看 shows cards that stand folded there. */
  foldedAway(ids: readonly string[]): boolean {
    return this.mapCanvas.cardEls.size > 0 && !ids.some(id => this.mapCanvas.cardEls.has(id));
  }
  /**
   * Draws the brackets: a brace beyond the outer edge of the framed subtrees and the text beyond the brace. Measured from the cards
   * drawn now, so layout changes, moves and folding are followed without writing anything; a bracket whose cards are all hidden
   * (or whose arrangement cannot draw it) is not drawn but kept. Text goes in through textContent only.
   */
  renderSummaries(stage: HTMLElement, items: readonly CanvasItem[]): void {
    if (this.suspendSummaryEdit) this.summaryEditDraft = this.suspendSummaryEdit();
    const map = this.map;
    const entries: { summary: SummaryItem; isNew: boolean }[] = items
      .filter((item): item is SummaryItem => item.kind === "summary")
      .map(summary => ({ summary, isNew: false }));
    if (this.pendingSummary) {
      const check = map ? checkSummaryMembers(this.pendingSummary.members, map.nodes) : null;
      if (check?.ok && this.canEditSummary())
        entries.push({
          summary: {
            id: this.pendingSummary.id,
            kind: "summary",
            parentId: check.parentId,
            members: check.members,
            text: ""
          },
          isNew: true
        });
      else {
        // The cards it framed are gone (or the map can no longer be edited): nothing half-written is left.
        this.pendingSummary = null;
        this.summaryEditDraft = null;
      }
    }
    if (!map || !entries.length) {
      this.summaryEditDraft = null;
      return;
    }
    const editable = this.canEditSummary();
    const layer = stage.createDiv("vam-summaries");
    layer.setAttr("role", "group");
    layer.setAttr("aria-label", t("ui.summaries_group"));
    for (const { summary, isNew } of entries) {
      const range = effectiveSummaryRange(summary, map.nodes),
        geometry = this.summaryGeometry(summary.parentId, range, summary.text);
      if (!geometry?.ok) continue;
      const el = layer.createDiv(`vam-summary is-side-${geometry.side}`);
      el.dataset.itemId = summary.id;
      el.setAttr("role", "group");
      el.setAttr("aria-label", isNew ? t("ui.summary_new_label") : t("ui.summary_label", summary.text.slice(0, 60)));
      el.tabIndex = 0;
      const svg = createSvg("svg");
      svg.addClass("vam-summary-brace");
      svg.setAttribute("aria-hidden", "true");
      svg.setAttribute("focusable", "false");
      const path = createSvg("path");
      path.setAttribute("d", geometry.path);
      path.setAttribute("fill", "none");
      svg.appendChild(path);
      el.appendChild(svg);
      const label = el.createDiv({ cls: "vam-summary-text", text: summary.text });
      label.style.left = `${geometry.label.x}px`;
      label.style.top = `${geometry.label.y}px`;
      this.mapCanvas.summaryEls.set(summary.id, el);
      el.addEventListener("focus", () => el.addClass("is-selected"));
      el.addEventListener("blur", () => el.removeClass("is-selected"));
      label.addEventListener("pointerdown", event => {
        if (event.button === 0 && !this.editingSummaryId) el.focus({ preventScroll: true });
      });
      if (!editable || isNew) continue;
      label.addEventListener("dblclick", event => {
        event.stopPropagation();
        this.startSummaryEdit(summary.id);
      });
      label.addEventListener("contextmenu", event => {
        event.preventDefault();
        event.stopPropagation();
        const menu = this.newMenu();
        menu.addItem(item =>
          item
            .setTitle(t("ui.summary_edit"))
            .setIcon("pencil")
            .onClick(() => this.startSummaryEdit(summary.id))
        );
        menu.addItem(item =>
          item
            .setTitle(t("ui.summary_use_selection"))
            .setIcon("brackets")
            .onClick(() => this.enqueue(() => this.changeSummaryRange(summary.id)))
        );
        menu.addItem(item =>
          item
            .setTitle(t("ui.summary_remove"))
            .setIcon("trash")
            .onClick(() => this.enqueue(() => this.removeSummaryItem(summary.id)))
        );
        menu.showAtMouseEvent(event);
      });
      el.addEventListener("keydown", event => {
        if (event.target !== el || event.isComposing || event.ctrlKey || event.metaKey || event.altKey) return;
        if (!event.shiftKey && (event.key === "Delete" || event.key === "Backspace")) {
          event.preventDefault();
          event.stopPropagation();
          this.enqueue(() => this.removeSummaryItem(summary.id));
        } else if (!event.shiftKey && (event.key === "Enter" || event.key === "F2")) {
          event.preventDefault();
          event.stopPropagation();
          this.startSummaryEdit(summary.id);
        }
      });
    }
    const draft = this.summaryEditDraft;
    this.summaryEditDraft = null;
    const pending = this.pendingSummary?.id ?? null;
    if (draft && this.mapCanvas.summaryEls.has(draft.id)) {
      this.mapCanvas.focusItemId = null;
      this.mapCanvas.focusNodeId = null; // the editor owns focus; paint must not hand it back to a card (that blur would commit and close)
      this.mapCanvas.focusResizeNodeId = null;
      this.startSummaryEdit(draft.id, draft.value);
    } else if (pending && this.mapCanvas.summaryEls.has(pending)) {
      this.mapCanvas.focusItemId = null;
      this.mapCanvas.focusNodeId = null;
      this.mapCanvas.focusResizeNodeId = null;
      this.startSummaryEdit(pending);
    } else if (this.mapCanvas.focusItemId && this.mapCanvas.summaryEls.has(this.mapCanvas.focusItemId)) {
      this.mapCanvas.summaryEls.get(this.mapCanvas.focusItemId)?.focus({ preventScroll: true });
      this.mapCanvas.focusItemId = null;
    }
  }
  /**
   * Opens the text editor in place of a bracket's text: Cmd/Ctrl+Enter or leaving it saves, Esc cancels. For a bracket still being
   * created, an empty text or Esc writes nothing; for a stored one an empty text removes it (one undo step each).
   */
  private startSummaryEdit(id: string, draft?: string): void {
    const el = this.mapCanvas.summaryEls.get(id);
    const stored = (this.map?.canvasItems ?? []).find(
      (item): item is SummaryItem => item.kind === "summary" && item.id === id
    );
    const isNew = !stored && this.pendingSummary?.id === id;
    if (!el || (!stored && !isNew) || !this.canEditSummary() || this.editingSummaryId) return;
    this.editingSummaryId = id;
    const body = el.querySelector<HTMLElement>(".vam-summary-text");
    body?.addClass("vam-sr-only");
    const input = el.createEl("textarea", {
      cls: "vam-summary-input",
      attr: { rows: "3", maxlength: String(TEXT_LIMIT), "aria-label": t("ui.summary_edit_label") }
    });
    // Same place as the text; the shape of the side decides which edge sits on the anchor.
    input.style.left = body?.style.left ?? "0px";
    input.style.top = body?.style.top ?? "0px";
    input.value = draft ?? stored?.text ?? "";
    let done = false;
    const close = (): void => {
      done = true;
      this.editingSummaryId = null;
      this.suspendSummaryEdit = null;
      input.remove();
      body?.removeClass("vam-sr-only");
    };
    this.suspendSummaryEdit = () => {
      done = true;
      this.editingSummaryId = null;
      this.suspendSummaryEdit = null;
      return { id, value: input.value };
    };
    const commit = (): void => {
      if (done) return;
      const value = input.value;
      close();
      const members = this.pendingSummary?.members ?? [];
      if (isNew) this.pendingSummary = null;
      const mapId = this.map?.id;
      this.enqueue(async () => {
        try {
          await this.saveSummaryItem(id, value, isNew ? members : null);
        } catch (error) {
          // The typed text goes back in the editor, unless it was stored or the user is typing somewhere else.
          const item = (this.map?.canvasItems ?? []).find(
            (entry): entry is SummaryItem => entry.kind === "summary" && entry.id === id
          );
          if (this.map?.id === mapId && item && item.text !== cleanText(value) && !this.typingElsewhere())
            this.startSummaryEdit(id, value);
          throw error;
        }
      });
    };
    const cancel = (): void => {
      close();
      if (isNew) {
        const first = this.pendingSummary?.members[0] ?? null;
        this.pendingSummary = null;
        this.mapCanvas.focusNodeId = first;
        this.render();
        this.mapCanvas.focusNodeId = null;
      } else el.focus({ preventScroll: true });
    };
    input.addEventListener("keydown", event => {
      // The field owns its keys: Delete, arrows and shortcuts must not reach the canvas.
      event.stopPropagation();
      if (event.isComposing) return;
      if (event.key === "Escape") {
        event.preventDefault();
        cancel();
      } else if (event.key === "Enter" && (event.ctrlKey || event.metaKey)) {
        event.preventDefault();
        commit();
      }
    });
    input.addEventListener("blur", commit);
    input.focus({ preventScroll: true });
    input.select?.();
  }
  private typingElsewhere(): boolean {
    return isEditableTarget(this.mapCanvas.stageEl?.ownerDocument?.activeElement);
  }
  /** Writes a new bracket (`members` given) or new text for a stored one, as one undo step; empty text writes nothing / removes. */
  private async saveSummaryItem(id: string, value: string, members: readonly string[] | null): Promise<void> {
    if (!this.map) return;
    if (members) {
      if (cleanText(value) === null) {
        this.render();
        return;
      }
      this.mapCanvas.focusItemId = id;
      const mapId = this.map.id;
      let refused = false;
      try {
        await this.mapWrite.mapChange(map => {
          const result = addSummary(map.canvasItems ?? [], { id, members, text: value }, map.nodes);
          if (!result.ok) {
            refused = true;
            throw new Error(t(this.summaryRefusalKey(result.reason)));
          }
          map.canvasItems = result.items;
        }, false);
        this.mapCanvas.announcer?.setText(t("ui.summary_added"));
      } catch (error) {
        this.mapCanvas.focusItemId = null;
        // A write that failed (not a range that is refused) opens the new bracket's editor again with the typed text.
        if (
          !refused &&
          this.map?.id === mapId &&
          !this.map.canvasItems?.some(item => item.id === id) &&
          !this.pendingSummary &&
          !this.editingSummaryId &&
          this.canEditSummary() &&
          !this.typingElsewhere()
        ) {
          this.pendingSummary = { id, members: [...members] };
          this.summaryEditDraft = { id, value };
        }
        this.render();
        errorNotice(error);
      }
      return;
    }
    const current = (this.map.canvasItems ?? []).find(
      (item): item is SummaryItem => item.kind === "summary" && item.id === id
    );
    if (!current) return;
    this.mapCanvas.focusItemId = id;
    if (cleanText(value) === null) {
      this.mapCanvas.focusItemId = null;
      await this.canvasItemEdits.changeCanvasItems(id, items => removeSummary(items, id));
      this.mapCanvas.announcer?.setText(t("ui.summary_removed"));
    } else if (cleanText(value) !== current.text)
      await this.canvasItemEdits.changeCanvasItems(id, items => setSummaryText(items, id, value));
  }
  private async removeSummaryItem(id: string): Promise<void> {
    this.mapCanvas.focusItemId = null;
    await this.canvasItemEdits.changeCanvasItems(id, items => removeSummary(items, id));
    this.mapCanvas.announcer?.setText(t("ui.summary_removed"));
  }
  /** Replaces a bracket's range with the selected topics (same rules as creating one); one undo step. */
  private async changeSummaryRange(id: string): Promise<void> {
    if (!this.map) return;
    const check = this.summaryEntryCheck(this.summaryTargets());
    if (!check.ok) {
      this.mapCanvas.announcer?.setText(t(check.reason));
      new Notice(t(check.reason));
      return;
    }
    const current = this.map.canvasItems?.find(item => (item as { id?: unknown }).id === id);
    if (this.canvasItemEdits.offTab(cardsOfItem(current))) return;
    this.mapCanvas.focusItemId = id;
    // Written with mapChange, not changeCanvasItems: that one refuses while topics are being picked, which is when this is used.
    try {
      await this.mapWrite.mapChange(map => {
        const result = setSummaryMembers(map.canvasItems ?? [], id, check.members, map.nodes);
        if (!result.ok) throw new Error(t(this.summaryRefusalKey(result.reason)));
        map.canvasItems = result.items;
      }, false);
    } catch (error) {
      this.mapCanvas.focusItemId = null;
      this.render();
      const message = plainErrorText(error);
      this.mapCanvas.announcer?.setText(message);
      new Notice(message);
      return;
    }
    this.mapCanvas.announcer?.setText(t("ui.summary_range_changed"));
  }
  /** A frame's name or a new bracket's text is being typed: both stand among the map's own cards. */
  get drawing(): boolean {
    const id = this.labelEdit?.id;
    return !!this.pendingSummary || (!!id && !!this.map?.canvasItems?.some(item => (item as BoundaryItem).id === id));
  }
  /** The frame label being typed in place; it outlives a repaint. */
  private labelEdit: { id: string; draft: string } | null = null;
  /** Ends the live field without saving (a repaint is about to replace it); what was typed stays in {@link labelEdit}. */
  private suspendLabel: (() => void) | null = null;
  suspendLabelEdit(): void {
    this.suspendLabel?.();
  }
  /** Opens a frame's label for typing, on the frame itself; saving it is one undo step. */
  editBoundaryLabel(id: string): void {
    const current = (this.map?.canvasItems ?? []).find(
      (item): item is BoundaryItem => item.kind === "boundary" && (item as BoundaryItem).id === id
    );
    if (!current) return;
    this.host.levels().drawsOnMap();
    this.labelEdit = { id, draft: current.label ?? "" };
    this.render();
    const field = this.mapCanvas.stageEl?.querySelector<HTMLInputElement>(".vam-boundary-label-input");
    if (field) this.host.reveal(field);
    else if (this.labelEdit) {
      this.labelEdit = null;
      this.render();
    }
  }
  /** The field in the place of the label: Enter or leaving it saves, Escape keeps the label (and the frame) as it was. */
  private paintLabelField(frame: HTMLElement, chip: HTMLElement, boundary: BoundaryItem): void {
    const edit = this.labelEdit!;
    // The field owns the focus; paint must not hand it to the frame or back to a card (that blur would save and close).
    this.mapCanvas.focusItemId = null;
    this.mapCanvas.focusNodeId = null;
    chip.hide();
    const field = frame.createEl("input", {
      type: "text",
      cls: "vam-boundary-label-input",
      attr: { "aria-label": t("ui.canvas_boundary_name"), placeholder: t("ui.canvas_boundary_name") }
    });
    field.value = edit.draft;
    let done = false;
    const release = (): void => {
      done = true;
      this.suspendLabel = null;
    };
    this.suspendLabel = () => {
      edit.draft = field.value;
      release();
    };
    const finish = (save: boolean, keepFocus: boolean): void => {
      if (done) return;
      release();
      this.labelEdit = null;
      const label = field.value;
      const changed = save && label.trim() !== (boundary.label ?? "");
      if (keepFocus) this.mapCanvas.focusItemId = boundary.id;
      if (changed) this.enqueue(() => this.renameBoundary(boundary.id, label));
      else if (keepFocus) this.render();
      else {
        // Left for something else: that press must land on what is under it, so nothing is drawn again.
        field.remove();
        chip.show();
        this.host.levels().comesBack();
      }
    };
    field.addEventListener("blur", () => finish(true, false));
    field.addEventListener("keydown", event => {
      event.stopPropagation();
      if (event.isComposing || (event.key !== "Enter" && event.key !== "Escape")) return;
      event.preventDefault();
      finish(event.key === "Enter", true);
    });
    field.focus({ preventScroll: true });
    field.select();
  }
  /** Sets or clears (blank) a frame's label. */
  private async renameBoundary(id: string, label: string): Promise<void> {
    const text = label.trim();
    await this.canvasItemEdits.changeCanvasItems(
      id,
      items =>
        items.map(item => {
          if (item.kind !== "boundary" || (item as BoundaryItem).id !== id) return item;
          const { label: _old, ...rest } = item as BoundaryItem;
          return text ? { ...rest, label: text } : rest;
        }),
      undefined,
      true
    );
  }
  /** Frames the given topics (ids that are cards of this map, deduplicated), without a label; one undo step. Returns the new id. */
  async addBoundary(ids: readonly string[]): Promise<string | null> {
    if (!this.map) return null;
    const known = new Set(this.map.nodes.map(node => node.id)),
      members = [...new Set(ids)].filter(id => known.has(id));
    if (!members.length) return null;
    const id = `frame-${randomUUID().slice(0, 8)}`;
    this.mapCanvas.focusItemId = id;
    const frame: BoundaryItem = { id, kind: "boundary", members };
    await this.mapWrite.mapChange(map => {
      const alive = map.nodes.map(node => node.id);
      map.canvasItems = [...pruneBoundaries(map.canvasItems ?? [], alive), frame];
    }, false);
    return id;
  }
}
