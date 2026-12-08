// Measures how the ebook reader lays out a picture book (圖集) or a figure book (圖解書), page by page, in headless Chrome.
// No Obsidian, no network, no vault: the book is made up here, written with scripts/make-share-demo.mjs and read in an
// isolated Chrome (own temp profile, own process group, ended on exit and on a signal).
// Usage: node scripts/measure-ebook-layout.mjs --out <dir> [--book atlas|figures|stress|both] [--mermaid <mermaid.min.js>] [--field yes|no] [--label <name>] [--dark yes] [--specs <file.json>]
//        [--sizes 390x844,360x640,1280x800] [--scales 1,1.3] [--shots <n>]
// --field no  leaves the book's kind out of the file (what an old export, or the code before the kind existed, does).
// Writes <out>/<label>/<book>-<w>x<h>-s<scale>.json (one row per page) and a summary line per run to <out>/<label>/summary.txt;
// screenshots of page 1 of every picture unit and of every page with a finding go to <out>/<label>/shots/.
import { build } from "esbuild";
import { spawn, execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync, appendFileSync } from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import vm from "node:vm";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const args = process.argv.slice(2);
const option = (name, fallback) => {
  const index = args.indexOf(`--${name}`);
  return index >= 0 && args[index + 1] ? args[index + 1] : fallback;
};
const outDir = option("out");
if (!outDir) throw new Error("Usage: node scripts/measure-ebook-layout.mjs --out <dir> [--book atlas|figures|both] [--field yes|no]");
const which = option("book", "both");
const field = option("field", "yes") === "yes";
const label = option("label", field ? "after" : "before");
const sizes = option("sizes", "390x844,360x640,1280x800")
  .split(",")
  .map(item => item.split("x").map(Number));
const scales = option("scales", "1,1.3").split(",");
const maxShots = Number(option("shots", "40"));
const dest = path.join(outDir, label);
mkdirSync(path.join(dest, "shots"), { recursive: true });

// ---- the made-up book -------------------------------------------------------------------------------------------------
const svgUri = (w, h, hue, text) => {
  const svg =
    `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">` +
    `<defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="hsl(${hue},60%,62%)"/><stop offset="1" stop-color="hsl(${hue + 50},55%,38%)"/></linearGradient></defs>` +
    `<rect width="${w}" height="${h}" fill="url(#g)"/><rect x="${w * 0.04}" y="${h * 0.04}" width="${w * 0.92}" height="${h * 0.92}" fill="none" stroke="#fff" stroke-width="${Math.max(4, w / 120)}"/>` +
    `<path d="M0 0L${w} ${h}M${w} 0L0 ${h}" stroke="#fff" stroke-opacity=".35" stroke-width="${Math.max(2, w / 300)}"/>` +
    `<text x="${w / 2}" y="${h / 2}" text-anchor="middle" font-family="sans-serif" font-size="${Math.max(36, Math.min(w, h) / 7)}" fill="#fff" font-weight="700">${text}</text></svg>`;
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
};
// name, width, height: wide 16:9, 3:2, square, 3:4, tall 2:3, very tall 9:16, extreme 1:2.5 and 1:3 (a long scroll)
const SHAPES = [
  ["wide-16x9", 1280, 720, 10],
  ["wide-3x2", 1200, 800, 40],
  ["square", 1000, 1000, 90],
  ["portrait-3x4", 900, 1200, 150],
  ["tall-2x3", 800, 1200, 200],
  ["very-tall-9x16", 720, 1280, 260],
  ["extreme-2x5", 600, 1500, 300],
  ["scroll-1x3", 500, 1500, 330]
];
const shapeAsset = Object.fromEntries(SHAPES.map(([name, w, h, hue]) => [name, svgUri(w, h, hue, name.replace("-", " "))]));
const SHORT = "看畫面左側那排亮窗。光從背後進來，站起來的人只剩剪影。";
const MEDIUM = "這一張要看的是光的方向。牢房的窗朝外，光從背後打進來，站在窗前的人影被拉成一條黑線；塔頂的門口卻是一片暗，沒有任何東西能確認裡面有沒有人。";
const LONG = MEDIUM + "再往下看，地面上有一道淺淺的反光，是雨後留下的水漬，它把整排窗戶重複了一遍。這個重複不是裝飾：它讓你知道，這座建築的每一格都被同一種視線管理，沒有一格是例外。後來的人把它改成了展覽，窗仍然朝外，光仍然從背後來。";
const VERY_LONG = LONG + LONG + LONG;
const credit = "來源：Friman，CC BY-SA 3.0，Wikimedia Commons";
const picture = (shape, caption, text) =>
  `<p class="vam-picture-paragraph"><img src="vam-asset:${shape}" alt="${shape}"><br>${caption}<br><span class="vam-image-source">${credit}</span></p>${text ? `<p>${text}</p>` : ""}`;

