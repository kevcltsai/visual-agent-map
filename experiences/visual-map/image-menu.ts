import { errorNotice } from "./note-style-picker";
import { Notice, TFile, type App, type MenuItem } from "obsidian";
import { t } from "../../i18n";
import { CARD_ACTION_REASONS } from "./card-actions";
import { type CanvasItemEdits } from "./canvas-item-edits";
import { isAnnotatedImage, type AnnotatedImageItem, type ImageItem } from "./canvas-items";
import { type ImageActions } from "./image-actions";
import { type ImageAnchors } from "./image-anchors";
import { type MapQueue } from "./map-queue";
import { type MapSession } from "./session/map-session";
import { type TopicSelection } from "./topic-selection";
import { type UiParts } from "./ui-parts";
import { type NoteLoading } from "./note-loading";
import { type CanvasImageLayer } from "./canvas-image-layer";

/** What the image menus need from the map view. */
export interface ImageMenuHost {
  session(): MapSession;
  app(): App;
  canvasItemEdits(): CanvasItemEdits;
  uiParts(): UiParts;
  imageAnchors(): ImageAnchors;
  imageActions(): ImageActions;
  mapQueue(): MapQueue;
  selection(): TopicSelection;
  noteLoading(): NoteLoading;
  canvasImageLayer(): CanvasImageLayer;
}

/** The right-click menus of a canvas image and of one anchor on an annotated image. */
export class ImageMenu {
  constructor(private readonly host: ImageMenuHost) {}
  /** The right-click / Shift+F10 / Menu-key menu of one anchor: edit it, or delete only it (with its relations, one undo step). */
  openAnchorMenu(event: MouseEvent, imageId: string, anchorId: string, dot: HTMLElement): void {
    if (!this.host.canvasItemEdits().canEditCanvasItems()) return;
    event.preventDefault();
    const menu = this.host.uiParts().newMenu();
    menu.addItem(item =>
      item
        .setTitle(t("ui.anchor_menu_edit"))
        .setIcon("pencil")
        .onClick(() => this.host.imageAnchors().editAnchorDialog(imageId, anchorId))
    );
    menu.addSeparator();
    menu.addItem(item =>
      item
        .setTitle(t("ui.anchor_menu_delete"))
        .setIcon("trash-2")
        .setWarning(true)
        .onClick(() => void this.host.imageAnchors().deleteAnchor(imageId, anchorId))
    );
    // The Menu key and Shift+F10 send a contextmenu event at (0, 0): put the menu beside the anchor.
    if (event.clientX === 0 && event.clientY === 0) {
      const box = dot.getBoundingClientRect();
      menu.showAtPosition({ x: box.left, y: box.bottom });
    } else menu.showAtMouseEvent(event);
  }
  /** The right-click / Shift+F10 / Menu-key menu of one image: the same rows for every picture, plain or with anchors. */
  openImageMenu(event: MouseEvent, el: HTMLElement): void {
    const id = el.dataset.itemId,
      image = (this.host.session().map?.canvasItems ?? []).find(
        (item): item is ImageItem | AnnotatedImageItem =>
          (item.kind === "image" || isAnnotatedImage(item)) && (item as { id?: unknown }).id === id
      );
    if (!id || !image) return;
    event.preventDefault();
    const menu = this.host.uiParts().newMenu(),
      annotated = isAnnotatedImage(image) ? image : null;
    // Loading or topic selection (decision #35): a row that writes is greyed, its reason on the next line, and has no click.
    const loading = this.host.noteLoading();
    const off = loading.copyLocked
      ? t(CARD_ACTION_REASONS.folderCopy)
      : loading.notesLoading()
        ? t(CARD_ACTION_REASONS.readOnly)
        : this.host.selection().state.multiSelectMode
          ? t(CARD_ACTION_REASONS.multiSelect)
          : "";
    const writes = (item: MenuItem, run: () => void): void => {
      if (!off) {
        item.onClick(run);
        return;
      }
      item.setDisabled(true);
      (item as unknown as { dom?: HTMLElement }).dom?.addClass("vam-menu-has-reason");
      this.host.uiParts().menuHint(item, off, "vam-menu-reason");
    };
    // One menu for every picture: a plain one becomes one with anchors or a note when the first of either is written.
    // A real pointer position only: the Menu key and Shift+F10 send (0, 0) and keep the placing mode below.
    const pointer = event.clientX !== 0 || event.clientY !== 0,
      box = pointer ? el.getBoundingClientRect?.() : undefined;
    if (box && box.width > 0 && box.height > 0) {
      const at = {
        x: Math.min(1, Math.max(0, (event.clientX - box.left) / box.width)),
        y: Math.min(1, Math.max(0, (event.clientY - box.top) / box.height))
      };
      menu.addItem(item =>
        writes(item.setTitle(t("ui.ask_here")).setIcon("message-circle-question"), () =>
          this.host.imageAnchors().placeAskAnchor(id, at, () => this.host.imageActions().askedAbout(id))
        )
      );
    }
    menu.addItem(item =>
      writes(item.setTitle(t("ui.annotated_image_place_anchor")).setIcon("map-pin"), () =>
        this.host.imageAnchors().startPlacingAnchor(id)
      )
    );
    menu.addItem(item =>
      writes(item.setTitle(t("ui.annotated_image_edit_note")).setIcon("pencil"), () =>
        this.host.canvasImageLayer().editImageNote(id)
      )
    );
    if (annotated && this.host.imageActions().canMakeImageRoot(id))
      menu.addItem(item =>
        writes(item.setTitle(t("ui.annotated_image_make_root")).setIcon("network"), () =>
          this.host.mapQueue().enqueue(() => this.host.imageActions().makeImageRoot(id))
        )
      );
    menu.addItem(item =>
      item
        .setTitle(t("ui.annotated_image_open_original"))
        .setIcon("external-link")
        .onClick(() => this.openImageOriginal(image.path))
    );
    menu.addSeparator();
    menu.addItem(item =>
      writes(
        item
          .setTitle(t(annotated?.anchors.length ? "ui.annotated_image_delete" : "ui.annotated_image_delete_plain"))
          .setIcon("trash-2")
          .setWarning(true),
        () => this.host.mapQueue().enqueue(() => this.host.canvasItemEdits().removeCanvasItem(id))
      )
    );
    // The Menu key and Shift+F10 send a contextmenu event at (0, 0): put the menu beside the image.
    if (event.clientX === 0 && event.clientY === 0) {
      const box = el.getBoundingClientRect();
      menu.showAtPosition({ x: box.left, y: box.bottom });
    } else menu.showAtMouseEvent(event);
  }
  private openImageOriginal(path: string): void {
    const file = this.host.app().vault.getAbstractFileByPath(path);
    if (!(file instanceof TFile)) {
      new Notice(t("ui.the_file_was_moved_or_deleted_you_can_remove_this_node_from"));
      return;
    }
    void this.host
      .app()
      .workspace.getLeaf("tab")
      .openFile(file)
      .catch(error => errorNotice(error));
  }
}
