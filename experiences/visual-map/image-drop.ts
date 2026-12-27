import { Platform } from "obsidian";
import { openMenuFromKey } from "./menu-key";
import { type ImageFileRefusal, imageFilesFrom, readImageFile, imageSize } from "./image-input";
import { type TranslationKey, t } from "../../i18n";
import { type MapSession, type Action } from "./session/map-session";
import { type MapCanvas } from "./map-canvas";
import { type CanvasItemEdits } from "./canvas-item-edits";
import { type TopicProperties } from "./topic-properties";
import { type TopicSelection } from "./topic-selection";
import { type MapQueue } from "./map-queue";
import { type MapWrite } from "./map-write";
import { type MapDocument, type MapNode, clone } from "../../map-model";
import { type History } from "../../map-history";
import { type App, Notice, TFile } from "obsidian";
import { appendImageEmbed, withCover } from "./card-cover";
import { errorNotice } from "./note-style-picker";
import { IMAGE_MIN_SIZE, addImage } from "./canvas-items";
import { randomUUID } from "node:crypto";

/** The Notice of a picture file that was not taken. */
const IMAGE_REFUSAL_KEY = {
  "too-large": "ui.canvas_image_too_large",
  unreadable: "ui.canvas_image_unreadable",
  refused: "ui.canvas_image_refused"
} as const satisfies Record<ImageFileRefusal, TranslationKey>;

export interface ImageDropHost {
  session(): MapSession;
  app(): App;
  contentEl(): HTMLElement;
  mapCanvas(): MapCanvas;
  canvasItemEdits(): CanvasItemEdits;
  topicProperties(): TopicProperties;
  selection(): TopicSelection;
  mapQueue(): MapQueue;
  mapWrite(): MapWrite;
  cardMenuWhileLoading(): boolean;
  onCanvasContextMenu(event: MouseEvent): void;
}

