import { errorMessage } from "../../../core/error-message";
import {
  addImage,
  convertToAnnotatedImage,
  isImage2dAnchor,
  isAnnotatedImage,
  IMAGE_MIN_SIZE,
  type AnnotatedImageItem,
  type ImageItem
} from "../canvas-items";
import { imageSize, sniffImage } from "../image-input";
import { toDataUri } from "../map-export";
import { skipped, type ChatOutcome } from "../chat-action-writer";
import { randomUUID } from "node:crypto";
import { t, type TranslationKey } from "../../../i18n";
import { TFile, requestUrl } from "obsidian";
import { clone, History, type MapNode, visibleNodes } from "../../../map-model";
import { DEFAULT_CARD_HEIGHT } from "../../../map-layout";
import { canvasImageSpot, type Rect as RingRect } from "../image-ring";
import { imageRoots } from "../image-root";
import { normalizeReasoningLevel, normalizeMapChatImageMode } from "../../../repository";
import { dedupeImageEmbeds, imageKeysIn } from "../../../core/image-keys";
import { fitImageForInput } from "../../../ui/fit-image-input";
import { MapChatPanel, type MapChatImages, type MapChatLine } from "../map-chat";
import { imageMarkdown, type ImageCandidate } from "../../../core/image-candidates";
import { loadableImages } from "../../../ui/image-candidates";
import { cleanImageTitle, newChatImageBatch, type ChatImageBatch } from "../chat-image-finder";
import type { ImageLook } from "../../../core/steps/image-suitability/step";
import { buildMapChatContext } from "../../../core/map-chat-context";
import { type ChatRoundWork, type ChatWorkTopic } from "../map-chat-chain-run";
import { type MapChatImageMode } from "../../../core/map-chat-plan";
import { Action } from "../view-shared";
import type { VisualAgentMapView } from "../view";

/** Map chat image work: finding, checking and placing images a chat turn asks for. Moved out of view.ts (PR #276). */
export class ChatImageController {
  constructor(private readonly view: VisualAgentMapView) {}

