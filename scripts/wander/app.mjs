// The test Obsidian as the random player uses it: real mouse and key events, a copy of every file, and the two test maps.
import { createHash } from "node:crypto";
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { connectCdp } from "../obsidian-cdp.mjs";
import { vaultRecord } from "../test-cleanup.mjs";
import { assertSessionOwner } from "../test-harness.mjs";
import { BIG, buildMaps, LITTLE } from "./maps.mjs";

const WORKSPACE = "Agent Workspace";
const j = JSON.stringify;

/** When something was written says nothing about what changed. */
const STAMP = /^(updated|last-updated|modified|updated-at|agent-map-updated)/;

/** What a Map.md keeps of its cards since 2026-12-29 (core/card-data.ts): one line for each card, `{ id, props }`. A damaged line is left out, as the program does. */
function cardData(text) {
  const lines = /^```agent-map-cards[^\n]*\n([\s\S]*?)^```/m.exec(text)?.[1].split("\n") ?? [];
  return lines.flatMap(line => { try { const card = JSON.parse(line); return card?.id && card.props ? [card] : []; } catch { return []; } });
}

/** The cards AI is on: in a Map.md that keeps the data of its cards, or in the card's own note. */
export function runningCards(files) {
  return Object.entries(files).flatMap(([path, text]) => {
    if (path.endsWith("/Map.md")) return cardData(text).filter(card => card.props.status?.trim() === "running").map(card => `${path} ${card.id}`);
    return path.endsWith(".md") && /^status: running$/m.test(text) ? [path] : [];
  });
}

/** Splits a note into its properties and `## ` sections, a Map.md into its fields and cards, so a change can be named. */
function parts(path, text) {
  if (path.endsWith("/Map.md")) {
    const block = /^```(?:agent-map|json)[ \t]*\n([\s\S]*?)\n```/m.exec(text)?.[1];
    try {
      const { nodes, viewport: _viewport, ...rest } = JSON.parse(block), out = {};
      for (const [key, value] of Object.entries(rest)) out[key] = j(value);
      for (const { x, y, ...node } of nodes) { out[`card ${node.id}`] = j(node); out[`place ${node.id}`] = `${x},${y}`; }
      for (const { id, props } of cardData(text)) for (const [key, value] of Object.entries(props)) if (!STAMP.test(key)) out[`data ${id} ${key}`] = value;
      return out;
    } catch { /* Not a map this version can read: compared as text below. */ }
  }
  const out = {}, front = /^---\n([\s\S]*?)\n---\n?/.exec(text);
  let property = "";
  for (const line of (front?.[1] ?? "").split("\n")) {
    property = /^([\w-]+):/.exec(line)?.[1] ?? property; // a list goes on over the next lines
    if (property && !STAMP.test(property)) out[property] = `${out[property] ?? ""}${line}\n`;
  }
  let section = "text";
  for (const line of text.slice(front?.[0].length ?? 0).split("\n")) {
    section = /^## (.+)/.exec(line)?.[1] ?? section;
    out[section] = `${out[section] ?? ""}${line}\n`;
  }
  return out;
}

/** What differs between two copies of the files: [path, names of the changed parts]. Where a card stands does not count. */
export function changed(before, after) {
  return [...new Set([...Object.keys(before), ...Object.keys(after)])].flatMap(path => {
    if (before[path] === after[path] || /\.jsonl$|\.log$/.test(path)) return [];
    if (!(path in before)) return [[path, ["new"]]];
    if (!(path in after)) return [[path, ["gone"]]];
    if (!path.endsWith(".md")) return [[path, ["changed"]]];
    const a = parts(path, before[path]), b = parts(path, after[path]);
    const keys = [...new Set([...Object.keys(a), ...Object.keys(b)])].filter(key => a[key] !== b[key] && !key.startsWith("place "));
    return keys.length ? [[path, keys]] : [];
  });
}

