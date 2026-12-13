import type { TopicRunHandle, TopicRunKind, TopicRunPorts } from "./topic-run-ports";
import { TopicSyntheses, type SelectionSynthesisTask } from "./topic-synthesis";
import { aiWriteGate } from "../../core/ai-write-gate";
import { t } from "../../i18n";
import type { AiResult } from "../../ai/types";
import { documentsSnapshot } from "../../ai/reference-materials";
import type { ModelChoice } from "../../ai/model-resolution";
import type { TaskOptions } from "./modals";
import type { SynthesizeSelectionStart, SelectionSynthesisStart } from "./topic-run";

/** What multi-select synthesis needs from the run registry. */
export interface SelectionSynthesisHost {
  begin(path: string, kind: TopicRunKind): TopicRunHandle | null;
  askModel: TopicRunPorts["askModel"];
  mutate: TopicRunPorts["mutate"];
  recordFailure: TopicRunPorts["recordFailure"];
  /** The registry's `start`, so the run is dispatched and refused the same way as every other one. */
  start(path: string, kind: "synthesizeSelection", options: SynthesizeSelectionStart): Promise<void>;
  syntheses: TopicSyntheses["syntheses"];
  watchSelection: TopicSyntheses["watchSelection"];
  whenIdle(paths: readonly string[], signal?: AbortSignal): Promise<void>;
}

/** Multi-select synthesis: the suggested directions, then the draft. */
export class SelectionSynthesis {
  constructor(private readonly host: SelectionSynthesisHost) {}

  async runSelection(path: string, options: SynthesizeSelectionStart): Promise<void> {
    const handle = this.host.begin(path, "synthesizeSelection");
    if (!handle) {
      options.refused();
      return;
    }
    const onStop = (): void => options.stop();
    handle.signal.addEventListener("abort", onStop, { once: true });
    const free = (): void => {
      handle.signal.removeEventListener("abort", onStop);
      handle.release();
    };
    try {
      await this.synthesizeSelection(options, free);
    } finally {
      free();
    }
  }

  private async synthesizeSelection(options: SynthesizeSelectionStart, free: () => void): Promise<void> {
    const aborted = (): DOMException => new DOMException("Aborted", "AbortError");
    const changed = (): Error => new Error(t("ui.the_topic_changed_the_synthesis_draft_was_not_saved"));
    let progress: { end: () => void } | undefined;
    try {
      const chosen = await options.model();
      const sources = await options.readSources();
      options.begin(sources);
      const taskProgress = options.startProgress(chosen.model);
      const context = await options.buildContext(sources);
      const ask = (): Promise<AiResult> =>
        this.host.askModel(
          context,
          chosen.model,
          chosen.reasoning,
          options.signal,
          undefined,
          options.accepted,
          undefined,
          taskProgress.observer
        );
      if (options.step === "draft") {
        const draft = async (): Promise<void> => {
          try {
            const result = await ask();
            // The answer is final (or about to be dropped): the unsaved preview goes away before anything is written.
            taskProgress.end();
            if (!options.current()) return;
            if (options.signal.aborted || options.mapChanged())
              throw new Error(t("ui.the_map_or_parent_topic_changed_while_ai_was_running_no_subt"));
            const latest = await options.readSources();
            // The shared AI write gate: changed sources, then Stop pressed while they were re-read; nothing is written.
            const blocked = aiWriteGate({
              owned: !options.signal.aborted,
              version: { read: options.recordedSources(), now: documentsSnapshot(latest.documents) }
            });
            if (blocked.includes("stale")) throw changed();
            if (blocked.includes("owner_changed")) throw aborted();
            if (options.closed()) throw changed();
            const mark = options.applying();
            await this.host.mutate()(() => options.write(result));
            options.written(mark);
          } catch (error) {
            if (!options.current()) return;
            options.draftFailed(error);
          } finally {
            taskProgress.end();
          }
        };
        await draft();
        options.finished();
        return;
      }
      progress = taskProgress;
      const result = await ask();
      taskProgress.end();
      options.accepted();
      if (!options.current()) return;
      if (options.signal.aborted || options.mapChanged()) throw aborted();
      const latest = await options.readSources();
      if (documentsSnapshot(latest.documents) !== options.recordedSources()) throw changed();
      const angles = result.suggestions.slice(0, 2);
      if (!angles.length) options.noDirections();
      else options.found(angles);
    } catch (error) {
      options.fail(error);
    } finally {
      progress?.end();
      free();
      options.settled();
    }
  }

