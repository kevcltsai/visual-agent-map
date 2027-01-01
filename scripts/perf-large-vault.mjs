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

/** About 7 KB of note, the average of the owner's vault: headings, lists, a table and links, as research writes them. */
const body = `\n\n${Array.from({ length: 6 }, (_, i) => `### Part ${i + 1}\n\n${"A sentence of ordinary length that stands in for what research writes. ".repeat(10)}\n\n- **Point**: see [a source](https://example.com/${i}) and [[LINK]]\n- Another point with \`code\` and ==a mark==\n\n| Item | Value |\n| --- | --- |\n| One | ${i} |\n| Two | ${i + 1} |\n`).join("\n")}`;

/** Maps added by writing files; one that exists is left alone. */
function seedMap(vault, topic, cards) {
  const { mapPath: path, files } = perfFixtureFiles(topic, "Agent Workspace", cards, { body });
  if (existsSync(dirname(join(vault, path)))) return false;
  // Every note gets a name and a link of its own map, as in a real vault: one name in 90 maps would make each of them a link to check.
  const own = text => text.replace(/\/Notes\/(perf-[a-z0-9-]+)\.md/g, `/Notes/${topic} $1.md`).replaceAll("[[LINK]]", `[[${topic} perf-b1]]`);
  for (const file of files) { const path = join(vault, own(file.path)); mkdirSync(dirname(path), { recursive: true }); writeFileSync(path, own(file.text)); }
  return true;
}