// four figure types, laid out by the product's own figure-layout.ts, plus a flowchart that stands in for a Mermaid chart
const figureBuild = await build({
  stdin: { contents: 'export { layoutFigure } from "./core/book-pipeline/figure-layout";', resolveDir: root, loader: "ts" },
  bundle: true, write: false, platform: "node", format: "cjs", logLevel: "warning"
});
const figureModule = { exports: {} };
vm.runInNewContext(figureBuild.outputFiles[0].text, { module: figureModule, exports: figureModule.exports });
const { layoutFigure } = figureModule.exports;
const esc = value => String(value).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const serialize = node => {
  const attrs = Object.entries(node.attrs).map(([k, v]) => ` ${k}="${esc(v)}"`).join("");
  const inner = (node.text !== undefined ? esc(node.text) : "") + node.children.map(serialize).join("");
  return `<${node.tag}${node.tag === "svg" ? ' xmlns="http://www.w3.org/2000/svg"' : ""}${attrs}>${inner}</${node.tag}>`;
};
const figure = spec => `<div class="vam-figure">${serialize(layoutFigure(spec, "圖"))}</div>`;
const FIGURES = {
  bar: figure({ type: "bar", unit: "%", stacked: false, groups: [{ label: "1791", values: [{ series: "看守", value: "12" }, { series: "囚犯", value: "30" }] }, { label: "1811", values: [{ series: "看守", value: "18" }, { series: "囚犯", value: "44" }] }, { label: "1831", values: [{ series: "看守", value: "25" }, { series: "囚犯", value: "51" }] }] }),
  scale: figure({ type: "scale", unit: "年", min: "1780", max: "1860", marks: [{ label: "設計", at: "1791" }, { label: "興建", from: "1829", to: "1832" }, { label: "拆除", at: "1851" }] }),
  graph: figure({ type: "graph", directed: true, layout: "circle", nodes: [{ id: "a", label: "塔" }, { id: "b", label: "牢房" }, { id: "c", label: "光" }, { id: "d", label: "監督" }], edges: [{ from: "a", to: "b", label: "看" }, { from: "c", to: "b", label: "照亮" }, { from: "b", to: "d", label: "自律" }] }),
  board: figure({ type: "board", rows: "4", cols: "5", shade: "checker", cells: [{ row: 1, col: 1, label: "塔" }, { row: 3, col: 4, label: "牢" }], pairs: [{ a: [1, 1], b: [3, 4], label: "視線" }] })
};
const chartLabels = ["看守塔", "牢房", "光源", "囚犯", "規訓"];
const CHART = `<svg class="pele pele-flowchart" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 640 220" width="640" height="220" style="max-width:640px"><rect x="1" y="1" width="638" height="218" fill="none" stroke="#999"/>${chartLabels.map((t, i) => `<g><rect x="${20 + i * 122}" y="80" width="104" height="56" rx="8" fill="#eee" stroke="#555"/><text x="${72 + i * 122}" y="113" text-anchor="middle" font-size="13" font-family="sans-serif">${t}</text></g>`).join("")}</svg>`;
const figureBlock = (html, title, text) => `${html}<p>示意圖｜${title}（依本章資料整理，非史料原圖）</p>${text ? `<p>${text}</p>` : ""}`;

// The figure stress book: each of the four figure types with short labels, realistic long labels (8 to 12 Chinese characters)
// and the most items the figure spec allows (core/book-pipeline/figure-spec.ts FIGURE_LIMITS), plus the 24-character limit.
const zh = (n, seed = 0) => Array.from({ length: n }, (_, i) => "看守塔牢房光源囚犯規訓視線自律照亮監督權力空間時間身體秩序紀律檢查凝視"[(i * 7 + seed * 3) % 30]).join("");
const upTo = n => Array.from({ length: n }, (_, i) => i);
const STRESS = {
  "bar-short": { type: "bar", unit: "%", stacked: false, groups: [{ label: "1791", values: [{ series: "看守", value: "12" }, { series: "囚犯", value: "30" }] }, { label: "1811", values: [{ series: "看守", value: "18" }, { series: "囚犯", value: "44" }] }, { label: "1831", values: [{ series: "看守", value: "25" }, { series: "囚犯", value: "51" }] }] },
  "bar-long": { type: "bar", unit: "人", stacked: false, groups: upTo(3).map(i => ({ label: zh(8, i), values: [{ series: zh(6, 1), value: String(12 + i * 7) }, { series: zh(6, 2), value: String(30 + i * 9) }] })) },
  "bar-max": { type: "bar", unit: "人", stacked: false, groups: upTo(6).map(i => ({ label: zh(10, i), values: upTo(3).map(j => ({ series: zh(8, j), value: String(10 + i * 5 + j * 9) })) })) },
  "bar-stacked-max": { type: "bar", unit: "人", stacked: true, groups: upTo(6).map(i => ({ label: zh(10, i), values: upTo(3).map(j => ({ series: zh(8, j), value: String(10 + i * 5 + j * 9) })) })) },
  "scale-short": { type: "scale", unit: "年", min: "1780", max: "1860", marks: [{ label: "設計", at: "1791" }, { label: "興建", from: "1829", to: "1832" }, { label: "拆除", at: "1851" }] },
  "scale-long": { type: "scale", unit: "年", min: "1780", max: "1860", marks: [{ label: zh(10, 1), at: "1791" }, { label: zh(10, 2), from: "1829", to: "1832" }, { label: zh(10, 3), at: "1851" }] },
  "scale-max": { type: "scale", unit: "年", min: "1780", max: "1860", marks: upTo(6).map(i => ({ label: zh(10, i), at: String(1785 + i * 13) })) },
  "graph-short": { type: "graph", directed: true, layout: "circle", nodes: [{ id: "a", label: "塔" }, { id: "b", label: "牢房" }, { id: "c", label: "光" }, { id: "d", label: "監督" }], edges: [{ from: "a", to: "b", label: "看" }, { from: "c", to: "b", label: "照亮" }, { from: "b", to: "d", label: "自律" }] },
  "graph-long": { type: "graph", directed: true, layout: "circle", nodes: upTo(5).map(i => ({ id: "n" + i, label: zh(6, i) })), edges: [{ from: "n0", to: "n1", label: zh(4, 1) }, { from: "n2", to: "n1", label: zh(4, 2) }, { from: "n1", to: "n3", label: zh(4, 3) }, { from: "n3", to: "n4", label: zh(4, 4) }] },
  "graph-max": { type: "graph", directed: true, layout: "circle", nodes: upTo(8).map(i => ({ id: "n" + i, label: zh(6, i) })), edges: upTo(12).map(i => ({ from: "n" + (i % 8), to: "n" + ((i * 3 + 1) % 8 === i % 8 ? (i + 2) % 8 : (i * 3 + 1) % 8), label: zh(4, i) })) },
  "graph-row-max": { type: "graph", directed: true, layout: "row", nodes: upTo(8).map(i => ({ id: "n" + i, label: zh(6, i) })), edges: upTo(7).map(i => ({ from: "n" + i, to: "n" + (i + 1), label: zh(3, i) })) },
  "board-short": { type: "board", rows: "4", cols: "5", shade: "checker", cells: [{ row: 1, col: 1, label: "塔" }, { row: 3, col: 4, label: "牢" }], pairs: [{ a: [1, 1], b: [3, 4], label: "視線" }] },
  "board-long": { type: "board", rows: "4", cols: "5", shade: "checker", cells: [{ row: 1, col: 1, label: zh(4, 1) }, { row: 3, col: 4, label: zh(4, 2) }, { row: 2, col: 2, label: zh(2, 3) }], pairs: [{ a: [1, 1], b: [3, 4], label: zh(8, 1) }, { a: [2, 2], b: [2, 3], label: zh(6, 2) }] },
  "board-max": { type: "board", rows: "10", cols: "10", shade: "checker", cells: upTo(100).map(i => ({ row: Math.floor(i / 10) + 1, col: (i % 10) + 1, label: zh(2, i) })), pairs: upTo(10).map(i => ({ a: [1 + i, 1], b: [1 + ((i * 3) % 10), 10], label: zh(4, i) })) },
  "graph-24chars": { type: "graph", directed: true, layout: "circle", nodes: [{ id: "a", label: zh(24, 1) }, { id: "b", label: zh(24, 2) }, { id: "c", label: zh(24, 3) }], edges: [{ from: "a", to: "b", label: zh(24, 4) }, { from: "b", to: "c", label: zh(24, 5) }] }
};
// --specs <file.json>: {"figures": {name: figure spec}, "mermaid": {name: Mermaid source}} replaces the built-in stress figures (for sweeps).
const specsFile = option("specs", null);
const SPECS = specsFile ? JSON.parse(readFileSync(specsFile, "utf8")) : null;
if (SPECS) {
  for (const name of Object.keys(STRESS)) delete STRESS[name];
  Object.assign(STRESS, SPECS.figures ?? {});
}
const STRESS_NAMES = Object.keys(STRESS);
const stressBook = () => [{ title: "圖的壓力測試", detailHtml: STRESS_NAMES.map(name => figureBlock(figure(STRESS[name]), name, SHORT)).join("") }];