  /**
   * One step of multi-select synthesis: the AI's suggested directions (`direction === null`), then the draft. Both
   * report to the open dialog through `observer`; once it is closed the run carries on and the selection bar shows it.
   * The view has already checked the map, the selection size and the AI lock.
   */
  async startSelectionSynthesis(owner: object, input: SelectionSynthesisStart): Promise<void> {
    const { sources, options, direction, failed, accepted, observer, errorSink } = input;
    const state = this.host.syntheses(owner);
    this.host.watchSelection(owner, input.changed);
    const existing = state.selection && state.selection.mapPath === input.mapPath ? state.selection : null;
    const step = direction === null ? "directions" : "draft";
    if (existing?.state === "running" || state.selectionStarting) {
      failed(t("ui.ai_running_ai"));
      return;
    }
    if ((step === "directions" && existing?.state === "directions") || existing?.state === "applying") {
      failed(t("ui.synthesis_pending_review_first"));
      return;
    }
    // A draft continues the waiting directions; after a failed draft only the dialog's own retry does (a fresh run does not).
    const continuing =
      step === "draft" &&
      !!existing?.directions.length &&
      (existing.state === "directions" || !!options.continuesDirections);
    const base: TaskOptions = continuing && existing ? existing.options : options;
    const title = (continuing && existing ? existing.title : options.synthesisTitle?.trim()) || existing?.title || "";
    // Held across the awaits below, so two requests for the same selection cannot both start.
    state.selectionStarting = true;
    const controller = new AbortController();
    const modalSignal = options.signal;
    const abortBeforeAcceptance = (): void => controller.abort();
    if (modalSignal?.aborted) controller.abort();
    else modalSignal?.addEventListener("abort", abortBeforeAcceptance, { once: true });
    // Shared by settled and refused, so a start the registry refuses does not keep this view blocked or leak the listener.
    const releaseStarting = (): void => {
      state.selectionStarting = false;
      modalSignal?.removeEventListener("abort", abortBeforeAcceptance);
      input.changed();
    };
    let own: SelectionSynthesisTask | undefined;
    const runOptions: TaskOptions = {
      ...base,
      requirements: options.requirements || base.requirements,
      signal: controller.signal,
      onProgress: message => {
        if (state.selection) state.selection.progress = message;
        options.onProgress?.(message);
        input.changed();
      }
    };
    let launched = false;
    const markAccepted = (): void => {
      if (launched || controller.signal.aborted) return;
      launched = true;
      modalSignal?.removeEventListener("abort", abortBeforeAcceptance);
      observer?.accepted?.(() => controller.abort());
      accepted();
    };
    const fail = (error: unknown): void => {
      const aborted = controller.signal.aborted || (error instanceof Error && error.name === "AbortError");
      const task = state.selection;
      if (aborted && observer?.isOpen()) {
        // Stopped from the open dialog: nothing was produced, so no badge stays behind.
        if (own && state.selection === own) state.selection = null;
        input.changed();
        failed(t("ui.research_stopped_existing_content_was_preserved"));
        return;
      }
      if (task) {
        task.state = aborted ? "cancelled" : "failed";
        task.progress = aborted
          ? t("ui.research_stopped_existing_content_was_preserved")
          : error instanceof Error
            ? error.message
            : String(error);
        input.changed();
      }
      if (errorSink && !aborted) {
        // The thin entry rethrows the original error to its caller instead of logging a user message.
        errorSink(error);
        failed(error instanceof Error ? error.message : String(error));
        return;
      }
      failed(
        aborted
          ? t("ui.research_stopped_existing_content_was_preserved")
          : this.host.recordFailure(
              t(step === "draft" ? "log.child_integration_failed" : "log.integration_directions_failed"),
              error
            )
      );
    };
    let task: SelectionSynthesisTask | undefined;
    let modelChoice: ModelChoice | undefined;
    const mapPath = input.mapPath,
      mapId = input.mapId;
    const summaryMode = base.synthesisContent === "summary" ? "summary" : "strong";
    const isDraft = step === "draft";
    await this.host.start(mapPath, "synthesizeSelection", {
      step,
      signal: controller.signal,
      stop: () => controller.abort(),
      refused: () => {
        releaseStarting();
        failed(t("ui.ai_running_ai"));
      },
      model: async () => {
        // Sources still being researched write back after the read and would fail the sources check: wait for them.
        await this.host.whenIdle(
          sources.map(source => source.path),
          controller.signal
        );
        return (modelChoice = await input.model());
      },
      readSources: () => input.readSources(summaryMode, runOptions.outputLanguage),
      begin: group => {
        task = {
          title,
          goal: isDraft ? (direction ?? "") : "",
          rules: "",
          sources,
          options: { ...runOptions, signal: undefined, onProgress: undefined },
          mapPath,
          mapId,
          sourceContent: documentsSnapshot(group.documents),
          controller,
          state: "running",
          step: isDraft ? "draft" : "directions",
          directions: isDraft && continuing && existing ? existing.directions : [],
          progress: "",
          model: modelChoice!.model,
          reasoning: modelChoice!.reasoning
        };
        state.selection = task;
        if (!isDraft) own = task;
        input.changed();
      },
      startProgress: model => input.startProgress(model),
      buildContext: group => {
        const current = task!;
        return input.buildContext(group, current, runOptions, message => {
          if (state.selection !== current) return;
          current.progress = message;
          runOptions.onProgress?.(message);
          input.changed();
        });
      },
      accepted: markAccepted,
      current: () => state.selection === task,
      mapChanged: () => input.mapChanged(mapPath, mapId),
      recordedSources: () => task!.sourceContent,
      found: angles => {
        const waiting = task!;
        waiting.state = "directions";
        waiting.directions = angles;
        input.changed();
        if (observer?.isOpen() && observer.directions) observer.directions(angles);
        else input.offerDirections(waiting);
      },
      noDirections: () => {
        state.selection = null;
        input.changed();
        failed(t("ui.ai_did_not_suggest_a_synthesis_direction_please_retry"));
      },
      closed: () => input.closed(),
      applying: () => {
        task!.state = "applying";
        input.changed();
        return input.undoMark();
      },
      write: result => input.write(result, task!, modelChoice!.model),
      written: previous => {
        input.written(previous, task!);
        if (observer?.isOpen()) observer.written?.();
      },
      draftFailed: error => {
        const draftTask = task!;
        if (controller.signal.aborted && observer?.isOpen()) {
          // Stopped from the open dialog: nothing was produced, so no badge stays behind.
          if (draftTask.directions.length) draftTask.state = "directions";
          else state.selection = null;
          input.changed();
          throw error;
        }
        draftTask.state = controller.signal.aborted ? "cancelled" : "failed";
        draftTask.progress = controller.signal.aborted
          ? t("ui.research_stopped_existing_content_was_preserved")
          : error instanceof Error
            ? error.message
            : String(error);
        input.changed();
        if (!controller.signal.aborted) throw error;
      },
      finished: markAccepted,
      fail,
      settled: releaseStarting
    });
  }
}
