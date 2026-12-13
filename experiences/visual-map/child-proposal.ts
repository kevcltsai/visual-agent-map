import type { RunRepository, TopicRunHandle, TopicRunKind, TopicRunPorts } from "./topic-run-ports";
import { t } from "../../i18n";
import type { Suggestion } from "../../ai/types";
import { originBaseline } from "./note-write-helpers";
import type { ProposeStart } from "./topic-run";

/** What a subtopic proposal needs from the run registry. */
export interface ChildProposalHost {
  inFlight(path: string): boolean;
  begin(path: string, kind: TopicRunKind): TopicRunHandle | null;
  /** The controller of the registered run. */
  controller(path: string): AbortController | undefined;
  activeTasks(): Pick<Map<string, AbortController>, "get" | "set" | "delete">;
  repository(): Pick<RunRepository, "readNote"> | undefined;
  treeModel: TopicRunPorts["treeModel"];
  resolveModel: TopicRunPorts["resolveModel"];
  settings: TopicRunPorts["settings"];
  askModel: TopicRunPorts["askModel"];
  recordFailure: TopicRunPorts["recordFailure"];
  pendingSuggestions(): Map<string, Suggestion[]>;
}

/** Subtopics proposed for a topic, kept as suggestions awaiting a decision. */
export class ChildProposal {
  constructor(private readonly host: ChildProposalHost) {}

  async runProposal(path: string, options: ProposeStart): Promise<void> {
    const fail = (message: string, retryable?: boolean): void => {
      if (options.failed) options.failed(message, retryable);
      else options.notify?.(message);
    };
    if (this.host.inFlight(path)) {
      options.failed?.(t("ui.ai_running_ai"));
      return;
    }
    const handle = this.host.begin(path, "proposeChildren");
    if (!handle) return;
    const controller = this.host.controller(path)!;
    const modalSignal = options.signal;
    const abortBeforeAcceptance = (): void => controller.abort();
    if (modalSignal?.aborted) controller.abort();
    else modalSignal?.addEventListener("abort", abortBeforeAcceptance, { once: true });
    let accepted = false;
    const acceptDispatch = (): void => {
      if (accepted || controller.signal.aborted) return;
      accepted = true;
      modalSignal?.removeEventListener("abort", abortBeforeAcceptance);
      options.accepted?.();
    };
    const activeTasks = this.host.activeTasks();
    activeTasks.set(path, controller);
    options.onStarted?.();
    const aborted = (): DOMException => new DOMException("Aborted", "AbortError");
    try {
      const repo = this.host.repository()!;
      const note = await repo.readNote(path, options.map);
      // AI lock: no subtopics are proposed for a locked topic (no AI call).
      if (note.aiLocked) {
        fail(t("ui.ai_locked_notice"), false);
        return;
      }
      // Proposing subtopics draws the tree: a run-once choice, then the topic's own model, then the tree model.
      const tree = this.host.treeModel();
      const used =
        options.runOnce?.model.trim() || note.modelOverride
          ? await this.host.resolveModel(path, options.map, options.runOnce ?? null, tree)
          : tree;
      if (controller.signal.aborted) throw aborted();
      const outputLanguage = options.outputLanguage ?? this.host.settings().language;
      const result = await this.host.askModel(
        await options.buildContext(note, outputLanguage),
        used.model,
        used.reasoning,
        controller.signal,
        undefined,
        acceptDispatch
      );
      if (!accepted) acceptDispatch();
      if (controller.signal.aborted) throw aborted();
      const suggestions = result.suggestions.filter(item => !item.parentTitle).slice(0, 7);
      if (suggestions.length === 0) {
        fail(result.detail.trim() || t("ui.ai_does_not_recommend_decomposition_or_did_not_propose_3_to"));
        return;
      }
      const latest = await repo.readNote(path, options.map);
      if (controller.signal.aborted) throw aborted();
      // The late-result fence: suggestions for a topic locked meanwhile are not kept.
      if (latest.aiLocked) {
        fail(t("ui.ai_locked_notice"), false);
        return;
      }
      if (latest.thinkingOrigin !== note.thinkingOrigin)
        throw new Error(t("ui.the_topic_changed_so_the_outdated_ai_result_was_not_saved"));
      const pendingItems = suggestions.map(item => ({
        ...item,
        thinkingOriginBaseline: originBaseline(note.thinkingOrigin)
      }));
      const flush = async (): Promise<void> => {
        await (this.host.pendingSuggestions() as { flush?: () => Promise<void> }).flush?.();
      };
      this.host.pendingSuggestions().set(path, pendingItems);
      await flush();
      if (controller.signal.aborted) {
        this.host.pendingSuggestions().delete(path);
        await flush();
        throw aborted();
      }
      options.onStored?.();
      options.offer(pendingItems);
    } catch (error) {
      const kind = options.classifyError?.(error);
      const cancelled = kind !== "partial" && (controller.signal.aborted || kind === "stopped");
      if (!cancelled) {
        console.error("Visual Agent Map AI split", error);
        fail(this.host.recordFailure(t("log.ai_split_failed"), error), kind !== "partial");
      }
    } finally {
      modalSignal?.removeEventListener("abort", abortBeforeAcceptance);
      if (activeTasks.get(path) === controller) activeTasks.delete(path);
      handle.release();
      options.onReleased?.();
    }
  }
}
