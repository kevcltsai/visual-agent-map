import { PathMap } from "./moved-paths";
import { randomUUID } from "node:crypto";
import type { AiExchangeLog, AiMilestones } from "../ai-exchange-log";
import { t } from "../i18n";
import type { AdmissionContext } from "./admission";
import { estimateUsageTokens, type AiUsageStore, type UsageAction, type UsageSources } from "./ai-usage-store";
import { normalizeReportedUsage, reportedUsageSubtotal, type ReportedAiUsage } from "./ai-usage-measurement";
import type { AiRuntime, AiRuntimeCapabilities, AiRuntimePrewarmOptions, RuntimeTaskControls } from "./ai-runtime";
import { StepRunner, stepLabel, type PreparedStep, type StepProvider } from "./step-runner";

/** The part of the exchange log a call writes. */
export type AiCallExchangeSink = Pick<
  AiExchangeLog,
  "begin" | "sent" | "received" | "parsed" | "completed" | "failed" | "milestones"
>;

export interface AiCallsOptions {
  /** The runtime that serves `model`. Selected once per call; image generation checks it before registration. */
  runtimeFor(model: string): AiRuntime;
  /** The exchange log, or null when logging is off. Read per call and before every write. */
  exchanges(): AiCallExchangeSink | null;
  /** The shared registry of running calls; a Stop button aborts what it holds. A new Map when absent. */
  activeTasks?: Map<string, AbortController>;
  /** Drops a pre-started process; {@link AiCalls.prewarm} calls it for a runtime that cannot pre-start. Nothing to drop when absent. */
  releaseWarm?(): void;
  /** The model that goes online for a call asked on `model`: the "web look-up" setting. Absent: the call's own model. */
  webModel?(model: string): string;
  /** Where each call's token usage is recorded (always on, unlike the exchange log). Absent or null: not recorded. */
  usage?: () => Pick<AiUsageStore, "record"> | null;
}

export interface AiCallOptions {
  /** Model id as stored in settings. */
  model: string;
  effort: string;
  /** Exchange log title. */
  topic: string;
  /** Prefix of the registry key, `<taskName>:<uuid>`. */
  taskName: string;
  /** The caller's signal. AiCalls links its own controller to it and never aborts it. */
  signal: AbortSignal;
  /** Codex only: use the runtime without web search. */
  localCodex: boolean;
  mode?: string;
  /** What the exchange log stores as the sent request; "request" is the runtime's request object alone. */
  requestLog?: "request-and-prompt" | "request";
  /** The error thrown for a reply that arrives after a stop. */
  stopped?: () => Error;
  /** Runs once the runtime is chosen, before the call; throw to refuse the model. */
  validate?: (runtime: AiRuntime) => void;
  /** Runs when the reply arrives, before it is logged as received; throw to refuse it. */
  afterReply?: () => void;
  /** Use this id for the exchange log entry (a re-send names the attempt it replaces). */
  exchangeId?: string;
  /** Facts the caller knows about this call; the runtime's own measurements win. */
  extraMilestones?: () => AiMilestones;
  /**
   * Default true. False: AiCalls writes no milestones event and injects no `onMilestones` (a caller's own one is still
   * forwarded), except to read the usage a usage store records.
   */
  milestones?: boolean;
  /** Controls forwarded to the runtime; `onMilestones` and `onRequest` are chained, not replaced. */
  task?: Omit<RuntimeTaskControls, "signal">;
  /** An online call that keeps `model` instead of {@link AiCallsOptions.webModel}: it has a model setting of its own (picture search), or it still reads and writes in one call. */
  ownWebModel?: boolean;
  /** Receives the entry id right after `begin`; not called when logging was off at the start. */
  onBegin?: (id: string) => void;
  /** The failed entry's message when the call throws; the error's own message when absent. Unused with `entryEnd: "caller"`. */
  failMessage?: (error: unknown) => string;
  /** What the usage store files this call under; `action` defaults to "other". Every call is recorded exactly once, here. */
  usage?: { action?: UsageAction; mapPath?: string; sources?: UsageSources };
  /**
   * Optional admission context: one call is reserved (and saved) right before every actual provider request, so an inner
   * retry or repair re-send counts too. A refusal throws `BudgetExhaustedError` (outcome `budget-exhausted`) and nothing is
   * sent. Absent: the call is exactly as before.
   */
  admission?: AdmissionContext;
  /**
   * True: the exchange log entry keeps its metadata (step, model, timings, status) but never the prompt, the reply or the
   * runtime request, and a failure is filed under `failMessage` only. For callers whose text is the owner's private writing.
   */
  noContentLog?: boolean;
  /** "caller": AiCalls writes neither `completed` nor `failed`; the caller ends the entry by id after later work. */
  entryEnd?: "calls" | "caller";
}

