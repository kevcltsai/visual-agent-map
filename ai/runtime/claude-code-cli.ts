import { timeoutError } from "../../core/abort";
import { spawn as nodeSpawn } from "node:child_process";
import { outputSchemaFor } from "./output-schema";
import { BadRequestError, isBadRequest, ProviderError } from "../bad-request";
import { apiKeyFailure } from "../provider-error";
import { t } from "../../i18n";
import { searchNotPerformedError } from "../search-not-performed";
import { createUtf8StreamDecoder } from "./utf8-stream";
import type { AiMilestones } from "../../ai-exchange-log";
import type { PartialFields } from "../partial-structured";
import type { ResearchStageName } from "../research-observer";
import type { WebSearchEvent } from "../types";
import { webUrlsIn } from "../../core/web-sources";
import { claudePageFacts, ClaudeStreamObserver, ClaudeTranscriptFacts } from "./claude-stream";
import type { ClaudeWarmPool } from "./claude-warm-pool";

export interface ClaudeProcess {
  stdin: {
    write(data: string, callback?: (error?: Error | null) => void): boolean;
    end(data?: string, callback?: (error?: Error | null) => void): void;
    on?(event: "error", listener: (error: Error) => void): void;
  };
  stdout: { on(event: "data", listener: (chunk: { toString(encoding?: string): string }) => void): void };
  stderr: { on(event: "data", listener: (chunk: { toString(encoding?: string): string }) => void): void };
  on(event: "error", listener: (error: Error) => void): void;
  on(event: "close", listener: (code: number | null, signal?: string | null) => void): void;
  kill(signal?: NodeJS.Signals): boolean;
}
export type ClaudeSpawn = (
  executable: string,
  args: string[],
  options: { cwd: string; env: NodeJS.ProcessEnv; stdio: ["pipe", "pipe", "pipe"]; windowsHide: true }
) => ClaudeProcess;
export interface ClaudeCodeCliOptions {
  executable: string;
  cwd: string;
  env: NodeJS.ProcessEnv;
  /**
   * The user's own API key, which is also in `env`: it pays for the calls. Here so that it can be kept out of every error, and so
   * that a key which is refused ends the call. Absent: the account Claude Code is signed in to pays.
   */
  apiKey?: string;
  onLog?: (level: "info" | "warn" | "error", message: string) => void;
  spawn?: ClaudeSpawn;
  onSpawn?: (child: ClaudeProcess) => void;
  timeoutMs?: number;
  timeoutMessage?: string;
  /** Time limit for a task whose controls set none; read at each task so a settings change applies at once. */
  taskTimeoutMs?: () => number;
  /** Shared idle-process pool (see {@link ClaudeCodeCliRuntime.prewarm}); without it every call starts its own process. */
  warmPool?: ClaudeWarmPool<ClaudeProcess>;
}
export interface ClaudeTaskControls {
  signal?: AbortSignal;
  /** Above 0 turns web search on; the number itself is not a limit here (only Codex counts searches). */
  searchBudget?: number;
  webSearch?: boolean;
  /** False: Claude may search but not open pages (`WebSearch` without `WebFetch`). Default true. */
  webFetch?: boolean;
  /** The longest wait for one page; a page that takes longer counts as not opened. Unset: the CLI's own limit. */
  pageDeadlineMs?: number;
  /** The most web searches this call may make: the CLI refuses the next one and tells the model to go on with what it has. Unset: the CLI's own limit. */
  maxSearches?: number;
  onRequest?: (request: unknown) => void;
  onAccepted?: () => void;
  onProgress?: (message: string) => void;
  onText?: (text: string) => void;
  onSteer?: (steer: (text: string) => Promise<void>) => void;
  timeoutMs?: number;
  timeoutMessage?: string;
  /** Send VAM's short system prompt in place of the CLI's coding-agent one. */
  ownSystemPrompt?: boolean;
  /** Isolated research, and standard research of normal or deep depth: fail the task unless at least one web search or page fetch actually returned. */
  webSearchOnly?: boolean;
  /** With `webSearchOnly`: the web is offered but not required, so a reply without any retrieval is still accepted (as on Codex). */
  optionalWebSearch?: boolean;
  /** Receives WebSearch/WebFetch activity in the same shape as Codex App Server web-search items. */
  onWebSearchEvent?: (event: WebSearchEvent) => void;
  /** A base64 PNG, JPEG, GIF or WebP data URL sent with the prompt as an image block. */
  imageDataUrl?: string;
  /** Receives call facts (usage, text before the StructuredOutput call, an enforce retry) once the transcript is read. */
  onMilestones?: (data: AiMilestones) => void;
  /**
   * Observed research: with a response schema, read the CLI's `stream-json --include-partial-messages` output to report
   * stages, the first model event and the StructuredOutput preview. The result still comes from the `result` record.
   */
  stream?: boolean;
  /** Reports which output mode this call really uses, before the prompt is written. */
  onStreamMode?: (mode: "stream-json" | "json" | "json-fallback") => void;
  /** The first record that shows the model is working (stream mode only). */
  onFirstEvent?: () => void;
  onStage?: (stage: ResearchStageName, query?: string) => void;
  /** The StructuredOutput text so far; `null` clears it (stream mode only). */
  onStructuredDelta?: (fields: PartialFields | null) => void;
  /** The raw StructuredOutput JSON so far; "" for a new call, `null` when rejected (stream mode only). */
  onStructuredJson?: (buffer: string | null) => void;
}

