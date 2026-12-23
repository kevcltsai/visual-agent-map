import type { RelationLines } from "./relation-lines";
import {
  addAnchor,
  addAnchorRelation,
  ANCHOR_LIMIT,
  isImage2dAnchor,
  removeAnchor,
  updateAnchor,
  findAnnotatedImage,
  findAnchorableImage,
  convertToAnnotatedImage,
  type AnnotatedImageItem
} from "./canvas-items";
import { AnchorModal, type AnchorTarget } from "./annotated-image-modals";
import { boxOf, MapCanvas, type AnchorLine } from "./map-canvas";
import { MapLayout } from "./map-layout";
import { MapWrite } from "./map-write";
import { cardsOfItem, type CanvasItemEdits } from "./canvas-item-edits";
import { randomUUID } from "node:crypto";
import type VisualAgentMapPlugin from "../../main";
import { t } from "../../i18n";
import { shownEnds } from "../../core/relation-direction";
import { Notice, type App } from "obsidian";
import { uniqueDefaultName } from "../../core/default-names";
import { sanitizeGeneratedTitle } from "../../core/title-safety";
import { PlanPreview } from "./chat-plan-overlay";
import { followPointerDrag } from "./pointer-drag";
import { type Action, MapSession } from "./session/map-session";
import { type MapDocument, type TopicRelationKind } from "../../map-model";
import { History } from "../../map-history";
import { imageRoots } from "./image-root";
import { anchorHiddenTopicIds, anchorTopicIds } from "./anchor-hide";
import { isManagedMapPath, type ModelSource, type NewNoteInitial, type Note } from "../../repository";
import { type PendingCard } from "./session/staged-edit";
import { TopicPickerModal } from "./modals";

/** A 0-1 position clamped and rounded to the nearest 0.001 (anchor place mode and anchor drag). */
const unitStep = (v: number): number => Math.round(Math.min(1, Math.max(0, v)) * 1000) / 1000;

/** What the anchors on annotated images need from the map view. */
export interface ImageAnchorsHost {
  session(): MapSession;
  plugin(): VisualAgentMapPlugin;
  canvasItemEdits(): CanvasItemEdits;
  mapCanvas(): MapCanvas;
  mapWrite(): MapWrite;
  mapLayout(): MapLayout;
  planPreview(): PlanPreview;
  contentEl(): HTMLElement;
  enqueue(work: () => Promise<void>): void;
  render(): void;
  relationLines(): RelationLines;
}

