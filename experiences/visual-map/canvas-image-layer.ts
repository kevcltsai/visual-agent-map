import {
  IMAGE_MIN_SIZE,
  isAnnotatedImage,
  NOTE_LIMIT,
  setImageNote,
  resizeKeepRatio,
  type AnnotatedImageItem,
  type ImageItem,
  type TextItem
} from "./canvas-items";
import { dockImageRoots, imageRootFollowers, imageRoots } from "./image-root";
import { ringMembers } from "./image-ring";
import { followPointerDrag } from "./pointer-drag";
import type { CanvasItemEdits } from "./canvas-item-edits";
import type { CardDragLines } from "./card-drag-lines";
import type { ChatPicture } from "./chat-picture";
import type { PlanPreview } from "./chat-plan-overlay";
import type { ImageAnchors } from "./image-anchors";
import type { MapCanvas } from "./map-canvas";
import type { MapLayout } from "./map-layout";
import type { Summaries } from "./summaries";
import type { TextNodeLayer } from "./text-node-layer";
import type { MapSession } from "./session/map-session";
import { TFile, type App } from "obsidian";
import { t } from "../../i18n";
import { descendants, type MapDocument } from "../../map-model";

/** What drawing and dragging the free images needs from the map view. */
export interface CanvasImageLayerHost {
  session(): MapSession;
  app(): App;
  canvasItemEdits(): CanvasItemEdits;
  imageAnchors(): ImageAnchors;
  textNodes(): TextNodeLayer;
  summaries(): Summaries;
  planPreview(): PlanPreview;
  chatPicture(): ChatPicture;
  cardDragLines(): CardDragLines;
  mapCanvas(): MapCanvas;
  mapLayout(): MapLayout;
  enqueue(work: () => Promise<void>): void;
  /** Draws the whole map again (the note field opens or closes in the picture's bar). */
  render(): void;
}