/** Splits an image data URL into the Messages API image source; anything else is rejected. */
export function claudeImageSource(dataUrl: string): { type: "base64"; media_type: string; data: string } {
  const match = /^data:(image\/(?:png|jpeg|gif|webp));base64,([A-Za-z0-9+/=]+)$/.exec(dataUrl);
  if (!match) throw new Error(t("ui.context_ai_image_unavailable"));
  return { type: "base64", media_type: match[1], data: match[2] };
}
export const CLAUDE_TASK_TIMEOUT_MS = 3 * 60 * 1000;

// Claude accepts the schema body but its CLI validator does not resolve a draft URI.
// Keep the validation keywords intact for both the CLI and our result parser.
export function claudeOutputSchema(schema: unknown): unknown {
  if (!schema || typeof schema !== "object" || Array.isArray(schema)) return schema;
  const { $schema: _draft, ...body } = schema as Record<string, unknown>;
  return outputSchemaFor(body, true);
}

// Replaces the CLI's coding-agent system prompt for callers that ask (map chat). Not for research or writing: without the
// default, Sonnet's text got shorter and cited fewer pages. It must not forbid tools: the structured reply is a tool call.
const SYSTEM_PROMPT =
  "Complete the task in the user message. All necessary context is in the request. Follow the output format the task and output schema ask for.";

export function claudeTaskArgs(
  model: string,
  effort: string,
  schema: unknown,
  webSearch: boolean,
  webFetch = true,
  ownSystemPrompt = false
): string[] {
  // Search only (no page fetching) when a caller cannot trust the text it sends, so a page URL cannot carry that text out.
  const webTools = webFetch ? "WebSearch,WebFetch" : "WebSearch";
  return [
    "--print",
    "--output-format",
    "json",
    "--verbose",
    ...(schema ? ["--json-schema", JSON.stringify(claudeOutputSchema(schema))] : []),
    "--model",
    model,
    "--effort",
    ["low", "medium", "high"].includes(effort) ? effort : "low",
    "--permission-mode",
    "dontAsk",
    "--permission-prompts",
    "none",
    "--safe-mode",
    "--strict-mcp-config",
    "--mcp-config",
    JSON.stringify({ mcpServers: {} }),
    "--no-session-persistence",
    ...(ownSystemPrompt ? ["--system-prompt", SYSTEM_PROMPT] : []),
    // dontAsk denies every tool that is not pre-approved; --tools alone only makes them available.
    ...(webSearch ? ["--allowedTools", webTools] : []),
    "--tools",
    webSearch ? webTools : ""
  ];
}

/**
 * The command of an observed research call whose prompt arrives as a stream-json user message, so the process can be
 * started before the prompt exists. The pre-start and the call build it with this one function, so equal inputs give
 * an equal command.
 */
export function claudeWarmArgs(
  model: string,
  effort: string,
  schema: unknown,
  webSearch: boolean,
  webFetch = true,
  ownSystemPrompt = false
): string[] {
  const args = claudeTaskArgs(model, effort, schema, webSearch, webFetch, ownSystemPrompt);
  args[args.indexOf("json")] = "stream-json";
  args.push("--include-partial-messages", "--input-format", "stream-json");
  return args;
}

