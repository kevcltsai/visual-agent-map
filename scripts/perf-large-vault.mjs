// Large-vault check: everyday actions in a vault of about 9,000 cards, timed in a harness-launched test Obsidian over CDP.
//   node scripts/perf-large-vault.mjs --session=<name> | --vault=<path>  [--maps=88] [--cards=100]
// The vault must be harness-owned, running and trusted, as for perf-baseline.mjs. The first run adds the maps (it never overwrites
// one); each run works on maps of its own number, taken from `--from` (default 0) and the seven after it: use a new one each time.
// Per action: `done` (ms until VAM has nothing left to write), `freeze` (the longest time the window could not react) and the
// notes read. Numbers that grow with --maps show work on the whole vault; tests/steps-vault-scale.cjs guards the read counts.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { setTimeout as delay } from "node:timers/promises";
import { connectCdp } from "./obsidian-cdp.mjs";
import { perfFixtureFiles } from "./perf-baseline.mjs";
import { canonicalVault, sessionVault } from "./test-harness.mjs";

const topics = "Agent Workspace/Topics";
const name = number => `Large Vault ${number}`;
const mapPath = number => `${topics}/${name(number)}/Map.md`;

export function seedLargeVault(vault, maps, cards) {
  let added = 0;
  for (let number = 0; number < maps; number++) {
    const { files } = perfFixtureFiles(name(number), "Agent Workspace", cards);
    if (existsSync(dirname(join(vault, files[0].path)))) continue;
    for (const file of files) { mkdirSync(dirname(join(vault, file.path)), { recursive: true }); writeFileSync(join(vault, file.path), file.text); }
    added++;
  }
  return added;
}

const plugin = `app.plugins.plugins["visual-agent-map"]`;
const view = `app.workspace.getLeavesOfType("visual-agent-map-view").map(l=>l.view).find(v=>v.containerEl.isShown()&&v.map)`;
const probe = `(()=>{if(window.__vamLarge)return;const s=window.__vamLarge={on:false,freeze:0,reads:0};
let last=performance.now();setInterval(()=>{const now=performance.now();if(s.on)s.freeze=Math.max(s.freeze,now-last);last=now},5);
for(const key of ["read","cachedRead","process"]){const real=app.vault[key];app.vault[key]=function(...args){if(s.on)s.reads++;return real.apply(this,args)}}
s.run=async action=>{s.freeze=s.reads=0;s.on=true;const start=performance.now();await action();let end=performance.now(),reads=-1;
for(let i=0;i<40;i++){const queue=${plugin}.queue;await queue;if(queue!==${plugin}.queue||reads!==s.reads){end=performance.now();reads=s.reads}else if(performance.now()-end>1500)break;await new Promise(r=>setTimeout(r,100))}
s.on=false;return{done:Math.round(end-start),freeze:Math.round(s.freeze),reads:s.reads}}})()`;

/** Each action as code in the page: v is the open map's view, p the plugin, n(id) a card of it. */
const actions = first => [
  ["add a card", `await p.mutate(()=>v.topicCreate.addNode(n("perf-b1")))`],
  ["edit a summary", `await p.mutate(async()=>{await v.mapWrite.noteChange(n("perf-b1-l6"),{summary:"Changed"})})`],
  ["move a card", `await p.mutate(()=>v.mapWrite.mapChange(m=>{m.nodes.find(x=>x.id==="perf-b1-l5").x+=30}))`],
  ["remove a card", `await p.mutate(()=>v.topicRemoval.removeInQueue(n("perf-b1-l3"),false))`],
  ["undo", `await v.historyTravel.travel(false)`],
  ["rename the map", `await p.mutate(()=>v.mapFile.rename("${name(first)} renamed"))`],
  ["rename a card's note in Obsidian", `const f=app.vault.getAbstractFileByPath(n("perf-b1-l2").path);await app.fileManager.renameFile(f,f.path.replace(/\\.md$/," renamed.md"))`],
  ["edit a map file outside VAM", `const f=app.vault.getAbstractFileByPath("${mapPath(first + 1)}");await app.vault.process(f,s=>s.replace(/"x": ?(-?\\d+)/,(m,x)=>m.replace(x,String(+x+7))))`],
  ["rename a topic folder in Obsidian", `await app.fileManager.renameFile(app.vault.getAbstractFileByPath("${dirname(mapPath(first + 2))}"),"${dirname(mapPath(first + 2))} renamed")`],
  ["delete a map file outside VAM", `await app.vault.trash(app.vault.getAbstractFileByPath("${mapPath(first + 3)}"),false)`],
  ["duplicate a map", `await p.mutate(async()=>{await p.repo.duplicateMap("${mapPath(first + 4)}","${name(first + 4)} copy")})`],
  ["reload the plugin", `await app.plugins.disablePlugin("visual-agent-map");await app.plugins.enablePlugin("visual-agent-map");await p().ready;await p().orphansAdopted`]
];

export async function runLargeVault({ vault, maps = 88, cards = 100, from = 0, onResult }) {
  vault = resolve(vault);
  if (vault === resolve(canonicalVault)) throw new Error("Refusing to measure in the owner's testing vault.");
  const marker = join(vault, ".vam-test-environment.json");
  if (!existsSync(marker) || JSON.parse(readFileSync(marker, "utf8")).kind !== "vam-disposable-test-vault") throw new Error(`${vault} is not a harness test vault.`);
  if (from + 5 > maps) throw new Error("--from is past the last map.");
  const added = seedLargeVault(vault, maps, cards);
  const cdp = await connectCdp(vault);
  try {
    // Obsidian takes new files in on its own; wait until it has indexed them all.
    for (let i = 0; i < 120 && !(await cdp.evaluate(`!!app.metadataCache.getCache(${JSON.stringify(mapPath(maps - 1))})?.frontmatter`)); i++) await delay(500);
    if (added) await delay(8000);
    await cdp.evaluate(probe);
    await cdp.evaluate(`app.vault.setConfig("alwaysUpdateLinks",true)`);
    await cdp.evaluate(`${plugin}.openMapInNewTab(${JSON.stringify(mapPath(from))}).then(()=>true)`);
    for (let i = 0; i < 100 && !(await cdp.evaluate(`(${view})?.path===${JSON.stringify(mapPath(from))}&&(${view}).notes.size>=${cards}`)); i++) await delay(100);
    onResult("notes", { notes: await cdp.evaluate("app.vault.getMarkdownFiles().length") });
    for (const [label, code] of actions(from)) {
      const scope = label === "reload the plugin" ? `const p=()=>${plugin};` : `const p=${plugin},v=${view},n=id=>v.map.nodes.find(x=>x.id===id);`;
      onResult(label, await cdp.evaluate(`window.__vamLarge.run(async()=>{${scope}${code}})`).catch(error => ({ error: error.message.slice(0, 200) })));
    }
  } finally { cdp.close(); }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const option = key => process.argv.slice(2).find(arg => arg.startsWith(`--${key}=`))?.slice(key.length + 3);
  const vault = option("vault") ?? (option("session") ? sessionVault(option("session")) : null);
  if (!vault) { process.stderr.write("Usage: node scripts/perf-large-vault.mjs --session=<name> | --vault=<path>  [--maps=88] [--cards=100] [--from=0]\n"); process.exitCode = 2; }
  else {
    const print = (label, result) => process.stdout.write(`${label.padEnd(36)} ${JSON.stringify(result)}\n`);
    await runLargeVault({ vault, maps: Number(option("maps") ?? 88), cards: Number(option("cards") ?? 100), from: Number(option("from") ?? 0), onResult: print });
  }
}
