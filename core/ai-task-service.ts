import { randomUUID } from "node:crypto";
import { untilAborted } from "./abort";
import { isBudgetExhausted } from "./admission";
import { demoteUnparsableMermaid, type MermaidSyntaxCheck } from "../ai/mermaid-safety";
import {
  packReferenceChunks,
  referenceBatches,
  resolveDetailReferences,
  resolveSummaryReferences
} from "../ai/reference-materials";
import {
  buildPreparedTaskContext,
  EssentialContextOverBudgetError,
  LookupOverBudgetError,
  contextTokens,
  sourceBudgetTokens,
  SOURCE_CONTEXT_TOKEN_BUDGET
} from "../ai/context-builder";
import { isLightResearch, normalizeReasoningLevel, writesWhileSearching } from "../ai/task-policy";
import { withoutMarks } from "./sentence-marks";
import { canonicalDetail, normalizeOutputScriptHeadings } from "../ai/result-utils";
import { normalizeDetailHeadings, normalizeMathDelimiters } from "../ai/markdown-blocks";
import { checkCounts, countIssueText, standardTemplate } from "../ai/detail-templates";
import { decidedTemplateFromDetail, demoteUnknownHeadings } from "../ai/detail-sections";
import { foldEmptySections } from "../ai/empty-sections";
import { proofreadsRun, type AiResult, type ReasoningLevel, type TaskContext } from "../ai/types";
import { isSearchNotPerformed } from "../ai/search-not-performed";
import {
  noteLanguageOf,
  outputStructure,
  translate,
  translateNote,
  t,
  type ContentLanguage,
  type UiLanguage
} from "../i18n";
import { claudeModelChoice } from "../ai/providers/provider";
import type { CodexAppServerRuntime, CodexWebSearchEvent } from "../ai/runtime/codex-app-server";
import type { ClaudeCodeCliRuntime } from "../ai/runtime/claude-code-cli";
import type { AiExchangeLog, AiMilestones } from "../ai-exchange-log";
import type { AiUsageStore, UsageAction } from "./ai-usage-store";
import type { ResearchObserver, ResearchStageName } from "../ai/research-observer";
import type { AiRuntimeId, RuntimeTaskControls } from "./ai-runtime";
import { prepareStep, type StepDefinition } from "./step-runner";
import { runAttempts, type Attempt, type AttemptClock } from "./attempt-runner";
import { AiCalls, type AiCallExchange } from "./ai-calls";
import { aiRuntimeForModel } from "./ai-runtime-service";
import {
  requestBudget,
  condensable,
  resolveSourceDelivery,
  sourceText,
  MAX_CONDENSE_CALLS,
  estimateCondenseCalls,
  CLAUDE_WHOLE_SOURCE_TOKEN_LIMIT
} from "./source-gateway";
import { askInGroups } from "./steps/research-lookup/groups";
import { findPagesStep, openNamedStep, readPagesStep } from "./steps/research-pages/step";
import { lookUpPages, programReads, type FoundReply, type PageOpener, type PageReading } from "./page-lookup";
import { referenceTask } from "./steps/reference/step";
import {
  lookupQuotes,
  lookupPages,
  lookupText,
  outlineText,
  researchLookupDraftStep,
  researchLookupOutlineStep,
  researchLookupStep,
  type ResearchLookup,
  type ResearchLookupRequest
} from "./steps/research-lookup/step";
import { listsPages, lookupSearches, ownSearches } from "./steps/research-lookup/search-limit";
import { taskResponseShape } from "./steps/task/schemas";
import { detachLinks } from "./detach-links";
import { numberSources, numbersWanted } from "./numbered-sources";
import { listSearchedPages, takeSearchedPages } from "./steps/task/searched-pages";
import {
  fetchableSearches,
  openedUrlsFromEvents,
  searchedUrlsFromEvents,
  searchQueriesFromEvents
} from "./argument-map/source-proof";
import { guardGivenMedia, mediaGiven } from "../ai/markdown-neutralize";
import { dropUnverifiedUrls, markedUrlsIn, markUnverifiedUrls, webUrlKey, webUrlsIn } from "./web-sources";
import {
  attachFullText,
  fetchFullTexts,
  splitFullText,
  wantsFullText,
  type FetchFile,
  type FullTextFile
} from "./full-text";
import {
  dropUnplayableVideos,
  keepOpenedVideoEmbeds,
  restoreDroppedMedia,
  videoUrlsInText,
  type VideoPlayableCheck
} from "./video-embeds";
import { inTextPhrases, wroteOtherLanguage } from "../ai/section-locale";
import { bareCalloutLines, titleBareCallouts } from "../ai/callout-titles";
import { repairCounts } from "./steps/task/fragments";
import { createTaskStep, taskStepId, type TaskStepRole } from "./steps/task/step";
import { chartStep, ChartRejected } from "./steps/chart/step";
import { applyCharts, existingDiagrams, type ChartCode } from "./steps/chart/insert";
import { localDate } from "./map-chat-transcript";
import { readerFacingDetail, wantsNotePreview } from "./steps/task/render";
import { attachSourceQuotes, splitSourceQuotes, withoutFragments } from "./source-quotes";
import { chartsWanted, selectionFromContext } from "./steps/task/assemble";
import { renderTaskSteer } from "./steps/task-steer/steer";

/** In a look-up, no page that opened needed longer than 26 s (186 measured); those that did never opened. */
const LOOKUP_PAGE_DEADLINE_MS = 30_000;

/**
 * How many independent requests of one condensing round run at the same time. Twelve, the batch research limit, so every
 * extract (at most thirteen under the call cap) usually goes out in one wave instead of waiting for a slot.
 */
export const CONDENSE_EXTRACT_CONCURRENCY = 12;

export { extractJsonObject } from "./steps/task/parse";

function cancelled(): Error {
  const error = new Error(t("ui.ai_task_cancelled"));
  error.name = "AbortError";
  return error;
}

function isAbortError(error: unknown): boolean {
  return !!error && typeof error === "object" && (error as { name?: unknown }).name === "AbortError";
}
/** What one attempt of the observed main call needs on top of the shared controls. */
interface AttemptSetup {
  signal: AbortSignal;
  /** The exchange id the previous attempt promised when it was replaced. */
  exchangeId?: string;
  extraMilestones: () => AiMilestones;
  hooks: Pick<
    RuntimeTaskControls,
    | "onAccepted"
    | "stream"
    | "onStreamMode"
    | "onFirstEvent"
    | "onStage"
    | "onStructuredDelta"
    | "onActivity"
    | "onSteer"
  >;
  onExchange: (id: string) => void;
  /** Every web event of this attempt's call (display only). */
  onWebEvent: (event: CodexWebSearchEvent) => void;
  /** Runs when the reply arrives; throws for a superseded attempt so its entry is not flipped from failed back to received. */
  afterReply: () => void;
}

export interface AiTaskServiceOptions {
  /** Clock of the first-event watchdog. Absent: the real one. */
  clock?: AttemptClock;
  /** The local date (YYYY-MM-DD) a prompt states when the request names none. Absent: the machine's local date. */
  today?: () => string;
  pluginDirectory: () => string;
  language: () => UiLanguage;
  defaultReasoning: () => ReasoningLevel;
  exchangeLoggingEnabled: () => boolean;
  exchanges: () => AiExchangeLog | null;
  /** The plugin-wide registry shared with every other AiCalls consumer. */
  activeTasks?: Map<string, AbortController>;
  /** Told when a reply is plainly not in the language that was asked for; the result is used all the same. */
  otherLanguage?: (title: string, wanted: ContentLanguage) => void;
  /** Where each provider call's token usage is recorded (always on, unlike the exchange log). Absent or null: not recorded. */
  usage?: () => Pick<AiUsageStore, "record"> | null;
  codexRuntime: (directory: string, local: boolean) => CodexAppServerRuntime;
  claudeRuntime: (directory: string) => ClaudeCodeCliRuntime;
  /** True when Obsidian's mermaid parses the diagram. Absent: the chart step skips the parse check. */
  mermaidParses?: (code: string) => Promise<boolean>;
  /** Syntax check of each mermaid block in a model-written detail: a block the parser rejects is written as plain code. Absent: no check. */
  mermaidSyntax?: MermaidSyntaxCheck;
  /** The "Add diagrams after research" setting. Absent: diagrams are on. */
  diagramsEnabled?: () => boolean;
  /** The "web research" switch as it is now, for a request that carries no switches of its own. Absent: the web is allowed. */
  webAllowed?: () => boolean;
  /** See {@link AiCallsOptions.webModel}. */
  webModel?: (model: string) => string;
  /** GET of a raw GitHub file for a full-text request (Obsidian requestUrl). Absent: nothing is fetched and the note says so. */
  fetchPage?: FetchFile;
  /** YouTube oEmbed check of a video the research opened: false (private, deleted, embedding off) removes its embed; null (cannot tell) keeps it. Absent: no check. */
  videoPlayable?: VideoPlayableCheck;
  /** A researched note is written by the shared writing rules. Absent or false: as before. */
  writingCore?: () => boolean;
  /** How a full research reads web pages, and a page opener of its own for each card. Absent: the AI opens pages itself. */
  pages?: { reading: () => PageReading; opener: () => PageOpener };
}

