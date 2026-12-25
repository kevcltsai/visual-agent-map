// Drives one test-vault Obsidian instance over the Chrome DevTools Protocol.
// The `obsidian` CLI talks through a single per-user socket that the most recently launched instance takes over, so it
// cannot address several test instances. Each harness-launched profile instead exposes its own DevTools port, which
// Chromium records in <vault>/.vam-app/DevToolsActivePort. Nothing here focuses a window or touches the screen.
import { existsSync, mkdirSync, readFileSync, realpathSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { setTimeout as delay } from "node:timers/promises";
import { touchVault } from "./test-cleanup.mjs";

export const devToolsPortFile = vault => join(resolve(vault), ".vam-app", "DevToolsActivePort");

const canonicalPath = path => { try { return realpathSync(path); } catch { return resolve(path); } };

// Asks a window which vault it has open, changing nothing in it. Null when it is still loading or does not answer.
function windowVaultPath(page, timeoutMs = 5000) {
  return new Promise(answer => {
    const socket = new WebSocket(page.webSocketDebuggerUrl);
    const finish = path => { socket.close(); answer(typeof path === "string" ? canonicalPath(path) : null); };
    delay(timeoutMs, undefined, { ref: false }).then(() => finish(null));
    socket.onerror = () => finish(null);
    socket.onopen = () => socket.send(JSON.stringify({ id: 1, method: "Runtime.evaluate", params: { expression: "globalThis.app?.vault?.adapter?.basePath", returnByValue: true } }));
    socket.onmessage = event => { const message = JSON.parse(event.data); if (message.id === 1) finish(message.result?.result?.value); };
  });
}

// One Obsidian process can hold windows for several vaults, in any order, so only the window that has this vault open
// qualifies. Throwing here is what keeps a command from ever reaching another vault.
async function pageTarget(vault) {
  const file = devToolsPortFile(vault);
  if (!existsSync(file)) throw new Error(`No DevTools port for ${vault}. Launch it with the test harness (it adds --remote-debugging-port).`);
  const port = Number(readFileSync(file, "utf8").split("\n")[0]);
  if (!Number.isInteger(port) || port <= 0) throw new Error(`Invalid DevTools port file: ${file}`);
  let targets;
  try { targets = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json(); }
  catch { throw new Error(`Obsidian for ${vault} is not answering on DevTools port ${port}; it may have quit.`); }
  const pages = targets.filter(target => target.type === "page" && target.url.startsWith("app://obsidian.md/index.html"));
  if (!pages.length) throw new Error(`No Obsidian main window on DevTools port ${port}.`);
  const expected = canonicalPath(vault);
  const open = await Promise.all(pages.map(page => windowVaultPath(page)));
  const index = open.indexOf(expected);
  if (index < 0) throw new Error(`No Obsidian window for ${expected} on DevTools port ${port}; nothing was run. Windows found: ${open.map(path => path ?? "(loading or not answering)").join(", ")}.`);
  return pages[index];
}

// Waits until the instance answers and the vault's workspace has loaded.
export async function waitForInstance(vault, timeoutMs = 60_000) {
  const deadline = Date.now() + timeoutMs;
  let last;
  while (Date.now() < deadline) {
    try {
      const cdp = await connectCdp(vault);
      try { if (await cdp.evaluate("!!globalThis.app?.workspace?.layoutReady")) return; }
      finally { cdp.close(); }
    } catch (error) { last = error; }
    await delay(500);
  }
  throw new Error(`Timed out waiting for Obsidian on ${vault}: ${last?.message ?? "workspace not ready"}`);
}

const MODIFIER_BITS = { alt: 1, ctrl: 2, meta: 4, shift: 8 };
const NAMED_KEYS = {
  enter: { key: "Enter", code: "Enter", vk: 13, text: "\r" }, escape: { key: "Escape", code: "Escape", vk: 27 },
  tab: { key: "Tab", code: "Tab", vk: 9 }, backspace: { key: "Backspace", code: "Backspace", vk: 8 }, delete: { key: "Delete", code: "Delete", vk: 46 },
  space: { key: " ", code: "Space", vk: 32, text: " " }, arrowup: { key: "ArrowUp", code: "ArrowUp", vk: 38 }, arrowdown: { key: "ArrowDown", code: "ArrowDown", vk: 40 },
  arrowleft: { key: "ArrowLeft", code: "ArrowLeft", vk: 37 }, arrowright: { key: "ArrowRight", code: "ArrowRight", vk: 39 },
  home: { key: "Home", code: "Home", vk: 36 }, end: { key: "End", code: "End", vk: 35 }, pageup: { key: "PageUp", code: "PageUp", vk: 33 }, pagedown: { key: "PageDown", code: "PageDown", vk: 34 }
};

// Turns "Mod+Enter" into the fields of Input.dispatchKeyEvent. `Mod` is Meta on darwin and Ctrl elsewhere. Unknown names throw.
export function parseKeyCombo(combo, platform = process.platform) {
  const parts = String(combo).split("+");
  const name = parts.pop();
  let modifiers = 0;
  for (const part of parts) {
    const lower = part.toLowerCase();
    const bit = lower === "mod" ? (platform === "darwin" ? MODIFIER_BITS.meta : MODIFIER_BITS.ctrl)
      : lower === "cmd" || lower === "meta" ? MODIFIER_BITS.meta : MODIFIER_BITS[lower === "control" ? "ctrl" : lower];
    if (!bit) throw new Error(`Unknown modifier "${part}" in key combo "${combo}".`);
    modifiers |= bit;
  }
  const named = NAMED_KEYS[name.toLowerCase()];
  if (named) return { key: named.key, code: named.code, windowsVirtualKeyCode: named.vk, modifiers, text: named.text ?? "" };
  const fn = /^F([1-9]|1[0-2])$/i.exec(name);
  if (fn) return { key: `F${fn[1]}`, code: `F${fn[1]}`, windowsVirtualKeyCode: 111 + Number(fn[1]), modifiers, text: "" };
  if (/^[a-z]$/i.test(name)) {
    const hasCommand = modifiers & (MODIFIER_BITS.ctrl | MODIFIER_BITS.meta);
    return { key: name, code: `Key${name.toUpperCase()}`, windowsVirtualKeyCode: name.toUpperCase().charCodeAt(0), modifiers, text: hasCommand ? "" : name };
  }
  if (/^[0-9]$/.test(name)) {
    const hasCommand = modifiers & (MODIFIER_BITS.ctrl | MODIFIER_BITS.meta);
    return { key: name, code: `Digit${name}`, windowsVirtualKeyCode: name.charCodeAt(0), modifiers, text: hasCommand ? "" : name };
  }
  throw new Error(`Unknown key "${name}" in key combo "${combo}".`);
}

// Trusted (isTrusted) mouse and keyboard input; in-page dispatched events do not trigger Obsidian's or VAM's handlers.
export function createInput(send, platform = process.platform) {
  const mouse = (type, x, y, buttons) => send("Input.dispatchMouseEvent", { type, x, y, button: "left", buttons, clickCount: 1 });
  return {
    async click(x, y) {
      // Real pointers move before pressing and Chromium reads `buttons` for pointer events.
      await send("Input.dispatchMouseEvent", { type: "mouseMoved", x, y, buttons: 0 });
      await mouse("mousePressed", x, y, 1);
      await mouse("mouseReleased", x, y, 0);
    },
    async press(combo) {
      const { key, code, windowsVirtualKeyCode, modifiers, text } = parseKeyCombo(combo, platform);
      const event = { key, code, windowsVirtualKeyCode, modifiers };
      await send("Input.dispatchKeyEvent", { type: "rawKeyDown", ...event });
      if (text) await send("Input.dispatchKeyEvent", { type: "char", ...event, text, unmodifiedText: text });
      await send("Input.dispatchKeyEvent", { type: "keyUp", ...event });
    }
  };
}

// Window sizes for the width-dependent layouts (narrow side panel, normal, wide). Only width and height change; nothing is focused or raised.
export const windowPresets = { narrow: { width: 520, height: 860 }, normal: { width: 1100, height: 800 }, wide: { width: 1600, height: 900 } };

export function windowSize(spec) {
  const size = typeof spec === "string" ? windowPresets[spec] : spec;
  if (!size || !(size.width >= 200) || !(size.height >= 200)) throw new Error(`Unknown window size ${JSON.stringify(spec)}: use ${Object.keys(windowPresets).join("/")} or {width, height} of at least 200.`);
  return { width: Math.round(size.width), height: Math.round(size.height) };
}

// Theme through Obsidian's own setting (the test vault's app.json), then the same refresh Obsidian runs after a theme change.
export const themeExpression = theme => {
  if (theme !== "light" && theme !== "dark") throw new Error(`Unknown theme ${JSON.stringify(theme)}: use light or dark.`);
  return `(()=>{app.vault.setConfig("theme",${JSON.stringify(theme === "dark" ? "obsidian" : "moonstone")});app.updateTheme?.();app.workspace.trigger("css-change");return document.body.classList.contains("theme-dark")?"dark":"light"})()`;
};

// In-page test for "the user can see it": it has a size and is not hidden. A map keeps hidden copies of its cards (visibility: hidden), which size alone lets through.
const SHOWN = `(el=>{const r=el.getBoundingClientRect();return r.width>0&&r.height>0&&el.checkVisibility({visibilityProperty:true})})`;

// Clicks the centre of the first element matching `selector` that is shown (and, with `text`, whose aria-label or text holds it);
// throws (sending nothing) when none does.
export async function clickSelector(cdp, selector, text = "") {
  const point = await cdp.evaluate(`(()=>{const want=${JSON.stringify(text)};const label=el=>((el.getAttribute("aria-label")||"")+" "+(el.textContent||"")).replace(/\\s+/g," ").trim();const hits=[...document.querySelectorAll(${JSON.stringify(selector)})].filter(el=>${SHOWN}(el)&&(!want||label(el).includes(want)));if(!hits.length)return null;const r=hits[0].getBoundingClientRect();return {x:r.left+r.width/2,y:r.top+r.height/2,matches:hits.length,label:(hits[0].getAttribute("aria-label")||label(hits[0])).slice(0,60)}})()`);
  if (!point) throw new Error(`No visible element matches selector: ${selector}${text ? ` with text "${text}"` : ""}`);
  await cdp.click(point.x, point.y);
  return point;
}

// What is on the screen, as data: the fixed replacement for one-off scripts that query the DOM and for reading a screenshot to see state.
// With a selector: the visible matches. Without: the open view, cards, menu, dialog, notices and buttons.
export const lookExpression = (selector = "") => `(()=>{const vis=${SHOWN};const text=el=>(el?.textContent||"").replace(/\\s+/g," ").trim();const all=s=>[...document.querySelectorAll(s)].filter(vis);const item=el=>{const r=el.getBoundingClientRect();return {text:text(el).slice(0,200),label:el.getAttribute("aria-label"),disabled:el.disabled===true||undefined,class:String(el.className?.baseVal??el.className).slice(0,120),x:Math.round(r.left+r.width/2),y:Math.round(r.top+r.height/2),w:Math.round(r.width),h:Math.round(r.height)}};const selector=${JSON.stringify(selector)};if(selector)return {selector,matches:all(selector).map(item)};const view=app.workspace.activeLeaf?.view;const modal=all(".modal-container .modal").pop();const active=document.activeElement;return {view:{type:view?.getViewType?.()??null,path:view?.mapPath??view?.file?.path??null},zoom:text(all(".vam-zoom")[0])||null,cards:all(".vam-node").map(el=>({id:el.dataset.nodeId??null,title:text(el.querySelector(".vam-card-title,.vam-level-title")??el).slice(0,120),class:el.className})),menu:all(".menu .menu-item").map(el=>text(el)),dialog:modal?{title:text(modal.querySelector(".modal-title")),text:text(modal).slice(0,4000),buttons:[...modal.querySelectorAll("button")].filter(vis).map(item)}:null,notices:all(".notice,.vam-notice,.vam-toast").map(el=>text(el)),buttons:all("button,[role=button]").map(item),focus:active&&active!==document.body?active.tagName.toLowerCase()+"."+String(active.className).split(" ")[0]:null,text:document.body.innerText.slice(0,20000)}})()`;

const clip = (text, max) => (text.length > max ? `${text.slice(0, max)}…` : text);
const some = (list, max, width = 30) => `${list.slice(0, max).map(text => clip(text, width)).join(" | ")}${list.length > max ? ` | …(+${list.length - max})` : ""}`;
// The few lines a tester reads; everything else stays in the detail file.
export function lookSummary(state) {
  if (state.selector) return [`${state.matches.length} visible match(es) for ${state.selector}`, ...state.matches.slice(0, 10).map(m => `  ${JSON.stringify(clip(m.label || m.text, 60))}${m.disabled ? " (disabled)" : ""} at ${m.x},${m.y}`), ...(state.matches.length > 10 ? [`  …(+${state.matches.length - 10})`] : [])];
  const lines = [`view: ${state.view.type ?? "none"}${state.view.path ? ` ${state.view.path}` : ""}${state.zoom ? ` zoom ${state.zoom}` : ""}`];
  if (state.cards.length) lines.push(`cards: ${state.cards.length} shown: ${some(state.cards.map(card => card.title), 8)}`);
  if (state.menu.length) lines.push(`menu: ${some(state.menu, 12)}`);
  if (state.dialog) lines.push(`dialog: ${JSON.stringify(clip(state.dialog.title || state.dialog.text, 80))}${state.dialog.buttons.length ? ` buttons: ${some(state.dialog.buttons.map(b => b.label || b.text), 8)}` : ""}`);
  if (state.notices.length) lines.push(`notices: ${some(state.notices, 4, 80)}`);
  lines.push(`buttons: ${state.buttons.length} visible${state.focus ? `, focus: ${state.focus}` : ""}`);
  return lines;
}

// Where `look` keeps its detail. Inside a test vault, so the session's --stop saves it with the evidence and removes it; never in the owner's vault.
export const detailDir = vault => (rendersInBackground(vault) ? join(resolve(vault), ".vam-look") : join(tmpdir(), "vam-look"));

const MAP_OPEN_TIMEOUT_MS = 20_000;
// Opens a map file in its own tab and waits until its cards have stopped appearing. Returns the number of cards shown.
export async function openMap(cdp, path, timeoutMs = MAP_OPEN_TIMEOUT_MS) {
  const file = JSON.stringify(path);
  const opened = await cdp.evaluate(`(async()=>{const p=app.plugins.plugins["visual-agent-map"];if(!p)throw new Error("VAM is not enabled in this vault; run trust first.");if(!app.vault.getAbstractFileByPath(${file}))throw new Error("No such file in the vault: "+${file});return !!(await p.openMapInNewTab(${file}))})()`);
  if (!opened) throw new Error(`${path} did not open as a map.`);
  const count = () => cdp.evaluate(`[...document.querySelectorAll(".vam-node")].filter(${SHOWN}).length`);
  const deadline = Date.now() + timeoutMs;
  for (let last = -1; ;) {
    const now = await count();
    if (now > 0 && now === last) return now;
    if (Date.now() >= deadline) throw new Error(`${path} opened, but its cards did not settle within ${timeoutMs}ms (${now} shown).`);
    last = now;
    await delay(500);
  }
}

// A hidden (background) test window gets no animation frames, so reading views never draw new sections and inactive leaves stay
// empty: DOM reads there are unreliable. Focus emulation keeps frames running without focusing or raising the window. It
// applies to this connection only and is never set for the owner's vault.
export const ownerVaultName = "vam-e2e-current";
// Decided on the real path (what pageTarget matches on), so a symlink or a differently named VAM_OWNER_VAULT cannot slip through.
export function rendersInBackground(vault, env = process.env) {
  const real = canonicalPath(vault);
  if (basename(real) === ownerVaultName) return false;
  return !(env.VAM_OWNER_VAULT && real === canonicalPath(env.VAM_OWNER_VAULT));
}

// Plugin code runs from plugin:visual-agent-map (or the installed main.js); its own log lines start with "Visual Agent Map" or "VAM".
export function fromPlugin(text, url) {
  return /visual-agent-map/.test(url || "") || /^(Visual Agent Map|VAM)\b/.test(String(text || "").trim());
}

const PREVIEW_WIDTH = 800;

export async function connectCdp(vault) {
  const page = await pageTarget(vault);
  const socket = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((done, fail) => { socket.onopen = done; socket.onerror = () => fail(new Error("DevTools connection failed.")); });
  let nextId = 0;
  const pending = new Map();
  const exceptions = [];
  const consoleMessages = [];
  const pluginLines = []; // exceptions and console errors/warnings raised from the plugin's own code
  socket.onmessage = event => {
    const message = JSON.parse(event.data);
    if (message.id && pending.has(message.id)) {
      const { done, fail } = pending.get(message.id);
      pending.delete(message.id);
      if (message.error) fail(new Error(message.error.message)); else done(message.result);
    } else if (message.method === "Runtime.exceptionThrown") {
      const details = message.params.exceptionDetails;
      const text = details.exception?.description ?? details.text;
      exceptions.push(text);
      if (fromPlugin(text, details.url || details.stackTrace?.callFrames?.[0]?.url)) pluginLines.push(`exception: ${text}`);
    } else if (message.method === "Runtime.consoleAPICalled") {
      const { type, args } = message.params;
      const text = args.map(arg => arg.value ?? arg.description ?? "").join(" ");
      consoleMessages.push({ level: type, text });
      if ((type === "error" || type === "warning") && fromPlugin(text, message.params.stackTrace?.callFrames?.[0]?.url)) pluginLines.push(`console.${type === "warning" ? "warn" : "error"}: ${text}`);
    }
  };
  const send = (method, params = {}) => new Promise((done, fail) => {
    const id = ++nextId;
    pending.set(id, { done, fail });
    socket.send(JSON.stringify({ id, method, params }));
  });
  // Enabling Runtime replays the exceptions and console messages buffered since the page started.
  await send("Runtime.enable");
  touchVault(resolve(vault));
  // Best effort: a window that refuses it keeps working, only without background frames.
  if (rendersInBackground(vault)) await send("Emulation.setFocusEmulationEnabled", { enabled: true }).catch(() => {});
  return {
    ...createInput(send),
    // Raw protocol call, for input the helpers above do not cover (drag moves, wheel).
    send,
    async evaluate(expression) {
      const result = await send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true });
      if (result.exceptionDetails) throw new Error(result.exceptionDetails.exception?.description ?? result.exceptionDetails.text);
      return result.result.value;
    },
    // Window size: Browser.setWindowBounds when the window answers it, else a device-metrics override of the page (same layout width).
    async setWindowSize(spec) {
      const { width, height } = windowSize(spec);
      try {
        const { windowId } = await send("Browser.getWindowForTarget");
        await send("Browser.setWindowBounds", { windowId, bounds: { width, height, windowState: "normal" } });
      } catch { await send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 0, mobile: false }); }
      return { width, height };
    },
    // IME composition: the text stays "composing" (isComposing true, Enter must not send) until imeCommit inserts it.
    async imeSetComposition(text) { await send("Input.imeSetComposition", { text, selectionStart: text.length, selectionEnd: text.length }); },
    async imeCommit(text) { await send("Input.insertText", { text }); },
    // `full` captures the whole layout (every pane of the workspace), not only the part that is scrolled into view.
    async screenshot(path, { full = false } = {}) {
      let clip;
      if (full) { const { cssContentSize: size } = await send("Page.getLayoutMetrics"); if (size?.width > 0 && size?.height > 0) clip = { x: 0, y: 0, width: size.width, height: size.height, scale: 1 }; }
      const { data } = await send("Page.captureScreenshot", { format: "png", ...(clip ? { clip, captureBeyondViewport: true } : {}) });
      writeFileSync(path, Buffer.from(data, "base64"));
      return path;
    },
    // A small JPEG of the viewport, or of the first visible match of `selector`, at most `maxWidth` pixels wide: the one a tester reads,
    // at a fraction of the full screenshot's cost.
    async preview(path, { selector = "", maxWidth = PREVIEW_WIDTH } = {}) {
      const box = await this.evaluate(`(()=>{const sel=${JSON.stringify(selector)};const ratio=devicePixelRatio;if(!sel)return {x:0,y:0,width:innerWidth,height:innerHeight,ratio};for(const el of document.querySelectorAll(sel)){const r=el.getBoundingClientRect();if(r.width>0&&r.height>0)return {x:r.left,y:r.top,width:r.width,height:r.height,ratio}}return null})()`);
      if (!box) throw new Error(`No visible element matches selector: ${selector}`);
      const scale = Math.min(1, maxWidth / (box.width * box.ratio));
      const { data } = await send("Page.captureScreenshot", { format: "jpeg", quality: 70, clip: { x: box.x, y: box.y, width: box.width, height: box.height, scale } });
      writeFileSync(path, Buffer.from(data, "base64"));
      return path;
    },
    errors: () => [...exceptions],
    // What the plugin itself threw or logged as error/warning since the last clear(); Obsidian's own messages are left out.
    pluginProblems: () => [...pluginLines],
    console: level => consoleMessages.filter(message => !level || message.level === level),
    clear() { exceptions.length = 0; consoleMessages.length = 0; pluginLines.length = 0; },
    close: () => socket.close()
  };
}

