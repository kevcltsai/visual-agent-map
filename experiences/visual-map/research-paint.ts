import { withoutBookTrees } from "../../core/book-tree";
import { cardSummary } from "../../core/deep-summary";
import { type MapSession } from "./session/map-session";
import { type MapCanvas } from "./map-canvas";
import { type ResearchStageClock } from "./research-stage-clock";
import { type CardMarks } from "./card-marks";
import { type CardFit } from "./card-fit";
import { type CardTaskContext } from "./card-task-context";
import { type EdgeLayer } from "./edge-layer";
import { type CanvasHold } from "./canvas-hold";
import { type CardCoverLayer } from "./card-cover-layer";
import { type MapDocument, type MapNode } from "../../map-model";
import { openQuestionsFor } from "../../core/open-questions";
import { type Note, isPlaceholder } from "../../repository";
import { type NoteWriteRecord, TASK_PROGRESS_PREFIX } from "./note-write-record";
import { type HoverCard } from "./hover-card";
import { t } from "../../i18n";
import { type ResearchProgress } from "./research-progress";
import type VisualAgentMapPlugin from "../../main";

export interface ResearchPaintHost {
  session(): MapSession;
  closed(): boolean;
  mapCanvas(): MapCanvas;
  noteRecord(): NoteWriteRecord;
  researchStageClock(): ResearchStageClock;
  plugin(): VisualAgentMapPlugin;
  hoverPreview(): HoverCard;
  cardMarks(): CardMarks;
  cardFit(): CardFit;
  cardContext(): CardTaskContext;
  edgeLayer(): EdgeLayer;
  canvasHold(): CanvasHold;
  cardCoverLayer(): CardCoverLayer;
}

/** A saved summary on a card: the first sentence of a 深摘要, with the whole text as its tooltip. */
export function paintSummary(el: HTMLElement | null | undefined, summary: string): void {
  if (!el) return;
  el.removeClass("is-preview");
  el.setText(cardSummary(summary));
  el.title = summary;
}

