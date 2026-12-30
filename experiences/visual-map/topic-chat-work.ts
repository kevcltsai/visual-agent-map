import { asksForOwnNotes } from "../../core/own-notes";
import { asksForCheck } from "../../core/quick-research";
import { oneTimeMediaFrom } from "../../core/one-time-media";
import { t, type ContentLanguage } from "../../i18n";
import { type MapDocument, type MapNode } from "../../map-model";
import { bottomUpOrder, quickOrder, subtreeStats, unresearchedLeaves, type IntegrationDepth } from "./subtree-plan";
import type { ResearchSteer } from "../../ai/research-observer";
import { justDoneOf } from "./just-done";
import type { ResearchRun } from "./research-run";
import type { AiResult } from "../../ai/types";
import type { ReferenceGroup } from "../../ai/reference-materials";
import type { TopicChatSteers } from "./topic-chat-steer";
import type { TopicChatEntry } from "./topic-chat-run";
import { tallyResearch, type ResearchWebTally } from "./chat-research-run";
import { chatSynthesisOptions } from "./topic-integration";
import type { TaskOptions, SynthesisObserver, RunOnceModel } from "./modals";
import type VisualAgentMapPlugin from "../../main";
import type { MapSession } from "./session/map-session";
import type { CardTaskContext } from "./card-task-context";
import type { CardRuns } from "./card-runs";
import type { RunAvailability } from "./run-availability";
import type { TopicChatRequest } from "./topic-chat-request";
import { withoutCardWords } from "./chat-card-task";
import { errorMessage } from "../../core/error-message";
import { summaryOwner } from "../../core/detail-ai-hash";

/** What the user's words say about this one run. */
export type OnceOptions = Partial<Pick<TaskOptions, "visualMode" | "videoMode">> & {
  /** 「核對」 in the user's words: the card is compared with its pages once it is written. */
  check?: true;
  /** 「不要用我的筆記」: the map's sources stay out. */
  noSources?: true;
  /** Read for this request already (it asks for the user's notes): these go along and nothing more is read. */
  referenceGroups?: ReferenceGroup[];
};
export const onceFrom = (text: string): OnceOptions => {
  const said = withoutCardWords(text);
  return {
    ...oneTimeMediaFrom(said),
    ...(asksForCheck(said) ? { check: true as const } : {}),
    ...(asksForOwnNotes(said) === false ? { noSources: true as const } : {})
  };
};

/** Whether a research looked for images and videos and why: the settings decided unless the chat's one-time words did. The research depth never changes it (it only turns charts off). */
export function researchMediaLine(
  choices: Pick<TaskOptions, "visualMode" | "videoMode" | "switches">,
  /** `light`: a 快速研究, which searches for neither pictures nor videos unless the user asked for them. */
  byChat: { images: boolean; videos: boolean; light?: boolean }
): string {
  if (choices.switches?.web === false) return t("ui.research_media_web_off");
  const part = (mode: string | undefined, chat: boolean): string[] => [
    t(mode === "on" ? "ui.research_media_on" : "ui.research_media_off"),
    t(chat ? "ui.research_media_chat" : "ui.research_media_settings")
  ];
  if (byChat.light && choices.visualMode !== "on" && choices.videoMode !== "on")
    return t(choices.switches?.briefPictures ? "ui.research_media_light_pages" : "ui.research_media_light");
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
  researchRun(): ResearchRun;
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
  private get topicChatRequest(): TopicChatRequest {
    return this.host.topicChatRequest();
  }
  private startSynthesis(...args: Parameters<TopicChatWorkHost["startSynthesis"]>) {
    return this.host.startSynthesis(...args);
  }
  private hydrate(): Promise<unknown> {
    return this.host.hydrate();
  }
  private get researchRun(): ResearchRun {
    return this.host.researchRun();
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
    once: OnceOptions = {},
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
      entry.session.step = step;
      this.topicChatRequest.notifyTopicChat(entry);
      try {
        if (step.kind === "research") {
          const done = await this.runTopicChatResearch(
            target,
            language,
            "",
            controller.signal,
            undefined,
            undefined,
            false,
            once,
            choice
          );
          if (done.result) {
            outcome.done++;
            outcome.rewritten++;
          } else if (!controller.signal.aborted) unfinished(step.kind, target, done.failure ?? "no result");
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
                referenceGroups: await this.cardContext.readMapSourceGroups(controller.signal, {
                  cards: [target.id],
                  ...(once.noSources ? { ownNotes: false } : {})
                })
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
              chatTells: true,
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
    entry.session.step = undefined;
    if (!outcome.halt) {
      entry.session.progress = t("ui.topic_chat_progress_0_1", total, total);
      this.topicChatRequest.notifyTopicChat(entry);
    }
    return outcome;
  }
  /** One research run for the topic chat (own task, no selection and no side-panel state); resolves when it has ended. */
  async runTopicChatResearch(
    node: MapNode,
    language: ContentLanguage,
    text: string,
    signal: AbortSignal,
    accepted?: () => void,
    steer?: ResearchSteer,
    charts = true,
    /** The chat's "this time" words for images and videos: they win over the settings for this run only and are never saved. */
    once: OnceOptions = {},
    /** The model and level of the whole request, its planning call included. */
    choice: RunOnceModel = this.runAvailability.runChoice()
  ): Promise<{ result?: AiResult; failure?: string; media: string }> {
    // The switches of this run, read once: a change while it prepares applies from the next one.
    const { noSources, referenceGroups, ...switches } = once;
    const run = this.researchRun.switchesFor(switches);
    const media = researchMediaLine(run, {
      images: once.visualMode !== undefined,
      videos: once.videoMode !== undefined
    });
    const mapId = this.map?.id;
    const outcome = await this.researchRun.researchCard(node, {
      choices: {
        ...run,
        outputLanguage: language,
        requirements: text,
        runOnce: choice,
        ...(noSources ? { referenceGroups: [] } : referenceGroups ? { referenceGroups } : {})
      },
      signal,
      charts,
      offlineMedia: "asAsked",
      onStage: ({ step }) => {
        if (step !== "accepted") return;
        if (mapId) justDoneOf(this.plugin).startedFull(mapId, node.id);
        accepted?.();
      },
      steer
    });
    return { ...(outcome.kind === "written" ? { result: outcome.result } : { failure: outcome.message }), media };
  }
}