// Leaves Restricted Mode for a harness vault without clicking "Trust author": that button reloads the window, which can
// bring Obsidian to the front. The leftover trust prompt is dismissed through its own cancel button so the Modal closes
// properly and pops its Escape keymap scope; removing only its DOM left that scope on top of the window stack, where it
// swallowed the view's shortcuts (the first ⌘Z did nothing). The result reports any scope still left behind.
export const trustExpression = `(async()=>{const depth=()=>app.keymap.getWindowStack(activeWindow).prevScopes.length;const before=depth();const prompts=app.plugins.isEnabled()?[]:[...document.querySelectorAll(".modal-container.mod-confirmation")].filter(m=>m.querySelector("button.mod-cancel"));prompts.forEach(m=>m.querySelector("button.mod-cancel").click());if(!app.plugins.isEnabled())await app.plugins.setEnable(true);for(const id of JSON.parse(await app.vault.adapter.read(app.vault.configDir+"/community-plugins.json")))if(!app.plugins.enabledPlugins.has(id))await app.plugins.enablePluginAndSave(id);const after=depth();return {enabled:[...app.plugins.enabledPlugins],prompts:document.querySelectorAll(".modal-container.mod-confirmation").length,scopesBefore:before,scopesAfter:after,leakedScopes:after-(before-prompts.length)}})()`;

