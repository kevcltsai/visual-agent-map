import { resolveKnowledgeRefs, visibleKnowledgeRefs, type KnowledgeRef, type RefResolution } from "./knowledge-refs";
import { backgroundResultNotice } from "../../ui/background-run";
import { t, translateNote, type ContentLanguage } from "../../i18n";
import { Notice, TFile } from "obsidian";
import { sourceRevision, type ReferenceGroup } from "../../ai/reference-materials";
import { livingNoteForModel } from "./living-node-markdown";
import { type ModelChoice } from "../../ai/model-resolution";
import { type MapDocument, type MapNode } from "../../map-model";
import { History } from "../../map-history";
import { synthesisDirectionsTask } from "./steps/fragments";
import { type SelectionSynthesisTask } from "./topic-synthesis";
import { errorNotice } from "./note-style-picker";
import type { AiResult, Suggestion, TaskContext } from "../../ai/types";
import { TaskOptions, type SynthesisObserver } from "./modals";
import type { App } from "obsidian";
import type VisualAgentMapPlugin from "../../main";
import type { MapSession, Action } from "./session/map-session";
import type { CardTaskContext } from "./card-task-context";
import type { RunAvailability } from "./run-availability";
import type { NoteWriteRecord } from "./note-write-record";
import type { TopicSelection } from "./topic-selection";

/** What synthesizing the selected topics needs from the map view. */
export interface SelectionSynthesisHost {
  app(): App;
  plugin(): VisualAgentMapPlugin;
  session(): MapSession;
  selection(): TopicSelection;
  cards(): CardTaskContext;
  runAvailability(): RunAvailability;
  noteRecord(): NoteWriteRecord;
  /** The view: the run module keeps this map's synthesis tasks under it. */
  owner(): object;
  presentation(): boolean;
  notesLoading(): boolean;
  closed(): boolean;
  render(): void;
  openSelectionSynthesis(pending: SelectionSynthesisTask | null): void;
  saveIntegratedNode(
    title: string,
    sources: MapNode[],
    goal: string,
    rules: string,
    model: string,
    result: AiResult,
    language: ContentLanguage,
    task: SelectionSynthesisTask,
    context: TaskContext
  ): Promise<void>;
}

