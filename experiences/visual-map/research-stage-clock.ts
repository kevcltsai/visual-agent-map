import { movedPaths } from "../../core/moved-paths";
import { t } from "../../i18n";
import type VisualAgentMapPlugin from "../../main";
import { researchStepOf, type ResearchProgress } from "./research-progress";
import type { CardStage } from "./chat-live-stage";
import { MapCanvas } from "./map-canvas";
import { minutes, type RunClock } from "./cards-progress";
import { MapSession } from "./session/map-session";

/** What the research stage texts and their clock need from the map view. */
export interface ResearchStageClockHost {
  session(): MapSession;
  plugin(): VisualAgentMapPlugin;
  mapCanvas(): MapCanvas;
  closed(): boolean;
  fillCardPreview(summary: HTMLElement, text: string): void;
}

/** What a running research shows: its stage text and spoken announcement, the elapsed seconds, and the task bar's preview. */
export class ResearchStageClock {
  /** What each card last showed of its research progress; a different signature means the card must be redrawn. */
  readonly researchSigs = new Map<string, string>();
  private researchElapsed = new Map<HTMLElement, number>();
  /** Lines that change with time but are no stopwatch (a time-left estimate); null leaves the line as it is. */
  private timedTexts = new Map<HTMLElement, () => string | null>();
  private researchTick: number | null = null;
  readonly announcedStages = new Map<string, string>();
  /** The stage the announcer holds now, and whose it is. */
  private spoken: { key: string; text: string } | null = null;
  /** The unsaved-summary line of each synthesis/merge status bar (a plain element outside every live region). */
  private taskPreviewEls = new Map<string, HTMLElement>();
  constructor(private readonly host: ResearchStageClockHost) {}
  private get session(): MapSession {
    return this.host.session();
  }
  private get plugin(): VisualAgentMapPlugin {
    return this.host.plugin();
  }
  private get mapCanvas(): MapCanvas {
    return this.host.mapCanvas();
  }
  private get closed(): boolean {
    return this.host.closed();
  }
  /** The view is closing: the one-second tick stops and what was last shown is dropped. */
  stop(): void {
    if (this.researchTick !== null) window.clearInterval(this.researchTick);
    this.researchTick = null;
    this.researchElapsed.clear();
    this.timedTexts.clear();
    this.researchSigs.clear();
    this.taskPreviewEls.clear();
  }
  /** Speaks a stage (or the slow notice) once, when it changes. The streaming preview never goes through here. */
  announceResearchStage(path: string): void {
    const node = this.session.map?.nodes.find(item => movedPaths.same(item.path, path));
    this.announceStage(path, (node && this.session.notes.get(node.id)?.title) ?? path);
  }
  /** The work of `key` has ended. The announcer keeps its text, so 「waiting for the model」 would still be read there. */
  hush(key: string): void {
    this.announcedStages.delete(key);
    const announcer = this.mapCanvas.announcer;
    if (this.spoken?.key === key && announcer?.textContent === this.spoken.text) announcer.setText("");
  }
  announceStage(key: string, title: string): void {
    const progress = this.plugin.researchProgress?.get(key);
    if (!progress) {
      this.hush(key);
      return;
    }
    const signature = `${progress.stage}|${progress.slow ? 1 : 0}|${this.researchStepText(progress)}`;
    if (this.announcedStages.get(key) === signature) return;
    this.announcedStages.set(key, signature);
    const text = t(
      "ui.research_announcement_0_1",
      title,
      this.withStep(progress, progress.slow ? t("ui.research_slow_waiting") : this.researchStageText(progress))
    );
    this.spoken = { key, text };
    this.mapCanvas.announcer?.setText(text);
  }
  /** The live region that says the stages, outside contentEl, which every render empties. */
  startAnnouncer(container: HTMLElement | undefined): void {
    // Test doubles without a container simply have no announcer.
    const el = container?.createDiv({
      cls: "vam-sr-only",
      attr: { role: "status", "aria-live": "polite", "aria-atomic": "true" }
    });
    this.mapCanvas.announcer = el ?? null;
    this.announcedStages.clear();
  }
  researchSig(progress: ResearchProgress | undefined): string {
    return progress
      ? // The pages stand with the query: both only change words. The query's own "|" is replaced, so that the fields after it (compared by the in-place patch) split cleanly.
        [
          progress.stage,
          `${progress.pages ? `${progress.pages}¦` : ""}${(progress.query ?? "").replaceAll("|", "¦")}`,
          progress.slow ? 1 : 0,
          progress.resend ? 1 : 0
        ].join("|") +
          (progress.model ? `|${progress.model}` : "") +
          (researchStepOf(progress) ? `|${this.researchStepText(progress)}` : "")
      : "";
  }
  /**
   * "1 of 4 steps done" for a research that counts its steps; "" otherwise (one step, charts, synthesis, merge). The step in work is
   * not counted, so a running card never reads 4 of 4.
   */
  researchStepText(progress: ResearchProgress): string {
    const at = researchStepOf(progress);
    return at ? t("ui.research_step_0_1", at.index - 1, at.total) : "";
  }
  /** A status text with the step in front, for the card's name and the spoken announcement. */
  withStep(progress: ResearchProgress, text: string): string {
    const step = this.researchStepText(progress);
    return step ? t("ui.research_step_with_stage_0_1", step, text) : text;
  }
  researchStageText(progress: ResearchProgress, withQuery = true): string {
    const stage = this.researchStageName(progress, withQuery);
    const withModel = progress.model
      ? t("ui.progress_stage_with_model_0_1", stage, this.plugin.modelLabel(progress.model))
      : stage;
    return progress.style ? `${withModel} · ${progress.style}` : withModel;
  }
  /** What the card `id` says of the research that runs on it, for the chat window; null while none does. */
  cardStage(id: string): CardStage | null {
    const card = this.session.map?.nodes.find(node => node.id === id);
    if (!card) return null;
    const progress = this.plugin.researchProgress?.get(card.path);
    if (!progress)
      return this.plugin.topicRuns.noteRuns.has(card.path, "queued")
        ? { text: t("ui.research_queued"), pages: 0, startedAt: Date.now() }
        : null;
    const { pages = 0, startedAt, slow, resend } = progress;
    return { text: this.chatStageText(progress), pages, startedAt, slow, resend };
  }
  /** The same stage and model for the chat window: no search words and no note style, its line is short. */
  private chatStageText(progress: ResearchProgress): string {
    return this.researchStageText({ ...progress, style: undefined }, false);
  }
  private researchStageName(progress: ResearchProgress, withQuery = true): string {
    // Looking up is one long step of the count: the pages say that it moves.
    const pages = progress.pages ? t("ui.research_pages_read_0", progress.pages) : "";
    switch (progress.stage) {
      case "searching": {
        const searching =
          progress.query && withQuery
            ? t("ui.research_stage_searching_0", progress.query)
            : t("ui.research_stage_searching");
        return pages ? t("ui.research_step_with_stage_0_1", pages, searching) : searching;
      }
      case "reading":
        return pages || t("ui.research_stage_reading");
      case "writing":
        return t("ui.research_stage_writing");
      case "charts":
        return t("ui.research_stage_charts");
      case "proof":
        return t("ui.research_stage_proof");
      case "image":
        return t("ui.research_stage_image");
      default:
        return t("ui.research_stage_waiting");
    }
  }
  researchElapsedText(startedAt: number): string {
    // The stage is a separate element (the screen-reader announcement), so only the separator and the clock are here.
    return t("ui.aim_stage_with_elapsed_0_1", "", minutes(Date.now() - startedAt));
  }
  trackResearchElapsed(element: HTMLElement, startedAt: number): void {
    this.researchElapsed.set(element, startedAt);
    this.startTick();
  }
  trackText(element: HTMLElement, text: () => string | null): void {
    this.timedTexts.set(element, text);
    this.startTick();
  }
  /**
   * 「・1:23」 after the words of a run, or that it may be stuck. Of its own element, hidden from screen readers: it changes every second.
   * `brief`: only a few words fit; `quiet` is told the sentence they stand for, null while there is none.
   */
  showRun(after: HTMLElement, clock: RunClock | null | undefined, brief?: (quiet: string | null) => void): void {
    if (!clock) return;
    const text = (): string => {
      brief?.(clock.quiet());
      return t("ui.aim_stage_with_elapsed_0_1", "", brief ? clock.brief() : clock.words());
    };
    const el = after.createSpan({ cls: "vam-run-clock", text: text(), attr: { "aria-hidden": "true" } });
    this.trackText(el, text);
  }
  private startTick(): void {
    if (this.researchTick === null) this.researchTick = window.setInterval(() => this.tickResearch(), 1000);
  }
  /** Brings the lines that change with time up to date now, without waiting for the second. */
  tickTexts(): void {
    for (const [element, text] of [...this.timedTexts]) {
      if (this.closed || !element.isConnected) this.timedTexts.delete(element);
      else {
        const next = text();
        if (next !== null && next !== element.textContent) element.setText(next);
      }
    }
  }
  /** One-second tick: rewrite only the elapsed texts, never the cards; stops when none is left on screen. */
  private tickResearch(): void {
    for (const [element, startedAt] of [...this.researchElapsed]) {
      if (this.closed || !element.isConnected) this.researchElapsed.delete(element);
      else element.setText(this.researchElapsedText(startedAt));
    }
    this.tickTexts();
    if (!this.researchElapsed.size && !this.timedTexts.size && this.researchTick !== null) {
      window.clearInterval(this.researchTick);
      this.researchTick = null;
    }
  }
  /** Stage text, seconds and the preview line under a synthesis or merge status bar. */
  renderTaskProgress(bar: HTMLElement, parent: HTMLElement, key: string): void {
    const progress = this.plugin.researchProgress?.get(key);
    if (!progress) {
      this.researchSigs.delete(key);
      this.taskPreviewEls.delete(key);
      return;
    }
    this.researchSigs.set(key, this.researchSig(progress));
    // Both are hidden from screen readers: the stage is spoken by the view's announcer, and the seconds tick every second.
    const stageEl = bar.createSpan({ cls: "vam-research-stage", text: this.researchStageText(progress) });
    stageEl.setAttr("aria-hidden", "true");
    const elapsedEl = bar.createSpan({
      cls: "vam-research-elapsed",
      text: this.researchElapsedText(progress.startedAt)
    });
    elapsedEl.setAttr("aria-hidden", "true");
    this.trackResearchElapsed(elapsedEl, progress.startedAt);
    // A sibling of the bar, not inside it: the live region never reads the streaming text.
    const preview = parent.createDiv({ cls: "vam-task-preview" });
    this.taskPreviewEls.set(key, preview);
    this.paintTaskPreview(key);
  }
  /** Plain text only (never Markdown) and no render: the summary being written, which nothing has saved yet. */
  paintTaskPreview(key: string): void {
    const element = this.taskPreviewEls.get(key);
    if (!element) return;
    const text = this.plugin.researchProgress?.get(key)?.preview?.summary;
    element.hidden = !text;
    // With nothing to open, the line has no key for it.
    element.closest(".vam-run")?.toggleClass("has-details", !!text);
    if (!text) {
      if (element.hasClass("is-preview")) {
        element.removeClass("is-preview");
        element.empty();
      }
      return;
    }
    if (!element.hasClass("is-preview")) this.host.fillCardPreview(element, text);
    else element.querySelector<HTMLElement>(".vam-card-preview-text")?.setText(text);
  }
}
