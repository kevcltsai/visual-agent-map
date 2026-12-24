#!/usr/bin/env node
// 亂玩: random real mouse and key steps in a test vault. After every step it checks that nothing changed which that step should not
// change (scripts/wander/judge.mjs). Same seed, same steps; every fault is written down with its steps, can be played again and shortened.
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { openApp } from "./wander/app.mjs";
import { describe, perform } from "./wander/moves.mjs";
import { explore, replay, shrink } from "./wander/play.mjs";
import { measureLooks, newFaults, TOUR } from "./wander/looks.mjs";
import { closeOnLinux, openOnLinux } from "./wander/linux.mjs";
import { oldMarks } from "./wander/old-marks.mjs";
import { mergeReports } from "./wander/report.mjs";
import { sessionVault } from "./test-harness.mjs";

const usage = `Usage: node scripts/wander.mjs --session=<name> [--seed=1] [--rounds=3] [--steps=45] [--time=<seconds>] [--view=levels|all] [--out=<folder>] [--keep]
         [--cards=675] a big map; [--many] each round starts 「全部研究」 for all cards that have none, then plays while it runs
       node scripts/wander.mjs --session=<name> --looks [--steps=<file with a list of steps>] [--before=<folder of the same walk on main>]
         a picture of every step, and what a program can measure on it; with --before only what main did not have
       node scripts/wander.mjs --session=<name> --replay=<found.json> [--shrink]
       node scripts/wander.mjs --old=<found.json> --main=<found.json of the same play on main>
         prints a line for the PR text for every fault main shows too; exit code 1 when one of them is new
       node scripts/wander.mjs --merge=<folder> [--expect=<number of shards>]
On a Mac open the session first: node scripts/test-harness.mjs --session=<name>. On Linux it opens and closes its own Obsidian (VAM_OBSIDIAN=<program>).
Exit code: 0 the run ended (also with faults found: they are in found-<seed>.json); 1 it could not run or, with --replay, a fault did not show again.`;

const options = Object.fromEntries(process.argv.slice(2).map(arg => arg.replace(/^--/, "").split(/=(.*)/s)).map(([key, value]) => [key, value ?? true]));

/** The commit this play runs on; none when a tracked file differs from it. */
function commitHere() {
  const git = (...args) => execFileSync("git", args, { encoding: "utf8", cwd: import.meta.dirname }).trim();
  try { return git("status", "--porcelain", "--untracked-files=no") ? undefined : git("rev-parse", "HEAD"); } catch { return undefined; }
}

async function run() {
  if (options.merge) {
    const { text, complete } = mergeReports(resolve(options.merge), Number(options.expect ?? 0));
    console.log(text);
    return complete ? 0 : 1;
  }
  if (options.old) {
    const [here, main] = [options.old, options.main].map(file => JSON.parse(readFileSync(resolve(String(file)), "utf8")));
    const { lines, fresh, refusal } = oldMarks(here, main);
    if (refusal) { console.log(`比不了：${refusal}`); return 1; }
    for (const line of lines) console.log(line);
    for (const key of fresh) console.log(`! 這次才有：${key}`);
    return fresh.length ? 1 : 0;
  }
  if (options.help || !options.session) { console.log(usage); return options.help ? 0 : 1; }
  const vault = sessionVault(options.session), out = resolve(options.out ?? join(tmpdir(), `vam-wander-${options.session}`)), own = process.platform === "linux" && !existsSync(vault);
  mkdirSync(out, { recursive: true });
  try {
    const began = Date.now();
    if (own) await openOnLinux(vault, process.env.VAM_OBSIDIAN);
    const app = await openApp(vault);
    const earlier = options.replay ? JSON.parse(readFileSync(resolve(options.replay), "utf8")) : {};
    const cards = Number(options.cards ?? earlier.cards ?? 60);
    await app.build(cards); // A fault of a big map shows again only on a big map.
    if (options.looks) return await looks(app, out);
    const ready = Date.now(), until = options.time ? ready + Number(options.time) * 1000 : Infinity;
    if (options.replay) return await again(app, resolve(options.replay), out, until);
    const seed = Number(options.seed ?? 1), rounds = Number(options.rounds ?? 3), found = new Map();
    const commit = commitHere(), limit = Number(options.steps ?? 45), view = options.view ?? "levels", many = Boolean(options.many);
    let steps = 0;
    // Written after every finding: what was found before a crash stays. "stopped" goes away only at the end of the run.
    const save = stopped => writeFileSync(join(out, `found-${seed}.json`), JSON.stringify({ commit, seed, rounds, limit, cards, view, many, steps, seconds: Math.round((Date.now() - ready) / 1000), setup: Math.round((ready - began) / 1000), ...(stopped ? { stopped } : {}), found: [...found.values()] }, null, 1));
    save({ text: "還沒跑完" });
    try { for (let round = 0; round < rounds && Date.now() < until; round++) {
      steps += await explore(app, {
        seed, round, steps: limit, view, until, many,
        onFound: async fault => {
          const known = found.get(fault.key);
          if (known) { known.times++; return; }
          const shot = `seed${seed}-${found.size + 1}.jpg`;
          found.set(fault.key, { ...fault, times: 1, shot });
          save({ text: "還沒跑完" });
          await app.shot(join(out, shot));
          console.log(`! ${fault.key}\n  ${fault.text}\n  ${fault.steps.slice(-4).map(describe).join(" → ")}`);
        }
      });
    } } catch (error) { save({ text: error.message, steps: error.steps, round: error.round }); throw error; }
    save();
    console.log(`${steps} 步，${found.size} 種可疑的地方，準備 ${Math.round((ready - began) / 1000)} 秒，玩 ${Math.round((Date.now() - ready) / 1000)} 秒：${out}`);
    return 0;
  } finally {
    if (own && !options.keep) await closeOnLinux(vault);
  }
}

