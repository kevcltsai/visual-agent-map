import { backgroundResultNotice, renderBackgroundStatus } from "../../ui/background-run";
import type VisualAgentMapPlugin from "../../main";
import { t, type ContentLanguage } from "../../i18n";
import { Notice } from "obsidian";
import { type ReferenceGroup } from "../../ai/reference-materials";
import { plainFailure } from "../../ai/plain-error";
import { resolveTaskModel, type ModelChoice } from "../../ai/model-resolution";
import type { OutlineGenerateRequest } from "../../core/outline-generation-service";
import { MapSession } from "./session/map-session";
import { type MapNode } from "../../map-model";
import { type Note } from "../../repository";
import { listPresets, resolvePreset } from "../../ai/prompt-presets";
import { applyOutlineSummaries, type OutlineSummaryBank, outlineSummaryBank, type OutlineNode } from "./outline-import";
import {
  type OutlineDraftInputs,
  type OutlineDraftPrefill,
  type OutlineGenerator,
  type OutlineImportRequest
} from "./outline-import-modal";
import { type QuickOutline, type RunOnceModel } from "./modals";

/** The AI outline generation that hid the import window, with the window's inputs so it can be reopened. */
type OutlineDraftTask = {
  mapPath: string;
  controller: AbortController;
  state: "running" | "done" | "failed" | "stopped";
  inputs: OutlineDraftInputs;
  markdown?: string;
  /** The AI's summaries by heading path: the outline box only keeps headings, so the import finds them again here. */
  summaries?: OutlineSummaryBank;
  message?: string;
};

export interface OutlineAiDraftHost {
  plugin: VisualAgentMapPlugin;
  session: MapSession;
  closed(): boolean;
  captureSession(): () => boolean;
  render(): void;
  openImport(prefill: OutlineDraftPrefill, summaries?: ReadonlyMap<string, string[]>): void;
  lockedParent(id: string, note: Note): boolean;
  usageMapField(): { usageMapPath?: string };
  contentLanguage(settings: VisualAgentMapPlugin["settings"], request: { topic: string }): ContentLanguage;
  withSources(
    request: OutlineGenerateRequest,
    signal: AbortSignal,
    extra?: ReferenceGroup[]
  ): Promise<OutlineGenerateRequest>;
  modelFor(note: Note, path: string, runOnce?: RunOnceModel): Promise<ModelChoice>;
  place(node: MapNode): object;
  importOutline(request: OutlineImportRequest): Promise<void>;
}

/** The AI outlines of the open map: the import window's generation, which outlives its window, and the quick outline. */
export class OutlineAiDraft {
  private starting: AbortController | null = null;
  /** The AI outline generation that hid the import window, with the window's inputs so it can be reopened. */
  task: OutlineDraftTask | null = null;
  /** The summaries of each parent's latest quick outline (by heading path below its root), used when the reviewed list is created. */
  private summaries = new Map<string, OutlineSummaryBank>();

  constructor(private readonly host: OutlineAiDraftHost) {}

