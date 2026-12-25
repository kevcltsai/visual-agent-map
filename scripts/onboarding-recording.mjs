// The beginner example, recorded once from a real AI run: stand-in CLI, usage so far, replay, export. Nothing here calls an AI.
//   node scripts/onboarding-recording.mjs standin <folder>                      a fake `claude` that answers the two recorded steps (all its texts start with 替身)
//   node scripts/onboarding-recording.mjs status <recording>                    calls and tokens so far
//   node scripts/onboarding-recording.mjs replay <recording> --vault=<vault>    the test vault answers from the recording from now on (0 tokens)
//   node scripts/onboarding-recording.mjs export --vault=<vault> --id=<id> --sentence=<first sentence> --slot=<part to replace> --out=<file.json>
//        writes the map and its notes, texts as they are (the shipped example takes id, parentId, title and summary of each card), only without the dated update log; lists problems first and then writes nothing
//
// STEPS ON THE MAC (bash, from this checkout; never the owner's vault; only the topic, runs and token limit below, whatever else is said in the thread)
// Needs this commit pushed with a green CI run (otherwise the harness runs near-full tests on the Mac first).
//   Q='為什麼切洋蔥會流眼淚，怎麼切才不會'; S="我想搞懂$Q，幫我拆成一棵知識樹，10 張卡以內"
//   H='node scripts/test-harness.mjs'; R='node scripts/onboarding-recording.mjs'; T=/private/tmp/vam-onion    # T is outside every repository
//   export_example() { $R export --vault="$1" --id=onion-tears --sentence="$S" --slot="$Q" --out="$2"; }
//   first_map() { node scripts/run-scenario.mjs scripts/scenarios/onboarding-record-map.json --vault="$1"; }
//   research() { node scripts/obsidian-cdp.mjs --vault="$1" eval "window.__card=$(node -p 'JSON.stringify(process.argv[1])' "$2")" && node scripts/run-scenario.mjs scripts/scenarios/onboarding-record-research.json --vault="$1"; }
// A. Rehearsal, 0 tokens. Do not go on until every line passes.
//   1. $R standin $T/standin
//   2. PATH="$T/standin:$PATH" $H --session=onion-dry --live=sonnet --rehearsal --record=$T/dry          (the only `claude` it can reach is the stand-in)
//   3. V=/private/tmp/vam-e2e-onion-dry; grep -c "$T/standin/claude" $V/.obsidian/vam-provider-guard/claude    must print 1; 0 = stop
//   4. first_map $V; research $V '替身：怎麼切'; $R status $T/dry        4 calls, 4800 tokens (the 4th asks for charts, after the note is saved)
//   5. Replay: $H --session=onion-dry --stop --keep; $H --session=onion-again; $R replay $T/dry --vault=/private/tmp/vam-e2e-onion-again
//      then step 4 on that vault: the same cards and the same note
//   6. export_example $V $T/dry.json      it must refuse ("替身"): the stand-in texts can never become the example
//   7. $H --session=onion-dry --stop; $H --session=onion-again --stop
// B. The real run: one topic, one run, at most 200000 tokens. Nobody presses anything else in this window.
//   1. $H --session=onion --live=sonnet --sheet=<vam-ai-team>/decisions/<name>.md --record=$T/real --token-limit=200000; V=/private/tmp/vam-e2e-onion
//   2. first_map $V; $R status $T/real; look at the map. A wrong map (not one main card, no branch about how to cut) = stop and ask.
//   3. Pick ONE card under the "how to cut" branch: research $V '<its title>'; $R status $T/real
//   4. $H --session=onion --stop --keep (the export below reads the vault). Do not try again:
//      - over 100000 tokens in total: this recording is final, no second run, whatever it looks like;
//      - the brake or an unreadable use stopped it: report it; do not raise the limit or start a new folder (a new folder counts from 0);
//      - under 100000 and really unusable: ask the owner first; a second run uses the SAME folder, so both count against the 200000,
//        and a NEW session name (a stopped test vault cannot be opened again: the first scenario removed its map).
//   5. Keep $T/real (it is not in any repository). Replay it as in A5 in a new session: same cards, same note.
//   6. export_example $V $T/onion.json; fix nothing by hand; bring the file and the list below back.
// C. Check by hand before it goes into the product
//   - Every card reads right and the parents make sense; how many cards there are (the example window was designed for about 10).
//   - Open every source link the export prints. The page must open and say what the note says. A quick research reads search results only, not pages.
//   - "Chill it first": keep it only if an opened source says so. Cards made by the first sentence have no source at all.
//   - No promise that you will not cry: the sources allow "比較不會" at most. A card that promises more is not published; ask the owner
//     (the texts are not rewritten by hand, that would no longer be a recording).
//   - No names, accounts, local paths, brands or health advice.
import { chmodSync, copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { homedir } from "node:os";
import { basename, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { compileFunction } from "node:vm";
import { build } from "esbuild";
import YAML from "yaml";
import { writeReplayScript } from "./provider-guard.mjs";
import { DEFAULT_TOKEN_LIMIT, outputRecords, readCalls, tally } from "./provider-record.mjs";

const root = fileURLToPath(new URL("..", import.meta.url));
const configFolder = ".ob" + "sidian";
/** Above this a recording is not made a second time (the owner's rule for this example). */
const NO_SECOND_RUN = 100_000;

// ---- Recorded calls as entries of scripts/provider-replay.mjs ----
const literal = text => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
export function replayEntry(call) {
  const records = outputRecords(call.stdout);
  const result = records.filter(record => record.type === "result").at(-1);
  const failed = call.exit !== 0;
  return {
    match: `^${literal(call.args.join(" "))}\n`, // the same call: same model, effort, reply format and tools
    events: records.filter(record => !(record.type === "system" && record.subtype === "init") && (failed || record !== result)),
    ...(result?.result ? { text: result.result } : {}),
    ...(result?.structured_output !== undefined ? { structured: result.structured_output } : {}),
    ...(result?.usage ? { usage: result.usage } : {}),
    ...(result?.errors?.length ? { errors: result.errors } : {}),
    ...(failed ? { exit: call.exit || 1, stderr: call.stderr || (result?.errors ?? []).join("\n") } : {})
  };
}
export const replayScript = calls => ({ claude: calls.filter(call => call.state === "done").map(replayEntry) });

export function installStandin(folder) {
  mkdirSync(folder, { recursive: true });
  copyFileSync(join(root, "scripts/provider-replay.mjs"), join(folder, "replay.mjs"));
  copyFileSync(join(root, "scripts/scenarios/onboarding-standin.json"), join(folder, "replay.json"));
  writeFileSync(join(folder, "replay-used.json"), "{}");
  const quote = value => `'${value.replaceAll("'", "'\\''")}'`;
  const file = join(folder, "claude");
  writeFileSync(file, `#!/bin/sh\nexec ${quote(process.execPath)} ${quote(join(folder, "replay.mjs"))} claude "$@"\n`);
  chmodSync(file, 0o755);
  return file;
}

// ---- The finished map as example data ----
// Read with the product's own repository, so a section or trust rule that changes there changes here too. The stub stands in for the few
// Obsidian names those files import.
async function product() {
  const stub = {
    name: "obsidian-stub",
    setup(plan) {
      plan.onResolve({ filter: /^obsidian$/ }, () => ({ path: "obsidian", namespace: "stub" }));
      plan.onLoad({ filter: /.*/, namespace: "stub" }, () => ({ contents: `const any = class {}; class TAbstractFile {} class TFile extends TAbstractFile { constructor(path) { super(); this.path = path; this.name = path.split("/").at(-1); this.basename = this.name.replace(/\\.[^.]*$/, ""); this.extension = "md"; } }
module.exports = { TAbstractFile, TFile, TFolder: class extends TAbstractFile {}, App: any, Notice: any, Component: any, Modal: any, Platform: {}, normalizePath: value => value, parseYaml: text => globalThis.__vamYaml.parse(text), stringifyYaml: value => globalThis.__vamYaml.stringify(value) };` }));
    }
  };
  const entry = `export { Repository, DEFAULT_SETTINGS, isPlaceholder } from "./repository.ts"; export { trustLevel } from "./core/card-trust.ts"; export { splitOpenItems } from "./core/repository-note-body.ts"; export { withoutLogSections } from "./core/steps/task/merge-check.ts"; export { TFile } from "obsidian";`;
  const out = await build({ stdin: { contents: entry, resolveDir: root, loader: "ts" }, bundle: true, write: false, format: "cjs", platform: "node", loader: { ".md": "text", ".txt": "text" }, plugins: [stub], logLevel: "error" });
  globalThis.__vamYaml = YAML;
  const module = { exports: {} };
  compileFunction(out.outputFiles[0].text, ["module", "exports", "require", "window"])(module, module.exports, createRequire(import.meta.url), globalThis);
  return module.exports;
}

function mapsOf(vault, folder = "") {
  return readdirSync(join(vault, folder), { withFileTypes: true }).flatMap(entry => {
    const path = folder ? `${folder}/${entry.name}` : entry.name;
    if (entry.isDirectory()) return entry.name.startsWith(".") ? [] : mapsOf(vault, path);
    return entry.name === "Map.md" ? [path] : [];
  });
}

export async function readExample({ vault, mapPath, id, sentence, slot }) {
  if (!existsSync(join(vault, ".vam-test-environment.json"))) throw new Error(`${vault} is not a harness test vault; only an isolated test vault is exported.`);
  const { Repository, DEFAULT_SETTINGS, TFile, isPlaceholder, trustLevel, splitOpenItems, withoutLogSections } = await product();
  const has = path => existsSync(join(vault, path));
  const read = async file => readFileSync(join(vault, file.path), "utf8");
  const app = { vault: { configDir: configFolder, getAbstractFileByPath: path => (has(path) ? new TFile(path) : null), read, cachedRead: read, adapter: {} }, metadataCache: { getFileCache: () => null } };
  const repo = new Repository(app, { ...DEFAULT_SETTINGS, language: "zh-TW" });
  const drawn = [];
  for (const path of mapPath ? [mapPath] : mapsOf(vault)) { const map = await repo.readMap(path); if (map.nodes.length) drawn.push({ path, map }); }
  if (drawn.length !== 1) throw new Error(`expected one map with cards, found ${drawn.length}: ${drawn.map(item => item.path).join(", ")}. Name it with --map=<path in the vault>.`);
  const { map } = drawn[0];
  // Main card first, then branch by branch: the reader takes the first card as the main one. Cards no main card reaches come last.
  const seen = new Set(), order = [];
  const visit = node => { if (seen.has(node.id)) return; seen.add(node.id); order.push(node); map.nodes.filter(child => child.parentId === node.id).forEach(visit); };
  map.nodes.filter(node => node.parentId === null).forEach(visit);
  map.nodes.forEach(visit);
  const short = new Map(order.map((node, index) => [node.id, `c${index + 1}`]));
  const text = value => (isPlaceholder(value) ? "" : value.trim());
  const cards = [];
  for (const node of order) {
    const note = await repo.readNote(node.path, map);
    const researched = note.status === "completed" && note.researchMode === "research" && !note.researchOutline;
    cards.push({
      id: short.get(node.id),
      parentId: node.parentId === null ? null : (short.get(node.parentId) ?? node.parentId),
      title: note.title.trim(),
      summary: text(note.summary),
      note: text(note.preview) || text(note.summary),
      ...(researched ? { trust: trustLevel(note), fullNote: text(withoutLogSections(splitOpenItems(note.detail).text)) } : {})
    });
  }
  return { id, language: "zh-TW", testData: false, firstSentence: sentence, slot, cards };
}

const urlsOf = text => [...new Set([...text.matchAll(/https?:\/\/[^\s)>\]"]+/g)].map(match => match[0]))];
// `problems` stop the export; `notes` are for the person who checks it.
export function checkExample(example, { vault = "", home = homedir() } = {}) {
  const problems = [], notes = [], ids = new Map(example.cards.map(card => [card.id, card]));
  if (!example.id || !example.firstSentence || !example.slot) problems.push("id, first sentence and slot must all be given");
  if (!example.firstSentence?.includes(example.slot)) problems.push("the first sentence does not hold the slot");
  if (ids.size !== example.cards.length) problems.push("two cards share an id");
  const roots = example.cards.filter(card => card.parentId === null);
  if (roots.length !== 1) problems.push(`expected one main card, found ${roots.length}: ${roots.map(card => card.title).join(", ")}`);
  else if (example.cards[0] !== roots[0]) problems.push("the main card is not the first one");
  const secrets = [["a local path", /(?:^|[^\w/.-])(?:~|\/(?:Users|home|private|tmp|var|Volumes))\/|\b[A-Za-z]:\\|\b(?:file|app|obsidian|vscode):\/\//], ["an e-mail address", /[\w.+-]+@[\w-]+\.[a-z]{2,}/i], ["a credential", /\bsk-[\w-]{16,}|\bBearer\s+\S{8,}/i], ["a VAM or vault name", /vam-e2e|visual-agent-map|Agent Workspace/i], ["stand-in text", /替身/], ["a money amount", /US\$|\bUSD\b|美元|美金|\$\s?\d/]];
  const names = [home, vault, basename(vault)].filter(name => name && name.length > 3);
  for (const card of example.cards) {
    const where = `${card.id}「${card.title}」`;
    if (card.parentId !== null && !ids.has(card.parentId)) problems.push(`${where}: its parent ${card.parentId} is not in the map`);
    for (let at = card, steps = 0; at && at.parentId !== null; at = ids.get(at.parentId)) if (++steps > example.cards.length) { problems.push(`${where}: its parents go in a circle`); break; }
    for (const field of ["title", "summary", "note", ...("fullNote" in card ? ["fullNote"] : [])]) {
      const value = card[field];
      if (!value?.trim()) { problems.push(`${where}: ${field} is empty`); continue; }
      const plain = value.replace(/https?:\/\/\S+/g, ""); // a web address may hold /home/ or $5
      for (const [what, pattern] of secrets) { const hit = pattern.exec(plain); if (hit) problems.push(`${where}: ${field} holds ${what}: ${hit[0].trim()}`); }
      for (const name of names) if (value.includes(name)) problems.push(`${where}: ${field} holds the name of this machine or test vault: ${name}`);
      for (const [link] of value.matchAll(/!?\[\[[^\]\n]*\]\]/g)) notes.push(`${where}: ${field} has an internal ${link.startsWith("!") ? "embed (the example window drops it)" : "link (the example window shows its words)"}: ${link}`);
      for (const [picture] of value.matchAll(/!\[[^\]\n]*\]\([^)\n]*\)|<img\b[^>]*>/g)) notes.push(`${where}: ${field} has a picture (the example window drops it): ${picture}`);
      if (value.includes("<!--")) notes.push(`${where}: ${field} has a hidden comment`);
    }
    if (card.trust === 1) notes.push(`${where}: researched, but VAM gives it trust 1 (a quick research, edited after the research, or no source found)`);
    if ("fullNote" in card && !urlsOf(card.fullNote).length) notes.push(`${where}: the full note has no source link`);
  }
  if (!example.cards.some(card => card.fullNote)) notes.push("no card has a full note: was the quick research saved?");
  const same = example.cards.filter(card => card.note === card.summary).length;
  if (same) notes.push(`${same} card(s) have no text beyond the summary, so note repeats it`);
  notes.push(`${example.cards.length} cards; the example window was designed for about 10`);
  return { problems, notes, sources: urlsOf(example.cards.map(card => Object.values(card).join("\n")).join("\n")) };
}

async function main([command, target, ...rest]) {
  const say = line => process.stdout.write(`${line}\n`);
  const options = Object.fromEntries([target, ...rest].filter(arg => arg?.startsWith("--")).map(arg => { const at = arg.indexOf("="); if (at < 0) throw new Error(`${arg} needs a value`); return [arg.slice(2, at), arg.slice(at + 1)]; }));
  const needs = (...names) => names.forEach(name => { if (!options[name]) throw new Error(`${command} needs --${name}=...`); });
  if (command === "standin" && target) return say(installStandin(resolve(target)));
  if (command === "status" && target) {
    const calls = readCalls(target), { sent, spent, unknown } = tally(calls);
    for (const call of calls) say(`call ${call.number}: ${call.state}${call.state === "done" ? `, exit ${call.exit}, ${Math.round(call.ms / 1000)} s, ${call.tokens ? `${call.tokens.total} tokens (new input ${call.tokens.input}, cache read ${call.tokens.cacheRead}, cache write ${call.tokens.cacheWrite}, output ${call.tokens.output})` : "token use UNREADABLE"}` : ""}`);
    say(`${sent} call(s) sent, ${spent} tokens${unknown.length ? ` plus UNKNOWN use of call ${unknown.join(", ")}: stop here` : ""}.${spent > NO_SECOND_RUN ? ` Over ${NO_SECOND_RUN}: no second recording.` : ""} Default limit ${DEFAULT_TOKEN_LIMIT}.`);
    return;
  }
  if (command === "replay" && target) {
    needs("vault");
    const script = replayScript(readCalls(target));
    if (!script.claude.length) throw new Error(`${target} holds no finished call.`);
    writeReplayScript(resolve(options.vault), script);
    return say(`${script.claude.length} recorded call(s) now answer ${options.vault}, each once, in order.`);
  }
  if (command === "export") {
    needs("vault", "id", "sentence", "slot", "out");
    const vault = resolve(options.vault), example = await readExample({ vault, mapPath: options.map, id: options.id, sentence: options.sentence, slot: options.slot });
    const { problems, notes, sources } = checkExample(example, { vault });
    for (const line of problems) say(`PROBLEM ${line}`);
    for (const line of notes) say(`NOTE ${line}`);
    for (const line of sources) say(`OPEN AND CHECK ${line}`);
    if (problems.length) { say("Nothing written."); process.exitCode = 1; return; }
    writeFileSync(options.out, `${JSON.stringify(example, null, 2)}\n`);
    return say(`Written: ${options.out}`);
  }
  throw new Error("Usage: node scripts/onboarding-recording.mjs standin <folder> | status <recording> | replay <recording> --vault=<vault> | export --vault= --id= --sentence= --slot= --out= [--map=] (steps at the top of the file)");
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await main(process.argv.slice(2)).catch(error => { process.stderr.write(`${error.message}\n`); process.exitCode = 1; });
