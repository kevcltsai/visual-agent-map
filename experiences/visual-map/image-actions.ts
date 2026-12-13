import type VisualAgentMapPlugin from "../../main";
import { t } from "../../i18n";
import { uniqueDefaultName } from "../../core/default-names";
import { sanitizeGeneratedTitle } from "../../core/title-safety";
import { supersededAimNodeIds, type MapDocument } from "../../map-model";
import { DEFAULT_CARD_HEIGHT } from "../../map-layout";
import { ringImagesInTheWay } from "../../map-layout-text";
import { isManagedMapPath, type ModelSource, type NewNoteInitial, type Note } from "../../repository";
import { ImageNoteModal } from "./annotated-image-modals";
import { type CanvasItemEdits } from "./canvas-item-edits";
import {
  convertToAnnotatedImage,
  convertToPlainImage,
  findAnnotatedImage,
  isAnnotatedImage,
  setImageNote,
  type AnnotatedImageItem
} from "./canvas-items";
import { type ChatPicture } from "./chat-picture";
import { applyImageRootConversion, dockImageRoots, imageRootTitle, planImageRootConversion } from "./image-root";
import { type MapCanvas } from "./map-canvas";
import { type MapChatPanel } from "./map-chat";
import { type MapLayout } from "./map-layout";
import { type MapQueue } from "./map-queue";
import { type TransactionEntry } from "./map-transaction";
import { type MapWrite } from "./map-write";
import { type PresentationState } from "./presentation-mode";
import { type RunAvailability } from "./run-availability";
import { type MapSession } from "./session/map-session";
import { type PendingCard } from "./session/staged-edit";
import { anyBoxOffscreen } from "./viewport-inset";

/** What the picture actions need from the map view. */
export interface ImageActionsHost {
  session(): MapSession;
  plugin(): VisualAgentMapPlugin;
  canvasItemEdits(): CanvasItemEdits;
  chatPicture(): ChatPicture;
  chat(): MapChatPanel | null;
  runAvailability(): RunAvailability;
  mapWrite(): MapWrite;
  mapCanvas(): MapCanvas;
  mapLayout(): MapLayout;
  presentation(): PresentationState | null;
  inlineName(): { id: string; createdStep?: TransactionEntry } | null;
  setInlineName(name: { target: "card"; id: string; draft: string; fresh: boolean; created: boolean } | null): void;
  focusInlineName(): void;
  fitCards(ids: ReadonlySet<string>): void;
  mapQueue(): MapQueue;
}

