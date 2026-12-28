import { unsourcedOnCard } from "./card-marks";
import { summaryLead } from "../../core/deep-summary";
import { type App, Notice, TFile } from "obsidian";
import { t } from "../../i18n";
import type VisualAgentMapPlugin from "../../main";
import { supersededAimNodeIds, type MapDocument, type MapNode } from "../../map-model";
import { attachmentPath } from "./attachment-store";
import { type CardCoverLayer } from "./card-cover-layer";
import { BOUNDARY_PAD } from "./summaries";
import { boundaryBounds } from "./canvas-items";
import { referenceTitle, resolveKnowledgeRefs, visibleKnowledgeRefs } from "./knowledge-refs";
import { ringMemberIds } from "../../map-layout-text";
import { isPlaceholder, type Note } from "../../repository";
import { resolveCoverWithFrame, type CoverFrame, type CoverPosition } from "./card-cover";
import { browserPngEnv, svgToPngBlob, type MapScene } from "./map-export";
import { collectExportScene, exportMap, type MapExportPorts } from "./map-export-run";
import { boxOf, type MapCanvas } from "./map-canvas";
import { type MapLayout } from "./map-layout";
import { hasPicture, previewCoverOf } from "./hover-card";
import { type PreviewCover } from "../sharing/share-preview";
import { type MapQueue } from "./map-queue";
import { NoteExport } from "../note-export/control";
import type { LevelsShown } from "../sharing/share-levels";
import type { LevelView } from "./levels/level-view";
import type { ShareCanvas } from "../sharing/share-format";
import { readToneTexts, type MapTones } from "./plain-texts";
import { type PlainView } from "./plain-view";
import { type NoteLoading } from "./note-loading";
import { exportMapWithNotice } from "./outline-exchange-io";
import { type OutlineImportRun } from "./outline-import-run";
import { type MapSession } from "./session/map-session";
import { type Summaries } from "./summaries";
import { type UiParts } from "./ui-parts";
import { cardVault } from "../../core/card-vault";

function withoutAimFields(node: MapNode): MapNode {
  const copy = { ...node };
  delete copy.aimKind;
  delete copy.aimQuestion;
  delete copy.aimConvergesFromNodeIds;
  delete copy.aimDismissedQuestionRequestIds;
  return copy;
}

/** This device's last Share destination for Markdown, PNG and SVG (Obsidian local storage, per vault). */
const EXPORT_TARGET_SLOT = "vam-export-target";

/** What exporting and sharing the open map needs from the map view. */
export interface MapExportHost {
  session(): MapSession;
  plugin(): VisualAgentMapPlugin;
  app(): App;
  uiParts(): UiParts;
  mapCanvas(): MapCanvas;
  mapLayout(): MapLayout;
  summaries(): Summaries;
  mapQueue(): MapQueue;
  outlineImportRun(): OutlineImportRun;
  cardCoverLayer(): CardCoverLayer;
  contentEl(): HTMLElement;
  noteLoading(): NoteLoading;
  openShare(): Promise<void>;
  plainView(): Pick<PlainView, "onOriginal" | "shownNow">;
  levels(): Pick<LevelView, "keptViewport" | "shownNow">;
}

/** Export of the open map (Markdown, PNG, SVG, OPML, FreeMind) and the snapshot the share dialog reads. */
export class MapExport {
  private shareRefTitles = new Map<string, string | null>();
  private toneTexts: MapTones["texts"] = new Map();

