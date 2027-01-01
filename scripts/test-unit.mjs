// Runs the unit layer: tests/run.cjs --layer=unit as parallel shards, plus one `node --test` process for the standalone test files (in CI two on each runner: the long files and the others), all at the same time.
// A passing part prints one summary line, a failing part its whole output (VAM_TEST_VERBOSE=1: every part whole), so logs do not interleave; the failed parts are listed at the end. VAM_TEST_SHARDS sets the shard count (default 4).
// scripts/check-test-wiring.mjs reads `nodeTestFiles` and `parts`, so a test file under tests/ must be listed here (or be run by run.cjs, or by test-integration.mjs).
import { readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { recordDevEvent } from "./dev-metrics.mjs";

const root = fileURLToPath(new URL("..", import.meta.url));
const shards = Math.max(1, Number(process.env.VAM_TEST_SHARDS) || 4);
// Files run by `node --test`; `*` in the file name is a glob (expanded below, since no shell runs it).
export const nodeTestFiles = [
  "tests/compliance-gates.mjs",
  "tests/css-support.mjs",
  "tests/commit-msg.mjs",
  "tests/host-paths.mjs",
  "tests/prompt-budget.mjs",
  "tests/html-parity.mjs",
  "tests/screen-marks.mjs",
  "tests/quiet-limits.mjs",
  "tests/quiet-stops.mjs",
  "tests/doubling-patterns.mjs",
  "tests/changelog-section.mjs",
  "tests/public-copy.mjs",
  "tests/run-scenario.mjs",
  "tests/provider-replay.mjs",
  "tests/book-harness.mjs",
  "tests/perf-baseline.mjs",
  "tests/chat-timeline.mjs",
  "tests/i18n-set.mjs",
  "tests/test-cleanup.mjs",
  "tests/test-guard.mjs",
  "tests/prompt-snapshots.cjs",
  "tests/card-status-consistent.cjs",
  "tests/replay.cjs",
  "tests/step-runner.cjs",
  "tests/steps-*.cjs",
  "tests/codex-parallel-runtime.cjs",
  "tests/prompt-monitor-timing.cjs",
];
export const parts = [
  ...Array.from({ length: shards }, (_, i) => ({ name: `run.cjs shard ${i + 1}/${shards}`, args: ["tests/run.cjs", "--layer=unit", `--shard=${i + 1}/${shards}`] })),
  { name: "node --test files", args: ["--test", ...nodeTestFiles] },
];

// Replaces a glob word such as tests/steps-*.cjs with the sorted matching files; a glob that matches nothing is an error, as a typo must not drop tests.
const expand = word => {
  if (!word.includes("*")) return [word];
  const slash = word.lastIndexOf("/");
  const dir = word.slice(0, slash);
  const pattern = new RegExp(`^${word.slice(slash + 1).replace(/[.+^${}()|[\]\\]/g, "\\$&").replace(/\*/g, "[^/]*")}$`);
  const found = readdirSync(`${root}${dir}`).filter(name => pattern.test(name)).sort().map(name => `${dir}/${name}`);
  if (!found.length) throw new Error(`test-unit: ${word} matches no file`);
  return found;
};
export const runnable = list => list.map(part => (part.args[0] === "--test" ? { ...part, args: ["--test", ...part.args.slice(1).flatMap(expand)] } : part));

async function main() {
  const { enterHeavy, refuseLocalFullRun } = await import("./heavy-lock.mjs");
  refuseLocalFullRun("npm run test:unit", { selected: !!process.env.VAM_AFFECTED_TESTS });
  const { guardRun } = await import("./test-guard.mjs");
  guardRun({ limitMs: 0 });
  await enterHeavy("npm run test:unit");
  guardRun();
  (await import("./build-bundle.mjs")).buildBundle();
  // Imported here so that importing this file (the wiring check does) does not load the runner.
  const { runParts, shardParts, parseShard } = await import("./test-integration.mjs");
  const started = performance.now();
  const failed = await runParts(shardParts(runnable(parts), parseShard(), { splitNodeTest: true }), "unit");
  recordDevEvent("test-unit", performance.now() - started, failed.length ? "error" : "ok", { failed });
  if (failed.length) {
    process.stdout.write(`\ntest:unit FAILED in: ${failed.join(", ")}\n`);
    process.exitCode = 1; // not process.exit(1): on a pipe it can cut off the part output still being written
    return;
  }
  process.stdout.write("\ntest:unit: every part passed.\n");
}
if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) await main();
