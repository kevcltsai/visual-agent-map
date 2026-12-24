import { randomUUID } from "node:crypto";
import { type App, parseYaml, requestUrl, TFile } from "obsidian";
import { errorMessage } from "../../core/error-message";
import { imageMarkdown, type ImageCandidate } from "../../core/image-candidates";
import { dedupeImageEmbeds, imageKeysIn } from "../../core/image-keys";
import { legacyAiCardText } from "../../core/legacy-ai-card";
import type { ImageLook } from "../../core/steps/image-suitability/step";
import { t, type TranslationKey } from "../../i18n";
import type VisualAgentMapPlugin from "../../main";
import { clone, type MapDocument, type MapNode, visibleNodes } from "../../map-model";
import { History } from "../../map-history";
import type { NotePatch } from "../../repository";
import { fitImageForInput } from "../../ui/fit-image-input";
import { loadableImages } from "../../ui/image-candidates";
import { appendImageEmbed, resolveCoverWithFrame, withCover } from "./card-cover";
import {
  addImage,
  type AnnotatedImageItem,
  convertToAnnotatedImage,
  IMAGE_MIN_SIZE,
  type ImageItem
} from "./canvas-items";
import { cleanImageTitle } from "./chat-image-finder";
import { canvasImageSpot, type Rect as RingRect } from "./image-ring";
import { imageSize } from "./image-input";
import type { MapChatImages } from "./map-chat";
import { toDataUri } from "./map-export";
import { mediaModelFor } from "./model-choices";
import type { Transaction } from "./map-transaction";
import type { Action, MapSession } from "./session/map-session";
import type { ModelChoice } from "../../ai/model-resolution";
import type { ReasoningLevel } from "../../ai/types";

type Written<T extends object = object> = ({ ok: true } & T) | { ok: false; reason: string };

/** What the chat's picture writes need from the view: the session, the vault, the write path and four canvas facts. */
export interface ChatImageWritesHost {
  readonly app: App;
  readonly plugin: Pick<
    VisualAgentMapPlugin,
    "aiCalls" | "checkImageSuitability" | "mutate" | "repo" | "settings" | "topicRuns"
  >;
  readonly session: MapSession;
  closed(): boolean;
  beginMapTransaction(): Transaction;
  /** A chat write to a card note: always with the AI-card refusal (checked on the bytes at the write). */
  changeNote(node: MapNode, patch: NotePatch, sink: (entry: Action) => void): Promise<unknown>;
  refreshAfterSavedChange(): Promise<void>;
  updateHistoryButtons(): void;
  isMerging(nodeId: string): boolean;
  usageMapField(): { usageMapPath?: string };
  /** The model and level the chat works on now. */
  modelChoice(): ModelChoice;
  canvas: {
    /** Pictures and drawings may be added to the canvas now. */
    canEditItems(): boolean;
    /** The free space a new picture avoids: every visible topic's box and every picture on the canvas. */
    obstacles(map: MapDocument): RingRect[];
    /** The canvas point at the middle of the view (null without a viewport). */
    centre(): { x: number; y: number } | null;
  };
}

/**
 * The writes behind the map chat's picture actions (find_images into a card, place_image onto the canvas, the card cover), the
 * ports ChatImageFinder calls. Moved out of view.ts (docs/architecture/map-session.md, step 4: chat); the map check, the
 * one-undo-step write frame and the picture-input check that view.ts repeated are written once here.
 */
export class ChatImageWrites {
  constructor(private readonly host: ChatImageWritesHost) {}

  /** The open map when it is still the one `block` was made on (and the view is open); null otherwise. */
  private mapOf(block: MapChatImages): MapDocument | null {
    const { session } = this.host,
      map = session.map;
    return !this.host.closed() && map && session.path === block.mapPath && map.id === block.mapId ? map : null;
  }
  private pictureLimits(model: string) {
    return this.host.plugin.aiCalls.capabilitiesFor(model).imageInput;
  }
  /**
   * Runs `write` in the write queue and puts what it pushed into the history as one undo step of its own (solo: a reply's group
   * or another job's collapse never takes it), also when `write` throws after pushing. Not into another map's history: a
   * clear(), a map switch or a closed view in the meantime keeps the step out.
   */
  private async soloStep(
    block: MapChatImages,
    label: string,
    write: (push: (entry: Action) => void) => Promise<void>
  ): Promise<void> {
    const { session } = this.host,
      collected = new History<Action>(),
      start = collected.mark();
    await this.host.plugin.mutate(async () => {
      // Taken inside the write queue: a clear() or a map switch after this point keeps the step out of the history.
      const historyMark = session.history.mark();
      try {
        await write(entry => collected.push(entry));
      } finally {
        collected.collapseSince(start, label);
        const entry = collected.undoEntry;
        if (entry && session.history.mark().epoch === historyMark.epoch && this.mapOf(block)) {
          session.history.pushSolo(entry);
          this.host.updateHistoryButtons();
        }
      }
    });
  }

