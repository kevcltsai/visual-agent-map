import { type ReferenceGroup } from "../../ai/reference-materials";
import { researchBatchCalls } from "../../core/research-calls";
import { groupByRoot } from "../../core/research-plan";
import { t } from "../../i18n";
import type VisualAgentMapPlugin from "../../main";
import type { MapNode } from "../../map-model";
import { type CardTaskContext } from "./card-task-context";
import { type ExpansionBatchState } from "./expansion-batch";
import { type MultiResearch } from "./multi-research";
import { MultiResearchModal } from "./multi-research-modal";
import { type NoteLoading } from "./note-loading";
import { type RunAvailability } from "./run-availability";
import { type MapSession } from "./session/map-session";
import { type TopicSelection } from "./topic-selection";
import { TrustResearch } from "./trust-research";
import { type UiParts } from "./ui-parts";

/** What the several-topic research and its retries need from the map view. */
export interface ResearchStatusHost {
  session(): MapSession;
  selection(): TopicSelection;
  plugin(): VisualAgentMapPlugin;
  runAvailability(): RunAvailability;
  cardContext(): CardTaskContext;
  multiResearch(): MultiResearch;
  uiParts(): UiParts;
  noteLoading(): NoteLoading;
  closed(): boolean;
  render(): void;
}

