// Puts the found-*.json of several shards into one text: what was found, how often, and how to see it again.
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe } from "./moves.mjs";

export function mergeReports(folder, expected = 0) {
  const files = readdirSync(folder, { recursive: true }).map(String).filter(name => /(^|[\\/])found-\d+\.json$/.test(name)).sort();
  const reports = files.map(name => JSON.parse(readFileSync(join(folder, name), "utf8"))), faults = new Map();
  for (const report of reports) for (const fault of report.found) {
    const known = faults.get(fault.key);
    if (!known) faults.set(fault.key, { ...fault, seeds: [report.seed] });
    else {
      known.times += fault.times;
      known.seeds.push(report.seed);
      if (fault.steps.length < known.steps.length) Object.assign(known, { steps: fault.steps, seed: fault.seed, text: fault.text });
    }
  }
  const list = [...faults.values()].sort((a, b) => b.seeds.length - a.seeds.length || b.times - a.times), sum = key => reports.reduce((total, report) => total + report[key], 0);
  const lines = [`# 亂玩：${reports.length} 份，${sum("steps")} 步，${list.length} 種可疑的地方`];
  const cut = reports.filter(report => report.stopped), whole = reports.length - cut.length, complete = whole >= Math.max(expected, 1) && !cut.length;
  if (!complete) lines.push("", `**${Math.max(expected - whole, cut.length, 1)} 份沒有跑完，不算測過。**`);
  for (const report of cut) lines.push("", `種子 ${report.seed} 停在半路：${report.stopped.text}`, "", ...(report.stopped.steps ?? []).slice(-8).map((step, index) => `${index + 1}. ${describe(step)}`));
  if (reports.length) lines.push("", `種子 ${reports.map(report => report.seed).join("、")}；最慢的一份 ${Math.max(...reports.map(report => report.setup + report.seconds))} 秒（準備 ${Math.max(...reports.map(report => report.setup))} 秒）。`);
  for (const fault of list) lines.push("", `## ${fault.key}`, "", `${fault.text}。出現 ${fault.times} 次，種子 ${[...new Set(fault.seeds)].join("、")}。`, "", `重播：\`node scripts/wander.mjs --session=<測試庫名稱> --replay=found-${fault.seed}.json --shrink\``, "", ...fault.steps.slice(-8).map((step, index) => `${index + 1}. ${describe(step)}`));
  return { text: lines.join("\n"), complete, faults: list };
}