/** A synthesis of several selected topics: its entry points, the AI run's context and the sources read for it. */
export class SelectionSynthesisRun {
  constructor(private readonly host: SelectionSynthesisHost) {}
  private get plugin(): VisualAgentMapPlugin {
    return this.host.plugin();
  }
  private get map(): MapDocument | null {
    return this.host.session().map;
  }
  private get path(): string {
    return this.host.session().path;
  }
  private get history(): History<Action> {
    return this.host.session().history;
  }
  private get selection(): TopicSelection {
    return this.host.selection();
  }
  private get runAvailability(): RunAvailability {
    return this.host.runAvailability();
  }
  private get noteRecord(): NoteWriteRecord {
    return this.host.noteRecord();
  }
  private notesLoading(): boolean {
    return this.host.notesLoading();
  }
  private get closed(): boolean {
    return this.host.closed();
  }
  /** Multi-select synthesis: the same dialog and flow as a single topic's, over the selected topics. */
  integrateSelected(): void {
    if (!this.map || this.selection.state.multiSelected.size < 2) {
      new Notice(t("ui.select_at_least_two_topics"));
      return;
    }
    const selection = this.plugin.topicRuns.synthesis.syntheses(this.host.owner()).selection;
    const task = selection && selection.mapPath === this.path ? selection : null;
    if (task?.state === "running") {
      new Notice(t("ui.ai_running_ai"));
      return;
    }
    this.host.openSelectionSynthesis(task?.state === "directions" ? task : null);
  }
  /** Thin entry for one synthesis draft (kept from before the run module): the work runs through startSelectionSynthesis and TopicRuns; a failure is thrown to the caller. */
  async createIntegratedNode(
    title: string,
    sources: MapNode[],
    goal: string,
    _rules: string,
    options?: TaskOptions,
    flow?: {
      observer?: SynthesisObserver;
      accepted?: () => void;
      controller?: AbortController;
      directions?: Suggestion[];
      model?: ModelChoice;
    }
  ): Promise<void> {
    if (!this.map || sources.length < 2) return;
    let failure: unknown;
    let failed = false;
    // This call's own sink (not a view field), so a second call that is refused cannot clear it.
    const errorSink = (error: unknown): void => {
      failure = error;
      failed = true;
    };
    await this.startSelectionSynthesis(
      sources,
      {
        researchMode: "local",
        researchDepth: "normal",
        visualMode: "off",
        ...options,
        synthesisTitle: title,
        signal: flow?.controller?.signal ?? options?.signal
      },
      goal,
      message => {
        if (!failed) {
          failure = new Error(message);
          failed = true;
        }
      },
      () => flow?.accepted?.(),
      flow?.observer,
      errorSink
    );
    if (failed) throw failure;
  }
  /**
   * One step of multi-select synthesis: the AI's suggested directions (`direction === null`), then the draft. Both
   * report to the open dialog through `observer`; once it is closed the run carries on and the selection bar shows it.
   */
  async startSelectionSynthesis(
    sources: MapNode[],
    options: TaskOptions,
    direction: string | null,
    failed: (message: string) => void,
    accepted: () => void,
    observer?: SynthesisObserver,
    errorSink?: (error: unknown) => void,
    /** The references the dialog named, as it read them; only these are sent. Without it they are read at run time. */
    listedRefs?: ReadonlyMap<string, RefResolution>
  ): Promise<void> {
    if (!this.map || sources.length < 2) {
      failed(t("ui.select_at_least_two_topics"));
      return;
    }
    // AI lock: a locked source refuses the synthesis before any AI call (synchronous, so the starting guard below still holds).
    if (sources.some(node => this.runAvailability.aiLockReason("write", [node.id]))) {
      failed(t("ui.ai_locked_notice"));
      return;
    }
    // The result is written as a new card, so a read-only map or a source an AI merge holds refuses it before any AI call.
    // Read-only is what the card actions call it: a presentation, or notes still loading.
    if (this.host.presentation() || this.notesLoading()) {
      failed(t("ui.synthesis_readonly"));
      return;
    }
    if (sources.some(node => this.runAvailability.isMerging(node.id))) {
      failed(t("ui.merge_locked"));
      return;
    }
    const refs = this.recombinedRefs(sources);
    const mapId = this.map.id;
    let draftContext: TaskContext | undefined;
    await this.plugin.topicRuns.startSelectionSynthesis(this.host.owner(), {
      sources,
      options,
      direction,
      failed,
      accepted,
      observer,
      errorSink,
      mapPath: this.path,
      mapId,
      changed: () => this.host.render(),
      model: () => this.host.cards().selectionModel(sources),
      readSources: (mode, language) => this.recombinationGroup(sources, refs, mode, language, listedRefs),
      startProgress: model => {
        return this.noteRecord.startTaskProgress(this.noteRecord.taskProgressKey("integration"), model);
      },
      buildContext: async (group, task, runOptions, progress) => {
        const language = this.plugin.settings.language;
        const title = task.title;
        if (direction === null)
          return {
            title,
            summary: translateNote(runOptions.outputLanguage ?? language, "note.no_conclusion_yet"),
            rules: "",
            detail: "",
            task: [synthesisDirectionsTask(runOptions.outputLanguage ?? language), runOptions.requirements]
              .filter(Boolean)
              .join("\n\n"),
            ancestors: "",
            referenceGroups: [...(runOptions.referenceGroups ?? []), group],
            // Within budget the sources go in as written (one request); only over-budget sources are extracted first.
            referenceDelivery: "direct",
            onProgress: runOptions.onProgress,
            outputLanguage: runOptions.outputLanguage,
            ...(await this.host.cards().proposalTone(undefined, runOptions)),
            mode: "synthesize",
            ...this.host.cards().usageMapField(),
            researchMode: runOptions.researchMode,
            researchDepth: runOptions.researchDepth,
            visualMode: "off"
          } satisfies TaskContext;
        await this.host.cards().noteStyles.refresh();
        const integrationStyle = await this.host.cards().mapStyle(runOptions.outputLanguage ?? language, {
          style: runOptions.noteStyle,
          kind: "topic",
          notify: true
        });
        draftContext = {
          title,
          summary: translateNote(runOptions.outputLanguage ?? language, "note.no_conclusion_yet"),
          rules: "",
          detail: "",
          task: [direction ?? "", runOptions.requirements].filter(Boolean).join("\n\n"),
          ancestors: "",
          referenceGroups: [...(runOptions.referenceGroups ?? []), group],
          // Within budget the sources go in as written (one request); only over-budget sources are extracted first.
          referenceDelivery: "direct",
          onProgress: progress,
          outputLanguage: runOptions.outputLanguage,
          ...(integrationStyle.toneText ? { toneText: integrationStyle.toneText } : {}),
          mode: "synthesize",
          ...this.host.cards().usageMapField(),
          researchMode: runOptions.researchMode ?? "local",
          researchDepth: runOptions.researchDepth ?? "normal",
          visualMode: runOptions.visualMode ?? "auto",
          detailTemplate: integrationStyle.template,
          ...integrationStyle.contextFields,
          addCharts: true,
          notePreview: true
        };
        return draftContext;
      },
      mapChanged: (mapPath, id) => this.path !== mapPath || this.map?.id !== id,
      offerDirections: waiting =>
        backgroundResultNotice(t("ui.background_synthesis_directions_ready"), {
          label: t("ui.choose_synthesis_direction"),
          open: () => {
            if (
              this.plugin.topicRuns.synthesis.syntheses(this.host.owner()).selection === waiting &&
              waiting.state === "directions"
            )
              this.host.openSelectionSynthesis(waiting);
          }
        }),
      closed: () => this.closed,
      undoMark: () => this.history.undoEntry,
      write: (result, task, model) => {
        const language = task.options.outputLanguage ?? this.plugin.settings.language;
        return this.host.saveIntegratedNode(
          task.title,
          sources,
          direction ?? "",
          "",
          model,
          result,
          language,
          task,
          draftContext!
        );
      },
      written: (previous, task) =>
        this.noteRecord.undoNotice(t("ui.synthesis_new_topic_0", task.title), previous as Action | undefined)
    });
  }
  discardSelectionSynthesis(): void {
    if (!this.plugin.topicRuns.synthesis.discardSelection(this.host.owner())) return;
    this.host.render();
  }
  retrySelectionSynthesis(task: SelectionSynthesisTask): void {
    if (this.notesLoading()) return;
    if (task.state !== "failed" && task.state !== "cancelled") return;
    // The stored options may carry the stopped run's aborted signal; a retry must start with its own.
    const { signal: _staleSignal, onProgress: _staleProgress, ...retained } = task.options;
    void this.host
      .cards()
      .selectionModel(task.sources)
      .then(chosen =>
        this.plugin.confirmAiUsage(chosen.model, async () => {
          await this.startSelectionSynthesis(
            task.sources,
            { ...retained, synthesisTitle: task.title, continuesDirections: task.directions.length > 0 },
            task.step === "directions" ? null : task.goal,
            message => new Notice(message),
            () => {}
          );
        })
      )
      .catch(error => errorNotice(error));
  }
  /** The visible read-only references hanging on the given cards (P4.6: they are synthesized with them). */
  recombinedRefs(sources: readonly Pick<MapNode, "id">[]): KnowledgeRef[] {
    if (!this.map) return [];
    const ids = new Set(sources.map(node => node.id));
    return visibleKnowledgeRefs(this.map).filter(ref => ids.has(ref.parentId));
  }
  /**
   * What a selection synthesis reads (P4.6): the selected cards, then the originals of their references, read from the vault
   * now (an original that cannot be used is left out). Each document carries its card id and its note's revision, so the new
   * card cites every original by id, path and revision. Reads only.
   */
  async recombinationGroup(
    sources: MapNode[],
    refs: readonly KnowledgeRef[],
    mode: "strong" | "summary",
    language?: ContentLanguage,
    resolved?: ReadonlyMap<string, RefResolution>
  ): Promise<ReferenceGroup> {
    const found =
      resolved ??
      (refs.length
        ? await resolveKnowledgeRefs(refs, this.plugin.repo.knowledgeRefIO())
        : new Map<string, RefResolution>());
    const cited: { id: string; path: string }[] = sources.map(node => ({ id: node.id, path: node.path }));
    for (const ref of refs) {
      const resolved = found.get(ref.id);
      if (resolved?.ok && !cited.some(item => item.path === resolved.notePath))
        cited.push({ id: ref.nodeId, path: resolved.notePath });
    }
    const group = await this.host.cards().topicReferenceGroup(cited, mode, { language });
    const vault = this.host.app().vault;
    const documents = await Promise.all(
      group.documents.map(async (document, index) => {
        const file = vault.getAbstractFileByPath(document.path);
        if (!(file instanceof TFile)) throw new Error(t("ui.the_topic_changed_the_synthesis_draft_was_not_saved"));
        // The revision of the note as the model view (the same read topicReferenceGroup does), so a later comparison agrees.
        return {
          ...document,
          nodeId: cited[index].id,
          rev: sourceRevision(livingNoteForModel(await vault.read(file)))
        };
      })
    );
    return { ...group, documents };
  }
}