/** Obsidian goes on writing and removing meanwhile: what is gone by the time it is read is not there. */
const unlessGone = (look, otherwise) => { try { return look(); } catch (error) { if (error.code === "ENOENT") return otherwise; throw error; } };

export function readFiles(folder, prefix, read, out = {}) {
  for (const entry of unlessGone(() => readdirSync(folder, { withFileTypes: true }), [])) {
    const path = `${prefix}/${entry.name}`;
    if (entry.isDirectory()) { readFiles(join(folder, entry.name), path, read, out); continue; }
    const text = unlessGone(() => read(join(folder, entry.name)));
    if (text !== undefined) out[path] = text;
  }
  return out;
}

/** Random presses may not reach a real AI: only a vault whose record says it was made without --live or --unguarded. */
export function assertNoRealAi(record) {
  if (record?.cleanup?.live !== false) throw new Error("This test vault may call a real AI (--live or --unguarded). Make another session for random play.");
}

/** An answer that must come: when Obsidian closed or hangs, the run fails instead of ending quietly or waiting forever. */
export function answered(promise, what, ms = 60_000) {
  let timer;
  return Promise.race([promise, new Promise((_, fail) => { timer = setTimeout(() => fail(new Error(`Obsidian gave no answer for ${ms / 1000} seconds (${what}): it closed or hangs.`)), ms); })]).finally(() => clearTimeout(timer));
}

