// Loads product modules together with AiCalls in ONE esbuild bundle. `load` gives every entry its own bundle, but the
// prepared-step brand (a WeakSet in core/step-runner.ts) and `instanceof Error` do not cross bundles, so a service and
// the AiCalls it uses must come from the same one.
const crypto = require('node:crypto');
const path = require('node:path');
const { runBundle } = require('./support-vm.cjs');
const { buildSync } = require('./build.cjs');

const root = path.resolve(__dirname, '..');

/**
 * Bundles `entry` (a repository path such as core/step-runner.ts) with AiCalls and the runtime adapters.
 * Also exports `makeError`, an Error of the bundle's own realm (product code tests instanceof Error).
 */
function loadWithAiCalls(entry, overrides = {}, globals = {}) {
  const contents = [
    `export * from ${JSON.stringify('./' + entry.replace(/\.ts$/, ''))};`,
    'export { AiCalls } from "./core/ai-calls";',
    'export { prepareStep } from "./core/step-runner";',
    'export { aiRuntimeForModel, claudeCodeAiRuntime, codexAppServerAiRuntime } from "./core/ai-runtime-service";',
    'export { CLAUDE_CAPABILITIES, CODEX_CAPABILITIES } from "./core/ai-runtime";',
    'export const makeError = (message: string): Error => new Error(message);'
  ].join('\n');
  const bundle = buildSync({ stdin: { contents, resolveDir: root, loader: 'ts', sourcefile: 'support-ai-calls-entry.ts' }, external: ['obsidian', 'node:*'] }).outputFiles[0];
  const module = { exports: {} };
  runBundle(bundle, { module, exports: module.exports, require: name => overrides[name] || require(name), console: Object.assign(Object.create(console), { debug() {} }), TextDecoder, URL, crypto: crypto.webcrypto, process, AbortController, DOMException, setTimeout, clearTimeout, ...globals });
  return module.exports;
}

/** An AiCalls over the old AiTaskServiceOptions-shaped fake (what the provider runner tests already build). */
function aiCallsFor(mod, options, activeTasks) {
  return new mod.AiCalls({
    runtimeFor: model => mod.aiRuntimeForModel(model, {
      claude: () => options.claudeRuntime(options.pluginDirectory()),
      codex: local => options.codexRuntime(options.pluginDirectory(), local)
    }),
    exchanges: () => (options.exchangeLoggingEnabled() ? options.exchanges() : null),
    activeTasks
  });
}

/**
 * A fake provider runtime that records every dispatched request (KF01/KF16 payload checks, KF22 no-web).
 * `reply(call)` answers each call (default: empty string). `calls[i]` = { prompt, model, effort, schema, controls }.
 */
function captureRequests(reply = () => '') {
  const calls = [];
  const runtime = { runTask: async (prompt, model, effort, schema, controls) => { const call = { prompt, model, effort, schema, controls }; calls.push(call); return reply(call); } };
  return { runtime, calls, prompts: () => calls.map(call => call.prompt) };
}

/**
 * Throws when a dispatched request (or an array of them) could reach the web: the same flags the Living Node forbidden-web
 * dispatch sets (living-node-provider.ts: webSearch false, textOnly true, searchBudget 0, optionalWebSearch false), and no web tool in allowedTools.
 */
function assertNoWeb(args) {
  const assert = require('node:assert/strict');
  const list = Array.isArray(args) ? args : [args];
  assert.ok(list.length > 0, 'assertNoWeb: no dispatched request to check');
  list.forEach((call, i) => {
    const c = call.controls || call;
    assert.ok(!c.webSearch, `request ${i}: webSearch is on`);
    assert.ok(!c.webSearchOnly, `request ${i}: webSearchOnly is on`);
    assert.ok(!c.optionalWebSearch, `request ${i}: optionalWebSearch is on`);
    assert.ok(!c.searchBudget, `request ${i}: searchBudget is ${c.searchBudget}`);
    assert.equal(c.textOnly, true, `request ${i}: textOnly is not set`);
    const tools = [].concat(c.allowedTools || [], c.tools || []).map(String);
    assert.ok(!tools.some(tool => /web/i.test(tool)), `request ${i}: web tool allowed: ${tools.join(',')}`);
  });
}

module.exports = { loadWithAiCalls, aiCallsFor, captureRequests, assertNoWeb };
