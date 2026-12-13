import type { RunProgressHandle, RunRepository, TopicRunHandle, TopicRunKind, TopicRunPorts } from "./topic-run-ports";
import { t } from "../../i18n";
import type { ReasoningLevel } from "../../ai/types";
import { type Note } from "../../repository";
import type { MapDocument } from "../../map-model";
import type { RunOnceModel } from "./modals";
import type { IntegrateDirectionStart } from "./topic-run";

/** What the direction suggestions need from the run registry. */
export interface IntegrateDirectionsHost {
  inFlight(path: string): boolean;
  begin(path: string, kind: TopicRunKind): TopicRunHandle | null;
  linked(handle: TopicRunHandle, external?: AbortSignal): { signal: AbortSignal; dispose: () => void };
  repository(): Pick<RunRepository, "readNote"> | undefined;
  modelOf(
    path: string,
    note: Note,
    map: MapDocument | undefined,
    runOnce?: RunOnceModel
  ): Promise<{ model: string; reasoning?: ReasoningLevel }>;
  startProgress(path: string, model: string): RunProgressHandle;
  askModel: TopicRunPorts["askModel"];
  recordFailure: TopicRunPorts["recordFailure"];
}

/** The directions suggested for rewriting a topic from its subtopics. Writes nothing. */
export class IntegrateDirections {
  constructor(private readonly host: IntegrateDirectionsHost) {}

  async runDirections(path: string, options: IntegrateDirectionStart): Promise<void> {
    if (this.host.inFlight(path)) {
      options.failed(t("ui.ai_running_ai"));
      return;
    }
    const handle = this.host.begin(path, "integrateDirection");
    if (!handle) return;
    const link = this.host.linked(handle, options.signal);
    const free = (): void => {
      link.dispose();
      handle.release();
    };
    try {
      const blocked = options.precheck?.();
      if (blocked) {
        options.failed(blocked);
        return;
      }
      const repo = this.host.repository()!;
      const note = await repo.readNote(path, options.map());
      // AI lock: the directions lead to a rewrite of this topic, so a locked topic is refused before any AI call.
      if (note.aiLocked) {
        options.failed(t("ui.ai_locked_notice"));
        return;
      }
      const used = await this.host.modelOf(path, note, options.map(), options.runOnce);
      options.onStarted?.();
      const progress = this.host.startProgress(path, used.model);
      try {
        const context = await options.buildContext(note);
        if (typeof context === "string") {
          options.failed(context);
          return;
        }
        const result = await this.host.askModel(
          context,
          used.model,
          used.reasoning,
          link.signal,
          undefined,
          options.accepted,
          undefined,
          progress.observer
        );
        progress.end();
        options.accepted?.();
        if (link.signal.aborted) throw new DOMException("Aborted", "AbortError");
        const angles = result.suggestions.slice(0, 2);
        if (!angles.length) {
          options.failed(t("ui.ai_did_not_suggest_a_synthesis_direction_please_retry"));
          return;
        }
        options.found(angles);
      } catch (error) {
        if (link.signal.aborted || (error instanceof Error && error.name === "AbortError")) {
          options.failed(t("ui.research_stopped_existing_content_was_preserved"));
          return;
        }
        console.error("Visual Agent Map integration directions", error);
        options.failed(this.host.recordFailure(t("log.integration_directions_failed"), error));
      } finally {
        progress.end();
        free();
        await options.onSettled?.();
      }
    } finally {
      free();
    }
  }
}