/** What the finishing callback may use to end the call's exchange log entry. */
export interface AiCallExchange {
  /** The log entry id; undefined when logging was off at the start. */
  readonly id: string | undefined;
  /** Aborts on a Stop of this call, whoever pressed it. */
  readonly signal: AbortSignal;
  /** Writes `parsed`; ignored after {@link fail}. */
  parsed(): void;
  /** Ends the entry as failed with `message`; the later `completed` is not written. */
  fail(message: string): void;
}

/** Internal transport request produced only by StepRunner. */
interface AiCallRequest {
  prompt: string;
  schema?: unknown;
  /** `stepId@version` from the prepared step. */
  step: string;
}

/** The prompt text a runtime request carries (Codex: the text inputs; Claude's request has none). */
function promptTextOf(request: unknown): string {
  const input = (request as { input?: unknown } | null)?.input;
  if (!Array.isArray(input)) return "";
  return input
    .map((item: { type?: unknown; text?: unknown } | null) =>
      item?.type === "text" && typeof item.text === "string" ? item.text : ""
    )
    .join("\n");
}

/**
 * Every model call of the plugin that goes through a Step: registers it in `activeTasks`, runs it on the right
 * runtime, writes the exchange log entry, and refuses a reply that arrives after a Stop.
 */
export class AiCalls {
  readonly activeTasks: Map<string, AbortController>;

  constructor(private readonly options: AiCallsOptions) {
    this.activeTasks = options.activeTasks ?? new PathMap<AbortController>();
  }

  /** True when no AI work of the plugin is running. */
  get idle(): boolean {
    return this.activeTasks.size === 0;
  }
  /** Aborts every running call, including keys other code registered. Entries stay until their owner removes them. */
  stopAll(): void {
    for (const controller of this.activeTasks.values()) controller.abort();
  }

  /**
   * What the runtime serving `model` can do, without starting it. Throws when `needs` asks for something it cannot do.
   */
  capabilitiesFor(model: string, needs: { imageGeneration?: boolean } = {}): AiRuntimeCapabilities {
    return this.runtimeWithCapabilities(model, needs).capabilities;
  }

  private runtimeWithCapabilities(model: string, needs: { imageGeneration?: boolean }): AiRuntime {
    const runtime = this.options.runtimeFor(model);
    if (needs.imageGeneration && !runtime.capabilities.imageGeneration)
      throw new Error(t("ui.context_ai_image_generation_codex"));
    return runtime;
  }

  /** Pre-starts the runtime serving `model` for a call with these settings (no model call); a runtime that cannot pre-start drops any waiting process instead. */
  prewarm(model: string, options: AiRuntimePrewarmOptions): void {
    const runtime = this.options.runtimeFor(model);
    if (runtime.capabilities.prewarm) runtime.prewarm(model, options);
    else this.options.releaseWarm?.();
  }

