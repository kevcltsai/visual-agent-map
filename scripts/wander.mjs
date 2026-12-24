#!/usr/bin/env node
// 亂玩: random real mouse and key steps in a test vault. After every step it checks that nothing changed which that step should not
// change (scripts/wander/judge.mjs). Same seed, same steps; every fault is written down with its steps, can be played again and shortened.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { openApp } from "./wander/app.mjs";
import { describe } from "./wander/moves.mjs";
import { explore, replay, shrink } from "./wander/play.mjs";
import { closeOnLinux, openOnLinux } from "./wander/linux.mjs";
import { mergeReports } from "./wander/report.mjs";
import { sessionVault } from "./test-harness.mjs";

const usage = `Usage: node scripts/wander.mjs --session=<name> [--seed=1] [--rounds=3] [--steps=45] [--time=<seconds>] [--view=levels|all] [--out=<folder>] [--keep]
         [--cards=675] a big map; [--many] each round starts 「全部研究」 for all cards that have none, then plays while it runs
       node scripts/wander.mjs --session=<name> --replay=<found.json> [--shrink]
       node scripts/wander.mjs --merge=<folder> [--expect=<number of shards>]
On a Mac open the session first: node scripts/test-harness.mjs --session=<name>. On Linux it opens and closes its own Obsidian (VAM_OBSIDIAN=<program>).
Exit code: 0 the run ended (also with faults found: they are in found-<seed>.json); 1 it could not run or, with --replay, a fault did not show again.`;

const options = Object.fromEntries(process.argv.slice(2).map(arg => arg.replace(/^--/, "").split(/=(.*)/s)).map(([key, value]) => [key, value ?? true]));

async function run() {
  if (options.merge) {
    const { text, complete } = mergeReports(resolve(options.merge), Number(options.expect ?? 0));
    console.log(text);
    return complete ? 0 : 1;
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
    const ready = Date.now(), until = options.time ? ready + Number(options.time) * 1000 : Infinity;
    if (options.replay) return await again(app, resolve(options.replay), out, until);
    const seed = Number(options.seed ?? 1), rounds = Number(options.rounds ?? 3), found = new Map();
    let steps = 0;
    // Written after every finding: what was found before a crash stays. "stopped" goes away only at the end of the run.
    const save = stopped => writeFileSync(join(out, `found-${seed}.json`), JSON.stringify({ seed, rounds, cards, steps, seconds: Math.round((Date.now() - ready) / 1000), setup: Math.round((ready - began) / 1000), ...(stopped ? { stopped } : {}), found: [...found.values()] }, null, 1));
    save({ text: "還沒跑完" });
    try { for (let round = 0; round < rounds && Date.now() < until; round++) {
      steps += await explore(app, {
        seed, round, steps: Number(options.steps ?? 45), view: options.view ?? "levels", until, many: Boolean(options.many),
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
