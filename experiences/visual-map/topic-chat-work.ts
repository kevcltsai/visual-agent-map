import { t, type ContentLanguage } from "../../i18n";
import { type MapDocument, type MapNode } from "../../map-model";
import { planBatchTrees } from "../../core/research-plan";
import { type Note } from "../../repository";
import { bottomUpOrder, quickOrder, subtreeStats, unresearchedLeaves, type IntegrationDepth } from "./subtree-plan";
import type { ResearchSteer } from "../../ai/research-observer";
import type { AiResult, TaskContext } from "../../ai/types";
import type { RunStyle } from "../../ai/note-style-store";
import { researchTopicTask } from "./steps/fragments";
import { researchContext } from "./ai-mode";
import type { TopicChatSteers } from "./topic-chat-steer";
import type { TopicChatEntry } from "./topic-chat-run";
import { tallyResearch, type ResearchWebTally } from "./chat-research-run";
import { chatSynthesisOptions, type TopicIntegration } from "./topic-integration";
import type { TaskOptions, SynthesisObserver, RunOnceModel, AgentTaskHandle } from "./modals";
import type VisualAgentMapPlugin from "../../main";
import type { MapSession } from "./session/map-session";
import type { CardTaskContext } from "./card-task-context";
import type { CardRuns } from "./card-runs";
import type { RunAvailability } from "./run-availability";
import type { PlanBlocks } from "./plan-blocks";
import type { TopicChatRequest } from "./topic-chat-request";
import { errorMessage } from "../../core/error-message";
import { summaryOwner } from "../../core/detail-ai-hash";

/** Whether a research looked for images and videos and why: the settings decided unless the chat's one-time words did. The research depth never changes it (it only turns charts off). */
export function researchMediaLine(
  choices: Pick<TaskOptions, "visualMode" | "videoMode" | "switches">,
  /** `light`: a 淺研究, which looks for neither pictures nor videos whatever the switches say. */
  byChat: { images: boolean; videos: boolean; light?: boolean }
): string {
  if (choices.switches?.web === false) return t("ui.research_media_web_off");
  const part = (mode: string | undefined, chat: boolean): string[] => [
    t(mode === "on" ? "ui.research_media_on" : "ui.research_media_off"),
    t(chat ? "ui.research_media_chat" : "ui.research_media_settings")
  ];
  if (byChat.light) return t("ui.research_media_light");
  return t(
    "ui.research_media_line_0_1_2_3",
    ...part(choices.visualMode, byChat.images),
    ...part(choices.videoMode, byChat.videos)
  );
}
/** How the steps below the root of a subtree integration ended: `halt` set means the root is not integrated. */
export interface SubtreeChainOutcome {
  halt: "stopped" | "failed" | null;
  /** Why the chain stopped when an AI lock stopped it. */
  reason?: string;
  /** Steps that succeeded (research or integration) and the steps planned, the root's included. */
  done: number;
  total: number;
  /** Notes below the root that were rewritten. */
  rewritten: number;
  /** Topics below the root the root's integration reads. */
  read: number;
  /** What the proofread and picture search of the cards its research steps wrote came to. */
  web: ResearchWebTally;
  /** Titles of the topics whose step ran and did not finish. */
  unfinished: string[];
}
/** What the work of a topic chat task needs from the map view. */
export interface TopicChatWorkHost {
  session(): MapSession;
  plugin(): VisualAgentMapPlugin;
  cardContext(): CardTaskContext;
  cardRuns(): CardRuns;
  runAvailability(): RunAvailability;
  planBlocks(): PlanBlocks;
  topicIntegration(): TopicIntegration;
  topicChatRequest(): TopicChatRequest;
  startSynthesis(
    node: MapNode,
    options: TaskOptions,
    direction: string,
    failed: (message: string) => void,
    accepted: () => void,
    observer?: SynthesisObserver & { onWritten?: () => void }
  ): Promise<void>;
  hydrate(): Promise<unknown>;
  runAgent(
    node: MapNode,
    done?: (result: AiResult) => void,
    failed?: (message: string) => void,
    request?: Partial<TaskContext> & { runStyle?: RunStyle },
    onLaunchAccepted?: () => void,
    runOnce?: RunOnceModel,
    steer?: ResearchSteer
  ): Promise<AgentTaskHandle | null>;
}

