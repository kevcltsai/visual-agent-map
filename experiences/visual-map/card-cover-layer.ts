import { SUMMARY_MANUAL } from "../../core/detail-ai-hash";
import { type App, TFile } from "obsidian";
import { t } from "../../i18n";
import type VisualAgentMapPlugin from "../../main";
import { clampCardWidth, CARD_WIDTH } from "../../map-graph";
import { clone, type MapDocument, type MapNode } from "../../map-model";
import {
  COVER_POSITION_KEY,
  declaredCoverMissing,
  missingImageEmbeds,
  parseCoverPosition,
  resolveCoverWithFrame,
  withCoverOff,
  withCoverLook,
  withCoverOn,
  type CoverFrame,
  type CoverLook,
  type CoverPosition
} from "./card-cover";
import { type Note, type NotePatch } from "../../repository";
import { type CardTaskContext } from "./card-task-context";
import { type TopicKind } from "../../note-values";
import { frameToWrite } from "./cover-frame-editor";
import { titleProblemText } from "../../ui/modals/title-check";
import { arrangeCover, coverFrameRatio, placeCoverFrame, sizeCoverBox } from "./cover-layout";
import { type MapCanvas } from "./map-canvas";
import { type MapLayout } from "./map-layout";
import { type TransactionEntry } from "./map-transaction";
import { type MapWrite } from "./map-write";
import { type MapSession } from "./session/map-session";
/** The cover frame and image drawn on each card, so a redraw can remove them without searching the card. */
const cardCovers = new WeakMap<HTMLElement, { frame: HTMLElement; img: HTMLImageElement; position: CoverPosition }>();
/** A card's "picture not found" placeholder (a declared cover that is missing, or a picture that failed to load). */
const missingCovers = new WeakMap<HTMLElement, HTMLElement>();
/** The dashed placeholder with the same height as a cover frame; the file name says what is missing. Nothing is written. */
function missingCoverFrame(path: string): HTMLElement {
  const name = path.split("/").pop() || path;
  const frame = createDiv({ cls: "vam-card-cover is-missing", text: t("ui.card_cover_missing_0", name) });
  frame.setAttr("title", path);
  return frame;
}
/** Picture shapes (width over height) already seen, by image path, so a redraw sizes the frame at once and nothing jumps. */
const coverShapes = new Map<string, number>();

/** What drawing and switching the card covers needs from the map view. */
export interface CardCoverLayerHost {
  session(): MapSession;
  plugin: VisualAgentMapPlugin;
  app(): App;
  cardContext(): CardTaskContext;
  mapWrite(): MapWrite;
  mapLayout(): MapLayout;
  markersEditable(node: MapNode): boolean;
  closed(): boolean;
  button(parent: HTMLElement, text: string, action: () => void): HTMLButtonElement;
  enqueue(work: () => Promise<void>): void;
  fitKindShape(card: HTMLElement, kind: TopicKind): void;
  drawEdges(): void;
  mapCanvas(): MapCanvas;
  settleCardHeights(sized: readonly HTMLElement[], opened: ReadonlyMap<string, HTMLElement>): void;
  updateHistoryButtons(): void;
}