/** The free images on the canvas: drawing them, dragging and resizing one, and what moves along with a picture. */
export class CanvasImageLayer {
  constructor(private readonly host: CanvasImageLayerHost) {}
  private get app(): App {
    return this.host.app();
  }
  private get map(): MapDocument | null {
    return this.host.session().map;
  }
  private get canvasItemEdits(): CanvasItemEdits {
    return this.host.canvasItemEdits();
  }
  private get imageAnchors(): ImageAnchors {
    return this.host.imageAnchors();
  }
  private get textNodes(): TextNodeLayer {
    return this.host.textNodes();
  }
  private get summaries(): Summaries {
    return this.host.summaries();
  }
  private get planPreview(): PlanPreview {
    return this.host.planPreview();
  }
  private get chatPicture(): ChatPicture {
    return this.host.chatPicture();
  }
  private get cardDragLines(): CardDragLines {
    return this.host.cardDragLines();
  }
  private get mapCanvas(): MapCanvas {
    return this.host.mapCanvas();
  }
  private get mapLayout(): MapLayout {
    return this.host.mapLayout();
  }
  /** A repaint replaces the field being typed in (a text block, a frame's label): keep what was typed and reopen it afterwards (not a blur commit). */
  suspendEdits(): void {
    if (this.textNodes.suspendTextEdit) this.textNodes.textEditDraft = this.textNodes.suspendTextEdit();
    this.summaries.suspendLabelEdit();
  }
  /**
   * Draws the map's free images in one layer at the end of the stage, so Tab reaches them after the topic cards and
   * they paint behind the cards. A file that cannot be found shows a named placeholder; the item stays in the map.
   */
  renderCanvasItems(): void {
    // A repaint replaces the dragged dot, so its events would never arrive: drop the drag without writing.
    this.imageAnchors.anchorDragCancel?.(false);
    const stage = this.mapCanvas.stageEl,
      items = this.map?.canvasItems ?? [];
    if (!stage || (!items?.length && !this.summaries.pendingSummary)) {
      if (this.textNodes.linkingTextId) this.textNodes.cancelLinking(false); // the block it was waiting for is gone
      if (this.imageAnchors.placing) this.imageAnchors.cancelPlacing(false);
      if (this.imageAnchors.picking) this.imageAnchors.cancelPicking(false);
      if (this.summaries.suspendSummaryEdit) this.summaries.suspendSummaryEdit();
      this.summaries.summaryEditDraft = null;
      return;
    }
    const editable = this.canvasItemEdits.canEditCanvasItems();
    if (this.imageAnchors.picking && !editable) this.imageAnchors.cancelPicking(false);
    const layer = items.some(item => item.kind === "image" || isAnnotatedImage(item))
      ? stage.createDiv("vam-canvas-items")
      : null;
    layer?.setAttr("role", "group");
    layer?.setAttr("aria-label", t("ui.canvas_images_group"));
    this.mapCanvas.canvasImageEls = new Map();
    const rooted = this.map ? imageRoots(items, this.map.nodes) : null;
    for (const item of items) {
      if ((item.kind !== "image" && !isAnnotatedImage(item)) || !layer) continue;
      const image = item as ImageItem | AnnotatedImageItem,
        annotated = isAnnotatedImage(image) ? image : null,
        name = image.path.split("/").pop() ?? image.path,
        // The note and the file name are untrusted: they only ever go in through setText and setAttr.
        label = annotated ? this.planPreview.label(annotated, name) : t("ui.canvas_image_label", name),
        el = layer.createDiv(annotated ? "vam-canvas-image is-annotated" : "vam-canvas-image");
      el.dataset.itemId = image.id;
      this.mapCanvas.canvasImageEls.set(image.id, el);
      // An annotated image holds focusable anchors, which an `img` role would flatten to presentation: it is a group.
      el.setAttr("role", annotated ? "group" : "img");
      el.setAttr("aria-label", label);
      el.tabIndex = 0;
      el.style.left = `${image.x}px`;
      el.style.top = `${image.y}px`;
      el.style.width = `${image.w}px`;
      el.style.height = `${image.h}px`;
      const file = this.app.vault.getAbstractFileByPath(image.path);
      const source = file instanceof TFile ? this.app.vault.getResourcePath?.(file) : undefined;
      // The note bar: a picture with a note or anchors shows it, and any picture while its note is being written. A picture with a
      // root topic has its title bar in the root's card (renderNode), so it shows the bar only while its note is being written.
      const writing = this.noteEdit?.id === image.id && editable;
      if (writing || (annotated && !rooted?.has(annotated.id)))
        this.renderNoteBar(
          el,
          annotated ?? { ...(image as ImageItem), kind: "annotated-image", anchors: [] },
          editable
        );
      let picture: HTMLElement | null = null;
      const placeholder = (): void => {
        // An annotated image keeps its title bar (and handle) when the picture is missing.
        if (annotated) picture?.remove();
        else el.empty();
        el.addClass("is-missing");
        el.createSpan({ text: t("ui.card_cover_missing_0", name) });
      };
      if (!source) placeholder();
      else {
        const img = el.createEl("img", { attr: { src: source, alt: "", draggable: "false" } });
        picture = img;
        img.addEventListener("error", placeholder);
      }
      if (annotated) this.imageAnchors.renderAnchors(el, annotated, editable);
      // The outline is the chip's twin: it follows the picture selection of the chat, not the keyboard focus (a picture that kept
      // focus after Esc has no chip, so it has no outline; a press or focus on it selects it again).
      el.toggleClass("is-selected", this.chatPicture.chatImageId === image.id);
      el.addEventListener("focus", () => this.chatPicture.pickChatImage(image.id));
      // click, not pointerdown: a read-only picture (selection mode, AIM) takes no pointerdown of its own.
      el.addEventListener("click", () => this.chatPicture.pickChatImage(image.id));
      if (!editable) continue;
      const handle = el.createDiv("vam-canvas-image-handle");
      handle.setAttr("aria-hidden", "true");
      this.enableCanvasItemDrag(el, handle, image);
      el.addEventListener("keydown", event => {
        if (event.target !== el) return; // keys of an anchor are the anchor's own
        if (event.isComposing || event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return;
        if (event.key === "Enter") {
          event.preventDefault();
          event.stopPropagation();
          this.imageAnchors.startPlacingAnchor(image.id);
          return;
        }
        if (event.key !== "Delete" && event.key !== "Backspace") return;
        event.preventDefault();
        event.stopPropagation();
        this.host.enqueue(() => this.canvasItemEdits.removeCanvasItem(image.id));
      });
      if (this.mapCanvas.focusItemId === image.id) {
        this.mapCanvas.focusItemId = null;
        el.focus({ preventScroll: true });
      }
    }
    if (this.imageAnchors.placing) {
      if (editable && this.mapCanvas.canvasImageEls.has(this.imageAnchors.placing.imageId))
        this.imageAnchors.bindPlacing(stage);
      else this.imageAnchors.cancelPlacing(false);
    }
    this.textNodes.renderTextNodes(stage, items);
    this.summaries.renderBoundaries(stage, items, editable);
    this.summaries.renderSummaries(stage, items);
    this.mapCanvas.focusItemId = null;
    this.imageAnchors.focusAnchorRef = null;
  }
  /** The picture whose note is being written in its bar, and the text typed so far (kept across a repaint). */
  noteEdit: { id: string; draft: string } | null = null;
  /** Opens the note of picture `id` for writing in its bar (the menu's "Edit note…"); a plain picture gets its bar for it. */
  editImageNote(id: string): void {
    const item = (this.map?.canvasItems ?? []).find(entry => (entry as { id?: unknown }).id === id);
    if (!item || (item.kind !== "image" && !isAnnotatedImage(item)) || !this.canvasItemEdits.canEditCanvasItems())
      return;
    this.noteEdit = { id, draft: isAnnotatedImage(item) ? (item.note ?? "") : "" };
    this.host.render();
  }
  /**
   * The one-line bar above a picture: its note (the user's or the AI's draft), the anchor count when it has anchors and the "show
   * all" button of hidden anchors. A click on the note (or Enter on it) writes it in place: Enter or leaving the field saves, Esc
   * keeps the old note. A note written here is the user's: the AI never rewrites it. The note is untrusted text: setText only.
   */
  private renderNoteBar(el: HTMLElement, image: AnnotatedImageItem, editable: boolean): void {
    const bar = el.createDiv("vam-annotated-bar");
    // Pointer presses in the bar are the bar's own: they never start dragging the picture or select it for the chat.
    bar.addEventListener("pointerdown", event => event.stopPropagation());
    bar.addEventListener("click", event => event.stopPropagation());
    const editing = this.noteEdit?.id === image.id ? this.noteEdit : null;
    if (editing && editable) {
      const input = bar.createEl("input", {
        type: "text",
        value: editing.draft,
        cls: "vam-annotated-note-input",
        attr: { maxlength: String(NOTE_LIMIT), placeholder: t("ui.image_note_placeholder") }
      });
      input.setAttr("aria-label", t("ui.annotated_image_note_label"));
      let done = false;
      const finish = (save: boolean): void => {
        if (done) return;
        done = true;
        this.noteEdit = null;
        this.mapCanvas.focusItemId = image.id;
        const next = input.value;
        if (save && next.trim() !== (image.note ?? "").trim())
          this.host.enqueue(() =>
            this.canvasItemEdits.changeCanvasItems(image.id, items => setImageNote(items, image.id, next))
          );
        else this.host.render();
      };
      input.addEventListener("input", () => {
        if (this.noteEdit?.id === image.id) this.noteEdit.draft = input.value;
      });
      input.addEventListener("keydown", event => {
        event.stopPropagation();
        if (event.isComposing) return;
        if (event.key === "Enter") {
          event.preventDefault();
          finish(true);
        } else if (event.key === "Escape") {
          event.preventDefault();
          finish(false);
        }
      });
      input.addEventListener("blur", () => window.setTimeout(() => finish(true), 0));
      window.setTimeout(() => input.focus({ preventScroll: true }), 0);
    } else {
      const note = bar.createSpan({
        text: image.note || (editable ? t("ui.image_note_placeholder") : ""),
        cls: image.note ? "vam-annotated-note" : "vam-annotated-note is-empty"
      });
      note.setAttr("dir", "auto");
      if (editable) {
        note.setAttr("role", "button");
        note.setAttr("aria-label", t("ui.image_note_edit_0", image.note || t("ui.image_note_placeholder")));
        note.tabIndex = 0;
        note.addEventListener("click", () => this.editImageNote(image.id));
        note.addEventListener("keydown", event => {
          if (event.key !== "Enter" || event.isComposing) return;
          event.preventDefault();
          event.stopPropagation();
          this.editImageNote(image.id);
        });
      }
    }
    const count = this.planPreview.countText(image);
    if (count) bar.createSpan({ text: count, cls: "vam-annotated-count" });
    this.imageAnchors.renderShowAllAnchors(bar, image);
  }
  /** One gesture, one pointerup, one undo step: the image follows the pointer on screen and Map.md is written on release. */
  private enableCanvasItemDrag(el: HTMLElement, handle: HTMLElement, image: ImageItem | AnnotatedImageItem): void {
    const begin = (event: PointerEvent, resize: boolean): void => {
      if (event.button !== 0 || !this.map || this.imageAnchors.placing) return;
      event.stopPropagation();
      event.preventDefault();
      el.focus({ preventScroll: true });
      const start = { x: event.clientX, y: event.clientY },
        zoom = this.map.viewport.zoom || 1,
        from = { x: image.x, y: image.y, w: image.w, h: image.h };
      let dx = 0,
        dy = 0,
        width = from.w;
      // A picture with a ring takes its cards, branches, text blocks and lines along on screen.
      const ring = !resize && isAnnotatedImage(image) ? this.ringDragPreview({ images: [image.id] }) : null;
      // The root's bar is as wide as the picture, also while the picture is being resized.
      const rootId =
        isAnnotatedImage(image) && this.map
          ? imageRoots(this.map.canvasItems ?? [], this.map.nodes).get(image.id)
          : undefined;
      const rootEl = resize && rootId !== undefined ? this.mapCanvas.cardEls.get(rootId) : undefined;
      // Its own parent line and the lines to its parts follow the picture's size.
      const rootLines =
        rootEl && rootId !== undefined && isAnnotatedImage(image)
          ? this.cardDragLines.groupDragEdges(new Map([[rootId, rootEl]]), undefined, image)
          : null;
      // The lines from its anchors to their cards follow the size too (a picture with a root or without one).
      const anchorLines = resize && isAnnotatedImage(image) ? this.imageAnchors.resizeAnchorLines(image) : null;
      el.setPointerCapture?.(event.pointerId);
      const move = (e: PointerEvent): void => {
        this.mapCanvas.byHand = true;
        dx = (e.clientX - start.x) / zoom;
        dy = (e.clientY - start.y) / zoom;
        if (resize) {
          const ratio = from.h / from.w;
          width = Math.max(from.w + dx, IMAGE_MIN_SIZE, IMAGE_MIN_SIZE / ratio);
          el.style.width = `${width}px`;
          el.style.height = `${width * ratio}px`;
          if (rootEl) rootEl.style.width = `${width}px`;
          rootLines?.update(0, 0, width);
          anchorLines?.update(width);
        } else {
          el.style.left = `${from.x + dx}px`;
          el.style.top = `${from.y + dy}px`;
          ring?.update(dx, dy);
        }
      };
      const restore = (): void => {
        el.style.left = `${from.x}px`;
        el.style.top = `${from.y}px`;
        el.style.width = `${from.w}px`;
        el.style.height = `${from.h}px`;
        if (rootEl) rootEl.style.width = `${from.w}px`;
        rootLines?.update(0, 0);
        anchorLines?.update(from.w);
        ring?.update(0, 0);
      };
      followPointerDrag(el, {
        move,
        release: (): void => {
          this.mapCanvas.focusItemId = image.id;
          if (resize && Math.abs(width - from.w) >= 1) this.host.enqueue(() => this.resizeCanvasItem(image.id, width));
          else if (!resize && Math.hypot(dx, dy) >= 1)
            this.host.enqueue(() => this.canvasItemEdits.moveCanvasItem(image.id, Math.round(dx), Math.round(dy)));
          else restore();
        },
        cancel: (): void => {
          restore();
        }
      });
    };
    el.addEventListener("pointerdown", event => {
      if (event.target === handle) return;
      begin(event, false);
    });
    handle.addEventListener("pointerdown", event => begin(event, true));
  }
  /**
   * What follows the dragged things on screen: the cards of their pictures' rings and branches (an inner picture and its ring too, at any
   * depth), the pictures, the text blocks under them, the tree edges and the anchor lines. `seeds` are a picture, or the picked cards of a
   * group. `update(0, 0)` puts everything back. Null when nothing but the seeds moves (a map without a root or ring: the caller moves its own).
   */
  ringDragPreview(seeds: {
    topics?: readonly string[];
    images?: readonly string[];
  }): { update: (dx: number, dy: number) => void } | null {
    const map = this.map;
    if (!map) return null;
    const follow = this.pictureFollowers(map, seeds);
    const seedTopics = new Set(seeds.topics ?? []);
    if (follow.images.size <= (seeds.images?.length ?? 0) && [...follow.topics].every(id => seedTopics.has(id)))
      return null;
    const moving = follow.topics;
    const stay = this.textsStay(map, follow.images, seedTopics);
    const group = new Map<string, HTMLElement>();
    const origins = new Map<string, { x: number; y: number }>();
    const roots = this.mapLayout.rootsOf(map);
    for (const node of map.nodes) {
      const el = moving.has(node.id) ? this.mapCanvas.cardEls.get(node.id) : undefined;
      if (!el) continue;
      group.set(node.id, el);
      const box = this.mapLayout.imageRootBox(node.id, map, roots);
      origins.set(node.id, { x: box?.x ?? node.x, y: box?.y ?? node.y });
    }
    const texts: { el: HTMLElement; x: number; y: number }[] = [];
    const pictures: { el: HTMLElement; x: number; y: number }[] = [];
    for (const item of map.canvasItems ?? []) {
      if (
        item.kind === "text" &&
        moving.has((item as TextItem).parentId as string) &&
        !stay.has((item as TextItem).parentId as string)
      ) {
        const el = this.mapCanvas.textEls.get((item as TextItem).id);
        if (el) texts.push({ el, x: (item as TextItem).x, y: (item as TextItem).y });
      } else if (isAnnotatedImage(item) && follow.images.has(item.id)) {
        const el = this.mapCanvas.canvasImageEls.get(item.id);
        if (el) pictures.push({ el, x: item.x, y: item.y });
      }
    }
    const edges = this.cardDragLines.groupDragEdges(group, follow.images);
    return {
      update: (dx, dy) => {
        this.mapCanvas.byHand = true;
        for (const [id, el] of group) {
          const from = origins.get(id)!;
          el.style.left = `${from.x + dx}px`;
          el.style.top = `${from.y + dy}px`;
        }
        for (const text of texts) {
          text.el.style.left = `${text.x + dx}px`;
          text.el.style.top = `${text.y + dy}px`;
        }
        for (const picture of pictures) {
          picture.el.style.left = `${picture.x + dx}px`;
          picture.el.style.top = `${picture.y + dy}px`;
        }
        edges.update(dx, dy);
      }
    };
  }
  /**
   * What moves with the given topics and pictures (see {@link imageRootFollowers}): a picture takes its root, ring and every branch
   * below them, an inner picture included at any depth; a topic that is a picture's root takes the picture. A plain card moves alone.
   */
  pictureFollowers(
    map: MapDocument,
    seeds: { topics?: Iterable<string>; images?: Iterable<string> }
  ): { topics: Set<string>; images: Set<string> } {
    const items = map.canvasItems ?? [];
    const roots = imageRoots(items, map.nodes);
    const members = new Map<string, string[]>();
    for (const member of ringMembers(items, map.nodes)) {
      const list = members.get(member.imageId);
      if (list) list.push(member.topicId);
      else members.set(member.imageId, [member.topicId]);
    }
    const pictures = items
      .filter(isAnnotatedImage)
      .map(item => ({ id: item.id, root: roots.get(item.id), members: members.get(item.id) }));
    return imageRootFollowers(pictures, id => descendants(map.nodes, id), seeds);
  }
  /** The dragged topics whose text blocks stay put: a picked card that no picture carries (a card moves alone; a part moving with its picture takes its blocks). */
  textsStay(map: MapDocument, images: ReadonlySet<string>, seedTopics: ReadonlySet<string>): Set<string> {
    const carried = images.size ? this.pictureFollowers(map, { images }).topics : new Set<string>();
    return new Set([...seedTopics].filter(id => !carried.has(id)));
  }
  /**
   * Moves what `follow` names by (dx, dy) on the map itself: the topics, the pictures, the text blocks under the topics, then docks the
   * roots on their pictures. `done` are the topics, pictures and blocks the caller has moved already, so nothing moves twice.
   */
  shiftFollowers(
    map: MapDocument,
    follow: { topics: ReadonlySet<string>; images: ReadonlySet<string> },
    dx: number,
    dy: number,
    done: { topics?: ReadonlySet<string>; images?: ReadonlySet<string>; texts?: ReadonlySet<string> } = {}
  ): void {
    if (!follow.topics.size && !follow.images.size) return;
    map.nodes = map.nodes.map(node =>
      follow.topics.has(node.id) && !done.topics?.has(node.id) ? { ...node, x: node.x + dx, y: node.y + dy } : node
    );
    map.canvasItems = (map.canvasItems ?? []).map(item => {
      if (isAnnotatedImage(item) && follow.images.has(item.id) && !done.images?.has(item.id))
        return { ...item, x: item.x + dx, y: item.y + dy };
      const parent = item.kind === "text" ? ((item as TextItem).parentId as string) : undefined;
      return parent !== undefined && follow.topics.has(parent) && !done.texts?.has(parent)
        ? { ...(item as TextItem), x: (item as TextItem).x + dx, y: (item as TextItem).y + dy }
        : item;
    });
    map.nodes = dockImageRoots(map.nodes, map.canvasItems, new Set(follow.images));
  }
  /** Resizes an image to `width`, keeping its ratio; a ring the new size leaves a card in the way of is solved again. */
  async resizeCanvasItem(id: string, width: number): Promise<void> {
    await this.canvasItemEdits.changeCanvasItems(
      id,
      items => resizeKeepRatio(items, id, width),
      map => {
        this.mapLayout.imageResized(map, id);
        map.nodes = dockImageRoots(map.nodes, map.canvasItems ?? [], new Set([id]));
      }
    );
  }
}