function atlasBook() {
  const chapter = (title, parts) => ({ title, detailHtml: parts.join("") });
  return [
    chapter("一、望出去的牢房", [
      picture("wide-16x9", "2005 年，古巴模範監獄遺址", SHORT),
      picture("square", "牢房內側的圓形走廊", MEDIUM),
      picture("tall-2x3", "塔頂的門口", LONG),
      picture("very-tall-9x16", "一排窗的剪影", SHORT),
      picture("portrait-3x4", "水漬的反光", VERY_LONG)
    ]),
    chapter("二、被看見的人", [
      "<p>這一章只放圖。第一張之前有一段引言，說明為什麼要這樣排。</p>",
      picture("wide-3x2", "牢房外的庭院", MEDIUM),
      picture("extreme-2x5", "樓梯井", SHORT),
      picture("scroll-1x3", "長廊", MEDIUM),
      picture("square", "再看一次中庭", ""),
      picture("wide-16x9", "最後一張", LONG)
    ]),
    chapter("三、尾聲", [picture("tall-2x3", "遠景", SHORT)])
  ];
}
function figuresBook() {
  const chapter = (title, parts) => ({ title, detailHtml: parts.join("") });
  return [
    chapter("一、什麼被看見", [
      "<p>先說結論：看見與被看見是兩件事。</p><h3>誰在看</h3>",
      figureBlock(FIGURES.graph, "看與被看的關係", SHORT),
      figureBlock(FIGURES.bar, "三個年代的人數", MEDIUM),
      figureBlock(FIGURES.scale, "從設計到拆除", LONG),
      figureBlock(FIGURES.board, "塔與牢房的視線", SHORT)
    ]),
    chapter("二、用圖看光", [
      figureBlock(CHART, "流程圖", MEDIUM),
      picture("wide-16x9", "照片也能放在圖解書裡", SHORT),
      figureBlock(FIGURES.bar, "再一張長條圖", VERY_LONG),
      figureBlock(FIGURES.graph, "最後一張關係圖", "")
    ])
  ];
}

function payloadFor(chapters, title) {
  const base = JSON.parse(readFileSync(path.join(root, "tests/fixtures/sharing/viewer-payload.json"), "utf8"));
  const assets = { ...shapeAsset };
  const nodes = [{ id: "root", parentId: null, x: 0, y: 0, collapsed: false, status: "completed", title, summary: "一本做給手機看的測試書。", detailHtml: "<p>前言。</p>", cover: { asset: "wide-3x2" } }];
  chapters.forEach((chapterItem, i) =>
    nodes.push({ id: `c${i + 1}`, parentId: "root", x: 360 * (i + 1), y: 0, collapsed: false, status: "completed", title: chapterItem.title, summary: "本章的重點只有一句話。", detailHtml: chapterItem.detailHtml, cover: { asset: ["tall-2x3", "very-tall-9x16", "scroll-1x3"][i % 3] } })
  );
  return { ...base, title, nodes, edges: [], assets, translations: undefined, languages: undefined, contentLanguage: undefined, attachments: undefined };
}

// ---- Chrome -----------------------------------------------------------------------------------------------------------
const CHROME = [process.env.CHROME_BIN, "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", "/usr/bin/google-chrome", "/usr/bin/chromium"].filter(Boolean).find(file => {
  try { readFileSync(file); return true; } catch { return false; }
});
if (!CHROME) throw new Error("No Chrome found (set CHROME_BIN)");
const pause = ms => delay(ms);
const getJson = url =>
  new Promise((resolve, reject) => {
    http.get(url, res => {
      let body = "";
      res.on("data", chunk => (body += chunk));
      res.on("end", () => { try { resolve(JSON.parse(body)); } catch (error) { reject(error); } });
    }).on("error", reject);
  });
let child = null;
let profile = null;
const stopChrome = () => {
  try { if (child?.pid) process.kill(-child.pid, "SIGKILL"); } catch { /* gone */ }
  try { if (profile) rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); } catch { /* leftover temp */ }
  child = null;
};
process.on("exit", stopChrome);
for (const signal of ["SIGINT", "SIGTERM"]) process.on(signal, () => { stopChrome(); process.exit(130); });

async function openPage() {
  profile = mkdtempSync(path.join(os.tmpdir(), "vam-measure-"));
  child = spawn(CHROME, ["--headless=new", "--disable-gpu", "--no-sandbox", "--use-mock-keychain", "--password-store=basic", "--remote-debugging-port=0", `--user-data-dir=${profile}`, "--window-size=1280,800", "about:blank"], { stdio: "ignore", detached: true });
  let target;
  for (let i = 0; i < 150 && !target; i++) {
    try {
      const port = Number(readFileSync(path.join(profile, "DevToolsActivePort"), "utf8").split("\n")[0]);
      if (port > 0) target = (await getJson(`http://127.0.0.1:${port}/json`)).find(item => item.type === "page");
    } catch { /* not up yet */ }
    if (!target) await pause(100);
  }
  if (!target) throw new Error("Chrome did not start");
  const socket = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => { socket.onopen = resolve; socket.onerror = reject; });
  let id = 0;
  const pending = new Map();
  const waiters = new Map();
  socket.onmessage = event => {
    const message = JSON.parse(event.data);
    pending.get(message.id)?.(message);
    if (message.method) for (const resolve of waiters.get(message.method) ?? []) resolve();
    if (message.method) waiters.delete(message.method);
  };
  const send = (method, params = {}) => new Promise((resolve, reject) => {
    const mine = ++id;
    pending.set(mine, message => (message.error ? reject(new Error(`${message.error.message} [${method}]`)) : resolve(message.result)));
    socket.send(JSON.stringify({ id: mine, method, params }));
  });
  const wait = method => new Promise(resolve => waiters.set(method, [...(waiters.get(method) ?? []), resolve]));
  await send("Page.enable");
  await send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-color-scheme", value: option("dark", "no") === "yes" ? "dark" : "light" }] });
  return { send, wait };
}

