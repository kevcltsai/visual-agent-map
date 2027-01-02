import { movedPaths } from "../../core/moved-paths";
import { type ReferenceGroup } from "../../ai/reference-materials";
import { cardDepth } from "../../core/card-depth";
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
import type { ResearchLevels } from "./research-levels";
import { briefKey } from "./multi-research-request";
import { type RunAvailability } from "./run-availability";
import { type MapSession } from "./session/map-session";
import { type TopicSelection } from "./topic-selection";
import { justDoneOf } from "./just-done";
import { keptAsDraft } from "./research-report";
import { TrustResearch } from "./trust-research";
import type { NoteCheckHere } from "./note-check-view";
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
  owner(): {
    readonly noteCheck: Pick<NoteCheckHere, "off" | "startPickedCards">;
    readonly treeProof: { readonly levels: Pick<ResearchLevels, "cards"> };
  };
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
  get multiResearch(): MultiResearch {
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
    // Cards that failed in a research asked to compare its text are compared when they are tried again.
    const check = retryBatchKey !== undefined && !!this.multiResearch.batchRequests.get(retryBatchKey)?.check;
    const basis = this.runAvailability.researchCallBasis({ check }, new Set(listed));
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
            referenceGroups = await this.cardContext.readMapSourceGroups(new AbortController().signal, { each: ids });
            sourcesRead = true;
          } catch {
            // No sources: the batch runs on the topics alone.
          }
          await this.multiResearch.startMultiResearch({
            request: {
              ...request,
              ...(check ? { check: true as const } : {}),
              ...(referenceGroups.length ? { referenceGroups } : {})
            },
            retryOf: retryBatchKey,
            sourcesRead
          });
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
  /** Failed topics of a finished batch that still exist on the current map; without those whose answer waits as a draft. */
  private retryableFailures(batch: ExpansionBatchState): MapNode[] {
    if (batch.status === "running" || !this.map) return [];
    const drafts = justDoneOf(this.plugin).draftsOn(this.map.id, this.map.nodes);
    return batch.failedPaths
      .filter((_, at) => drafts.size === 0 || !keptAsDraft(batch.failures[at]))
      .map(path => this.map!.nodes.find(node => movedPaths.same(node.path, path)))
      .filter((node): node is MapNode => !!node);
  }
  /**
   * What 「重試失敗的卡片」 takes of a batch. Each card counts by its own last research: those whose 快速研究 failed are tried again
   * as one, without the cards that came out since or had a full research after it.
   */
  private toRetry(batchKey: string, batch: ExpansionBatchState): { nodes: MapNode[]; quick: boolean } {
    const failed = this.retryableFailures(batch);
    const nodes = failed.filter(node => this.wasQuickBatch(batchKey, [node]));
    if (nodes.length) return { nodes, quick: true };
    const fast = this.multiResearch.batchRequests.get(batchKey)?.settled?.researchDepth === "fast";
    return { nodes: fast ? failed.filter(node => this.notes.get(node.id)?.status === "error") : failed, quick: false };
  }
  renderRetryFailedButton(parent: HTMLElement, batchKey: string, batch: ExpansionBatchState, close?: () => void): void {
    const { nodes: failed } = this.toRetry(batchKey, batch);
    if (failed.length) {
      this.uiParts.button(parent, t("ui.retry_failed_topics", failed.length), () => {
        close?.();
        this.retryFailed(batchKey);
      });
      this.otherProviderButton(parent, failed, model => {
        close?.();
        void this.retryWithOtherProvider(failed, model, batchKey);
      });
    }
  }
  /** "Retry with <other provider>": only when {@link otherProviderTarget} has one. Never an automatic switch. */
  renderOtherProviderButton(parent: HTMLElement, nodes: MapNode[], retryBatchKey?: string): void {
    this.otherProviderButton(parent, nodes, model => void this.retryWithOtherProvider(nodes, model, retryBatchKey));
  }
  private otherProviderButton(parent: HTMLElement, nodes: MapNode[], run: (model: string) => void): void {
    const target = this.runAvailability.otherProviderTarget(nodes);
    if (!target) return;
    this.uiParts.button(parent, t("ui.retry_with_other_provider_0", this.plugin.modelLabel(target)), () => run(target));
  }
  /** Retries `nodes` with `model` for this run only (through the batch's run-once model): no setting or frontmatter is written. */
  private async retryWithOtherProvider(nodes: MapNode[], model: string, retryBatchKey?: string): Promise<void> {
    if (this.noteLoading.notesLoading()) return;
    const batchKey = retryBatchKey ?? this.quickBatchOf(nodes);
    if (batchKey && this.wasQuickBatch(batchKey, nodes)) return this.retryQuick(nodes, batchKey, model);
    this.selection.replaceMulti(nodes.map(node => node.id));
    // D4: only the model changes; the batch's requirements, sources, note style and rewrite flag are kept (each topic still
    // runs in the mode its own note stores). A batch from before this view has none kept: the map's sources are read afresh.
    const kept = this.multiResearch.batchRequests.get(retryBatchKey ?? this.runAvailability.multiResearchKey());
    // The button on one card names no batch: the kept flag is this card's only when it failed in that batch.
    const failed = retryBatchKey
      ? []
      : (this.plugin.expansionBatches.get(this.runAvailability.multiResearchKey())?.failedPaths ?? []);
    const sameBatch = retryBatchKey !== undefined || nodes.every(node => movedPaths.includes(failed, node.path));
    let referenceGroups = kept?.referenceGroups;
    let sourcesRead = false;
    if (!kept) {
      try {
        referenceGroups = await this.cardContext.readMapSourceGroups(new AbortController().signal, {
          each: nodes.map(node => node.id)
        });
        sourcesRead = true;
      } catch {
        referenceGroups = undefined;
      }
    }
    await this.multiResearch.startMultiResearch({
      request: {
        requirements: kept?.requirements ?? "",
        ...(kept?.noOwnRequest ? { noOwnRequest: true as const } : {}),
        ...(kept?.noteStyle ? { noteStyle: kept.noteStyle } : {}),
        ...(sameBatch && kept?.rewrite ? { rewrite: true } : {}),
        ...(sameBatch && kept?.check ? { check: true as const } : {}),
        ...(sameBatch && kept?.settled ? { settled: kept.settled } : {}),
        ...(referenceGroups?.length ? { referenceGroups } : {}),
        model
      },
      retryOf: retryBatchKey,
      userWords: kept?.userWords ?? [],
      sourcesRead
    });
  }
  /** The 快速研究 every one of these cards failed in last; the button on one card names none. */
  private quickBatchOf(nodes: readonly MapNode[]): string | undefined {
    const found = [...this.plugin.expansionBatches].filter(
      ([key, batch]) =>
        nodes.every(node => movedPaths.includes(batch.failedPaths, node.path)) && this.wasQuickBatch(key, nodes)
    );
    return found.at(-1)?.[0];
  }
  /** These cards failed in this 快速研究, and it was the last research of each. Never over a full research that came in between. */
  private wasQuickBatch(batchKey: string, nodes: readonly MapNode[]): boolean {
    const { map } = this;
    const ids = nodes.map(node => node.id);
    const kept = this.multiResearch.batchRequests.get(batchKey);
    if (!kept) return this.wereQuick(ids);
    return (
      kept.settled?.researchDepth === "fast" && !!map && ids.every(id => justDoneOf(this.plugin).wasQuick(map.id, id))
    );
  }
  private wereQuick(ids: readonly string[]): boolean {
    const { map } = this;
    if (!map || !ids.length) return false;
    return ids.every(id => {
      const note = this.notes.get(id);
      return !!note && cardDepth(note) < 2 && justDoneOf(this.plugin).wasQuick(map.id, id);
    });
  }
  /** A 快速研究 that did not come out is tried again as one, with all it was asked for; `model`: with that one instead. */
  private async retryQuick(nodes: readonly MapNode[], batchKey: string, model?: string): Promise<void> {
    const ids = nodes.map(node => node.id);
    const kept = this.multiResearch.batchRequests.get(batchKey);
    await this.host.owner().treeProof.levels.cards(ids, {
      key: briefKey(this.session.path, ids),
      again: { requirements: "", ...kept, ...(model ? { model } : {}) },
      retryOf: batchKey,
      ...(kept?.referenceGroups?.length ? { referenceGroups: kept.referenceGroups } : {})
    });
  }
  /** Selects the failed topics and opens the multi-research dialog so the owner can pick another model. */
  private retryFailed(batchKey: string): void {
    const batch = this.plugin.expansionBatches.get(batchKey);
    if (!batch) return;
    const { nodes: failed, quick } = this.toRetry(batchKey, batch);
    if (!failed.length) return;
    if (quick) return void this.retryQuick(failed, batchKey);
    this.selection.retryFailed(failed.map(node => node.id));
    if (!this.host.closed()) this.host.render();
    this.openMultiResearch(batchKey);
  }
  /** 「再研究」: a quick research again when that is what did not come out, else the research window with that card, or with all of several. */
  researchAgain(...ids: string[]): void {
    if (this.wereQuick(ids))
      return void this.host.owner().treeProof.levels.cards(ids, { key: briefKey(this.session.path, ids) });
    this.selection.retryFailed(ids);
    if (!this.host.closed()) this.host.render();
    this.openMultiResearch();
  }
  /**
   * The ways to try the failed cards of the list again. Cards that failed in a 快速研究 have them from wherever it was started: several
   * together, each with all that was asked for it. `close`: the list goes away, as the work is on the cards now.
   */
  renderRetry(parent: HTMLElement, close: () => void): void {
    const key = this.runAvailability.multiResearchKey();
    const batch = this.plugin.expansionBatches.get(key);
    const own = batch && this.toRetry(key, batch);
    if (batch && own?.nodes.length && !own.quick) return this.renderRetryFailedButton(parent, key, batch, close);
    const taken = new Set<string>();
    // The newest batch first: a card that failed in two of them is tried again once, as it was asked for last.
    const failed = [...this.plugin.expansionBatches].reverse().flatMap(([batchKey, one]) => {
      const { nodes, quick } = this.toRetry(batchKey, one);
      // One that came out since is no failure any more.
      const still = nodes.filter(
        node => !taken.has(node.id) && (batchKey === key || this.notes.get(node.id)?.status === "error")
      );
      if (!quick || !still.length) return [];
      for (const { id } of still) taken.add(id);
      return [{ batchKey, nodes: still }];
    });
    const all = failed.flatMap(({ nodes }) => nodes);
    if (!all.length) return;
    // One card has its 「再研究」 in its own row.
    if (all.length < 2 && !failed.some(({ batchKey }) => batchKey === key)) return;
    const again = (model?: string): void => {
      close();
      for (const { batchKey, nodes } of failed) void this.retryQuick(nodes, batchKey, model);
    };
    this.uiParts.button(parent, t("ui.retry_failed_topics", all.length), () => again());
    this.otherProviderButton(parent, all, again);
  }
}