  constructor(private readonly host: MapExportHost) {}
  private get session(): MapSession {
    return this.host.session();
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
  private get plugin(): VisualAgentMapPlugin {
    return this.host.plugin();
  }
  private get app(): App {
    return this.host.app();
  }
  private get uiParts(): UiParts {
    return this.host.uiParts();
  }
  private get mapCanvas(): MapCanvas {
    return this.host.mapCanvas();
  }
  private get mapLayout(): MapLayout {
    return this.host.mapLayout();
  }
  private get summaries(): Summaries {
    return this.host.summaries();
  }
  private get mapQueue(): MapQueue {
    return this.host.mapQueue();
  }
  private get outlineImportRun(): OutlineImportRun {
    return this.host.outlineImportRun();
  }
  private get cardCoverLayer(): CardCoverLayer {
    return this.host.cardCoverLayer();
  }
  private get contentEl(): HTMLElement {
    return this.host.contentEl();
  }
  private get noteLoading(): NoteLoading {
    return this.host.noteLoading();
  }

  /** 「匯出成筆記」 of the map or of a branch (note-export/). */
  readonly asNotes = new NoteExport({
    app: () => this.app,
    map: () => this.map,
    notes: () => this.notes,
    loading: () => this.noteLoading.notesLoading(),
    readText: async path => {
      const file = this.app.vault.getFileByPath(path);
      return this.plugin.repo.pendingNotes.text(path) ?? (file ? await cardVault(this.app).cachedRead(file) : "");
    },
    ownFolders: () => {
      const { settings, noteStyles } = this.plugin;
      return [settings.workspaceFolder, settings.mindMapsFolder, noteStyles.folder()];
    },
    openModal: modal => void this.uiParts.openMapModal(modal)
  });

  /** Writes the open map as OPML or FreeMind next to its Map.md. */
  exportExchange(format: "opml" | "freemind"): void {
    const map = this.map;
    if (!map || !this.path) return;
    const mapPath = this.path;
    void this.outlineImportRun
      .referenceOutlineOf(map)
      .then(references => exportMapWithNotice(this.app.vault, { mapPath, map, notes: this.notes, format, references }));
  }
  /** The header's export and share button (AIM and integration mode included, decision D11; sharing is not offered for AIM). */
  addExportButton(parent: HTMLElement): HTMLButtonElement {
    const button = parent.createEl("button", { cls: "vam-share-button", text: t("ui.share") });
    button.setAttr("aria-label", t("ui.export_or_share_map"));
    button.setAttr("aria-haspopup", "menu");
    button.addEventListener("click", event => {
      event.stopPropagation();
      this.openExportMenu(event);
    });
    return button;
  }
  /** Where Markdown, PNG and SVG go: the last choice on this device (vault by default). */
  private exportTarget(): "vault" | "download" {
    try {
      return (this.app as { loadLocalStorage?(key: string): unknown }).loadLocalStorage?.(EXPORT_TARGET_SLOT) ===
        "download"
        ? "download"
        : "vault";
    } catch {
      return "vault";
    }
  }
  private setExportTarget(target: "vault" | "download"): void {
    try {
      (this.app as { saveLocalStorage?(key: string, data: unknown): void }).saveLocalStorage?.(
        EXPORT_TARGET_SLOT,
        target
      );
    } catch {
      // Not saved on this device: the menu just shows the default again next time.
    }
  }
  /** Share: four formats, then the one remembered destination (vault or download) for the file formats. */
  openExportMenu(event: MouseEvent): void {
    const menu = this.uiParts.newMenu();
    const target = this.exportTarget();
    const add = (title: string, icon: string, format: "png" | "svg" | "md"): void => {
      menu.addItem(item =>
        item
          .setTitle(title)
          .setIcon(icon)
          .onClick(() => void this.exportMap(format, this.exportTarget()))
      );
    };
    if (this.map && !this.map.aim)
      menu.addItem(item =>
        item
          .setTitle(t("ui.note_export_menu"))
          .setIcon("file-output")
          .onClick(() => this.asNotes.open(null))
      );
    add(t("ui.share_markdown"), "file-text", "md");
    add(t("ui.share_png"), "image", "png");
    add(t("ui.share_svg"), "pen-tool", "svg");
    // The one place for export and sharing (the command palette's "Share map as HTML" opens the same dialog).
    if (this.map)
      menu.addItem(item =>
        item
          .setTitle(t("ui.share_html"))
          .setIcon("globe")
          .onClick(() => void this.host.openShare())
      );
    menu.addSeparator();
    for (const [choice, label, icon] of [
      ["vault", t("ui.share_to_vault"), "vault"],
      ["download", t("ui.share_to_download"), "download"]
    ] as const)
      menu.addItem(item => {
        item
          .setTitle(label)
          .setIcon(icon)
          .onClick(() => this.setExportTarget(choice));
        item.setChecked(target === choice);
        (item as unknown as { dom?: HTMLElement }).dom?.addClass?.("vam-share-target");
      });
    this.uiParts.showMenuUnder(menu, event);
  }
  /** The cover image file of a topic, resolved from the metadata cache exactly as the card resolves it. */
  private exportCoverPath(notePath: string): { path: string; frame: CoverFrame | null } | null {
    const file = this.app.vault.getAbstractFileByPath(notePath);
    if (!(file instanceof TFile)) return null;
    const cover = resolveCoverWithFrame(this.app.metadataCache.getFileCache(file), link =>
      this.app.metadataCache.getFirstLinkpathDest(link, notePath)
    );
    return cover && "path" in cover ? cover : null;
  }
  /** Not private: only the tests call this wrapper, which the compiler would flag as unused. */
  collectExportScene(
    isCurrent: () => boolean
  ): Promise<{ scene: MapScene; refuse?: undefined } | { scene?: undefined; refuse: "embedded" | "empty" } | null> {
    return collectExportScene(this.mapExportSource(), isCurrent);
  }
  private async pngBlob(svg: string, width: number, height: number, scale: number): Promise<Blob> {
    return svgToPngBlob(svg, width, height, scale, browserPngEnv(window.URL));
  }
  private exportMap(format: "png" | "svg" | "md", target: "vault" | "download"): Promise<void> {
    const work = (): Promise<void> => exportMap(this.mapExportSource(), format, target);
    // A picture is of the map, never of a tab.
    return format === "md" ? work() : this.host.plainView().onOriginal(work);
  }
  private mapExportSource(): MapExportPorts {
    return {
      map: () => this.map,
      noteTitle: id => this.notes.get(id)?.title,
      cards: () => this.mapCanvas.cardEls,
      layoutHeight: id => this.mapLayout.layoutCardHeightOf(id),
      texts: () => this.mapCanvas.textEls.values(),
      edges: () => Array.from(this.mapCanvas.edgesEl?.children ?? []),
      styleRoot: () => this.mapCanvas.viewportEl ?? this.contentEl,
      frameBox: members =>
        boundaryBounds(
          members,
          id => {
            const card = this.mapCanvas.cardEls.get(id);
            if (!card) return null;
            const b = boxOf(card);
            return { x: b.x, y: b.y, w: b.width, h: b.height };
          },
          BOUNDARY_PAD,
          this.summaries.otherCardRects(members)
        ),
      summaryGeometry: (parentId, range, text) => this.summaries.summaryGeometry(parentId, range, text),
      coverOf: notePath => this.exportCoverPath(notePath),
      imageReader: path => {
        const file = this.app.vault.getAbstractFileByPath(path);
        return file instanceof TFile ? () => this.app.vault.readBinary(file) : null;
      },
      path: () => this.path,
      fence: () => this.mapQueue.captureMapSession(),
      outlineNodes: map => this.mapLayout.onScreenSiblingOrder(map),
      referenceOutline: map => this.outlineImportRun.referenceOutlineOf(map),
      outlineSummary: id => {
        const summary = this.notes.get(id)?.summary ?? "";
        return isPlaceholder(summary) ? "" : summaryLead(summary);
      },
      png: (svg, width, height, scale) => this.pngBlob(svg, width, height, scale),
      host: () => this.contentEl,
      attachmentPath: (name, mapPath) => attachmentPath(this.app, name, mapPath),
      createBinary: (path, data) => this.app.vault.createBinary(path, data),
      notice: text => {
        new Notice(text);
      }
    };
  }
  /**
   * Before a share snapshot: ring members' covers are lazy placeholders (96 px) until they scroll into view, so a height read now
   * is wrong. Loads them (waits for load, error or about 3 seconds), then waits for the write queue so a tidy the loading caused
   * is on the map before it is copied. Never throws; shareSnapshot leaves out ring heights that are still unmeasured.
   */
  async prepareShare(timeoutMs = 3000): Promise<void> {
    if (!this.map || this.noteLoading.notesLoading()) return;
    // The titles of the references are read now (share time) and only the titles; nothing is written back to the map.
    this.shareRefTitles = new Map();
    const shareRefs = visibleKnowledgeRefs(this.map);
    if (shareRefs.length) {
      try {
        const found = await resolveKnowledgeRefs(shareRefs, this.plugin.repo.knowledgeRefIO());
        for (const ref of shareRefs) this.shareRefTitles.set(ref.id, referenceTitle(found.get(ref.id)));
      } catch {
        for (const ref of shareRefs) this.shareRefTitles.set(ref.id, null);
      }
    }
    this.toneTexts = await readToneTexts(cardVault(this.app), this.map);
    const waits: Promise<void>[] = [];
    const finish: Array<() => void> = [];
    for (const id of ringMemberIds(this.map.nodes, this.map.canvasItems ?? [])) {
      const card = this.mapCanvas.cardEls.get(id);
      const img = card ? this.cardCoverLayer.takeUnsized(card) : null;
      if (!img) continue;
      waits.push(
        new Promise<void>(resolve => {
          const done = () => {
            img.removeEventListener("load", done);
            img.removeEventListener("error", done);
            resolve();
          };
          finish.push(done);
          img.addEventListener("load", done);
          img.addEventListener("error", done);
          // A lazy image off screen never loads, whatever its src: without this the wait always runs out.
          img.loading = "eager";
          const real = img.getAttribute("data-src");
          if (real && !img.getAttribute("src")) img.setAttribute("src", real);
          else if (img.complete && img.naturalWidth) done();
        })
      );
    }
    if (waits.length) {
      let timer: number | undefined;
      await Promise.race([
        Promise.all(waits),
        new Promise<void>(resolve => {
          timer = window.setTimeout(resolve, timeoutMs);
        })
      ]);
      window.clearTimeout(timer);
      // A timed-out image may never emit another event. Release every wait listener even then.
      for (const done of finish) done();
    }
    try {
      await this.plugin.mutate(async () => undefined, { sync: false });
    } catch {
      // The queue logs its own failures; the snapshot is still taken.
    }
  }
  /** What the share dialog may read: a snapshot of the open map, or the reason it cannot be shared. */
  shareSnapshot():
    | {
        map: MapDocument;
        notes: Map<string, Note>;
        covers: Map<string, string>;
        ownCovers: Set<string>;
        coverLooks: Map<string, { frame: CoverFrame | null; size: number; position: CoverPosition }>;
        previewCovers: Map<string, PreviewCover>;
        previewScale: number;
        lostPictures: Map<string, number>;
        tones?: MapTones;
        unsourced?: Map<string, number>;
        ringHeights?: Map<string, number>;
        refTitles?: Map<string, string | null>;
        canvas?: ShareCanvas;
        levels: LevelsShown;
        mapPath: string;
      }
    | "none"
    | "empty" {
    if (!this.map || !this.path || this.noteLoading.notesLoading()) return "none";
    if (!this.map.nodes.length) return "empty";
    const copy = JSON.parse(JSON.stringify(this.map)) as MapDocument;
    const levels = this.host.levels();
    // While 「閱讀」 shows, the map carries that view's camera.
    copy.viewport = { ...(levels.keptViewport ?? copy.viewport) };
    if (copy.aim) {
      // An old AIM map shares like any map (AIM was removed): without its interim results and without any AIM data.
      const superseded = supersededAimNodeIds(copy);
      delete copy.aim;
      copy.nodes = copy.nodes.filter(node => !superseded.has(node.id)).map(node => withoutAimFields(node));
    }
    const covers = new Map<string, string>();
    const ownCovers = new Set<string>();
    const coverLooks = new Map<string, { frame: CoverFrame | null; size: number; position: CoverPosition }>();
    const previewCovers = new Map<string, PreviewCover>();
    const lostPictures = new Map<string, number>();
    const unsourced = new Map<string, number>();
    for (const node of copy.nodes) {
      const cover = this.cardCoverLayer.coverPictureOf(node);
      const lost = this.cardCoverLayer.lostPictures(node, this.notes.get(node.id));
      if (lost) lostPictures.set(node.id, lost);
      const claims = unsourcedOnCard(this.plugin, node.id, this.notes.get(node.id));
      if (claims !== undefined) unsourced.set(node.id, claims);
      const inPreview = hasPicture(this.notes.get(node.id)?.preview ?? "") ? null : previewCoverOf(this.app, node.path);
      if (inPreview)
        previewCovers.set(node.id, { path: inPreview.file.path, credit: inPreview.credit, source: inPreview.source });
      if (!cover) continue;
      covers.set(node.id, cover.path);
      if (cover.own) ownCovers.add(node.id);
      coverLooks.set(node.id, { frame: cover.frame, size: cover.size, position: cover.position });
    }
    // Ring members' rendered heights: the viewer solves the ring with the sizes the map saw.
    // A member whose cover has no size yet (still a placeholder) would give a wrong height: then no height is written at all.
    const ringHeights = new Map<string, number>();
    let ringMeasured = true;
    for (const id of ringMemberIds(copy.nodes, copy.canvasItems ?? [])) {
      const card = this.mapCanvas.cardEls.get(id);
      if (card && this.cardCoverLayer.unsized(card)) ringMeasured = false;
      const height = this.mapLayout.layoutCardHeightOf(id);
      if (height) ringHeights.set(id, height);
    }
    if (!ringMeasured) ringHeights.clear();
    const canvas = this.mapCanvas.viewportEl;
    const { shown, folds } = this.host.plainView().shownNow();
    return {
      map: copy,
      notes: new Map(this.notes),
      covers,
      ownCovers,
      coverLooks,
      previewCovers,
      previewScale: this.plugin.settings.previewScale,
      lostPictures,
      ...(this.toneTexts.size || shown.size ? { tones: { texts: this.toneTexts, shown, folds } } : {}),
      ...(unsourced.size ? { unsourced } : {}),
      ...(ringHeights.size ? { ringHeights } : {}),
      ...(this.shareRefTitles?.size ? { refTitles: new Map(this.shareRefTitles) } : {}),
      ...(canvas?.clientWidth && canvas.clientHeight
        ? {
            canvas: {
              font: getComputedStyle(canvas).fontFamily,
              locale: canvas.ownerDocument.documentElement.lang,
              ...(this.plugin.settings.autoTidyOnFold ? {} : { foldsInPlace: true as const }),
              width: canvas.clientWidth,
              height: canvas.clientHeight
            }
          }
        : {}),
      levels: levels.shownNow(),
      mapPath: this.path
    };
  }
}