/** Pictures coming into the map: dropped, pasted or picked, onto the canvas or onto a card (tickets 30 and 32). */
export class ImageDrop {
  constructor(private readonly host: ImageDropHost) {}
  private get map(): MapDocument | null {
    return this.host.session().map;
  }
  private get path(): string {
    return this.host.session().path;
  }
  private get history(): History<Action> {
    return this.host.session().history;
  }
  private get app(): App {
    return this.host.app();
  }
  private get contentEl(): HTMLElement {
    return this.host.contentEl();
  }
  private get mapCanvas(): MapCanvas {
    return this.host.mapCanvas();
  }
  private get canvasItemEdits(): CanvasItemEdits {
    return this.host.canvasItemEdits();
  }
  private get topicProperties(): TopicProperties {
    return this.host.topicProperties();
  }
  private get selection(): TopicSelection {
    return this.host.selection();
  }
  private get mapQueue(): MapQueue {
    return this.host.mapQueue();
  }
  private get mapWrite(): MapWrite {
    return this.host.mapWrite();
  }
  private cardMenuWhileLoading(): boolean {
    return this.host.cardMenuWhileLoading();
  }
  private onCanvasContextMenu(event: MouseEvent): void {
    this.host.onCanvasContextMenu(event);
  }
  /** Last pointer position over the canvas in client pixels; a pasted picture goes there (D6). */
  private lastCanvasPointer: { x: number; y: number } | null = null;
  // ---- Adding free images: drop, paste, "Insert image…" (ticket 30, decisions D5, D6, D11) ---------------------------
  /** Registers the three entries on the canvas; AIM maps and topic selection mode get none (D11). */
  setupCanvasImageInput(): void {
    const viewport = this.mapCanvas.viewportEl;
    if (!viewport) return;
    // V3.3 G04-y: the right-click is bound in every state, or the image menu (rows greyed with a reason) never opens while
    // several topics are picked or the notes load. Without edit rights only the image's own menu answers; the rest stays shut.
    // Safe only while openImageMenu greys its writing rows in every state where canEditCanvasItems() is false: a new
    // condition there must also set the image menu's `off` reason.
    // V3.3 G04-z: a card answers too while the notes load (its ⋯ list opens then, writing rows greyed); in topic selection
    // the card has no ⋯, so it gets no menu either.
    // Shift+F10 on a Mac sends no contextmenu: send it to the focused card, picture or anchor (menu-key.ts).
    viewport.addEventListener("keydown", event => openMenuFromKey(event, Platform.isMacOS));
    viewport.addEventListener("contextmenu", event => {
      const target = event.target as Element | null;
      if (
        this.canvasItemEdits.canEditCanvasItems() ||
        target?.closest?.(".vam-canvas-image") ||
        (this.cardMenuWhileLoading() && target?.closest?.(".vam-node"))
      )
        this.onCanvasContextMenu(event);
    });
    if (!this.canvasItemEdits.canEditCanvasItems()) return;
    viewport.addEventListener("dragover", event => this.onCanvasDragOver(event));
    viewport.addEventListener("dragleave", event => this.onCanvasDragLeave(event));
    viewport.addEventListener("drop", event => this.onCanvasDrop(event));
    viewport.addEventListener("dragstart", () => {
      this.internalDrag = true;
    });
    viewport.addEventListener("dragend", () => {
      this.internalDrag = false;
    });
    // A drag whose dragend never arrived (its source was redrawn mid-drag) must not block files dragged in later: the
    // browser sends no pointer events during a drag, so the next one proves it is over.
    for (const name of ["pointerdown", "pointermove"] as const)
      viewport.addEventListener(name, () => {
        this.internalDrag = false;
      });
    viewport.addEventListener("pointermove", event => this.onCanvasPointerMove(event));
  }
  onCanvasPointerMove(event: { clientX: number; clientY: number }): void {
    this.lastCanvasPointer = { x: event.clientX, y: event.clientY };
  }
  /** True while a drag that started inside this view (for example a card's own cover image) is under way. */
  private internalDrag = false;
  private hasFiles(event: DragEvent): boolean {
    if (this.internalDrag) return false;
    const transfer = event.dataTransfer;
    return !!transfer && ((transfer.files?.length ?? 0) > 0 || Array.from(transfer.types ?? []).includes("Files"));
  }
  onCanvasDragOver(event: DragEvent): void {
    if (!this.canvasItemEdits.canEditCanvasItems() || !this.hasFiles(event)) return;
    event.preventDefault();
    if (event.dataTransfer) event.dataTransfer.dropEffect = "copy";
    this.mapCanvas.viewportEl?.addClass("is-image-drop");
  }
  /** The dashed canvas hint goes away when the drag leaves the canvas (not when it only moves onto a child). */
  onCanvasDragLeave(event: DragEvent): void {
    const into = event.relatedTarget as Node | null;
    if (into && this.mapCanvas.viewportEl?.contains(into)) return;
    this.mapCanvas.viewportEl?.removeClass("is-image-drop");
  }
  onCanvasDrop(event: DragEvent): void {
    this.mapCanvas.viewportEl?.removeClass("is-image-drop");
    const internal = this.internalDrag;
    this.internalDrag = false;
    if (internal || !this.canvasItemEdits.canEditCanvasItems() || !this.hasFiles(event)) return;
    // Any file dropped here stays inside the map: the browser must not open or navigate to it.
    event.preventDefault();
    event.stopPropagation();
    const all = Array.from(event.dataTransfer?.files ?? []),
      images = imageFilesFrom({ files: all });
    const point = this.mapCanvas.stagePoint({ x: event.clientX, y: event.clientY });
    for (const other of all.filter(item => !images.includes(item)))
      new Notice(t("ui.canvas_image_refused", other.name || "?"));
    if (images.length && point) this.queueCanvasImages(images, point);
  }
  // ---- Pictures on a card: drop and paste (ticket 32, decisions D5, D6) --------------------------------------------
  /** A card takes a dropped picture only on an ordinary editable map (the same rule as the panel's cover switch). */
  cardAcceptsImages(node: MapNode): boolean {
    return this.canvasItemEdits.canEditCanvasItems() && this.topicProperties.markersEditable(node);
  }
  onCardDragOver(event: DragEvent, card: HTMLElement, node: MapNode): void {
    if (!this.cardAcceptsImages(node) || !this.hasFiles(event)) return;
    event.preventDefault();
    // The card owns this drag: the canvas hint steps aside and its handler does not also take the file.
    event.stopPropagation();
    if (event.dataTransfer) event.dataTransfer.dropEffect = "copy";
    this.mapCanvas.viewportEl?.removeClass("is-image-drop");
    card.addClass("is-drop-target");
  }
  onCardDragLeave(event: DragEvent, card: HTMLElement): void {
    const into = event.relatedTarget as Node | null;
    if (into && card.contains(into)) return;
    card.removeClass("is-drop-target");
  }
  onCardDrop(event: DragEvent, card: HTMLElement, node: MapNode): void {
    card.removeClass("is-drop-target");
    // An internal drag's flag stays up here so the drop bubbles on to the canvas handler, which ignores it and ends it.
    if (!this.cardAcceptsImages(node) || !this.hasFiles(event)) return;
    event.preventDefault();
    event.stopPropagation();
    const all = Array.from(event.dataTransfer?.files ?? []),
      images = imageFilesFrom({ files: all });
    for (const other of all.filter(item => !images.includes(item)))
      new Notice(t("ui.canvas_image_refused", other.name || "?"));
    if (images.length && !this.host.canvasItemEdits().offTab([node.id]))
      this.mapQueue.enqueueMapSession(() => this.attachCardImages(node, images));
  }
  /**
   * Puts each picture on a topic's card: the file is stored beside the note, `![[…]]` is appended to the note's
   * `## User Notes` section (created when missing) and the first picture also becomes `topic-cover`. One transaction
   * per picture (attachment, note rewrite and Map.md together), so one undo step each. Undo writes the old note text
   * back and keeps the file; redo writes the same text again. A switched or closed map drops the result unwritten.
   */
  async attachCardImages(node: MapNode, files: File[]): Promise<void> {
    if (!this.map || !this.cardAcceptsImages(node)) return;
    const isCurrent = this.mapQueue.captureMapSession();
    let first = true;
    try {
      for (const file of files) {
        const read = await readImageFile(
          file,
          isCurrent,
          (reason, label) => new Notice(t(IMAGE_REFUSAL_KEY[reason], label))
        );
        if (read === "stop") return;
        if (!read) continue;
        const { data, name } = read;
        const setCover = first;
        try {
          // Last check before anything is written: from here the transaction owns the file and its rollback.
          if (!isCurrent() || !this.map) return;
          const viewport = clone(this.map.viewport);
          const entry = await this.mapWrite
            .beginMapTransaction()
            .createAttachment("image", { name, data, sourcePath: node.path })
            .rewriteNote(node.path, async (target, attachment, scoped) => {
              const note = this.app.vault.getAbstractFileByPath(target);
              if (!(note instanceof TFile)) throw new Error(target);
              const link = attachment("image");
              await scoped.app.vault.process(note, content => {
                const withEmbed = appendImageEmbed(content, link);
                return setCover ? withCover(withEmbed, link) : withEmbed;
              });
            })
            .editMap(this.path, map => {
              map.viewport = clone(viewport);
            })
            .commit({ deferRebuild: true, label: t("ui.topic_cover") });
          this.history.push(entry);
          first = false;
        } catch (error) {
          errorNotice(error);
        }
      }
    } finally {
      // Once for the whole drop: every picture is in the same note.
      if (!first && isCurrent()) await this.mapWrite.refreshAfterSavedChange();
    }
  }
  /** The system file picker, images only; the chosen files take the same path as a drop. `placed`: one picture only, and it is on the map now. */
  openCanvasImagePicker(point: { x: number; y: number }, placed?: (id: string) => void): void {
    const isCurrent = this.mapQueue.captureMapSession();
    const input = this.contentEl.createEl("input", {
      cls: "vam-sr-only",
      attr: { type: "file", accept: "image/*", ...(placed ? {} : { multiple: "" }) }
    });
    input.addEventListener("change", () => {
      const chosen = Array.from(input.files ?? []);
      input.remove();
      if (chosen.length && isCurrent()) this.queueCanvasImages(chosen, point, placed);
    });
    input.click();
  }
  /**
   * Paste (D6): called after the private format was ruled out. Image files with no selected topic become free images
   * at the last pointer position (the viewport centre when there is none). With a selected topic the picture belongs
   * on the card (ticket 32, P5): nothing is consumed here, so plain text still reaches the clipboard group.
   * Returns true when it took the event.
   */
  pasteCanvasImages(event: ClipboardEvent): boolean {
    if (!this.canvasItemEdits.canEditCanvasItems()) return false;
    const images = imageFilesFrom({ files: Array.from(event.clipboardData?.files ?? []) });
    if (!images.length) return false;
    // A selected topic (the one the panel shows) takes the picture on its card; other selections leave it alone.
    // Clipboard text next to the picture (a spreadsheet range, say) still goes to the outline in the clipboard group.
    const target = this.map?.nodes.find(item => item.id === this.selection.state.selected);
    if (target && this.cardAcceptsImages(target) && !event.clipboardData?.getData("text/plain")) {
      event.preventDefault();
      if (!this.host.canvasItemEdits().offTab([target.id]))
        this.mapQueue.enqueueMapSession(() => this.attachCardImages(target, images));
      return true;
    }
    if (this.selection.state.selected || this.selection.state.multiSelected.size) return false;
    const point = this.mapCanvas.stagePoint(this.lastCanvasPointer);
    if (!point) return false;
    event.preventDefault();
    this.queueCanvasImages(images, point);
    return true;
  }
  /** Fences the gesture on this map and this open of it, then queues the writes. */
  queueCanvasImages(files: File[], point: { x: number; y: number }, placed?: (id: string) => void): void {
    this.mapQueue.enqueueMapSession(() => this.insertCanvasImages(files, point, placed));
  }
  /**
   * Reads each file, lets `acceptImage` decide, and only then writes: the attachment and the new canvas item in one
   * transaction (one undo step per picture). The fence compares the map path and open epoch taken before the read;
   * a switched or closed map drops the result without writing anything. A refusal or failure is a Notice.
   */
  async insertCanvasImages(
    files: File[],
    point: { x: number; y: number },
    placed?: (id: string) => void
  ): Promise<void> {
    if (!this.canvasItemEdits.canEditCanvasItems()) return;
    const isCurrent = this.mapQueue.captureMapSession();
    let offset = 0;
    for (const file of files) {
      const read = await readImageFile(
        file,
        isCurrent,
        (reason, label) => new Notice(t(IMAGE_REFUSAL_KEY[reason], label))
      );
      if (read === "stop") return;
      if (!read) continue;
      const { data, name } = read;
      const natural = imageSize(data) ?? { width: 240, height: 160 },
        scale = Math.min(1, 320 / Math.max(natural.width, natural.height)),
        w = Math.max(IMAGE_MIN_SIZE, Math.round(natural.width * scale)),
        h = Math.max(IMAGE_MIN_SIZE, Math.round(natural.height * scale)),
        id = `img-${randomUUID().slice(0, 8)}`,
        x = point.x + offset,
        y = point.y + offset;
      try {
        // Last check before anything is written: from here the transaction owns the file and its rollback.
        if (!isCurrent()) return;
        this.mapCanvas.focusItemId = id;
        await this.mapWrite.mapChangeSnapshots(
          (map, attachment) => {
            map.canvasItems = addImage(map.canvasItems ?? [], { id, path: attachment("image"), x, y, w, h });
          },
          false,
          [],
          { name, data }
        );
        offset += 24;
        if (isCurrent()) placed?.(id);
      } catch (error) {
        this.mapCanvas.focusItemId = null;
        errorNotice(error);
      }
    }
  }
}
