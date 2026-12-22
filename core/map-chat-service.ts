import { GrowingCardReader, type GrowingCards } from "./growing-cards";
import { partialStringFields } from "../ai/partial-structured";
import type { CodexActivity } from "../ai/runtime/codex-app-server";
import type { ReasoningLevel } from "../ai/types";
import type { AiCalls } from "./ai-calls";
import { withoutTables } from "./map-chat-render";
import { providerStepRunner, type ProviderStepHooks, type ProviderStepRunner } from "./provider-step-runner";
import { prepareStep } from "./step-runner";
import {
  MapChatError,
  mapChatStep,
  parseMapChat,
  renderMapChatSteer,
  MAP_CHAT_SCHEMA,
  type MapChatRequest,
  type MapChatResult
} from "./steps/map-chat/step";

export { MapChatError, parseMapChat, MAP_CHAT_SCHEMA };
export type { MapChatRequest, MapChatResult };
export type MapChatRunner = ProviderStepRunner<MapChatRequest, MapChatResult>;
/**
 * What the runtime reports of one chat turn, for the progress stage: Claude's first stream event, or Codex's activity (both are
 * model events). `stream-mode` is not one: it says, before anything is sent, whether Claude's events can be watched at all.
 */
export type MapChatProgressEvent =
  | { kind: "first-event" }
  | { kind: "activity"; activity: CodexActivity }
  | { kind: "stream-mode"; mode: "stream-json" | "json" | "json-fallback" };

export function buildMapChatPrompt(request: MapChatRequest): string {
  return mapChatStep.render(request);
}

// --- streaming the `reply` field out of the partial StructuredOutput JSON ---

/**
 * The text of the top-level `reply` string in an unfinished JSON object, decoded so far. `complete` is true once its closing
 * quote has arrived. Never throws: a buffer that is cut anywhere gives the finished part, and a buffer with no `reply` yet
 * gives an empty, incomplete result.
 */
export function partialReply(buffer: string): { text: string; complete: boolean } {
  const reply = partialStringFields(buffer, ["reply"] as const).reply;
  return reply ? { text: reply.value, complete: reply.complete } : { text: "", complete: false };
}

/**
 * The reply to show from Codex's visible text so far, for a display only (the result still comes from `prepared.parse`). The
 * text is every message item joined by a blank line, so it may start with a lead-in ("Here is the JSON:"), hold an earlier
 * item, or be cut anywhere. The reply is read from the last `{` that starts a line and has a `reply` string; a JSON string never
 * holds a raw newline, so a `{` that follows a newline is never inside the reply. No reply yet gives "".
 */
export function replyFromAgentText(text: string): string {
  return partialReply(replyJson(text)).text;
}
/** The reply's own JSON inside Codex's text so far; "" while there is none. */
function replyJson(text: string): string {
  if (typeof text !== "string") return "";
  for (let at = text.lastIndexOf("{"); at >= 0; at = text.lastIndexOf("{", at - 1)) {
    if (/^[ \t]*$/.test(text.slice(text.lastIndexOf("\n", at - 1) + 1, at))) {
      const json = text.slice(at);
      if (partialReply(json).text) return json;
    }
    if (at === 0) break;
  }
  return "";
}

export function providerMapChatRunner(aiCalls: AiCalls): MapChatRunner {
  return providerStepRunner<MapChatRequest, MapChatResult>(aiCalls, {
    name: "map-chat",
    topic: request => `Map chat · ${request.message.trim().slice(0, 80)}`,
    stopped: () => new MapChatError("stopped", "Map chat stopped"),
    stream: true,
    lastMessageOnly: true,
    ownSystemPrompt: true
  });
}

/** Pre-starts the process of the next chat turn; the settings must match {@link providerMapChatRunner}'s call or it starts cold. */
export function prewarmMapChat(aiCalls: AiCalls, model: string, reasoning: ReasoningLevel): void {
  aiCalls.prewarm(model, {
    effort: reasoning,
    schema: MAP_CHAT_SCHEMA,
    webSearch: false,
    ownSystemPrompt: true
  });
}

