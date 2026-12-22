import { type Menu } from "obsidian";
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
  /** The view: `revealPath` opens folded branches, selects the card and centres it. */
  owner(): { revealPath(path: string): Promise<boolean>; readonly uiParts: { newMenu(): Menu } };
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
  /** Researched topics. One that runs again or waits for its turn is not done, so the count is never full while work is left. */
  private researchedCount(nodes: readonly MapNode[]): number {
    return nodes.filter(
      node =>
        this.notes.get(node.id)?.status === "completed" && !this.isResearching(node) && !this.isResearchQueued(node)
    ).length;
  }
  private isResearching(node: MapNode): boolean {
    return (
      this.plugin.topicRuns.isBusy(node.path) ||
      !!this.plugin.quickExpandPending?.has(node.path) ||
      // The note is written, its diagrams are still being added.
      !!this.plugin.topicRuns.charts?.chartJobs.has(node.path)
    );
  }
  /** Of the cards at work: those that expand or integrate. */
  private isOtherWork(node: MapNode): boolean {
    const kind = this.plugin.topicRuns.runKind?.(node.path) ?? "research";
    return !!this.plugin.quickExpandPending?.has(node.path) || kind !== "research";
  }
  /** The questions a researched card's note already lists as still to check (read only). */
  private openQuestionCount(node: MapNode): number {
    const note = this.notes.get(node.id);
    return note?.status === "completed" ? openQuestionsFor(node.id, note.detail).length : 0;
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
    // A button in the meter keeps the keyboard when the meter is drawn again.
    const buttons = Array.from(old.querySelectorAll<HTMLElement>(".vam-research-progress-open"));
    const held = buttons.indexOf(old.ownerDocument?.activeElement as HTMLElement);
    this.renderResearchProgress(toolbar, plain);
    const fresh = toolbar.lastElementChild!;
    old.replaceWith(fresh);
    if (held >= 0) fresh.querySelectorAll<HTMLElement>(".vam-research-progress-open")[held]?.focus();
  }
  /** `plain`: how far 全部改寫 is, shown where research shows how many it runs; so is 深摘要. The view leaves the meter out while a picture book shows its own bar. */
  renderResearchProgress(parent: HTMLElement, plain: { done: number; total: number } | null): void {
    const allNodes = this.map?.nodes ?? [];
    // Book cards are not researched: the progress counts the research tree only.
    const nodes = withoutBookTrees(allNodes);
    const done = this.researchedCount(nodes);
    const failed = nodes.filter(
      node => this.notes.get(node.id)?.status === "error" && !this.isResearching(node) && !this.isResearchQueued(node)
    );
    const asking = nodes.map(node => ({ node, count: this.openQuestionCount(node) })).filter(({ count }) => count > 0);
    const progress = parent.createDiv("vam-research-progress");
    // Full means finished (owner 2026-12-22): with questions still to check, a full count gives way to what is left.
    if (nodes.length && (done < nodes.length || !asking.length)) this.renderCount(progress, done, nodes.length);
    const titleOf = (node: MapNode): string => this.notes.get(node.id)?.title ?? node.path;
    if (failed.length)
      this.renderLeft(
        progress,
        t("ui.research_progress_failed_0", failed.length),
        t("ui.research_progress_failed_hint"),
        failed.map(node => ({ node, text: titleOf(node) }))
      );
    if (asking.length)
      this.renderLeft(
        progress,
        t(
          "ui.research_progress_open_0",
          asking.reduce((sum, { count }) => sum + count, 0)
        ),
        t("ui.research_progress_open_hint"),
        asking.map(({ node, count }) => ({ node, text: t("ui.research_left_open_0_1", titleOf(node), count) }))
      );
    // Expanding and integrating are not research: they are counted under their own word.
    const busy = allNodes.filter(node => this.isResearching(node));
    const running = busy.filter(node => !this.isOtherWork(node)).length;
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
  private renderCount(parent: HTMLElement, done: number, total: number): void {
    const label = t("ui.research_progress_0_of_1", done, total);
    parent.createSpan({ cls: "vam-research-progress-label", text: label });
    const track = parent.createDiv("vam-research-progress-track");
    track.setAttr("role", "progressbar");
    track.setAttr("aria-valuemin", "0");
    track.setAttr("aria-valuemax", String(total));
    track.setAttr("aria-valuenow", String(done));
    track.setAttr("aria-label", label);
    track.createDiv("vam-research-progress-fill").style.width = `${(done / total) * 100}%`;
  }
  /** What is left of one kind, as a button: it goes to the card, or lists the cards when there are several. */
  private renderLeft(parent: HTMLElement, text: string, hint: string, rows: { node: MapNode; text: string }[]): void {
    const button = parent.createEl("button", {
      cls: "vam-research-progress-open",
      text,
      attr: { type: "button", title: hint }
    });
    if (rows.length > 1) button.setAttr("aria-haspopup", "menu");
    button.addEventListener("click", () => {
      if (rows.length === 1) return void this.host.owner().revealPath(rows[0].node.path);
      const menu = this.host.owner().uiParts.newMenu();
      for (const { node, text } of rows)
        menu.addItem(item => item.setTitle(text).onClick(() => void this.host.owner().revealPath(node.path)));
      const box = button.getBoundingClientRect();
      menu.showAtPosition({ x: box.left, y: box.bottom });
    });
  }
  /** A topic waiting in a batch (multi-topic or shallow research) for a free slot; it is not running yet. */
  isResearchQueued(node: MapNode): boolean {
    return !this.plugin.topicRuns.isBusy(node.path) && !!this.plugin.expansionCoordinator?.isQueued(node.path);
  }
}
