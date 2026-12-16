#!/usr/bin/env node
// Development tool, not product code: before/after baseline for the prompts of three features, judged by program only.
//
//   node tests/tools/prompt-eval/run.cjs plan                                     calls each family would make (0 calls)
//   node tests/tools/prompt-eval/run.cjs run --family=merge|outline|map-chat --out=<dir outside the repo> --slug=<name>
//        [--runs=2] [--max-calls=N] [--jobs=4] [--case=M01,M02]
//   node tests/tools/prompt-eval/run.cjs reeval --family=merge|outline --out=<dir> --slug=<name>        judge stored replies again, 0 calls
//   node tests/tools/prompt-eval/run.cjs compare --family=... --out=<dir> --a=<baseline slug> --b=<candidate slug>
//
// Rules (decisions A3, B1): haiku only; every call is counted against --max-calls (the run refuses before the first call when the plan
// is over it) and nothing is retried; a failed call stays failed and is reported. There is no total score: each check reports how many
// runs passed. The baseline (first measured values) fixes the gates: a check that passed in every run of the baseline must pass in
// every run of the candidate. Thresholds only tighten: a slug that already has results is never overwritten by `run`; `reeval` rejudges stored replies with corrected check code (0 calls) and is the only way a gate set changes, so say why in the PR when it does.
// Raw replies and results go to --out, which must be outside the repository (they may hold case text).
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const { spawnSync } = require("node:child_process");
const { Budget, callClaude, pool } = require("./claude.cjs");

const REPO = path.resolve(__dirname, "../../..");
const arg = (name, fallback) => (process.argv.find(a => a.startsWith(`--${name}=`)) || "").slice(name.length + 3) || fallback;
const command = process.argv[2];
const hash = value => crypto.createHash("sha256").update(typeof value === "string" ? value : JSON.stringify(value)).digest("hex").slice(0, 16);

/** The map-chat cases that touch the rules F2 / F7 / F8 change (reply wording, tree building, conditional blocks). 46 cases + 4 migrated = 50. */
const MAP_CHAT_SET = ["B1", "B2", "B3", "B4", "B5", "B6", "B7", "B8", "B9", "U1", "U2", "U3", "U4", "Q1", "Q2", "Q3", "Q4", "M1", "M2", "M3", "C1", "C2", "C3", "K1", "K2", "K3", "G1", "G2", "A1", "A2", "A3", "L1", "L2", "L3", "N5", "N7", "N22", "N22c", "E2", "S7b", "N16", "R-B358", "R-D474", "R-E62", "R-I451", "D1", "D2", "D11", "D12", "D13"];

function assertOutsideRepo(dir) {
  const resolved = path.resolve(dir);
  if (resolved === REPO || resolved.startsWith(REPO + path.sep)) throw new Error("--out must be outside this repository");
  return resolved;
}

const families = {
  merge: () => require("./merge.cjs"),
  outline: () => require("./outline.cjs")
};
const ids = () => (arg("case") ? arg("case").split(",") : null);
function selected(family) {
  const want = ids();
  if (family === "map-chat") return (want || MAP_CHAT_SET).slice();
  return families[family]().CASES.filter(c => !want || want.includes(c.id)).map(c => c.id);
}
const gitInfo = () => { const git = a => spawnSync("git", a, { cwd: REPO, encoding: "utf8" }).stdout.trim(); return { gitSha: git(["rev-parse", "--short", "HEAD"]), gitDirty: git(["status", "--porcelain"]).split("\n").filter(Boolean).length, claudeVersion: spawnSync("claude", ["--version"], { encoding: "utf8" }).stdout.trim() }; };