export class MapChatService {
  constructor(private readonly run: MapChatRunner) {}
  /**
   * One chat turn. `onReply` receives the whole reply text decoded so far (not a delta) each time it grows; it starts over
   * from "" when the CLI begins a new StructuredOutput call or rejects the previous one. Tables are held back while it streams. Throws {@link MapChatError} for an
   * empty message, an over-budget context, a stop or a malformed reply. Actions that name nothing valid come back in
   * `rejected`. Claude streams the StructuredOutput JSON; Codex streams its message text (only growing). Other providers never call `onReply`.
   * `onProgress` gets the runtime's model events (never after a stop); it only drives a display.
   * `onSteer` receives a function that adds the user's follow-up text to the running turn (the text is wrapped in the steer
   * template here); it rejects when the turn can no longer take one or after a stop. A steer restarts the reply, so the reply
   * shown so far is forgotten and a shorter new reply replaces it.
   * `onRaw` is handed to the runner through the hooks and gets the model's raw output right before the runner parses it, once per chat (a steer restart or json fallback happens inside the runtime before it resolves, so this is the final output), also for a reply that then fails to parse (never after a stop); it only feeds the chat record and cannot break the turn. A runner that does not call `hooks.onRaw` records nothing.
   * `onCards` gets the new cards written so far and the one being written, each time that changes; none again when the reply starts over. For showing only: the result is what the final parse says.
   */
  async chat(
    request: MapChatRequest,
    signal: AbortSignal,
    onReply?: (reply: string) => void,
    onProgress?: (event: MapChatProgressEvent) => void,
    onSteer?: (steer: (text: string) => Promise<void>) => void,
    onRaw?: (raw: string) => void,
    onCards?: (growing: GrowingCards) => void
  ): Promise<MapChatResult> {
    const stopped = (): MapChatError => new MapChatError("stopped", "Map chat stopped");
    if (signal.aborted) throw stopped();
    const prepared = prepareStep(mapChatStep, request);
    let shown = "";
    const reader = new GrowingCardReader();
    let grown = "";
    const grow = (json: string): void => {
      if (!onCards) return;
      const growing = reader.read(json);
      const now = JSON.stringify([
        growing.titles,
        growing.cards.length,
        growing.actions.length,
        growing.cards.at(-1),
        growing.writing,
        growing.ended
      ]);
      if (now === grown || (!grown && !growing.titles.length && !growing.cards.length && !growing.writing)) return;
      grown = now;
      onCards(growing);
    };
    // The StructuredOutput JSON of each call the CLI started ("" starts one); only the last one is the reply taken.
    const attempts: string[] = [];
    const onStructuredJson = (buffer: string | null): void => {
      if (buffer === "") attempts.push("");
      else if (buffer && attempts.length) attempts[attempts.length - 1] = buffer;
      if (signal.aborted) return;
      grow(buffer ?? "");
      if (!onReply) return;
      const text = buffer ? partialReply(buffer).text : "";
      if (text === shown) return;
      shown = text;
      onReply(withoutTables(text, true));
    };
    // Codex's text only grows on screen: a shorter reading (another message item started, a different cut) never replaces it.
    const onText =
      onReply || onCards
        ? (full: string): void => {
            if (signal.aborted) return;
            const json = replyJson(full);
            if (json) grow(json);
            const text = partialReply(json).text;
            if (!onReply || !text || text.length < shown.length || text === shown) return;
            shown = text;
            onReply(withoutTables(text, true));
          }
        : undefined;
    const hooks: ProviderStepHooks | undefined =
      onProgress || onText || onSteer || onRaw
        ? {
            ...(onText ? { onText } : {}),
            ...(onRaw
              ? {
                  onRaw: (output: string): void => {
                    try {
                      onRaw(output);
                    } catch {
                      /* a record observer must never break the turn */
                    }
                  }
                }
              : {}),
            ...(onSteer
              ? {
                  onSteer: (steer: (text: string) => Promise<void>): void =>
                    onSteer(async text => {
                      if (signal.aborted) throw stopped();
                      // The new reply starts over, so it may be shorter than the one shown before the steer.
                      shown = "";
                      await steer(renderMapChatSteer(text));
                    })
                }
              : {}),
            ...(onProgress
              ? {
                  onFirstEvent: () => {
                    if (!signal.aborted) onProgress({ kind: "first-event" });
                  },
                  onActivity: (activity: CodexActivity) => {
                    if (!signal.aborted) onProgress({ kind: "activity", activity });
                  },
                  onStreamMode: mode => {
                    if (!signal.aborted) onProgress({ kind: "stream-mode", mode });
                  }
                }
              : {})
          }
        : undefined;
    let raw: string;
    try {
      raw = await this.run(request, signal, prepared, onStructuredJson, hooks);
    } catch (error) {
      if (signal.aborted && !(error instanceof MapChatError)) throw stopped();
      if (error instanceof MapChatError && error.code === "stopped") throw stopped();
      throw error;
    }
    if (signal.aborted) throw stopped();
    const parsed = prepared.parse(raw);
    // A change is announced in one sentence: a table in it is the model's own plan for the actions, which the cards and result lines show.
    const result =
      parsed.changeRequested && parsed.actions.length
        ? { ...parsed, reply: withoutTables(parsed.reply) || parsed.reply }
        : parsed;
    return droppedOnRetry(attempts.slice(0, -1), raw) ? { ...result, droppedOnRetry: true } : result;
  }
}

/** The number of actions of a complete StructuredOutput JSON; null when it does not parse (a call cut off). */
function rawActionCount(json: string): number | null {
  try {
    const value: unknown = JSON.parse(json);
    const actions = value && typeof value === "object" ? (value as { actions?: unknown }).actions : undefined;
    return Array.isArray(actions) ? actions.length : null;
  } catch {
    return null;
  }
}
/** An earlier call the provider did not take had more actions than the reply it took: the retry dropped work. */
function droppedOnRetry(earlier: readonly string[], taken: string): boolean {
  const final = rawActionCount(taken);
  if (final === null) return false;
  return earlier.some(json => (rawActionCount(json) ?? -1) > final);
}