/** The CLI retries a refused key for minutes (measured: 10 times, 179 s). Waiting helps an overloaded server, never a key or an empty balance. */
function refusesKey(record: { type?: unknown; subtype?: unknown; error?: unknown }): boolean {
  return (
    record.type === "system" &&
    record.subtype === "api_retry" &&
    (record.error === "authentication_failed" || record.error === "billing_error")
  );
}

export function claudeStructuredOutput(stdout: string, plainText = false): string {
  const value: unknown = JSON.parse(stdout);
  const events: unknown[] = Array.isArray(value) ? (value as unknown[]) : [];
  const final: unknown = events.length
    ? events.reverse().find(item => item && typeof item === "object" && "type" in item && item.type === "result")
    : value;
  if (!final || typeof final !== "object") throw new Error(t("ui.claude_returned_an_invalid_response"));
  const record = final as {
    type?: unknown;
    structured_output?: unknown;
    result?: unknown;
    is_error?: unknown;
    subtype?: unknown;
    errors?: unknown;
  };
  if (record.is_error === true || (typeof record.subtype === "string" && record.subtype.startsWith("error_"))) {
    const details = Array.isArray(record.errors)
      ? record.errors.filter(item => typeof item === "string").join("\n")
      : "";
    // The `errors` entries are the CLI's own error text; `result` may be the model's words, so it stays an unmarked error.
    if (details) throw isBadRequest(details) ? new BadRequestError(details) : new ProviderError(details);
    throw new Error(typeof record.result === "string" ? record.result : t("ui.claude_task_failed"));
  }
  if (plainText && typeof record.result === "string") return record.result;
  if (record.structured_output === undefined || record.structured_output === null)
    throw new Error(t("ui.claude_did_not_return_structured_output"));
  return JSON.stringify(record.structured_output);
}

/** Facts of the `--verbose` transcript array (see {@link ClaudeTranscriptFacts}); anything it does not show is left out. */
export function claudeTranscriptMilestones(transcript: unknown): AiMilestones {
  if (!Array.isArray(transcript)) return {};
  const facts = new ClaudeTranscriptFacts();
  for (const item of transcript as unknown[]) facts.read(item);
  return facts.milestones();
}

/** Above this the verbose transcript is not kept; a truncated JSON array could not be parsed anyway. */
const CLAUDE_STDOUT_LIMIT = 64 * 1024 * 1024;

type ClaudeRecord = {
  type?: unknown;
  parent_tool_use_id?: unknown;
  tool_use_result?: unknown;
  message?: {
    content?: Array<{
      type?: unknown;
      id?: unknown;
      name?: unknown;
      input?: unknown;
      text?: unknown;
      tool_use_id?: unknown;
      is_error?: unknown;
      content?: unknown;
    }>;
  };
};

/**
 * The urls of a WebSearch tool_result. The text has a `Links: [{"title":"…","url":"…"}, …]` line (undocumented format): parse the JSON,
 * or fall back to the urls on that line. No such line (or an unknown shape) = none, which leaves the marking as it was.
 */