export async function openApp(vault) {
  // A vault this checkout made for tests, never anyone's notes.
  assertSessionOwner(vault);
  assertNoRealAi(vaultRecord(vault));
  const link = await connectCdp(vault), workspace = join(vault, WORKSPACE);
  const cdp = { send: (method, params) => answered(link.send(method, params), method), evaluate: expression => answered(link.evaluate(expression), "evaluate"), press: combo => answered(link.press(combo), `key ${combo}`), errors: () => link.errors() };
  const mod = process.platform === "darwin" ? 4 : 2;
  const evaluate = expression => cdp.evaluate(expression);
  /** Runs a function of this file's caller inside the app; its arguments travel as JSON. */
  const inApp = (fn, ...args) => evaluate(`(${fn})(${args.map(arg => j(arg ?? null)).join(",")})`);
  const mouse = (type, { x, y }, options = {}) => cdp.send("Input.dispatchMouseEvent", { type, x, y, button: "left", buttons: type === "mouseReleased" ? 0 : 1, clickCount: 1, ...options });
  const move = ({ x, y }, modifiers = 0) => cdp.send("Input.dispatchMouseEvent", { type: "mouseMoved", x, y, modifiers });
  const press = async (point, options = {}) => { await move(point, options.modifiers); await mouse("mousePressed", point, options); await mouse("mouseReleased", point, options); };
  const app = {
    vault, cdp, mod, evaluate, inApp, press,
    key: combo => cdp.press(combo),
    type: text => cdp.send("Input.insertText", { text }),
    double: async point => { for (const clickCount of [1, 2]) await press(point, { clickCount }); },
    drag: async (from, to, modifiers = 0) => {
      await move(from);
      await mouse("mousePressed", from, { modifiers });
      for (let i = 1; i <= 10; i++) { await mouse("mouseMoved", { x: from.x + (to.x - from.x) * i / 10, y: from.y + (to.y - from.y) * i / 10 }, { modifiers }); await delay(25); }
      await delay(150);
      await mouse("mouseReleased", to, { modifiers });
      await delay(300);
    },
    wheel: ({ x, y }, deltaY, modifiers = 0) => cdp.send("Input.dispatchMouseEvent", { type: "mouseWheel", x, y, deltaX: 0, deltaY, modifiers }),
    size: async (width, height) => { await cdp.send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile: false }); await delay(600); },
    shot: async file => { const { data } = await cdp.send("Page.captureScreenshot", { format: "jpeg", quality: 80 }); writeFileSync(file, Buffer.from(data, "base64")); },
    errors: () => cdp.errors(),
    files: () => readFiles(workspace, WORKSPACE, file => { const data = readFileSync(file); return /\.(md|json|jsonl)$/.test(file) ? data.toString("utf8") : createHash("sha256").update(data).digest("hex"); }),
    openMap: async title => {
      await inApp(async name => {
        const file = window.app.vault.getFiles().find(item => item.name === "Map.md" && item.parent.name === name);
        const leaf = window.app.workspace.getLeavesOfType("visual-agent-map-view").find(item => item.view.path === file.path);
        if (leaf) window.app.workspace.setActiveLeaf(leaf, { focus: true });
        else await window.app.workspace.getLeaf(false).openFile(file);
      }, title);
      // A map of hundreds takes seconds. Opened before the other one stands, that one takes the tab back.
      for (let i = 0; i < 40; i++) {
        await delay(i ? 250 : 1500);
        if (await inApp(name => { const view = window.app.workspace.activeLeaf?.view; return view?.path?.split("/").at(-2) === name && Boolean(view.map) && !view.noteLoading?.notesLoading?.(); }, title)) break;
      }
    }
  };

  /** The files as they were when the maps were built, put back through Obsidian: replaced behind its back it keeps notes that are gone. */
  const original = {};
  const putBack = async () => {
    const now = readFiles(workspace, WORKSPACE, file => readFileSync(file));
    const gone = Object.keys(now).filter(path => !original[path]);
    const put = Object.entries(original).filter(([path, data]) => !now[path]?.equals(data)).map(([path, data]) => [path, data.toString("base64")]);
    await inApp(async (extra, wanted) => {
      const { vault: files } = window.app, disk = files.adapter;
      for (const path of extra) {
        const file = files.getAbstractFileByPath(path);
        if (file) await files.delete(file, true); else if (await disk.exists(path)) await disk.remove(path);
      }
      for (const [path, base64] of wanted) {
        const folders = path.split("/").slice(0, -1);
        for (let i = 1; i <= folders.length; i++) if (!(await disk.exists(folders.slice(0, i).join("/")))) await files.createFolder(folders.slice(0, i).join("/")).catch(() => {});
        const data = Uint8Array.from(atob(base64), char => char.charCodeAt(0)).buffer, file = files.getAbstractFileByPath(path);
        if (file) await files.modifyBinary(file, data); else if (await disk.exists(path)) await disk.writeBinary(path, data); else await files.createBinary(path, data);
      }
    }, gone, put);
  };
  app.build = async cards => {
    // Every card is a note the plugin writes: a map of hundreds takes minutes.
    await answered(link.evaluate(buildMaps(cards)), "building the maps", 600_000);
    await app.size(1280, 800);
    // A person tidies a map once before using it: without it every card stands in one column.
    for (const title of [LITTLE, BIG]) { await app.openMap(title); await app.key("t"); await delay(1200); }
    await delay(1500);
    Object.assign(original, readFiles(workspace, WORKSPACE, file => readFileSync(file)));
  };
  app.reset = async view => {
    await inApp(async () => {
      for (const type of ["visual-agent-map-view", "markdown", "empty"]) for (const leaf of window.app.workspace.getLeavesOfType(type)) leaf.detach();
      for (const element of document.querySelectorAll(".modal-container,.menu,.notice")) element.remove();
      for (const key of Object.keys(window.localStorage)) if (key.includes("vam-")) window.localStorage.removeItem(key);
      await window.app.plugins.disablePlugin("visual-agent-map");
    });
    await putBack();
    await delay(500);
    await inApp(async mapView => {
      await window.app.plugins.enablePlugin("visual-agent-map");
      const plugin = window.app.plugins.plugins["visual-agent-map"];
      Object.assign(plugin.settings, { mapView, mapChatOpen: false, legendSeen: 9, canvasHintSeen: true });
      await plugin.saveSettings();
    }, view);
    await delay(1000);
    await app.size(1440, 860);
    await app.openMap(LITTLE);
    await app.openMap(BIG);
    await inApp(() => { for (const element of document.querySelectorAll(".notice")) element.remove(); });
  };
  return app;
}