/** One merge or outline case, one call. Returns the stored result row. */
async function runOne(family, kase, budget) {
  const mod = families[family]();
  const built = await mod.build(kase);
  const head = { id: kase.id, caseHash: hash({ ...kase, injection: String(kase.injection || "") }), promptHash: hash(built.prompt), promptChars: built.prompt.length };
  const reply = await callClaude(budget, built.prompt, { schema: built.schema || null });
  if (!reply.raw) return { ...head, status: "infra_error", error: reply.error, ms: reply.ms, checks: [] };
  const parsed = mod.parse(kase, reply.raw);
  const tokens = { inputTokens: reply.inputTokens, outputTokens: reply.outputTokens, ms: reply.ms };
  if (parsed.error) return { ...head, ...tokens, status: "parse_error", raw: reply.raw, checks: [{ id: "parses", desc: "the product parser accepts the reply", ok: false, note: parsed.error }] };
  return { ...head, ...tokens, status: "ok", raw: reply.raw, checks: [{ id: "parses", desc: "the product parser accepts the reply", ok: true }, ...mod.evaluate(kase, parsed.result)] };
}

/** Per case and check: passes out of the replies received. A reply that failed to parse counts failed on every check; an infra error is not a reply. */
function summarize(results) {
  const byCase = new Map();
  for (const r of results) { if (!byCase.has(r.id)) byCase.set(r.id, []); byCase.get(r.id).push(r); }
  const rows = [];
  for (const [id, runs] of byCase) {
    const received = runs.filter(r => r.raw);
    const checkIds = [...new Map(runs.flatMap(r => r.checks).map(c => [c.id, c])).values()];
    for (const c of checkIds) {
      const passes = received.filter(r => r.checks.find(x => x.id === c.id)?.ok).length;
      rows.push({ caseId: id, checkId: c.id, desc: c.desc, diag: !!c.diag, passes, total: received.length, notes: [...new Set(received.map(r => r.checks.find(x => x.id === c.id)).filter(x => x && !x.ok && x.note).map(x => x.note))].slice(0, 2) });
    }
    if (!received.length) rows.push({ caseId: id, checkId: "(no reply)", desc: "no reply received", diag: false, passes: 0, total: runs.length, notes: runs.map(r => r.error).filter(Boolean).slice(0, 1) });
  }
  return rows;
}
const gatesOf = (rows, runs = 1) => rows.filter(r => !r.diag && r.total >= runs && r.passes === r.total).map(r => `${r.caseId}::${r.checkId}`);

function report(family, slug, model, runs, results, budget) {
  const rows = summarize(results);
  const real = rows.filter(r => !r.diag), diag = rows.filter(r => r.diag);
  const stable = real.filter(r => r.total && r.passes === r.total), dead = real.filter(r => r.total && r.passes === 0), flaky = real.filter(r => r.total && r.passes > 0 && r.passes < r.total);
  const infra = results.filter(r => r.status === "infra_error").length;
  const L = [`# 基準：${family} ${slug}`, "", `模型 ${model}，每題 ${runs} 次，沒有總分。呼叫 ${budget.used} 次（失敗 ${budget.failed}），牆鐘合計 ${(budget.ms / 60000).toFixed(1)} 分鐘（呼叫時間加總，非並行後）。`, "",
    `檢查 ${real.length} 條（案例×檢查）：每次都過 ${stable.length}（成為門檻）、每次都沒過 ${dead.length}、不穩 ${flaky.length}；診斷 ${diag.length} 條另列。基礎設施失敗 ${infra} 次（不算回覆）。`, ""];
  const show = (title, list) => { L.push(`## ${title}`, ""); if (!list.length) L.push("無。", ""); for (const r of list) L.push(`- ${r.caseId} ${r.checkId}：${r.passes}/${r.total} ${r.desc}${r.notes.length ? `（${r.notes.join("；")}）` : ""}`); if (list.length) L.push(""); };
  show("每次都沒過（現況缺陷，值得修）", dead);
  show("不穩（flaky：只標示，不當門檻）", flaky);
  L.push("## 診斷（不計入通過）", ""); for (const r of diag.filter(x => x.passes < x.total)) L.push(`- ${r.caseId} ${r.checkId}：${r.passes}/${r.total} ${r.desc}${r.notes.length ? `（${r.notes.join("；")}）` : ""}`); L.push("");
  return L.join("\n") + "\n";
}