/** The usage action of a request: every task (quick or standard) is research, merge is a kind of synthesis; reference rounds and count repairs are "other"; chart calls name their own. */
function usageActionOf(context: TaskContext, role?: TaskStepRole): UsageAction {
  if (role !== undefined || context.countRepair) return "other";
  if (context.mode === "synthesize" || context.mode === "merge") return "synthesize";
  return "research";
}

export class AiTaskService {
  constructor(private readonly options: AiTaskServiceOptions) {}

  async askModel(
    input: TaskContext,
    model: string,
    reasoning?: unknown,
    signal?: AbortSignal,
    onExchange?: (id: string) => void,
    onRequestAccepted?: () => void,
    /** Receives provider web activity in the Codex webSearch event shape; results may contain snippets only, not page bodies. */
    onWebSearchEvent?: (event: CodexWebSearchEvent) => void,
    /** Progress of a research request: stages, the answer being written (never saved) and the slow notice with its re-send. */
    observer?: ResearchObserver
  ): Promise<AiResult> {
    return this.execute(input, model, reasoning, signal, onExchange, onRequestAccepted, onWebSearchEvent, observer);
  }

  /**
   * A card's look-up (the first stage of the fast multi-card research): one call that may search and open
   * pages, whose reply is never trusted as written. The returned `text` keeps an address only where a web event this call
   * received shows it (opened: with its link; only searched: a lead without one; neither: listed as not found), and `webEvents`
   * are those events, for `TaskContext.lookup`. A call in which the model made no web retrieval at all is accepted:
   * nothing in it counts as opened. The overload retry belongs to the caller, once around each single call; this method does not
   * repeat a call (the observer's slow-notice re-send of `sendObserved` is the only repeat).
   */
  async lookUp(
    request: ResearchLookupRequest,
    model: string,
    reasoning: unknown,
    signal?: AbortSignal,
    onExchange?: (id: string) => void,
    onRequestAccepted?: () => void,
    onWebSearchEvent?: (event: CodexWebSearchEvent) => void,
    observer?: ResearchObserver
  ): Promise<ResearchLookup> {
    if (
      request.timeoutMs !== undefined &&
      (!Number.isInteger(request.timeoutMs) || request.timeoutMs < 180_000 || request.timeoutMs > 600_000)
    )
      throw new Error("Invalid AI task timeout.");
    if (this.runtimeIdFor(model) === "claude" && !claudeModelChoice(model))
      throw new Error(t("ui.claude_model_is_not_supported_0", model));
    if (signal?.aborted) throw cancelled();
    const effort = normalizeReasoningLevel(reasoning ?? this.options.defaultReasoning());
    const exchanges = this.options.exchangeLoggingEnabled() ? this.options.exchanges() : null;
    const calls = this.callsIn(this.options.pluginDirectory(), exchanges);
    const noteLanguage = request.contentLanguage ?? request.language;
    // Asked in one reply with the look-up, the outline is written after the searches and follows what they found.
    const settled =
      request.outline && !request.searchOnly
        ? await this.settleSections(request, noteLanguage, model, effort, calls, signal, onRequestAccepted)
        : "";
    if (signal?.aborted) throw cancelled();
    const heard = { onExchange, onRequestAccepted, onWebSearchEvent };
    const step = request.outline && request.searchOnly ? researchLookupOutlineStep : researchLookupStep;
    const ask = (part: Partial<ResearchLookupRequest>, stop?: AbortSignal, watch?: ResearchObserver) =>
      this.lookUpOnce(step, { ...request, ...part }, model, effort, calls, stop, watch, heard);
    const askAll = (whole: ResearchLookupRequest, stop?: AbortSignal, watch?: ResearchObserver): Promise<FoundReply> =>
      askInGroups(whole, ask, stop, watch);
    const pages = this.options.pages;
    const open = pages && programReads(pages.reading(), request, settled) ? pages.opener() : undefined;
    const found = open
      ? await lookUpPages(
          { ...request, settled },
          {
            find: (it, end, eye) =>
              this.lookUpOnce(findPagesStep, { ...it, searchOnly: true }, model, effort, calls, end, eye, heard),
            read: (it, end, eye) => this.lookUpOnce(readPagesStep, it, model, effort, calls, end, eye, heard, false),
            // It has its addresses; one search is the least the program can hold it to.
            openNamed: (it, end, eye) =>
              this.lookUpOnce(openNamedStep, { ...it, searches: 1 }, model, effort, calls, end, eye, heard),
            ask: askAll,
            open,
            playable: async (id, end) => (await this.options.videoPlayable?.(id, end)) === true
          },
          signal,
          observer
        )
      : await askAll({ ...request, ...(settled ? { settled } : {}) }, signal, observer);
    const { reply, events } = found;
    const quotes = lookupQuotes(reply, events);
    const outline = settled || outlineText(reply, noteLanguage);
    const text = lookupText(reply, events, noteLanguage, false, request.searchOnly);
    return {
      text: [outline, text].filter(Boolean).join("\n\n"),
      ...(outline ? { outlined: true as const } : {}),
      webEvents: events,
      ...(quotes.length ? { quotes } : {}),
      ...(request.searchOnly ? { searchedPages: lookupPages(reply, events) } : {})
    };
  }

  /** One look-up call: its reply and the web events of the attempt that gave it. */
  private async lookUpOnce<Request extends ResearchLookupRequest, Reply>(
    definition: StepDefinition<Request, Reply>,
    request: Request,
    model: string,
    effort: ReasoningLevel,
    calls: AiCalls,
    signal: AbortSignal | undefined,
    observer: ResearchObserver | undefined,
    {
      onExchange,
      onRequestAccepted,
      onWebSearchEvent
    }: {
      onExchange?: (id: string) => void;
      onRequestAccepted?: () => void;
      onWebSearchEvent?: (event: CodexWebSearchEvent) => void;
    },
    web = true
  ): Promise<{ reply: Reply; events: CodexWebSearchEvent[] }> {
    const events: CodexWebSearchEvent[] = [];
    const step = prepareStep(definition, {
      ...request,
      today: request.today ?? this.options.today?.() ?? localDate(new Date())
    });
    const timeoutMs =
      request.timeoutMs === undefined ? undefined : Math.min(600_000, Math.max(180_000, request.timeoutMs));
    const sendLookup = async (setup?: AttemptSetup): Promise<{ raw: string }> => {
      events.length = 0;
      let pending = true;
      const live = (): boolean => pending && !setup?.signal.aborted && !signal?.aborted;
      try {
        const raw = await calls.run(
          step,
          {
            model,
            effort,
            topic: request.title,
            mode: "task",
            taskName: "ai-lookup",
            signal: setup?.signal ?? signal ?? new AbortController().signal,
            localCodex: !web,
            usage: { action: "research", mapPath: request.usageMapPath },
            ...(request.admission ? { admission: request.admission } : {}),
            ...(request.noContentLog ? { noContentLog: true } : {}),
            requestLog: "request",
            stopped: cancelled,
            task: {
              ...(timeoutMs !== undefined
                ? {
                    timeoutMs,
                    timeoutMessage: translate(
                      this.options.language(),
                      "ui.aim_task_timeout",
                      Math.ceil(timeoutMs / 60_000)
                    )
                  }
                : {}),
              ...(web
                ? {
                    // Search and page opening are both allowed; a card that needs no web may do without.
                    webSearchOnly: true,
                    optionalWebSearch: true,
                    ...(request.searchOnly ? { webFetch: false } : {}),
                    // One dead page would hold up every card that waits for this look-up.
                    pageDeadlineMs: LOOKUP_PAGE_DEADLINE_MS
                  }
                : { textOnly: true }),
              ...lookupSearches(request, web),
              webSearch: web,
              onAccepted: onRequestAccepted,
              onWebSearchEvent: event => {
                if (!live()) return;
                events.push(event);
                onWebSearchEvent?.(event);
                setup?.onWebEvent(event);
              },
              ...(setup ? setup.hooks : {})
            },
            ...(setup
              ? { exchangeId: setup.exchangeId, extraMilestones: setup.extraMilestones, afterReply: setup.afterReply }
              : {}),
            onBegin: id => {
              setup?.onExchange(id);
              onExchange?.(id);
            }
          },
          (raw, exchange) => {
            const reply = step.parse(raw);
            exchange.parsed();
            return JSON.stringify(reply);
          }
        );
        return { raw };
      } finally {
        pending = false;
      }
    };
    const { raw } = observer
      ? await this.sendObserved(observer, signal, onRequestAccepted, sendLookup)
      : await sendLookup();
    if (signal?.aborted) throw cancelled();
    return { reply: JSON.parse(raw) as Reply, events: [...events] };
  }