// Real Mermaid: --mermaid <mermaid.min.js> draws these sources in the same headless Chrome (nothing from the network) and the
// drawn svg goes into the stress book as Obsidian's own Mermaid leaves it (width 100%, max-width style, HTML labels).
const MERMAID_SOURCES = {
  "mermaid-short-lr": "flowchart LR\n  A[看守塔] --> B[牢房]\n  C[光源] --> B\n  B --> D[規訓]",
  "mermaid-long-lr": `flowchart LR\n  A[${zh(8, 1)}] -->|${zh(4, 1)}| B[${zh(8, 2)}]\n  B --> C[${zh(8, 3)}]\n  C --> D[${zh(8, 4)}]\n  D --> E[${zh(8, 5)}]\n  E --> F[${zh(8, 6)}]`,
  "mermaid-long-td": `flowchart TD\n  A[${zh(12, 1)}] --> B[${zh(12, 2)}]\n  A --> C[${zh(12, 3)}]\n  B --> D[${zh(12, 4)}]\n  C --> D\n  D --> E[${zh(12, 5)}]`
};
async function renderRealMermaid(file) {
  const dir = mkdtempSync(path.join(os.tmpdir(), "vam-mermaid-"));
  const page = path.join(dir, "page.html");
  writeFileSync(page, `<!doctype html><meta charset="utf-8"><body><script src="${pathToFileURL(path.resolve(file)).href}"></script></body>`);
  const { send, wait } = await openPage();
  try {
    const loaded = wait("Page.loadEventFired");
    await send("Page.navigate", { url: pathToFileURL(page).href });
    await loaded;
    const version = (await send("Runtime.evaluate", { expression: "String(mermaid.version ? mermaid.version() : 'unknown')", returnByValue: true })).result.value;
    const expression = `(async () => { mermaid.initialize({ startOnLoad: false, securityLevel: 'strict' }); const out = {}; let n = 0;
      for (const [name, src] of Object.entries(${JSON.stringify(SPECS ? (SPECS.mermaid ?? {}) : MERMAID_SOURCES)})) { try { const r = await mermaid.render('mmd' + (n++), src); out[name] = r.svg; } catch (e) { out[name] = '<svg class="pele" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10" width="10" height="10"><!-- did not draw: ' + String(e.message || e).replace(/-->/g, '').slice(0, 120) + ' --></svg>'; } } return out; })()`;
    const result = await send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true });
    if (result.exceptionDetails) throw new Error("Mermaid did not draw: " + JSON.stringify(result.exceptionDetails).slice(0, 300));
    for (const [name, svg] of Object.entries(result.result.value)) if (svg.includes('<!-- did not draw')) process.stderr.write(`Mermaid did not draw ${name}: ${svg.replace(/^.*did not draw: /, '').slice(0, 140)}\n`);
    return { svgs: result.result.value, version };
  } finally {
    stopChrome();
    rmSync(dir, { recursive: true, force: true });
  }
}

const KEYS = { ArrowLeft: 37, ArrowRight: 39 };
const FOLIO = `(() => { const m = /^(\\d+)\\s*\\/\\s*(\\d+)$/.exec((document.querySelector('.eb-folio')?.textContent ?? '').trim()); return m ? [Number(m[1]), Number(m[2])] : null; })()`;