async function run() {
  const family = arg("family");
  if (!["merge", "outline", "map-chat"].includes(family)) throw new Error("--family=merge|outline|map-chat");
  const out = assertOutsideRepo(arg("out", "")), slug = arg("slug", "");
  if (!arg("out") || !slug) throw new Error("--out and --slug are required");
  const runs = Number(arg("runs", "2")), maxCalls = Number(arg("max-calls", "0")), jobs = Number(arg("jobs", "4")), model = "haiku";
  if (![runs, maxCalls, jobs].every(n => Number.isInteger(n) && n >= 0) || runs < 1 || jobs < 1) throw new Error("--runs, --max-calls and --jobs must be whole numbers (runs and jobs at least 1)");
  const caseIds = selected(family);
  const planned = caseIds.length * runs;
  if (!maxCalls || planned > maxCalls) throw new Error(`plan is ${caseIds.length} cases x ${runs} runs = ${planned} calls; --max-calls=${maxCalls || "(missing)"} does not cover it. Nothing was sent.`);
  const dir = path.join(out, slug);
  if (fs.existsSync(path.join(dir, `${family}-results.json`))) throw new Error(`${slug} already has ${family} results; use a new slug. Nothing was sent.`);
  fs.mkdirSync(dir, { recursive: true });
  console.log(`${family}: ${caseIds.length} cases x ${runs} runs = ${planned} ${model} calls (limit ${maxCalls})`);
  let results, budget = new Budget(maxCalls);
  if (family === "map-chat") {
    const r = spawnSync("node", [path.join(REPO, "tests/tools/map-chat-eval.cjs"), "run", `--out=${out}`, `--slug=${slug}`, `--model=${model}`, `--runs=${runs}`, `--case=${caseIds.join(",")}`, `--jobs=${jobs}`], { stdio: "inherit" });
    if (r.status !== 0) throw new Error(`map-chat-eval exited ${r.status}`);
    const data = JSON.parse(fs.readFileSync(path.join(dir, "results.json"), "utf8"));
    results = data.results.map(x => ({ ...x, status: x.status }));
    budget.used = results.filter(x => x.status !== "refused").length; budget.failed = results.filter(x => x.status === "infra_error").length; budget.ms = results.reduce((n, x) => n + (x.ms || 0), 0);
  } else {
    const mod = families[family]();
    const work = caseIds.flatMap(id => Array.from({ length: runs }, (_, i) => ({ kase: mod.CASES.find(c => c.id === id), n: i + 1 })));
    let done = 0;
    results = await pool(work, jobs, async ({ kase, n }) => { const r = await runOne(family, kase, budget); process.stdout.write(`\r${++done}/${work.length}`); return { run: n, ...r }; });
    console.log("");
  }
  fs.writeFileSync(path.join(dir, `${family}-results.json`), JSON.stringify({ family, slug, model, runs, at: new Date().toISOString(), meta: gitInfo(), calls: budget.used, failedCalls: budget.failed, callMs: budget.ms, results }, null, 1));
  fs.writeFileSync(path.join(dir, `${family}-report.md`), report(family, slug, model, runs, results, budget));
  fs.writeFileSync(path.join(dir, `${family}-gates.json`), JSON.stringify({ family, slug, runs, gates: gatesOf(summarize(results), runs) }, null, 1));
  console.log(`calls ${budget.used} (failed ${budget.failed}); wrote ${path.join(dir, `${family}-report.md`)}`);
}

