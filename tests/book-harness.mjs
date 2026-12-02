import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { BOOK_SELECTORS, barMode, coverBlockExpression } from "../scripts/book-selectors.mjs";
import { runScenario } from "../scripts/run-scenario.mjs";

const root = fileURLToPath(new URL("..", import.meta.url));

test("test-harness --help prints usage and exits fast instead of waiting for the heavy lock", () => {
  const result = spawnSync(process.execPath, ["scripts/test-harness.mjs", "--help"], { cwd: root, encoding: "utf8", timeout: 15_000 });
  assert.equal(result.error, undefined);
  assert.equal(result.status, 0);
  assert.match(result.stdout, /^Usage: node scripts\/test-harness\.mjs/);
});

test("book selectors are all classes the product still renders", () => {
  const sources = ["experiences/visual-map", "core/book"].flatMap(dir => readdirSync(join(root, dir)).filter(name => name.endsWith(".ts")).map(name => readFileSync(join(root, dir, name), "utf8")));
  sources.push(readFileSync(join(root, "styles.css"), "utf8"));
  const all = sources.join("\n");
  for (const [name, selector] of Object.entries(BOOK_SELECTORS)) {
    const cls = selector.replace(/^\./, "");
    assert.ok(all.includes(cls), `${name}: ${cls} not found in the product source`);
  }
  assert.equal(barMode("gate1"), ".vam-book-bar[data-mode='gate1']");
  assert.match(coverBlockExpression("a b.md"), /book-cover:v1/);
});

const appWith = sequence => async () => {
  let call = 0;
  return { async evaluate(expr) { if (expr.includes("querySelectorAll")) return sequence[Math.min(call++, sequence.length - 1)]; return true; }, async click() {}, async press() {}, async screenshot(path) { return path; }, errors: () => [], close() {} };
};
const run = (scenario, app) => runScenario({ vault: "v", ...scenario }, { logDir: mkdtempSync(join(tmpdir(), "scn-")), connect: app, wait: async () => {} });

test("waitFor polls until the selector shows, then later steps run", async () => {
  const r = await run({ steps: [{ waitFor: ".x", timeoutMs: 5000 }, { assert: "after", eval: "ok" }] }, appWith([{ count: 0, visible: false }, { count: 1, visible: true }]));
  assert.equal(r.exitCode, 0);
  assert.ok(r.lines.some(l => l === "PASS after"));
});

test("waitFor gone waits for the element to disappear", async () => {
  const r = await run({ steps: [{ waitFor: ".x", gone: true, timeoutMs: 5000 }, { assert: "after", eval: "ok" }] }, appWith([{ count: 1, visible: true }, { count: 0, visible: false }]));
  assert.equal(r.exitCode, 0);
});

test("waitFor that times out is a FAIL naming the selector and stops the scenario (not a crash, not a pass)", async () => {
  const r = await run({ steps: [{ waitFor: ".never", timeoutMs: 300 }, { assert: "must not run", eval: "ok" }] }, appWith([{ count: 0, visible: false }]));
  assert.equal(r.exitCode, 1);
  assert.ok(r.lines.some(l => l.startsWith("FAIL wait for .never to be visible: not met within 300ms")));
  assert.ok(!r.lines.some(l => l === "PASS must not run"));
});

test("waitUntil polls a JavaScript expression; bad wait steps are format errors", async () => {
  let n = 0;
  const app = async () => ({ async evaluate(expr) { return expr === "ready()" ? ++n >= 3 : true; }, async click() {}, async press() {}, async screenshot(p) { return p; }, errors: () => [], close() {} });
  const ok = await run({ steps: [{ waitUntil: "ready()", timeoutMs: 5000 }, { assert: "a", eval: "ok" }] }, app);
  assert.equal(ok.exitCode, 0);
  assert.equal(n, 3);
  for (const step of [{ waitFor: ".x", timeoutMs: 0 }, { waitFor: ".x", eval: "1" }, { waitUntil: "1", gone: true }, { timeoutMs: 5 }]) {
    const bad = await run({ steps: [step, { assert: "a", eval: "ok" }] }, appWith([{ count: 1, visible: true }]));
    assert.equal(bad.exitCode, 2, JSON.stringify(step));
  }
});

test("trust step leaves Restricted Mode, and a prompt left open makes the run crash instead of continue", async () => {
  const withTrust = result => async () => ({ async evaluate(expr) { return expr.includes("getWindowStack") ? result : true; }, async click() {}, async press() {}, async screenshot(p) { return p; }, errors: () => [], close() {} });
  const steps = [{ trust: true }, { assert: "a", eval: "ok" }];
  assert.equal((await run({ steps }, withTrust({ prompts: 0, leakedScopes: 0 }))).exitCode, 0);
  assert.equal((await run({ steps }, withTrust({ prompts: 1, leakedScopes: 0 }))).exitCode, 2);
  assert.equal((await run({ steps: [{ trust: false }, { assert: "a", eval: "ok" }] }, withTrust({ prompts: 0, leakedScopes: 0 }))).exitCode, 2);
});
