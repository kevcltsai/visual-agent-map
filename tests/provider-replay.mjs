import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { installProviderGuard, writeReplayScript } from "../scripts/provider-guard.mjs";
import { claudeRecords, claudeResult, codexTurnMessages, pickEntry } from "../scripts/provider-replay.mjs";
import { ensureAiStateFixture } from "../scripts/create-onboarding-test-vault.mjs";
import { runScenario } from "../scripts/run-scenario.mjs";
import { themeExpression, windowSize } from "../scripts/obsidian-cdp.mjs";

const box = () => mkdtempSync(join(tmpdir(), "vam-replay-"));
const vaultWithGuard = () => { const dir = box(); const vault = join(dir, "vault"); mkdirSync(join(vault, ".obsidian"), { recursive: true }); const guard = installProviderGuard(join(vault, ".obsidian")); return { dir, vault, guard }; };
const callsLog = guard => (existsSync(guard.log) ? readFileSync(guard.log, "utf8") : "");

test("pickEntry: in order, regex on the call text, consumed once unless repeat", () => {
  const entries = [{ match: "ONE" }, { match: "TWO" }, { repeat: true }];
  assert.equal(pickEntry(entries, [], "xx TWO"), 1);
  assert.equal(pickEntry(entries, [1], "xx TWO"), 2);
  assert.equal(pickEntry(entries, [0, 1], "ONE"), 2);
  assert.equal(pickEntry([{ match: "ONE" }], [0], "ONE"), -1);
  assert.equal(pickEntry(undefined, [], "ONE"), -1);
});

test("claude records: deltas become a text_delta stream; errors and structured output reach the result record", () => {
  const records = claudeRecords({ deltas: ["a", "b"], events: [{ type: "assistant" }] });
  assert.deepEqual(records.map(r => r.event?.type ?? r.type), ["system", "message_start", "content_block_delta", "content_block_delta", "message_stop", "assistant"]);
  assert.equal(claudeResult({ text: "x", structured: { a: 1 } }).structured_output.a, 1);
  const failed = claudeResult({ errors: ["nope"] });
  assert.deepEqual([failed.is_error, failed.subtype, failed.errors], [true, "error_during_execution", ["nope"]]);
});

test("codex turn: deltas, several messages, a failed turn, and an exit that leaves no turn/completed", () => {
  const methods = entry => codexTurnMessages(entry, "t", "u").map(([, m]) => m.method);
  assert.deepEqual(methods({ deltas: ["a"], messages: ["one", "two"] }), ["turn/started", "item/agentMessage/delta", "item/completed", "item/completed", "turn/completed"]);
  assert.deepEqual(methods({ deltas: ["a"], exit: 1 }), ["turn/started", "item/agentMessage/delta"]);
  assert.equal(codexTurnMessages({ error: "bad" }, "t", "u").at(-1)[1].params.turn.error.message, "bad");
  assert.equal(codexTurnMessages({ text: "done", holdMs: 9 }, "t", "u").at(-1)[0], 9);
});

