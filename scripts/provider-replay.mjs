// Scripted replay for the harness provider shims (harness side only; never part of the product bundle).
// installProviderGuard copies this file next to the claude / codex shims. When <guard folder>/replay.json exists, the shim runs
// `node replay.mjs <provider> <args...>` instead of failing: it answers like the real CLI, from the entries the scenario wrote
// (run-scenario step {"providerScript": {...}}). A call no entry matches still logs to calls.log and exits 97, like the plain guard.
//
// replay.json: { "claude": [entry...], "codex": [entry...], "codexModels"?: [{ "model", "displayName" }] }
// Entries are consumed in order; the first unused entry whose "match" (a regular expression, tested against the call's arguments and
// prompt) fits answers the call. "repeat": true keeps an entry usable. Several entries = several rounds of a chain.
// Entry fields, both providers:
//   match?: regex text      text?: final reply text      deltas?: [text...] streamed pieces before the final reply
//   delayMs?: pause between pieces      holdMs?: pause before the final reply (a slow stream the product can stop)
//   exit?: non-zero exit code before the final reply (a partial stream or a failed call)      stderr?: text printed on that exit
// Claude only:  usage?: the token counts the result reports      structured?: JSON value of a schema reply      errors?: [text...] a CLI error result      events?: [raw stream-json records]
// Codex only:   messages?: [text...] several agent messages in one turn (multi-step; the last one is the result)      error?: text, a failed turn
import { appendFileSync, existsSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createInterface } from "node:readline";
import { setTimeout as delay } from "node:timers/promises";

export const unmatchedExitCode = 97;

// Index of the first unused entry that matches, or -1. `used` holds the indexes already consumed.
export function pickEntry(entries, used, haystack) {
  return (entries ?? []).findIndex((entry, index) => (entry.repeat || !used.includes(index)) && (!entry.match || new RegExp(entry.match, "s").test(haystack)));
}

// The stream-json / json records one Claude call prints.
export function claudeRecords(entry) {
  const records = [{ type: "system", subtype: "init" }];
  const deltas = entry.deltas ?? [];
  if (deltas.length) {
    records.push({ type: "stream_event", event: { type: "message_start" } });
    for (const text of deltas) records.push({ type: "stream_event", event: { type: "content_block_delta", delta: { type: "text_delta", text } } });
    records.push({ type: "stream_event", event: { type: "message_stop" } });
  }
  records.push(...(entry.events ?? []));
  return records;
}

export function claudeResult(entry) {
  const failed = Array.isArray(entry.errors) && entry.errors.length > 0;
  return {
    type: "result", subtype: failed ? "error_during_execution" : "success", is_error: failed, result: entry.text ?? "", duration_ms: 1, usage: entry.usage ?? {},
    ...(entry.structured !== undefined ? { structured_output: entry.structured } : {}), ...(failed ? { errors: entry.errors } : {})
  };
}

// The JSON-RPC notifications one Codex turn sends after turn/start answered, as [pauseBeforeMs, message] pairs. A turn with
// `exit` ends the process before turn/completed (the caller exits after the last one).
export function codexTurnMessages(entry, threadId, turnId) {
  const out = [];
  const pause = entry.delayMs ?? 0;
  out.push([0, { method: "turn/started", params: { threadId, turn: { id: turnId } } }]);
  (entry.deltas ?? []).forEach(delta => out.push([pause, { method: "item/agentMessage/delta", params: { threadId, itemId: "msg-0", delta } }]));
  const messages = entry.messages ?? (entry.text !== undefined ? [entry.text] : []);
  messages.forEach((text, index) => out.push([pause, { method: "item/completed", params: { threadId, item: { type: "agentMessage", id: `msg-${index}`, text } } }]));
  if (entry.exit) return out;
  const failed = entry.error !== undefined;
  out.push([entry.holdMs ?? 0, { method: "turn/completed", params: { threadId, turn: { id: turnId, status: failed ? "failed" : "completed", ...(failed ? { error: { message: entry.error } } : {}) } } }]);
  return out;
}

function refuse(provider, args, folder, why) {
  appendFileSync(join(folder, "calls.log"), `${provider}\t${args.join(" ")}\t${process.cwd()}\n`);
  process.stderr.write(`VAM stub mode (fail closed): provider=${provider} was called without a stub (${why}); blocked, nothing was spawned. args: ${args.join(" ")}. cwd: ${process.cwd()}\n`);
  process.exit(unmatchedExitCode);
}