/** The actions on a picture of the map: explore it, edit or convert it, or make it a root topic. */
export class ImageActions {
  constructor(private readonly host: ImageActionsHost) {}
  private get map(): MapDocument | null {
    return this.host.session().map;
  }
  private get path(): string {
    return this.host.session().path;
  }
  private get notes(): Map<string, Note> {
    return this.host.session().notes;
  }
  private get mapCanvas(): MapCanvas {
    return this.host.mapCanvas();
  }
  /**
   * P5.3 Image exploration: an annotated image becomes the map chat's picture at once. A plain image is converted first, only
   * after the user agrees: Cancel writes nothing and gives the chat no picture.
   */
  exploreImage(id: string): void {
    const image = (this.map?.canvasItems ?? []).find(item => (item as { id?: unknown }).id === id);
    if (!image) return;
    if (isAnnotatedImage(image)) return this.showImageInChat(id);
    if (image.kind !== "image" || !this.host.canvasItemEdits().canEditCanvasItems()) return;
    new ImageNoteModal(this.host.plugin().app, "explore", "", note =>
      this.host.mapQueue().enqueue(async () => {
        await this.host.canvasItemEdits().changeCanvasItems(id, items => convertToAnnotatedImage(items, id, note));
        if (findAnnotatedImage(this.map?.canvasItems ?? [], id)) this.showImageInChat(id);
      })
    ).open();
  }
  /** Makes `id` the chat's picture and opens the map chat at its message field. */
  private showImageInChat(id: string): void {
    this.host.chatPicture().setChatImage(id);
    const chat = this.host.chat();
    if (!chat) return;
    if (chat.isHero) chat.focusInput();
    else chat.setOpen(true, true);
  }
  convertImageDialog(id: string): void {
    if (!this.host.canvasItemEdits().canEditCanvasItems()) return;
    new ImageNoteModal(this.host.plugin().app, "convert", "", note =>
      this.host
        .mapQueue()
        .enqueue(() =>
          this.host.canvasItemEdits().changeCanvasItems(id, items => convertToAnnotatedImage(items, id, note))
        )
    ).open();
  }
  /** A map that lets a picture become a root topic: an ordinary managed map, not an AIM or argument map, not presenting, not locked by a picture-book run. */
  private imageRootAllowed(): boolean {
    const map = this.map;
    return (
      !!map &&
      !this.host.presentation() &&
      !map.aim &&
      map.argumentMap === undefined &&
      // A reply being staged changes the map in memory and its flush compares Map.md with its start: no picture write goes in between.
      !this.host.session().staging?.on &&
      !this.host.runAvailability().bookLock().structure &&
      isManagedMapPath(this.host.plugin().settings, this.path)
    );
  }
  /** Whether the menu offers "make this picture the root topic": the map allows it and the picture can convert (see {@link planImageRootConversion}). */
  canMakeImageRoot(imageId: string): boolean {
    const map = this.map;
    return (
      !!map &&
      this.imageRootAllowed() &&
      planImageRootConversion(map.canvasItems ?? [], map.nodes, imageId).kind !== "none"
    );
  }
  /**
   * Makes the picture's parts hang under a root topic, as one undo step: several parentless ring parts get a new root (its note is
   * made in the same step), parts under one parent make that parent the root (no new card). The root's title is the picture's
   * note, or the map's name for a web-search note, and its name field opens at once. No AI call. A failure leaves neither a note
   * nor a changed map. Planned again inside the write, where nothing else can change the map.
   */
  async makeImageRoot(imageId: string): Promise<void> {
    const map = this.map;
    if (!map || !this.imageRootAllowed() || !this.host.canvasItemEdits().canEditCanvasItems()) return;
    const plan = planImageRootConversion(map.canvasItems ?? [], map.nodes, imageId);
    if (plan.kind === "none") return;
    const mapPath = this.path,
      mapId = map.id;
    let card: PendingCard | null = null;
    if (plan.kind === "create") {
      const image = findAnnotatedImage(map.canvasItems ?? [], imageId);
      const model = await this.imageRootModel(map);
      if (!image || !this.map || this.path !== mapPath || this.map.id !== mapId) return;
      const title =
        sanitizeGeneratedTitle(imageRootTitle(image.note, map.title)).trim() ||
        uniqueDefaultName(
          t("ui.new_topic"),
          map.nodes.map(item => this.notes.get(item.id)?.title ?? "")
        );
      const parent = map.nodes.find(n => !n.parentId) ?? null;
      const modelSource: ModelSource = parent ? "inherited" : "workspace";
      const initial: NewNoteInitial = { researchMode: "research" };
      const shown = this.host.plugin().repo.previewNote(title, model, map, mapPath, modelSource, initial, new Set());
      card = { node: shown.node, title, model, modelSource, initial };
      this.notes.set(
        shown.node.id,
        await this.host.plugin().repo.noteFromContent(shown.node.path, shown.content, {
          ...map,
          nodes: [...map.nodes, shown.node]
        })
      );
      this.host.setInlineName({ target: "card", id: shown.node.id, draft: title, fresh: true, created: true });
    }
    const made = card;
    try {
      await this.host.mapWrite().mapChangeSnapshots(
        written => {
          if (written.id !== mapId) throw new Error("changed-target");
          const fresh = planImageRootConversion(written.canvasItems ?? [], written.nodes, imageId);
          if (fresh.kind !== plan.kind) throw new Error("changed-target");
          if (made) written.nodes.push(made.node);
          const out = applyImageRootConversion(written.canvasItems ?? [], written.nodes, fresh, made?.node.id);
          written.canvasItems = out.items;
          written.nodes = out.nodes;
          // The parts already stand around the picture; only the root card goes onto it. Parts that hang under an existing
          // parent are placed only when they are in the way, and the picture grows only when the ring does not fit without.
          const only = new Set([imageId]);
          if (fresh.kind === "adopt") this.settleAdoptedRing(written, only);
          else written.nodes = dockImageRoots(written.nodes, written.canvasItems ?? [], only);
        },
        true,
        [],
        undefined,
        undefined,
        made ? [made] : []
      );
    } catch (error) {
      // A failure after the write (the derived-data rebuild) leaves the root saved: its note and name field stay.
      if (made && !this.map?.nodes.some(n => n.id === made.node.id)) {
        this.notes.delete(made.node.id);
        if (this.host.inlineName()?.id === made.node.id) this.host.setInlineName(null);
      }
      throw error;
    }
    const name = this.host.inlineName();
    if (made && name?.id === made.node.id) {
      name.createdStep = this.host.session().history.undoEntry;
      this.host.focusInlineName();
    }
    // An existing parent became the root: its parts were laid out again and may stand outside the view.
    if (plan.kind === "adopt" && this.map?.id === mapId && this.path === mapPath) this.showImageRing(imageId);
  }
  /** Brings a picture, its root bar and its parts into view, with the same framing a reply's ring gets (`fitCards`); the view stays where it is when all of them are already visible. */
  private showImageRing(imageId: string): void {
    const map = this.map;
    const image = map ? findAnnotatedImage(map.canvasItems ?? [], imageId) : undefined;
    const rootId = image?.topicId;
    if (!map || !image || rootId === undefined || !this.mapCanvas.viewportEl) return;
    const ids = new Set(map.nodes.filter(node => node.id === rootId || node.parentId === rootId).map(node => node.id));
    const roots = this.host.mapLayout().rootsOf(map);
    const boxes = [
      { x: image.x, y: image.y, w: image.w, h: image.h },
      ...map.nodes
        .filter(node => ids.has(node.id))
        .map(node => this.host.mapLayout().topicBox(node, DEFAULT_CARD_HEIGHT, map, roots))
    ];
    const size = {
      width: this.mapCanvas.viewportEl.clientWidth,
      height: this.mapCanvas.viewportEl.clientHeight
    };
    if (anyBoxOffscreen(boxes, map.viewport, size)) this.host.fitCards(ids);
  }
  /** After a parent became a picture's root: dock its card; solve the ring only if its parts are in the way, enlarging the picture only if the ring is still in the way at its own size. */
  private settleAdoptedRing(map: MapDocument, only: ReadonlySet<string>): void {
    map.nodes = dockImageRoots(map.nodes, map.canvasItems ?? [], only);
    const inTheWay = (): boolean =>
      ringImagesInTheWay(
        map.nodes,
        map.canvasItems ?? [],
        this.host.mapLayout().cardHeightOf,
        this.host.mapLayout().textWidthOf,
        { images: only },
        supersededAimNodeIds(map)
      ).size > 0;
    if (!inTheWay()) return;
    const { nodes, canvasItems } = map;
    this.host.mapLayout().solveRingsIn(map, { imageIds: only });
    if (!inTheWay()) return;
    map.nodes = nodes;
    map.canvasItems = canvasItems;
    this.host.mapLayout().solveRingsIn(map, { imageIds: only, enlarge: true });
  }
  /** The model a new root note starts with: that of the map's first top-level topic, as for a topic made by an anchor. */
  private async imageRootModel(map: MapDocument): Promise<string> {
    const parent = map.nodes.find(n => !n.parentId) ?? null;
    return parent
      ? (await this.host.plugin().repo.resolveTopicModel(parent.path, map)).model
      : this.host.plugin().currentModelChoice().model;
  }
  editImageNote(image: AnnotatedImageItem): void {
    if (!this.host.canvasItemEdits().canEditCanvasItems()) return;
    new ImageNoteModal(this.host.plugin().app, "edit", image.note ?? "", note =>
      this.host
        .mapQueue()
        .enqueue(() =>
          this.host.canvasItemEdits().changeCanvasItems(image.id, items => setImageNote(items, image.id, note))
        )
    ).open();
  }
  /** Only an annotated image with no anchors goes back; the data layer refuses otherwise and the map stays as it is. */
  async convertImageBack(id: string): Promise<void> {
    const current = findAnnotatedImage(this.map?.canvasItems ?? [], id);
    if (!current || current.anchors.length) return;
    await this.host.canvasItemEdits().changeCanvasItems(id, items => convertToPlainImage(items, id) ?? [...items]);
  }
}