export function webSearchResultUrls(content: unknown): string[] {
  const text =
    typeof content === "string"
      ? content
      : Array.isArray(content)
        ? content
            .map(part =>
              part && typeof part === "object" && typeof (part as { text?: unknown }).text === "string"
                ? (part as { text: string }).text
                : ""
            )
            .join("\n")
        : "";
  // Only a line that starts with "Links:" (a query that contains the word is not the list).
  const line = /^Links:(.*)$/m.exec(text)?.[1]?.trim();
  if (line === undefined) return [];
  const urls: string[] = [];
  try {
    const parsed: unknown = JSON.parse(line);
    if (Array.isArray(parsed))
      for (const entry of parsed) {
        const url = entry && typeof entry === "object" ? (entry as { url?: unknown }).url : undefined;
        if (typeof url === "string" && /^https?:\/\//i.test(url)) urls.push(url);
      }
  } catch {
    urls.push(...webUrlsIn(line));
  }
  return [...new Set(urls)];
}

/**
 * The urls a completed WebSearch found, and `structured` when they are the CLI's own results. The result text repeats the model's query as written, so a query with a line break could hold
 * its own `Links:` line: the CLI's structured results (`tool_use_result.results[].content[].url`) are used when the record has
 * them, and the text only when the query is one line. The text can also hold a summary the query steers, so its addresses only mark
 * sources: the program never requests them (see `fetchableSearches`).
 */
function searchedUrls(
  record: ClaudeRecord,
  content: unknown,
  query: string | undefined
): { urls?: string[]; structured?: true } {
  const results = (record.tool_use_result as { results?: unknown } | null | undefined)?.results;
  if (!Array.isArray(results)) {
    const urls = /[\r\n\u2028\u2029]/.test(query ?? "") ? [] : webSearchResultUrls(content);
    return urls.length ? { urls } : {};
  }
  const entries = results.flatMap((result: unknown): unknown[] => {
    const found = (result as { content?: unknown } | null)?.content;
    return Array.isArray(found) ? found : [];
  });
  const urls = entries
    .map(entry => (entry as { url?: unknown } | null)?.url)
    .filter((url): url is string => typeof url === "string" && /^https?:\/\//i.test(url));
  return urls.length ? { urls: [...new Set(urls)], structured: true } : {};
}

/** Whether the CLI answered a search with its own refusal: the line after the query's, so a page that quotes the words does not count. */
const notSearched = (content: unknown): boolean =>
  typeof content === "string" && /^Web search results for query: .*\n\nWeb search was not performed:/.test(content);

/** Translates the main agent's WebSearch/WebFetch calls into provider-neutral web events and counts successful retrievals. */
export class ClaudeWebActivity {
  private readonly pending = new Map<string, { action: "search" | "openPage"; url?: string; query?: string }>();
  retrievals = 0;
  constructor(private readonly emit?: (event: WebSearchEvent) => void) {}

  read(value: unknown): void {
    const record = value as ClaudeRecord | null;
    if (!record || typeof record !== "object" || record.parent_tool_use_id) return;
    for (const item of record.message?.content ?? []) {
      if (
        record.type === "assistant" &&
        item.type === "tool_use" &&
        typeof item.id === "string" &&
        (item.name === "WebSearch" || item.name === "WebFetch")
      ) {
        // A WebFetch's requested URL is kept so the completed event says which page was opened (source proof).
        // A WebSearch's query is kept the same way so the program records what was searched (search log).
        const input = item.input as { url?: unknown; query?: unknown } | undefined;
        const requested = input?.url;
        const searched = input?.query;
        this.pending.set(item.id, {
          action: item.name === "WebSearch" ? "search" : "openPage",
          ...(item.name === "WebFetch" && typeof requested === "string" && requested ? { url: requested } : {}),
          ...(item.name === "WebSearch" && typeof searched === "string" && searched ? { query: searched } : {})
        });
        this.send({ method: "item/started", params: { item: { id: item.id, type: "webSearch", action: null } } });
      } else if (
        record.type === "user" &&
        item.type === "tool_result" &&
        typeof item.tool_use_id === "string" &&
        this.pending.has(item.tool_use_id)
      ) {
        const opened = this.pending.get(item.tool_use_id)!;
        this.pending.delete(item.tool_use_id);
        if (item.is_error === true) continue;
        // Over the search limit the CLI answers without searching: no web use, so it is not counted.
        if (opened.action === "search" && notSearched(item.content)) continue;
        // A page that is not there was not opened: it must not pass as a checked source.
        if (opened.action === "openPage" && claudePageFacts(record.tool_use_result).failed) continue;
        this.retrievals++;
        const found = opened.action === "search" ? searchedUrls(record, item.content, opened.query) : {};
        this.send({
          method: "item/completed",
          params: {
            item: {
              id: item.tool_use_id,
              type: "webSearch",
              action: {
                type: opened.action,
                ...(opened.url ? { url: opened.url } : {}),
                ...(opened.query ? { query: opened.query } : {}),
                ...found
              }
            }
          }
        });
      }
    }
  }

  private send(event: WebSearchEvent): void {
    // Telemetry consumers must not be able to fail the provider task.
    try {
      this.emit?.(event);
    } catch {
      /* Diagnostics are best effort. */
    }
  }
}

function abortError(): Error {
  const error = new Error(t("ui.ai_task_cancelled"));
  error.name = "AbortError";
  return error;
}

/** The CLI refused the stream flags while starting up (an older CLI), as opposed to a failure of the model call. */
export function streamFlagsRejected(stderr: string): boolean {
  return /unknown option|unrecognized (option|argument)|argument '[^']*' is invalid|--include-partial-messages|--output-format/i.test(
    stderr
  );
}