function takeEntry(folder, provider, haystack) {
  const script = JSON.parse(readFileSync(join(folder, "replay.json"), "utf8"));
  const stateFile = join(folder, "replay-used.json");
  const state = existsSync(stateFile) ? JSON.parse(readFileSync(stateFile, "utf8")) : {};
  const used = state[provider] ?? [];
  const index = pickEntry(script[provider], used, haystack);
  if (index < 0) return { script, entry: null };
  writeFileSync(stateFile, JSON.stringify({ ...state, [provider]: [...used, index] }));
  appendFileSync(join(folder, "calls.log"), `${provider}\t(replay entry ${index}) ${process.argv.slice(3).join(" ")}\t${process.cwd()}\n`);
  return { script, entry: script[provider][index] };
}

async function readStdin(streamInput) {
  if (!streamInput) { let text = ""; for await (const chunk of process.stdin) text += chunk; return text; }
  const lines = createInterface({ input: process.stdin });
  for await (const line of lines) { if (line.trim()) return line; }
  return "";
}

async function runClaude(folder, args) {
  const streamInput = args.includes("--input-format") && args[args.indexOf("--input-format") + 1] === "stream-json";
  const prompt = await readStdin(streamInput);
  const { entry } = takeEntry(folder, "claude", `${args.join(" ")}\n${prompt}`);
  if (!entry) return refuse("claude", args, folder, "no replay entry matches");
  const streaming = args[args.indexOf("--output-format") + 1] === "stream-json";
  const records = claudeRecords(entry);
  const write = record => new Promise(done => process.stdout.write(`${JSON.stringify(record)}\n`, done));
  if (streaming) for (const record of records) { await write(record); if (entry.delayMs) await delay(entry.delayMs); }
  if (entry.holdMs) await delay(entry.holdMs);
  if (entry.exit) { process.stderr.write(entry.stderr ?? ""); process.exit(entry.exit); }
  const result = claudeResult(entry);
  if (streaming) await write(result);
  else await new Promise(done => process.stdout.write(`${JSON.stringify([...records, result])}\n`, done));
  process.exit(0);
}

async function runCodex(folder, args) {
  const rl = createInterface({ input: process.stdin });
  const send = message => new Promise(done => process.stdout.write(`${JSON.stringify(message)}\n`, done));
  let thread = 0, turn = 0;
  for await (const line of rl) {
    if (!line.trim()) continue;
    const message = JSON.parse(line);
    if (!("id" in message) || !message.method) continue; // "initialized" and other notifications need no answer
    const reply = result => send({ id: message.id, result });
    if (message.method === "turn/start") {
      const prompt = (message.params?.input ?? []).map(item => item.text ?? "").join("\n");
      const { entry } = takeEntry(folder, "codex", `${args.join(" ")}\n${prompt}`);
      if (!entry) { await send({ id: message.id, error: { message: "VAM stub mode (fail closed): provider=codex turn had no matching replay entry; blocked." } }); return refuse("codex", args, folder, "no replay entry matches the turn"); }
      const turnId = `turn-${++turn}`;
      await reply({ turn: { id: turnId } });
      for (const [pause, notification] of codexTurnMessages(entry, message.params.threadId, turnId)) { if (pause) await delay(pause); await send(notification); }
      if (entry.exit) { process.stderr.write(entry.stderr ?? ""); process.exit(entry.exit); }
    } else if (message.method === "thread/start") await reply({ thread: { id: `thread-${++thread}` } });
    else if (message.method === "model/list") {
      const script = JSON.parse(readFileSync(join(folder, "replay.json"), "utf8"));
      const models = (script.codexModels ?? [{ model: "gpt-replay", displayName: "GPT Replay" }]).map(item => ({ id: item.model, hidden: false, supportedReasoningEfforts: ["low", "medium", "high"], defaultReasoningEffort: "low", isDefault: false, ...item }));
      await reply({ data: models, nextCursor: null });
    } else if (message.method === "config/read") await reply({ config: {} });
    else await reply({});
  }
  process.exit(0);
}

if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) {
  const [provider, ...args] = process.argv.slice(2);
  const folder = dirname(resolve(process.argv[1]));
  (provider === "codex" ? runCodex(folder, args) : runClaude(folder, args)).catch(error => { process.stderr.write(`VAM replay failed: ${error.stack}\n`); process.exit(1); });
}
