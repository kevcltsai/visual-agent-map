// Read-only checks before a plugin reload. Installing only replaces the plugin files and reloads the plugin, so the one thing the owner
// can lose is what lives in memory: the owner's vault waits while the plugin in the running Obsidian has AI work or a write in progress
// (owner 2026-11-27 「只要我的 obsidian 不是正在執行 AI任務的話 隨時可以裝」), while a chat plan waits for the owner's Apply (a reload expires it;
// it happened on 2026-12-23), and while words are typed into a VAM view or a window is open (a reload drops them). The owner merely using
// Obsidian does not hold an install, nor does undo (owner 2026-12-25 「硬要拖到三次對話才會做」: the install is not made to wait for more than
// would be lost): the maps that could still undo are copied first and named afterwards (ownerUndoExpression).
// waitOwnerIdle (--wait-idle) re-checks every minute for up to an hour instead of refusing at once.
// recordBusyReasons reads the chat records instead and guards only the reload of test sessions.
import { spawnSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { basename, dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { harnessConfigDir } from "./create-onboarding-test-vault.mjs";
import { instancePattern } from "./keep-background.mjs";
import { connectCdp } from "./obsidian-cdp.mjs";

// A turn or call that started but has not ended counts as running this long (a chain waits up to 30 minutes for research);
// older unfinished ones are left behind by a crash and must not block for ever.
export const OWNER_RUNNING_WINDOW_MS = 60 * 60 * 1000;
// A plan left unapplied for longer than this was abandoned (the map was closed).
export const OWNER_PENDING_PLAN_WINDOW_MS = 24 * 60 * 60 * 1000;
const SKIP = new Set([harnessConfigDir, ".vam-app", ".trash", ".git", "node_modules"]);

export const taiwanTime = ms => `${new Date(ms + 8 * 3600 * 1000).toISOString().slice(0, 16).replace("T", " ")} 台灣時間`;

function recordDirectories(folder, found = []) {
  for (const entry of readdirSync(folder, { withFileTypes: true })) {
    if (!entry.isDirectory() || SKIP.has(entry.name)) continue;
    const path = join(folder, entry.name);
    if (entry.name === "records" && folder.endsWith(`${"/"}Chats`)) found.push(path);
    else recordDirectories(path, found);
  }
  return found;
}

function parseLines(path) {
  return readFileSync(path, "utf8").split("\n").filter(line => line.trim()).map((line, index) => {
    try { return JSON.parse(line); } catch { throw new Error(`line ${index + 1} is not JSON`); }
  });
}

const time = value => { const ms = typeof value === "string" ? Date.parse(value) : NaN; return Number.isFinite(ms) ? ms : null; };

// `exchangesOptional`: no ai-exchanges.json means no call was logged (the log is off by default), instead of an unknown state.
// Returns the reasons the records of a test session show unfinished work; an empty list means it may be reloaded.
export function recordBusyReasons(vault, { now = Date.now(), exchangesOptional = false } = {}) {
  const reasons = [];
  const running = now - OWNER_RUNNING_WINDOW_MS;
  let directories;
  try { directories = recordDirectories(vault); } catch (error) { return [`無法讀取 vault（${error.message}），判斷不出狀態`]; }
  for (const directory of directories) {
    const map = relative(vault, join(directory, "../.."));
    let files;
    try { files = readdirSync(directory).filter(name => name.endsWith(".jsonl")).sort(); } catch (error) { reasons.push(`${map}：讀不到對話紀錄資料夾（${error.message}）`); continue; }
    if (!files.length) continue;
    const newest = files[files.length - 1];
    // The newest conversation decides plan and chain state; any conversation written in the window can hold a running turn.
    const recent = files.filter(name => { try { return name === newest || statSync(join(directory, name)).mtimeMs >= running; } catch { return true; } });
    for (const name of recent) {
      let lines;
      try { lines = parseLines(join(directory, name)); } catch (error) { reasons.push(`${map}：對話紀錄 ${name} 格式不對（${error.message}），判斷不出狀態`); continue; }
      for (const line of lines) if (line?.type === "turn_start") {
        const at = time(line.at);
        if (at === null) reasons.push(`${map}：對話紀錄 ${name} 有一輪 turn_start 沒有可讀的時間，判斷不出狀態`);
      }
      const lastIndex = predicate => { for (let i = lines.length - 1; i >= 0; i--) if (predicate(lines[i])) return i; return -1; };
      const chainEnd = lastIndex(line => line?.type === "event" && line.kind === "chain_end");
      const turnEnd = lastIndex(line => line?.type === "turn_end");
      const lastTurnStart = lastIndex(line => line?.type === "turn_start");
      if (lastTurnStart > turnEnd && (time(lines[lastTurnStart].at) ?? now) >= running)
        reasons.push(`${map}：第 ${lines[lastTurnStart].turn} 輪（${taiwanTime(time(lines[lastTurnStart].at) ?? now)} 開始）還沒結束`);
      if (name !== newest) continue;
      if (turnEnd >= 0 && lines[turnEnd].status === "plan" && chainEnd < turnEnd && lastIndex(line => line?.type === "plan") < turnEnd
        && (time(lines[turnEnd].at) ?? now) >= now - OWNER_PENDING_PLAN_WINDOW_MS)
        reasons.push(`${map}：最後一輪（第 ${lines[turnEnd].turn} 輪）有待套用的計畫，還沒套用或取消`);
      // A turn the user typed after an automatic round ends that continuation even when an older build wrote no chain_end.
      const lastStart = lastIndex(line => line?.type === "turn_start");
      const autoStart = lastStart >= 0 && lines[lastStart].auto === true ? lastStart : -1;
      if (autoStart >= 0 && chainEnd < autoStart)
        reasons.push(`${map}：自動接續還在跑（第 ${lines[autoStart].round ?? "?"} 輪開始後沒有 chain_end）`);
    }
  }
  const exchanges = join(vault, harnessConfigDir, "plugins/visual-agent-map/ai-exchanges.json");
  if (exchangesOptional && !existsSync(exchanges)) return reasons;
  try {
    const list = JSON.parse(readFileSync(exchanges, "utf8"));
    if (!Array.isArray(list)) throw new Error("not a list");
    for (const entry of list) {
      const at = Math.max(...[entry?.startedAt, entry?.sentAt, entry?.completedAt].map(time).filter(value => value !== null));
      if (!Number.isFinite(at)) throw new Error("an entry has no readable time");
      if (time(entry.completedAt) === null && at >= running) reasons.push(`ai-exchanges.json：${taiwanTime(at)} 開始的 AI 呼叫還沒結束`);
    }
  } catch (error) {
    reasons.push(`讀不到或看不懂 ${existsSync(exchanges) ? "ai-exchanges.json" : "ai-exchanges.json（檔案不存在）"}（${error.message}），判斷不出狀態`);
  }
  return reasons;
}

// Runs inside Obsidian: the names of the plugin's job lists that hold running work. Each list empties itself when its job ends, except
// expansionBatches, which keeps finished batches for their result. `activeTasks` holds every AI call; the others also cover the gaps between
// the calls of one job (a book, a batch, a chat continuation: its phase `plan` waits for the owner and is not running work). A list an older
// installed build does not have counts as empty.
export const runningWorkExpression = `(()=>{const p=app.plugins.plugins["visual-agent-map"];if(!p)return [];if(!p.activeTasks)return ["unknown"];
const lists={activeTasks:p.activeTasks,running:p.running,chartJobs:p.chartJobs,quickExpandPending:p.quickExpandPending,bookPipelineDrives:p.bookPipelineRuns?.drives,bookPipelineNotes:p.bookPipelineRuns?.notesJobs,bookNotesApply:p.bookNotesApply?.jobs,bookRefind:p.bookRefindSlot?.jobs,livingRuns:p.livingNodes?.runs,livingBackground:p.livingNodes?.background,annotations:p.markdownAnnotations?.runs};
const busy=Object.keys(lists).filter(name=>lists[name]?.size>0);
if([...(p.expansionBatches?.values()??[])].some(batch=>batch.status==="running"))busy.push("expansionBatches");
const views=app.workspace.getLeavesOfType("visual-agent-map-view").map(leaf=>leaf.view);
if(views.some(view=>["round","waiting"].includes((view.chatTurns?.chain??view.chatChainRunner)?.current?.state.phase)))busy.push("chatChain");
if(views.some(view=>(view.chatTurns?.conversation??view.mapChatConversation)?.applying))busy.push("chatApplying");
if(views.some(view=>view.researchAllRuns?.runs.size>0))busy.push("researchAll");
if(p.writing>0)busy.push("writing");
if(p.pendingRenames!=null||p.externalReconcileTimer!=null||p.externalReconcilePaths?.size>0)busy.push("saving");return busy})()`;

// What an install into the owner's Obsidian waits for: the running work, a plan that waits for Apply (`chatPlan`), a card of an open map
// that still says running (`unsaved`: its AI answer may be there but wait to be saved; seen on 2026-12-24, 31 s a card on a big map), an
// AI text that waits for the user to take or drop it (`draft`: kept in memory only), words typed and not yet sent or saved (`typing`:
// a field of a VAM view, a topic chat that is closed, an annotation box; a search box loses nothing) and an open window (`modal`).
// What names a map comes as `chatPlan:<encoded path>` (no "]" can break the list the CLI prints): on 2026-12-28 the owner was asked three
// times to answer "a plan" and nobody could say in which map.
export const ownerHoldsExpression = `(()=>{const holds=[...${runningWorkExpression}];
const leaves=app.workspace.getLeavesOfType("visual-agent-map-view");
const hold=(name,waits)=>{for(const {view} of leaves)if(waits(view))holds.push(view.mapPath?name+":"+encodeURIComponent(view.mapPath):name)};
const written=field=>!/search/i.test(String(field.className??""))&&String(field.value??field.textContent??"").trim()!=="";
const docs=[...new Set([globalThis.activeDocument,globalThis.document,...leaves.map(leaf=>leaf.view.containerEl?.ownerDocument)].filter(Boolean))];
hold("chatPlan",view=>view.chat?.pendingPlan?.());
hold("unsaved",view=>[...(view.notes?.values?.()??[])].some(note=>note?.status==="running"));
hold("draft",view=>view.mergeFlow?.mergeDrafts?.failedDraft||[...(view.noteRecord?.justDone?.drafts?.values?.()??[])].some(list=>list.length>0));
hold("typing",view=>[...(view.containerEl?.querySelectorAll?.('textarea,input:not([type]),input[type=text],[contenteditable=true]')??[])].some(written)||[...(view.topicChatRequest?.topicChatSessions?.values?.()??[])].some(entry=>String(entry.session?.draftText??"").trim()!==""));
if(docs.some(doc=>[...(doc.querySelectorAll?.(".vam-annotation-box textarea,.vam-annotation-card textarea")??[])].some(written)))holds.push("typing");
if(docs.some(doc=>doc.querySelector?.(".modal-container")))holds.push("modal");return holds})()`;

// --owner-idle-confirmed (the owner said 「可以裝」) covers a waiting plan and an open window, nothing else: the same list without the two.
export const ownerConfirmedExpression = `(${ownerHoldsExpression}).filter(name=>!/^(chatPlan(:|$)|modal$)/.test(name))`;

// Undo lives in memory, so a reload takes it away: the open maps that could undo something, as `undo:<encoded path>`.
export const ownerUndoExpression = `(()=>app.workspace.getLeavesOfType("visual-agent-map-view").map(leaf=>leaf.view).filter(view=>view.history?.canUndo&&view.mapPath).map(view=>"undo:"+encodeURIComponent(view.mapPath)))()`;

export const undoMapPaths = names => [...new Set(names.filter(name => name.startsWith("undo:")).map(name => decodeURIComponent(name.slice(5))))];

const mapTitle = path => (basename(path) === "Map.md" ? basename(dirname(path)) : basename(path, ".md"));

/** The names a probe found, as reasons to wait; what sits in a map is said with the map's title. No link: tried in Obsidian 1.16.2 on
 *  2026-12-28, obsidian://open opens the map again in a new tab, and the plan stays behind in the first one. */
export function ownerReasons(names) {
  const held = { chatPlan: new Set(), unsaved: new Set(), draft: new Set(), typing: new Set() };
  const busy = [];
  for (const name of names) {
    const [kind, path] = name.split(":");
    if (held[kind]) held[kind].add(path);
    else if (name !== "modal") busy.push(name);
  }
  const where = kind => {
    const maps = [...held[kind]].filter(Boolean).map(path => `「${mapTitle(decodeURIComponent(path))}」`);
    return maps.length ? `。在已經開著的這張圖：${maps.join("、")}。請他處理時說圖名，請他切到那個分頁` : "";
  };
  return [
    ...(busy.length ? [`Obsidian 正在執行 AI 工作或寫入（${busy.join("、")}）`] : []),
    ...(held.chatPlan.size ? [`AI 對話裡有一份等使用者確認的計畫，重新載入會讓它失效${where("chatPlan")}（不要給 obsidian:// 連結：它會另開一個分頁，那裡沒有這份計畫）`] : []),
    ...(held.unsaved.size ? [`有卡片還在跑，或 AI 寫好了還沒存進筆記，重新載入會弄丟${where("unsaved")}`] : []),
    ...(held.draft.size ? [`有 AI 寫好、還沒決定要不要用的草稿，重新載入會弄丟${where("draft")}`] : []),
    ...(held.typing.size ? [`心智圖畫面裡有打了還沒送出或存好的字（卡片、文字框、對話框），重新載入會弄丟${where("typing")}`] : []),
    ...(names.includes("modal") ? ["Obsidian 開著一個視窗，重新載入可能弄丟裡面的字"] : [])
  ];
}

export const profileRunning = (vault, run = spawnSync) => run("pgrep", ["-f", "--", instancePattern(join(vault, ".vam-app"))]).status !== 1; // 1 = no match; a failed pgrep is unknown

// No Obsidian on this vault's profile or no window open: nothing can be running. Any other failure is an unknown state and refuses.
export async function probeRunningWork(vault, connect = connectCdp, alive = profileRunning, expression = runningWorkExpression) {
  let cdp;
  try { cdp = await connect(vault); }
  catch (error) {
    if (/No Obsidian main window/.test(error.message) || !alive(vault)) return [];
    throw error;
  }
  try { return await cdp.evaluate(expression); } finally { cdp.close(); }
}

// The install path is synchronous, so the probe runs in a child process (this file, see the end).
export function ownerRunningWork(vault, { command = [fileURLToPath(import.meta.url), vault] } = {}) {
  const result = spawnSync(process.execPath, command, { encoding: "utf8", timeout: 30_000 });
  let busy;
  try { busy = JSON.parse(result.stdout); } catch { /* reported below */ }
  if (result.status !== 0 || !Array.isArray(busy)) return [`問不到 Obsidian 裡的外掛有沒有在跑 AI（${(result.stderr || result.error?.message || "沒有回應").trim().split("\n")[0]}）`];
  return ownerReasons(busy);
}

// Throws while there is a reason to wait.
export function assertOwnerIdle(vault, { probe = ownerRunningWork } = {}) {
  const reasons = probe(vault);
  if (reasons.length) throw new Error(`Refusing to install into the owner's vault ${vault}: something there would be lost or disturbed, or its state is unknown.\n${reasons.map(reason => `- ${reason}`).join("\n")}\nRerun with --update-current --wait-idle (run in background) to install as soon as it ends, or ask the session that opened you to get the owner's 「可以裝」 and rerun with --owner-idle-confirmed (it covers a waiting plan and an open window, never typed words, drafts, unsaved cards or running work).`);
}

export const WAIT_IDLE_TIMEOUT_MS = 60 * 60 * 1000;
export const WAIT_IDLE_INTERVAL_MS = 60 * 1000;
/** A queued install goes ahead only after nothing held it for this long: between two saves or two cards of one batch it can look over.
 *  Half a minute is many times the about 2 s after which Obsidian saves what was typed. */
export const QUIET_MS = 30 * 1000;

// --wait-idle: re-checks until nothing has held the install for `quietMs`, then returns; after the timeout it refuses with the current reasons.
export function waitOwnerIdle(vault, { timeoutMs = WAIT_IDLE_TIMEOUT_MS, intervalMs = WAIT_IDLE_INTERVAL_MS, quietMs = 0, clock = Date.now, sleep, probe = ownerRunningWork, out = text => process.stdout.write(text) } = {}) {
  const startedAt = clock();
  let shown = "", quietSince = null;
  for (;;) {
    const reasons = probe(vault);
    if (reasons.length) quietSince = null;
    else {
      quietSince ??= clock();
      if (clock() - quietSince >= quietMs) return;
      shown = "";
      sleep(Math.min(intervalMs, quietMs - (clock() - quietSince)));
      continue;
    }
    if (clock() - startedAt >= timeoutMs) return assertOwnerIdle(vault, { probe });
    const text = reasons.join("\n");
    if (text !== shown) out(`--wait-idle: waiting for the owner's Obsidian; re-checking every ${Math.round(intervalMs / 1000)}s for up to ${Math.round(timeoutMs / 60000)} minutes.\n${reasons.map(reason => `- ${reason}`).join("\n")}\n`);
    shown = text;
    sleep(intervalMs);
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) process.stdout.write(JSON.stringify(await probeRunningWork(process.argv[2], connectCdp, profileRunning, process.argv[3] === "--undo" ? ownerUndoExpression : process.argv[3] === "--confirmed" ? ownerConfirmedExpression : ownerHoldsExpression)));
