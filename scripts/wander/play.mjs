// Plays steps and checks each one; plays them again; finds the shortest list that still shows a fault.
import { setTimeout as delay } from "node:timers/promises";
import { changed } from "./app.mjs";
import { judge, same, stalled } from "./judge.mjs";
import { choose, describe, perform, random, targetsOf } from "./moves.mjs";
import { longestStall, readScreen } from "./page.mjs";

/** Does one step and checks it. Null when what it names is not on the screen. */
async function play(app, step, before) {
  const errors = app.errors().length;
  // Obsidian's settings open in a window of their own. While it is the active one, every menu and dialog opens there, out of sight.
  if (before.screen.other) {
    await app.inApp(() => window.app.setting?.close?.());
    before = { ...before, screen: { ...(await app.inApp(readScreen)), home: before.screen.home } };
  }
  await app.inApp(longestStall);
  if (!(await perform(app, step))) return null;
  // A save can come a moment after the press: wait until two copies are the same.
  let files = app.files();
  for (let i = 0; i < 6; i++) {
    await delay(180);
    const later = app.files(), settled = !changed(files, later).length;
    files = later;
    if (settled) break;
  }
  const screen = await app.inApp(readScreen);
  // The card being read when a tool on the map's own cards began: 逐層看 has to come back to it.
  if (screen.tool) screen.home = before.screen.tool ? before.screen.home : before.screen.read;
  const running = Object.values(before.files).some(text => /^status: running$/m.test(text));
  const names = running ? [] : changed(before.files, files).map(([path, parts]) => `${path.split("/").pop()} ${parts.slice(0, 3).join(",")}`);
  const found = [...judge(step, before.screen, screen, names, app.errors().slice(errors)), ...stalled(await app.inApp(longestStall))];
  if (step.kind === "button" && screen.modal && (before.screen.did === step.text || !same(before.screen, screen))) screen.did = step.text;
  return { screen, files, found };
}

/** Waits for the cards AI is on. 0 when all ended (done, failed or stopped); how many still say "running" when none ended for a minute. */
export async function neverDone(app, wait = 2000, patience = 30) {
  const running = () => Object.entries(app.files()).filter(([path, text]) => path.endsWith(".md") && /^status: running$/m.test(text)).map(([path]) => path).join();
  let last = running();
  for (let still = 0, none = 0; still < patience; ) {
    await delay(wait);
    const now = running();
    // Between two cards of a batch nothing may run for a moment.
    if (!now && ++none === 3) return 0;
    if (now) none = 0;
    still = now === last ? still + 1 : 0;
    last = now;
  }
  return last ? last.split(",").length : 0;
}

const start = async (app, view) => { await app.reset(view); return { screen: await app.inApp(readScreen), files: app.files() }; };

/** One round of new random steps. `onFound` gets each kind of fault once, with the steps that led to it. */
export async function explore(app, { seed, round, steps, view, until, many, onFound }) {
  const next = random(seed * 1000 + round), played = [];
  let now = await start(app, view), last;
  for (let i = 0; i < steps && Date.now() < until; i++) {
    const step = many && !played.length ? { kind: "many" } : choose(next, now.screen, await targetsOf(app), last);
    // A step that stops Obsidian is a finding too: its steps go with the error.
    const result = await play(app, step, now).catch(error => { throw Object.assign(error, { steps: [...played, step], round }); });
    if (!result && step.kind === "many") throw Object.assign(new Error("「全部研究」開不起來"), { steps: [step], round });
    if (!result) continue;
    played.push(step);
    for (const { rule, text } of result.found) {
      const what = ["button", "menu", "key"].includes(step.kind) ? step : { ...step, text: "" };
      await onFound({ key: `${rule}｜${now.screen.face ?? now.screen.leaf}｜${describe(what)}`, rule, text, seed, round, view, steps: [...played] });
    }
    now = result;
    last = step;
  }
  const waiting = many ? await neverDone(app) : 0;
  if (waiting) await onFound({ key: "研究沒做完", rule: "研究沒做完", text: `${waiting} 張一直停在研究中`, seed, round, view, steps: [...played] });
  return played.length;
}

/** Plays the steps from the start; the result of the first one that breaks `rule`, or null. */
export async function replay(app, steps, view, rule) {
  let now = await start(app, view);
  for (const step of steps) {
    const result = await play(app, step, now);
    if (!result) continue;
    const hit = result.found.filter(item => item.rule === rule);
    if (hit.length) return hit;
    now = result;
  }
  return null;
}

/** The shortest list that still shows it: first only the last few steps, then one step left out at a time. `shows(steps)` plays a list. */
export async function shrink(steps, shows, until = Infinity) {
  let best = null;
  for (const size of [1, 2, 3, 5, 8, 14, 25, steps.length]) {
    if (Date.now() > until) break;
    if (size > steps.length) continue;
    if (await shows(steps.slice(-size))) { best = steps.slice(-size); break; }
  }
  for (let i = (best?.length ?? 0) - 2; i >= 0 && Date.now() < until; i--) {
    const shorter = best.filter((_, index) => index !== i);
    if (await shows(shorter)) best = shorter;
  }
  return best;
}
