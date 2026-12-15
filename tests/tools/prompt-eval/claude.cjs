// Development tool, not product code: one `claude` CLI call per prompt, with a hard call budget and no retry (decision A3).
// Used by the merge and outline evals. The map-chat eval has its own caller in tests/tools/map-chat-eval.cjs.
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawn } = require("node:child_process");
const { load } = require("../../support-replay.cjs");

/** Counts the calls and refuses the one past the limit. Never retries: a failed call is recorded and stays failed. */
class Budget {
  constructor(max) { this.max = max; this.used = 0; this.failed = 0; this.ms = 0; }
  take() {
    if (this.used >= this.max) throw new Error(`call budget ${this.max} reached: nothing more is sent`);
    this.used++;
  }
}

/** Only the cheapest Claude model (TESTING 8). Anything else is refused here, not by convention. */
function assertHaiku(model) {
  if (!/haiku/i.test(model)) throw new Error(`prompt-eval runs ${"haiku"} only (got "${model}")`);
}

/** Sends `prompt` once. With `schema` the structured output comes back as JSON text, without it the plain text reply. */
async function callClaude(budget, prompt, { schema = null, model = "haiku" } = {}) {
  assertHaiku(model);
  budget.take();
  const { claudeTaskArgs } = load("ai/runtime/claude-code-cli.ts");
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), "prompt-eval-"));
  return await new Promise(resolve => {
    const started = Date.now();
    const child = spawn("claude", claudeTaskArgs(model, "low", schema, false, false, false), { cwd });
    let out = "", err = "";
    const timer = setTimeout(() => child.kill("SIGKILL"), 3 * 60 * 1000);
    child.stdout.on("data", d => (out += d));
    child.stderr.on("data", d => (err += d));
    child.on("close", code => {
      clearTimeout(timer);
      fs.rmSync(cwd, { recursive: true, force: true });
      const ms = Date.now() - started;
      budget.ms += ms;
      try {
        if (code !== 0) throw new Error(`claude exited ${code}: ${(err || out).slice(0, 200)}`);
        const parsed = JSON.parse(out);
        const result = Array.isArray(parsed) ? parsed.find(e => e.type === "result") : parsed;
        if (!result) throw new Error("claude output has no result");
        if (result.is_error) throw new Error(`claude error: ${String(result.result).slice(0, 200)}`);
        const text = schema ? (result.structured_output == null ? null : JSON.stringify(result.structured_output)) : typeof result.result === "string" ? result.result : null;
        if (text == null) throw new Error(schema ? "no structured_output" : "no text result");
        const u = result.usage || {};
        resolve({ raw: text, ms, inputTokens: (u.input_tokens || 0) + (u.cache_creation_input_tokens || 0) + (u.cache_read_input_tokens || 0), outputTokens: u.output_tokens || 0 });
      } catch (error) {
        budget.failed++;
        resolve({ error: String(error.message || error), ms });
      }
    });
    child.stdin.end(prompt);
  });
}

/** Runs `work` over `items` with at most `jobs` at a time, results in item order. */
async function pool(items, jobs, work) {
  const results = new Array(items.length);
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(jobs, items.length) }, async () => {
    while (next < items.length) { const i = next++; results[i] = await work(items[i], i); }
  }));
  return results;
}

module.exports = { Budget, callClaude, pool, assertHaiku };