test("shim without a script still exits 97 and logs; with a script it replays, then exits 97 for an unmatched or used-up call", () => {
  const { dir, vault, guard } = vaultWithGuard();
  try {
    const run = (shim, args, input) => spawnSync(shim, args, { input, encoding: "utf8" });
    assert.equal(run(guard.claudePath, ["--print"], "ONE").status, 97);
    writeReplayScript(vault, { claude: [{ match: "ONE", text: "hi", deltas: ["h", "i"] }, { match: "BAD", exit: 1, stderr: "boom" }], codex: [] });
    const json = run(guard.claudePath, ["--output-format", "json"], "ONE");
    assert.equal(json.status, 0);
    assert.equal(JSON.parse(json.stdout).at(-1).result, "hi");
    assert.equal(run(guard.claudePath, ["--output-format", "json"], "ONE").status, 97, "an entry answers one call");
    const stream = run(guard.claudePath, ["--output-format", "stream-json"], "BAD");
    assert.deepEqual([stream.status, stream.stderr], [1, "boom"]);
    assert.equal(run(guard.claudePath, ["--print"], "OTHER").status, 97);
    assert.match(run(guard.claudePath, ["--print"], "OTHER").stderr, /fail closed/);
    assert.match(callsLog(guard), /^claude\t.*--print/m);
    writeReplayScript(vault, null);
    assert.equal(run(guard.claudePath, ["--output-format", "json"], "ONE").status, 97, "script removed: blocked again");
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("stream-json replay carries text deltas then the result record, in order", () => {
  const { dir, vault, guard } = vaultWithGuard();
  try {
    writeReplayScript(vault, { claude: [{ text: "ab", deltas: ["a", "b"], structured: { k: 1 } }] });
    const out = spawnSync(guard.claudePath, ["--output-format", "stream-json", "--include-partial-messages"], { input: "p", encoding: "utf8" });
    const lines = out.stdout.trim().split("\n").map(line => JSON.parse(line));
    assert.deepEqual(lines.filter(l => l.event?.delta).map(l => l.event.delta.text), ["a", "b"]);
    assert.equal(lines.at(-1).type, "result");
    assert.deepEqual(lines.at(-1).structured_output, { k: 1 });
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("codex replay speaks the app-server protocol: initialize, thread, turn, messages, completed; unmatched turn exits 97", () => {
  const { dir, vault, guard } = vaultWithGuard();
  try {
    writeReplayScript(vault, { codex: [{ match: "STEPS", messages: ["one", "two"] }] });
    const rpc = prompt => spawnSync(guard.codexPath, ["app-server"], { encoding: "utf8", input: [{ id: 1, method: "initialize", params: {} }, { method: "initialized" }, { id: 2, method: "thread/start", params: {} }, { id: 3, method: "turn/start", params: { threadId: "thread-1", input: [{ type: "text", text: prompt }] } }].map(m => JSON.stringify(m)).join("\n") + "\n" });
    const ok = rpc("STEPS");
    const msgs = ok.stdout.trim().split("\n").map(line => JSON.parse(line));
    assert.equal(ok.status, 0);
    assert.equal(msgs.find(m => m.id === 2).result.thread.id, "thread-1");
    assert.equal(msgs.find(m => m.id === 3).result.turn.id, "turn-1");
    assert.deepEqual(msgs.filter(m => m.method === "item/completed").map(m => m.params.item.text), ["one", "two"]);
    assert.equal(msgs.at(-1).params.turn.status, "completed");
    const refused = rpc("NOTHING");
    assert.equal(refused.status, 97);
    assert.match(callsLog(guard), /^codex\t.*app-server/m);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("writeReplayScript refuses a vault without shims and malformed scripts", () => {
  const dir = box();
  const other = vaultWithGuard();
  try {
    assert.throws(() => writeReplayScript(dir, {}), /no provider guard shims/);
    assert.throws(() => writeReplayScript(other.vault, { gemini: [] }), /unknown key/);
    assert.throws(() => writeReplayScript(other.vault, { claude: {} }), /must be an array/);
    assert.throws(() => writeReplayScript(other.vault, { claude: [{ match: "(" }] }));
  } finally { rmSync(dir, { recursive: true, force: true }); rmSync(other.dir, { recursive: true, force: true }); }
});

test("seeded AI-state fixture: a locked note, a plain note, an edit-me note; re-seeding keeps it, a different file is never overwritten", () => {
  const dir = box();
  try {
    ensureAiStateFixture(dir);
    ensureAiStateFixture(dir);
    const notes = join(dir, "Agent Workspace/Topics/AI State Fixture/Notes");
    assert.match(readFileSync(join(notes, "locked.md"), "utf8"), /ai-locked: true/);
    assert.doesNotMatch(readFileSync(join(notes, "plain.md"), "utf8"), /ai-locked/);
    assert.ok(existsSync(join(notes, "edit-me.md")));
    assert.match(readFileSync(join(dir, "Agent Workspace/Topics/AI State Fixture/Map.md"), "utf8"), /state-edit-me/);
    writeFileSync(join(notes, "plain.md"), "mine");
    assert.throws(() => ensureAiStateFixture(dir), /preserving it without overwrite/);
    assert.equal(readFileSync(join(notes, "plain.md"), "utf8"), "mine");
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("window sizes and theme expression: presets, custom sizes, bad input", () => {
  assert.deepEqual(windowSize("narrow"), { width: 520, height: 860 });
  assert.deepEqual(windowSize({ width: 700.4, height: 500 }), { width: 700, height: 500 });
  for (const bad of ["huge", { width: 10, height: 500 }, null]) assert.throws(() => windowSize(bad), /Unknown window size/);
  assert.match(themeExpression("dark"), /"obsidian"/);
  assert.match(themeExpression("light"), /"moonstone"/);
  assert.throws(() => themeExpression("blue"), /Unknown theme/);
});

const fakeApp = calls => async () => ({
  async evaluate(expr) { calls.push(["eval", expr]); return true; },
  async setWindowSize(spec) { calls.push(["window", spec]); return windowSize(spec); },
  async imeSetComposition(text) { calls.push(["ime", text]); }, async imeCommit(text) { calls.push(["commit", text]); },
  async screenshot(path, options) { calls.push(["shot", path, options]); return path; },
  errors: () => [], close() {}
});
const options = (calls, logDir = mkdtempSync(join(tmpdir(), "scn-"))) => ({ logDir, connect: fakeApp(calls), wait: async () => {} });

test("scenario steps theme / window / ime / imeCommit / screenshotFull reach the app connection with the right arguments", async () => {
  const calls = [];
  const r = await runScenario({ vault: "/tmp/not-the-owner/vault", steps: [{ theme: "dark" }, { window: "narrow" }, { window: { width: 640, height: 480 } }, { ime: "你好" }, { imeCommit: "你好" }, { screenshotFull: "all" }, { assert: "ok", eval: "true" }] }, options(calls));
  assert.equal(r.exitCode, 0, r.lines.join("\n"));
  const shot = calls.find(c => c[0] === "shot");
  assert.deepEqual(calls.filter(c => c[0] !== "eval" && c[0] !== "shot"), [["window", "narrow"], ["window", { width: 640, height: 480 }], ["ime", "你好"], ["commit", "你好"]]);
  assert.deepEqual(shot[2], { full: true });
  assert.match(shot[1], /all\.png$/);
  assert.ok(calls.some(c => c[0] === "eval" && c[1].includes('"obsidian"')));
});

test("new steps are validated and never run on the owner vault", async () => {
  for (const step of [{ theme: "blue" }, { window: "huge" }, { ime: 3 }, { seed: "x" }, { providerScript: [] }, { theme: "dark", ime: "a" }]) {
    assert.equal((await runScenario({ vault: "/tmp/x/vault", steps: [step] }, options([]))).exitCode, 2, JSON.stringify(step));
  }
  const owner = await runScenario({ vault: "/tmp/x/vam-e2e-current", steps: [{ theme: "dark" }] }, options([]));
  assert.equal(owner.exitCode, 2);
  assert.match(owner.lines.join("\n"), /refused on the owner vault/);
});

test("providerScript and seed steps write into the vault's guard folder", async () => {
  const { dir, vault } = vaultWithGuard();
  try {
    const r = await runScenario({ vault, steps: [{ providerScript: { claude: [{ text: "x" }] } }, { seed: "ai-states" }, { assert: "ok", eval: "true" }] }, options([], join(dir, "log")));
    assert.equal(r.exitCode, 0, r.lines.join("\n"));
    assert.ok(existsSync(join(vault, ".obsidian/vam-provider-guard/replay.json")));
    assert.ok(existsSync(join(vault, "Agent Workspace/Topics/AI State Fixture/Map.md")));
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