/** The anchors on annotated images: drawing and dragging them, placing and picking a spot, their topics and notes. */
export class ImageAnchors {
  constructor(private readonly host: ImageAnchorsHost) {}
  private get session(): MapSession {
    return this.host.session();
  }
  private get plugin(): VisualAgentMapPlugin {
    return this.host.plugin();
  }
  private get canvasItemEdits(): CanvasItemEdits {
    return this.host.canvasItemEdits();
  }
  private get mapCanvas(): MapCanvas {
    return this.host.mapCanvas();
  }
  private get mapWrite(): MapWrite {
    return this.host.mapWrite();
  }
  private get mapLayout(): MapLayout {
    return this.host.mapLayout();
  }
  private get planPreview(): PlanPreview {
    return this.host.planPreview();
  }
  private get relationLines(): RelationLines {
    return this.host.relationLines();
  }
  private get contentEl(): HTMLElement {
    return this.host.contentEl();
  }
  private get map(): MapDocument | null {
    return this.session.map;
  }
  private get path(): string {
    return this.session.path;
  }
  private get notes(): Map<string, Note> {
    return this.session.notes;
  }
  private get history(): History<Action> {
    return this.session.history;
  }
  private get app(): App {
    return this.plugin.app;
  }
  private enqueue(work: () => Promise<void>): void {
    return this.host.enqueue(work);
  }
  private render(): void {
    return this.host.render();
  }
  /** The anchor under the pointer or focus (`imageId NUL anchorId`): its lines are highlighted like a selected topic's. */
  hoverAnchor: string | null = null;
  /** Anchors clicked to hide their topics (`imageId NUL anchorId`). View state only: never saved, cleared when another map opens. */
  hiddenAnchors = new Set<string>();
  /** Set when an anchor drag ends, so the click that follows the release does not toggle the anchor. */
  private anchorClickSuppressed = false;
  /** The drawn anchor dots (`imageId NUL anchorId`), so a repaint can mark the ones whose lines are emphasised. */
  anchorDots = new Map<string, HTMLElement>();
  /** Ends the running anchor drag; `restore` puts its dot and lines back (false when the dot is already gone). */
  anchorDragCancel: ((restore: boolean) => void) | null = null;
  /** The anchor that gets the keyboard focus on the next paint (set when a drag settles). */
  focusAnchorRef: string | null = null;
  /** The anchor place mode: which image, where the crosshair is (0-1) and what to do when a spot is chosen. */
  placing: { imageId: string; x: number; y: number; done: (at: { x: number; y: number }) => void } | null = null;
  private endPlacingListeners: (() => void) | null = null;
  /** The pick mode started from a topic's "Point on an image…": only an annotated image can be clicked; Esc or a click elsewhere leaves. */
  picking: { topicId: string; kind: TopicRelationKind } | null = null;
  private endPickingListeners: (() => void) | null = null;
  /** Images that already got the "no note yet" reminder at their first anchor (memory only). */
  private noteReminded = new Set<string>();
  private anchorTipSeq = 0;
  /** The anchors of one annotated image. Only anchors with a 2D position are drawn; the others stay in the data untouched. */
  renderAnchors(el: HTMLElement, image: AnnotatedImageItem, editable: boolean): void {
    for (const anchor of image.anchors) {
      if (!isImage2dAnchor(anchor)) continue;
      const links = (image.relations ?? []).filter(r => r.from === anchor.id || r.to === anchor.id).length;
      const ref = `${image.id}\u0000${anchor.id}`;
      const topicsHidden = links > 0 && !!this.hiddenAnchors?.has(ref);
      const dot = el.createEl("button", {
        cls: links ? (topicsHidden ? "vam-anchor is-linked is-topics-hidden" : "vam-anchor is-linked") : "vam-anchor",
        attr: { type: "button" }
      });
      // A linked anchor is a toggle: a click hides or shows the topics it links to.
      if (links) dot.setAttr("aria-pressed", topicsHidden ? "true" : "false");
      dot.dataset.anchorId = anchor.id;
      this.anchorDots.set(`${image.id}\u0000${anchor.id}`, dot);
      dot.tabIndex = 0;
      // Only numbers reach the style: the position is clamped 0-1 by the data layer.
      dot.style.left = `${Math.round(anchor.at.x * 1e6) / 1e4}%`;
      dot.style.top = `${Math.round(anchor.at.y * 1e6) / 1e4}%`;
      const hiddenCount = topicsHidden
        ? anchorHiddenTopicIds(this.map?.canvasItems ?? [], this.map?.nodes ?? [], new Set([ref])).size
        : 0;
      const state = topicsHidden
        ? t("ui.anchor_topics_hidden", hiddenCount)
        : links
          ? t("ui.anchor_links", links)
          : t("ui.anchor_unlinked");
      // The note is untrusted: only setAttr / text reach the page.
      dot.setAttr(
        "aria-label",
        t("ui.anchor_aria_0_1", anchor.note ? t("ui.anchor_label", anchor.note) : t("ui.anchor_label_empty"), state)
      );
      const tip = dot.createSpan("vam-anchor-tip");
      tip.id = `vam-anchor-tip-${++this.anchorTipSeq}`;
      tip.setAttr("id", tip.id);
      tip.setAttr("role", "tooltip");
      if (anchor.note) tip.createSpan({ text: anchor.note, cls: "vam-anchor-tip-note" });
      // The tooltip says what a click does; the label does not (aria-pressed already says it is a toggle).
      tip.createSpan({
        text: links && !topicsHidden ? `${state}${t("ui.anchor_click_to_hide")}` : state,
        cls: "vam-anchor-tip-links"
      });
      dot.setAttr("aria-describedby", tip.id);
      // A click on an anchor never selects or drags the image.
      dot.addEventListener("pointerdown", event => event.stopPropagation());
      dot.addEventListener("click", event => {
        event.stopPropagation();
        if (this.anchorClickSuppressed) {
          this.anchorClickSuppressed = false;
          return;
        }
        if (links) this.toggleAnchorTopics(image.id, anchor.id);
      });
      // Pointing at or focusing an anchor highlights the lines that leave it, like selecting a topic does for its own.
      const mark = (on: boolean): void => {
        if (on) this.hoverAnchor = ref;
        else if (this.hoverAnchor === ref) this.hoverAnchor = null;
        else return;
        this.relationLines.syncRelationClasses();
      };
      for (const [name, on] of [
        ["pointerenter", true],
        ["pointerleave", false],
        ["focus", true],
        ["blur", false]
      ] as const)
        dot.addEventListener(name, () => mark(on));
      if (this.focusAnchorRef === ref) {
        this.focusAnchorRef = null;
        dot.focus({ preventScroll: true });
      }
      if (!editable) continue;
      dot.addClass("is-draggable");
      this.enableAnchorDrag(dot, el, image, anchor.id, anchor.at, ref);
      dot.addEventListener("keydown", event => {
        if (event.isComposing || event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return;
        if (event.key === "Enter") {
          event.preventDefault();
          event.stopPropagation();
          this.editAnchorDialog(image.id, anchor.id);
        } else if (event.key === "Delete" || event.key === "Backspace") {
          event.preventDefault();
          event.stopPropagation();
          void this.deleteAnchor(image.id, anchor.id);
        }
      });
    }
    this.planPreview.paintImage(el, image, image.note || (image.path.split("/").pop() ?? image.path));
  }
  /**
   * Drags an existing anchor with the mouse. The dot and the lines that leave it follow the pointer on screen only; Map.md is
   * written once on release (one undo step). Esc, pointercancel, lostpointercapture, a repaint or closing the view drop the
   * drag without writing. A press that moves less than 3px is a click.
   */
  private enableAnchorDrag(
    dot: HTMLElement,
    el: HTMLElement,
    image: AnnotatedImageItem,
    anchorId: string,
    origin: { x: number; y: number },
    ref: string
  ): void {
    dot.addEventListener("pointerdown", event => {
      // Ctrl+click is the Mac right click: it opens the anchor menu, so it must not arm a drag.
      if (event.button !== 0 || event.ctrlKey || !this.canvasItemEdits.canEditCanvasItems() || this.placing) return;
      event.preventDefault();
      // preventDefault keeps the browser from focusing the button, so a plain click still leaves it focused for Enter / Delete.
      dot.focus({ preventScroll: true });
      // The focus event can repaint synchronously and replace this dot; capturing the pointer on a detached element throws.
      if (dot.isConnected === false) return;
      this.anchorDragCancel?.(true);
      const start = { x: event.clientX, y: event.clientY },
        doc = this.contentEl?.ownerDocument;
      let active = false,
        to = { x: origin.x, y: origin.y };
      const lines = (): [string, AnchorLine][] =>
        [...this.relationLines.anchorLinks].filter(
          ([, line]) => line.imageId === image.id && line.anchorId === anchorId
        );
      const paint = (at: { x: number; y: number }): void => {
        dot.style.left = `${Math.round(at.x * 1e6) / 1e4}%`;
        dot.style.top = `${Math.round(at.y * 1e6) / 1e4}%`;
        for (const [key, line] of lines()) {
          const end = this.relationLines.lineEndEl(line.topicId);
          if (end)
            this.relationLines.placeAnchorLine(
              key,
              { ...line, point: { x: image.x + at.x * image.w, y: image.y + at.y * image.h } },
              boxOf(end)
            );
        }
      };
      const move = (e: PointerEvent): void => {
        if (!active && Math.hypot(e.clientX - start.x, e.clientY - start.y) < 3) return;
        const rect = el.getBoundingClientRect();
        if (!(rect.width > 0 && rect.height > 0)) return;
        if (!active) {
          active = true;
          dot.addClass("is-dragging");
          // The lines of this anchor take the same emphasis as when it is pointed at.
          this.hoverAnchor = ref;
          this.relationLines.syncRelationClasses();
        }
        const clamp = (n: number): number => Math.min(1, Math.max(0, n));
        to = { x: clamp((e.clientX - rect.left) / rect.width), y: clamp((e.clientY - rect.top) / rect.height) };
        paint(to);
      };
      const settle = (): void => {
        if (this.anchorDragCancel === cancelRef) this.anchorDragCancel = null;
        doc?.removeEventListener("keydown", esc, true);
        dot.removeClass("is-dragging");
      };
      const dropped = (restore: boolean): void => {
        settle();
        if (restore && active) paint(origin);
        // The repaint that dropped this drag must not inherit its line emphasis.
        if (!restore && this.hoverAnchor === ref) this.hoverAnchor = null;
      };
      const cancelRef = (restore: boolean): void => {
        if (stop()) dropped(restore);
      };
      const esc = (e: KeyboardEvent): void => {
        if (e.key !== "Escape" || !active) return;
        e.preventDefault();
        e.stopPropagation();
        cancelRef(true);
      };
      const release = (): void => {
        const at = { x: unitStep(to.x), y: unitStep(to.y) };
        const write =
          active &&
          dot.isConnected !== false &&
          this.canvasItemEdits.canEditCanvasItems() &&
          (at.x !== origin.x || at.y !== origin.y);
        settle();
        // A drag is no click: the click event that follows this release must not hide or show the anchor's topics.
        if (active) this.anchorClickSuppressed = true;
        if (!write) {
          if (active) paint(origin);
          return;
        }
        this.focusAnchorRef = ref;
        dot.focus({ preventScroll: true });
        this.enqueue(() =>
          this.canvasItemEdits.changeCanvasItems(image.id, items => updateAnchor(items, image.id, anchorId, { at }))
        );
      };
      dot.setPointerCapture?.(event.pointerId);
      const stop = followPointerDrag(dot, { move, release, cancel: () => dropped(dot.isConnected !== false) });
      // Set only once stop exists: an outside cancel (a repaint, another dot's drag) calls it.
      this.anchorDragCancel = cancelRef;
      doc?.addEventListener("keydown", esc, true);
    });
  }
  /** Deletes an anchor with its relations as one undo step; the focus returns to the image. */
  async deleteAnchor(imageId: string, anchorId: string): Promise<void> {
    if (!this.canvasItemEdits.canEditCanvasItems()) return;
    this.mapCanvas.focusItemId = imageId;
    await this.plugin.mutate(() =>
      this.canvasItemEdits.changeCanvasItems(imageId, items => removeAnchor(items, imageId, anchorId))
    );
  }
  editAnchorDialog(imageId: string, anchorId: string): void {
    if (!this.canvasItemEdits.canEditCanvasItems()) return;
    const anchor = findAnnotatedImage(this.map?.canvasItems ?? [], imageId)?.anchors.find(a => a.id === anchorId);
    if (!anchor) return;
    new AnchorModal(
      this.app,
      "edit",
      anchor.note ?? "",
      note => {
        this.mapCanvas.focusItemId = imageId;
        this.enqueue(() =>
          this.canvasItemEdits.changeCanvasItems(imageId, items => updateAnchor(items, imageId, anchorId, { note }))
        );
      },
      () => this.mapCanvas.canvasImageEls.get(imageId)?.focus?.({ preventScroll: true })
    ).open();
  }
  // ---- Anchor place mode: a crosshair on the image, moved by the arrow keys or the mouse --------------------------------
  /**
   * Enters the place mode on an annotated image (menu, Enter on the image, and later a topic's "point on an image").
   * `done` gets the chosen spot (0-1); the default opens the "New anchor" dialog.
   */
  startPlacingAnchor(
    imageId: string,
    done: (at: { x: number; y: number }) => void = at => this.newAnchorDialog(imageId, at)
  ): void {
    const stage = this.mapCanvas.stageEl;
    if (!stage || !this.canvasItemEdits.canEditCanvasItems() || !this.mapCanvas.canvasImageEls.has(imageId)) return;
    // A plain picture takes anchors too: it is converted when the first one is written (nothing is written before).
    const image = findAnchorableImage(this.map?.canvasItems ?? [], imageId);
    if (!image) return;
    // Say it before the crosshair and the note dialog, not after the note was typed: a full image takes no new anchor.
    if (image.anchors.length >= ANCHOR_LIMIT) {
      new Notice(t("ui.anchor_limit", ANCHOR_LIMIT));
      return;
    }
    this.cancelPlacing(false);
    this.placing = { imageId, x: 0.5, y: 0.5, done };
    this.bindPlacing(stage);
    this.mapCanvas.canvasImageEls.get(imageId)?.focus?.({ preventScroll: true });
  }
  /**
   * "Ask about this spot": one anchor at `at`, no dialog and no AI call, its note the fixed "📍這裡" so the chat can say which one is meant.
   * `after` runs once it is written (or refused).
   */
  placeAskAnchor(imageId: string, at: { x: number; y: number }, after: () => void): void {
    if (!this.canvasItemEdits.canEditCanvasItems() || !findAnchorableImage(this.map?.canvasItems ?? [], imageId))
      return;
    this.enqueue(async () => {
      await this.commitAnchor(imageId, { x: unitStep(at.x), y: unitStep(at.y) }, t("ui.ask_here_note"), {
        kind: "none"
      });
      after();
    });
  }
  /** Puts the place-mode listeners and marks on the current stage (a repaint makes a new one). */
  bindPlacing(stage: HTMLElement): void {
    this.endPlacingListeners?.();
    const placing = this.placing,
      imageEl = placing ? this.mapCanvas.canvasImageEls.get(placing.imageId) : undefined;
    if (!placing || !imageEl) return;
    const cross = imageEl.createDiv("vam-anchor-crosshair");
    cross.setAttr("aria-hidden", "true");
    const paint = (): void => {
      cross.style.left = `${Math.round(placing.x * 1e6) / 1e4}%`;
      cross.style.top = `${Math.round(placing.y * 1e6) / 1e4}%`;
    };
    paint();
    const hint = this.contentEl.createDiv("vam-place-hint");
    hint.setAttr("role", "status");
    hint.setText(t("ui.anchor_place_hint"));
    stage.addClass("is-placing");
    const inside = (target: EventTarget | null): boolean => target === imageEl || !!imageEl.contains?.(target as Node);
    const clamp = unitStep;
    const key = (event: Event): void => {
      const e = event as KeyboardEvent;
      if (e.isComposing) return;
      const step = e.shiftKey ? 0.1 : 0.02,
        move: Record<string, [number, number]> = {
          ArrowLeft: [-step, 0],
          ArrowRight: [step, 0],
          ArrowUp: [0, -step],
          ArrowDown: [0, step]
        };
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        this.cancelPlacing(true);
      } else if (e.key === "Enter") {
        e.preventDefault();
        e.stopPropagation();
        this.finishPlacing({ x: placing.x, y: placing.y });
      } else if (move[e.key]) {
        e.preventDefault();
        e.stopPropagation();
        placing.x = clamp(placing.x + move[e.key][0]);
        placing.y = clamp(placing.y + move[e.key][1]);
        paint();
      }
    };
    const down = (event: Event): void => {
      if (inside(event.target)) event.stopPropagation(); // no drag starts in the place mode
    };
    const click = (event: Event): void => {
      const e = event as MouseEvent;
      if (!inside(e.target)) {
        this.cancelPlacing(true);
        return;
      }
      const box = imageEl.getBoundingClientRect();
      e.preventDefault();
      e.stopPropagation();
      if (!(box.width > 0) || !(box.height > 0) || !Number.isFinite(e.clientX) || !Number.isFinite(e.clientY)) return;
      this.finishPlacing({
        x: clamp((e.clientX - box.left) / box.width),
        y: clamp((e.clientY - box.top) / box.height)
      });
    };
    const viewport = this.mapCanvas.viewportEl;
    const blank = (event: Event): void => {
      if (event.target === viewport) this.cancelPlacing(true);
    };
    viewport?.addEventListener("click", blank, true);
    stage.addEventListener("pointerdown", down, true);
    stage.addEventListener("click", click, true);
    stage.addEventListener("keydown", key, true);
    this.endPlacingListeners = () => {
      stage.removeEventListener("pointerdown", down, true);
      stage.removeEventListener("click", click, true);
      stage.removeEventListener("keydown", key, true);
      viewport?.removeEventListener("click", blank, true);
      stage.removeClass("is-placing");
      cross.remove();
      hint.remove();
      this.endPlacingListeners = null;
    };
  }
  // ---- Pick mode from a topic: "Point on an image… > Place a new point" ------------------------------------------------
  /**
   * Enters the pick mode for the topic `topicId`: only an annotated image can be clicked. A click on one starts the place mode
   * (P3b) and its result is the anchor plus the relation (kind `kind`, anchor -> topic) in one undo step. A plain image only
   * gives a Notice (never converted); Esc or a click anywhere else leaves the mode and writes nothing.
   */
  startPickingAnchorImage(topicId: string, kind: TopicRelationKind): void {
    if (!this.relationLines.anchorRelationsEditable() || !this.contentEl) return;
    this.cancelPicking(false);
    this.cancelPlacing(false);
    this.picking = { topicId, kind };
    const root = this.contentEl;
    const hint = root.createDiv("vam-place-hint");
    hint.setAttr("role", "status");
    hint.createSpan({ text: t("ui.anchor_pick_mode_hint"), cls: "vam-place-hint-main" });
    hint.createSpan({ text: t("ui.anchor_pick_mode_esc"), cls: "vam-place-hint-esc" });
    const imageIdOf = (target: EventTarget | null): string | null => {
      for (const [id, el] of this.mapCanvas.canvasImageEls)
        if (el === target || el.contains?.(target as Node)) return id;
      return null;
    };
    const down = (event: Event): void => {
      if (imageIdOf(event.target)) event.stopPropagation(); // no drag starts in the pick mode
    };
    const click = (event: Event): void => {
      const target = event.target;
      if (target === hint || hint.contains?.(target as Node)) return;
      const id = imageIdOf(target);
      if (!id) {
        this.cancelPicking(true);
        return;
      }
      event.preventDefault();
      event.stopPropagation();
      const picked = this.picking;
      if (!picked) return;
      this.cancelPicking(false);
      this.startPlacingAnchor(id, at => {
        this.mapCanvas.focusItemId = id;
        this.enqueue(() =>
          this.commitAnchor(id, at, "", { kind: "existing", topicId: picked.topicId, relationKind: picked.kind })
        );
      });
    };
    const key = (event: Event): void => {
      if ((event as KeyboardEvent).key !== "Escape") return;
      event.preventDefault();
      event.stopPropagation();
      this.cancelPicking(true);
    };
    root.addEventListener("pointerdown", down, true);
    root.addEventListener("click", click, true);
    root.addEventListener("keydown", key, true);
    this.endPickingListeners = () => {
      root.removeEventListener("pointerdown", down, true);
      root.removeEventListener("click", click, true);
      root.removeEventListener("keydown", key, true);
      hint.remove();
      this.endPickingListeners = null;
    };
    this.mapCanvas.announcer?.setText(t("ui.anchor_pick_mode_hint"));
    // Closing the panel dialog gives the focus back to something that is gone; Esc needs it inside the view.
    window.setTimeout(() => {
      if (!this.picking) return;
      for (const el of this.mapCanvas.canvasImageEls.values()) {
        el.focus?.({ preventScroll: true });
        break;
      }
    }, 0);
  }
  /** Leaves the pick mode without writing anything; `announce` tells a screen reader it was cancelled. */
  cancelPicking(announce: boolean): void {
    const was = this.picking;
    this.endPickingListeners?.();
    this.picking = null;
    if (was && announce) this.mapCanvas.announcer?.setText(t("ui.anchor_pick_cancelled"));
  }
  /** Leaves the place mode without writing anything; `announce` tells a screen reader it was cancelled. */
  cancelPlacing(announce: boolean, restoreFocus = true): void {
    const placing = this.placing;
    this.endPlacingListeners?.();
    this.placing = null;
    if (!placing) return;
    if (announce) this.mapCanvas.announcer?.setText(t("ui.anchor_place_cancelled"));
    if (restoreFocus) this.mapCanvas.canvasImageEls.get(placing.imageId)?.focus?.({ preventScroll: true });
  }
  private finishPlacing(at: { x: number; y: number }): void {
    const placing = this.placing;
    this.endPlacingListeners?.();
    this.placing = null;
    placing?.done(at);
  }
  /** The "New anchor" dialog after a spot is chosen; Cancel (or closing it) leaves the map exactly as it was. */
  private newAnchorDialog(imageId: string, at: { x: number; y: number }): void {
    if (!this.canvasItemEdits.canEditCanvasItems()) return;
    new AnchorModal(
      this.app,
      "new",
      "",
      (note, target) => this.submitAnchor(imageId, at, note, target),
      () => this.mapCanvas.canvasImageEls.get(imageId)?.focus?.({ preventScroll: true })
    ).open();
  }
  private submitAnchor(imageId: string, at: { x: number; y: number }, note: string, target: AnchorTarget): void {
    this.mapCanvas.focusItemId = imageId;
    if (target === "pick") {
      const parentTitle = (id: string | null): string => (id ? (this.notes.get(id)?.title ?? "") : "");
      const topics = (this.map?.nodes ?? []).map(node => ({
        id: node.id,
        title: this.notes.get(node.id)?.title ?? node.id,
        mapPath: this.path,
        root: parentTitle(node.parentId)
      }));
      // Closing the picker without choosing places nothing.
      new TopicPickerModal(this.app, t("ui.anchor_pick_title"), topics, topic =>
        this.enqueue(() => this.commitAnchor(imageId, at, note, { kind: "existing", topicId: topic.id }))
      ).open();
      return;
    }
    this.enqueue(() => this.commitAnchor(imageId, at, note, { kind: target === "new" ? "new" : "none" }));
  }
  /**
   * Writes the anchor (and, for a new topic, the topic with a "related" relation anchor -> topic) as one undo step.
   * The new topic is a top-level topic that joins the image's ring (`ring: true`) and takes the note as its title; a topic
   * that already exists is linked as it is (no `ring`, not moved).
   */
  private async commitAnchor(
    imageId: string,
    at: { x: number; y: number },
    note: string,
    target: { kind: "none" } | { kind: "new" } | { kind: "existing"; topicId: string; relationKind?: TopicRelationKind }
  ): Promise<void> {
    if (!this.map || !this.canvasItemEdits.canEditCanvasItems()) return;
    const current = findAnchorableImage(this.map.canvasItems ?? [], imageId);
    if (!current) return;
    if (this.canvasItemEdits.offTab([...cardsOfItem(current), ...(target.kind === "existing" ? [target.topicId] : [])]))
      return;
    if (current.anchors.length >= ANCHOR_LIMIT) {
      new Notice(t("ui.anchor_limit", ANCHOR_LIMIT));
      return;
    }
    if (target.kind === "existing" && !this.map.nodes.some(node => node.id === target.topicId)) return;
    const taken = new Set([...this.map.nodes.map(node => node.id), ...current.anchors.map(a => a.id)]);
    let anchorId: string;
    do anchorId = `anc-${randomUUID().slice(0, 8)}`;
    while (taken.has(anchorId));
    let card: PendingCard | null = null;
    if (target.kind === "new") {
      card = await this.newAnchorTopic(note);
      if (!card) return;
    }
    const topicId = card?.node.id ?? (target.kind === "existing" ? target.topicId : null);
    const firstWithoutNote = current.anchors.length === 0 && !current.note;
    const added = card?.node;
    const kind = (target.kind === "existing" && target.relationKind) || "related";
    // The ring is placed again once the card is drawn and measured; both writes are one undo step.
    const mark = this.history.mark();
    await this.mapWrite.mapChangeSnapshots(
      map => {
        if (added) {
          // A picture with a root takes its new part under the root; without one the topic stays top-level, as before.
          const rootId = imageRoots(map.canvasItems ?? [], map.nodes).get(imageId);
          const root = rootId === undefined ? undefined : map.nodes.find(n => n.id === rootId);
          if (root) {
            added.parentId = root.id;
            root.collapsed = false;
          }
          map.nodes.push(added);
        }
        // The first anchor on a plain picture converts it, in this same undo step.
        let items = addAnchor(convertToAnnotatedImage(map.canvasItems ?? [], imageId), imageId, {
          id: anchorId,
          at: { kind: "image-2d", x: at.x, y: at.y },
          ...(note.trim() ? { note } : {})
        });
        if (topicId)
          items = addAnchorRelation(items, imageId, {
            kind,
            ...shownEnds(kind, anchorId, topicId),
            ...(added ? { ring: true as const } : {})
          });
        map.canvasItems = items;
        if (added) this.mapLayout.placeRingMember(map, imageId, added.id);
      },
      !!added,
      [],
      undefined,
      undefined,
      card ? [card] : []
    );
    if (added && this.map && this.mapLayout.ringTidyNeeded(new Set([added.id]))) {
      // The first placement used a guessed height; with the card measured it may be in the way.
      await this.mapWrite.mapChange(map => {
        this.mapLayout.tidyAfterResize(map, new Set([added.id]));
      }, false);
      this.history.collapseSince(mark);
    }
    if (firstWithoutNote && !this.noteReminded.has(imageId)) {
      this.noteReminded.add(imageId);
      new Notice(t("ui.anchor_no_note_notice"));
    }
  }
  /**
   * A topic for a new anchor: a top-level topic (it joins the picture's ring), named after the anchor note (or the default
   * new-topic name). Its note file is made by the write that puts it on the map, so a failed write leaves no note behind.
   */
  private async newAnchorTopic(note: string): Promise<PendingCard | null> {
    if (!this.map) return null;
    if (!isManagedMapPath(this.plugin.settings, this.path)) {
      new Notice(t("ui.legacy_map_view_only"));
      return null;
    }
    const map = this.map,
      parent = map.nodes.find(n => !n.parentId) ?? null;
    const model = this.plugin.currentModelChoice().model;
    const defaultName = uniqueDefaultName(
      t("ui.new_topic"),
      map.nodes.map(item => this.notes.get(item.id)?.title ?? "")
    );
    const title = sanitizeGeneratedTitle(note.trim()).trim() || defaultName;
    const modelSource: ModelSource = parent ? "inherited" : "workspace";
    const initial: NewNoteInitial = { researchMode: "research" };
    const { node, content } = this.plugin.repo.previewNote(
      title,
      model,
      map,
      this.path,
      modelSource,
      initial,
      new Set()
    );
    // Top level; the ring puts it in place when the write is made.
    node.parentId = null;
    node.x = 80;
    node.y = 80;
    this.notes.set(
      node.id,
      await this.plugin.repo.noteFromContent(node.path, content, { ...map, nodes: [...map.nodes, node] })
    );
    return { node, title, model, modelSource, initial };
  }
  /** The "show all" button of a picture whose anchors are hidden, in its title bar (the old bar, or the root card's). */
  renderShowAllAnchors(bar: HTMLElement, image: AnnotatedImageItem): void {
    if (!this.hiddenAnchors?.size) return;
    const hidden = anchorHiddenTopicIds(
      this.map?.canvasItems ?? [],
      this.map?.nodes ?? [],
      this.hiddenAnchors,
      image.id
    );
    if (!hidden.size) return;
    const all = bar.createEl("button", {
      cls: "vam-annotated-showall",
      text: t("ui.anchor_show_all", hidden.size),
      attr: { type: "button" }
    });
    all.addEventListener("pointerdown", event => event.stopPropagation());
    all.addEventListener("click", event => {
      event.stopPropagation();
      for (const anchor of image.anchors) this.hiddenAnchors.delete(`${image.id}\u0000${anchor.id}`);
      this.render();
    });
  }
  /** Hides the topics one anchor links to (with their branches), or shows them again; a view state, nothing is written. */
  private toggleAnchorTopics(imageId: string, anchorId: string): void {
    if (!anchorTopicIds(this.map?.canvasItems ?? [], imageId, anchorId).length) return;
    const ref = `${imageId}\u0000${anchorId}`;
    const hide = !this.hiddenAnchors.has(ref);
    // An anchor linked only to the picture's own root or a topic above it hides nothing (see anchorHiddenTopicIds).
    if (hide && !anchorHiddenTopicIds(this.map?.canvasItems ?? [], this.map?.nodes ?? [], new Set([ref])).size) return;
    if (hide) this.hiddenAnchors.add(ref);
    else this.hiddenAnchors.delete(ref);
    this.focusAnchorRef = ref;
    this.render();
    this.mapCanvas.announcer?.setText(t(hide ? "ui.anchor_hid_topics" : "ui.anchor_showed_topics"));
  }
  /** While a picture is resized: puts the anchor lines at the anchors of the picture's live width (`update(from.w)` puts them back). Null when it has none drawn. */
  resizeAnchorLines(image: AnnotatedImageItem): { update: (width: number) => void } | null {
    const lines = [...this.relationLines.anchorLinks]
      .filter(([, line]) => line.imageId === image.id)
      .flatMap(([key, line]) => {
        const el = this.relationLines.lineEndEl(line.topicId);
        return el ? [{ key, line, box: boxOf(el) }] : [];
      });
    if (!lines.length) return null;
    return {
      update: width => {
        const scale = width / image.w;
        for (const { key, line, box } of lines) {
          const point = {
            x: image.x + (line.point.x - image.x) * scale,
            y: image.y + (line.point.y - image.y) * scale
          };
          this.relationLines.placeAnchorLine(
            key,
            {
              ...line,
              point,
              ...(line.image ? { image: { ...line.image, w: image.w * scale, h: image.h * scale } } : {})
            },
            box
          );
        }
      }
    };
  }
}