  /**
   * The AI outline generator for the import window: workspace model, after the usual AI usage check. Once AI starts
   * the window hides itself and this view owns the run (status bar with Stop); the result waits there for review.
   */
  outlineGenerator(initialTopic?: string, prefill?: OutlineDraftPrefill): OutlineGenerator {
    const session = this.host.captureSession();
    return {
      presets: this.host.plugin,
      initialTopic,
      ...(prefill ? { prefill } : {}),
      generate: async (request, signal, started) => {
        if (!session() || signal.aborted) throw new Error(t("ui.outline_ai_not_started"));
        if (this.starting || this.task?.state === "running") throw new Error(t("ui.ai_running_ai"));
        const controller = new AbortController();
        this.starting = controller;
        const forward = (): void => controller.abort();
        const detach = (): void => {
          signal.removeEventListener("abort", forward);
          controller.signal.removeEventListener("abort", detach);
          if (this.starting === controller) this.starting = null;
        };
        signal.addEventListener("abort", forward, { once: true });
        controller.signal.addEventListener("abort", detach, { once: true });
        const preparing = (): boolean =>
          session() && this.starting === controller && !controller.signal.aborted && !signal.aborted;
        const checkPreparing = (): void => {
          if (!preparing()) throw new Error(t("ui.outline_ai_not_started"));
        };
        try {
          const settings = this.host.plugin.settings;
          // The model menu's pick is for this generation only; drawing the tree uses the tree model (and its reasoning).
          const current = this.host.plugin.treeModelChoice();
          // Under a topic the default follows that topic's manual model (as the window's default entry says), with the
          // reasoning the topic stored or else the tree's. A new tree or a parent with no manual model uses the tree model.
          const parent =
            request.placement?.kind === "under"
              ? this.host.session.map?.nodes.find(
                  node => node.id === (request.placement as { parentId: string }).parentId
                )
              : undefined;
          // AI lock: no outline for a locked parent, read fresh so a lock set meanwhile counts; refused before any AI.
          const map = this.host.session.map ?? undefined;
          const parentNote = parent ? await this.host.plugin.repo.readNote(parent.path, map) : undefined;
          checkPreparing();
          if (parent && parentNote && this.host.lockedParent(parent.id, parentNote)) {
            new Notice(t("ui.ai_locked_notice"));
            throw new Error(t("ui.ai_locked_notice"));
          }
          const inherited = parent
            ? await this.host.plugin.repo.resolveTopicModel(parent.path, map, undefined, current)
            : null;
          checkPreparing();
          const { model, reasoning } = resolveTaskModel({
            runOnce: request.model ? { model: request.model } : null,
            override:
              inherited?.origin === "override" ? { model: inherited.model, reasoning: inherited.reasoning } : null,
            current
          });
          const { placement: _placement, ...forService } = request;
          void _placement;
          // Under a card whose own title is the topic (the user did not change it): the new subtopics follow the card's note and do not
          // repeat its current subtopics (quoted as data). A changed topic is a different subject, so nothing of the card is carried.
          const carry =
            parent && parentNote && request.topic.trim() === parentNote.title.trim()
              ? {
                  noteDetail: parentNote.detail,
                  existingChildren: (this.host.session.map?.nodes ?? [])
                    .filter(item => item.parentId === parent.id)
                    .map(item => this.host.session.notes.get(item.id)?.title ?? "")
                }
              : {};
          const run: { task?: OutlineDraftTask } = {};
          const ran = await this.host.plugin.confirmAiUsage(model, async () => {
            if (!preparing()) return;
            // Unlink the modal signal before hiding it, but hold the reservation until the task is registered.
            signal.removeEventListener("abort", forward);
            const inputs = started();
            if (!session() || controller.signal.aborted || this.starting !== controller) return;
            const own: OutlineDraftTask = {
              mapPath: this.host.session.path,
              controller,
              state: "running",
              inputs
            };
            run.task = own;
            this.task = own;
            detach();
            try {
              this.host.render();
              if (!session() || controller.signal.aborted || this.task !== own) return;
              const requestWithSources = await this.host.withSources(
                {
                  ...forService,
                  ...carry,
                  ...this.host.usageMapField(),
                  language: settings.language,
                  contentLanguage: this.host.contentLanguage(settings, request),
                  model,
                  reasoning
                },
                controller.signal
              );
              if (!session() || controller.signal.aborted || this.task !== own) return;
              const result = await this.host.plugin.outlineGeneration.generate(requestWithSources, controller.signal);
              // Stopped, replaced or the view closed meanwhile: the late result is dropped.
              if (!session() || controller.signal.aborted || this.task !== own) return;
              own.state = "done";
              own.markdown = result.markdown;
              own.summaries = outlineSummaryBank(result.nodes);
              backgroundResultNotice(t("ui.outline_ai_ready"), {
                label: t("ui.background_review"),
                open: () => this.reopenOutlineDraft(own)
              });
            } catch (error) {
              if (!session() || controller.signal.aborted || this.task !== own) return;
              own.state = "failed";
              own.message = plainFailure(t("error.plain_outline_context"), error);
              new Notice(own.message);
            }
            if (session() && this.task === own) this.host.render();
          });
          if (!ran || !run.task) throw new Error(t("ui.outline_ai_not_started"));
          return run.task.markdown ?? "";
        } finally {
          detach();
        }
      }
    };
  }
  /** Reopens the import window from a finished, failed or stopped AI outline; the waiting task is consumed. */
  private reopenOutlineDraft(task: OutlineDraftTask): void {
    if (this.task !== task || task.mapPath !== this.host.session.path || task.state === "running" || this.host.closed())
      return;
    this.task = null;
    this.host.render();
    this.host.openImport(
      {
        inputs: task.inputs,
        ...(task.state === "done" && task.markdown !== undefined
          ? { markdown: task.markdown }
          : { message: task.message ?? t("ui.outline_ai_stopped") })
      },
      task.summaries
    );
  }
  /** Quick explore in the Next Step dialog: the same generator, reviewed in the dialog, then added under the topic. */
  quickOutline(node: MapNode): QuickOutline {
    const session = this.host.captureSession();
    const current = (): boolean => session() && !!this.host.session.map?.nodes.some(item => item.id === node.id);
    const check = (signal?: AbortSignal): void => {
      if (!current() || signal?.aborted) throw new Error(t("ui.outline_ai_not_started"));
    };
    const settings = this.host.plugin.settings;
    return {
      presets: listPresets(settings.promptPresets, "outline", settings.language).map(({ id, name }) => ({ id, name })),
      generate: async (request, signal, steer): Promise<OutlineNode[]> => {
        check(signal);
        const note = await this.host.plugin.repo.readNote(node.path, this.host.session.map ?? undefined);
        check(signal);
        if (note.aiLocked) throw new Error(t("ui.ai_locked_notice"));
        const { preset } = resolvePreset(settings.promptPresets, "outline", request.presetId, request.language);
        const used = await this.host.modelFor(note, node.path, request.runOnce);
        check(signal);
        const requestWithSources = await this.host.withSources(
          {
            ...this.host.usageMapField(),
            topic: note.title,
            presetText: request.requirements ? `${preset.text}\n\n${request.requirements}` : preset.text,
            language: request.language,
            model: used.model,
            reasoning: used.reasoning,
            ...(request.byContent ? { byContent: true as const } : {}),
            // The card's own note and its current subtopics, so the new subtopics follow the note and do not repeat (quoted as data).
            noteDetail: note.detail,
            existingChildren: (this.host.session.map?.nodes ?? [])
              .filter(item => item.parentId === node.id)
              .map(item => this.host.session.notes.get(item.id)?.title ?? ""),
            ...this.host.place(node)
          },
          signal,
          request.chatSources
        );
        check(signal);
        const result = await this.host.plugin.outlineGeneration.generate(requestWithSources, signal, steer);
        check(signal);
        this.summaries.set(node.id, outlineSummaryBank(result.nodes, true));
        return result.nodes;
      },
      create: (nodes, options) => {
        check();
        return this.host.importOutline({
          nodes: applyOutlineSummaries(nodes, this.summaries.get(node.id) ?? new Map()),
          placement: { kind: "under", parentId: node.id },
          source: null,
          aiGenerated: true,
          shallowResearch: !!options.shallowResearch,
          researchEveryTopic: true,
          // The research of the new topics is the short overview (the web is available, the AI decides).
          ...(options.shallowResearch
            ? {
                researchOptions: {
                  referenceGroups: options.referenceGroups ?? [],
                  ...(options.outputLanguage ? { outputLanguage: options.outputLanguage } : {}),
                  ...(options.noteStyle ? { noteStyle: options.noteStyle } : {}),
                  ...(options.requirements ? { requirements: options.requirements } : {})
                }
              }
            : {}),
          ...(options.noteStyle ? { noteStyle: options.noteStyle } : {})
        });
      }
    };
  }
  /** The status bar of the AI outline generation on the open map. */
  renderBar(parent: HTMLElement): void {
    const draft = this.task;
    if (!draft || draft.mapPath !== this.host.session.path) return;
    const running = draft.state === "running";
    renderBackgroundStatus(parent, {
      title: t("ui.outline_ai_generate"),
      value: running
        ? t("ui.outline_ai_running")
        : draft.state === "done"
          ? t("ui.outline_ai_bar_ready")
          : (draft.message ?? t("ui.outline_ai_stopped")),
      running,
      ...(running
        ? {
            onStop: () => {
              if (this.host.closed() || this.task !== draft || draft.mapPath !== this.host.session.path) return;
              if (draft.state !== "running") return;
              draft.state = "stopped";
              draft.controller.abort();
              this.host.render();
            }
          }
        : { review: { label: t("ui.background_review"), open: () => this.reopenOutlineDraft(draft) } }),
      onDismiss: () => {
        if (this.host.closed() || this.task !== draft || draft.mapPath !== this.host.session.path) return;
        this.task = null;
        this.host.render();
      }
    });
  }
  /** A rename or move keeps the waiting result: it follows the open map's new path. */
  followPath(next: string): void {
    if (this.task) this.task.mapPath = next;
  }
  /** The open map is left: its summaries, its run and any waiting result go. */
  drop(): void {
    this.summaries.clear();
    const task = this.task;
    const starting = this.starting;
    this.task = null;
    this.starting = null;
    starting?.abort();
    task?.controller.abort();
  }
}
