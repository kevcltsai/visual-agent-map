// Usage budget check for AI instructions (no model call, no quota): fails when a change makes a prompt clearly longer or makes a flow
// ask the AI more times. Compares against scripts/prompt-budget.json, which holds two things:
//   1. the size of every prompt as the AI really receives it (the rendered prompt snapshots under tests/snapshots/prompts), in estimated tokens;
//   2. the call-count numbers (calls per researched card, per book chapter, chat and translation limits).
// A deliberate increase is allowed: run `node scripts/check-prompt-budget.mjs --update`, commit the new json, and say in the PR why the
// usage grows. The reviewer sees the json diff. Shrinking never fails (the json is not required to follow; --update tightens it).
// Usage: node scripts/check-prompt-budget.mjs [--update]
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { build } from "esbuild";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const SNAPSHOT_DIR = path.join(root, "tests", "snapshots", "prompts");
export const BUDGET_FILE = path.join(root, "scripts", "prompt-budget.json");
/** One prompt may grow by this share and this many estimated tokens before it is flagged (both must be exceeded). */
export const PROMPT_GROWTH_RATIO = 0.1;
export const PROMPT_GROWTH_MIN_TOKENS = 150;
/** All prompts together may grow by this share. */
export const TOTAL_GROWTH_RATIO = 0.03;

/** Rough token count without a tokenizer: about 4 characters of Latin text, and about 1 token per CJK character. */
export function estimateTokens(text) {
  let latin = 0;
  let wide = 0;
  for (const ch of text) (ch.codePointAt(0) > 0x2e80 ? wide++ : latin++);
  return Math.ceil(latin / 4 + wide);
}

/** The estimated tokens of every rendered prompt snapshot (.txt) and response schema (.schema.json), by file name. */
export function measurePrompts(dir = SNAPSHOT_DIR) {
  const sizes = {};
  for (const name of readdirSync(dir).sort()) {
    if (name.endsWith(".txt") || name.endsWith(".schema.json")) sizes[name] = estimateTokens(readFileSync(path.join(dir, name), "utf8"));
  }
  return sizes;
}

const CALL_ENTRY = `
import { researchCardCalls, researchBatchCalls } from ${JSON.stringify(path.join(root, "core/research-calls.ts"))};
import { bookChapterCalls, bookWholeCalls, bookBaseCalls, bookEstimatedCalls } from ${JSON.stringify(path.join(root, "core/book-pipeline/estimate.ts"))};
import * as chain from ${JSON.stringify(path.join(root, "core/map-chat-chain.ts"))};
import * as context from ${JSON.stringify(path.join(root, "core/map-chat-context.ts"))};
import * as translate from ${JSON.stringify(path.join(root, "experiences/sharing/share-translate-plan.ts"))};
const numbers = (mod) => Object.fromEntries(Object.entries(mod).filter(([k, v]) => typeof v === "number" && !/_MS$|SECONDS|CONCURRENCY|CACHE_MAPS|RATIO/.test(k)).sort(([a], [b]) => (a < b ? -1 : 1)));
export default () => ({
  researchCardCallsFull: researchCardCalls(),
  researchCardCallsBrief: researchCardCalls({ depth: "fast" }),
  researchCardCallsNoWeb: researchCardCalls({ web: false }),
  researchBatchCalls10: researchBatchCalls([10]),
  researchBatchCalls45: researchBatchCalls([45]),
  bookChapterCalls: bookChapterCalls(),
  bookWholeCalls14: bookWholeCalls(14),
  bookBaseCalls14: bookBaseCalls(14),
  bookEstimatedCalls14: bookEstimatedCalls(14),
  mapChatChain: numbers(chain),
  mapChatContext: numbers(context),
  shareTranslate: numbers(translate)
});
`;

