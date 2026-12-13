import { type MapSession } from "./session/map-session";
import { type CardPaintPass } from "./card-paint-pass";
import { type CardRuns } from "./card-runs";
import { type ResearchStageClock } from "./research-stage-clock";
import { type ResearchStatus } from "./research-status";
import { type TopicSelection } from "./topic-selection";
import { type UiParts } from "./ui-parts";
import { type ResearchProgress } from "./research-progress";
import { type Note } from "../../repository";
import { type MapNode, type MapDocument } from "../../map-model";
import { t, topicStatusLabel } from "../../i18n";
import { isAiCard } from "./prompt-run";
import { cardFailure } from "../../ai/plain-error";
import type VisualAgentMapPlugin from "../../main";

export interface CardRunFaceHost {
  session(): MapSession;
  plugin(): VisualAgentMapPlugin;
  cardPaintPass(): CardPaintPass;
  cardRuns(): CardRuns;
  researchStageClock(): ResearchStageClock;
  researchStatus(): ResearchStatus;
  selection(): TopicSelection;
  uiParts(): UiParts;
  /** Who the runner's synthesis state is kept for: the view this card is drawn in. */
  runOwner(): object;
  cardShowsSources(progress: ResearchProgress | undefined, note: Note | undefined): progress is ResearchProgress;
  openNodePanel(node: MapNode, mode: "structure" | "proposals"): void;
  retrySynthesis(node: MapNode): void;
  discardSynthesis(node: MapNode): void;
}

/** What one paint of the card already worked out, and the lists the card shows its failures from. */
export interface CardRunPaint {
  header: HTMLElement;
  tools: HTMLElement;
  errorDetails: string[];
  technicalDetails: string[];
  research: ResearchProgress | undefined;
  batch: ReturnType<VisualAgentMapPlugin["expansionBatches"]["get"]>;
  merging: boolean;
  active: boolean;
  queued: boolean;
}