  /**
   * Sends a prepared step. A value that is not a `PreparedStep` throws before anything is registered or logged.
   * `finish` gets the raw reply and ends the entry (parse, `exchange.parsed()`); returning writes `completed`.
   */
  async run<Input, Output, Result>(
    prepared: PreparedStep<Input, Output>,
    options: AiCallOptions,
    finish: (raw: string, exchange: AiCallExchange) => Result | Promise<Result>
  ): Promise<Result> {
    let result: { value: Result } | undefined;
    const online = options.task?.webSearch === true || options.task?.webSearchOnly === true;
    if (online && !options.ownWebModel && this.options.webModel)
      options = { ...options, model: this.options.webModel(options.model) };
    const provider: StepProvider<null> = {
      complete: async call => {
        result = {
          value: await this.#runCall(
            {
              prompt: call.prompt,
              ...(call.schema === undefined ? {} : { schema: call.schema }),
              step: stepLabel({ id: call.stepId, version: call.version })
            },
            options,
            finish
          )
        };
        return "";
      }
    };
    await new StepRunner(provider).send(prepared, null);
    if (!result) throw new Error("AiCalls.run finished without a result");
    return result.value;
  }

  /** Registers and sends the transport request assembled by StepRunner. Not a public model-call entry point. */
  async #runCall<Result>(
    call: AiCallRequest,
    options: AiCallOptions,
    finish: (raw: string, exchange: AiCallExchange) => Result | Promise<Result>
  ): Promise<Result> {
    const imageRuntime = options.task?.generateImage
      ? this.runtimeWithCapabilities(options.model, { imageGeneration: true })
      : undefined;
    const {
      mode = "task",
      requestLog = "request-and-prompt",
      stopped = () => new Error(t("ui.ai_task_cancelled"))
    } = options;
    const key = `${options.taskName}:${randomUUID()}`;
    const controller = new AbortController();
    const abort = (): void => controller.abort();
    options.signal.addEventListener("abort", abort, { once: true });
    if (options.signal.aborted) controller.abort();
    this.activeTasks.set(key, controller);
    // Log only to the entry's original sink, while that sink remains enabled.
    let started: AiCallExchangeSink | null = null;
    const log = (): AiCallExchangeSink | undefined =>
      started && this.options.exchanges() === started ? started : undefined;
    const id = options.exchangeId ?? randomUUID();
    const milestones: AiMilestones = {};
    const startedMs = Date.now();
    let reportedUsage: ReportedAiUsage | undefined;
    let payer: AiMilestones["payer"];
    let reply: string | undefined;
    let sentText = "";
    let provider: "claude" | "codex" | undefined;
    let milestonesWritten = false;
    const writeMilestones = (): void => {
      if (milestonesWritten || options.milestones === false) return;
      milestonesWritten = true;
      try {
        // The runtime's own measurements win over the caller's.
        Object.assign(milestones, { ...options.extraMilestones?.(), ...milestones });
      } catch {
        /* Diagnostics are best effort. */
      }
      if (Object.keys(milestones).length) log()?.milestones(id, milestones);
    };
    let finished = false;
    let parsedWritten = false;
    const exchange: AiCallExchange = {
      get id() {
        return started ? id : undefined;
      },
      signal: controller.signal,
      parsed: () => {
        if (finished || parsedWritten) return;
        parsedWritten = true;
        log()?.parsed(id);
      },
      fail: message => {
        if (finished) return;
        finished = true;
        log()?.failed(id, message);
      }
    };
    try {
      started = this.options.exchanges();
      started?.begin({
        id,
        startedAt: new Date().toISOString(),
        topic: options.topic,
        mode,
        model: options.model,
        effort: options.effort,
        step: call.step
      });
      if (started) options.onBegin?.(id);
      if (controller.signal.aborted) throw stopped();
      const runtime = imageRuntime ?? this.options.runtimeFor(options.model);
      provider = runtime.capabilities.id;
      options.validate?.(runtime);
      const task = options.task ?? {};
      const controls: RuntimeTaskControls = {
        ...task,
        signal: controller.signal,
        // Needed by the usage record even when no milestones event is written (`milestones: false`).
        ...(options.milestones === false && !this.options.usage
          ? {}
          : {
              onMilestones: (data: AiMilestones): void => {
                task.onMilestones?.(data);
                payer = data.payer ?? payer;
                if (data.usage) reportedUsage = normalizeReportedUsage(data.usage) ?? reportedUsage;
                if (options.milestones !== false) Object.assign(milestones, data);
              }
            }),
        onRequest: (data: unknown): void => {
          if (finished) return;
          // Count actual requests even if the runtime reports one while unwinding after a stop.
          if (this.options.usage && provider === "codex") sentText += promptTextOf(data);
          if (controller.signal.aborted) return;
          task.onRequest?.(data);
          if (controller.signal.aborted) return;
          if (options.noContentLog) log()?.sent(id, JSON.stringify({ content: "omitted" }));
          else
            log()?.sent(
              id,
              JSON.stringify(requestLog === "request" ? data : { request: data, prompt: call.prompt }, null, 2),
              call.prompt
            );
        }
      };
      if (controller.signal.aborted) throw stopped();
      if (options.admission) await options.admission.reserve();
      // Reservation is durable; a stop during it must not start a provider request.
      if (controller.signal.aborted) throw stopped();
      const raw = await runtime.run({
        prompt: call.prompt,
        model: options.model,
        effort: options.effort,
        ...(call.schema === undefined ? {} : { schema: call.schema }),
        controls,
        localCodex: options.localCodex
      });
      reply = raw;
      if (controller.signal.aborted) throw stopped();
      options.afterReply?.();
      milestones.receivedAt = new Date().toISOString();
      log()?.received(id, options.noContentLog ? "[omitted]" : raw);
      writeMilestones();
      const value = await finish(raw, exchange);
      if (controller.signal.aborted) throw stopped();
      if (!finished) {
        finished = true;
        if (options.entryEnd !== "caller") log()?.completed(id);
      }
      return value;
    } catch (error) {
      writeMilestones();
      if (options.entryEnd !== "caller" && !finished)
        exchange.fail(
          options.failMessage
            ? options.failMessage(error)
            : options.noContentLog
              ? "failed"
              : error instanceof Error
                ? error.message
                : String(error)
        );
      throw error;
    } finally {
      this.recordUsage(sentText, options, provider, payer, reportedUsage, reply, startedMs);
      options.signal.removeEventListener("abort", abort);
      if (this.activeTasks.get(key) === controller) this.activeTasks.delete(key);
    }
  }

  /** Records one call in the usage store (once, success or failure). Counting is best effort and never changes the call's result. */
  private recordUsage(
    prompt: string,
    options: AiCallOptions,
    provider: "claude" | "codex" | undefined,
    payer: AiMilestones["payer"],
    reported: ReportedAiUsage | undefined,
    reply: string | undefined,
    startedMs: number
  ): void {
    try {
      // Real numbers when the provider reported them; otherwise a Codex call is counted from its text (estimated).
      // A generated image comes back as a data: URL, which says nothing about output tokens: only the input is estimated.
      const imageReply = !!options.task?.generateImage || (reply ?? "").startsWith("data:");
      const subtotal = reportedUsageSubtotal(reported);
      const tokens =
        subtotal ??
        (provider === "codex" && (prompt || reply)
          ? {
              inputTokens: estimateUsageTokens(prompt),
              outputTokens: imageReply ? 0 : estimateUsageTokens(reply ?? "")
            }
          : undefined);
      // The admission context (a run's token limit) is told what the call spent, with or without a usage store.
      if (tokens && options.admission?.spend) {
        try {
          options.admission.spend(tokens.inputTokens + tokens.outputTokens);
        } catch (error) {
          console.warn("Visual Agent Map token limit", error);
        }
      }
      const store = this.options.usage?.();
      if (!store || !provider) return;
      if (!tokens || (!subtotal?.incomplete && tokens.inputTokens === 0 && tokens.outputTokens === 0)) return;
      store.record({
        action: options.usage?.action ?? "other",
        ...(options.usage?.mapPath ? { mapPath: options.usage.mapPath } : {}),
        ...(options.topic ? { topic: options.topic } : {}),
        ...(options.usage?.sources ? { sources: options.usage.sources } : {}),
        provider,
        ...(payer ? { payer } : {}),
        model: options.model,
        ...tokens,
        estimated: !subtotal,
        durationMs: Date.now() - startedMs
      });
    } catch (error) {
      console.warn("Visual Agent Map token usage", error);
    }
  }
}