/** The call-count numbers, computed by bundling the pure core modules that define them (no model, no Obsidian). */
export async function measureCalls() {
  const out = await build({ stdin: { contents: CALL_ENTRY, resolveDir: root, loader: "ts" }, bundle: true, write: false, format: "esm", platform: "node", loader: { ".md": "text" }, logLevel: "silent", external: ["obsidian"] });
  const dir = mkdtempSync(path.join(tmpdir(), "vam-budget-"));
  try {
    const file = path.join(dir, "calls.mjs");
    writeFileSync(file, out.outputFiles[0].text);
    // eslint-disable-next-line no-unsanitized/method -- the file was just written by this script into its own temp directory
    return JSON.parse(JSON.stringify((await import(pathToFileURL(file).href)).default()));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

const flatten = (value, prefix = "") =>
  Object.entries(value).flatMap(([k, v]) => (v !== null && typeof v === "object" ? flatten(v, `${prefix}${k}.`) : [[`${prefix}${k}`, v]]));

/** Problems found when `now` is compared with the committed `baseline`; empty when usage did not grow. */
export function compareBudget(baseline, now) {
  const problems = [];
  const before = baseline.prompts ?? {};
  let totalBefore = 0;
  let totalKept = 0;
  for (const [name, tokens] of Object.entries(now.prompts)) {
    const old = before[name];
    if (old === undefined) continue; // a new prompt only counts in the total
    if (tokens - old > PROMPT_GROWTH_MIN_TOKENS && tokens > old * (1 + PROMPT_GROWTH_RATIO)) {
      problems.push(`prompt ${name}: about ${old} -> ${tokens} tokens (+${tokens - old}, +${Math.round(((tokens - old) / old) * 100)}%). Every run of this step pays this extra.`);
    }
  }
  // Prompts that exist in both: their sum. A new prompt is a new feature, not growth of an old one.
  for (const [name, old] of Object.entries(before)) if (name in now.prompts) { totalBefore += old; totalKept += now.prompts[name]; }
  if (totalBefore && totalKept > totalBefore * (1 + TOTAL_GROWTH_RATIO)) {
    problems.push(`all prompts together: about ${totalBefore} -> ${totalKept} tokens (+${Math.round(((totalKept - totalBefore) / totalBefore) * 100)}%), more than ${TOTAL_GROWTH_RATIO * 100}%.`);
  }
  const callsBefore = new Map(flatten(baseline.calls ?? {}));
  for (const [key, value] of flatten(now.calls)) {
    const old = callsBefore.get(key);
    if (old === undefined) problems.push(`calls ${key}: new number ${value} (not in the budget file).`);
    else if (value > old) problems.push(`calls ${key}: ${old} -> ${value}. The flow asks the AI more times or allows a longer run.`);
  }
  return problems;
}

export async function measureAll() {
  return { prompts: measurePrompts(), calls: await measureCalls() };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const now = await measureAll();
  if (process.argv.includes("--update")) {
    writeFileSync(BUDGET_FILE, `${JSON.stringify({ note: "Usage budget. Written by scripts/check-prompt-budget.mjs --update; tokens are estimates (see estimateTokens).", ...now }, null, 2)}\n`);
    process.stdout.write(`prompt budget: wrote ${Object.keys(now.prompts).length} prompts and the call numbers to scripts/prompt-budget.json\n`);
  } else {
    const problems = compareBudget(JSON.parse(readFileSync(BUDGET_FILE, "utf8")), now);
    if (problems.length) {
      process.stderr.write(`Usage budget: this change may make VAM use more of the user's AI quota.\n${problems.map((p) => `  - ${p}`).join("\n")}\nIf the growth is intended: run \`node scripts/check-prompt-budget.mjs --update\`, commit scripts/prompt-budget.json, and say in the PR why usage grows and by how much.\n`);
      process.exit(1);
    }
    process.stdout.write(`prompt budget: ${Object.keys(now.prompts).length} prompts and the call numbers are within budget.\n`);
  }
}