  chatImageListeners = new Set<() => void>();
  /** Makes `id` the chat's picture and opens the map chat at its message field. */
  showImageInChat(id: string): void {
    this.setChatImage(id);
    const chat = this.view.chat;
    if (!chat) return;
    if (chat.isHero) chat.focusInput();
    else chat.setOpen(true, true);
  }
  /**
   * The canvas image the chat is about now, or null (none chosen, or it is gone from the map). `note` is untrusted text: only
   * setText / aria may show it. For the chat panel's chip; `watchChatImage` tells it when this changes.
   */
  chatImage(): { id: string; kind: "annotated" | "plain"; note: string; name: string } | null {
    const id = this.view.chatImageId;
    const item = id ? (this.view.map?.canvasItems ?? []).find(entry => entry.id === id) : undefined;
    if (!item || (item.kind !== "image" && !isAnnotatedImage(item))) return null;
    const image = item as ImageItem | AnnotatedImageItem;
    return {
      id: image.id,
      kind: isAnnotatedImage(image) ? "annotated" : "plain",
      note: isAnnotatedImage(image) ? (image.note ?? "") : "",
      name: image.path.split("/").pop() ?? image.path
    };
  }
  /** Calls `listener` whenever the picture selection of the chat changes; returns the way to stop. */
  watchChatImage(listener: () => void): () => void {
    this.chatImageListeners.add(listener);
    return () => this.chatImageListeners.delete(listener);
  }
  /**
   * A press or focus on a canvas picture. Only a picture the chat would really send (an annotated one) becomes the chat picture;
   * an ordinary picture is never sent, so it takes any earlier choice off instead of showing a chip that says otherwise.
   */
  pickChatImage(id: string): void {
    const item = (this.view.map?.canvasItems ?? []).find(entry => entry.id === id);
    if (item && isAnnotatedImage(item)) this.setChatImage(id);
    else this.clearChatImage();
  }
  /**
   * What to tell the user under the picture chip: the selected picture would be sent but the model cannot read pictures. Null when
   * nothing is wrong. The send is refused while this is set, so nothing is sent and the model is not asked.
   */
  chatImageNotice(): string | null {
    if (this.chatImage()?.kind !== "annotated") return null;
    return this.view.plugin.aiCalls.capabilitiesFor(this.view.plugin.treeModelChoice().model).imageInput
      ? null
      : t("ui.map_chat_image_unsupported");
  }
  setChatImage(id: string): void {
    if (this.view.chatImageId === id) return;
    this.view.chatImageId = id;
    this.syncChatImageOutline();
    for (const listener of [...this.chatImageListeners]) listener();
  }
  /** The outline of the canvas pictures follows the picture selection of the chat. The preview dots do not: they follow the plan. */
  syncChatImageOutline(): void {
    for (const [id, el] of this.view.canvasImageEls) el.toggleClass("is-selected", id === this.view.chatImageId);
  }
  clearChatImage(): void {
    if (this.view.chatImageId === null) return;
    this.view.chatImageId = null;
    this.syncChatImageOutline();
    for (const listener of [...this.chatImageListeners]) listener();
  }
  /** "AI changes to a picture: show me first" or "apply at once": the chat panel's switch, remembered in the settings. */
  chatImageMode(): MapChatImageMode {
    return normalizeMapChatImageMode(this.view.plugin.settings.mapChatImageMode);
  }
  /** The selected picture for the context, as the file is now. A picture that is gone from the map is simply not selected. */
  chatSelectedImage(
    imageId: string | undefined
  ): { selected: NonNullable<Parameters<typeof buildMapChatContext>[0]["selectedImage"]>; path: string } | null {
    const item = imageId ? (this.view.map?.canvasItems ?? []).find(entry => entry.id === imageId) : undefined;
    if (!item || (item.kind !== "image" && !isAnnotatedImage(item))) return null;
    const image = item as ImageItem | AnnotatedImageItem;
    if (!isAnnotatedImage(image))
      return { selected: { id: image.id, kind: "plain", imageAttached: false }, path: image.path };
    const rootId = this.view.map
      ? imageRoots(this.view.map.canvasItems ?? [], this.view.map.nodes).get(image.id)
      : undefined;
    return {
      selected: {
        id: image.id,
        kind: "annotated",
        note: image.note ?? "",
        ...(rootId ? { topicId: rootId } : {}),
        anchors: image.anchors.filter(isImage2dAnchor).map(anchor => ({
          id: anchor.id,
          x: anchor.at.x,
          y: anchor.at.y,
          ...(anchor.note ? { note: anchor.note } : {})
        })),
        relations: (image.relations ?? []).map(link => ({
          kind: link.kind,
          from: link.from,
          to: link.to,
          ...(link.description ? { description: link.description } : {})
        })),
        imageAttached: false,
        path: image.path
      },
      path: image.path
    };
  }
  /** The picture file as a data URL fitted to what the model's runtime accepts. Throws a sentence for the user when it cannot. */
  async readChatImage(path: string, model: string, signal: AbortSignal): Promise<string> {
    const limits = this.view.plugin.aiCalls.capabilitiesFor(model).imageInput;
    if (!limits) throw new Error(t("ui.map_chat_image_unsupported"));
    const file = this.view.app.vault.getAbstractFileByPath(path);
    if (!(file instanceof TFile)) throw new Error(t("ui.map_chat_image_unreadable"));
    let loaded: string;
    try {
      const data = await this.view.app.vault.readBinary(file);
      const mime = sniffImage(data);
      if (!mime) throw new Error("not an image");
      loaded = toDataUri(mime, data);
    } catch {
      throw new Error(t("ui.map_chat_image_unreadable"));
    }
    if (signal.aborted) throw new Error(t("ui.ai_task_cancelled"));
    return fitImageForInput(loaded, limits, signal);
  }
  settleChatImages(
    chat: MapChatPanel,
    block: MapChatImages,
    patch: Partial<Pick<MapChatImages, "state" | "reason" | "items" | "code">>
  ): void {
    chat.settleImages(block, patch);
    const record = this.view.chatRecordSession.images.get(block);
    record?.images(block);
    // The result line of the turn (progress, then the count) follows the blocks.
    record?.relines();
  }
  /** Every picture search the chat started stops; a result that still arrives is neither shown nor written. */
  abortChatImageSearches(): void {
    this.view.chatImageFinder.stopAll();
  }
  /** The chat remembers what it researched; a card researched again moves to the end, and a later failure does not undo a success. */
  /** The user asked for images: the researched topics whose note still has no image, named in one line (failed ones are in the batch box). */
  async chatNoImageLine(topics: ChatWorkTopic[]): Promise<MapChatLine | null> {
    const missing: string[] = [];
    for (const topic of topics) {
      if (topic.status !== "succeeded") continue;
      const path = this.view.map?.nodes.find(node => node.id === topic.id)?.path;
      const text = path ? await this.view.chatMapActions.chatFileText(path) : null;
      if (text !== null && !/!\[\[[^\]]+\]\]|!\[[^\]]*\]\([^)]+\)/.test(text)) missing.push(topic.title);
    }
    if (!missing.length) return null;
    return {
      status: "skipped",
      text: t("ui.map_chat_no_images_0_1", missing.length, missing.map(title => `「${title}」`).join(""))
    };
  }
  /**
   * find_images: the cards and the search words come from the chat; {@link ChatImageFinder} runs the searches and puts the
   * pictures in (the note and cover write stays here, see {@link chatPlaceImageNow}). The outcome is "done" once the searches
   * are set up; their blocks change later.
   */
  async chatFindImages(
    direction: string,
    targets: string[],
    batch: ChatImageBatch,
    /** A continuation round of the chat: it reads researched web text like a research conversation. */
    continuation: boolean
  ): Promise<ChatOutcome> {
    const map = this.view.map;
    const chat = this.view.chat;
    if (!map || !chat) return skipped("ui.map_chat_skip_map_changed");
    const wanted = targets;
    if (!wanted.length) return skipped("ui.map_chat_skip_images_one_card");
    const readsResearch = this.view.researchCtl.chatStartedResearch || this.view.chatReadsSources || continuation;
    const found = await this.view.chatImageFinder.find(map, chat, wanted, direction, readsResearch, batch);
    if ("skipped" in found) return skipped(found.skipped);
    if ("failed" in found) return { status: "failed", reason: found.failed };
    return { status: "done", images: found.blocks };
  }
  /**
   * place_image: searches like find_images, but the picture goes on the canvas as an annotated image. The outcome is "done" once the
   * search is set up; the image arrives later (see {@link chatCanvasImageWrite}), and `work.canvasImage` settles with its id.
   */
  async chatPlaceCanvasImage(
    direction: string,
    work?: ChatRoundWork,
    request: string = direction
  ): Promise<ChatOutcome> {
    const map = this.view.map;
    const chat = this.view.chat;
    if (!map || !chat) return skipped("ui.map_chat_skip_map_changed");
    const found = await this.view.chatImageFinder.findCanvas(
      map,
      chat,
      direction,
      newChatImageBatch(),
      work?.controller.signal,
      request
    );
    if ("skipped" in found) return skipped(found.skipped);
    if ("failed" in found) return { status: "failed", reason: found.failed };
    if (work) work.canvasImage = found.placed;
    return { status: "done", images: [found.block] };
  }
  /** One look at a downloaded picture by the model of the chat (see {@link ChatImagePorts.lookAtCanvasImage}); the data URL is built without Buffer. A provider error rejects. */
  async chatLookAtCanvasImage(look: {
    query: string;
    request: string;
    model: string;
    mime: string;
    data: ArrayBuffer;
    signal: AbortSignal;
  }): Promise<ImageLook> {
    const model = look.model;
    const limits = this.view.plugin.aiCalls.capabilitiesFor(model).imageInput;
    if (!limits) throw new Error(t("ui.map_chat_image_look_unsupported"));
    let imageDataUrl: string;
    try {
      imageDataUrl = await fitImageForInput(toDataUri(look.mime, look.data), limits, look.signal);
    } catch (error) {
      // One picture that cannot be decoded or shrunk is only unusable: the next candidate is tried. A Stop still aborts.
      if (!look.signal.aborted && error instanceof Error && error.message === t("ui.context_ai_image_unavailable"))
        return { unreadable: true };
      throw error;
    }
    return this.view.plugin.checkImageSuitability(
      {
        ...this.view.usageMapField(),
        query: look.query,
        request: look.request || look.query,
        imageDataUrl,
        model,
        reasoning: normalizeReasoningLevel(this.view.plugin.settings.cliReasoning)
      },
      { signal: look.signal }
    );
  }
  /** Why a canvas picture cannot be put on the map of `block` now, or null. */
  chatCanvasImageRefusal(block: MapChatImages): string | null {
    if (this.view.closed || !this.view.map || this.view.path !== block.mapPath || this.view.map.id !== block.mapId)
      return t("ui.map_chat_images_stale_map");
    return this.view.canEditCanvasItems() ? null : t("ui.map_chat_skip_unavailable");
  }
  /**
   * Writes the picture of a place_image: the attachment, the image and its conversion to an annotated image (with the note
   * "web picture: <words>") in one transaction inside one write, so one undo step takes it all back. The spot is free space beside the
   * topics (the viewport centre on an empty map); no topic moves. Checked again inside the write, where nothing else can change the map.
   */
  async chatCanvasImageWrite(
    block: MapChatImages,
    file: { name: string; data: ArrayBuffer },
    alive: () => boolean
  ): Promise<{ ok: true; id: string } | { ok: false; reason: string }> {
    const stale = (): string | null =>
      alive() ? this.chatCanvasImageRefusal(block) : t("ui.map_chat_images_stale_map");
    const first = stale();
    if (first) return { ok: false, reason: first };
    const outcome: { result: { ok: true; id: string } | { ok: false; reason: string } } = {
      result: { ok: false, reason: t("ui.map_chat_images_stale_map") }
    };
    try {
      await this.view.plugin.mutate(async () => {
        const again = stale();
        const map = this.view.map;
        if (again || !map) {
          outcome.result = { ok: false, reason: again ?? t("ui.map_chat_images_stale_map") };
          return;
        }
        const historyMark = this.view.history.mark();
        const natural = imageSize(file.data) ?? { width: 240, height: 160 },
          scale = Math.min(1, 320 / Math.max(natural.width, natural.height)),
          w = Math.max(IMAGE_MIN_SIZE, Math.round(natural.width * scale)),
          h = Math.max(IMAGE_MIN_SIZE, Math.round(natural.height * scale)),
          id = `img-${randomUUID().slice(0, 8)}`;
        const roots = this.view.rootsOf(map);
        const obstacles: RingRect[] = visibleNodes(map.nodes).map(node =>
          this.view.topicBox(node, DEFAULT_CARD_HEIGHT, map, roots)
        );
        for (const item of map.canvasItems ?? []) {
          if (item.kind !== "image" && item.kind !== "annotated-image") continue;
          const box = item as ImageItem | AnnotatedImageItem;
          obstacles.push({ x: box.x, y: box.y, w: box.w, h: box.h });
        }
        const spot = canvasImageSpot({ w, h }, obstacles, this.view.stagePoint(null) ?? { x: 0, y: 0 });
        const note = t("ui.canvas_image_web_note_0", block.query);
        const viewport = clone(map.viewport);
        try {
          const entry = await this.view
            .beginMapTransaction()
            .createAttachment("image", { ...file, sourcePath: this.view.path })
            .editMap(this.view.path, (target, _resolve, attachment) => {
              target.viewport = clone(viewport);
              const added = addImage(target.canvasItems ?? [], {
                id,
                path: attachment("image"),
                x: spot.x,
                y: spot.y,
                w,
                h
              });
              target.canvasItems = convertToAnnotatedImage(added, id, note);
            })
            .commit({ deferRebuild: true, label: t("ui.map_chat_canvas_image_undo_label") });
          // A step of its own: the reply's group or another job's collapse never takes it. Not into another map's history.
          if (
            !this.view.closed &&
            this.view.history.mark().epoch === historyMark.epoch &&
            this.view.path === block.mapPath
          ) {
            this.view.history.pushSolo(entry);
            this.view.updateHistoryButtons();
          }
          outcome.result = { ok: true, id };
        } catch (error) {
          outcome.result = { ok: false, reason: t("ui.map_chat_images_insert_failed_0", errorMessage(error)) };
        }
      });
    } catch (error) {
      return { ok: false, reason: t("ui.map_chat_images_insert_failed_0", errorMessage(error)) };
    }
    if (outcome.result.ok) await this.view.refreshAfterSavedChange();
    return outcome.result;
  }
  /** The thumbnail check of a search (a seam: it loads images, which only a real page can). */
  chatProbeImages(found: ImageCandidate[], signal: AbortSignal, minEdge?: number): Promise<ImageCandidate[]> {
    return loadableImages(found, signal, minEdge);
  }
  /** Whether a picture can go into the card of `block` now: the card, or the reason in words. */
  chatImageFence(block: MapChatImages): { reason: TranslationKey } | { node: MapNode } {
    if (this.view.closed || !this.view.map || this.view.path !== block.mapPath || this.view.map.id !== block.mapId)
      return { reason: "ui.map_chat_images_stale_map" };
    const node = this.view.map.nodes.find(candidate => candidate.id === block.nodeId);
    if (!node) return { reason: "ui.map_chat_images_stale_gone" };
    if (this.view.isMerging(node.id)) return { reason: "ui.map_chat_images_stale_merging" };
    if (this.view.plugin.topicRuns.isBusy(node.path) || this.view.plugin.topicRuns.hasTask(node.path))
      return { reason: "ui.map_chat_images_stale_running" };
    return { node };
  }
  /** Why no search may start for the card of `block` (map switched, AI lock, being merged, an AI task on it), or null. No AI call is spent. */
  async chatImagePreflight(block: MapChatImages): Promise<string | null> {
    const fence = this.chatImageFence(block);
    if ("reason" in fence) return t(fence.reason);
    const note = await this.view.plugin.repo.readNote(fence.node.path, this.view.map ?? undefined);
    return note.aiLocked ? t("ui.ai_locked_notice") : null;
  }
  async chatPlaceImageNow(
    block: MapChatImages,
    candidate: ImageCandidate,
    alive: () => boolean,
    cover: { name: string; data: ArrayBuffer } | null
  ): Promise<{ ok: true } | { ok: false; reason: string }> {
    type Result = { ok: true } | { ok: false; reason: string };
    const fence = (): { reason: TranslationKey } | { node: MapNode } =>
      alive() ? this.chatImageFence(block) : { reason: "ui.map_chat_images_stale_map" };
    const first = fence();
    if ("reason" in first) return { ok: false, reason: t(first.reason) };
    const outcome: { result: Result; coverWritten: boolean } = {
      result: { ok: false, reason: t("ui.map_chat_images_stale_map") },
      coverWritten: false
    };
    // The undo entries of this write are collected here, not in the history. Inside the mutate they are folded into one entry
    // and pushed as a step of its own (see below); nothing replaces or intercepts the real history's push.
    const collected = new History<Action>();
    const startMark = collected.mark();
    try {
      await this.view.plugin.mutate(async () => {
        // Taken inside the write queue: a clear() or a map switch after this point keeps the step out of the history.
        const historyMark = this.view.history.mark();
        try {
          const again = fence();
          if ("reason" in again) {
            outcome.result = { ok: false, reason: t(again.reason) };
            return;
          }
          // A failure is carried out as a result, not thrown: mutate() would show its own Notice for a throw, and this is the second.
          try {
            const note = await this.view.plugin.repo.readNote(again.node.path, this.view.map ?? undefined);
            // AI lock: the picture is not put into a locked card.
            if (note.aiLocked) {
              outcome.result = { ok: false, reason: t("ui.ai_locked_notice") };
              return;
            }
            const before = note.detail.replace(/\s+$/, "");
            // The title is a whitelist (see cleanImageTitle): nothing the search result says becomes Markdown the reader acts on.
            // An append: the old Detail stays, so an image it already has is not embedded again (its source link still is).
            const addition = dedupeImageEmbeds(
              imageMarkdown({
                ...candidate,
                title:
                  cleanImageTitle(candidate.title) || cleanImageTitle(block.nodeTitle) || t("ui.map_chat_image_alt")
              }),
              { seen: imageKeysIn(note.detail) }
            );
            await this.view.noteChange(
              again.node,
              { detail: before ? `${before}\n\n${addition}` : addition },
              entry => collected.push(entry),
              true
            );
            outcome.result = { ok: true };
          } catch (error) {
            outcome.result = { ok: false, reason: t("ui.map_chat_images_insert_failed_0", errorMessage(error)) };
            return;
          }
          // The picture is in the Detail now. A remote link never becomes a card cover (covers read local files only), so the
          // file is also saved beside the note; a failure here leaves the picture in the Detail as it is and says nothing more.
          if (cover) {
            const coverEntry = await this.view.chatApply.chatCoverWrite(block, cover, alive).catch(() => null);
            if (coverEntry) {
              collected.push(coverEntry);
              outcome.coverWritten = true;
            }
          }
        } finally {
          // Whatever was written reaches the history, also when a later step threw: the note and the cover are one step to undo,
          // and a solo one, so a reply's group or another job's collapse never takes it. Not into another map's history.
          collected.collapseSince(startMark, t("ui.map_chat_images_undo_label"));
          const entry = collected.undoEntry;
          const sameHistory =
            !this.view.closed &&
            this.view.history.mark().epoch === historyMark.epoch &&
            this.view.path === block.mapPath &&
            this.view.map?.id === block.mapId;
          if (entry && sameHistory) {
            this.view.history.pushSolo(entry);
            this.view.updateHistoryButtons();
          }
        }
      });
    } catch (error) {
      return { ok: false, reason: t("ui.map_chat_images_insert_failed_0", errorMessage(error)) };
    }
    if (outcome.coverWritten) await this.view.refreshAfterSavedChange();
    return outcome.result;
  }
  /** The bytes of a picked picture (a seam: it needs the network). */
  async chatFetchImage(url: string): Promise<ArrayBuffer> {
    return (await requestUrl({ url, method: "GET", throw: true })).arrayBuffer;
  }
}