export class ClaudeCodeCliRuntime {
  private readonly spawn: ClaudeSpawn;
  /** Set when this CLI rejected the stream flags at start-up; later observed calls use json mode straight away. */
  private streamUnsupported = false;
  constructor(private readonly options: ClaudeCodeCliOptions) {
    const spawn = options.spawn ?? nodeSpawn;
    this.spawn = (...args) => {
      const child = spawn(...args);
      options.onSpawn?.(child);
      return child;
    };
  }

  /**
   * With an API key the user's Claude Code settings files are not read: an `env` entry there would silently replace the key. Last, so
   * the rest of the command stays the same.
   */
  private paid(args: string[]): string[] {
    return this.options.apiKey ? [...args, "--setting-sources", ""] : args;
  }

  /** The error of a call paid with an API key: never holds the key, and says what is wrong with it in place of "sign in". */
  private failure(error: Error): Error {
    const key = this.options.apiKey;
    if (!key) return error;
    const told = apiKeyFailure(error.message);
    if (told) return new ProviderError(t(told));
    error.message = this.masked(error.message);
    if (error.stack) error.stack = this.masked(error.stack);
    return error;
  }

  private masked(text: string): string {
    return this.options.apiKey ? text.replaceAll(this.options.apiKey, "<API key>") : text;
  }

  private warmKey(args: string[]): string {
    return [this.options.executable, this.options.cwd, ...args].join("\0");
  }

  /**
   * Starts an idle process for an observed call with these settings (a dialog just opened, a chat message is being typed).
   * It makes no model call: the CLI waits for a user message on stdin. `runTask` takes it only when its own command is identical.
   */
  prewarm(model: string, effort: string, outputSchema: unknown, webSearch: boolean, ownSystemPrompt = false): boolean {
    const pool = this.options.warmPool;
    if (!pool || !outputSchema || this.streamUnsupported) return false;
    const args = this.paid(claudeWarmArgs(model, effort, outputSchema, webSearch, true, ownSystemPrompt));
    return pool.prewarm(this.warmKey(args), () =>
      this.spawn(this.options.executable, args, {
        cwd: this.options.cwd,
        env: this.options.env,
        stdio: ["pipe", "pipe", "pipe"],
        windowsHide: true
      })
    );
  }

  runTask(
    prompt: string,
    model: string,
    effort: string,
    outputSchema: unknown,
    controls: ClaudeTaskControls = {}
  ): Promise<string> {
    return this.run(prompt, model, effort, outputSchema, controls, false);
  }