/** Walks one way through the app: a picture of each step for a reader who did not make the change (steps.md), and the measured faults (looks.json). */
async function looks(app, out) {
  const steps = typeof options.steps === "string" ? JSON.parse(readFileSync(resolve(options.steps), "utf8")) : TOUR, found = new Map(), lines = [];
  await app.reset(options.view ?? "levels");
  // The Chinese font of the Linux test machine has no height in vertical text: the tabs beside a tree would look empty.
  if (process.platform === "linux") await app.evaluate(`document.head.appendChild(Object.assign(document.createElement("style"),{textContent:".vam-plain-bar button{font-family:IPAGothic}"}))`);
  let shots = 0;
  for (const step of [null, ...steps]) {
    if (step && !(await perform(app, step))) { console.log(`沒有做到：${describe(step)}`); continue; }
    const shot = `${String(++shots).padStart(2, "0")}.jpg`;
    await app.shot(join(out, shot));
    lines.push(`${shot}  ${step ? describe(step) : "打開這張圖"}`);
    for (const fault of await app.inApp(measureLooks)) {
      const key = `${fault.rule}｜${fault.kind}`, known = found.get(key);
      if (known) known.shots.push(shot); else found.set(key, { ...fault, shots: [shot] });
    }
  }
  writeFileSync(join(out, "steps.md"), `${lines.join("\n")}\n`);
  writeFileSync(join(out, "looks.json"), JSON.stringify([...found.values()], null, 1));
  const all = [...found.values()], fresh = options.before ? newFaults(JSON.parse(readFileSync(join(resolve(options.before), "looks.json"), "utf8")), all) : all;
  for (const fault of fresh) console.log(`! ${fault.rule}  ${fault.kind}  「${fault.text}」  ${fault.shots[0]}${fault.shots.length > 1 ? ` 等 ${fault.shots.length} 張` : ""}`);
  console.log(`${shots} 張圖，${all.length} 種量得到的問題${options.before ? `，其中 ${fresh.length} 種是這次才有的` : ""}：${out}`);
  return 0;
}

/** Plays every fault of a found-*.json again; with --shrink it also looks for the shortest list and writes it back. */
async function again(app, file, out, until) {
  const report = JSON.parse(readFileSync(file, "utf8"));
  let missing = 0;
  for (const [index, fault] of report.found.entries()) {
    if (Date.now() > until) { missing += report.found.length - index; console.log(`時間到，還有 ${report.found.length - index} 個沒有重播`); break; }
    const shows = steps => replay(app, steps, fault.view, fault.rule);
    if (options.shrink) fault.shortest = await shrink(fault.steps, shows, until);
    const hit = options.shrink && !fault.shortest ? null : await shows(fault.shortest ?? fault.steps);
    if (hit) await app.shot(join(out, `replay-${index + 1}.jpg`)); else missing++;
    console.log(`${hit ? "✓ 再次出現" : "× 沒有再出現"} ${fault.key}\n  ${(fault.shortest ?? fault.steps).map(describe).join(" → ")}${hit ? `\n  ${hit.map(item => item.text).join("；")}` : ""}`);
  }
  writeFileSync(file, JSON.stringify(report, null, 1));
  return missing ? 1 : 0;
}

process.exitCode = 1; // Node ends by itself when Obsidian closes while something waits for it: that is not a pass.
run().then(code => process.exit(code), error => { console.error(error.message); process.exit(1); });
