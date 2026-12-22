import { readCardCover } from "../../core/card-cover-note";
import { unsaidSummary } from "../../core/deep-summary";
import { type MapSession } from "./session/map-session";
import { type MapCanvas } from "./map-canvas";
import { type PresentationState } from "./presentation-mode";
import { type MapDocument } from "../../map-model";
import { type Note } from "../../repository";
import { previewMetrics, placeHoverPreview, shrinkHoverPreview } from "../../ui/preview-utils";
import { t } from "../../i18n";
import { type App, type Component, MarkdownRenderer, setIcon, TFile } from "obsidian";
import { type ResearchProgress } from "./research-progress";
import type VisualAgentMapPlugin from "../../main";

export interface HoverCardHost {
  session(): MapSession;
  owner(): Component;
  plugin(): VisualAgentMapPlugin;
  app(): App;
  contentEl(): HTMLElement;
  mapCanvas(): MapCanvas;
  presentation(): PresentationState | null;
  inlineName(): unknown;
  inlineSummary(): unknown;
  styleOpen(): unknown;
}

/** The preview beside a card on hover or focus, and the text a card and its preview show for research not yet saved. */
export class HoverCard {
  constructor(private readonly host: HoverCardHost) {}
  private get map(): MapDocument | null {
    return this.host.session().map;
  }
  private get plugin(): VisualAgentMapPlugin {
    return this.host.plugin();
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
  private get presentation(): PresentationState | null {
    return this.host.presentation();
  }
  private get inlineName(): unknown {
    return this.host.inlineName();
  }
  private get inlineSummary(): unknown {
    return this.host.inlineSummary();
  }
  private get styleOpen(): unknown {
    return this.host.styleOpen();
  }
  hoverTimer: number | null = null;
  hoverCard: HTMLElement | null = null;
  /** The unsaved-answer block of the open hover card, repainted as the preview grows. */
  hoverResearch: { path: string; block: HTMLElement; summary: HTMLElement; detail: HTMLElement } | null = null;
  /** Shows the preview after the pointer or the focus has rested on a card. */
  schedule(run: () => void): void {
    this.clearHoverTimer();
    this.hoverTimer = window.setTimeout(() => {
      this.hoverTimer = null;
      run();
    }, 700);
  }
  clearHoverTimer(): void {
    if (this.hoverTimer !== null) window.clearTimeout(this.hoverTimer);
    this.hoverTimer = null;
  }
  /** Takes the preview away at once, also one about to show. */
  close(): void {
    this.clearHoverTimer();
    this.hoverCard?.remove();
    this.hoverCard = null;
  }
  hideHoverCardSoon(): void {
    this.clearHoverTimer();
    this.hoverTimer = window.setTimeout(() => {
      this.hoverCard?.remove();
      this.hoverCard = null;
      this.hoverTimer = null;
    }, 220);
  }
  showHoverCard(card: HTMLElement, note: Note): void {
    if (this.presentation) return;
    // A card being typed in has no preview: it would float over the neighbours and the field's own hint.
    if (this.inlineName || this.inlineSummary) return;
    // Nor while the style panel is open: the preview would cover its choices.
    if (this.styleOpen) return;
    // Nor behind an open menu.
    if (this.contentEl.ownerDocument?.querySelector?.("body > .menu")) return;
    // The card is placed against the canvas, not the whole row: the chat window beside it is not part of the map.
    const workspace = this.contentEl.querySelector<HTMLElement>(".vam-canvas");
    if (!workspace) return;
    this.hoverCard?.remove();
    const size = previewMetrics(this.plugin.settings.previewScale);
    const preview = workspace.createDiv("vam-hover-card");
    this.hoverCard = preview;
    preview.style.maxHeight = `${size.height}px`;
    preview.style.setProperty("--vam-hover-image-max", size.image);
    preview.style.setProperty("--vam-hover-title-size", size.title);
    preview.style.setProperty("--vam-hover-body-size", size.body);
    preview.style.setProperty("--vam-hover-label-size", size.labelSize);
    preview.style.setProperty("--vam-hover-table-size", size.table);
    preview.style.setProperty("--vam-hover-line-height", size.line);
    preview.style.setProperty("--vam-hover-padding", size.padding);
    preview.addEventListener("mouseenter", () => this.clearHoverTimer());
    preview.addEventListener("mouseleave", () => this.hideHoverCardSoon());
    preview.createEl("strong", { text: note.title });
    const path = this.map?.nodes.find(node => node.id === card.dataset.nodeId)?.path ?? "";
    // Only while a run is in flight on this topic (its block is hidden until there is something to show).
    this.hoverResearch = null;
    if (this.plugin.researchProgress?.get(path)) {
      const research = preview.createDiv("vam-hover-research-preview");
      research.createDiv({ cls: "vam-hover-label", text: t("ui.research_preview_label") });
      this.hoverResearch = {
        path,
        block: research,
        summary: research.createDiv("vam-hover-research-summary"),
        detail: research.createDiv("vam-hover-research-detail")
      };
      this.paintHoverResearch();
    }
    // The whole 深摘要 (the card shows its first sentence), then its cover. A preview made from the summary is not said twice.
    const unsaid = unsaidSummary(note.summary, note.preview);
    const render = (text: string, parent: HTMLElement): void =>
      void MarkdownRenderer.render(this.app, text, parent, path, this.host.owner());
    if (unsaid) render(unsaid, preview.createDiv("vam-hover-markdown vam-hover-summary"));
    if (!/!\[/.test(note.preview)) this.renderCover(preview, path);
    const content = preview.createDiv("vam-hover-markdown");
    render(note.preview || t("ui.no_preview_content_yet"), content);
    const host = workspace.getBoundingClientRect(),
      rect = card.getBoundingClientRect();
    const availableWidth = Math.max(180, host.width - 24);
    const width = Math.min(size.max, Math.max(Math.min(size.min, availableWidth), availableWidth));
    const visibleHeight = Math.min(size.height, Math.max(180, host.height - 24));
    // The first side of the card that clears it (right, left, below, above); with none, the preview is not shown at all.
    const local = (box: DOMRect): { left: number; top: number; right: number; bottom: number } => ({
      left: box.left - host.left,
      top: box.top - host.top,
      right: box.right - host.left,
      bottom: box.bottom - host.top
    });
    // The hovered card's own tool row and change reason stay uncovered; so do the tools and resize handles of a selected card beside it.
    const own = [".vam-node-tools", ":scope > .vam-change-why"].flatMap(selector => {
      const box = card.querySelector<HTMLElement>(selector)?.getBoundingClientRect();
      return box && box.width > 0 ? [local(box)] : [];
    });
    const selected = [...this.mapCanvas.cardEls.values()]
      .filter(other => other !== card && other.classList.contains("is-selected"))
      .flatMap(other => [other, other.querySelector<HTMLElement>(".vam-node-tools")])
      .flatMap(el => (el ? [local(el.getBoundingClientRect())] : []));
    const placement = { keepClear: own, avoid: selected };
    // No full-size side clear (a narrow pane with a large preview size): the preview is made narrower or lower to fit.
    const spot = placeHoverPreview(host, local(rect), { width, height: visibleHeight }, 12, placement);
    const fitted = spot
      ? { ...spot, width, height: visibleHeight }
      : shrinkHoverPreview(host, local(rect), { width, height: visibleHeight }, 12, placement);
    if (!fitted) {
      preview.remove();
      this.hoverCard = null;
      this.hoverResearch = null;
      return;
    }
    preview.style.width = `${fitted.width}px`;
    preview.style.maxHeight = `${fitted.height}px`;
    preview.style.left = `${fitted.left}px`;
    preview.style.top = `${fitted.top}px`;
  }
  /** The cover found for the card, with its credit linked to its Wikimedia Commons page; nothing when the file is gone. */
  private renderCover(parent: HTMLElement, path: string): void {
    const note = this.app.vault.getAbstractFileByPath(path);
    const cover =
      note instanceof TFile ? readCardCover(this.app.metadataCache.getFileCache(note)?.frontmatter) : undefined;
    const name = typeof cover?.link === "string" ? /^!?\[\[([^\]|#]+)/.exec(cover.link.trim())?.[1] : undefined;
    const image = name ? this.app.metadataCache.getFirstLinkpathDest(name, path) : null;
    if (!cover || !image) return;
    const figure = parent.createDiv("vam-hover-markdown vam-hover-cover");
    figure.createEl("img", { attr: { src: this.app.vault.getResourcePath(image), alt: "" } });
    if (!cover.source) return;
    const text = [cover.credit, "Wikimedia Commons"].filter(Boolean).join(" · ");
    figure.createEl("a", { text, href: cover.source, cls: "external-link" });
  }
  /** Plain text only (never Markdown): the answer being written, which nothing has saved yet. */
  paintHoverResearch(): void {
    const hover = this.hoverResearch;
    if (!hover || !this.hoverCard) return;
    const preview = this.plugin.researchProgress?.get(hover.path)?.preview;
    hover.block.hidden = !preview;
    hover.summary.setText(preview?.summary ?? "");
    hover.detail.setText(preview?.detailTail ?? "");
    hover.detail.hidden = !preview?.detailTail;
  }
  /**
   * Marks a summary as the unsaved preview: plain text (never Markdown), not a live region. `label` adds the inline
   * "not saved yet" label; a card leaves it out because its header says so (paintPreviewLabel).
   */
  fillCardPreview(summary: HTMLElement, text: string, label = true): void {
    summary.addClass("is-preview");
    summary.empty();
    if (label) summary.createSpan({ cls: "vam-card-preview-label", text: t("ui.research_preview_label") });
    summary.createSpan({ cls: "vam-card-preview-text", text });
    summary.title = text;
  }
  /** The searches (the one running last) and pages of a research: up to three lines, else a count and the latest two. */
  fillCardSources(list: HTMLElement, progress: ResearchProgress): void {
    list.empty();
    const items = [...(progress.sources ?? [])];
    const running = progress.stage === "searching" && progress.query;
    if (running && !items.some(item => item.kind === "search" && item.text === progress.query))
      items.push({ kind: "search", text: progress.query! });
    const shown = items.length > 3 ? items.slice(-2) : items;
    if (items.length > 3) {
      const searches = items.filter(item => item.kind === "search").length;
      list.createEl("li", {
        cls: "vam-card-sources-count",
        text: t("ui.research_sources_count_0_1", searches, items.length - searches)
      });
    }
    shown.forEach((item, index) => {
      const line = list.createEl("li", { cls: `vam-card-source is-${item.kind}` });
      if (index === shown.length - 1 && progress.stage !== "writing") line.addClass("is-current");
      setIcon(line.createSpan({ cls: "vam-card-source-icon" }), item.kind === "search" ? "search" : "file-text");
      line.createSpan({ cls: "vam-card-source-text", text: item.text, attr: { title: item.text } });
    });
  }
}