/** The cover pictures on the map's cards: drawing, lazy loading and the panel switch. */
export class CardCoverLayer {
  /** Lazy-loads card cover images; owned by this view, disconnected on every redraw and on close. */
  private coverObserver: IntersectionObserver | null = null;
  private coverGeneration = 0;
  private coverPending = new WeakSet<HTMLImageElement>();
  /** Cards whose cover picture had not arrived when the map was first looked at (see afterCoverSized). */
  private openingCovers = new Set<string>();
  /**
   * Cover pictures that finished loading, by source (one per card that shows it): a redraw moves them into the new cards
   * instead of loading them again.
   */
  private loadedCovers?: Map<string, Set<HTMLImageElement>>;
  /** The map whose pictures `loadedCovers` holds. */
  private loadedCoversMap?: string;
  /** Cards whose picture arrived since the last frame (true: part of the map's first look); null when no frame is waiting. */
  private sizedCovers: { mapId: string; cards: Map<string, boolean> } | null = null;
  /** Pictures a caller loads itself (takeUnsized) and waits for: the room they need is asked for as they load, not a frame later. */
  private takenCovers = new WeakSet<HTMLImageElement>();
  constructor(private readonly host: CardCoverLayerHost) {}
  private get map(): MapDocument | null {
    return this.host.session().map;
  }
  private get path(): string {
    return this.host.session().path;
  }
  private get app(): App {
    return this.host.app();
  }
  private get plugin(): VisualAgentMapPlugin {
    return this.host.plugin;
  }
  private get mapWrite(): MapWrite {
    return this.host.mapWrite();
  }
  private get mapLayout(): MapLayout {
    return this.host.mapLayout();
  }
  private get cardContext(): CardTaskContext {
    return this.host.cardContext();
  }
  /** True when the topic note's frontmatter has `topic-cover: none` (read from the metadata cache only). */
  topicCoverOff(node: MapNode): boolean {
    const file = this.app.vault.getAbstractFileByPath(node.path);
    const value: unknown =
      file instanceof TFile ? this.app.metadataCache.getFileCache(file)?.frontmatter?.["topic-cover"] : null;
    return typeof value === "string" && value.trim().toLowerCase() === "none";
  }
  /**
   * Turns a topic's card cover off (`topic-cover: none`) or back on (the key is removed) in one undoable step: the note
   * rewrite and Map.md (viewport only). Undo writes the old note text back, so the frontmatter is identical to before.
   */
  async changeTopicCover(node: MapNode): Promise<TransactionEntry | null> {
    if (!this.map || !this.host.markersEditable(node)) return null;
    const off = this.topicCoverOff(node);
    const viewport = clone(this.map.viewport);
    const entry = await this.mapWrite
      .beginMapTransaction()
      .rewriteNote(node.path, async (path, _attachment, scoped) => {
        const file = this.app.vault.getAbstractFileByPath(path);
        if (!(file instanceof TFile)) throw new Error(path);
        await scoped.app.vault.process(file, content => (off ? withCoverOn(content) : withCoverOff(content)));
      })
      .editMap(this.path, map => {
        map.viewport = clone(viewport);
      })
      .commit({ deferRebuild: true, label: t("ui.topic_cover") });
    this.host.session().history.push(entry);
    await this.mapWrite.refreshAfterSavedChange();
    return entry;
  }
  /**
   * Writes (or, with null or a whole-picture frame, removes) `topic-cover-frame`, and with `look` the picture size, in one
   * undoable step, the same way changeTopicCover writes. With `width`, the card width goes into Map.md in that same step. The picture file is never touched; undo writes the old note
   * text back.
   */
  async changeTopicCoverFrame(
    node: MapNode,
    frame: CoverFrame | null,
    look: Omit<CoverLook, "frame"> = {},
    width?: number,
    text: Pick<NotePatch, "title" | "summary"> = {}
  ): Promise<TransactionEntry | null> {
    if (!this.map || !this.host.markersEditable(node)) return null;
    const write: CoverLook = { ...look, frame: frameToWrite(frame) };
    const viewport = clone(this.map.viewport);
    const entry = await this.mapWrite
      .beginMapTransaction()
      .rewriteNote(node.path, async (path, _attachment, scoped) => {
        const file = this.app.vault.getAbstractFileByPath(path);
        if (!(file instanceof TFile)) throw new Error(path);
        await scoped.app.vault.process(file, content => withCoverLook(content, write));
        if (Object.keys(text).length) {
          const current = await scoped.readNote(path, this.map ?? undefined);
          if (Object.keys(text).some(key => current[key as "title" | "summary"] !== text[key as "title" | "summary"])) {
            const typed = text.summary !== undefined && text.summary !== current.summary;
            await scoped.updateNote(path, {
              ...text,
              ...(typed ? { summaryTextHash: text.summary ? SUMMARY_MANUAL : "" } : {})
            });
            this.plugin.topicRuns.stopTask(path);
          }
        }
      })
      .editMap(this.path, map => {
        map.viewport = clone(viewport);
        // The card width is the map's own setting (as dragging the card edge): written in this same step, one undo.
        const target = width === undefined ? undefined : map.nodes.find(item => item.id === node.id);
        if (target && width !== undefined) {
          if (width === CARD_WIDTH) delete target.width;
          else target.width = clampCardWidth(width);
        }
      })
      .commit({ deferRebuild: true, label: t("ui.topic_cover_frame_title") });
    this.host.session().history.push(entry);
    await this.mapWrite.refreshAfterSavedChange();
    return entry;
  }
  /**
   * Apply of the "Edit card" dialog: the cover/size/position/width write, then a changed title or summary through
   * noteChange (the same path as the map's rename and a summary write: validation, preview follow, undo bookkeeping).
   * Everything pushed is folded into ONE undo step.
   */
  async applyCardEdit(
    node: MapNode,
    frame: CoverFrame | null,
    look: Omit<CoverLook, "frame">,
    width: number | undefined,
    text: { title?: string; summary?: string }
  ): Promise<void> {
    const patch: Pick<NotePatch, "title" | "summary"> = {};
    // An empty title is never written (the dialog refuses it too); the old title stays.
    if (text.title?.trim() && !titleProblemText(text.title)) patch.title = text.title.trim();
    if (text.summary !== undefined) patch.summary = text.summary;
    // Both changes belong to the same transaction and share its exact write journal.
    await this.changeTopicCoverFrame(node, frame, look, width, patch);
    this.host.updateHistoryButtons();
  }
  /** The topic's cover picture (resource path) and its valid frame; null when it has no picture or the cover is off. */
  coverPictureOf(
    node: MapNode
  ): { src: string; path: string; frame: CoverFrame | null; size: number; position: CoverPosition } | null {
    try {
      const file = this.app.vault.getAbstractFileByPath(node.path);
      if (!(file instanceof TFile)) return null;
      const cover = resolveCoverWithFrame(this.app.metadataCache.getFileCache(file), link =>
        this.app.metadataCache.getFirstLinkpathDest(link, node.path)
      );
      if (!cover || !("path" in cover)) return null;
      const image = this.app.vault.getAbstractFileByPath(cover.path);
      const src = image instanceof TFile ? this.app.vault.getResourcePath?.(image) : undefined;
      return src ? { src, path: cover.path, frame: cover.frame, size: cover.size, position: cover.position } : null;
    } catch {
      return null;
    }
  }
  /**
   * How many pictures the card's note names that the vault no longer has and that a share would leave out in silence: the cover, and
   * the ones in its preview. Those in the Detail are counted when the Detail renders; the Prompt never travels.
   */
  lostPictures(node: MapNode, note: Pick<Note, "detail" | "prompt"> | undefined): number {
    try {
      const file = this.app.vault.getAbstractFileByPath(node.path);
      if (!(file instanceof TFile)) return 0;
      const cache = this.app.metadataCache.getFileCache(file);
      const resolve = (link: string): TFile | null => this.app.metadataCache.getFirstLinkpathDest(link, node.path);
      const declared = this.coverPictureOf(node) ? null : declaredCoverMissing(cache, resolve);
      const lost = new Set(declared ? [declared] : []);
      // A Markdown image writes its path encoded, the cache gives it decoded.
      const raw = `${note?.detail ?? ""}\n${note?.prompt ?? ""}`;
      const decoded = raw.replace(/(?:%[0-9a-f]{2})+/gi, run => {
        try {
          return decodeURIComponent(run);
        } catch {
          return run;
        }
      });
      for (const link of missingImageEmbeds(cache, resolve))
        if (!raw.includes(link) && !decoded.includes(link)) lost.add(link);
      return lost.size;
    } catch {
      return 0;
    }
  }
  /** The card cover switch of the topic panel: one `aria-pressed` button, pressed while the cover is turned off. */
  renderCoverSection(panel: HTMLElement, node: MapNode): void {
    if (!this.host.markersEditable(node)) return;
    const section = panel.createDiv("vam-inspector-section vam-cover-section");
    section.createEl("strong", {
      text: t("ui.card_settings_cover"),
      cls: "vam-topic-tree-heading vam-section-heading"
    });
    const group = section.createDiv("vam-topic-markers vam-choice-group");
    group.setAttr("role", "group");
    group.setAttr("aria-label", t("ui.card_settings_cover"));
    // The metadata cache may lag behind the write, so the state after a click is tracked here.
    let off = this.topicCoverOff(node);
    const paint = (focus = false): void => {
      group.empty();
      const choice = this.host.button(group, t("ui.topic_cover_off"), () => {
        this.host.enqueue(async () => {
          if (await this.changeTopicCover(node)) off = !off;
          paint(true);
        });
      });
      choice.setAttr("aria-pressed", String(off));
      if (off) choice.addClass("is-pressed");
      if (focus) choice.focus();
    };
    paint();
  }
  /**
   * A cover changed the card's height: refit its shape and clip state. The lines that end on it and the room it needs follow
   * before the next paint, once for all the pictures of the frame.
   */
  afterCoverSized(card: HTMLElement): void {
    const id = card.dataset?.nodeId;
    if (!id || !this.map) return;
    this.host.fitKindShape(card, this.cardContext.topicKindOf(id));
    // A picture that was still on its way at the map's first look is part of opening: its height is recorded, nothing moves.
    const first = !!this.openingCovers?.delete(id) && this.mapLayout.heightsSeenMap === this.map.id;
    const opening = first && !this.mapLayout.relaid;
    if (opening) this.mapLayout.heightsSeen.set(id, card.offsetHeight);
    const mapId = this.map.id;
    if (!this.sizedCovers) window.requestAnimationFrame(() => this.settleSizedCovers());
    const waiting =
      this.sizedCovers && this.sizedCovers.mapId === mapId ? this.sizedCovers.cards : new Map<string, boolean>();
    this.sizedCovers = { mapId, cards: waiting.set(id, opening || !!waiting.get(id)) };
    const img = cardCovers.get(card)?.img;
    if (img && this.takenCovers.has(img)) this.settleSizedCovers();
  }
  private settleSizedCovers(): void {
    const sized = this.sizedCovers;
    this.sizedCovers = null;
    if (!sized || this.host.closed() || this.map?.id !== sized.mapId) return;
    this.host.drawEdges();
    const cards: HTMLElement[] = [],
      opened = new Map<string, HTMLElement>();
    for (const [id, opening] of sized.cards) {
      // A repaint since then drew the card again.
      const card = this.host.mapCanvas().cardEls?.get(id);
      if (!card) continue;
      cards.push(card);
      if (opening) opened.set(id, card);
    }
    this.host.settleCardHeights(cards, opened);
  }
  /** Stops lazy loading for every cover; the next paint makes a fresh observer. */
  releaseCovers(): void {
    // The loaded pictures are kept for the repaints of their own map only.
    if (this.host.closed() || this.loadedCoversMap !== this.map?.id) this.loadedCovers = undefined;
    this.loadedCoversMap = this.map?.id;
    this.coverGeneration++;
    this.coverObserver?.disconnect();
    this.coverObserver = null;
    this.coverPending = new WeakSet();
  }
  releaseCardCover(card: HTMLElement): void {
    const cover = cardCovers.get(card);
    if (!cover) return;
    this.coverPending.delete(cover.img);
    this.coverObserver?.unobserve(cover.img);
    cardCovers.delete(card);
  }
  /**
   * Puts a fixed-height cover frame before the card's title when the note's metadata names a local image (frontmatter
   * `topic-cover`, else the first embed). Reads only the metadata cache, never the network or the note body. A missing,
   * remote or unreadable cover adds nothing. The image gets its `src` when the frame scrolls into view. Safe to call again.
   */
  paintCover(card: HTMLElement, notePath: string): void {
    const old = cardCovers.get(card);
    if (old) {
      this.releaseCardCover(card);
      old.frame.remove();
    }
    missingCovers.get(card)?.remove();
    missingCovers.delete(card);
    const placed = this.paintCoverFrame(card, notePath);
    // Every way out puts the card back in order: no cover undoes a side layout, a cover goes where its position says.
    arrangeCover(card, placed?.frame ?? null, placed?.position ?? "top");
  }
  private paintCoverFrame(card: HTMLElement, notePath: string): { frame: HTMLElement; position: CoverPosition } | null {
    let source: string | undefined;
    let imagePath = "";
    let mask: CoverFrame | null = null;
    let size = 1;
    let position: CoverPosition = "top";
    try {
      const file = this.app.vault.getAbstractFileByPath(notePath);
      if (!(file instanceof TFile)) return null;
      const cache = this.app.metadataCache.getFileCache(file);
      const resolve = (link: string) => this.app.metadataCache.getFirstLinkpathDest(link, notePath);
      // A declared cover whose file is gone keeps its place as a placeholder, so the card does not jump or hide the problem.
      const missing = declaredCoverMissing(cache, resolve);
      if (missing) {
        const frame = missingCoverFrame(missing);
        missingCovers.set(card, frame);
        return { frame, position: parseCoverPosition(cache?.frontmatter?.[COVER_POSITION_KEY]) };
      }
      const cover = resolveCoverWithFrame(cache, resolve);
      if (!cover || !("path" in cover)) return null;
      const image = this.app.vault.getAbstractFileByPath(cover.path);
      source = image instanceof TFile ? this.app.vault.getResourcePath?.(image) : undefined;
      imagePath = cover.path;
      mask = cover.frame;
      size = cover.size;
      position = cover.position;
    } catch {
      return null;
    }
    if (!source) return null;
    const frame = createDiv({ cls: "vam-card-cover" });
    // A frame (mask) puts the picture inside a window that shows only the framed region; the file itself is never changed.
    const windowEl = mask ? frame.createDiv({ cls: "vam-card-cover-window" }) : null;
    if (mask) frame.addClass("is-framed");
    // The picture size (k) makes the whole box narrower; the mask is the same region of the picture at any size.
    sizeCoverBox(frame, size, position === "left" || position === "right");
    const known = coverShapes.get(imagePath);
    // A redraw (a runner write, a progress step) would rebuild a picture already on screen and blank it while it loads lazily
    // again: the decoded picture of the card that just left the page moves into the new frame instead.
    const loaded = [...(this.loadedCovers?.get(source) ?? [])].find(item => !item.isConnected);
    if (loaded) {
      (windowEl ?? frame).appendChild(loaded);
      if (known) placeCoverFrame({ frame, window: windowEl, img: loaded }, known, mask);
      cardCovers.set(card, { frame, img: loaded, position });
      return { frame, position };
    }
    const img = (windowEl ?? frame).createEl("img", {
      attr: { alt: "", "data-src": source, loading: "lazy", decoding: "async", draggable: "false" }
    });
    const parts = { frame, window: windowEl, img };
    // Until the picture's shape is known the frame keeps its 96 px placeholder (CSS); a known shape sizes it at once.
    if (known) placeCoverFrame(parts, known, mask);
    const generation = this.coverGeneration;
    const current = (): boolean =>
      !this.host.closed() && generation === this.coverGeneration && cardCovers.get(card)?.img === img;
    // A file that cannot be decoded turns into the "picture not found" placeholder in the same place.
    img.addEventListener("error", () => {
      if (!current()) return;
      this.releaseCardCover(card);
      frame.remove();
      const placeholder = missingCoverFrame(imagePath);
      missingCovers.set(card, placeholder);
      arrangeCover(card, placeholder, position);
    });
    // The real shape arrives with the picture: size the frame once, then lay the card out and redraw the lines once.
    img.addEventListener("load", () => {
      if (!current()) return;
      const loadedCovers = (this.loadedCovers ??= new Map<string, Set<HTMLImageElement>>());
      loadedCovers.set(source, (loadedCovers.get(source) ?? new Set()).add(img));
      const shape = coverFrameRatio(img.naturalWidth, img.naturalHeight) && img.naturalWidth / img.naturalHeight;
      if (!shape || frame.hasClass("is-sized")) return;
      coverShapes.set(imagePath, shape);
      placeCoverFrame(parts, shape, mask);
      this.afterCoverSized(card);
    });
    cardCovers.set(card, { frame, img, position });
    if (typeof IntersectionObserver !== "function") {
      img.setAttr("src", source);
      return { frame, position };
    }
    this.coverObserver ??= new IntersectionObserver(entries => {
      if (this.host.closed() || generation !== this.coverGeneration) return;
      for (const entry of entries) {
        if (!entry.isIntersecting) continue;
        const target = entry.target as HTMLImageElement;
        if (!this.coverPending.delete(target)) continue;
        const real = target.getAttribute("data-src");
        if (real) target.setAttr("src", real);
        this.coverObserver?.unobserve(target);
      }
    });
    this.coverPending.add(img);
    this.coverObserver.observe(img);
    return { frame, position };
  }
  /** Puts the card's cover where its position says (after the card is built, or after its text changed). */
  arrangeCardCover(card: HTMLElement): void {
    const cover = cardCovers.get(card);
    arrangeCover(card, cover?.frame ?? null, cover?.position ?? "top");
  }
  /** The picture's width/height ratio once a card has loaded it. */
  shapeOf(path: string): number | undefined {
    return coverShapes.get(path);
  }
  /** At the map's first look: the cards whose cover picture has not arrived yet (see afterCoverSized). */
  recordOpeningCovers(cards: Map<string, HTMLElement>): void {
    this.openingCovers = new Set();
    for (const [id, card] of cards)
      if (cardCovers.get(card) && !cardCovers.get(card)!.frame.hasClass("is-sized")) this.openingCovers.add(id);
  }
  /** True when the card has a cover that has no size yet (still a placeholder). */
  unsized(card: HTMLElement): boolean {
    const cover = cardCovers.get(card);
    return !!cover && !cover.frame.hasClass("is-sized");
  }
  /** Loads these cards' pictures without waiting until they are scrolled to; their size arrives as for every other picture. */
  loadNow(cards: readonly HTMLElement[]): void {
    for (const card of cards) {
      const img = cardCovers.get(card)?.img;
      const source = img?.getAttribute("data-src");
      if (!img || !source || !this.coverPending.delete(img)) continue;
      this.coverObserver?.unobserve(img);
      img.setAttr("loading", "eager");
      img.setAttr("src", source);
    }
  }
  /** Takes the card's picture from lazy loading so the caller can load it now; null when there is nothing to wait for. */
  takeUnsized(card: HTMLElement): HTMLImageElement | null {
    this.settleSizedCovers();
    const cover = cardCovers.get(card);
    if (!cover || cover.frame.classList.contains("is-sized")) return null;
    const img = cover.img;
    this.coverPending.delete(img);
    this.coverObserver?.unobserve(img);
    this.takenCovers.add(img);
    return img;
  }
}