  /** See ChatImagePorts.models: the look at a found picture runs on the chat's model. */
  models(): { search: string | null; look: string; lookReasoning: ReasoningLevel } {
    const { model, reasoning } = this.host.modelChoice();
    return {
      search: this.host.plugin.settings.webResearch === false ? null : mediaModelFor("image", { model }),
      look: model,
      lookReasoning: reasoning
    };
  }
  /** Why a canvas picture cannot be checked at all (the model cannot read pictures), or null. Told before the search: no call was made. */
  lookRefusal(model: string): string | null {
    return this.pictureLimits(model) ? null : t("ui.map_chat_image_look_unsupported");
  }
  /** One look at a downloaded picture by the model of the chat (see ChatImagePorts.lookAtCanvasImage). A provider error rejects. */
  async look(look: {
    query: string;
    request: string;
    model: string;
    reasoning: ReasoningLevel;
    mime: string;
    data: ArrayBuffer;
    signal: AbortSignal;
  }): Promise<ImageLook> {
    const limits = this.pictureLimits(look.model);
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
    const { plugin } = this.host;
    return plugin.checkImageSuitability(
      {
        ...this.host.usageMapField(),
        query: look.query,
        request: look.request || look.query,
        imageDataUrl,
        model: look.model,
        reasoning: look.reasoning
      },
      { signal: look.signal }
    );
  }
  /** Why a canvas picture cannot be put on the map of `block` now, or null. */
  canvasRefusal(block: MapChatImages): string | null {
    if (!this.mapOf(block)) return t("ui.map_chat_images_stale_map");
    return this.host.canvas.canEditItems() ? null : t("ui.map_chat_skip_unavailable");
  }
  /**
   * Writes the picture of a place_image: the attachment, the image and its conversion to an annotated image (with the note
   * "web picture: <words>") in one transaction, one undo step. The spot is free space beside the topics (the view centre on an
   * empty map); no topic moves. Checked again inside the write, where nothing else can change the map.
   */
  async writeCanvas(
    block: MapChatImages,
    file: { name: string; data: ArrayBuffer },
    alive: () => boolean
  ): Promise<Written<{ id: string }>> {
    const stale = (): string | null => (alive() ? this.canvasRefusal(block) : t("ui.map_chat_images_stale_map"));
    const first = stale();
    if (first) return { ok: false, reason: first };
    let result: Written<{ id: string }> = { ok: false, reason: t("ui.map_chat_images_stale_map") };
    try {
      await this.soloStep(block, t("ui.map_chat_canvas_image_undo_label"), async push => {
        const again = stale(),
          map = this.host.session.map;
        if (again || !map) {
          result = { ok: false, reason: again ?? t("ui.map_chat_images_stale_map") };
          return;
        }
        const natural = imageSize(file.data) ?? { width: 240, height: 160 },
          scale = Math.min(1, 320 / Math.max(natural.width, natural.height)),
          w = Math.max(IMAGE_MIN_SIZE, Math.round(natural.width * scale)),
          h = Math.max(IMAGE_MIN_SIZE, Math.round(natural.height * scale)),
          id = `img-${randomUUID().slice(0, 8)}`;
        const spot = canvasImageSpot(
          { w, h },
          this.host.canvas.obstacles(map),
          this.host.canvas.centre() ?? { x: 0, y: 0 }
        );
        const note = t("ui.canvas_image_web_note_0", block.query),
          viewport = clone(map.viewport),
          path = this.host.session.path;
        try {
          const entry = await this.host
            .beginMapTransaction()
            .createAttachment("image", { ...file, sourcePath: path })
            .editMap(path, (target, _resolve, attachment) => {
              target.viewport = clone(viewport);
              const added = addImage(target.canvasItems ?? [], {
                id,
                path: attachment("image"),
                x: spot.x,
                y: spot.y,
                w,
                h
              });
              // The search words are only a first draft of the note: the next round, which sees the picture, may rewrite it.
              target.canvasItems = convertToAnnotatedImage(added, id, note, true);
            })
            .commit({ deferRebuild: true, label: t("ui.map_chat_canvas_image_undo_label") });
          push(entry);
          result = { ok: true, id };
        } catch (error) {
          result = { ok: false, reason: t("ui.map_chat_images_insert_failed_0", errorMessage(error)) };
        }
      });
    } catch (error) {
      return { ok: false, reason: t("ui.map_chat_images_insert_failed_0", errorMessage(error)) };
    }
    if (result.ok) await this.host.refreshAfterSavedChange();
    return result;
  }
  /** The thumbnail check of a search (a seam: it loads images, which only a real page can). */
  probe(found: ImageCandidate[], signal: AbortSignal, minEdge?: number): Promise<ImageCandidate[]> {
    return loadableImages(found, signal, minEdge);
  }
  /** The image keys (see imageKey) of every picture in the Detail of this map's cards, as the view last read them. */
  keysOfMap(): Set<string> {
    const { session } = this.host,
      keys = new Set<string>();
    for (const node of session.map?.nodes ?? [])
      for (const key of imageKeysIn(session.notes.get(node.id)?.detail ?? "")) keys.add(key);
    return keys;
  }
  /** Whether a picture can go into the card of `block` now: the card, or the reason in words. */
  private fence(block: MapChatImages): { reason: TranslationKey } | { node: MapNode } {
    const map = this.mapOf(block);
    if (!map) return { reason: "ui.map_chat_images_stale_map" };
    const node = map.nodes.find(candidate => candidate.id === block.nodeId);
    if (!node) return { reason: "ui.map_chat_images_stale_gone" };
    if (this.host.isMerging(node.id)) return { reason: "ui.map_chat_images_stale_merging" };
    const runs = this.host.plugin.topicRuns;
    if (runs.isBusy(node.path) || runs.hasTask(node.path)) return { reason: "ui.map_chat_images_stale_running" };
    return { node };
  }
  /** Why no search may start for the card of `block` (map switched, AI lock, being merged, an AI task on it), or null. No AI call is spent. */
  async preflight(block: MapChatImages): Promise<string | null> {
    const fence = this.fence(block);
    if ("reason" in fence) return t(fence.reason);
    const note = await this.host.plugin.repo.readNote(fence.node.path, this.host.session.map ?? undefined);
    return note.aiLocked ? t("ui.ai_locked_notice") : null;
  }
  /** Puts the picked picture into the card's Detail (and, when wanted, the downloaded file as its cover) as one undo step. */
  async placeNow(
    block: MapChatImages,
    candidate: ImageCandidate,
    alive: () => boolean,
    cover: { name: string; data: ArrayBuffer } | null
  ): Promise<Written> {
    const fence = (): { reason: TranslationKey } | { node: MapNode } =>
      alive() ? this.fence(block) : { reason: "ui.map_chat_images_stale_map" };
    const first = fence();
    if ("reason" in first) return { ok: false, reason: t(first.reason) };
    let result: Written = { ok: false, reason: t("ui.map_chat_images_stale_map") },
      coverWritten = false;
    try {
      await this.soloStep(block, t("ui.map_chat_images_undo_label"), async push => {
        const again = fence();
        if ("reason" in again) {
          result = { ok: false, reason: t(again.reason) };
          return;
        }
        // A failure is carried out as a result, not thrown: mutate() would show its own Notice for a throw, and this is the second.
        try {
          const note = await this.host.plugin.repo.readNote(again.node.path, this.host.session.map ?? undefined);
          // AI lock: the picture is not put into a locked card.
          if (note.aiLocked) {
            result = { ok: false, reason: t("ui.ai_locked_notice") };
            return;
          }
          const before = note.detail.replace(/\s+$/, "");
          // The title is a whitelist (see cleanImageTitle): nothing the search result says becomes Markdown the reader acts on.
          // An append: the old Detail stays, so an image it already has is not embedded again (its source link still is).
          const addition = dedupeImageEmbeds(
            imageMarkdown({
              ...candidate,
              title: cleanImageTitle(candidate.title) || cleanImageTitle(block.nodeTitle) || t("ui.map_chat_image_alt")
            }),
            { seen: imageKeysIn(note.detail) }
          );
          await this.host.changeNote(again.node, { detail: before ? `${before}\n\n${addition}` : addition }, push);
          result = { ok: true };
        } catch (error) {
          result = { ok: false, reason: t("ui.map_chat_images_insert_failed_0", errorMessage(error)) };
          return;
        }
        // The picture is in the Detail now. A remote link never becomes a card cover (covers read local files only), so the
        // file is also saved beside the note; a failure here leaves the picture in the Detail as it is and says nothing more.
        if (cover) {
          const coverEntry = await this.coverWrite(block, cover, alive).catch(() => null);
          if (coverEntry) {
            push(coverEntry);
            coverWritten = true;
          }
        }
      });
    } catch (error) {
      return { ok: false, reason: t("ui.map_chat_images_insert_failed_0", errorMessage(error)) };
    }
    if (coverWritten) await this.host.refreshAfterSavedChange();
    return result;
  }
  /** The bytes of a picked picture (a seam: it needs the network). */
  async fetchImage(url: string): Promise<ArrayBuffer> {
    return (await requestUrl({ url, method: "GET", throw: true })).arrayBuffer;
  }
  /** The card of `block` when it may take a cover picture now (same map, not merging), else null. */
  coverTarget(block: MapChatImages): MapNode | null {
    const node = this.mapOf(block)?.nodes.find(item => item.id === block.nodeId);
    // Not cardAcceptsImages: that is the drop/panel UI check and is false in multi-select mode, the way to pick several cards.
    return node && !this.host.isMerging(node.id) ? node : null;
  }
  /** A cover set by hand (or `topic-cover: none`, or a link that does not resolve now) is the owner's and stays. */
  hasNoCover(node: MapNode): boolean {
    const { app } = this.host,
      file = app.vault.getAbstractFileByPath(node.path);
    if (!(file instanceof TFile)) return false;
    const cache = app.metadataCache.getFileCache(file);
    const declared: unknown = cache?.frontmatter?.["topic-cover"];
    if (declared !== undefined && declared !== null) return false;
    return resolveCoverWithFrame(cache, link => app.metadataCache.getFirstLinkpathDest(link, node.path)) === null;
  }
  /**
   * Makes the downloaded picture the card's cover: stored beside the note, embedded in `## User Notes` and set as `topic-cover`
   * (one transaction). Runs inside the write of the picture; the card is checked again here, its AI lock too.
   */
  async coverWrite(
    block: MapChatImages,
    cover: { name: string; data: ArrayBuffer },
    alive: () => boolean
  ): Promise<Action | null> {
    const { app, session } = this.host,
      node = this.coverTarget(block),
      map = session.map;
    if (!node || !map || !alive() || !this.hasNoCover(node)) return null;
    // AI lock: a locked card gets no new file either.
    if ((await this.host.plugin.repo.readNote(node.path, map)).aiLocked) return null;
    // A legacy AI card gets no embed: checked on the bytes first, and again inside the write below.
    const target = app.vault.getAbstractFileByPath(node.path);
    if (!(target instanceof TFile) || legacyAiCardText(await app.vault.read(target), parseYaml)) return null;
    // The map on screen now (a re-read during the awaits above replaces the object): its viewport is the one kept.
    const current = session.map;
    if (!current) return null;
    const viewport = clone(current.viewport);
    // The caller folds it with the note's entry and pushes the one step.
    return this.host
      .beginMapTransaction()
      .createAttachment("image", { name: cover.name, data: cover.data, sourcePath: node.path })
      .rewriteNote(node.path, async (path, attachment, scoped) => {
        const note = app.vault.getAbstractFileByPath(path);
        if (!(note instanceof TFile)) throw new Error(path);
        const link = attachment("image");
        await scoped.app.vault.process(note, content => {
          if (legacyAiCardText(content, parseYaml)) throw new Error(t("ui.ai_locked_notice"));
          return withCover(appendImageEmbed(content, link), link);
        });
      })
      .editMap(session.path, edited => {
        edited.viewport = clone(viewport);
      })
      .commit({ deferRebuild: true, label: t("ui.topic_cover") });
  }
}

/** The canvas boxes a new picture keeps clear of: every visible topic (at its painted size) and every picture. */
export function pictureObstacles(map: MapDocument, topicBox: (node: MapNode) => RingRect): RingRect[] {
  const boxes = visibleNodes(map.nodes).map(topicBox);
  for (const item of map.canvasItems ?? []) {
    if (item.kind !== "image" && item.kind !== "annotated-image") continue;
    const box = item as ImageItem | AnnotatedImageItem;
    boxes.push({ x: box.x, y: box.y, w: box.w, h: box.h });
  }
  return boxes;
}