// Throws when trusting left a prompt open or a keymap scope on the window stack, so a harness run never continues
// with shortcuts blocked.
export function assertTrusted(result) {
  if (result.prompts !== 0 || result.leakedScopes !== 0) throw new Error(`Trusting the vault left ${result.prompts} prompt(s) and ${result.leakedScopes} keymap scope(s) behind: ${JSON.stringify(result)}`);
  return result;
}

export const usage = `Usage: node scripts/obsidian-cdp.mjs --vault=<path> <command> [then <command> ...]
  wait                 wait until the instance answers and its workspace is ready
  trust                leave Restricted Mode and enable the vault's plugins
  open-map <path>      open a map file (vault-relative) in its own tab and wait until its cards are drawn
  look [selector]      what is on the screen in a few lines (view, cards, menu, dialog, notices), or the visible matches of a selector;
                       the full detail goes to a JSON file whose path it prints. Use this, not a screenshot, to read state
  eval <expression>    evaluate JavaScript in the app window (promises are awaited) and print the JSON value
  click <selector> [text]   click the centre of the first visible match (trusted mouse input); with text, the first whose aria-label or text holds it
  key <combo>          press a key combo such as Mod+Enter, F2, Escape (Mod = Meta on macOS, Ctrl elsewhere)
  sleep <ms>           pause between steps
  wait-for <selector> [timeoutMs]   wait until a match is visible (default 30000)
  screenshot <file.png> [selector]  save a PNG of the app window without focusing it, and a small <file>.preview.jpg (of the selector's
                       element when given): read the preview, keep the PNG as evidence
  errors               print uncaught exceptions captured since the window loaded
Steps joined with "then" run in order on one connection and stop at the first that fails, for example:
  wait then trust then open-map "Maps/A/Map.md" then click button 復原 then sleep 700 then look`;

