import { Notice, TFile, type App, type Menu, type MenuItem } from "obsidian";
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
  addCardActions(menu: Menu, surface: "context", node: { image: { id: string; annotated: boolean } }): void;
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
  /**
   * The right-click / Shift+F10 / Menu-key menu of one image. A plain image offers conversion; an annotated image its own
   * actions. P3b adds "Place anchor" at the marked spot.
   */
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
    const off = this.host.noteLoading().notesLoading()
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
    // P5.3 Image exploration comes first, from the card action list.
    this.host.addCardActions(menu, "context", { image: { id, annotated: !!annotated } });
    menu.addSeparator();
    if (annotated) {
      menu.addItem(item =>
        writes(item.setTitle(t("ui.annotated_image_place_anchor")).setIcon("map-pin"), () =>
          this.host.imageAnchors().startPlacingAnchor(id)
        )
      );
      menu.addItem(item =>
        writes(item.setTitle(t("ui.annotated_image_edit_note")).setIcon("pencil"), () =>
          this.host.imageActions().editImageNote(annotated)
        )
      );
      if (this.host.imageActions().canMakeImageRoot(id))
        menu.addItem(item =>
          writes(item.setTitle(t("ui.annotated_image_make_root")).setIcon("network"), () =>
            this.host.mapQueue().enqueue(() => this.host.imageActions().makeImageRoot(id))
          )
        );
      const anchors = annotated.anchors.length;
      const make = (window as { createFragment?: typeof createFragment }).createFragment;
      menu.addItem(item => {
        // With anchors the entry is disabled and a second, muted line says why (loading and selection say theirs instead).
        const first = t("ui.annotated_image_convert_back"),
          why = anchors && !off ? t("ui.annotated_image_convert_back_blocked", anchors) : "";
        item
          .setTitle(
            why && make
              ? make(frag => {
                  frag.createSpan({ text: first });
                  frag.createSpan({ text: why, cls: "vam-menu-subtitle" });
                })
              : why
                ? `${first} (${why})`
                : first
          )
          .setIcon("image")
          .setDisabled(anchors > 0);
        writes(item, () => this.host.mapQueue().enqueue(() => this.host.imageActions().convertImageBack(id)));
      });
      menu.addSeparator();
      menu.addItem(item =>
        writes(item.setTitle(t("ui.annotated_image_delete")).setIcon("trash-2").setWarning(true), () =>
          this.host.mapQueue().enqueue(() => this.host.canvasItemEdits().removeCanvasItem(id))
        )
      );
    } else {
      menu.addItem(item =>
        writes(item.setTitle(t("ui.annotated_image_convert")).setIcon("map-pin"), () =>
          this.host.imageActions().convertImageDialog(id)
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
        writes(item.setTitle(t("ui.annotated_image_delete_plain")).setIcon("trash-2").setWarning(true), () =>
          this.host.mapQueue().enqueue(() => this.host.canvasItemEdits().removeCanvasItem(id))
        )
      );
    }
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
      .catch(error => new Notice(error instanceof Error ? error.message : String(error)));
  }
}