// What one page shows. Units are found here from the page's own DOM, by what a picture looks like, so this does not depend on how
// the reader marks them. A unit is a picture or figure, its caption lines, and the paragraph right after it.
const PAGE_JS = `(() => {
  const win = document.querySelector('.eb-page').getBoundingClientRect();
  const flow = document.querySelector('.eb-flow');
  const pageH = parseFloat(flow.style.getPropertyValue('--eb-page-h')) || win.height;
  const vw = innerWidth;
  const NOTE = /^(?:示意圖｜|示意图｜|Diagram \\| |（[^（）]*）$|\\([^()]*\\)$|(?:圖片|图片|資料|资料|數據|数据)?(?:來源|来源|出處|出处|source|credit|photo)\\s*[:：])/i;
  const textRects = el => { const out = []; const w = document.createTreeWalker(el, NodeFilter.SHOW_TEXT); let n;
    while ((n = w.nextNode())) { if (!n.data.trim() || n.parentElement.closest('.vam-image-source')) continue; const r = document.createRange(); r.selectNodeContents(n); out.push(...Array.from(r.getClientRects()).filter(x => x.width > 0 && x.height > 0)); }
    return out; };
  const lines = rects => { const sorted = rects.slice().sort((a, b) => a.top - b.top); const out = []; for (const r of sorted) { const l = out[out.length - 1]; if (l && r.top < l.bottom - 2) { l.top = Math.min(l.top, r.top); l.bottom = Math.max(l.bottom, r.bottom); l.left = Math.min(l.left, r.left); l.right = Math.max(l.right, r.right); } else out.push({ top: r.top, bottom: r.bottom, left: r.left, right: r.right }); } return out.map(l => ({ ...l, width: l.right - l.left, height: l.bottom - l.top })); };
  const content = img => { const r = img.getBoundingClientRect(); const cs = getComputedStyle(img); const ar = (img.naturalWidth || 1) / (img.naturalHeight || 1);
    if (cs.objectFit === 'contain') { const w = Math.min(r.width, r.height * ar); const h = w / ar; return { left: r.left + (r.width - w) / 2, top: r.top + (r.height - h) / 2, width: w, height: h, cropped: false, box: r }; }
    if (cs.objectFit === 'cover') { const boxAr = r.width / r.height; return { left: r.left, top: r.top, width: r.width, height: r.height, cropped: Math.abs(boxAr - ar) / ar > 0.02, box: r }; }
    return { left: r.left, top: r.top, width: r.width, height: r.height, cropped: false, box: r }; };
  // What an svg figure or chart shows: its smallest text as the reader sees it (px), and, in the figure's own units, labels that leave the
  // canvas, overlap another label, leave the shape they sit in, or have a line (edge, guide, arc, outline) through them.
  // A Mermaid chart (drawn by Mermaid, not by figure-layout.ts): label boxes are read from the screen, so a transform or an HTML label (foreignObject) counts too.
  // Checked: smallest text, labels outside the svg, an HTML label wider or taller than its own box (cut), labels overlapping, a connector (edge, transition, message, lifeline) through a label (a connector drawn before the label's own node is under the node's fill, so it does not count; an edge label has its own background).
  const mermaidCheck = (svg, rect) => {
    const vb = svg.viewBox.baseVal; const W = vb.width || rect.width; const k = rect.width / W;
    const out = { svgScale: +k.toFixed(3), minTextPx: null, smallLabels: 0, outside: 0, labelOverlap: 0, outOfShape: 0, lineThrough: 0, lineHidden: 0, problems: [] };
    const note = msg => { if (out.problems.length < 6) out.problems.push(msg); };
    const items = []; const sizes = [];
    for (const t of svg.querySelectorAll('text')) { const s = t.textContent.trim(); if (!s) continue; sizes.push(parseFloat(getComputedStyle(t).fontSize) * k); items.push({ t: s, r: t.getBoundingClientRect(), edge: !!t.closest('.edgeLabel'), node: t.closest('.node, .mindmap-node') }); }
    for (const t of svg.querySelectorAll('foreignObject span, foreignObject p, foreignObject div')) { const s = t.textContent.trim(); if (t.children.length || !s) continue; sizes.push(parseFloat(getComputedStyle(t).fontSize) * k); const g = document.createRange(); g.selectNodeContents(t); const fo = t.closest('foreignObject').getBoundingClientRect(); const gr = g.getBoundingClientRect(); if (gr.right > fo.right + 1 || gr.bottom > fo.bottom + 1 || gr.left < fo.left - 1) { out.outOfShape++; note('label cut by its box: ' + s); } items.push({ t: s, r: gr, edge: !!t.closest('.edgeLabel'), node: t.closest('.node, .mindmap-node') }); }
    if (sizes.length) { out.minTextPx = +Math.min(...sizes).toFixed(1); out.smallLabels = sizes.filter(x => x < 10).length; }
    const boxes = items.filter(i => i.r.width > 0 && i.r.height > 0).map(i => { const dy = i.r.height * 0.12; return { ...i, l: i.r.left, r2: i.r.right, t2: i.r.top + dy, b: i.r.bottom - dy }; });
    for (const b of boxes) if (b.l < rect.left - 1 || b.r2 > rect.right + 1 || b.t2 < rect.top - 1 || b.b > rect.bottom + 1) { out.outside++; note('outside: ' + b.t); }
    for (let a = 0; a < boxes.length; a++) for (let c = a + 1; c < boxes.length; c++) { const p = boxes[a], q = boxes[c]; if (Math.min(p.r2, q.r2) - Math.max(p.l, q.l) > 1 && Math.min(p.b, q.b) - Math.max(p.t2, q.t2) > 1) { out.labelOverlap++; note('overlap: ' + p.t + ' / ' + q.t); } }
    const pts = [];
    for (const el of svg.querySelectorAll('path, line')) {
      if (!/link|edge|transition|message|signal|actor-line|lifeline/i.test(el.getAttribute('class') || '') || el.closest('.node, .actor, .label, .edgeLabels, .edgeLabel, marker, defs')) continue;
      const m = el.getScreenCTM(); if (!m) continue;
      const put = (x, y) => { const q = new DOMPoint(x, y).matrixTransform(m); pts.push([q.x, q.y, el]); };
      if (el.tagName === 'line') { const x1 = +el.getAttribute('x1'), y1 = +el.getAttribute('y1'), x2 = +el.getAttribute('x2'), y2 = +el.getAttribute('y2'); for (let a = 0; a <= 60; a++) put(x1 + (x2 - x1) * a / 60, y1 + (y2 - y1) * a / 60); }
      else { const len = el.getTotalLength(); const n = Math.max(2, Math.min(300, Math.ceil(len))); for (let a = 0; a <= n; a++) { const pt = el.getPointAtLength(len * a / n); put(pt.x, pt.y); } }
    }
    for (const b of boxes) { if (b.edge) continue; if (pts.some(([x, y, el]) => x > b.l + 1 && x < b.r2 - 1 && y > b.t2 && y < b.b && !(b.node && (el.compareDocumentPosition(b.node) & Node.DOCUMENT_POSITION_FOLLOWING)))) { out.lineThrough++; note('line through: ' + b.t); } }
    return out;
  };
  const figCheck = (svg, rect) => {
    if (!svg.classList.contains('vam-figure-svg')) return mermaidCheck(svg, rect);
    const vb = svg.viewBox.baseVal; const W = vb.width || rect.width, H = vb.height || rect.height; const k = rect.width / W;
    const out = { svgScale: +k.toFixed(3), minTextPx: null, smallLabels: 0, outside: 0, labelOverlap: 0, outOfShape: 0, lineThrough: 0, problems: [] };
    const sizes = [];
    for (const t of svg.querySelectorAll('text')) if (t.textContent.trim()) sizes.push(parseFloat(getComputedStyle(t).fontSize) * k);
    for (const t of svg.querySelectorAll('foreignObject span, foreignObject p, foreignObject div')) if (t.children.length === 0 && t.textContent.trim()) sizes.push(parseFloat(getComputedStyle(t).fontSize) * k);
    if (sizes.length) { out.minTextPx = +Math.min(...sizes).toFixed(1); out.smallLabels = sizes.filter(x => x < 10).length; }
    const texts = Array.from(svg.querySelectorAll('text')).filter(t => t.textContent.trim());
    const box = texts.map(t => { const b = t.getBBox(); const dy = b.height * 0.12; return { t: t.textContent, x: b.x, y: b.y + dy, w: b.width, h: b.height - 2 * dy }; });
    const note = msg => { if (out.problems.length < 6) out.problems.push(msg); };
    box.forEach(b => { if (b.x < -0.5 || b.y < -0.5 || b.x + b.w > W + 0.5 || b.y + b.h > H + 0.5) { out.outside++; note('outside: ' + b.t); } });
    for (let a = 0; a < box.length; a++) for (let c = a + 1; c < box.length; c++) { const p = box[a], q = box[c]; if (Math.min(p.x + p.w, q.x + q.w) - Math.max(p.x, q.x) > 1 && Math.min(p.y + p.h, q.y + q.h) - Math.max(p.y, q.y) > 1) { out.labelOverlap++; note('overlap: ' + p.t + ' / ' + q.t); } }
    const rects = Array.from(svg.querySelectorAll('rect')).map(r => ({ x: +r.getAttribute('x'), y: +r.getAttribute('y'), w: +r.getAttribute('width'), h: +r.getAttribute('height'), box: r.classList.contains('fig-box') })).filter(r => r.w > 0 && r.h > 0 && r.w < W - 2 && r.h < H - 2 && r.w > 14 && r.h > 14);
    box.forEach(b => { const cx = b.x + b.w / 2, cy = b.y + b.h / 2; const inside = rects.filter(r => cx >= r.x && cx <= r.x + r.w && cy >= r.y && cy <= r.y + r.h); if (!inside.length) return; const r = inside.find(x => x.box) || inside.sort((x, y) => x.w * x.h - y.w * y.h)[0]; if (b.x < r.x - 0.5 || b.x + b.w > r.x + r.w + 0.5 || b.y < r.y - 0.5 || b.y + b.h > r.y + r.h + 0.5) { out.outOfShape++; note('out of shape: ' + b.t); } });
    const circles = Array.from(svg.querySelectorAll('circle')).map(c => ({ x: +c.getAttribute('cx'), y: +c.getAttribute('cy'), r: +c.getAttribute('r') }));
    const linePoints = [];
    for (const el of svg.querySelectorAll('line, path.fig-edge, path.fig-arc, circle.fig-node')) {
      if (el.tagName === 'circle') { const cx = +el.getAttribute('cx'), cy = +el.getAttribute('cy'), r = +el.getAttribute('r'); for (let a = 0; a < 24; a++) linePoints.push([cx + r * Math.cos(a / 24 * 6.283), cy + r * Math.sin(a / 24 * 6.283), el]); continue; }
      if (el.tagName === 'line') { const x1 = +el.getAttribute('x1'), y1 = +el.getAttribute('y1'), x2 = +el.getAttribute('x2'), y2 = +el.getAttribute('y2'); const n = Math.max(2, Math.ceil(Math.hypot(x2 - x1, y2 - y1))); for (let a = 0; a <= n; a++) linePoints.push([x1 + (x2 - x1) * a / n, y1 + (y2 - y1) * a / n, el]); continue; }
      const len = el.getTotalLength(); const n = Math.max(2, Math.ceil(len)); for (let a = 0; a <= n; a++) { const pt = el.getPointAtLength(len * a / n); linePoints.push([pt.x, pt.y, el]); }
    }
    out.lineHidden = 0;
    box.forEach((b, at) => { const cx = b.x + b.w / 2, cy = b.y + b.h / 2; if (circles.some(c => Math.hypot(cx - c.x, cy - c.y) < c.r)) return; const hit = linePoints.find(([x, y]) => x > b.x + 1 && x < b.x + b.w - 1 && y > b.y && y < b.y + b.h); if (!hit) return; const cs = getComputedStyle(texts[at]); if (cs.paintOrder.startsWith('stroke') && cs.stroke !== 'none' && parseFloat(cs.strokeWidth) >= 2) { out.lineHidden++; return; } out.lineThrough++; note('line through: ' + b.t); });
    return out;
  };
  if (!window.__units) {
    const units = []; let n = 0;
    for (const prose of document.querySelectorAll('.eb-prose')) {
      if (prose.closest('.eb-dup, .eb-notes-fold, details:not([open])')) continue;
      const kids = Array.from(prose.children);
      for (let i = 0; i < kids.length; i++) {
        const el = kids[i]; let kind = null, pic = null, caps = [];
        if (el.matches('p.vam-picture-paragraph')) { kind = 'photo'; pic = el.querySelector('img'); caps = [el]; }
        else if (el.matches('figure.eb-fig')) { kind = 'photo'; pic = el.querySelector('img'); caps = [el.querySelector('figcaption')]; }
        else if (el.matches('svg') || el.querySelector('svg.pele, svg.vam-figure-svg')) { pic = el.matches('svg') ? el : el.querySelector('svg'); kind = pic.matches('.vam-figure-svg') ? 'figure' : 'chart'; }
        if (!pic) continue;
        let j = i + 1;
        if (kind === 'chart' || kind === 'figure') for (; j < kids.length && kids[j].tagName === 'P' && NOTE.test(kids[j].textContent.trim()); j++) caps.push(kids[j]);
        const next = kids[j]; const text = next && next.tagName === 'P' && next.textContent.trim() && !NOTE.test(next.textContent.trim()) && !next.querySelector('img') ? next : null;
        units.push({ id: 'u' + (n++), kind, pic, caps, text });
      }
    }
    for (const [sel, kind] of [['.eb-cover-img', 'cover'], ['.eb-opener-fig img', 'opener'], ['.eb-next-img', 'next']]) for (const pic of document.querySelectorAll(sel)) units.push({ id: 'u' + (n++), kind, pic, caps: [], text: null });
    window.__units = units;
  }
  const inWin = r => r.width > 0 && r.height > 0 && r.bottom > win.top + 1 && r.top < win.bottom - 1 && r.right > 0 && r.left < vw;
  const whole = r => r.top >= win.top - 1 && r.bottom <= win.bottom + 1;
  const report = [];
  const boxes = [];
  for (const u of window.__units) {
    const pr = content(u.pic); const rect = u.pic.getBoundingClientRect();
    if (!inWin(rect)) continue;
    const isSvg = u.pic instanceof SVGElement;
    const row = { id: u.id, kind: u.kind, pic: { shareOfScreen: +(pr.width / vw).toFixed(3), shareOfBox: +(pr.width / Math.max(rect.width, 1)).toFixed(3), w: Math.round(pr.width), h: Math.round(pr.height), ar: +(pr.width / pr.height).toFixed(3), whole: whole(rect), cropped: pr.cropped, left: Math.round(pr.left), right: Math.round(pr.right ?? pr.left + pr.width) } };
    if (isSvg) Object.assign(row, figCheck(u.pic, rect));
    const capRects = u.caps.flatMap(c => c.matches('p.vam-picture-paragraph') ? textRects(c) : lines(textRects(c))).filter(r => r.width > 0);
    row.caption = u.caps.length ? { shown: capRects.filter(r => inWin(r)).length, total: capRects.length, whole: capRects.every(r => whole(r)) } : null;
    const tl = u.text ? lines(textRects(u.text)) : [];
    row.text = u.text ? { shown: tl.filter(l => l.top >= win.top - 1 && l.bottom <= win.bottom + 1).length, total: tl.length } : null;
    const first = Math.min(rect.top, ...(u.caps.length && u.caps[0].matches('p.vam-picture-paragraph') ? [u.caps[0].getBoundingClientRect().top] : []));
    const last = u.text ? u.text.getBoundingClientRect().bottom : u.caps.length ? Math.max(...u.caps.map(c => c.getBoundingClientRect().bottom)) : rect.bottom;
    row.extent = Math.round(last - first);
    row.pageH = Math.round(pageH);
    // sideways overflow of any part
    const parts = [rect, ...capRects, ...tl].filter(r => inWin(r));
    row.sideways = parts.some(r => r.left < -1 || r.right > vw + 1);
    row.cut = inWin(rect) && !whole(rect);
    report.push(row);
    // overlap candidates: the picture's box, its caption lines, the text lines
    const own = []; if (u.caps.length === 0 || !u.caps[0].matches('p.vam-picture-paragraph')) own.push({ n: u.id + ':pic', r: pr.box });
    for (const r of capRects.filter(inWin)) own.push({ n: u.id + ':cap', r }); for (const l of tl) if (inWin({ ...l, width: l.right - l.left, height: l.bottom - l.top })) own.push({ n: u.id + ':text', r: { left: l.left, right: l.right, top: l.top, bottom: l.bottom } });
    boxes.push(...own);
  }
  const owned = new Set(window.__units.flatMap(u => [...u.caps, u.text].filter(Boolean)));
  // text of other paragraphs on the page, for overlap with pictures
  for (const p of document.querySelectorAll('.eb-prose p:not(.vam-picture-paragraph):not(.eb-dup)')) { if (owned.has(p) || p.closest('details:not([open])')) continue; for (const l of lines(textRects(p))) if (l.bottom > win.top + 1 && l.top < win.bottom - 1 && !boxes.some(b => b.r.left === l.left && b.r.top === l.top)) boxes.push({ n: 'p', r: l }); }
  let overlaps = 0; const example = [];
  for (let a = 0; a < boxes.length; a++) for (let b = a + 1; b < boxes.length; b++) { const x = boxes[a].r, y = boxes[b].r; if (boxes[a].n === boxes[b].n && boxes[a].n === 'p') continue; const w = Math.min(x.right, y.right) - Math.max(x.left, y.left); const h = Math.min(x.bottom, y.bottom) - Math.max(x.top, y.top); if (w > 1 && h > 1) { overlaps++; if (example.length < 2) example.push(boxes[a].n + ' x ' + boxes[b].n); } }
  return { pageOverflow: document.documentElement.scrollWidth - document.documentElement.clientWidth, overlaps, overlapExample: example, units: report, folio: ${FOLIO} };
})()`;