/** The several-topic research: its dialog, its status bar, the failure counts and both retry buttons. */
export class ResearchStatus {
  /** The 可信度 legend's ⓘ and the 完整研究 it starts (trust-research.ts). */
  readonly trust: TrustResearch;
  constructor(private readonly host: ResearchStatusHost) {
    this.trust = new TrustResearch(host);
  }
  private get session(): MapSession {
    return this.host.session();
  }
  private get map(): MapSession["map"] {
    return this.session.map;
  }
  private get notes(): MapSession["notes"] {
    return this.session.notes;
  }
  private get selection(): TopicSelection {
    return this.host.selection();
  }
  private get plugin(): VisualAgentMapPlugin {
    return this.host.plugin();
  }
  private get runAvailability(): RunAvailability {
    return this.host.runAvailability();
  }
  private get cardContext(): CardTaskContext {
    return this.host.cardContext();
  }
  private get multiResearch(): MultiResearch {
    return this.host.multiResearch();
  }
  private get uiParts(): UiParts {
    return this.host.uiParts();
  }
  private get noteLoading(): NoteLoading {
    return this.host.noteLoading();
  }
  openMultiResearch(retryBatchKey?: string): void {
    if (!this.map) return;
    // The final question is integrated last, never researched itself: the dialog lists the other cards only.
    const listed = [...this.selection.state.multiSelected].filter(id => !this.cardContext.isFinalQuestionId(id));
    if (!listed.length) return;
    const names = listed.flatMap(id => {
      const note = this.notes.get(id);
      return note ? [note.title] : [];
    });
    const basis = this.runAvailability.researchCallBasis({}, new Set(listed));
    const dialog = new MultiResearchModal(
      this.plugin.app,
      names,
      // At most: every topic's worst case on the settings as they are now.
      researchBatchCalls(
        [...groupByRoot(this.map.nodes, listed).values()].map(ids => ids.length),
        basis
      ),
      request =>
        void (async () => {
          // The dialog is closed while the map is written: keep the batch the dialog listed.
          const ids = [...this.selection.state.multiSelected].filter(id => !this.cardContext.isFinalQuestionId(id));
          this.selection.replaceMulti(ids);
          // The map's own source files go in as for research all and the chat; a stop or a read failure gives none.
          let referenceGroups: ReferenceGroup[] = [];
          let sourcesRead = false;
          try {
            referenceGroups = await this.cardContext.readMapSourceGroups(new AbortController().signal);
            sourcesRead = true;
          } catch {
            // No sources: the batch runs on the topics alone.
          }
          await this.multiResearch.startMultiResearch(
            { ...request, ...(referenceGroups.length ? { referenceGroups } : {}) },
            retryBatchKey,
            undefined,
            undefined,
            undefined,
            undefined,
            undefined,
            undefined,
            { sourcesRead }
          );
        })(),
      this.uiParts.fieldLinks(),
      names.length >= 2 ||
        (retryBatchKey !== undefined && this.multiResearch.batchRequests.get(retryBatchKey)?.rewrite === true)
    );
    this.uiParts.openMapModal(dialog);
  }
  /** Counts that cannot be misread: succeeded of total, failures, optional current topic and stopped marker. */
  batchProgressLabel(counts: string, batch: ExpansionBatchState, current?: string): string {
    return [
      counts,
      batch.failures.length ? t("ui.batch_failed_count", batch.failures.length) : "",
      batch.status === "running" ? (current ?? "") : "",
      batch.status === "stopped" ? t("ui.shallow_research_stopped") : ""
    ]
      .filter(Boolean)
      .join(" · ");
  }
  /** Failed topics of a finished batch that still exist on the current map. */
  private retryableFailures(batch: ExpansionBatchState): MapNode[] {
    if (batch.status === "running" || !this.map) return [];
    return batch.failedPaths
      .map(path => this.map!.nodes.find(node => node.path === path))
      .filter((node): node is MapNode => !!node);
  }
  renderRetryFailedButton(parent: HTMLElement, batchKey: string, batch: ExpansionBatchState): void {
    const failed = this.retryableFailures(batch);
    if (failed.length) {
      this.uiParts.button(parent, t("ui.retry_failed_topics", failed.length), () => this.retryFailed(batchKey));
      this.renderOtherProviderButton(parent, failed, batchKey);
    }
  }
  /** "Retry with <other provider>": only when {@link otherProviderTarget} has one. Never an automatic switch. */
  renderOtherProviderButton(parent: HTMLElement, nodes: MapNode[], retryBatchKey?: string): void {
    const target = this.runAvailability.otherProviderTarget(nodes);
    if (!target) return;
    this.uiParts.button(
      parent,
      t("ui.retry_with_other_provider_0", this.plugin.modelLabel(target)),
      () => void this.retryWithOtherProvider(nodes, target, retryBatchKey)
    );
  }
  /** Retries `nodes` with `model` for this run only (through the batch's run-once model): no setting or frontmatter is written. */
  private async retryWithOtherProvider(nodes: MapNode[], model: string, retryBatchKey?: string): Promise<void> {
    if (this.noteLoading.notesLoading()) return;
    this.selection.replaceMulti(nodes.map(node => node.id));
    // D4: only the model changes; the batch's requirements, sources, note style and rewrite flag are kept (each topic still
    // runs in the mode its own note stores). A batch from before this view has none kept: the map's sources are read afresh.
    const kept = this.multiResearch.batchRequests.get(retryBatchKey ?? this.runAvailability.multiResearchKey());
    // The button on one card names no batch: the kept flag is this card's only when it failed in that batch.
    const failed = retryBatchKey
      ? []
      : (this.plugin.expansionBatches.get(this.runAvailability.multiResearchKey())?.failedPaths ?? []);
    const sameBatch = retryBatchKey !== undefined || nodes.every(node => failed.includes(node.path));
    let referenceGroups = kept?.referenceGroups;
    let sourcesRead = false;
    if (!kept) {
      try {
        referenceGroups = await this.cardContext.readMapSourceGroups(new AbortController().signal);
        sourcesRead = true;
      } catch {
        referenceGroups = undefined;
      }
    }
    await this.multiResearch.startMultiResearch(
      {
        requirements: kept?.requirements ?? "",
        ...(kept?.noteStyle ? { noteStyle: kept.noteStyle } : {}),
        ...(sameBatch && kept?.rewrite ? { rewrite: true } : {}),
        ...(sameBatch && kept?.settled ? { settled: kept.settled } : {}),
        ...(referenceGroups?.length ? { referenceGroups } : {}),
        model
      },
      retryBatchKey,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      { userWords: kept?.userWords ?? [], sourcesRead }
    );
  }
  /** Selects the failed topics and opens the multi-research dialog so the owner can pick another model. */
  private retryFailed(batchKey: string): void {
    const batch = this.plugin.expansionBatches.get(batchKey);
    if (!batch) return;
    const failed = this.retryableFailures(batch);
    if (!failed.length) return;
    this.selection.retryFailed(failed.map(node => node.id));
    if (!this.host.closed()) this.host.render();
    this.openMultiResearch(batchKey);
  }
  /** Status bar under the toolbar (same place and look as the AIM status bar) with progress, Stop, and Retry/Dismiss after failures. */
  renderMultiResearchStatus(parent: HTMLElement): void {
    const key = this.runAvailability.multiResearchKey();
    const state = this.plugin.expansionBatches.get(key);
    if (!state) return;
    const running = state.status === "running";
    if (!running && !state.failures.length) return;
    const bar = parent.createDiv(`vam-aim-statusbar vam-multi-research-statusbar${running ? " is-active" : ""}`);
    bar.setAttr("aria-live", "polite");
    // Several topics run at once: the bar counts them and names the first two, which change as topics finish
    // (owner pick, mockup 甲, 2026-11-15). One running topic is named alone, as before.
    const names = state.runningPaths
      .map(path => this.map?.nodes.find(node => node.path === path))
      .map(node => (node ? this.notes.get(node.id)?.title : undefined))
      .filter((name): name is string => !!name);
    const runningLabel = this.multiResearch.planningBatches.has(key)
      ? t("ui.research_plan_running")
      : names.length > 1
        ? t(
            state.runningPaths.length > 2 ? "ui.multi_research_running_names_more" : "ui.multi_research_running_names",
            state.runningPaths.length,
            names.slice(0, 2).join(t("ui.list_separator"))
          )
        : names[0];
    bar.createSpan({ cls: "vam-aim-status-title", text: t("ui.multi_research") });
    bar.createSpan({
      cls: `vam-aim-status-value ${running ? "vam-status-running" : "vam-status-error"}`,
      text: this.batchProgressLabel(
        t(running ? "ui.multi_research_progress" : "ui.multi_research_ended", state.succeeded, state.total),
        state,
        runningLabel
      )
    });
    if (running) this.uiParts.button(bar, t("ui.stop_research"), () => this.multiResearch.stopMultiResearch());
    else {
      this.renderRetryFailedButton(bar, key, state);
      const dismiss = this.uiParts.button(bar, "×", () => {
        this.plugin.expansionBatches.delete(key);
        if (!this.host.closed()) this.host.render();
      });
      dismiss.setAttr("aria-label", t("ui.dismiss"));
    }
  }
}
