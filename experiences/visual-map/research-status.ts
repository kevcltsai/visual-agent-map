import { cardDepth } from "../../core/card-depth";
import { t } from "../../i18n";
import type VisualAgentMapPlugin from "../../main";
import type { MapNode } from "../../map-model";
import { type CardTaskContext } from "./card-task-context";
import { type ExpansionBatchState } from "./expansion-batch";
import { type MultiResearch } from "./multi-research";
import type { ResearchBar } from "./research-bar";
import type { ResearchLevels } from "./research-levels";
import type { BriefOwn } from "./research-all-control";
import { briefKey, onceRequest, onceWords } from "./multi-research-request";
import { type NoteLoading } from "./note-loading";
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
    readonly treeProof: { readonly levels: Pick<ResearchLevels, "card" | "cards"> };
    readonly researchBar: Pick<ResearchBar, "chooseAgain">;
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
  /**
   * Retries `nodes` with `model` for this run only (through the batch's run-once model): no setting or frontmatter is written. What
   * the cards failed in is what they are tried in: a quick research stays a quick one, with its words, note style and sources.
   */
  private async retryWithOtherProvider(nodes: MapNode[], model: string, retryBatchKey?: string): Promise<void> {
    if (this.noteLoading.notesLoading()) return;
    const ids = nodes.map(node => node.id);
    const batchKey = retryBatchKey ?? this.failedIn(nodes);
    const kept = this.multiResearch.batchRequests.get(batchKey ?? this.runAvailability.multiResearchKey());
    if (batchKey && kept?.settled?.researchDepth === "fast") return this.retryQuick(ids, model, batchKey, kept);
    this.selection.replaceMulti(ids);
    // D4: only the model changes; the batch's requirements, sources, note style and rewrite flag are kept (each topic still
    // runs in the mode its own note stores). A batch from before this view has none kept: the map's sources are read afresh.
    let referenceGroups = kept?.referenceGroups;
    let sourcesRead = false;
    if (!kept) {
      try {
        referenceGroups = await this.cardContext.readMapSourceGroups(new AbortController().signal, { each: ids });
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
        ...(kept ? onceRequest(onceWords(kept)) : {}),
        ...(batchKey && kept?.rewrite ? { rewrite: true } : {}),
        ...(batchKey && kept?.check ? { check: true as const } : {}),
        ...(referenceGroups?.length ? { referenceGroups } : {}),
        model
      },
      retryOf: retryBatchKey,
      userWords: kept?.userWords ?? [],
      sourcesRead
    });
  }
  /** The batch every one of these cards failed in last; the button on one card names none. */
  private failedIn(nodes: readonly MapNode[]): string | undefined {
    const found = [...this.plugin.expansionBatches].filter(
      ([key, batch]) =>
        this.multiResearch.batchRequests.has(key) && nodes.every(node => batch.failedPaths.includes(node.path))
    );
    return found.at(-1)?.[0];
  }
  private async retryQuick(
    ids: readonly string[],
    model: string,
    batchKey: string,
    kept: NonNullable<BriefOwn["again"]>
  ): Promise<void> {
    await this.host.owner().treeProof.levels.cards(ids, {
      key: briefKey(this.session.path, ids),
      requirements: kept.requirements,
      again: { ...kept, model },
      retryOf: batchKey,
      ...(kept.referenceGroups?.length ? { referenceGroups: kept.referenceGroups } : {})
    });
  }
  /** Opens the research window with the failed topics, as they were asked for, so the owner can change what is needed. */
  private retryFailed(batchKey: string): void {
    const batch = this.plugin.expansionBatches.get(batchKey);
    const failed = batch ? this.retryableFailures(batch).map(node => node.id) : [];
    if (!failed.length) return;
    const kept = this.multiResearch.batchRequests.get(batchKey);
    this.chooseAgain(failed, {
      ...(kept ? { depth: kept.settled?.researchDepth === "fast" ? "quick" : "full" } : {}),
      own: {
        ...(kept?.requirements && !kept.noOwnRequest ? { requirements: kept.requirements } : {}),
        ...(kept?.noteStyle ? { noteStyle: kept.noteStyle } : {}),
        ...(kept?.check ? { check: true } : {}),
        ...(kept ? onceWords(kept) : {})
      },
      retryOf: batchKey
    });
  }
  private chooseAgain(ids: string[], from?: Parameters<ResearchBar["chooseAgain"]>[1]): void {
    this.selection.retryFailed(ids);
    if (!this.host.closed()) this.host.render();
    this.host.owner().researchBar.chooseAgain(ids, from);
  }
  /** 「再研究」 of one card: a quick research again when that is what did not come out, else the research window with that card, or with all of several. */
  researchAgain(...ids: string[]): void {
    const [id] = ids;
    const note = this.notes.get(id);
    // Never over a full research that came in between.
    if (
      ids.length === 1 &&
      this.map &&
      note &&
      cardDepth(note) < 2 &&
      justDoneOf(this.plugin).wasQuick(this.map.id, id)
    )
      return void this.host.owner().treeProof.levels.card(id);
    this.chooseAgain(ids);
  }
  /** The ways to try the failed cards of the last research on a selection again. */
  renderRetry(parent: HTMLElement, close: () => void): void {
    const key = this.runAvailability.multiResearchKey();
    const batch = this.plugin.expansionBatches.get(key);
    if (!batch) return;
    parent.addEventListener("click", close);
    this.renderRetryFailedButton(parent, key, batch);
  }
}