/** Running research on the cards already drawn: the stage chip, the searches and the streaming summary, and the header's meter. */
export class ResearchPaint {
  constructor(private readonly host: ResearchPaintHost) {}
  private get map(): MapDocument | null {
    return this.host.session().map;
  }
  private get notes(): Map<string, Note> {
    return this.host.session().notes;
  }
  private get closed(): boolean {
    return this.host.closed();
  }
  private get mapCanvas(): MapCanvas {
    return this.host.mapCanvas();
  }
  private get noteRecord(): NoteWriteRecord {
    return this.host.noteRecord();
  }
  private get researchStageClock(): ResearchStageClock {
    return this.host.researchStageClock();
  }
  private get plugin(): VisualAgentMapPlugin {
    return this.host.plugin();
  }
  private get hoverPreview(): HoverCard {
    return this.host.hoverPreview();
  }
  private get cardMarks(): CardMarks {
    return this.host.cardMarks();
  }
  private get cardFit(): CardFit {
    return this.host.cardFit();
  }
  private get cardContext(): CardTaskContext {
    return this.host.cardContext();
  }
  private get edgeLayer(): EdgeLayer {
    return this.host.edgeLayer();
  }
  private get canvasHold(): CanvasHold {
    return this.host.canvasHold();
  }
  private get cardCoverLayer(): CardCoverLayer {
    return this.host.cardCoverLayer();
  }
  researchRenderTimer: number | null = null;
  onResearchProgress(path: string): void {
    if (this.closed || !this.map || !this.mapCanvas.stageEl) return;
    if (path.startsWith(TASK_PROGRESS_PREFIX)) {
      const kind =
        path === this.noteRecord.taskProgressKey("integration")
          ? "integration"
          : path === this.noteRecord.taskProgressKey("merge")
            ? "merge"
            : null;
      if (!kind) return;
      this.researchStageClock.paintTaskPreview(path);
      // The labels end in punctuation ("Merging:", "…") that the "{0}: {1}" announcement would double.
      this.researchStageClock.announceStage(
        path,
        t(kind === "integration" ? "ui.integration_running" : "ui.merge_bar_title").replace(/\s*[:：…]+\s*$/u, "")
      );
      if (
        this.researchStageClock.researchSig(this.plugin.researchProgress.get(path)) !==
        (this.researchStageClock.researchSigs.get(path) ?? "")
      )
        this.scheduleResearchRender();
      return;
    }
    const shown = this.map.nodes.find(node => node.path === path);
    if (!shown) return;
    this.hoverPreview.paintHoverResearch();
    const card = this.mapCanvas.cardEls?.get(shown.id);
    const height = card?.offsetHeight;
    this.paintCardPreview(path);
    this.paintCardSources(path);
    // A source list or a preview that made the card taller gets its room now, not at the next redraw.
    if (card && card.offsetHeight !== height) {
      this.edgeLayer.drawEdges();
      this.cardFit.settleCardHeights();
    }
    this.researchStageClock.announceResearchStage(path);
    const progress = this.plugin.researchProgress.get(path);
    const sig = this.researchStageClock.researchSig(progress);
    const drawn = this.researchStageClock.researchSigs.get(path) ?? "";
    if (sig !== drawn && !this.paintCardStage(path, progress, drawn, sig)) this.scheduleResearchRender();
  }
  /**
   * A stage or query change inside a running research only changes the chip text, so the card is patched in place
   * instead of redrawing the map. Returns false when the full redraw is still needed (begin, end, slow, resend, charts,
   * or no chip to patch).
   */
  private paintCardStage(path: string, progress: ResearchProgress | undefined, drawn: string, sig: string): boolean {
    if (!progress || !drawn || !sig) return false;
    // Everything after the stage and the query: slow, resend, model and step; a change there redraws the card.
    const flags = (value: string): string => value.split("|").slice(2).join("|");
    const stageOf = (value: string): string => value.split("|")[0];
    if (flags(drawn) !== flags(sig) || stageOf(drawn) === "charts" || stageOf(sig) === "charts") return false;
    const node = this.map?.nodes.find(item => item.path === path);
    const card = node && this.mapCanvas.cardEls?.get(node.id);
    if (!node || !card) return true; // not drawn (collapsed): nothing to repaint
    const stageEl = card.querySelector<HTMLElement>(".vam-research-stage");
    if (!stageEl) return false;
    const oldText = stageEl.textContent ?? "";
    const before = card.offsetHeight; // before the chip text changes: the header may wrap to another height
    // A card that lists its searches shows the query there, not in the chip.
    const text = this.researchStageClock.researchStageText(progress, !card.querySelector(".vam-card-sources"));
    stageEl.setText(text);
    stageEl.setAttr("title", text);
    const named = this.cardMarks.cardName(card);
    if (named && oldText) {
      const at = named.lastIndexOf(oldText);
      if (at >= 0) this.cardMarks.labelCard(card, named.slice(0, at) + text + named.slice(at + oldText.length));
    }
    this.cardFit.fitKindShape(card, this.cardContext.topicKindOf(node.id));
    if (card.offsetHeight !== before) {
      this.edgeLayer.drawEdges();
      this.cardFit.settleCardHeights();
    }
    this.researchStageClock.researchSigs.set(path, sig);
    return true;
  }
  /** A full redraw as soon as no card is dragged and no field is typed in. */
  scheduleResearchRender(): void {
    if (this.researchRenderTimer !== null) return;
    this.researchRenderTimer = window.setTimeout(() => {
      this.researchRenderTimer = null;
      if (this.closed) return;
      // Like AIM progress: never interrupt a drag or an open input; try again shortly instead.
      const typing = this.mapCanvas.typingInField();
      if (this.canvasHold.dragging || typing || this.mapCanvas.pointerHeld) this.scheduleResearchRender();
      else this.mapCanvas.renderPreservingFocus();
    }, 150);
  }
  /**
   * Streams the summary preview into the card itself. Text only: no render, nothing is saved. Once the preview is gone
   * (Stop, stale, failure, a retraction) the stored summary comes back; success is drawn by the note refresh.
   */
  /**
   * Whether a card lists the searches and pages of its running research: only before the answer preview arrives, and only
   * on a card with no summary of its own to show (a stored summary stays as it is).
   */
  cardShowsSources(progress: ResearchProgress | undefined, note: Note | undefined): progress is ResearchProgress {
    return (
      !!progress &&
      progress.stage !== "charts" &&
      !progress.preview?.summary &&
      !!(progress.sources?.length || (progress.stage === "searching" && progress.query)) &&
      (!note || !note.summary.trim() || isPlaceholder(note.summary))
    );
  }
  /** Adds, refreshes or removes a card's source list in place as its research reports searches and pages. */
  private paintCardSources(path: string): void {
    const node = this.map?.nodes.find(item => item.path === path);
    const card = node && this.mapCanvas.cardEls.get(node.id);
    if (!node || !card) return;
    const progress = this.plugin.researchProgress?.get(path);
    let list = card.querySelector<HTMLElement>(".vam-card-sources");
    if (!this.cardShowsSources(progress, this.notes.get(node.id))) {
      if (!list) return;
      list.remove();
      this.cardFit.fitKindShape(card, this.cardContext.topicKindOf(node.id));
      return;
    }
    if (!list) {
      const title = card.querySelector<HTMLElement>(".vam-card-title");
      if (!title) return;
      card.querySelector(".vam-card-loading-bars")?.remove();
      list = card.createEl("ul", { cls: "vam-card-sources" });
      (card.querySelector(".vam-ai-question") ?? title).after(list);
    }
    this.hoverPreview.fillCardSources(list, progress);
    this.cardFit.fitKindShape(card, this.cardContext.topicKindOf(node.id));
  }
  private paintCardPreview(path: string): void {
    const node = this.map?.nodes.find(item => item.path === path);
    const card = node && this.mapCanvas.cardEls.get(node.id);
    if (!node || !card) return;
    const title = card.querySelector<HTMLElement>(".vam-card-title");
    let summary = card.querySelector<HTMLElement>(".vam-card-summary");
    const text = this.plugin.researchProgress?.get(path)?.preview?.summary;
    if (text) {
      if (!summary && title) {
        summary = card.createEl("p", { cls: "vam-card-summary" });
        (card.querySelector(".vam-ai-question") ?? title).after(summary);
        this.cardCoverLayer.arrangeCardCover(card);
      }
      if (!summary) return;
      this.paintPreviewLabel(card, true);
      if (!summary.hasClass("is-preview")) this.hoverPreview.fillCardPreview(summary, text, false);
      else {
        summary.querySelector<HTMLElement>(".vam-card-preview-text")?.setText(text);
        summary.title = text;
      }
      this.cardFit.fitKindShape(card, this.cardContext.topicKindOf(node.id));
      return;
    }
    this.paintPreviewLabel(card, false);
    if (!summary?.hasClass("is-preview")) return;
    const note = this.notes.get(node.id);
    if (!note || isPlaceholder(note.summary)) summary.remove();
    else {
      paintSummary(summary, note.summary);
    }
    this.cardFit.fitKindShape(card, this.cardContext.topicKindOf(node.id));
  }
  /** The header's grey "Preview · not saved yet" label while a card streams an unsaved summary (V3.3 P1.2). */
  paintPreviewLabel(card: HTMLElement, on: boolean): void {
    const header = card.querySelector<HTMLElement>(".vam-node-header");
    const old = header?.querySelector<HTMLElement>(".vam-status-preview");
    if (!header || on === !!old) return;
    if (old) {
      old.remove();
      return;
    }
    const label = header.createSpan({ cls: "vam-status vam-status-preview", text: t("ui.card_state_preview") });
    const check = header.querySelector<HTMLElement>(":scope > input");
    if (check) check.after(label);
    else header.prepend(label);
  }
  /** Researched topics. */
  private researchedCount(): number {
    return withoutBookTrees(this.map?.nodes ?? []).filter(node => this.notes.get(node.id)?.status === "completed")
      .length;
  }
  /** How many questions the researched cards' notes already list as still to check (read only; a book card has none). */
  private openQuestionCount(): number {
    let total = 0;
    for (const node of withoutBookTrees(this.map?.nodes ?? [])) {
      const note = this.notes.get(node.id);
      if (note?.status === "completed") total += openQuestionsFor(node.id, note.detail).length;
    }
    return total;
  }
  /**
   * After cards were refreshed in place: the edges, and the header's meter redrawn alone (no map redraw, so a field being
   * typed in stays).
   */
  follow(drawn: boolean, root: HTMLElement, plain: { done: number; total: number } | null): void {
    if (drawn) this.edgeLayer.drawEdges();
    const old = root.querySelector<HTMLElement>(".vam-research-progress");
    const toolbar = old?.parentElement;
    if (!old || !toolbar) return;
    this.renderResearchProgress(toolbar, plain);
    old.replaceWith(toolbar.lastElementChild!);
  }
  /** `plain`: how far 全部改寫 is, shown where research shows how many it runs; so is 深摘要. */
  renderResearchProgress(parent: HTMLElement, plain: { done: number; total: number } | null): void {
    const allNodes = this.map?.nodes ?? [];
    // Book cards are not researched: the progress counts the research tree only.
    const nodes = withoutBookTrees(allNodes);
    const done = this.researchedCount();
    const progress = parent.createDiv("vam-research-progress");
    progress.setAttr("role", "progressbar");
    progress.setAttr("aria-valuemin", "0");
    progress.setAttr("aria-valuemax", String(nodes.length));
    progress.setAttr("aria-valuenow", String(done));
    progress.setAttr("aria-label", t("ui.research_progress_0_of_1", done, nodes.length));
    progress.createSpan({
      cls: "vam-research-progress-label",
      text: t("ui.research_progress_0_of_1", done, nodes.length)
    });
    const open = this.openQuestionCount();
    if (open)
      progress.createSpan({
        cls: "vam-research-progress-open",
        text: `· ${t("ui.research_progress_open_0", open)}`,
        attr: { title: t("ui.research_progress_open_hint") }
      });
    const fill = progress.createDiv("vam-research-progress-track").createDiv("vam-research-progress-fill");
    fill.style.width = `${nodes.length ? (done / nodes.length) * 100 : 0}%`;
    // Expanding and integrating are not research: they are counted under their own word.
    const { topicRuns, quickExpandPending } = this.plugin;
    const busy = allNodes.filter(node => topicRuns.isBusy(node.path) || quickExpandPending?.has(node.path));
    const running = busy.filter(
      node => !quickExpandPending?.has(node.path) && (topicRuns.runKind?.(node.path) ?? "research") === "research"
    ).length;
    if (running) progress.createSpan({ cls: "vam-status vam-status-running", text: t("ui.researching_0", running) });
    if (busy.length > running)
      progress.createSpan({
        cls: "vam-status vam-status-running",
        text: t("ui.ai_working_0", busy.length - running)
      });
    if (plain)
      progress.createSpan({
        cls: "vam-status vam-status-running",
        text: t("ui.plain_writing_0_1", plain.done, plain.total)
      });
    const outline = this.host.cardMarks().outlineLevels.outlineProgress();
    if (outline)
      progress.createSpan({
        cls: "vam-status vam-status-running",
        text: t(
          outline.looking ? "ui.research_outline_looking_0_1" : "ui.research_outline_progress_0_1",
          outline.done,
          outline.total
        )
      });
  }
  /** A topic waiting in a batch (multi-topic or shallow research) for a free slot; it is not running yet. */
  isResearchQueued(node: MapNode): boolean {
    return !this.plugin.topicRuns.isBusy(node.path) && !!this.plugin.expansionCoordinator?.isQueued(node.path);
  }
}