/** The research run and the subtree steps a topic chat task of one view carries out. */
export class TopicChatWork {
  constructor(private readonly host: TopicChatWorkHost) {}
  private get map(): MapDocument | null {
    return this.host.session().map;
  }
  private get plugin(): VisualAgentMapPlugin {
    return this.host.plugin();
  }
  private get cardContext(): CardTaskContext {
    return this.host.cardContext();
  }
  private get cardRuns(): CardRuns {
    return this.host.cardRuns();
  }
  private get runAvailability(): RunAvailability {
    return this.host.runAvailability();
  }
  private get planBlocks(): PlanBlocks {
    return this.host.planBlocks();
  }
  private get topicIntegration(): TopicIntegration {
    return this.host.topicIntegration();
  }
  private get topicChatRequest(): TopicChatRequest {
    return this.host.topicChatRequest();
  }
  private startSynthesis(...args: Parameters<TopicChatWorkHost["startSynthesis"]>) {
    return this.host.startSynthesis(...args);
  }
  private hydrate(): Promise<unknown> {
    return this.host.hydrate();
  }
  private runAgent(...args: Parameters<TopicChatWorkHost["runAgent"]>) {
    return this.host.runAgent(...args);
  }
  /**
   * The steps below the root for the chosen depth, one after the other: quick (direct subtopics that have subtopics integrate
   * those locally; childless unresearched ones are researched as before), bottom-up (every parent from the deepest, no web),
   * research-first (unresearched leaves researched in the chat's mode, then bottom-up). Before each step: stopped, view gone,
   * AI lock (stops here, nothing further runs), node gone or busy (skipped, never waited for). One failure does not stop the chain.
   * The root is not part of it: the caller integrates it afterwards (unless the chain halted).
   */
  async runSubtreeChain(
    entry: TopicChatEntry,
    root: MapNode,
    language: ContentLanguage,
    controller: AbortController,
    steers: TopicChatSteers,
    depth: IntegrationDepth,
    live: () => boolean,
    once: Partial<Pick<TaskOptions, "visualMode" | "videoMode">> = {},
    /** The model and level of the whole request. */
    choice: RunOnceModel = this.runAvailability.runChoice()
  ): Promise<SubtreeChainOutcome> {
    const plan = this.cardContext.subtreePlanNodes();
    const steps: Array<{ kind: "research" | "integrate"; id: string }> = [];
    if (depth === "quick") {
      for (const item of plan)
        if (item.parentId === root.id && !item.researched && !plan.some(other => other.parentId === item.id))
          steps.push({ kind: "research", id: item.id });
      for (const id of quickOrder(plan, root.id)) steps.push({ kind: "integrate", id });
    } else {
      if (depth === "research-first")
        for (const id of unresearchedLeaves(plan, root.id)) steps.push({ kind: "research", id });
      for (const id of bottomUpOrder(plan, root.id)) if (id !== root.id) steps.push({ kind: "integrate", id });
    }
    const total = steps.length + 1;
    const outcome: SubtreeChainOutcome = {
      halt: null,
      done: 0,
      total,
      rewritten: 0,
      read: subtreeStats(plan, root.id).topics,
      web: { searches: 0 },
      unfinished: []
    };
    // Additions typed meanwhile are not for these steps: they wait and go into the root's integration, once.
    steers.live(false);
    let attempted = 0;
    const unfinished = (step: string, target: MapNode, why: string): void => {
      const title = this.host.session().notes.get(target.id)?.title ?? target.id;
      outcome.unfinished.push(title);
      this.plugin.logs.appendLog("error", `Topic chat ${step} of "${title}" did not finish: ${why}`);
    };
    for (const [index, step] of steps.entries()) {
      if (controller.signal.aborted || !live()) {
        outcome.halt = "stopped";
        return outcome;
      }
      const target = this.map?.nodes.find(item => item.id === step.id);
      if (!target) continue;
      if (this.runAvailability.aiLockReason("write", [target.id])) {
        outcome.halt = "stopped";
        outcome.reason = t("ui.ai_locked_notice");
        return outcome;
      }
      if (this.cardRuns.holds(target, "chat")) continue;
      attempted++;
      entry.session.progress = t("ui.topic_chat_progress_0_1", index + 1, total);
      this.topicChatRequest.notifyTopicChat(entry);
      try {
        if (step.kind === "research") {
          const note = await this.plugin.repo.readNote(target.path, this.map ?? undefined);
          const done = await this.runTopicChatResearch(
            target,
            note,
            language,
            "",
            controller.signal,
            undefined,
            undefined,
            undefined,
            false,
            once,
            choice
          );
          if (done.result) outcome.done++;
          else if (!controller.signal.aborted) unfinished(step.kind, target, done.failure ?? "no result");
          tallyResearch(outcome.web, done.result);
        } else {
          let written = false;
          let failure = "nothing written";
          const unsure =
            summaryOwner(await this.plugin.repo.readNote(target.path, this.map ?? undefined)) === "unknown";
          await this.startSynthesis(
            target,
            {
              ...chatSynthesisOptions({
                outputLanguage: language,
                referenceGroups: await this.cardContext.readMapSourceGroups(controller.signal)
              }),
              researchMode: "local",
              subtreeIntegration: true,
              batched: true,
              skipCharts: true,
              runOnce: choice,
              signal: controller.signal,
              onProgress: () => {}
            },
            "",
            message => {
              failure = message;
            },
            () => {},
            {
              isOpen: () => false,
              accepted: cancel => controller.signal.addEventListener("abort", cancel, { once: true }),
              onWritten: () => {
                written = true;
              }
            }
          );
          if (written) {
            outcome.done++;
            outcome.rewritten++;
            if (unsure) outcome.web.unsure = (outcome.web.unsure ?? 0) + 1;
          } else if (!controller.signal.aborted) unfinished(step.kind, target, failure);
        }
      } catch (error) {
        // One step that throws counts as failed; the next one still runs.
        if (!controller.signal.aborted) unfinished(step.kind, target, errorMessage(error));
      }
      await this.hydrate();
    }
    if (controller.signal.aborted || !live()) outcome.halt = "stopped";
    else if (attempted > 0 && outcome.done === 0) outcome.halt = "failed";
    entry.session.progress = undefined;
    if (!outcome.halt) {
      entry.session.progress = t("ui.topic_chat_progress_0_1", total, total);
      this.topicChatRequest.notifyTopicChat(entry);
    }
    return outcome;
  }
  /** One research run for the topic chat (own task, no selection and no side-panel state); resolves when it has ended. */
  async runTopicChatResearch(
    node: MapNode,
    note: Note,
    language: ContentLanguage,
    text: string,
    signal: AbortSignal,
    accepted?: () => void,
    launched?: () => void,
    steer?: ResearchSteer,
    charts = true,
    /** The chat's "this time" words for images and videos: they win over the settings for this run only and are never saved. */
    once: Partial<Pick<TaskOptions, "visualMode" | "videoMode">> = {},
    /** The model and level of the whole request, its planning call included. */
    choice: RunOnceModel = this.runAvailability.runChoice()
  ): Promise<{ result?: AiResult; failure?: string; media: string }> {
    let result: AiResult | undefined;
    let failure: string | undefined;
    // The switches of this run, read once: a change while it prepares applies from the next one.
    const run = { ...this.runAvailability.modeOptions(), ...once };
    const media = researchMediaLine(run, {
      images: once.visualMode !== undefined,
      videos: once.videoMode !== undefined
    });
    const referenceGroups = await this.cardContext.readMapSourceGroups(signal);
    // A card researched alone follows the plan stored in its notes; two plan blocks stop it before any AI call.
    const twoBlocks = await this.planBlocks.twoBlocksStop([node.id], signal);
    if (twoBlocks)
      return {
        failure: t("ui.research_plan_two_blocks_0", this.cardContext.describeForReview(twoBlocks)?.title ?? twoBlocks),
        media
      };
    let stored: { text: string; figureNames: readonly string[] } | undefined;
    if (run.switches.plan) {
      try {
        stored = await this.planOne(node, language, signal, choice);
      } catch (error) {
        this.planBlocks.noticePlanFailure(error, signal);
        return { failure: this.plugin.recordFailure("research-plan", error), media };
      }
      // The usage notice was declined: nothing is asked.
      if (!stored) return { media };
    } else
      stored = (await this.topicIntegration.storedBriefsFor([node], async () => language, signal, "omit")).get(node.id);
    const runStyle = await this.cardContext.detailTemplateFor(node, undefined, undefined, language);
    const handle = await this.runAgent(
      node,
      done => {
        result = done;
      },
      message => {
        failure = message;
      },
      {
        runStyle,
        task: [note.prompt || researchTopicTask(language, note.title), text].filter(Boolean).join("\n\n"),
        referenceGroups,
        // Within one request the map's sources go in as written; larger ones are still extracted first.
        referenceDelivery: "direct",
        signal,
        outputLanguage: language,
        rules: "",
        ...researchContext(run, charts),
        ...(stored ? { planBrief: stored.text } : {}),
        ...(stored?.figureNames.length ? { planFigureNames: [...stored.figureNames] } : {})
      },
      accepted,
      choice,
      steer
    );
    launched?.();
    if (handle) await handle.finished;
    return { result, failure, media };
  }
  /** 「先做企劃再查」 for a card researched alone: its points from the stored plan, or from one planning call. */
  private async planOne(
    node: MapNode,
    language: ContentLanguage,
    signal: AbortSignal,
    { model, reasoning }: RunOnceModel
  ): Promise<{ text: string; figureNames: readonly string[] } | undefined> {
    const stored = await this.topicIntegration.storedBriefsFor([node], async () => language, signal, "each");
    if (stored.has(node.id)) return stored.get(node.id);
    let planned: { text: string; figureNames: readonly string[] } | undefined;
    await this.plugin.confirmAiUsage(model, async () => {
      const session = await planBatchTrees(
        this.plugin.researchPlan,
        {
          nodes: this.cardContext.subtreePlanNodes(),
          describe: id => this.cardContext.describeForReview(id),
          modes: new Map([[node.id, "research" as const]]),
          requirements: "",
          userWords: [],
          pointByPoint: true,
          base: this.cardContext.planRequestBase(model, this.cardContext.batchLanguageSource(), reasoning),
          blocks: this.planBlocks.planBlockPorts(signal)
        },
        signal
      );
      this.planBlocks.noticePlanUnsaved(session);
      const titleOf = (id: string): string => this.cardContext.describeForReview(id)?.title ?? id;
      planned = { text: session.brief(node.id, titleOf, language), figureNames: session.figureNamesOf(node.id) };
      session.end();
    });
    return planned;
  }
}