const WAIT_FOR_MS = 30_000;
// Splits the arguments at each "then" into one command per step.
export const splitCommands = args => args.reduce((steps, arg) => { if (arg === "then") steps.push([]); else steps.at(-1).push(arg); return steps; }, [[]]);
const kb = file => `${Math.max(1, Math.round(statSync(file).size / 1024))} KB`;

// Runs one command and returns the text to print.
async function runCommand(cdp, vault, [command, value, extra]) {
  if (command === "eval" && value) return JSON.stringify(await cdp.evaluate(value));
  if (command === "trust") return JSON.stringify(assertTrusted(await cdp.evaluate(trustExpression)));
  if (command === "open-map" && value) return `opened ${value}: ${await openMap(cdp, value)} cards`;
  if (command === "look") {
    const state = await cdp.evaluate(lookExpression(value));
    const dir = detailDir(vault);
    mkdirSync(dir, { recursive: true });
    const file = join(dir, `look-${new Date().toISOString().slice(11, 23).replace(/[:.]/g, "")}.json`);
    writeFileSync(file, `${JSON.stringify(state, null, 1)}\n`);
    return [...lookSummary(state), `detail: ${file}`].join("\n");
  }
  if (command === "click" && value) { const hit = await clickSelector(cdp, value, extra); return `clicked ${JSON.stringify(hit.label)} at ${Math.round(hit.x)},${Math.round(hit.y)} (${hit.matches} match${hit.matches === 1 ? "" : "es"})`; }
  if (command === "key" && value) { await cdp.press(value); return value; }
  if (command === "sleep" && Number(value) >= 0) { await delay(Number(value)); return `slept ${Number(value)}ms`; }
  if (command === "wait-for" && value) {
    const limit = Number(extra ?? WAIT_FOR_MS);
    if (!(limit > 0)) throw new Error(usage);
    const start = Date.now();
    while (!(await cdp.evaluate(`[...document.querySelectorAll(${JSON.stringify(value)})].some(${SHOWN})`))) {
      if (Date.now() - start >= limit) throw new Error(`${value} was not visible within ${limit}ms`);
      await delay(250);
    }
    return `visible after ${Date.now() - start}ms: ${value}`;
  }
  if (command === "screenshot" && value) {
    const full = await cdp.screenshot(resolve(value));
    const preview = await cdp.preview(full.replace(/\.png$/i, "") + ".preview.jpg", { selector: extra });
    return `preview (read this one): ${preview} ${kb(preview)}\nfull: ${full} ${kb(full)}`;
  }
  if (command === "errors") {
    await delay(200);
    const errors = cdp.errors();
    return errors.length ? errors.join("\n") : "No errors captured.";
  }
  throw new Error(usage);
}

async function cli(args) {
  const vaultArg = args.find(arg => arg.startsWith("--vault="));
  const steps = splitCommands(args.filter(arg => !arg.startsWith("--vault=")));
  if (!vaultArg || steps.some(step => !step.length)) throw new Error(usage);
  const vault = vaultArg.slice("--vault=".length);
  let cdp;
  try {
    for (const [index, step] of steps.entries()) {
      try {
        if (step[0] === "wait") { await waitForInstance(vault); continue; }
        cdp ??= await connectCdp(vault);
        process.stdout.write(`${await runCommand(cdp, vault, step)}\n`);
      } catch (error) {
        if (steps.length > 1 && error.message !== usage) error.message = `step ${index + 1} (${step.join(" ").slice(0, 80)}): ${error.message}`;
        throw error;
      }
    }
  } finally { cdp?.close(); }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  cli(process.argv.slice(2)).catch(error => { process.stderr.write(`${error.message}\n`); process.exitCode = 1; });
}