  private async run(
    prompt: string,
    model: string,
    effort: string,
    outputSchema: unknown,
    controls: ClaudeTaskControls,
    fallback: boolean
  ): Promise<string> {
    if (controls.signal?.aborted) {
      // A stopped run that never got to use its pre-started process must not leave it waiting.
      this.options.warmPool?.release();
      throw abortError();
    }
    const webSearch = controls.webSearch ?? (controls.searchBudget ?? 0) > 0;
    const webFetch = controls.webFetch !== false;
    let args = this.paid(claudeTaskArgs(model, effort, outputSchema, webSearch, webFetch, controls.ownSystemPrompt));
    // An image travels as a content block, which only the stream-json input format can carry.
    const image = controls.imageDataUrl ? claudeImageSource(controls.imageDataUrl) : null;
    // Paid with an API key, every structured call is observed: only the stream shows at once that the key is refused.
    const watched = controls.stream === true || !!this.options.apiKey;
    const observed = !!outputSchema && watched && !image && !fallback && !this.streamUnsupported;
    // A steer is written to stdin as a stream-json user message, so it needs a stream-json input format and an output that
    // is read line by line (the first `result` closes stdin). json and json-fallback runs cannot take one: no onSteer call.
    const steerable =
      !!controls.onSteer &&
      ((!!controls.onText && !outputSchema) || observed || !!image) &&
      !fallback &&
      !this.streamUnsupported;
    if (controls.onText && !outputSchema) {
      args[args.indexOf("json")] = "stream-json";
      args.push("--include-partial-messages");
      if (steerable || image) args.push("--input-format", "stream-json");
    } else if (image) {
      args[args.indexOf("json")] = "stream-json";
      args.push("--input-format", "stream-json");
    } else if (observed) {
      args[args.indexOf("json")] = "stream-json";
      args.push("--include-partial-messages");
    }
    // A process pre-started for exactly this command only needs the prompt; a different pre-started process stays for its own run.
    const pool = this.options.warmPool;
    const warmArgs =
      (pool || steerable) && observed
        ? this.paid(claudeWarmArgs(model, effort, outputSchema, webSearch, webFetch, controls.ownSystemPrompt))
        : null;
    const prepare = (prespawned: boolean): void => {
      // The warm command is also used by a cold steerable observed call.
      if (warmArgs && (prespawned || steerable)) args = warmArgs;
      if (outputSchema && controls.stream === true) {
        try {
          controls.onStreamMode?.(observed ? "stream-json" : fallback ? "json-fallback" : "json");
        } catch {
          /* Diagnostics are best effort. */
        }
      }
      if (controls.signal?.aborted) throw abortError();
      controls.onRequest?.({
        provider: "claude",
        executable: this.options.executable,
        args: args.map((arg, index) =>
          index === args.indexOf(JSON.stringify(claudeOutputSchema(outputSchema))) ? "<response-schema>" : arg
        ),
        input: image ? `<VAM prompt and ${image.media_type} image via stdin>` : "<VAM prompt via stdin>"
      });
      this.options.onLog?.(
        "info",
        t(
          "log.claude_starting_0_1",
          this.options.executable,
          t(webSearch ? "log.claude_web_search_available" : "log.claude_vam_context_only")
        )
      );
      if (warmArgs || this.options.apiKey) {
        try {
          controls.onMilestones?.({
            ...(warmArgs ? { prespawned } : {}),
            ...(this.options.apiKey ? { payer: "apiKey" as const } : {})
          });
        } catch {
          /* Diagnostics are best effort. */
        }
      }
      // Caller hooks may synchronously stop the call. No process may receive the prompt after that.
      if (controls.signal?.aborted) throw abortError();
    };
    // The search limit is read when the process starts, so a pre-started one does not hold it.
    const warm =
      warmArgs && pool && !controls.maxSearches ? pool.take(this.warmKey(warmArgs), () => prepare(true)) : null;
    if (!warm) prepare(false);

    const limits = {
      ...(controls.pageDeadlineMs ? { CLAUDE_CODE_WEBFETCH_DEADLINE_MS: String(controls.pageDeadlineMs) } : {}),
      ...(controls.maxSearches ? { CLAUDE_CODE_MAX_WEB_SEARCHES_PER_SESSION: String(controls.maxSearches) } : {})
    };
    return new Promise<string>((resolve, reject) => {
      let child: ClaudeProcess;
      try {
        child =
          warm ??
          this.spawn(this.options.executable, args, {
            cwd: this.options.cwd,
            env: Object.keys(limits).length ? { ...this.options.env, ...limits } : this.options.env,
            stdio: ["pipe", "pipe", "pipe"],
            windowsHide: true
          });
      } catch (error) {
        reject(this.failure(error instanceof Error ? error : new Error(String(error))));
        return;
      }
      let stdout = "",
        stderr = "",
        settled = false,
        accepted = false,
        inputOpen = Boolean(steerable || image || warm);
      let streamBuffer = "",
        streamText = "",
        currentText = "",
        finalResult = "";
      // Image input forces stream-json output, read line by line like a streamed reply.
      const streaming = (!!controls.onText && !outputSchema) || !!image || observed;
      const activity = new ClaudeWebActivity(controls.onWebSearchEvent);
      const observer = observed
        ? new ClaudeStreamObserver({
            onFirstEvent: controls.onFirstEvent,
            onStage: controls.onStage,
            onStructuredDelta: controls.onStructuredDelta,
            onStructuredJson: controls.onStructuredJson
          })
        : null;
      // A streamed run without the observer (an image, or plain streamed text) still reports its call facts, above all
      // the token usage of its result record: without them the usage panel never counted a chat about a picture.
      const streamFacts = streaming && !observer ? new ClaudeTranscriptFacts() : null;
      const readStreamLine = (line: string): void => {
        // The CLI can print plain-text warnings between JSON records; only records carry task state.
        if (!line.trim().startsWith("{")) return;
        let parsedLine: unknown;
        try {
          parsedLine = JSON.parse(line);
        } catch (error) {
          // A line that cannot be read ends the stage and preview updates only; the result is still taken from `result`.
          if (!observer) throw error;
          observer.stop();
          return;
        }
        activity.read(parsedLine);
        observer?.read(parsedLine);
        streamFacts?.read(parsedLine);
        if (this.options.apiKey && refusesKey(parsedLine as Parameters<typeof refusesKey>[0])) {
          stop();
          finish(new ProviderError((parsedLine as { error: string }).error));
          return;
        }
        const record = parsedLine as {
          type?: string;
          parent_tool_use_id?: string | null;
          event?: { type?: string; delta?: { type?: string; text?: string } };
          message?: { content?: Array<{ type?: string; text?: string }> };
        };
        if (record.parent_tool_use_id) return;
        if (record.type === "result") {
          finalResult = line;
          if (inputOpen) {
            inputOpen = false;
            child.stdin.end();
          }
          return;
        }
        if (record.type === "stream_event" && record.event?.type === "message_start") currentText = "";
        if (
          record.type === "stream_event" &&
          record.event?.delta?.type === "text_delta" &&
          typeof record.event.delta.text === "string"
        ) {
          currentText += record.event.delta.text;
          controls.onText?.([streamText, currentText].filter(Boolean).join("\n\n"));
        }
        if (record.type === "stream_event" && record.event?.type === "message_stop") {
          if (currentText.trim()) streamText = [streamText, currentText].filter(Boolean).join("\n\n");
          currentText = "";
          controls.onText?.(streamText);
        }
        if (record.type === "assistant" && record.message?.content) {
          const complete = record.message.content
            .filter(item => item.type === "text")
            .map(item => item.text ?? "")
            .join("\n");
          if (complete && !streamText.endsWith(complete)) {
            currentText = complete;
            controls.onText?.([streamText, currentText].filter(Boolean).join("\n\n"));
          }
        }
      };
      const cleanup = (): void => {
        window.clearTimeout(timeout);
        controls.signal?.removeEventListener("abort", onAbort);
      };
      // Best effort: call facts never fail the task.
      const reportMilestones = (data: AiMilestones): void => {
        try {
          if (Object.keys(data).length) controls.onMilestones?.(data);
        } catch {
          /* Diagnostics are best effort. */
        }
      };
      const finish = (error?: Error, result?: string): void => {
        if (settled) return;
        settled = true;
        cleanup();
        if (observer) reportMilestones(observer.milestones());
        else if (streamFacts) reportMilestones(streamFacts.milestones());
        if (error) reject(this.failure(error));
        else resolve(result ?? "");
      };
      const markAccepted = (): void => {
        if (accepted || settled || controls.signal?.aborted) return;
        accepted = true;
        observer?.accepted();
        controls.onAccepted?.();
      };
      let killTimer: number | undefined;
      const stop = (): void => {
        try {
          child.kill("SIGTERM");
        } catch {
          /* Process may already have exited. */
        }
        killTimer = window.setTimeout(() => {
          try {
            child.kill("SIGKILL");
          } catch {
            /* Process may already have exited. */
          }
        }, 1_500);
      };
      const onAbort = (): void => {
        stop();
        finish(abortError());
      };
      const limitMs =
        controls.timeoutMs ?? this.options.timeoutMs ?? this.options.taskTimeoutMs?.() ?? CLAUDE_TASK_TIMEOUT_MS;
      const timeout = window.setTimeout(() => {
        stop();
        finish(
          timeoutError(
            controls.timeoutMessage ??
              (controls.timeoutMs
                ? t("ui.ai_task_exceeded_0_minutes", Math.ceil(controls.timeoutMs / 60_000))
                : t("ui.the_ai_task_exceeded_0_minutes_vam_attempts_to_interrupt_it", Math.ceil(limitMs / 60_000)))
          )
        );
      }, limitMs);
      controls.signal?.addEventListener("abort", onAbort, { once: true });
      const stdoutDecoder = createUtf8StreamDecoder();
      const stderrDecoder = createUtf8StreamDecoder();
      child.stdout.on("data", chunk => {
        if (settled) return;
        if (!streaming) {
          stdout += stdoutDecoder.write(chunk);
          if (stdout.length > CLAUDE_STDOUT_LIMIT) {
            stop();
            finish(new Error(t("ui.claude_returned_an_invalid_response")));
          }
          return;
        }
        streamBuffer += stdoutDecoder.write(chunk);
        try {
          let newline: number;
          while ((newline = streamBuffer.indexOf("\n")) >= 0) {
            const line = streamBuffer.slice(0, newline);
            streamBuffer = streamBuffer.slice(newline + 1);
            readStreamLine(line);
          }
        } catch (error) {
          stop();
          finish(error instanceof Error ? error : new Error(String(error)));
        }
      });
      child.stderr.on("data", chunk => {
        if (!settled) stderr = this.masked(`${stderr}${stderrDecoder.write(chunk)}`).slice(-16_384);
      });
      child.on("error", error => {
        if (killTimer) window.clearTimeout(killTimer);
        finish(new Error(t("ui.could_not_start_claude_code_0_1", this.options.executable, error.message)));
      });
      child.on("close", code => {
        if (killTimer) window.clearTimeout(killTimer);
        if (settled) return;
        if (this.options.apiKey && /unknown option '--setting-sources'/i.test(stderr)) {
          // Never again without it: the key could then be replaced unseen.
          finish(new ProviderError(t("error.claude_too_old_for_key")));
          return;
        }
        if (observer && code !== 0 && !finalResult && !observer.sawModel() && streamFlagsRejected(stderr)) {
          // This CLI does not know the stream flags (it stopped before any model call): run once more in json mode and
          // remember it, so later calls do not pay for the failed start.
          settled = true;
          cleanup();
          this.streamUnsupported = true;
          this.options.onLog?.("warn", t("log.claude_stream_fallback"));
          this.run(prompt, model, effort, outputSchema, controls, true).then(resolve, reject);
          return;
        }
        if (!streaming && controls.onMilestones) {
          try {
            reportMilestones({
              ...(outputSchema && controls.stream === true ? { stream: fallback ? "json-fallback" : "json" } : {}),
              ...claudeTranscriptMilestones(JSON.parse(stdout))
            });
          } catch {
            /* A broken transcript is reported by the result parsing below. */
          }
        }
        if (code !== 0) {
          let message = stderr.trim();
          if (!message) {
            try {
              claudeStructuredOutput(streaming ? finalResult : stdout, !outputSchema);
            } catch (error) {
              if (error instanceof Error && !(error instanceof SyntaxError)) message = error.message;
            }
          }
          message ||= t("ui.claude_exited_with_code_0", code ?? t("ui.unknown"));
          finish(new Error(message.slice(-4_000)));
          return;
        }
        try {
          if (streaming) readStreamLine(streamBuffer);
          else {
            const transcript: unknown = JSON.parse(stdout);
            if (Array.isArray(transcript)) for (const record of transcript) activity.read(record);
          }
          const result = claudeStructuredOutput(streaming ? finalResult : stdout, !outputSchema);
          if (controls.webSearchOnly && controls.optionalWebSearch !== true && !activity.retrievals)
            throw searchNotPerformedError();
          const streamed = [streamText, currentText].filter(Boolean).join("\n\n");
          finish(undefined, !outputSchema && streaming && result.length < streamed.length ? streamed : result);
        } catch (error) {
          finish(error instanceof Error ? error : new Error(String(error)));
        }
      });
      // The CLI ended before it read the question. What it printed says why (not signed in, a version that is too old), so its
      // close event answers; the bare write error ("write EPIPE") only when that does not come.
      const inputFailed = (error: Error): void => {
        window.setTimeout(() => {
          if (settled) return;
          stop();
          finish(error);
        }, 1_000);
      };
      // A failed spawn closes stdin; the process error/close events report the cause.
      child.stdin.on?.("error", () => {
        /* Surfaced through the process events. */
      });
      try {
        if (steerable || image || warm) {
          const sendInput = (text: string, accepted?: () => void, withImage = false): void => {
            if (!inputOpen || settled) throw new Error("This AI response has already ended.");
            const content = [...(withImage && image ? [{ type: "image", source: image }] : []), { type: "text", text }];
            child.stdin.write(`${JSON.stringify({ type: "user", message: { role: "user", content } })}\n`, error => {
              if (error) {
                inputFailed(error);
                return;
              }
              if (!settled && !controls.signal?.aborted) accepted?.();
            });
          };
          sendInput(prompt, markAccepted, true);
          if (steerable)
            controls.onSteer?.(async text => {
              sendInput(text);
            });
        } else if (controls.onAccepted || observer) {
          child.stdin.end(prompt, error => {
            if (error) inputFailed(error);
            else markAccepted();
          });
        } else child.stdin.end(prompt);
      } catch (error) {
        stop();
        finish(error instanceof Error ? error : new Error(String(error)));
      }
    });
  }
}