/** What AI work on a topic adds to its card: the status pill, and the stop, retry and suggestion buttons. */
export class CardRunFace {
  constructor(private readonly host: CardRunFaceHost) {}
  private get map(): MapDocument | null {
    return this.host.session().map;
  }
  private get path(): string {
    return this.host.session().path;
  }
  private get notes(): Map<string, Note> {
    return this.host.session().notes;
  }
  private get plugin(): VisualAgentMapPlugin {
    return this.host.plugin();
  }
  private get cardPaintPass(): CardPaintPass {
    return this.host.cardPaintPass();
  }
  private get cardRuns(): CardRuns {
    return this.host.cardRuns();
  }
  private get researchStageClock(): ResearchStageClock {
    return this.host.researchStageClock();
  }
  private get researchStatus(): ResearchStatus {
    return this.host.researchStatus();
  }
  private get selection(): TopicSelection {
    return this.host.selection();
  }
  private get uiParts(): UiParts {
    return this.host.uiParts();
  }
  private cardShowsSources(
    progress: ResearchProgress | undefined,
    note: Note | undefined
  ): progress is ResearchProgress {
    return this.host.cardShowsSources(progress, note);
  }
  private openNodePanel(node: MapNode, mode: "structure" | "proposals"): void {
    this.host.openNodePanel(node, mode);
  }
  private retrySynthesis(node: MapNode): void {
    this.host.retrySynthesis(node);
  }
  private discardSynthesis(node: MapNode): void {
    this.host.discardSynthesis(node);
  }
  /** Draws the status pill and returns its words, which the card's accessible name repeats. */
  paintStatus(
    header: HTMLElement,
    note: Note | undefined,
    research: ResearchProgress | undefined,
    merging: boolean,
    active: boolean,
    queued: boolean
  ): string {
    const statusText = research
      ? this.researchStageClock.researchStageText(research, !this.cardShowsSources(research, note))
      : merging
        ? t("ui.merging")
        : active
          ? t("ui.ai_running")
          : queued
            ? t("ui.research_queued")
            : note?.status === "completed"
              ? t("ui.researched")
              : note
                ? topicStatusLabel(note.status, this.plugin.settings.language)
                : t("ui.note_missing");
    // An unresearched topic (idea, not running or queued) has nothing to say, so it earns no pill; researched, running,
    // queued, error and the rest do. Screen readers hear the status through the card label either way.
    // An AI card says its state with one glyph by its name (paintPromptState), never a pill.
    if (isAiCard(note)) {
      /* nothing here */
    } else if (research) {
      const chip = header.createSpan({ cls: "vam-status vam-status-running" });
      // Not a live region: this card is rebuilt on every render. Stage changes go through the view's announcer.
      const stageEl = chip.createSpan({ cls: "vam-research-stage", text: statusText });
      stageEl.setAttr("title", statusText);
      const elapsedEl = chip.createSpan({
        cls: "vam-research-elapsed",
        text: this.researchStageClock.researchElapsedText(research.startedAt)
      });
      elapsedEl.setAttr("aria-hidden", "true");
      this.researchStageClock.trackResearchElapsed(elapsedEl, research.startedAt);
      if (research.slow)
        header.createSpan({ cls: "vam-status vam-research-slow", text: t("ui.research_slow_waiting") });
    } else if (!note || (note.status !== "idea" && note.status !== "completed") || active || queued) {
      const chip = header.createSpan({
        cls: `vam-status vam-status-${active ? "running" : queued ? "queued" : (note?.status ?? "error")}`,
        text: statusText
      });
      if (active) chip.setAttr("role", "status");
    }
    return statusText;
  }
  paintRuns(node: MapNode, note: Note | undefined, paint: CardRunPaint): void {
    const { header, tools, errorDetails, technicalDetails, research, batch, merging, active, queued } = paint;
    if (batch) {
      const currentNode = batch.currentPath ? this.map?.nodes.find(item => item.path === batch.currentPath) : undefined;
      const currentTitle = currentNode ? this.notes.get(currentNode.id)?.title : undefined;
      const label = this.researchStatus.batchProgressLabel(
        t("ui.shallow_research_counts", batch.succeeded, batch.total),
        batch,
        currentTitle ? t("ui.shallow_research_current", currentTitle) : undefined
      );
      // A batch that finished without a failure says nothing: the card face carries no success label.
      if (batch.status === "running" || batch.failures.length)
        header.createSpan({
          cls: `vam-status vam-status-${batch.status === "running" ? "running" : "error"}`,
          text: label
        });
      if (batch.status === "running")
        this.uiParts
          .button(header, t("ui.stop_research"), () => this.plugin.expansionCoordinator.stop(node.path))
          .addClass("vam-node-stop");
      if (batch.failures.length) {
        const failure = header.createSpan({
          cls: "vam-status vam-status-error",
          text: `${batch.failures.length} ${t("ui.failed")}`
        });
        failure.setAttr("title", batch.failures.join("\n"));
        for (const raw of batch.failures) {
          const failure = cardFailure(raw);
          errorDetails.push(failure.text);
          if (failure.technical) technicalDetails.push(failure.technical);
        }
      }
      this.researchStatus.renderRetryFailedButton(tools, node.path, batch);
    }
    const parentNode = node.parentId ? this.cardPaintPass.mapNodeById(node.parentId) : undefined;
    const batchChild = !!parentNode && !!this.plugin.expansionCoordinator?.isRunning(parentNode.path);
    const stop = this.cardRuns.headerStop(node, batchChild);
    if (stop) this.uiParts.button(header, t(stop.label), stop.abort).addClass("vam-node-stop");
    if (research?.slow && research.resend)
      this.uiParts.button(header, t("ui.research_resend"), () =>
        this.plugin.researchProgress.get(node.path)?.resend?.()
      );
    if (research?.stage === "charts")
      this.uiParts
        .button(header, t("ui.stop_adding_charts"), () => this.plugin.abortChartJobs(node.path))
        .addClass("vam-node-stop");
    const pendingCount = this.plugin.topicRuns.pending(node.path)?.length ?? 0;
    if (pendingCount && !this.selection.state.multiSelectMode)
      this.uiParts
        .button(tools, t("ui.view_0_expansion_suggestions", pendingCount), () => this.openNodePanel(node, "proposals"))
        .addClass("vam-badge-new");
    // A research that failed with a provider error (quota, login, unavailable model) offers one retry on the other provider.
    if (
      note?.status === "error" &&
      !this.selection.state.multiSelectMode &&
      !active &&
      !queued &&
      !research &&
      !merging
    )
      this.researchStatus.renderOtherProviderButton(tools, [node]);
    const synthesis = this.plugin.topicRuns.synthesis.syntheses(this.host.runOwner()).topics.get(node.path);
    if (synthesis && synthesis.mapPath === this.path && !this.selection.state.multiSelectMode) {
      if (synthesis.state === "running") {
        if (synthesis.progress) header.createSpan({ cls: "vam-status vam-status-running", text: synthesis.progress });
        this.uiParts
          .button(header, t("ui.stop_research"), () =>
            this.plugin.topicRuns.synthesis.stopSynthesis(this.host.runOwner(), node.path)
          )
          .addClass("vam-node-stop");
      } else if (synthesis.state !== "directions") {
        header.createSpan({
          cls: "vam-status vam-status-error",
          text: synthesis.state === "cancelled" ? t("ui.ai_task_cancelled") : t("ui.failed"),
          attr: { title: synthesis.progress }
        });
        this.uiParts.button(tools, t("ui.try_again"), () => this.retrySynthesis(node));
        this.uiParts.button(tools, t("ui.discard_synthesis"), () => this.discardSynthesis(node));
      }
    }
  }
}