  /** The question and sections of one card as text, from a call without the web; empty when the reply named none. */
  private async settleSections(
    request: ResearchLookupRequest,
    language: ContentLanguage,
    model: string,
    effort: ReasoningLevel,
    calls: AiCalls,
    signal?: AbortSignal,
    onRequestAccepted?: () => void
  ): Promise<string> {
    const step = prepareStep(researchLookupDraftStep, request);
    return calls.run(
      step,
      {
        model,
        effort,
        topic: request.title,
        mode: "task",
        taskName: "ai-lookup-draft",
        signal: signal ?? new AbortController().signal,
        localCodex: true,
        usage: { action: "research", mapPath: request.usageMapPath },
        ...(request.admission ? { admission: request.admission } : {}),
        ...(request.noContentLog ? { noContentLog: true } : {}),
        requestLog: "request",
        stopped: cancelled,
        task: {
          timeoutMs: 180_000,
          timeoutMessage: translate(this.options.language(), "ui.aim_task_timeout", 3),
          webSearch: false,
          textOnly: true,
          searchBudget: 0,
          onAccepted: onRequestAccepted
        }
      },
      (raw, exchange) => {
        const reply = step.parse(raw);
        exchange.parsed();
        return outlineText(reply, language);
      }
    );
  }

  /**
   * Condenses the context's reference groups into findings once, so several requests can share them
   * (pass the result as `preparedReferenceFindings`). Refuses before sending when the estimated request count is over the cap;
   * a failed extraction throws and nothing falls back to no sources.
   */
  async condenseReferences(
    context: TaskContext,
    model: string,
    reasoning?: unknown,
    signal?: AbortSignal,
    onRequestAccepted?: () => void
  ): Promise<string> {
    if (!(context.referenceGroups ?? []).some(group => group.documents.length)) return "";
    if (signal?.aborted) throw new DOMException("Aborted", "AbortError");
    if (estimateCondenseCalls(context.referenceGroups ?? []) > MAX_CONDENSE_CALLS)
      throw new Error(t("ui.source_context_exceeds_budget"));
    return this.extractReferenceFindings(
      context,
      model,
      reasoning ?? this.options.defaultReasoning(),
      signal,
      onRequestAccepted
    );
  }