async function run(book, chapters, w, h, scale, file) {
  const { send, wait } = await openPage();
  try {
    await send("Page.addScriptToEvaluateOnNewDocument", { source: `try { localStorage.setItem('vam-read-scale', '${scale}'); } catch (e) {}` });
    await send("Emulation.setDeviceMetricsOverride", { width: w, height: h, deviceScaleFactor: 1, mobile: w < 700 });
    const loaded = wait("Page.loadEventFired");
    await send("Page.navigate", { url: pathToFileURL(file).href });
    await loaded;
    await pause(1200);
    const evaluate = async expression => (await send("Runtime.evaluate", { expression, returnByValue: true })).result.value;
    const key = async name => {
      await send("Input.dispatchKeyEvent", { type: "rawKeyDown", key: name, code: name, windowsVirtualKeyCode: KEYS[name] });
      await send("Input.dispatchKeyEvent", { type: "keyUp", key: name, code: name, windowsVirtualKeyCode: KEYS[name] });
    };
    // wait until every picture has loaded, so the pages are the settled ones
    for (let i = 0; i < 40; i++) {
      if (await evaluate(`Array.from(document.images).every(img => img.complete)`)) break;
      await pause(100);
    }
    await pause(400);
    for (let i = 0; i < 400; i++) {
      const folio = await evaluate(FOLIO);
      if (!folio || folio[0] <= 1) break;
      await key("ArrowLeft");
      await pause(30);
    }
    const pages = [];
    const pageHeightNow = () => evaluate(`document.querySelector('.eb-folio').textContent`);
    for (let i = 0; i < 400; i++) {
      const info = await evaluate(PAGE_JS);
      pages.push(info);
      if (!info.folio || info.folio[0] >= info.folio[1]) break;
      await key("ArrowRight");
      await pause(60);
    }
    void pageHeightNow;
    // screenshots: every page that shows a picture unit at the first size and scale, and any page with a finding elsewhere
    const rows = pages.map((info, at) => ({ page: at + 1, of: info.folio?.[1] ?? null, ...info }));
    return { rows, send, key, evaluate };
  } finally {
    // the caller ends Chrome after screenshots
  }
}

