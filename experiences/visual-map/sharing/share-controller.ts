import { boundaryBounds } from "../canvas-items";
import { referenceTitle, resolveKnowledgeRefs, visibleKnowledgeRefs } from "../knowledge-refs";
import { attachmentPath } from "../attachment-store";
import { type MapScene } from "../map-export";
import { collectExportScene, exportMap, type MapExportPorts } from "../map-export-run";
import { resolveCoverWithFrame, type CoverFrame, type CoverPosition } from "../card-cover";
import { t } from "../../../i18n";
import { Notice, TFile } from "obsidian";
import { type MapDocument, type MapNode, supersededAimNodeIds } from "../../../map-model";
import { ringMemberIds } from "../../../map-layout-text";
import { type Note, isPlaceholder } from "../../../repository";
import { exportMapWithNotice } from "../outline-exchange-io";
import { cardCovers, BOUNDARY_PAD, boxOf } from "../view-shared";
import type { VisualAgentMapView } from "../view";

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

/** Export and share from the map: export target, scene, map export and share snapshot. Moved out of view.ts (PR #276). */
export class ShareController {
  constructor(private readonly view: VisualAgentMapView) {}

  shareRefTitles = new Map<string, string | null>();
  /** Writes the open map as OPML or FreeMind next to its Map.md. */
  exportExchange(format: "opml" | "freemind"): void {
    const map = this.view.map;
    if (!map || !this.view.path) return;
    const mapPath = this.view.path;
    void this.view
      .referenceOutlineOf(map)
      .then(references =>
        exportMapWithNotice(this.view.app.vault, { mapPath, map, notes: this.view.notes, format, references })
      );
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
  exportTarget(): "vault" | "download" {
    try {
      return (this.view.app as { loadLocalStorage?(key: string): unknown }).loadLocalStorage?.(EXPORT_TARGET_SLOT) ===
        "download"
        ? "download"
        : "vault";
    } catch {
      return "vault";
    }
  }
  setExportTarget(target: "vault" | "download"): void {
    try {
      (this.view.app as { saveLocalStorage?(key: string, data: unknown): void }).saveLocalStorage?.(
        EXPORT_TARGET_SLOT,
        target
      );
    } catch {
      // Not saved on this device: the menu just shows the default again next time.
    }
  }
  /** Share: four formats, then the one remembered destination (vault or download) for the file formats. */
  openExportMenu(event: MouseEvent): void {
    const menu = this.view.newMenu();
    const target = this.exportTarget();
    const add = (title: string, icon: string, format: "png" | "svg" | "md"): void => {
      menu.addItem(item =>
        item
          .setTitle(title)
          .setIcon(icon)
          .onClick(() => void this.exportMap(format, this.exportTarget()))
      );
    };
    add(t("ui.share_markdown"), "file-text", "md");
    add(t("ui.share_png"), "image", "png");
    add(t("ui.share_svg"), "pen-tool", "svg");
    // The one place for export and sharing (the command palette's "Share map as HTML" opens the same dialog).
    if (this.view.map)
      menu.addItem(item =>
        item
          .setTitle(t("ui.share_html"))
          .setIcon("globe")
          .onClick(() => void this.view.plugin.openShare(this.view))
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
    this.view.showMenuUnder(menu, event);
  }
  /** The cover image file of a topic, resolved from the metadata cache exactly as the card resolves it. */
  exportCoverPath(notePath: string): { path: string; frame: CoverFrame | null } | null {
    const file = this.view.app.vault.getAbstractFileByPath(notePath);
    if (!(file instanceof TFile)) return null;
    const cover = resolveCoverWithFrame(this.view.app.metadataCache.getFileCache(file), link =>
      this.view.app.metadataCache.getFirstLinkpathDest(link, notePath)
    );
    return cover && "path" in cover ? cover : null;
  }
  /** Not private: only the tests call this wrapper, which the compiler would flag as unused. */
  collectExportScene(
    isCurrent: () => boolean
  ): Promise<{ scene: MapScene; refuse?: undefined } | { scene?: undefined; refuse: "embedded" | "empty" } | null> {
    return collectExportScene(this.mapExportSource(), isCurrent);
  }
  exportMap(format: "png" | "svg" | "md", target: "vault" | "download"): Promise<void> {
    return exportMap(this.mapExportSource(), format, target);
  }
  mapExportSource(): MapExportPorts {
    return {
      map: () => this.view.map,
      noteTitle: id => this.view.notes.get(id)?.title,
      cards: () => this.view.cardEls,
      layoutHeight: id => this.view.layoutCardHeightOf(id),
      texts: () => this.view.textEls.values(),
      edges: () => Array.from(this.view.edgesEl?.children ?? []),
      styleRoot: () => this.view.viewportEl ?? this.view.contentEl,
      frameBox: members =>
        boundaryBounds(
          members,
          id => {
            const card = this.view.cardEls.get(id);
            if (!card) return null;
            const b = boxOf(card);
            return { x: b.x, y: b.y, w: b.width, h: b.height };
          },
          BOUNDARY_PAD,
          this.view.otherCardRects(members)
        ),
      summaryGeometry: (parentId, range, text) => this.view.summaryGeometry(parentId, range, text),
      coverOf: notePath => this.exportCoverPath(notePath),
      imageReader: path => {
        const file = this.view.app.vault.getAbstractFileByPath(path);
        return file instanceof TFile ? () => this.view.app.vault.readBinary(file) : null;
      },
      path: () => this.view.path,
      fence: () => this.view.captureMapSession(),
      outlineNodes: map => this.view.onScreenSiblingOrder(map),
      referenceOutline: map => this.view.referenceOutlineOf(map),
      outlineSummary: id => {
        const summary = this.view.notes.get(id)?.summary ?? "";
        return isPlaceholder(summary) ? "" : summary;
      },
      png: (svg, width, height, scale) => this.view.pngBlob(svg, width, height, scale),
      host: () => this.view.contentEl,
      attachmentPath: (name, mapPath) => attachmentPath(this.view.app, name, mapPath),
      createBinary: (path, data) => this.view.app.vault.createBinary(path, data),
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
    if (!this.view.map || this.view.notesLoading()) return;
    // The titles of the references are read now (share time) and only the titles; nothing is written back to the map.
    this.shareRefTitles = new Map();
    const shareRefs = visibleKnowledgeRefs(this.view.map);
    if (shareRefs.length) {
      try {
        const found = await resolveKnowledgeRefs(shareRefs, this.view.plugin.repo.knowledgeRefIO());
        for (const ref of shareRefs) this.shareRefTitles.set(ref.id, referenceTitle(found.get(ref.id)));
      } catch {
        for (const ref of shareRefs) this.shareRefTitles.set(ref.id, null);
      }
    }
    const waits: Promise<void>[] = [];
    const finish: Array<() => void> = [];
    for (const id of ringMemberIds(this.view.map.nodes, this.view.map.canvasItems ?? [])) {
      const card = this.view.cardEls.get(id);
      const cover = card ? cardCovers.get(card) : undefined;
      if (!cover || cover.frame.classList.contains("is-sized")) continue;
      const img = cover.img;
      this.view.coverPending.delete(img);
      this.view.coverObserver?.unobserve(img);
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
      await this.view.plugin.mutate(async () => undefined, { sync: false });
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
        coverLooks: Map<string, { frame: CoverFrame | null; size: number; position: CoverPosition }>;
        ringHeights?: Map<string, number>;
        refTitles?: Map<string, string | null>;
        mapPath: string;
      }
    | "none"
    | "empty" {
    if (!this.view.map || !this.view.path || this.view.notesLoading()) return "none";
    if (!this.view.map.nodes.length) return "empty";
    const copy = JSON.parse(JSON.stringify(this.view.map)) as MapDocument;
    if (copy.aim) {
      // An old AIM map shares like any map (AIM was removed): without its interim results and without any AIM data.
      const superseded = supersededAimNodeIds(copy);
      delete copy.aim;
      copy.nodes = copy.nodes.filter(node => !superseded.has(node.id)).map(node => withoutAimFields(node));
    }
    const covers = new Map<string, string>();
    const coverLooks = new Map<string, { frame: CoverFrame | null; size: number; position: CoverPosition }>();
    for (const node of copy.nodes) {
      const cover = this.view.coverPictureOf(node);
      if (!cover) continue;
      covers.set(node.id, cover.path);
      coverLooks.set(node.id, { frame: cover.frame, size: cover.size, position: cover.position });
    }
    // Ring members' rendered heights: the viewer solves the ring with the sizes the map saw.
    // A member whose cover has no size yet (still a placeholder) would give a wrong height: then no height is written at all.
    const ringHeights = new Map<string, number>();
    let ringMeasured = true;
    for (const id of ringMemberIds(copy.nodes, copy.canvasItems ?? [])) {
      const card = this.view.cardEls.get(id);
      const cover = card ? cardCovers.get(card) : undefined;
      if (cover && !cover.frame.classList.contains("is-sized")) ringMeasured = false;
      const height = this.view.layoutCardHeightOf(id);
      if (height) ringHeights.set(id, height);
    }
    if (!ringMeasured) ringHeights.clear();
    return {
      map: copy,
      notes: new Map(this.view.notes),
      covers,
      coverLooks,
      ...(ringHeights.size ? { ringHeights } : {}),
      ...(this.shareRefTitles?.size ? { refTitles: new Map(this.shareRefTitles) } : {}),
      mapPath: this.view.path
    };
  }
}