  /** `role` names the two reference rounds so they are logged as their own steps; every other request is a task or AIM step. */
  private async execute(
    input: TaskContext,
    model: string,
    reasoning: unknown,
    signal: AbortSignal | undefined,
    onExchange: ((id: string) => void) | undefined,
    onRequestAccepted: (() => void) | undefined,
    onWebSearchEvent: ((event: CodexWebSearchEvent) => void) | undefined,
    observer: ResearchObserver | undefined,
    role?: TaskStepRole
  ): Promise<AiResult> {
    if (
      input.timeoutMs !== undefined &&
      (!Number.isInteger(input.timeoutMs) || input.timeoutMs < 180_000 || input.timeoutMs > 600_000)
    )
      throw new Error("Invalid AI task timeout.");
    const provider = this.runtimeIdFor(model);
    if (provider === "claude" && !claudeModelChoice(model)) {
      throw new Error(t("ui.claude_model_is_not_supported_0", model));
    }

    // A reference extract or reduce request is sized by the batch packer (REFERENCE_BATCH_CHARACTER_LIMIT, about one token per
    // CJK character by design), not by the source budget: it is neither checked nor cut here.
    const referencePass = role === "reference-extract" || role === "reference-reduce";
    if (!referencePass && sourceBudgetTokens(input.sourceContext) > SOURCE_CONTEXT_TOKEN_BUDGET)
      throw new Error(t("ui.source_context_exceeds_budget"));
    let context = this.webSwitched(
      input.today ? input : { ...input, today: this.options.today?.() ?? localDate(new Date()) }
    );
    if (this.options.writingCore?.()) context = { ...context, writingCore: true };
    // Full-text blocks are program-owned: the model sees a placeholder, never the fetched text, and the blocks go back after the reply.
    const ownsFullText = readerFacingDetail(input) && !input.countRepair;
    const priorFullText = ownsFullText
      ? splitFullText(input.detail ?? "", input.outputLanguage ?? this.options.language())
      : { detail: input.detail, blocks: [], notices: 0 };
    if (priorFullText.detail !== input.detail) context = { ...context, detail: priorFullText.detail };
    // The source quotes are program-owned too: taken out before the model reads the Detail, put back under their sources afterwards.
    const priorQuotes = ownsFullText
      ? splitSourceQuotes(context.detail ?? "")
      : { text: context.detail, quotes: new Map<string, string[]>() };
    // The way to the passage behind a source link goes too: the address alone says which page it is.
    const priorDetail = ownsFullText ? withoutFragments(priorQuotes.text ?? "") : (context.detail ?? "");
    if (priorDetail !== (context.detail ?? "")) context = { ...context, detail: priorDetail };
    let accepted = onRequestAccepted;
    let sourcesWhole = false;
    const referenceGroups = context.referenceGroups ?? [];
    if (referenceGroups.some(group => group.documents.length)) {
      // Reference extraction sends model requests before the main one. The first accepted request
      // counts as the task starting, so callers can move it to the background without waiting.
      let acceptedOnce = false;
      accepted = onRequestAccepted
        ? (): void => {
            if (acceptedOnce) return;
            acceptedOnce = true;
            onRequestAccepted();
          }
        : undefined;
      // A merge or synthesis whose whole request fits the budget sends the documents as they are: an extraction pass would
      // paraphrase (and may drop) the very text being combined, and costs a second request. Otherwise they are condensed
      // (or the caller's prepared findings are used), within the call cap.
      const findings = await resolveSourceDelivery({
        groups: referenceGroups,
        parts: context,
        allowDirect: context.referenceDelivery === "direct",
        prepared: context.preparedReferenceFindings,
        condense: () =>
          context.sharedReferenceCondense
            ? context.sharedReferenceCondense(signal ?? new AbortController().signal)
            : this.extractReferenceFindings(
                { ...context, referenceGroups: condensable(referenceGroups) },
                model,
                reasoning,
                signal,
                accepted
              ),
        overBudget: () => new Error(t("ui.source_context_exceeds_budget")),
        // Claude, one research card: reading the documents in one request beats extraction rounds plus the main request
        // in time and tokens. A batch keeps its one shared condensing: each child sending every document would multiply
        // tokens. Synthesis and merge keep the usual budget (not compared).
        ...(provider === "claude" && (context.mode ?? "task") === "task" && !context.sharedReferenceCondense
          ? { wholeTokenLimit: CLAUDE_WHOLE_SOURCE_TOKEN_LIMIT, onWhole: () => (sourcesWhole = true) }
          : {})
      });
      context = {
        ...context,
        sourceContext: sourceText(referenceGroups, findings, context.sourceContext),
        ...(sourcesWhole ? { sourcesWhole: true as const } : {}),
        // After a look-up this call never goes online, and the look-up that opened the pages carried no document.
        ...(context.researchMode !== "local" && !context.lookup ? { searchOnly: true as const } : {}),
        referenceGroups: undefined,
        preparedReferenceFindings: undefined,
        sharedReferenceCondense: undefined
      };
    }

    const totalStarted = Date.now();
    let prepared: ReturnType<typeof buildPreparedTaskContext>;
    const usual = requestBudget(context);
    // Whole documents were checked against Claude's limit with every part counted, and a reference pass is sized by its
    // batch: nothing may be cut.
    const budget = sourcesWhole || referencePass ? Math.max(usual, contextTokens(context)) : usual;
    try {
      prepared = buildPreparedTaskContext(context, model, budget, provider);
    } catch (error) {
      if (error instanceof EssentialContextOverBudgetError) throw new Error(t("ui.essential_context_exceeds_budget"));
      throw error;
    }
    // The look-up is never cut: when it still does not fit once every optional part is cut, the caller falls back (a typed error).
    if (context.lookup && !referencePass && contextTokens(prepared.context) > budget) throw new LookupOverBudgetError();
    if (prepared.context.sourceContext !== context.sourceContext) {
      throw new Error(t("ui.source_context_exceeds_budget"));
    }
    context = prepared.context;
    if (!input.countRepair) input.onWorkingFindingsSent?.(context.workingFindings ?? "");
    const pluginDirectory = this.options.pluginDirectory();
    const outputLanguage = context.outputLanguage ?? this.options.language();
    const shape = taskResponseShape(context, outputLanguage);
    const step = prepareStep(createTaskStep(taskStepId(role), shape.schema), {
      context,
      language: outputLanguage,
      provider,
      providerLabel: provider === "claude" ? "Claude Code" : "Codex App Server",
      planFigureNames: shape.planFigureNames,
      treeProposals: shape.treeProposals,
      pictureSlots: shape.pictureSlots,
      pagePictures: shape.pagePictures
    });

    console.debug("Visual Agent Map AI metrics", prepared.metrics);
    // A standard research (Research mode of a plain task, not a helper request): its web retrievals are counted for
    // the result. It must make at least one only where the caller does not set `searchOptional` (picture-book
    // author); every other run lets the AI decide. A local run is not in Research mode, so it is not checked.
    const countsWeb =
      (context.mode ?? "task") === "task" &&
      context.researchMode === "research" &&
      role === undefined &&
      !input.countRepair;
    // The picture-book's in-place fix edits a chapter that was researched when it was written: no retrieval is not a failure there (live v6).
    // A writing call after a look-up (`context.lookup`): the web tools are off, but the run stays a research (its mode, its retrieval
    // count and its source proof are those of the look-up's events, which stand in for the pages it opened).
    const withLookup = !!context.lookup && role === undefined && !input.countRepair;
    const lookupEvents: readonly CodexWebSearchEvent[] = withLookup ? (context.lookup?.webEvents ?? []) : [];
    const requiresWeb = countsWeb && !context.searchOptional && !withLookup;
    // Any run that may search the web (a research, an expansion, a brief research; not a helper request).
    const webEnabled = context.researchMode !== "local" && role === undefined && !input.countRepair && !withLookup;
    let retrievals = 0;
    // Research web events support source proof, video validation and full-text retrieval.
    const webEvents: CodexWebSearchEvent[] = [];
    // A standard research that asks for a file's full text: the raw files the provider opened are fetched after the reply.
    const fullText = countsWeb && readerFacingDetail(input) && wantsFullText(context);
    const webHook: ((event: CodexWebSearchEvent) => void) | undefined = webEnabled
      ? event => {
          if (event.method === "item/completed") retrievals++;
          // Kept for the argument proof and for the video check below (only the pages this call opened may be embedded).
          webEvents.push(event);
          onWebSearchEvent?.(event);
        }
      : onWebSearchEvent;
    const providerStarted = Date.now();
    const effort = normalizeReasoningLevel(reasoning ?? this.options.defaultReasoning());
    const exchanges = this.options.exchangeLoggingEnabled() ? this.options.exchanges() : null;
    let exchangeId = "";

    // Set once the first request's entry is closed because the repair request replaced it; the catch must not reopen it.
    let supersededClosed = false;
    let stage = t("log.stage_starting_ai");
    try {
      const controls = {
        ...(input.timeoutMs !== undefined
          ? {
              timeoutMs: Math.min(600_000, Math.max(180_000, input.timeoutMs)),
              // The timeout is an interface message: it follows the interface language, not the content language.
              timeoutMessage: translate(
                this.options.language(),
                "ui.aim_task_timeout",
                Math.ceil(Math.min(600_000, Math.max(180_000, input.timeoutMs)) / 60_000)
              )
            }
          : {}),
        // The web is offered but not required (searchOptional): keep the web-only tool sandbox, accept 0 retrievals.
        ...(requiresWeb
          ? { webSearchOnly: true }
          : webEnabled && (context.mode === undefined || context.mode === "task")
            ? { webSearchOnly: true, optionalWebSearch: true }
            : {}),
        // Codex honours webFetch only on its web-only thread, so both are set.
        ...(context.searchOnly && !withLookup
          ? { webSearchOnly: true, optionalWebSearch: !requiresWeb, webFetch: false }
          : {}),
        // 淺研究 reads the search results only, as its look-up does.
        ...(webEnabled && writesWhileSearching(context)
          ? { webSearchOnly: true, optionalWebSearch: true, webFetch: false }
          : {}),
        // Both carry text that came from web pages and only write: no shell, files, MCP or other tools on Codex.
        ...(withLookup || input.countRepair ? { textOnly: true } : {}),
        onAccepted: accepted,
        // Search depth guides investigation; only a quick research that goes online in this call itself has a query cap.
        ...ownSearches(context, withLookup),
        webSearch: context.researchMode !== "local" && !withLookup,
        onRequest: (): void => {
          stage = t("log.stage_waiting_reply");
        }
      };
      const calls = this.callsIn(pluginDirectory, exchanges);
      const sendOnce = async (setup?: AttemptSetup): Promise<{ raw: string }> => ({ raw: await sendRaw(setup) });
      const sendRaw = async (setup: AttemptSetup | undefined): Promise<string> => {
        let pending = true;
        const live = (): boolean => pending && !setup?.signal.aborted && !signal?.aborted;
        try {
          return await calls.run(
            step,
            {
              model,
              effort,
              topic: context.title,
              mode: context.mode ?? "task",
              taskName: "ai-task",
              signal: setup?.signal ?? signal ?? new AbortController().signal,
              localCodex: context.researchMode === "local" || withLookup,
              usage: { action: usageActionOf(context, role), mapPath: context.usageMapPath },
              ...(context.admission ? { admission: context.admission } : {}),
              ...(context.noContentLog ? { noContentLog: true } : {}),
              // A book chapter is read and written in one call, on the book's own writing model.
              ...(context.bookPictures ? { ownWebModel: true as const } : {}),
              requestLog: "request",
              // The service ends the entry: parsed, a stage failure, a re-ask, a re-send or a superseded first reply.
              entryEnd: "caller",
              stopped: cancelled,
              task: {
                ...controls,
                onRequest: () => {
                  if (live()) controls.onRequest();
                },
                onWebSearchEvent:
                  webHook || setup
                    ? event => {
                        if (!live()) return;
                        webHook?.(event);
                        setup?.onWebEvent(event);
                      }
                    : undefined,
                ...(setup ? setup.hooks : {})
              },
              ...(setup
                ? { exchangeId: setup.exchangeId, extraMilestones: setup.extraMilestones, afterReply: setup.afterReply }
                : {}),
              onBegin: id => {
                exchangeId = id;
                setup?.onExchange(id);
                onExchange?.(id);
              }
            },
            raw => raw
          );
        } finally {
          pending = false;
        }
      };
      // Only the main call of a research request is observed (not reference extraction, a count repair or the chart step).
      let raw = "";
      for (let attempt = 1; ; attempt++) {
        retrievals = 0;
        webEvents.length = 0;
        try {
          ({ raw } =
            observer && role === undefined && !input.countRepair
              ? await this.sendObserved(observer, signal, accepted, sendOnce)
              : await sendOnce());
          break;
        } catch (error) {
          // No retrieval at all: asked once more; a second time is a failure and nothing is written from it.
          if (!requiresWeb || attempt >= 2 || signal?.aborted || !isSearchNotPerformed(error)) throw error;
          if (this.options.exchangeLoggingEnabled())
            exchanges?.failed(
              exchangeId,
              input.noContentLog ? "failed" : error instanceof Error ? error.message : String(error)
            );
        }
      }
      if (signal?.aborted) throw cancelled();
      stage = t("log.stage_parsing_reply");
      let result = step.parse(raw);
      // What proves a page was opened: the events of this call and, after a look-up, the look-up's (never the model's own claim).
      const proofEvents = [...lookupEvents, ...webEvents];
      const provesWeb = countsWeb || withLookup;
      if (countsWeb) {
        result.retrievals = retrievals + lookupEvents.filter(event => event.method === "item/completed").length;
        result.searches = proofEvents.filter(
          event =>
            event.method === "item/completed" &&
            (event.params as { item?: { action?: { type?: string } | null } }).item?.action?.type === "search"
        ).length;
      }
      const pagesOpened = provesWeb ? openedUrlsFromEvents(proofEvents) : [];
      // A search-only run and a brief research open no page: the urls the search returned stand in for the opened ones (marking, videos).
      const openedUrls =
        provesWeb && (context.searchOnly || isLightResearch(context))
          ? [...pagesOpened, ...searchedUrlsFromEvents(proofEvents)]
          : pagesOpened;
      // A YouTube embed stays only when this call opened that video's page or the user pasted it (the task text or their own text
      // nodes); a run that opens no pages (Quick) keeps only pasted ones. The count repair's detail goes through the same filter below.
      const videoUrls =
        (context.mode ?? "task") === "task" && role === undefined && !input.countRepair
          ? [
              ...(context.videoMode === "off" ? [] : openedUrls),
              ...videoUrlsInText(`${input.task}\n${input.userTexts ?? ""}`),
              ...videoUrlsInText(input.planUserText ?? "")
            ]
          : null;
      const filterVideos = async (detail: string, urls: readonly string[]): Promise<string> => {
        let kept = keepOpenedVideoEmbeds(detail, urls, input.detail);
        // Research rewrites the note and may drop its videos and pictures; an edit task may delete them on purpose.
        let restored = new Set<string>();
        if (countsWeb && input.detail?.trim() && !context.bookPictures) {
          const back = restoreDroppedMedia(kept, input.detail);
          kept = back.detail;
          restored = back.restoredVideoIds;
        }
        return dropUnplayableVideos(kept, input.detail, this.options.videoPlayable, signal, restored);
      };
      if (videoUrls) result.detail = await filterVideos(result.detail, videoUrls);
      // Read from the reply as it came, before the program adds sources in their own language. No second call: the user is told.
      if (
        readerFacingDetail(input) &&
        role === undefined &&
        !input.countRepair &&
        wroteOtherLanguage(`${result.summary}\n${result.detail}`, outputLanguage, `${input.task}\n${input.rules}`)
      )
        this.options.otherLanguage?.(input.title, outputLanguage);
      if (readerFacingDetail(input)) {
        result.detail = normalizeMathDelimiters(normalizeDetailHeadings(result.detail));
        result.detail = normalizeOutputScriptHeadings(result.detail, outputLanguage, input.detailTemplate, input);
        result.summary = normalizeMathDelimiters(result.summary);
      }
      for (const key of referenceGroups.length ? (["summary", "checkAnswer"] as const) : [])
        if (result[key]) result[key] = resolveSummaryReferences(result[key], referenceGroups);
      // The optional preview is read only when this request asked for it; like the summary it carries no [S#] markers and uses the note's math delimiters.
      if (!wantsNotePreview(input)) delete result.preview;
      else if (result.preview !== undefined) {
        result.preview = normalizeMathDelimiters(result.preview);
        if (referenceGroups.length) result.preview = resolveSummaryReferences(result.preview, referenceGroups);
      }
      if (readerFacingDetail(input)) {
        // A run in Japanese and the like is asked in English: the phrases the prompt fixes follow the text. Callouts the
        // prompt leaves bare get a title in the note's language (the user's own bare ones stay).
        if (outputStructure(outputLanguage)) {
          const sample = `${result.summary}\n${result.detail}`;
          const own = (text = ""): Set<string> => new Set(text.split("\n"));
          result.summary = inTextPhrases(result.summary, sample, own(input.summary));
          result.detail = inTextPhrases(result.detail, sample, own(input.detail));
          if (result.preview !== undefined) result.preview = inTextPhrases(result.preview, sample, own(input.summary));
        }
        result.detail = titleBareCallouts(
          result.detail,
          noteLanguageOf(outputLanguage),
          bareCalloutLines(input.detail ?? "")
        );
      }
      // Runs without sources too, so a source footnote kept from the previous detail keeps its definition.
      if (referenceGroups.length || /\[\^/.test(result.detail))
        result.detail = resolveDetailReferences(result.detail, referenceGroups, input.detail, input.detailTemplate);
      // Every reply of execute passes here (task run, AIM steps, the count repair's own run), before anything is written.
      result.detail = await demoteUnparsableMermaid(result.detail, this.options.mermaidSyntax);
      if (signal?.aborted) throw cancelled();
      if (this.options.exchangeLoggingEnabled()) exchanges?.parsed(exchangeId);
      // "AI suggested", first research or a whole rewrite: the sections the AI wrote become the note's template (one call; no repair follows).
      const aiDecides = input.aiSections === "decide";
      if (
        aiDecides &&
        (input.mode ?? "task") === "task" &&
        !input.countRepair &&
        (input.updateMode === "fresh" || !input.detail?.trim())
      ) {
        result.detail = foldEmptySections(
          result.detail,
          (result.pictureSlots ?? result.chosenPictures?.map(({ slot }) => slot))?.map(slot => slot.section)
        );
        const decided = decidedTemplateFromDetail(result.detail, noteLanguageOf(outputLanguage));
        if (decided.ok) result.decidedTemplate = decided.template;
        else result.aiSectionsFallback = true;
      }
      // "AI suggested", later research: a section the note does not have stays inside the section before it.
      if (input.aiSections === "follow" && input.detailTemplate)
        result.detail = demoteUnknownHeadings(result.detail, input.detailTemplate);
      const template = input.detailTemplate;
      if (
        template &&
        !aiDecides &&
        template.sections.some(section => section.count) &&
        input.detailFormat !== "adaptive" &&
        // A top reply holds only the new findings, so a count over the whole page means nothing.
        input.updateMode !== "top"
      ) {
        let issues = checkCounts(canonicalDetail(result.detail, noteLanguageOf(outputLanguage), template), template);
        if (issues.length && !input.countRepair) {
          const firstExchangeId = exchangeId;
          try {
            const repaired = await this.execute(
              {
                ...input,
                // A fresh write-back hides the old Detail from the model; the repair is told to adjust the first reply,
                // so it has to see that reply.
                updateMode: input.updateMode === "fresh" ? undefined : input.updateMode,
                detail: result.detail,
                summary: result.summary,
                task: repairCounts(
                  outputLanguage,
                  issues.map(issue => `- ### ${issue.section}: ${countIssueText(issue, outputLanguage)}`).join("\n")
                ),
                workingFindings: "",
                sourceContext: "",
                referenceGroups: [],
                researchMode: "local",
                // The repair never reads the look-up and never has it vouch for an address.
                lookup: undefined,
                notePreview: undefined,
                countRepair: true,
                // The first reply's suggestion survives (only its detail is taken from the repair); the repair never asks again.
                titleCheck: undefined
              },
              model,
              reasoning,
              signal,
              onExchange,
              undefined,
              undefined,
              undefined,
              role
            );
            // Only the detail comes from the repair; it runs local, so its summary, suggestions and visual
            // references would replace the first reply's with less.
            result = {
              ...result,
              detail: videoUrls ? await filterVideos(repaired.detail, videoUrls) : repaired.detail
            };
            issues = checkCounts(canonicalDetail(result.detail, noteLanguageOf(outputLanguage), template), template);
          } catch (error) {
            if (signal?.aborted || isAbortError(error) || isBudgetExhausted(error)) throw error;
          } finally {
            // The repair has its own entry, which the caller finishes; close the first one that it supersedes.
            if (this.options.exchangeLoggingEnabled()) exchanges?.completed(firstExchangeId);
            supersededClosed = true;
          }
        }
        result.formatIssues = issues;
      }
      // After the count repair (whose reply could drop a marker) and before the program's full-text blocks: a web URL this reply
      // adds that the run never opened and no input held is marked unverified (a Quick run opens none). A top reply is only the new part.
      if (readerFacingDetail(input) && !input.countRepair && role === undefined) {
        // The user, the task and a reference document vouch for a URL even if the previous Detail marked it.
        const given = [
          input.task,
          input.userTexts,
          input.planUserText,
          ...(input.referenceGroups ?? []).flatMap(group => group.documents.map(document => document.content))
        ];
        const markers = (["zh-TW", "en"] as const).map(language => translateNote(language, "note.source_unverified"));
        // A URL the previous Detail still marks was never vouched for: dropping the marker in a rewrite does not make it known.
        const unvouched = new Set(markedUrlsIn(input.detail ?? "", markers).map(webUrlKey));
        const known = webUrlsIn([input.detail, input.sourceContext].filter(Boolean).join("\n")).filter(
          url => !unvouched.has(webUrlKey(url))
        );
        const givenUrls = webUrlsIn(given.filter(Boolean).join("\n"));
        const sourceCheck = context.sourceCheck;
        const searchedAll = provesWeb ? searchedUrlsFromEvents(proofEvents) : [];
        const searchedUrls = sourceCheck === "summary" ? searchedAll : [];
        // The pages a later proofread may fetch: opened by this run, returned by its search, or given.
        // A search-only run carries private reference documents: it never lets the program request an address the model wrote, so the
        // pages it "opened" (the model's own addresses) are left out.
        const sourceUrls = [...new Set([...(context.searchOnly ? [] : pagesOpened), ...searchedAll, ...givenUrls])];
        if (sourceUrls.length) result.sourceUrls = sourceUrls;
        // The writer after a look-up has no web tool: the page sentences come from the look-up that opened the pages. Candidates only.
        if (withLookup && context.lookup?.quotes?.length)
          result.sourceQuotes = [...(result.sourceQuotes ?? []), ...context.lookup.quotes].slice(0, 120);
        // Its pages were opened, or are compared afterwards: the line that says none was, and to run a full one, goes; the links stay.
        if (provesWeb && proofreadsRun(context)) result.detail = takeSearchedPages(result.detail, true).detail;
        // Looked up and written in one call: no look-up named pages, so the list is what the text itself cites.
        const inOneCall = provesWeb && !withLookup && writesWhileSearching(context);
        const searchedPages = inOneCall
          ? []
          : withLookup && listsPages(context)
            ? context.lookup?.searchedPages
            : undefined;
        if (!searchedPages && numbersWanted(context))
          result.detail = numberSources(result.detail, {
            language: outputLanguage,
            template:
              result.decidedTemplate ?? input.detailTemplate ?? standardTemplate(noteLanguageOf(outputLanguage)),
            own: input.detail
          });
        const before = webUrlsIn(result.detail).length;
        if (searchedPages) {
          // A search-only look-up: which page holds which sentence is unknown. The writer cites as in every other run, then the program
          // moves its links from the sentences to one list at the end. The earlier list vouches for no sentence either: it is taken
          // out of both texts and written again with the new pages.
          const old = takeSearchedPages(input.detail ?? "");
          const vouched = new Set(
            webUrlsIn([old.detail, input.sourceContext].filter(Boolean).join("\n")).map(webUrlKey)
          );
          const kept = new Set([...known.map(webUrlKey).filter(key => vouched.has(key)), ...givenUrls.map(webUrlKey)]);
          const template =
            result.decidedTemplate ?? input.detailTemplate ?? standardTemplate(noteLanguageOf(outputLanguage));
          const top = input.updateMode === "top";
          const found = new Set(searchedAll.map(webUrlKey));
          const reply = takeSearchedPages(inOneCall ? withoutMarks(result.detail, input.detail) : result.detail);
          const body = detachLinks(
            reply.detail,
            keys => keys.some(key => kept.has(key)),
            markers,
            template,
            old.detail
          );
          result.detail = listSearchedPages(
            body.text,
            [...(top ? [] : old.pages), ...searchedPages, ...body.links.filter(link => found.has(webUrlKey(link.url)))],
            outputLanguage,
            template,
            top ? webUrlsIn(input.detail ?? "") : []
          );
          if (inOneCall) {
            result.summary = withoutMarks(result.summary);
            if (result.preview) result.preview = withoutMarks(result.preview);
            const mayFetch = new Set(searchedUrlsFromEvents(fetchableSearches(proofEvents)).map(webUrlKey));
            const cited = body.links.map(link => link.url).filter(url => mayFetch.has(webUrlKey(url)));
            if (cited.length) result.citedPages = [...new Set(cited)];
          }
        } else if (sourceCheck === "open")
          // The book's "open the pages" check: a link this call did not open (and no input held) is removed, never marked.
          result.detail = dropUnverifiedUrls(result.detail, known, markers, [...openedUrls, ...givenUrls]);
        else
          result.detail = markUnverifiedUrls(
            result.detail,
            known,
            translateNote(outputLanguage, "note.source_unverified"),
            markers,
            // "summary": a url this call's web search returned is vouched for too.
            [...openedUrls, ...searchedUrls, ...givenUrls]
          );
        if (sourceCheck !== undefined) {
          const after = webUrlsIn(result.detail).length;
          const marked = markedUrlsIn(result.detail, markers).length;
          // Counts only, never a url or text.
          console.debug("VAM source check", {
            mode: sourceCheck,
            searched: searchedUrls.length,
            opened: openedUrls.length,
            marked,
            dropped: Math.max(0, before - after)
          });
        }
      }
      // A run that held private documents never lets the model's picture address through unless the program gave it (see guardGivenMedia).
      if (role === undefined && !input.countRepair && referenceGroups.some(group => group.documents.length)) {
        // The user's own words (text nodes) count as they are; a note or document an earlier AI run may have written counts only by
        // its live pictures. That includes the task: it can be a stored Prompt that an earlier run's suggestion wrote.
        const given = mediaGiven(
          [
            input.userTexts,
            webEnabled || withLookup ? searchedUrlsFromEvents(fetchableSearches(proofEvents)).join("\n") : undefined
          ],
          [
            input.task,
            input.detail,
            input.summary,
            input.sourceContext,
            ...referenceGroups.flatMap(group => group.documents.map(document => document.content))
          ]
        );
        const guard = (text: string): string => guardGivenMedia(text, given);
        result.detail = guard(result.detail);
        result.summary = guard(result.summary);
        if (result.preview !== undefined) result.preview = guard(result.preview);
        result.suggestions = result.suggestions.map(item => ({
          ...item,
          task: guard(item.task),
          contribution: guard(item.contribution)
        }));
        // A reference is written as `**title**`, `![title](imageUrl)` and text lines: every text field is guarded, and the item stays
        // only when its own picture line (with the guarded title) is clean as it stands and no address holds a space or a change.
        result.visualReferences = result.visualReferences.flatMap(item => {
          const title = guard(item.title);
          const picture = `![${title.trim()}](${item.imageUrl})`;
          if (/\s/.test(item.imageUrl) || /\s/.test(item.sourceUrl) || guard(item.sourceUrl) !== item.sourceUrl)
            return [];
          if (guard(picture) !== picture || guard(`![](${item.imageUrl})`) !== `![](${item.imageUrl})`) return [];
          return [
            {
              ...item,
              title,
              description: guard(item.description),
              formula: guard(item.formula),
              palette: item.palette.map(guard)
            }
          ];
        });
      }
      // After the count repair, so the repair never sees (or rewrites) the fetched text.
      // Every reader-facing reply passes here: a block the model wrote under the VAM label is never kept as the program's.
      if (ownsFullText) {
        // A search-only run carries private documents: an address the model opened is never requested.
        const opened = fullText && !context.searchOnly ? pagesOpened : [];
        let files: FullTextFile[] = [];
        if (this.options.fetchPage && opened.length) {
          const fetching = fetchFullTexts(opened, this.options.fetchPage);
          // The fetch itself never rejects: only a Stop ends it early.
          files = await (signal ? untilAborted(signal, fetching) : fetching).catch(() => {
            throw cancelled();
          });
        }
        // A top reply is put above the old Detail, which keeps its blocks: only files it does not have yet are added.
        const top = input.updateMode === "top";
        if (top) files = files.filter(file => !priorFullText.blocks.some(item => item.url === file.url));
        const requested = fullText && !(top && priorFullText.blocks.length);
        result.detail = attachFullText(
          result.detail,
          files,
          outputLanguage,
          top ? [] : priorFullText.blocks,
          requested,
          context.searchOnly
        );
        // A quote line the model copied is never kept as the program's; the earlier ones go back under the sources the reply still
        // cites (a top reply is only the new part: the old Detail keeps its own).
        result.detail = attachSourceQuotes(splitSourceQuotes(result.detail).text, top ? new Map() : priorQuotes.quotes);
      }
      if (signal?.aborted) throw cancelled();
      console.debug("Visual Agent Map AI metrics", {
        ...prepared.metrics,
        providerMs: Date.now() - providerStarted,
        totalMs: Date.now() - totalStarted
      });
      return result;
    } catch (error) {
      if (this.options.exchangeLoggingEnabled() && !supersededClosed)
        exchanges?.failed(
          exchangeId,
          input.noContentLog
            ? "failed"
            : t("log.stage_failure_0_1", stage, error instanceof Error ? error.message : String(error))
        );
      throw error;
    }
  }

  /**
   * The observed main call (S3, D-2026-10-25): see {@link runAttempts}. Here each attempt is one research request; the
   * re-send marks the old attempt's exchange failed and promises the id of the next one.
   */
  private async sendObserved<Sent>(
    observer: ResearchObserver,
    taskSignal: AbortSignal | undefined,
    accepted: (() => void) | undefined,
    send: (setup: AttemptSetup) => Promise<Sent>
  ): Promise<Sent> {
    const clock = this.options.clock;
    const iso = (): string => new Date((clock ?? { now: () => Date.now() }).now()).toISOString();
    const safe = (callback: () => void): void => {
      try {
        callback();
      } catch {
        /* An observer must not be able to fail the request. */
      }
    };
    let promisedId: string | undefined;
    let previousExchange = "";
    // The attempt that is running: a re-send and the slow notice only ever concern it.
    let extra: AiMilestones = {};
    let exchangeId = "";
    const start = (attempt: Attempt): Promise<Sent> => {
      const attemptId = attempt.id;
      const exchangeIdForAttempt = promisedId;
      promisedId = undefined;
      const mine: AiMilestones = previousExchange ? { resendOf: previousExchange } : {};
      extra = mine;
      exchangeId = "";
      const seen = (): boolean => {
        if (attempt.live()) mine.firstEventAt ??= iso();
        return attempt.seen();
      };
      const stage = (name: ResearchStageName, query?: string): void => {
        const stages = (mine.stages ??= []);
        if (stages.length < 20 && stages.at(-1)?.stage !== name) stages.push({ stage: name, at: iso() });
        safe(() => observer.onStage?.(attemptId, name, query));
      };
      const setup: AttemptSetup = {
        signal: attempt.signal,
        exchangeId: exchangeIdForAttempt,
        extraMilestones: () => ({ ...mine }),
        hooks: {
          stream: true,
          onAccepted: (): void => {
            if (!attempt.live()) return;
            accepted?.();
            if (!mine.acceptedAt) {
              mine.acceptedAt = iso();
              // The card shows "waiting for the model" from acceptance, so the stage list starts there (KPI T1).
              (mine.stages ??= []).push({ stage: "waiting", at: mine.acceptedAt });
            }
            attempt.arm();
          },
          onStreamMode: mode => {
            attempt.streamMode(mode);
            if (attempt.live()) safe(() => observer.onStreamMode?.(attemptId, mode));
          },
          // Only when the observer can take additions: a hook here makes Claude open stdin for them (a different input format).
          ...(observer.onSteer
            ? {
                onSteer: (steer: (text: string) => Promise<void>): void => {
                  if (!attempt.live()) return;
                  safe(() =>
                    observer.onSteer?.(attemptId, async text => {
                      // An attempt the user replaced or stopped takes nothing: the text never reaches its process.
                      if (!attempt.live()) throw cancelled();
                      await steer(renderTaskSteer(text));
                    })
                  );
                }
              }
            : {}),
          onFirstEvent: () => {
            seen();
          },
          onStage: (name, query) => {
            if (seen()) safe(() => observer.onStage?.(attemptId, name, query));
          },
          onStructuredDelta: fields => {
            if (!seen()) return;
            const preview = fields ? { summary: fields.summary, detail: fields.detail } : null;
            safe(() => observer.onPreview?.(attemptId, preview));
          },
          onActivity: activity => {
            if (!seen() || activity === "started") return;
            stage(activity);
          }
        },
        onExchange: id => {
          exchangeId = id;
        },
        onWebEvent: event => {
          if (!observer.onSource || event.method !== "item/completed" || !seen()) return;
          for (const query of searchQueriesFromEvents([event]))
            safe(() => observer.onSource?.(attemptId, { kind: "search", query }));
          for (const url of openedUrlsFromEvents([event]))
            safe(() => observer.onSource?.(attemptId, { kind: "page", url }));
        },
        afterReply: () => {
          if (!attempt.live()) throw cancelled();
        }
      };
      return send(setup);
    };
    return runAttempts<Sent>({
      signal: taskSignal,
      clock,
      stopped: cancelled,
      start,
      onAttempt: attempt => observer.onAttempt?.(attempt.id, attempt.number),
      onSlow: (attempt, resend) => {
        extra.slowShownAt = iso();
        observer.onSlow?.(attempt.id, true, resend);
      },
      onCleared: attempt => observer.onSlow?.(attempt.id, false),
      onResend: () => {
        promisedId = randomUUID();
        extra.resentAs = promisedId;
      },
      onReplaced: () => {
        this.failExchange(exchangeId, t("log.research_resent_by_user"));
        previousExchange = exchangeId;
      }
    });
  }

  /**
   * Whether a finished note of this request gets the background chart step: the request asked for charts, the setting
   * is on, and it is a plain research task or synthesis (never a count repair, interim detail, AIM or merge).
   */
  chartEligible(input: TaskContext): boolean {
    const language = input.outputLanguage ?? this.options.language();
    return (
      !!input.addCharts &&
      (input.switches?.charts ?? this.diagramsOn()) &&
      !input.countRepair &&
      !input.intermediateDetail &&
      (input.mode === "task" || input.mode === "synthesize") &&
      // The template decides: no mermaid block in its sections or format rules, no chart step.
      chartsWanted(input.styleSelection ?? selectionFromContext(input, language), input, language)
    );
  }

  /**
   * The chart step for a note that was already written: one local, tool-free model call, run after the write. Returns the
   * detail with the diagrams added, or unchanged when the step finds none or fails; only a stop throws. `onExchange`
   * receives the chart entry's id so the caller can mark it failed when it decides not to apply the result.
   */
  async chartDetail(request: {
    input: TaskContext;
    detail: string;
    /** The count issues of the written note (`AiResult.formatIssues`); the diagrams must not change them. */
    countIssues?: ReturnType<typeof checkCounts>;
    model: string;
    /** The effort the note was written with; absent: the one of the settings. */
    reasoning?: unknown;
    signal?: AbortSignal;
    onExchange?: (id: string) => void;
  }): Promise<string> {
    if (request.signal?.aborted) throw new DOMException("Aborted", "AbortError");
    return this.addCharts(
      request.input,
      request.detail,
      request.countIssues,
      request.input.outputLanguage ?? this.options.language(),
      this.runtimeIdFor(request.model),
      request.model,
      normalizeReasoningLevel(request.reasoning ?? this.options.defaultReasoning()),
      request.signal,
      this.options.exchangeLoggingEnabled() ? this.options.exchanges() : null,
      request.onExchange
    );
  }

  /** Marks an exchange failed with the caller's reason (for example a stale chart that was not applied). */
  failExchange(id: string, reason: string): void {
    if (id && this.options.exchangeLoggingEnabled()) this.options.exchanges()?.failed(id, reason);
  }

  /** The runtime serving `model` (the prompt wording differs per runtime), without starting it or reading the plugin directory. */
  private runtimeIdFor(model: string): AiRuntimeId {
    return aiRuntimeForModel(model, {
      claude: () => this.options.claudeRuntime(this.options.pluginDirectory()),
      codex: local => this.options.codexRuntime(this.options.pluginDirectory(), local)
    }).capabilities.id;
  }

  /** AiCalls over this service's runtimes in `pluginDirectory`, logging to `exchanges` (taken when the request started) while logging stays on. */
  private callsIn(pluginDirectory: string, exchanges: AiExchangeLog | null): AiCalls {
    return new AiCalls({
      runtimeFor: model =>
        aiRuntimeForModel(model, {
          claude: () => this.options.claudeRuntime(pluginDirectory),
          codex: local => this.options.codexRuntime(pluginDirectory, local)
        }),
      ...(this.options.usage ? { usage: this.options.usage } : {}),
      ...(this.options.webModel ? { webModel: this.options.webModel } : {}),
      ...(this.options.activeTasks ? { activeTasks: this.options.activeTasks } : {}),
      exchanges: () => (exchanges && this.options.exchangeLoggingEnabled() ? exchanges : null)
    });
  }

  /**
   * The "web research" switch: off (as the run started, else as it is now), a request that would use the web becomes a
   * local quick run with no images or videos. On, a research without switches of its own is told to search too.
   */
  private webSwitched(context: TaskContext): TaskContext {
    // No mode set counts as web-capable: execute() gives a web tool to everything that is not "local".
    if (context.researchMode === "local") return context;
    const web = context.switches?.web ?? this.options.webAllowed?.();
    if (web === false)
      return { ...context, researchMode: "local", mapAiMode: "quick", visualMode: "off", videoMode: "off" };
    if (context.switches || web === undefined || context.researchMode === undefined) return context;
    return { ...context, switches: { web: true, charts: this.diagramsOn() } };
  }

  private diagramsOn(): boolean {
    return this.options.diagramsEnabled?.() !== false;
  }

  /**
   * The chart step: one local, tool-free model call that proposes diagrams for the finished note. Any failure other than
   * a stop leaves the detail unchanged, so a note is never worse for having been offered diagrams.
   */
  private async addCharts(
    input: TaskContext,
    detail: string,
    countIssues: ReturnType<typeof checkCounts> | undefined,
    language: ContentLanguage,
    provider: "claude" | "codex",
    model: string,
    effort: ReasoningLevel,
    signal: AbortSignal | undefined,
    exchanges: AiExchangeLog | null,
    onExchange?: (id: string) => void
  ): Promise<string> {
    // A note that already has a diagram gets no chart call.
    if (existingDiagrams(detail).count || !detail.trim()) return detail;
    const remaining = 3;
    const pluginDirectory = this.options.pluginDirectory();
    const step = prepareStep(chartStep, {
      title: input.title,
      detail,
      language,
      existingCount: 0,
      existingTypes: [],
      remaining,
      provider
    });
    const aborted = (error: unknown): boolean => !!signal?.aborted || isAbortError(error);
    const codeOf = (error: unknown): ChartCode => (error instanceof ChartRejected ? error.code : "runtime_error");
    const notAdded = (code: ChartCode): string => translate(this.options.language(), "log.chart_not_added_0", code);
    const warn = (code: ChartCode): void => console.warn("Visual Agent Map chart step", code);
    const refuse = (code: ChartCode, exchange: AiCallExchange): string => {
      warn(code);
      exchange.fail(notAdded(code));
      return detail;
    };
    const calls = this.callsIn(pluginDirectory, exchanges);
    try {
      return await calls.run(
        step,
        {
          model,
          effort,
          topic: input.title,
          mode: input.mode ?? "task",
          taskName: "chart",
          signal: signal ?? new AbortController().signal,
          localCodex: true,
          usage: { action: "other", mapPath: input.usageMapPath },
          requestLog: "request",
          stopped: () => new DOMException("Aborted", "AbortError"),
          failMessage: error =>
            aborted(error) ? (error instanceof Error ? error.message : String(error)) : notAdded(codeOf(error)),
          onBegin: onExchange,
          task: {
            timeoutMs: 300_000,
            timeoutMessage: translate(this.options.language(), "ui.ai_task_exceeded_0_minutes", 5),
            webSearch: false,
            textOnly: true,
            searchBudget: 0
          }
        },
        async (raw, exchange) => {
          if (signal?.aborted) throw new DOMException("Aborted", "AbortError");
          const charts = step.parse(raw);
          const applied = await applyCharts(detail, charts, { remaining, parses: this.options.mermaidParses });
          if (exchange.signal.aborted) throw new DOMException("Aborted", "AbortError");
          if (!applied.ok) return refuse(applied.code, exchange);
          const template = input.detailTemplate;
          if (countIssues && template && input.detailFormat !== "adaptive") {
            const after = checkCounts(canonicalDetail(applied.detail, noteLanguageOf(language), template), template);
            if (JSON.stringify(after) !== JSON.stringify(countIssues)) return refuse("counts_changed", exchange);
          }
          exchange.parsed();
          return applied.detail;
        }
      );
    } catch (error) {
      if (aborted(error)) throw error;
      warn(codeOf(error));
      return detail;
    }
  }

  private async extractReferenceFindings(
    context: TaskContext,
    model: string,
    reasoning: unknown,
    signal?: AbortSignal,
    onRequestAccepted?: () => void
  ): Promise<string> {
    let working = referenceBatches(context.referenceGroups ?? []);
    // The user's ask steers what is kept (a request for the sources' own text keeps it verbatim). A merge's task is the
    // merge contract, not an ask about the sources, so its rounds stay as they were.
    // A planned card's own share of the user's requirements goes with the task, so condensing still sees the user's own words.
    const focus =
      context.mode === "merge"
        ? undefined
        : { title: context.title, task: [context.task, context.planUserText].filter(Boolean).join("\n") };
    let round = 0;
    let sent = 0;
    while (true) {
      round++;
      const batches = round === 1 ? working : packReferenceChunks(working);
      const findings: string[] = new Array<string>(batches.length);
      // Chunks of one round (extract or reduce) are independent, so they run side by side.
      const slots = Math.min(CONDENSE_EXTRACT_CONCURRENCY, batches.length);
      let next = 0;
      let failed = false;
      const roundController = new AbortController();
      const abortRound = (): void => roundController.abort();
      signal?.addEventListener("abort", abortRound, { once: true });
      if (signal?.aborted) abortRound();
      const worker = async (): Promise<void> => {
        while (next < batches.length && !failed) {
          const index = next++;
          if (roundController.signal.aborted) throw new DOMException("Aborted", "AbortError");
          // The estimate before sending is a worst case; the count here is the hard cap while running.
          if (++sent > MAX_CONDENSE_CALLS) throw new Error(t("ui.source_context_exceeds_budget"));
          context.onProgress?.(t("ui.reference_processing_progress", index + 1, batches.length));
          const result = await this.execute(
            {
              title: context.title,
              summary: "",
              rules: "",
              detail: "",
              task: referenceTask(round === 1 ? "extract" : "reduce", this.options.language(), focus),
              ancestors: "",
              sourceContext: batches[index],
              mode: "task",
              researchMode: "local",
              researchDepth: "fast",
              visualMode: "off",
              intermediateDetail: true,
              ...(context.usageMapPath ? { usageMapPath: context.usageMapPath } : {}),
              ...(context.admission ? { admission: context.admission } : {}),
              ...(context.noContentLog ? { noContentLog: true } : {}),
              // Merge keeps the default text byte for byte; top and fresh must not tell the pass to absorb or replace an old Detail.
              ...(context.updateMode && context.updateMode !== "merge" ? { updateMode: context.updateMode } : {})
            },
            model,
            reasoning,
            roundController.signal,
            undefined,
            onRequestAccepted
              ? () => {
                  if (!roundController.signal.aborted) onRequestAccepted();
                }
              : undefined,
            undefined,
            undefined,
            round === 1 ? "reference-extract" : "reference-reduce"
          );
          if (!result.detail.trim()) throw new Error(t("ui.reference_processing_empty_result"));
          findings[index] = result.detail.trim();
        }
      };
      try {
        await Promise.all(
          Array.from({ length: slots }, () =>
            worker().catch(error => {
              failed = true;
              abortRound();
              throw error;
            })
          )
        );
      } finally {
        signal?.removeEventListener("abort", abortRound);
      }
      const joined = findings.map(value => `Evidence:\n${value}`).join("\n\n");
      if (joined.length <= 18_000) {
        context.onProgress?.("");
        return joined;
      }
      if (joined.length >= working.reduce((sum, value) => sum + value.length, 0)) {
        throw new Error(t("ui.reference_processing_could_not_reduce"));
      }
      working = findings;
    }
  }
}