function findings(rows, kindField) {
  const issues = [];
  const byUnit = new Map();
  for (const row of rows)
    for (const u of row.units) {
      const list = byUnit.get(u.id) ?? [];
      list.push({ page: row.page, ...u });
      byUnit.set(u.id, list);
    }
  const per = [];
  for (const [id, list] of byUnit) {
    const first = list[0];
    const pagesOf = list.map(item => item.page);
    const capSplit = list.some(item => item.caption && !item.caption.whole && item.caption.shown > 0) || (first.caption && list.length > 1 && list.some(item => item.caption && item.caption.shown > 0 && item.page !== first.page));
    const textPages = list.filter(item => item.text && item.text.shown > 0).map(item => item.page);
    const picPage = list.find(item => item.pic.whole)?.page ?? first.page;
    const together = (!first.text || (textPages.length === 1 && textPages[0] === picPage && list.find(item => item.page === picPage).text.shown === first.text.total)) && !capSplit && list.some(item => item.pic.whole);
    const fits = first.extent <= first.pageH + 1;
    const fig = first.pic && first.minTextPx !== undefined ? { minTextPx: first.minTextPx, smallLabels: first.smallLabels, outside: first.outside, labelOverlap: first.labelOverlap, outOfShape: first.outOfShape, lineThrough: first.lineThrough, lineHidden: first.lineHidden, svgScale: first.svgScale, problems: first.problems } : null;
    const record = { id, fig, kind: first.kind, page: picPage, pages: pagesOf, share: Math.min(...list.map(item => item.pic.shareOfScreen)), shareOfBox: first.pic.shareOfBox, ar: first.pic.ar, cropped: list.some(item => item.pic.cropped), whole: list.some(item => item.pic.whole), together, fits, extent: first.extent, minTextPx: first.minTextPx ?? null, hasText: !!first.text };
    per.push(record);
    if (kindField && fits && !together && first.kind !== 'cover' && first.kind !== 'opener' && first.kind !== 'next') issues.push(`${id} (${first.kind}, page ${picPage}): fits a page (${first.extent} <= ${first.pageH}) but is split over pages ${pagesOf.join(",")}`);
  }
  return { per, issues };
}