/** Judges the stored replies again with the current checks. 0 calls: used after a check itself was corrected, so the baseline and the candidate are judged by the same code. */
function reeval() {
  const family = arg("family"), out = assertOutsideRepo(arg("out", "")), slug = arg("slug");
  if (!families[family]) throw new Error("--family=merge|outline (map-chat checks run inside map-chat-eval)");
  const file = path.join(out, slug, `${family}-results.json`);
  const data = JSON.parse(fs.readFileSync(file, "utf8"));
  const mod = families[family]();
  data.results = data.results.map(r => {
    if (!r.raw) return r;
    const kase = mod.CASES.find(c => c.id === r.id);
    const parsed = mod.parse(kase, r.raw);
    const checks = parsed.error ? [{ id: "parses", desc: "the product parser accepts the reply", ok: false, note: parsed.error }] : [{ id: "parses", desc: "the product parser accepts the reply", ok: true }, ...mod.evaluate(kase, parsed.result)];
    return { ...r, status: parsed.error ? "parse_error" : "ok", checks };
  });
  data.rejudgedAt = new Date().toISOString();
  fs.writeFileSync(file, JSON.stringify(data, null, 1));
  const budget = Object.assign(new Budget(0), { used: data.calls, failed: data.failedCalls, ms: data.callMs });
  fs.writeFileSync(path.join(out, slug, `${family}-report.md`), report(family, slug, data.model, data.runs, data.results, budget));
  fs.writeFileSync(path.join(out, slug, `${family}-gates.json`), JSON.stringify({ family, slug, runs: data.runs, gates: gatesOf(summarize(data.results), data.runs) }, null, 1));
  console.log(`rejudged ${data.results.length} stored replies, 0 calls`);
}

function compare() {
  const family = arg("family"), out = assertOutsideRepo(arg("out", "")), [A, B] = [arg("a"), arg("b")];
  const read = (slug, file) => JSON.parse(fs.readFileSync(path.join(out, slug, file), "utf8"));
  const gateFile = read(A, `${family}-gates.json`);
  const gates = new Set(gateFile.gates);
  const a = summarize(read(A, `${family}-results.json`).results), b = summarize(read(B, `${family}-results.json`).results);
  const key = r => `${r.caseId}::${r.checkId}`;
  const bMap = new Map(b.map(r => [key(r), r])), aMap = new Map(a.map(r => [key(r), r]));
  const regress = [...gates].filter(g => { const r = bMap.get(g); return !r || r.passes < r.total || r.total < gateFile.runs; });
  const changed = a.filter(r => bMap.has(key(r)) && bMap.get(key(r)).passes !== r.passes).map(r => `- ${r.caseId} ${r.checkId}：${r.passes}/${r.total} → ${bMap.get(key(r)).passes}/${bMap.get(key(r)).total}${gates.has(key(r)) ? "（門檻）" : ""}`);
  const L = [`# 比較 ${family} ${A} → ${B}`, "", `門檻 ${gates.size} 條（基準每次都過的檢查）。候選沒守住：${regress.length} 條。只報次數，不說「顯著」。`, "", "## 沒守住的門檻", ""];
  if (!regress.length) L.push("沒有看到退步。", ""); for (const g of regress) { const r = bMap.get(g); L.push(`- ${g.replace("::", " ")}：${r ? `${r.passes}/${r.total}${r.total < gateFile.runs ? "（回覆不足，無法比較）" : ""}` : "沒有結果"}${r?.notes?.length ? `（${r.notes.join("；")}）` : ""}`); }
  L.push("", "## 次數有變的檢查（原始次數）", "", ...(changed.length ? changed : ["沒有。"]), "");
  console.log(L.join("\n"));
}

function plan() {
  const runs = Number(arg("runs", "2"));
  let total = 0;
  for (const f of ["map-chat", "merge", "outline"]) { const n = selected(f).length * runs; total += n; console.log(`${f}: ${selected(f).length} cases x ${runs} = ${n} haiku calls per round`); }
  console.log(`one round: ${total}; baseline + candidate: ${total * 2}. Parse-only work (F5) makes 0 calls.`);
}

if (require.main === module) {
  const go = { run, compare, plan, reeval }[command];
  if (!go) { console.error("usage: run.cjs plan|run|compare (see the header)"); process.exit(2); }
  Promise.resolve().then(go).catch(e => { console.error(e.message); process.exit(2); });
}
module.exports = { summarize, gatesOf, report, MAP_CHAT_SET };