export function seedLargeVault(vault, maps, cards) {
  let added = 0;
  for (let number = 0; number < maps; number++) if (seedMap(vault, name(number), cards)) added++;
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

function checkVault(path) {
  const vault = resolve(path);
  if (vault === resolve(canonicalVault)) throw new Error("Refusing to measure in the owner's testing vault.");
  const marker = join(vault, ".vam-test-environment.json");
  if (!existsSync(marker) || JSON.parse(readFileSync(marker, "utf8")).kind !== "vam-disposable-test-vault") throw new Error(`${vault} is not a harness test vault.`);
  return vault;
}

export async function runLargeVault({ vault, maps = 88, cards = 100, from = 0, onResult }) {
  vault = checkVault(vault);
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

// ---- The owner's limits (2026-12-20), in ms: [longest freeze, time until the result is on screen]. `--limits=50,100,200` ----
export const limits = { hand: [50, null], click: [200, 1000], open: [500, 3000] };

// Counts the longest time the window could not react. `shown` says when the result is on screen; the freeze is watched until the
// work behind it is over too. The test window has no real screen, so a frame loop stands in for painting.
const limitProbe = `(()=>{if(window.__vamLimits)return;const s=window.__vamLimits={freeze:0,long:[]};
let last=performance.now();const beat=new MessageChannel();const tick=()=>{const now=performance.now();if(now-last>s.freeze)s.freeze=now-last;if(now-last>50)s.long.push(Math.round(now-last));last=now;setTimeout(()=>beat.port2.postMessage(0),4)};beat.port1.onmessage=tick;tick();
const p=()=>${plugin};
// The freeze so far, when the typing ends: what is drawn after the last key does not stop a key.
s.typed=()=>{s.whileTyping=Math.round(s.freeze);s.freeze=0;return true};
s.begin=()=>{s.start=last=performance.now();s.freeze=0;s.long=[];s.event=null;s.whileTyping=undefined;return true};
for(const type of ["keydown","pointerdown","pointermove","wheel","pointerup"])window.addEventListener(type,e=>{s.event??=e.timeStamp},true);
s.end=async(shown,limit=10000,quiet=600)=>{let done=null;const from=performance.now();while(done===null&&performance.now()-from<limit){await new Promise(r=>requestAnimationFrame(r));if(!window.__vamWorking&&shown())done=performance.now()}
for(let calm=performance.now();performance.now()-calm<quiet&&performance.now()-from<limit+10000;){const q=p().queue;await q;await new Promise(r=>setTimeout(r,50));if(q!==p().queue||s.long.length!==s.seen){calm=performance.now();s.seen=s.long.length}}
return{done:done===null?null:Math.round(done-(s.event??s.start)),...(s.whileTyping===undefined?{freeze:Math.round(s.freeze)}:{freeze:s.whileTyping,freezeAfter:Math.round(s.freeze)}),over50:s.long.length}}})()`;

/** Answers every model call in the page after `wait` ms: a chat turn adds ten cards, every other call gets values its schema allows. No provider is started. */
const fakeAi = `(()=>{const p=${plugin};const f=p.__fakeAi={wait:400,calls:0,chat:null};
const text="A researched sentence of ordinary length, as a model writes it. ".repeat(4);
const fill=(schema,key="")=>{if(!schema)return text;if(schema.anyOf)return fill(schema.anyOf[0],key);if(schema.enum)return schema.enum[0];const type=Array.isArray(schema.type)?schema.type[0]:schema.type;
if(type==="object")return Object.fromEntries((schema.required??Object.keys(schema.properties??{})).map(k=>[k,fill(schema.properties?.[k],k)]));
if(type==="array")return[];if(type==="boolean")return false;if(type==="number"||type==="integer")return schema.minimum??0;if(type==="null")return null;
return key==="detail"?("## Findings\\n\\n"+text+"\\n\\n").repeat(12):text};
const run=async request=>{f.calls++;const signal=request.controls?.signal;request.controls?.onRequest?.({fake:true});request.controls?.onAccepted?.();
await new Promise((done,fail)=>{setTimeout(done,f.wait);signal?.addEventListener("abort",()=>fail(new Error("stopped")),{once:true})});
if(request.schema?.properties?.figures&&request.schema.properties.cards){const ids=[...new Set([...String(request.prompt??request.input??"").matchAll(/"id":"(c\\d+)"[^{}]*"role":"(?:research|integrate)"/g)].map(m=>m[1]))];
return JSON.stringify({assumptions:[],figures:[],common:"",cards:ids.map(id=>({id,question:"What is it?",points:["One point","Another point"],needs:[],ask:"",links:[]}))})}
if(request.schema?.properties?.actions&&request.schema.properties.reply)return JSON.stringify(f.chat??{...fill(request.schema),reply:text,actions:[]});
return request.schema?JSON.stringify(fill(request.schema)):text};
const real=p.__realRuntimeFor??=p.aiRuntime.runtimeFor.bind(p.aiRuntime);
p.aiRuntime.runtimeFor=model=>{const{capabilities}=real(model);return{capabilities,run,readiness:async()=>({status:"ready"}),prewarm(){}}};
const claude=p.aiTasks.options.claudeRuntime(p.aiTasks.options.pluginDirectory());claude.prewarm=()=>{};claude.runTask=(prompt,model,effort,schema,controls)=>run({prompt,schema,controls});
p.aiReadyForModel=async()=>true})()`;

const shownView = `(${view})`;
const cardOf = id => `${shownView}.containerEl.querySelector('.vam-node[data-node-id="${id}"]')`;

/** One map of `cards` cards (`topic` is new each time): every action by key and mouse where one exists. Yields {action, kind, done, freeze}. */
async function limitsOfMap(cdp, vault, topic, cards, report, groups) {
  const does = group => !groups || groups.includes(group);
  for (const extra of ["", " other", " third"]) seedMap(vault, topic + extra, cards);
  const path = `${topics}/${topic}/Map.md`, other = `${topics}/${topic} other/Map.md`, third = `${topics}/${topic} third/Map.md`;
  for (let i = 0; i < 200 && !(await cdp.evaluate(`${JSON.stringify([path, other, third])}.every(x=>app.metadataCache.getCache(x)?.frontmatter)&&!app.metadataCache.inProgressTaskCount`)); i++) await delay(200);
  // The maps as VAM itself leaves them: the first save of hand-written files would write the generated part of every note.
  await cdp.evaluate(`(async()=>{const p=${plugin};await p.mutate(()=>p.rebuildDerivedData({roots:${JSON.stringify([path, other, third].map(x => x.replace("/Map.md", "")))}}));return true})()`);
  await delay(2500);
  const measure = async (action, kind, act, shown = "()=>true", wait = 10000) => {
    await cdp.evaluate("window.__vamError=null;window.__vamWorking=false;__vamLimits.begin()");
    try { await act(); report({ cards, action, kind, ...(await cdp.evaluate(`__vamLimits.end(${shown},${wait}).then(r=>window.__vamError?{...r,error:window.__vamError}:r)`)) }); }
    catch (error) { report({ cards, action, kind, error: String(error.message).slice(0, 160) }); }
  };
  const js = code => () => cdp.evaluate(`(()=>{window.__vamWorking=true;const p=${plugin},v=${shownView},n=id=>v.map.nodes.find(x=>x.id===id);window.__vamWork=(async()=>{${code}})();window.__vamWork.then(()=>{window.__vamWorking=false},e=>{window.__vamError=String(e.stack).slice(0,300)});return true})()`);
  const count = n => `()=>{const v=${shownView};return v&&v.map.nodes.length===${n}&&v.containerEl.querySelectorAll(".vam-node").length===${n}}`;
  const opened = target => `()=>{const v=${shownView};return v&&v.path===${JSON.stringify(target)}&&v.notes.size>=v.map.nodes.length&&v.containerEl.querySelectorAll(".vam-node").length===v.map.nodes.length}`;
  const point = async (id, fx = 0.06, fy = 0.5) => cdp.evaluate(`(()=>{const r=${cardOf(id)}.getBoundingClientRect();return{x:r.left+r.width*${fx},y:r.top+r.height*${fy}}})()`);
  const focus = async id => { await cdp.evaluate(`(()=>{const v=${shownView};v.mapCamera.focusNode(v.map.nodes.find(x=>x.id==="${id}"),false);return true})()`); await delay(500); const p = await point(id); await cdp.click(p.x, p.y); await delay(300); await cdp.evaluate(`${cardOf(id)}.focus()`); };
  const type = async text => { for (const letter of text) { await cdp.press(letter === " " ? "Space" : letter); await delay(60); } };
  // Keys that land elsewhere would be measured as typing that costs nothing: what stands in the field afterwards is compared.
  const fieldText = async selector => cdp.evaluate(`(()=>{const e=document.activeElement;return e?.matches(${JSON.stringify(selector)})?(e.value??e.innerText).replace(/\\s/g," "):null})()`);
  const typeInto = async (selector, text, times = async () => false) => {
    const before = await fieldText(selector);
    if (before === null) throw new Error(`The keyboard is not in ${selector}.`);
    let sent = "";
    do { await type(text); sent += text; } while (await times());
    const now = await fieldText(selector);
    if (!now?.replace(/ +$/, "").endsWith(sent.trimEnd())) throw new Error(`Typed "${sent.slice(0, 40)}", but the field says "${String(now).slice(-40)}".`);
  };
  const chatField = ".vam-map-chat-input";
  const openChat = async () => {
    const there = `!!${shownView}.containerEl.querySelector("${chatField}")?.offsetParent`;
    if (!(await cdp.evaluate(there))) await cdp.evaluate(`(${shownView}.toggleMapChat(),true)`);
    for (let i = 0; i < 40 && !(await cdp.evaluate(there)); i++) await delay(50);
    await cdp.evaluate(`(${shownView}.containerEl.querySelector("${chatField}")?.focus(),true)`);
  };
  const size = async () => cdp.evaluate(`${shownView}.map.nodes.length`);

  await cdp.evaluate(`(()=>{for(const l of app.workspace.getLeavesOfType("visual-agent-map-view"))l.detach();app.workspace.leftSplit.collapse();app.workspace.rightSplit.collapse();return true})()`);
  await measure("open a map", "open", js(`await p.openMapInNewTab(${JSON.stringify(path)})`), opened(path));
  await measure("open a second map", "open", js(`await p.openMapInNewTab(${JSON.stringify(other)})`), opened(other));
  await measure("go back to the first map's tab", "open", js(`app.workspace.setActiveLeaf(p.views().find(x=>x.path===${JSON.stringify(path)}).leaf)`), opened(path));
  await cdp.evaluate(`(()=>{const p=${plugin};p.views().find(x=>x.path===${JSON.stringify(other)})?.leaf.detach();return true})()`);
  await delay(500);

  if (does("mouse")) {
  const empty = await cdp.evaluate(`(()=>{const r=${shownView}.containerEl.querySelector(".vam-viewport").getBoundingClientRect();for(let y=r.bottom-30;y>r.top;y-=15)for(let x=r.left+20;x<r.right;x+=25){const e=document.elementFromPoint(x,y);if(e&&e.closest(".vam-viewport")&&!e.closest(".vam-node,button,input,textarea"))return{x,y}}})()`);
  const drag = async (from, steps = 25, dx = 6, dy = 0) => {
    const send = (kind, x, y, buttons) => cdp.send("Input.dispatchMouseEvent", { type: kind, x, y, button: "left", buttons, clickCount: 1 });
    await send("mousePressed", from.x, from.y, 1);
    for (let i = 1; i <= steps; i++) { await send("mouseMoved", from.x + dx * i, from.y + dy * i, 1); await delay(12); }
    return () => send("mouseReleased", from.x + dx * steps, from.y + dy * steps, 0);
  };
  await measure("pan", "hand", async () => (await drag(empty))());
  await measure("zoom", "hand", async () => { for (let i = 0; i < 16; i++) { await cdp.send("Input.dispatchMouseEvent", { type: "mouseWheel", x: empty.x, y: empty.y, deltaX: 0, deltaY: i < 8 ? 60 : -60, modifiers: 2 }); await delay(30); } });
  await focus("perf-b1-l2");
  const other2 = await point("perf-b1-l3");
  await measure("select a card", "click", () => cdp.click(other2.x, other2.y), `()=>${cardOf("perf-b1-l3")}.classList.contains("is-selected")`);
  let drop;
  const from = await point("perf-b1-l3", 0.5, 0.12);
  await measure("drag a card", "hand", async () => { drop = await drag(from, 25, 5, 3); });
  await measure("drop the card", "click", () => drop());
  await focus("perf-b1");
  await measure("fold a branch", "click", () => cdp.press("Space"), `()=>!${cardOf("perf-b1-l2")}`);
  await measure("unfold a branch", "click", () => cdp.press("Space"), `()=>!!${cardOf("perf-b1-l2")}`);
  }
  if (does("typing")) {
  await focus("perf-b1-l4");
  await cdp.press("F2"); await delay(300);
  for (let i = 0; i < 40 && (await fieldText(".vam-card-title-input")) === null; i++) await delay(50);
  await measure("type a card title", "hand", () => typeInto(".vam-card-title-input", "typing a title here"));
  await measure("save the title", "click", () => cdp.press("Enter"), `()=>/typing/.test(${shownView}.notes.get("perf-b1-l4").title)`);
  await openChat();
  await measure("type in the map chat", "hand", () => typeInto(chatField, "a question about the map"));
  await cdp.evaluate(`(()=>{const v=${shownView};v.mapFind.openMapSearch(null);return true})()`); await delay(300);
  await measure("type in the map search", "hand", () => typeInto(".vam-map-search input", "sentence that stands"));
  await cdp.evaluate(`(()=>{const v=${shownView};v.mapFind.closeMapSearch(false);return true})()`);
  }
  let n = await size();
  if (does("structure")) {
  await focus("perf-b1-l2");
  await measure("add a card", "click", () => cdp.press("Tab"), count(n + 1));
  await cdp.press("Escape"); await delay(600);
  await cdp.evaluate(`document.activeElement?.blur()`);
  n = await size();
  await focus("perf-b1-l5");
  await measure("delete a card", "click", () => cdp.press("Delete"), count(n - 1));
  await measure("undo the delete", "click", () => cdp.press("Mod+z"), count(n));
  await measure("redo the delete", "click", () => cdp.press("Mod+Shift+z"), count(n - 1));
  await measure("undo again", "click", () => cdp.press("Mod+z"), count(n));
  const ten = parent => `()=>window.__vamTen?.length>0&&window.__vamTen.every(id=>${shownView}.map.nodes.find(x=>x.id===id)?.parentId==="${parent}")`;
  await measure("move 10 cards to another parent", "click", js(`const ten=v.map.nodes.filter(x=>x.parentId==="perf-b1").slice(0,10);window.__vamTen=ten.map(x=>x.id);v.selection.replaceMulti(ten.map(x=>x.id));await p.mutate(()=>v.topicMove.moveBranches(ten,n("perf-b0")))`), ten("perf-b0"));
  await measure("undo the move", "click", () => cdp.press("Mod+z"), ten("perf-b1"));
  await measure("tidy the map", "click", js(`await v.layoutControls.autoLayout()`));
  await measure("delete a branch of 20", "click", js(`await p.mutate(()=>v.topicRemoval.removeInQueue(n("perf-b0"),true))`), `()=>!${cardOf("perf-b0")}`);
  await measure("undo the branch", "click", () => cdp.press("Mod+z"), count(n));
  await measure("import an outline of 30", "open", js(`await v.outlineImportRun.importOutlineIntoMap({nodes:Array.from({length:30},(_,i)=>({index:i,title:"Imported "+i,level:i?2:1,parent:i?0:null,line:i+1})),source:{file:"x.md"},shallowResearch:false},{kind:"tree"})`), count(n + 30));
  await measure("undo the import", "click", () => cdp.press("Mod+z"), count(n));
  }
  if (does("ai")) {
  // Chat and research with the fake AI: the 400 ms of every answer are taken off `done`.
  await cdp.evaluate(fakeAi);
  await cdp.evaluate(`(()=>{${plugin}.__fakeAi.chat={reply:"Ten cards.",actions:Array.from({length:10},(_,i)=>({kind:"add_child",parentId:"perf-b0",title:"Chat card "+i,summary:"From the chat."})),remaining:""};return true})()`);
  await openChat();
  await cdp.evaluate(`(()=>{const i=${shownView}.containerEl.querySelector(".vam-map-chat-input");i.value="";i.dispatchEvent(new Event("input",{bubbles:true}));i.focus();return true})()`);
  await cdp.imeCommit("在 Branch 0 底下新增十張卡片");
  await delay(4000); // Writing a message takes a few seconds; the plugin reads the other maps' cards meanwhile.
  const apply = `[...${shownView}.containerEl.querySelectorAll(".vam-map-chat button")].find(b=>b.innerText.trim()==="套用"&&b.offsetParent)`;
  await measure("chat answers with a plan", "click", () => cdp.press("Enter"), `()=>${apply}`);
  await measure("chat adds 10 cards", "click", () => cdp.evaluate(`(${apply}.click(),true)`), count(n + 10));
  const research = (name, branch) => measure(name, "hand", async () => {
    await js(`window.__vamSettled=false;void v.multiResearch.startMultiResearch({request:{requirements:"",rewrite:true},ids:["l0","l1","l2","l3","l4"].map(x=>"${branch}-"+x)}).then(o=>{window.__vamSettled=true;if(o.succeeded!==5)window.__vamError="research: "+JSON.stringify(o).slice(0,300)})`)();
    await cdp.evaluate(`${shownView}.containerEl.querySelector(".vam-map-chat-input").focus();true`);
    // The press that starts the run is a click; from here on it is typing.
    await typeInto(chatField, "typing on "); await cdp.evaluate("__vamLimits.begin()");
    let more = 60;
    if (!(await cdp.evaluate("window.__vamSettled"))) await typeInto(chatField, "typing on ", async () => --more > 0 && !(await cdp.evaluate("window.__vamSettled")));
    await cdp.evaluate("__vamLimits.typed()");
  }, "()=>window.__vamSettled", 90000);
  await research("type while 5 cards are researched", "perf-b1");
  // Two more maps in tabs: every open map takes part in what a finished card sets off.
  await js(`await p.openMapInNewTab(${JSON.stringify(other)});await p.openMapInNewTab(${JSON.stringify(third)});app.workspace.setActiveLeaf(p.views().find(x=>x.path===${JSON.stringify(path)}).leaf)`)();
  // On a big map the tabs take longer than that to open, and the last step takes the keyboard.
  for (let i = 0; i < 100 && (await cdp.evaluate("window.__vamWorking")); i++) await delay(100);
  await delay(2500);
  await research("the same with 3 maps open", "perf-b2");
  await cdp.evaluate(`(()=>{for(const v of ${plugin}.views())if(v.path!==${JSON.stringify(path)})v.leaf.detach();return true})()`);
  }

  await measure("rename the map", "open", js(`await p.mutate(()=>v.mapFile.rename("${topic} renamed"))`), `()=>/renamed/.test(${shownView}.path)`);
}

export const overLimit = row => row.error || row.done === null || row.freeze > limits[row.kind][0] || (limits[row.kind][1] !== null && row.done > limits[row.kind][1]);

export async function runLimits({ vault, sizes = [50, 100, 200], run, groups, onResult }) {
  checkVault(vault);
  const cdp = await connectCdp(vault);
  try {
    await cdp.evaluate(limitProbe);
    // Every card at once, the most work; "read" would open only the upper levels, and the cards used below are not among them.
    await cdp.evaluate(`(async()=>{const p=${plugin};p.settings.mapView="all";await p.saveSettings();return true})()`);
    for (const cards of sizes) {
      const topic = `Limits ${run} ${cards}`;
      await limitsOfMap(cdp, vault, topic, cards, onResult, groups);
      // Its maps go again: left behind, each size would be measured in a larger vault than the one before.
      await cdp.evaluate(`(async()=>{for(const l of app.workspace.getLeavesOfType("visual-agent-map-view"))l.detach();
        for(const f of app.vault.getAllFolders().filter(f=>f.name.startsWith(${JSON.stringify(topic + " ")}) || f.name===${JSON.stringify(topic)}))await app.vault.delete(f,true);
        await new Promise(r=>setTimeout(r,3000));return true})()`);
    }
    for (const error of cdp.errors()) onResult({ uncaught: error.slice(0, 300) });
    for (const line of cdp.console("error")) onResult({ console: line.text.slice(0, 300) });
  } finally { cdp.close(); }
}

/**
 * Opening Obsidian: the window is loaded again with everything in it, with VAM and without. `ready` is when VAM can be used, and
 * `freeze` the longest time the window could not react from the moment the plugins start until 10 s later.
 */
export async function runStart({ vault, times = 3, onResult }) {
  checkVault(vault);
  const cdp = await connectCdp(vault);
  const early = `(()=>{const s=window.__vamStart={long:[]};let last=performance.now();const beat=new MessageChannel();
const tick=()=>{const now=performance.now();if(now-last>50)s.long.push([Math.round(last),Math.round(now-last)]);last=now;
if(!s.layout&&window.app?.workspace?.layoutReady)s.layout=Math.round(now);const p=window.app?.plugins?.plugins?.["visual-agent-map"];
if(p&&!s.plugin){s.plugin=Math.round(now);Promise.resolve(p.ready).then(()=>{s.ready=Math.round(performance.now())})}setTimeout(()=>beat.port2.postMessage(0),2)};beat.port1.onmessage=tick;tick()})()`;
  try {
    await cdp.send("Page.enable");
    const { identifier } = await cdp.send("Page.addScriptToEvaluateOnNewDocument", { source: early });
    for (const on of [true, false]) {
      await cdp.evaluate(`app.plugins.${on ? "enable" : "disable"}PluginAndSave("visual-agent-map").then(()=>true)`);
      await delay(1500);
      for (let i = 0; i < times; i++) {
        await cdp.send("Page.reload");
        await delay(3000);
        for (let wait = 0; wait < 60 && !(await cdp.evaluate(`!!window.__vamStart?.layout&&performance.now()>window.__vamStart.layout+8000`).catch(() => false)); wait++) await delay(500);
        const { long, layout, ready } = await cdp.evaluate("window.__vamStart");
        const after = long.filter(([at, ms]) => at + ms > (layout ?? 0));
        onResult({ action: "open Obsidian", vam: on, layout, ready: ready ?? null, freeze: Math.max(0, ...long.map(x => x[1])), freezeAfterLayout: Math.max(0, ...after.map(x => x[1])), blocked: long.reduce((sum, x) => sum + x[1], 0) });
      }
    }
    await cdp.send("Page.removeScriptToEvaluateOnNewDocument", { identifier });
    await cdp.evaluate(`app.plugins.enablePluginAndSave("visual-agent-map").then(()=>true)`);
  } finally { cdp.close(); }
}

/** A day of work in `minutes`: the same actions over and over on one map, with the memory left after each round. Growth shows as a trend. */
export async function runLong({ vault, minutes, cards = 100, run, onResult }) {
  checkVault(vault);
  const cdp = await connectCdp(vault);
  const topic = `Limits ${run} long`, path = `${topics}/${topic}/Map.md`, other = `${topics}/${topic} other/Map.md`;
  try {
    for (const extra of ["", " other"]) seedMap(vault, topic + extra, cards);
    for (let i = 0; i < 200 && !(await cdp.evaluate(`${JSON.stringify([path, other])}.every(x=>app.metadataCache.getCache(x)?.frontmatter)&&!app.metadataCache.inProgressTaskCount`)); i++) await delay(200);
    await cdp.evaluate(`(async()=>{const p=${plugin};await p.mutate(()=>p.rebuildDerivedData({roots:${JSON.stringify([path, other].map(x => x.replace("/Map.md", "")))}}));return true})()`);
    await delay(2500);
    await cdp.evaluate(limitProbe);
    await cdp.evaluate(fakeAi);
    const step = async (name, code) => [name, await cdp.evaluate(`(async()=>{__vamLimits.begin();const p=${plugin},v=${shownView},n=id=>v?.map.nodes.find(x=>x.id===id);const start=performance.now();await(async()=>{${code}})();const done=Math.round(performance.now()-start);await __vamLimits.end(()=>true,10000,250);return[done,Math.round(__vamLimits.freeze)]})()`).catch(error => { throw new Error(`${name}: ${error.message}`); })];
    const isOpen = target => `for(let i=0;i<200&&!(${shownView}?.path===${JSON.stringify(target)}&&${shownView}.notes.size>=${shownView}.map.nodes.length);i++)await new Promise(r=>setTimeout(r,20))`;
    const start = Date.now();
    for (let round = 1; Date.now() - start < minutes * 60_000; round++) {
      const branch = `perf-b${round % 4}`, rows = [
        await step("open", `await p.openMapInNewTab(${JSON.stringify(path)});${isOpen(path)}`),
        await step("second map", `await p.openMapInNewTab(${JSON.stringify(other)});${isOpen(other)}`),
        await step("back", `app.workspace.setActiveLeaf(p.views().find(x=>x.path===${JSON.stringify(path)}).leaf);${isOpen(path)}`),
        await step("add", `await p.mutate(()=>v.topicCreate.addNode(n("${branch}"),"Added ${round}"))`),
        await step("undo add", "await p.mutate(()=>v.historyTravel.travel(false))"),
        await step("summary", `await p.mutate(()=>v.mapWrite.noteChange(n("${branch}-l6"),{summary:"Round ${round}"}))`),
        await step("delete", `await p.mutate(()=>v.topicRemoval.removeInQueue(n("${branch}-l3"),false))`),
        await step("undo delete", "await p.mutate(()=>v.historyTravel.travel(false))"),
        await step("fold", `for(const _ of [0,1]){await p.mutate(()=>v.mapWrite.mapChange(m=>{const x=m.nodes.find(y=>y.id==="${branch}");x.collapsed=!x.collapsed}))}`),
        await step("research 2", `await v.multiResearch.startMultiResearch({request:{requirements:"",rewrite:true},ids:["${branch}-l0","${branch}-l1"]})`),
        await step("close", `app.workspace.getLeaf("tab");for(const x of p.views())x.leaf.detach();for(const x of app.workspace.getLeavesOfType("empty").slice(1))x.detach()`)
      ];
      await cdp.send("HeapProfiler.collectGarbage");
      const [{ usedSize }, dom] = [await cdp.send("Runtime.getHeapUsage"), await cdp.send("Memory.getDOMCounters")];
      onResult({ round, minute: +((Date.now() - start) / 60_000).toFixed(1), heapMB: +(usedSize / 1e6).toFixed(1), nodes: dom.nodes, listeners: dom.jsEventListeners, ...Object.fromEntries(rows.map(([name, [done, freeze]]) => [name, `${done}/${freeze}`])) });
    }
    for (const error of cdp.errors()) onResult({ uncaught: error.slice(0, 300) });
  } finally { cdp.close(); }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const option = key => process.argv.slice(2).find(arg => arg.startsWith(`--${key}=`))?.slice(key.length + 3);
  const vault = option("vault") ?? (option("session") ? sessionVault(option("session")) : null);
  if (!vault) { process.stderr.write("Usage: node scripts/perf-large-vault.mjs --session=<name> | --vault=<path>  [--maps=88] [--cards=100] [--from=0]\n"); process.exitCode = 2; }
  else if (process.argv.includes("--start")) await runStart({ vault, onResult: row => process.stdout.write(`${JSON.stringify(row)}\n`) }); // Opening Obsidian, with VAM and without.
  else if (option("long")) await runLong({ vault, minutes: Number(option("long")), cards: Number(option("cards") ?? 100), run: option("run") ?? Date.now().toString(36), onResult: row => process.stdout.write(`${JSON.stringify(row)}\n`) }); // --long=30: the same actions for 30 minutes.
  else if (option("limits")) {
    // --limits=50,100,200 [--run=<new name>] [--only=mouse,typing,structure,ai]: every action on new maps of these sizes, against the owner's limits.
    await runLimits({ vault, sizes: option("limits").split(",").map(Number), groups: option("only")?.split(","), run: option("run") ?? Date.now().toString(36), onResult: row => process.stdout.write(`${row.action && overLimit(row) ? "OVER " : "     "}${JSON.stringify(row)}\n`) });
  }
  else {
    const print = (label, result) => process.stdout.write(`${label.padEnd(36)} ${JSON.stringify(result)}\n`);
    await runLargeVault({ vault, maps: Number(option("maps") ?? 88), cards: Number(option("cards") ?? 100), from: Number(option("from") ?? 0), onResult: print });
  }
}