const mermaidFile = option("mermaid", null);
let mermaidInfo = "no real Mermaid given (--mermaid): the stress book has no Mermaid chart";
const stressNames = [...STRESS_NAMES];
const stress = stressBook();
if (mermaidFile) {
  const { svgs, version } = await renderRealMermaid(mermaidFile);
  mermaidInfo = `Mermaid ${version} from ${mermaidFile}`;
  for (const [name, svg] of Object.entries(svgs)) {
    stress[0].detailHtml += figureBlock(svg, name, SHORT);
    stressNames.push(name);
  }
}
const books = [];
if (which === "atlas" || which === "both") books.push(["atlas", atlasBook(), "測試圖集"]);
if (which === "figures" || which === "both") books.push(["figures", figuresBook(), "測試圖解書"]);
if (which === "stress" || which === "both") books.push(["figures", stress, "圖的壓力測試", "stress"]);
const summary = path.join(dest, "summary.txt");
writeFileSync(summary, `# ${label}: kind field ${field ? "written" : "not written"}; chrome ${CHROME}; ${mermaidInfo}\n`);
let shots = 0;
for (const [kind, chapters, title, tag] of books) {
  const payloadFile = path.join(os.tmpdir(), `vam-measure-${tag ?? kind}-${process.pid}.json`);
  const htmlFile = path.join(os.tmpdir(), `vam-measure-${tag ?? kind}-${process.pid}.html`);
  writeFileSync(payloadFile, JSON.stringify(payloadFor(chapters, title)));
  execFileSync(process.execPath, [path.join(root, "scripts/make-share-demo.mjs"), "--out", htmlFile, "--lang", "zh-TW", "--payload", payloadFile, "--ebook", ...(field ? ["--kind", kind] : [])], { cwd: root, stdio: "ignore" });
  try {
    for (const [w, h] of sizes)
      for (const scale of scales) {
        const { rows, send, key, evaluate } = await run(kind, chapters, w, h, scale, htmlFile);
        const { per, issues } = findings(rows, field);
        const name = `${tag ?? kind}-${w}x${h}-s${scale}`;
        if (tag === "stress") {
          let n = 0;
          for (const record of per) if (record.fig) record.name = stressNames[n++] ?? record.id;
        }
        writeFileSync(path.join(dest, `${name}.json`), JSON.stringify({ book: kind, label, kindField: field, size: [w, h], scale, pages: rows, units: per, issues }, null, 1));
        const pics = per.filter(item => !["cover", "opener", "next"].includes(item.kind));
        const shareMin = (list) => (list.length ? Math.min(...list.map(item => item.share)) : null);
        const photos = pics.filter(item => item.kind === "photo");
        const drawn = pics.filter(item => item.kind !== "photo");
        const texts = drawn.map(item => item.minTextPx).filter(item => item !== null);
        const line = `${name}: pages ${rows.length}; units ${per.length}; min share photo ${shareMin(photos)} drawn ${shareMin(drawn)}; ` +
          `split-though-fits ${per.filter(item => item.fits && !item.together && item.hasText && !["cover", "opener", "next"].includes(item.kind)).length}/${per.filter(item => item.fits && item.hasText).length}; ` +
          `cropped ${per.filter(item => item.cropped).map(item => item.kind).join("+") || 0}; ` +
          `overflow ${rows.some(r => r.pageOverflow > 0 || r.units.some(u => u.sideways)) ? "YES" : "no"}; cut ${rows.reduce((n, r) => n + r.units.filter(u => u.cut).length, 0)}; overlaps ${rows.reduce((n, r) => n + r.overlaps, 0)}; ` +
          `min figure text ${texts.length ? Math.min(...texts) : "-"}px`;
        appendFileSync(summary, line + "\n");
        process.stdout.write(line + "\n");
        if (tag === "stress")
          for (const record of per.filter(item => item.fig)) {
            const f = record.fig;
            const detail = `  ${name} ${record.name}: smallest text ${f.minTextPx}px (scale ${f.svgScale}); labels<10px ${f.smallLabels}; outside ${f.outside}; overlap ${f.labelOverlap}; out-of-shape ${f.outOfShape}; line-through ${f.lineThrough} (under a halo ${f.lineHidden}); fully on one page ${record.whole}${f.problems.length ? "; " + f.problems.join(" | ") : ""}`;
            appendFileSync(summary, detail + "\n");
            process.stdout.write(detail + "\n");
          }
        // screenshots: first scale of every size, every page that shows a unit (capped)
        if (scale === scales[0]) {
          for (let i = 0; i < 400; i++) { const f = await evaluate(FOLIO); if (!f || f[0] <= 1) break; await key("ArrowLeft"); await pause(30); }
          for (const row of rows) {
            if (row.units.length && shots < maxShots * 6) {
              const data = (await send("Page.captureScreenshot", { format: "png" })).data;
              writeFileSync(path.join(dest, "shots", `${name}-p${String(row.page).padStart(2, "0")}.png`), Buffer.from(data, "base64"));
              shots++;
            }
            await key("ArrowRight");
            await pause(60);
          }
        }
        stopChrome();
      }
  } finally {
    stopChrome();
    rmSync(payloadFile, { force: true });
    rmSync(htmlFile, { force: true });
  }
}
