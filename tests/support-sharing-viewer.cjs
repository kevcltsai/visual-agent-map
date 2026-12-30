// Shared fixtures and helpers of the share-viewer suites (tests/suites/sharing-viewer*.cjs), split so CI shards balance:
// the headless-Chrome checks of one 5k-line file used to keep one shard busy ~5 minutes while the others idled.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync, spawn } = require('node:child_process');
const { pathToFileURL } = require('node:url');
const { test, load, root, plain } = require('./support.cjs');
const { reapIfOrphaned, chromeEnv } = require('./support-chrome.cjs');
const { buildSync, releaseBuild } = require('./build.cjs');

const html = load('experiences/sharing/share-html.ts');
const bundle = load('experiences/sharing/viewer-bundle.generated.ts');
const text = load('experiences/sharing/share-viewer-text.ts');
const uiModule = load('experiences/sharing/share-viewer-ui.ts');
const scan = load('experiences/sharing/share-leak-scan.ts');
const edge = load('experiences/visual-map/relation-geometry.ts');
const { parseMap } = load('map-model.ts');
const language = load('experiences/sharing/viewer/language.ts');
const viewerDetail = load('experiences/sharing/viewer/detail.ts');
const topicLinks = load('topic-links.ts');
const dictionaries = load('experiences/sharing/share-viewer-dictionaries.ts');
const build = load('experiences/sharing/share-build.ts');
const cssTools = import(pathToFileURL(path.join(root, 'scripts', 'viewer-css.mjs')).href);

const read = relative => fs.readFileSync(path.join(root, relative), 'utf8');
const payload = () => JSON.parse(read('tests/fixtures/sharing/viewer-payload.json'));
/** The folds the viewer used to apply on open ("expand to level 1"), now stored in the file: opening keeps the saved folds (owner-approved change, share-match-map). */
const levelOnePayload = () => {
  const data = payload();
  for (const id of ['heat', 'water', 'salt', 'maillard', 'amino']) data.nodes.find(node => node.id === id).collapsed = true;
  return data;
};
const writeLevelOne = directory => {
  const file = path.join(directory, 'level-one.json');
  fs.writeFileSync(file, JSON.stringify(levelOnePayload()));
  return file;
};
const LANGUAGES = ['en', 'zh-TW', 'zh-CN'];
const INSTALL_URL = 'https://obsidian.md/plugins?id=visual-agent-map&ref=share';
const SVG_NAMESPACE = 'http://www.w3.org/2000/svg';
const forbiddenFor = () => {
  const map = parseMap(read('tests/fixtures/sharing/Map.md'));
  return scan.forbiddenStringsFor({ vaultPath: '/Users/someone/Vault One', vaultName: 'Vault One', mapFolder: 'Private Vault Folder/Share Map' }, map, [{ model: 'claude:sonnet-secret' }, { model: 'gpt-5.5' }]);
};

// ---- Sharing translation T1 (W-B): the viewer's language choice, menu text and the unchanged P1 page.
const pick = (languages, input = {}) => language.pickShareLanguage({ languages, browser: [], ...input });

/** Waits until the page of the current document is ready: fonts loaded (the viewer fits again after that) and two painted frames. It never waits longer than `capMs`, the fixed wait this replaced, so a page that never gets there is read after the same time as before. */
async function settled(send, capMs) {
  const ready = send('Runtime.evaluate', { expression: 'document.fonts.ready.then(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(() => done(true)))))', awaitPromise: true, returnByValue: true }).catch(() => {});
  let timer;
  await Promise.race([ready, new Promise(resolve => { timer = setTimeout(resolve, capMs); })]);
  clearTimeout(timer);
}

/** Runs headless Chrome over CDP with the colour scheme pinned to light, so the DOM does not depend on the OS appearance. `flags`: more switches for Chrome. */
async function dumpDomLight(chrome, directory, url, timeoutMs = 60000, drive = undefined, flags = []) {
  const profile = path.join(directory, 'profile');
  const env = chromeEnv();
  const child = spawn(chrome, ['--headless=new', '--disable-gpu', '--no-sandbox', '--use-mock-keychain', '--password-store=basic', '--remote-debugging-port=0', `--user-data-dir=${profile}`, '--window-size=1280,800', ...flags, 'about:blank'], { stdio: 'ignore', detached: true, env }); // own process group, so cleanup can end Chrome's helper processes too
  let timer;
  let stopped = false;
  let exitInfo = null;
  child.once('exit', (code, signal) => { exitInfo = { code, signal }; });
  reapIfOrphaned(child, profile, env.TMPDIR);
  const deadline = new Promise((_, reject) => { timer = setTimeout(() => reject(new Error(`dumpDomLight timed out after ${timeoutMs} ms`)), timeoutMs); });
  const work = async () => {
    // Chrome picks a free port itself (port 0) and writes it to DevToolsActivePort; wait for that within the overall timeout.
    let target;
    while (!target && !stopped) {
      if (exitInfo) throw new Error(`Chrome exited before its debugging endpoint was up (code ${exitInfo.code}, signal ${exitInfo.signal})`);
      try {
        const port = Number(fs.readFileSync(path.join(profile, 'DevToolsActivePort'), 'utf8').split('\n')[0]);
        if (port > 0) target = (await (await fetch(`http://127.0.0.1:${port}/json`)).json()).find(item => item.type === 'page');
      } catch { /* not up yet */ }
      if (!target) await new Promise(resolve => setTimeout(resolve, 100));
    }
    assert.ok(target, 'Chrome debugging endpoint is up');
    const socket = new WebSocket(target.webSocketDebuggerUrl);
    await new Promise((resolve, reject) => { socket.onopen = resolve; socket.onerror = reject; });
    let id = 0;
    const pending = new Map();
    const eventWaiters = new Map();
    socket.onmessage = event => { const message = JSON.parse(event.data); pending.get(message.id)?.(message); if (message.method) { for (const resolve of eventWaiters.get(message.method) ?? []) resolve(); eventWaiters.delete(message.method); } };
    const send = (method, params = {}) => new Promise((resolve, reject) => {
      const mine = ++id;
      pending.set(mine, message => (message.error ? reject(new Error(`${message.error.message} [${method} ${JSON.stringify(params).slice(0, 200)}]`)) : resolve(message.result)));
      socket.send(JSON.stringify({ id: mine, method, params }));
    });
    // A promise for the next time Chrome sends this event; ask for it before the call that causes the event, so it cannot be missed.
    send.waitEvent = method => new Promise(resolve => { eventWaiters.set(method, [...(eventWaiters.get(method) ?? []), resolve]); });
    await send('Page.enable');
    await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: 'light' }] });
    const loaded = new Promise(resolve => { const previous = socket.onmessage; socket.onmessage = event => { previous(event); if (JSON.parse(event.data).method === 'Page.loadEventFired') resolve(); }; });
    await send('Page.navigate', { url });
    await loaded;
    await settled(send, 1500);
    // `drive(send)` lets a test operate the page (real mouse and key events) and returns its own result instead of the DOM dump.
    if (drive) {
      try { return await drive(send); } finally { socket.close(); }
    }
    const result = await send('Runtime.evaluate', { expression: 'document.documentElement.outerHTML', returnByValue: true });
    socket.close();
    return result.result.value;
  };
  try {
    const running = work();
    running.catch(() => {}); // after a timeout the killed Chrome makes it reject; that is already reported
    return await Promise.race([running, deadline]);
  } finally {
    clearTimeout(timer);
    stopped = true;
    const exited = exitInfo ? Promise.resolve() : new Promise(resolve => child.once('exit', resolve));
    // Chrome's crashpad/renderer helpers keep writing to the profile after the main process dies: end the whole group.
    try { process.kill(-child.pid, 'SIGKILL'); } catch { try { child.kill('SIGKILL'); } catch { /* already gone */ } }
    await exited;
    // Removing the temp profile is not tested behaviour: a leftover temp directory must not fail the test.
    try { fs.rmSync(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); } catch (error) { console.warn(`dumpDomLight: could not remove temp profile: ${error.message}`); }
  }
}

function findChrome() {
  const candidates = [process.env.CHROME_BIN, '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/usr/bin/google-chrome', '/usr/bin/google-chrome-stable', '/usr/bin/chromium'].filter(Boolean);
  return candidates.find(file => fs.existsSync(file));
}

/** Page helpers for the outline tests: evaluate, real mouse clicks, real key events, a reload that keeps the emulation. */
const TOGGLE = '.vam-toolbar button[aria-controls]';
function pageTools(send) {
  const evaluate = async expression => (await send('Runtime.evaluate', { expression, returnByValue: true })).result.value;
  const centerOf = selector => evaluate(`(() => { const r = document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
  const click = async selector => {
    const point = await centerOf(selector);
    assert.ok(point, `click target exists: ${selector}`);
    await send('Input.dispatchMouseEvent', { type: 'mouseMoved', ...point });
    await send('Input.dispatchMouseEvent', { type: 'mousePressed', ...point, button: 'left', clickCount: 1 });
    await send('Input.dispatchMouseEvent', { type: 'mouseReleased', ...point, button: 'left', clickCount: 1 });
  };
  const CODES = { ArrowUp: 38, ArrowDown: 40, ArrowLeft: 37, ArrowRight: 39, Home: 36, End: 35, Enter: 13, Escape: 27 };
  const key = async name => {
    await send('Input.dispatchKeyEvent', { type: name === 'Enter' ? 'keyDown' : 'rawKeyDown', key: name, code: name, windowsVirtualKeyCode: CODES[name], ...(name === 'Enter' ? { text: '\r' } : {}) });
    await send('Input.dispatchKeyEvent', { type: 'keyUp', key: name, code: name, windowsVirtualKeyCode: CODES[name] });
  };
  const reload = async () => {
    // Wait for the new document's load event first, so the readiness check below runs on the reloaded page and not on the old one.
    const loaded = send.waitEvent('Page.loadEventFired');
    await send('Page.reload');
    await Promise.race([loaded, new Promise(resolve => setTimeout(resolve, 1800))]);
    await settled(send, 1800);
  };
  // The outline starts closed: the page opens looking like the map. It stays as the reader leaves it.
  const openOutline = () => evaluate(`document.querySelector('${TOGGLE}').click()`);
  const row = id => `.vam-outline [data-outline-id="${id}"]`;
  const focusedRow = () => evaluate(`document.activeElement?.closest('.vam-outline [role="treeitem"]')?.dataset.outlineId ?? null`);
  const visibleRows = () => evaluate(`Array.from(document.querySelectorAll('.vam-outline [role="treeitem"]')).filter(r => r.getClientRects().length).map(r => r.dataset.outlineId)`);
  const cardCount = () => evaluate('document.querySelectorAll(".vam-node").length');
  const transformOf = () => evaluate('document.querySelector(".vam-stage").style.transform');
  const current = () => evaluate(`Array.from(document.querySelectorAll('.vam-outline [aria-current]')).map(r => r.dataset.outlineId)`);
  const panelHidden = () => evaluate('document.querySelector(".vam-inspector").hidden');
  return { evaluate, openOutline, click, key, reload, row, focusedRow, visibleRows, cardCount, transformOf, current, panelHidden };
}

function depthsOf(data) {
  const parent = new Map(data.nodes.map(node => [node.id, node.parentId]));
  const depth = id => (parent.get(id) ? 1 + depth(parent.get(id)) : 1);
  return Object.fromEntries(data.nodes.map(node => [node.id, depth(node.id)]));
}


/** In-page WCAG contrast: text colour against the background actually behind it, with every ancestor's opacity and translucent background blended in. */
const CONTRAST_PROBE = `(() => {
  const parse = value => {
    let m = value.match(/^rgba?\\(([^)]+)\\)$/);
    if (m) { const p = m[1].split(/[ ,\\/]+/).filter(Boolean).map(Number); return { r: p[0], g: p[1], b: p[2], a: p.length > 3 ? p[3] : 1 }; }
    m = value.match(/^color\\(srgb ([^)]+)\\)$/);
    if (m) { const p = m[1].split(/[ \\/]+/).filter(Boolean).map(Number); return { r: p[0] * 255, g: p[1] * 255, b: p[2] * 255, a: p.length > 3 ? p[3] : 1 }; }
    throw new Error('unparsed colour ' + value);
  };
  const over = (top, under) => ({ r: top.r * top.a + under.r * (1 - top.a), g: top.g * top.a + under.g * (1 - top.a), b: top.b * top.a + under.b * (1 - top.a), a: 1 });
  const mix = (o, inner, outer) => ({ r: o * inner.r + (1 - o) * outer.r, g: o * inner.g + (1 - o) * outer.g, b: o * inner.b + (1 - o) * outer.b, a: 1 });
  const lum = c => { const f = v => { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); }; return 0.2126 * f(c.r) + 0.7152 * f(c.g) + 0.0722 * f(c.b); };
  const ratio = (a, b) => { const x = lum(a), y = lum(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };
  const contrast = (el, colour) => {
    const chain = [];
    for (let e = el; e; e = e.parentElement) chain.unshift(e);
    const backdrop = [];
    const inner = [];
    let below = { r: 255, g: 255, b: 255, a: 1 };
    chain.forEach((e, i) => {
      const style = getComputedStyle(e);
      backdrop[i] = below;
      inner[i] = over(parse(style.backgroundColor), below);
      below = mix(Number(style.opacity), inner[i], below);
    });
    const lift = start => { let x = start; for (let i = chain.length - 1; i >= 0; i--) x = mix(Number(getComputedStyle(chain[i]).opacity), x, backdrop[i]); return x; };
    const last = chain.length - 1;
    const text = lift(over(parse(colour ?? getComputedStyle(el).color), inner[last]));
    const bg = lift(inner[last]);
    return ratio(text, bg);
  };
  const shown = selector => Array.from(document.querySelectorAll(selector)).filter(e => e.getClientRects().length);
  const worst = (selector, colourOf) => { const els = shown(selector); if (!els.length) return null; return Math.round(Math.min(...els.map(e => contrast(e, colourOf?.(e)))) * 100) / 100; };
  const out = {};
  const text = {
    outlineItem: '.vam-outline-item:not([aria-current="true"]) .vam-outline-title',
    outlineCurrent: '.vam-outline-item[aria-current="true"] .vam-outline-title',
    shared: '.vam-shared',
    madeWith: '.vam-made-with',
    cardTitle: '.vam-node .vam-card-title',
    cardSummary: '.vam-node .vam-card-summary',
    collapse: '.vam-node-header > .vam-collapse-button, .vam-node.is-selected .vam-collapse-button',
    hint: '.vam-canvas-hint',
    zoom: '.vam-zoom'
  };
  for (const [name, selector] of Object.entries(text)) out[name] = worst(selector);
  out.twist = worst('.vam-outline-twist');
  return out;
})()`;

// ---- share-match-map P2: the viewer draws the map as it was saved (annotated pictures, anchors, covers, saved places and folds).
const imageData = load('experiences/sharing/viewer/image-data.ts');
const zlib = require('node:zlib');

/** A real PNG of the given size and colour as a data URI (no file, no network). */
function pngDataUri(width, height, [r, g, b]) {
  const chunk = (type, body) => {
    const head = Buffer.alloc(4);
    head.writeUInt32BE(body.length);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(zlib.crc32(Buffer.concat([Buffer.from(type), body])));
    return Buffer.concat([head, Buffer.from(type), body, crc]);
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header.set([8, 2, 0, 0, 0], 8);
  const row = Buffer.concat([Buffer.from([0]), Buffer.from(Array.from({ length: width }, () => [r, g, b]).flat())]);
  const raw = Buffer.concat(Array.from({ length: height }, () => row));
  const png = Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', header), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
  return `data:image/png;base64,${png.toString('base64')}`;
}
const NODE_BASE = { collapsed: false, status: 'idea', summary: '' };
/** A map with a picture in the middle, three topics in a ring around it (saved places), and a folded topic whose children carry stale places on top of it. */
function ringPayload() {
  const data = payload();
  data.assets = { chart: pngDataUri(4, 3, [200, 120, 80]) };
  data.nodes = [
    { ...NODE_BASE, id: 't1', parentId: null, x: 60, y: 420, title: 'Left cut', collapsed: true },
    { ...NODE_BASE, id: 't2', parentId: null, x: 1000, y: 420, title: 'Right cut' },
    { ...NODE_BASE, id: 't3', parentId: null, x: 640, y: 60, title: 'Top cut' },
    { ...NODE_BASE, id: 'c1', parentId: 't1', x: 60, y: 420, title: 'Child one' },
    { ...NODE_BASE, id: 'c2', parentId: 't1', x: 60, y: 420, title: 'Child two' }
  ];
  data.images = [
    {
      id: 'img1', x: 500, y: 400, w: 400, h: 300, asset: 'chart', note: 'Beef chart',
      anchors: [{ id: 'a1', x: 0.2, y: 0.5 }, { id: 'a2', x: 0.8, y: 0.5 }, { id: 'a3', x: 0.5, y: 0.1 }, { id: 'a4', x: 0.5, y: 0.9, note: 'Fat <b>x</b>' }],
      links: [{ anchor: 'a1', topic: 't1', ring: true }, { anchor: 'a2', topic: 't2', ring: true }, { anchor: 'a3', topic: 't3', ring: true }]
    }
  ];
  return data;
}
const pageOf = async (directory, data, name = 'page') => {
  const out = path.join(directory, `${name}.html`);
  fs.writeFileSync(out, html.renderShareHtml(data, text.shareViewerUiFor('en')));
  return pathToFileURL(out).href;
};
const withChrome = async (t, prefix, run) => {
  const chrome = findChrome();
  if (!chrome) return t.skip('no Chrome found (set CHROME_BIN)');
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  try {
    await run(chrome, directory);
  } finally {
    try { fs.rmSync(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); } catch (error) { console.warn(`could not remove temp directory: ${error.message}`); }
  }
};
/** In-page: every drawn card and picture as a box, and the pairs that overlap. */
const BOXES = `(() => {
  const box = e => ({ x: e.offsetLeft, y: e.offsetTop, w: e.offsetWidth, h: e.offsetHeight });
  const cards = Object.fromEntries([...document.querySelectorAll('.vam-node')].map(c => [c.dataset.nodeId, box(c)]));
  const pictures = Object.fromEntries([...document.querySelectorAll('.vam-canvas-image')].map(c => [c.dataset.itemId, box(c)]));
  const rects = [...Object.entries(cards), ...Object.entries(pictures)].map(([id, r]) => ({ id, ...r }));
  const hits = [];
  rects.forEach((a, i) => rects.slice(i + 1).forEach(b => { if (a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h) hits.push(a.id + '/' + b.id); }));
  return { cards, pictures, hits };
})()`;

/** A picture 720 wide that is the root topic `rt` (a part with an anchor each side, one part without an anchor), under a parent topic `up`. */
function rootedPayload() {
  const data = payload();
  data.assets = { chart: pngDataUri(4, 3, [200, 120, 80]) };
  data.nodes = [
    { ...NODE_BASE, id: 'up', parentId: null, x: 60, y: 100, title: 'Upper topic' },
    { ...NODE_BASE, id: 'rt', parentId: 'up', x: 400, y: 100, title: 'Chart root' },
    { ...NODE_BASE, id: 'p1', parentId: 'rt', x: 60, y: 500, title: 'Left part' },
    { ...NODE_BASE, id: 'p2', parentId: 'rt', x: 600, y: 900, title: 'Loose part' },
    { ...NODE_BASE, id: 'p3', parentId: 'rt', x: 1300, y: 500, title: 'Right part' }
  ];
  data.images = [{
    id: 'img1', x: 500, y: 400, w: 720, h: 480, asset: 'chart', note: 'Beef chart', topic: 'rt',
    anchors: [{ id: 'a1', x: 0.1, y: 0.5 }, { id: 'a3', x: 0.9, y: 0.5 }],
    links: [{ anchor: 'a1', topic: 'p1', ring: true }, { anchor: 'a3', topic: 'p3', ring: true }]
  }];
  return data;
}
const ROOTED_STATE = `(() => {
  const box = e => e && ({ x: e.offsetLeft, y: e.offsetTop, w: e.offsetWidth, h: e.offsetHeight });
  const pic = document.querySelector('.vam-canvas-image');
  const num = d => (d.match(/-?\\d+(?:\\.\\d+)?/g) || []).map(Number);
  return {
    bar: box(document.querySelector('[data-node-id="rt"]')),
    picture: box(pic),
    oldBar: document.querySelectorAll('.vam-annotated-bar').length,
    parts: Object.fromEntries(['p1', 'p2', 'p3'].map(id => [id, box(document.querySelector('[data-node-id="' + id + '"]'))])),
    dashed: [...document.querySelectorAll('.vam-image-part-line')].map(p => num(p.getAttribute('d'))),
    edges: document.querySelectorAll('.vam-edges path.vam-edge').length,
    anchorLines: document.querySelectorAll('.vam-relation').length,
    barClass: document.querySelector('[data-node-id="rt"]').className,
    title: document.querySelector('[data-node-id="rt"] .vam-card-title').textContent,
    zoom: Number(/scale\\(([^)]+)\\)/.exec(document.querySelector('.vam-stage').style.transform)?.[1] ?? 1)
  };
})()`;
const ROOTED_COLOURS = `(() => {
  const parse = value => { const p = (/\\(([^)]+)\\)/.exec(value)?.[1] ?? '').split(/[ ,\\/]+/).filter(Boolean).map(Number); return { r: p[0], g: p[1], b: p[2], a: p.length > 3 ? p[3] : 1 }; };
  const lum = c => { const f = v => { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); }; return 0.2126 * f(c.r) + 0.7152 * f(c.g) + 0.0722 * f(c.b); };
  const card = document.querySelector('[data-node-id="rt"]');
  let under = { r: 255, g: 255, b: 255, a: 1 };
  for (let e = document.querySelector('.vam-viewport'); e; e = e.parentElement) { const c = parse(getComputedStyle(e).backgroundColor); if (c.a > 0) { under = c; break; } }
  const bg = parse(getComputedStyle(card).backgroundColor);
  const back = { r: bg.r * bg.a + under.r * (1 - bg.a), g: bg.g * bg.a + under.g * (1 - bg.a), b: bg.b * bg.a + under.b * (1 - bg.a) };
  const ratio = (fore, base) => { const x = lum(fore), y = lum(base); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };
  const read = selector => ratio(parse(getComputedStyle(card.querySelector(selector)).color), back);
  return { title: read('.vam-card-title'), count: read('.vam-annotated-count'), bg: getComputedStyle(card).backgroundColor, dark: matchMedia('(prefers-color-scheme: dark)').matches };
})()`;

/** The rooted payload plus an inner picture: its root `ir` hangs under the part `p3` of the outer picture; it has a part `q1` (with an anchor) and `q2` (none). `side` is an unrelated card. */
function nestedPayload() {
  const data = rootedPayload();
  data.nodes.push(
    { ...NODE_BASE, id: 'ir', parentId: 'p3', x: 1700, y: 556, title: 'Inner root' },
    { ...NODE_BASE, id: 'q1', parentId: 'ir', x: 2300, y: 600, title: 'Inner part' },
    { ...NODE_BASE, id: 'q2', parentId: 'ir', x: 2300, y: 900, title: 'Inner loose' },
    { ...NODE_BASE, id: 'side', parentId: 'up', x: 60, y: 1300, title: 'Side topic' }
  );
  data.images.push({ id: 'img2', x: 1700, y: 600, w: 400, h: 300, asset: 'chart', note: 'Inner', topic: 'ir', anchors: [{ id: 'b1', x: 0.5, y: 0.5 }], links: [{ anchor: 'b1', topic: 'q1', ring: true }] });
  return data;
}
const NESTED_STATE = `(() => {
  const box = e => e && [e.offsetLeft, e.offsetTop];
  const pics = [...document.querySelectorAll('.vam-canvas-image')].map(e => box(e));
  return { pics, nodes: Object.fromEntries(['up', 'rt', 'p1', 'p2', 'p3', 'ir', 'q1', 'q2', 'side'].map(id => [id, box(document.querySelector('[data-node-id="' + id + '"]'))])),
    dashed: [...document.querySelectorAll('.vam-image-part-line')].map(p => (p.getAttribute('d').match(/-?\\d+(?:\\.\\d+)?/g) || []).slice(0, 2).map(Number)),
    nan: [...document.querySelectorAll('.vam-edges path')].filter(p => /NaN|undefined/.test(p.getAttribute('d') || '')).length };
})()`;

// A one-line title must show its whole line (descenders, Chinese glyphs): the box is at least as high as the line and nothing is hidden below it.
const TITLE_FIT = `(() => {
  const title = document.querySelector('.vam-node.is-image-root > .vam-card-title');
  const style = getComputedStyle(title);
  const lineHeight = parseFloat(style.lineHeight);
  const card = title.parentElement.getBoundingClientRect();
  const rect = title.getBoundingClientRect();
  return { box: rect.height, client: title.clientHeight, scroll: title.scrollHeight, lineHeight, inside: rect.top >= card.top - 0.5 && rect.bottom <= card.bottom + 0.5, display: style.display, ellipsis: style.textOverflow, wrap: style.whiteSpace };
})()`;
// In-page: where the folded-root button and the edge entry are, against the bar (screen pixels; `scale` is the stage's scale).
const BAR_PARTS = scale => `(() => {
  const bar = document.querySelector('.vam-node.is-image-root').getBoundingClientRect();
  const title = document.querySelector('.is-image-root > .vam-card-title').getBoundingClientRect();
  const fold = document.querySelector('.is-image-root .vam-collapse-button');
  const foldRect = fold.getBoundingClientRect();
  const pill = document.querySelector('.is-image-root .vam-card-edge-button').getBoundingClientRect();
  const s = ${scale};
  return { foldVisible: getComputedStyle(fold).visibility, foldInside: foldRect.left >= bar.left - 0.5 && foldRect.right <= bar.right + 0.5 && foldRect.top >= bar.top - 0.5 && foldRect.bottom <= bar.bottom + 0.5, titleEndsBeforeFold: title.right <= foldRect.left + 0.5,
    pillAbove: (bar.top - pill.top) / s, pillIntoBar: (pill.bottom - bar.top) / s, pillMiddle: ((pill.left + pill.right) / 2 - (bar.left + bar.right) / 2) / s, pillHeight: pill.height / s };
})()`;
const TITLE_FIT_MESSAGE = 'the title box shows the whole line (no clipping at the bottom)';

// A .vam-view rule that declares nothing but --vam-* custom properties (the V3.3 design-token rule) is allowed through; decided by the rule's content, not by its selector text.
const onlyVamCustomProperties = rule => {
  const decls = rule.slice(rule.indexOf('{') + 1, rule.lastIndexOf('}')).split(';').map(item => item.trim()).filter(Boolean);
  return decls.length > 0 && decls.every(item => /^--vam-[a-z0-9-]+\s*:/.test(item));
};


// ---- share-match-map F1: a ring keeps the sizes the map measured, so fold changes and Auto layout land where the map puts them.
const ringFixture = () => {
  const layoutText = load('map-layout-text.ts');
  const format = load('experiences/sharing/share-format.ts');
  const ids = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'];
  // What the map measured for each ring card (header, tag and relation rows make it taller than the viewer's card).
  const mapHeight = { a: 425, b: 353, c: 380, d: 425, e: 340, f: 410, g: 353, h: 425 };
  const heightOf = id => mapHeight[id] ?? 340;
  const nodes = [];
  ids.forEach((id, index) => {
    nodes.push({ id, path: `${id}.md`, parentId: null, x: index * 300, y: -900, collapsed: true });
    nodes.push({ id: `${id}1`, path: `${id}1.md`, parentId: id, x: index * 300 + 400, y: -900, collapsed: false });
    nodes.push({ id: `${id}2`, path: `${id}2.md`, parentId: id, x: index * 300 + 400, y: -700, collapsed: false });
  });
  const anchors = ids.map((id, index) => ({ id: `an${id}`, at: { kind: 'image-2d', x: (index + 0.5) / ids.length, y: 0.2 + (0.6 * ((index * 3) % 8)) / 8 } }));
  const items = [{ id: 'img', kind: 'annotated-image', path: 'img.png', x: 0, y: 0, w: 720, h: 540, anchors, relations: ids.map(id => ({ kind: 'related', from: `an${id}`, to: id, ring: true })) }];
  // The saved map is the map's own arrangement of the ring with its sizes.
  const saved = layoutText.solveRings(nodes, items, heightOf, undefined, { direction: 'right' });
  const map = { version: 1, id: 'ring-map', title: 'Ring map', nodes: saved.nodes, canvasItems: saved.items, viewport: { x: 0, y: 0, zoom: 1 } };
  const options = ringHeights => ({ includeDetail: false, includeImages: false, language: 'en', vamVersion: '1', exportedAt: '2026-11-07T00:00:00.000Z', ...(ringHeights ? { ringHeights } : {}) });
  const ringHeights = Object.fromEntries(ids.map(id => [id, mapHeight[id]]));
  // The map's answer to the same action: the whole arrangement again (toggleCollapsed and arrangeAll).
  const mapAfter = toggled => {
    const copy = JSON.parse(JSON.stringify(map.nodes));
    if (toggled) copy.find(node => node.id === toggled).collapsed = false;
    return layoutText.arrangeMapWithRings(copy, map.canvasItems, undefined, heightOf, { direction: 'right' }, {}).nodes;
  };
  return { ids, map, saved, format, options, ringHeights, mapAfter };
};


// ---- share-match-map F4: the real sample (a 12-card ring whose covers made the map's cards 425 / 414 / 353 / 500 tall, while the share saw 271 / 263 placeholders).
const RING_ROOT = 'd0fb8c71-6a06-4695-8259-a0f4699bf9d9';
const ringSample = ringHeightOverride => {
  const data = JSON.parse(read('tests/fixtures/sharing/viewer-ring-sample.json'));
  if (ringHeightOverride) for (const node of data.nodes) if (node.ringHeight) node.ringHeight = ringHeightOverride;
  return data;
};
/** Opens the sample, expands the first root, and reports where everything is: the numbers the acceptance (decision #8) is judged on. */
const runRingSample = async (data, drive) => {
  const chrome = findChrome();
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'vam-share-ringsample-'));
  try {
    const payloadFile = path.join(directory, 'ring.json');
    fs.writeFileSync(payloadFile, JSON.stringify(data));
    const out = path.join(directory, 'ring.html');
    execFileSync(process.execPath, [path.join(root, 'scripts', 'make-share-demo.mjs'), '--out', out, '--lang', 'en', '--payload', payloadFile], { cwd: root });
    return await dumpDomLight(chrome, directory, pathToFileURL(out).href, 60000, async send => {
      const page = pageTools(send);
      const snapshot = () => page.evaluate(`(() => {
        const cards = Array.from(document.querySelectorAll('.vam-node')).map(c => ({ id: c.dataset.nodeId, x: c.offsetLeft, y: c.offsetTop, w: c.offsetWidth, h: c.offsetHeight }));
        const img = document.querySelector('.vam-canvas-image');
        const image = img && { x: img.offsetLeft, y: img.offsetTop, w: img.offsetWidth, h: img.offsetHeight };
        const hit = (a, b) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
        let stacked = 0, overImage = 0;
        cards.forEach((a, i) => { if (image && hit(a, image)) overImage++; for (let j = i + 1; j < cards.length; j++) if (hit(a, cards[j])) stacked++; });
        return { cards, stacked, overImage };
      })()`);
      return drive({ page, snapshot, send });
    });
  } finally {
    fs.rmSync(directory, { recursive: true, force: true });
  }
};
const ringShape = (cards, ringIds, image) => {
  const members = cards.filter(card => ringIds.includes(card.id));
  const top = members.filter(c => c.y + c.h <= image.y).length, bottom = members.filter(c => c.y >= image.y + image.h).length;
  const left = members.filter(c => c.x + c.w <= image.x && c.y + c.h > image.y && c.y < image.y + image.h).length;
  const right = members.filter(c => c.x >= image.x + image.w && c.y + c.h > image.y && c.y < image.y + image.h).length;
  return [top, left, right, bottom].join('/');
};
const driveRingSample = async ({ page, snapshot, send }) => {
  const result = {};
  result.opened = await snapshot();
  result.image = await page.evaluate(`(() => { const i = document.querySelector('.vam-canvas-image'); return { x: i.offsetLeft, y: i.offsetTop, w: i.offsetWidth, h: i.offsetHeight }; })()`);
  // Pressed from the program: this map is so big that at the first zoom a card shows its title only, as the map does.
  await page.evaluate(`document.querySelector('[data-node-id="${RING_ROOT}"] .vam-collapse-button').click()`);
  await settled(send, 600);
  result.expanded = await snapshot();
  await page.click('.vam-layout-button');
  await page.evaluate(`Array.from(document.querySelectorAll('.vam-layout-menu button')).find(b => /level 1/.test(b.textContent)).click()`);
  await settled(send, 600);
  result.level1 = await snapshot();
  return result;
};

/** The map's own answer for the same action, computed outside the viewer: arrange first with the heights of what is drawn now (a ring card keeps the map's height; a card not drawn yet gets the median), as toggleCollapsed -> arrangeAll does. */
const mapAnswer = (data, drawn, mutate) => {
  const layoutText = load('map-layout-text.ts');
  const layout = load('map-layout.ts');
  const graph = load('map-graph.ts');
  const ringOf = new Map(data.nodes.filter(node => node.ringHeight).map(node => [node.id, node.ringHeight]));
  const nodes = data.nodes.map(({ id, parentId, x, y, collapsed }) => ({ id, path: `${id}.md`, parentId: parentId ?? null, x, y, collapsed: !!collapsed }));
  for (const node of drawn.cards) Object.assign(nodes.find(each => each.id === node.id), { x: node.x, y: node.y });
  mutate(nodes, graph);
  const heights = new Map(drawn.cards.map(card => [card.id, ringOf.get(card.id) ?? card.h]));
  const median = layout.medianHeight([...heights.values()]);
  const image = data.images[0];
  const items = [{ id: image.id, kind: 'annotated-image', path: image.id, x: image.x, y: image.y, w: image.w, h: image.h,
    anchors: image.anchors.map(a => ({ id: a.id, at: { kind: 'image-2d', x: a.x, y: a.y } })),
    relations: image.links.map(link => ({ kind: 'related', from: link.anchor, to: link.topic, ring: true })) }];
  const out = layoutText.arrangeMapWithRings(nodes, items, undefined, id => heights.get(id) ?? median, { direction: 'right' }, {});
  return { positions: new Map(out.nodes.map(node => [node.id, [node.x, node.y]])), median };
};
const near = (actual, expected, limit, label) => assert.ok(Math.abs(actual - expected) <= limit, `${label}: ${actual} vs ${expected}`);

const assertRingSample = (data, report) => {
  const ringIds = data.nodes.filter(node => node.ringHeight).map(node => node.id);
  const at = (shot, id) => shot.cards.find(card => card.id === id);
  // The fixture is the real sample: the viewer's cards are as tall as the export's (403-ish, not the 271 placeholder).
  assert.ok(ringIds.every(id => at(report.opened, id).h >= 340), 'ring cards are drawn tall');
  // Opening keeps the saved places; expanding one root keeps every ring card where it is and the ring in its shape.
  for (const id of ringIds) {
    const was = data.nodes.find(node => node.id === id);
    assert.deepEqual([at(report.opened, id).x, at(report.opened, id).y], [was.x, was.y], `opened ${id}`);
    assert.deepEqual([at(report.expanded, id).x, at(report.expanded, id).y], [was.x, was.y], `expanded ${id} did not move`);
  }
  assert.equal(ringShape(report.expanded.cards, ringIds, report.image), '5/1/1/5');
  assert.equal(report.expanded.stacked, 0, 'no cards stacked after expanding');
  assert.equal(report.expanded.overImage, 0, 'no card over the centre image');
  assert.equal(report.level1.stacked, 0, 'no cards stacked at level 1');
  assert.equal(report.level1.overImage, 0);
  // The child row of the expanded root sits where the map puts it (the real sample: -908).
  const expected = mapAnswer(data, report.opened, nodes => { nodes.find(node => node.id === RING_ROOT).collapsed = false; });
  const children = data.nodes.filter(node => node.parentId === RING_ROOT).map(node => node.id);
  for (const id of children) {
    assert.equal(at(report.expanded, id).y, -908, `child row y of ${id}`);
    near(at(report.expanded, id).x, expected.positions.get(id)[0], 1, `child x ${id}`);
    near(at(report.expanded, id).y, expected.positions.get(id)[1], 1, `child y ${id}`);
  }
  // Level 1: cards not drawn before are laid out with the median of the drawn cards (map order), not their real height.
  const level1 = mapAnswer(data, report.expanded, (nodes, graph) => graph.applyCollapseLevel(nodes, 1));
  for (const card of report.level1.cards) {
    if (at(report.expanded, card.id) || card.id === undefined) continue;
    const want = level1.positions.get(card.id);
    near(card.x, want[0], 1, `level 1 x ${card.id}`);
    near(card.y, want[1], 1, `level 1 y ${card.id}`);
  }
};

// ---- share-match-map R1/R2/R3 (reviewer round 1): the first fold click, the covers that load after it, and the text blocks.
/** A folded topic `a` (and a sibling) whose three children carry tall covers: the covers are drawn, and sized, only after the first expand. */
function coverFoldPayload() {
  const data = payload();
  data.assets = { tall: pngDataUri(2, 6, [50, 50, 200]), tall2: pngDataUri(2, 6, [200, 50, 50]), tall3: pngDataUri(2, 6, [50, 200, 50]) };
  data.nodes = [
    { ...NODE_BASE, id: 'r', parentId: null, x: 0, y: 0, title: 'Root' },
    { ...NODE_BASE, id: 'a', parentId: 'r', x: 320, y: 0, title: 'A', collapsed: true },
    { ...NODE_BASE, id: 'b', parentId: 'r', x: 320, y: 200, title: 'B' },
    { ...NODE_BASE, id: 'a1', parentId: 'a', x: 640, y: 0, title: 'A1', cover: { asset: 'tall' } },
    { ...NODE_BASE, id: 'a2', parentId: 'a', x: 640, y: 0, title: 'A2', cover: { asset: 'tall2' } },
    { ...NODE_BASE, id: 'a3', parentId: 'a', x: 640, y: 0, title: 'A3', cover: { asset: 'tall3' } }
  ];
  return data;
}
const OVERLAPS = `(() => {
  const box = e => ({ x: e.offsetLeft, y: e.offsetTop, w: e.offsetWidth, h: e.offsetHeight });
  const rects = [...document.querySelectorAll('.vam-node, .vam-text-node')].map((e, i) => ({ id: e.dataset.nodeId || 'text' + i, ...box(e) }));
  const hits = [];
  rects.forEach((a, i) => rects.slice(i + 1).forEach(b => { if (a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h) hits.push(a.id + '/' + b.id); }));
  return { hits, rects, stage: document.querySelector('.vam-stage').style.transform };
})()`;

// One synchronous evaluate: act, then take the snapshot in the same task, so a fast machine cannot run the cover load in between (the load is a later task).
const ACT_THEN_SNAPSHOT = (action, ids) => `(() => { ${action}
  const rect = id => { const b = document.querySelector('[data-node-id="' + id + '"]').getBoundingClientRect(); return { left: b.left, top: b.top, width: b.width, height: b.height }; };
  const covers = [...document.querySelectorAll('.vam-card-cover')];
  return { transform: document.querySelector('.vam-stage').style.transform, rects: Object.fromEntries(${JSON.stringify(ids)}.map(id => [id, rect(id)])), covers: covers.length, sized: covers.filter(c => c.classList.contains('is-sized')).length };
})()`;
const scaleOf = transform => /scale\(([^)]*)\)/.exec(transform)?.[1];

// ---- share-match-map R2-F1/F2/F3 (reviewer round 2): a cover that loads after the reader's action keeps their place, "show all" lasts, opening still does not arrange.
const SCREEN_RECT = id => `(() => { const b = document.querySelector('[data-node-id="${id}"]').getBoundingClientRect(); return { left: b.left, top: b.top, width: b.width, height: b.height }; })()`;
const MENU_ITEM = index => `document.querySelector('.vam-layout-button').click(); [...document.querySelectorAll('[role="menuitem"]')][${index}].click();`;
const drift = (a, b) => Math.max(Math.abs(a.left - b.left), Math.abs(a.top - b.top));

// ---- share-complete P6: click-to-play video ----
class VNode {
  constructor(tag) { this.localName = tag; this.attrs = {}; this.kids = []; this.parent = null; this.handlers = {}; this.className = ''; this.text = ''; }
  setAttribute(k, v) { this.attrs[k] = String(v); }
  getAttribute(k) { return k in this.attrs ? this.attrs[k] : null; }
  removeAttribute(k) { delete this.attrs[k]; }
  append(...nodes) { for (const node of nodes) { node.parent = this; this.kids.push(node); } }
  replaceChildren(...nodes) { this.kids = []; this.append(...nodes); }
  replaceWith(node) { const at = this.parent.kids.indexOf(this); this.parent.kids[at] = node; node.parent = this.parent; this.parent = null; }
  addEventListener(type, fn) { this.handlers[type] = fn; }
  set textContent(value) { this.text = value; this.kids = []; }
  get textContent() { return this.text; }
  all() { return this.kids.flatMap(kid => [kid, ...kid.all()]); }
}
const videoFixture = hrefs => {
  const doc = { createElement: tag => new VNode(tag) };
  const root = new VNode('div');
  const links = hrefs.map(([href, cls]) => { const a = new VNode('a'); a.setAttribute('href', href); if (cls) a.setAttribute('class', cls); a.text = '▶ Cat video'; return a; });
  root.append(...links);
  root.querySelectorAll = selector => { assert.equal(selector, 'a.vam-video-link'); return root.kids.filter(kid => kid.localName === 'a' && (kid.attrs.class ?? '').split(' ').includes('vam-video-link')); };
  return { doc, root, links };
};

// ---- Map share page at phone width (P3): one-line bar, no sticky heading, install and license in the outline foot.
const PHONE_BAR = `(() => {
  const vis = el => { const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0 && getComputedStyle(el).visibility === 'visible'; };
  const toolbar = document.querySelector('.vam-toolbar');
  const box = toolbar.getBoundingClientRect();
  const items = Array.from(toolbar.querySelectorAll(':scope > *, .vam-toolbar-actions > *')).filter(vis);
  const small = Array.from(document.querySelectorAll('.vam-toolbar button, .vam-toolbar select, .vam-toolbar a, .vam-outline-footer a, #vam-license-notice summary')).filter(vis)
    .filter(el => { const r = el.getBoundingClientRect(); return r.width < 43.5 || r.height < 43.5; }).map(el => el.className + ' ' + Math.round(el.getBoundingClientRect().width) + 'x' + Math.round(el.getBoundingClientRect().height));
  const license = document.getElementById('vam-license-notice');
  const footer = document.querySelector('.vam-outline-footer');
  return {
    barHeight: Math.round(box.height), oneRow: items.every(el => el.getBoundingClientRect().top >= box.top - 1 && el.getBoundingClientRect().bottom <= box.bottom + 1),
    items: items.map(el => el.className || el.tagName), small,
    pageOverflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
    sticky: Array.from(document.querySelectorAll('*')).filter(el => getComputedStyle(el).position === 'sticky').map(el => el.className || el.tagName),
    footer: footer ? Array.from(footer.children).map(el => el.id || el.className) : null, licenseIn: license ? (license.closest('.vam-outline-footer') ? 'footer' : (license.parentElement.tagName)) : null,
    licensePosition: license ? getComputedStyle(license).position : null,
    barClose: document.querySelector('.vam-bar-close') ? { hidden: document.querySelector('.vam-bar-close').hidden, display: getComputedStyle(document.querySelector('.vam-bar-close')).display } : null,
    sharedInToolbar: !!toolbar.querySelector(':scope > .vam-shared'), installInActions: !!toolbar.querySelector(':scope > .vam-toolbar-actions > .vam-install'),
    installVisible: vis(document.querySelector('.vam-install'))
  };
})()`;
const PHONE_NOTE = `(() => {
  const panel = document.querySelector('.vam-inspector');
  const pr = panel.getBoundingClientRect();
  const heading = panel.querySelector('.vam-inspector-heading');
  const covered = [];
  for (const el of Array.from(panel.querySelectorAll('p, li, img, h3, table'))) {
    const r = el.getBoundingClientRect();
    const top = Math.max(r.top, pr.top), bottom = Math.min(r.bottom, pr.bottom);
    if (bottom - top < 6 || r.width < 4) continue;
    const hit = document.elementFromPoint(r.left + Math.min(r.width / 2, 40), (top + bottom) / 2);
    if (!hit || !(el.contains(hit) || hit.contains(el))) covered.push((hit && (hit.className || hit.tagName)) + ' over ' + el.tagName + ' ' + el.textContent.slice(0, 20));
  }
  const toolbar = document.querySelector('.vam-toolbar').getBoundingClientRect();
  return {
    scrollTop: Math.round(panel.scrollTop), panelTop: Math.round(pr.top), toolbarBottom: Math.round(toolbar.bottom), panelWidth: Math.round(pr.width),
    headingPosition: getComputedStyle(heading).position, headingButton: getComputedStyle(heading.querySelector('button')).display, headingBottom: Math.round(heading.getBoundingClientRect().bottom),
    covered, imgs: panel.querySelectorAll('img').length,
    pageOverflow: document.documentElement.scrollWidth - document.documentElement.clientWidth, panelOverflow: panel.scrollWidth - panel.clientWidth,
    hidden: panel.hidden, barClose: document.querySelector('.vam-bar-close')?.hidden ?? null,
    focusIsCard: document.activeElement === document.querySelector('[data-node-id="heat"]'),
    bar: Math.round(toolbar.height)
  };
})()`;

// ---- Illustrated book reading page (P2): headless Chrome at 375x640, 320x640 and 1280x800. Real mouse and key events; no Obsidian, no AI.
const BOOK_ORDER = ['root', 'heat', 'maillard', 'amino', 'deep', 'sugars', 'caramel', 'water', 'a1', 'a2', 'salt', 's1'];
const BOOK_TITLES = Object.fromEntries(payload().nodes.map(node => [node.id, node.title]));
/** Geometry and style facts of the reading page right now, all measured in the page. */
const READING_AUDIT = `(() => {
  const vis = el => { const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0 && getComputedStyle(el).visibility === 'visible'; };
  const root = document.querySelector('.vam-read');
  // Whole-page scrolling: the sticky bar (and, wide, the sticky contents column) are the only pinned layers.
  const fixedOrSticky = Array.from(document.querySelectorAll('*')).filter(el => el !== root && !el.matches('.vam-read-bar, .vam-read-toc') && ['fixed', 'sticky'].includes(getComputedStyle(el).position) && vis(el)).map(el => el.className || el.tagName);
  const bar = document.querySelector('.vam-read-bar').getBoundingClientRect();
  const scroller = document.querySelector('.vam-read-scroll');
  const column = document.querySelector('.vam-read-column');
  const colBox = column.getBoundingClientRect();
  const text = Array.from(document.querySelectorAll('.vam-read-note p, .vam-read-note li, .vam-read-summary')).filter(vis);
  const covered = [];
  for (const el of text) {
    const r = el.getBoundingClientRect();
    const top = Math.max(r.top, bar.bottom), bottom = Math.min(r.bottom, window.innerHeight);
    if (bottom - top < 4) continue;
    const hit = document.elementFromPoint(r.left + Math.min(r.width / 2, 40), (top + bottom) / 2);
    if (!hit || !el.contains(hit)) covered.push((hit && (hit.className || hit.tagName)) + ' over ' + el.textContent.slice(0, 20));
  }
  const small = Array.from(document.querySelectorAll('.vam-read-bar button, .vam-read-bar select, .vam-read-toc-item, .vam-read-onto, .vam-read-install, #vam-license-notice summary')).filter(vis)
    .filter(el => { const r = el.getBoundingClientRect(); return r.width < 43.5 || r.height < 43.5; }).map(el => el.className + ' ' + Math.round(el.getBoundingClientRect().width) + 'x' + Math.round(el.getBoundingClientRect().height));
  return {
    fixedOrSticky, barHeight: bar.height, barTop: bar.top,
    stickyHeadings: Array.from(document.querySelectorAll('.vam-inspector-heading')).filter(el => getComputedStyle(el).position === 'sticky').length,
    pageOverflow: document.documentElement.scrollWidth - document.documentElement.clientWidth, scrollOverflow: scroller.scrollWidth - scroller.clientWidth,
    minFont: Math.min(...text.map(el => parseFloat(getComputedStyle(el).fontSize))),
    imgs: Array.from(document.querySelectorAll('.vam-read-note img')).map(img => ({ w: img.getBoundingClientRect().width, col: colBox.width })),
    covered, small, noteLine: parseFloat(getComputedStyle(document.querySelector('.vam-read-note p') || document.querySelector('.vam-read-summary')).lineHeight), noteGap: parseFloat(getComputedStyle(document.querySelector('.vam-read-note p') || document.querySelector('.vam-read-summary')).marginTop), noteFont: parseFloat(getComputedStyle(document.querySelector('.vam-read-note p') || document.querySelector('.vam-read-summary')).fontSize), columnWidth: colBox.width, columnLeft: colBox.left - scroller.getBoundingClientRect().left, columnRight: scroller.getBoundingClientRect().left + scroller.clientWidth - colBox.right, scrollbar: scroller.offsetWidth - scroller.clientWidth
  };
})()`;
const READING_STATE = `(() => {
  const scroller = document.querySelector('.vam-read-scroll');
  const id = document.querySelector('.vam-read-toc [aria-current="true"]')?.dataset.readId ?? null;
  const section = id ? document.querySelector('.vam-read-section[data-read-id="' + id + '"]') : null;
  const toc = document.querySelector('.vam-read-toc');
  return {
    id, title: document.querySelector('.vam-read-current').textContent,
    sectionTop: section ? Math.round(section.getBoundingClientRect().top - document.querySelector('.vam-read-bar').getBoundingClientRect().bottom) : null,
    drawer: document.querySelector('.vam-read-toc').classList.contains('is-open'), expanded: document.querySelector('.vam-read-menu').getAttribute('aria-expanded'),
    focusIsHeading: document.activeElement?.closest('.vam-read-section')?.dataset.readId ?? null, focusTag: document.activeElement?.tagName,
    focusMenu: document.activeElement === document.querySelector('.vam-read-menu'),
    readingShown: !document.querySelector('.vam-read').hidden, tocWidth: toc.getBoundingClientRect().width, tocDisplay: getComputedStyle(toc).display,
    menuDisplay: getComputedStyle(document.querySelector('.vam-read-menu')).display, installDisplay: getComputedStyle(document.querySelector('.vam-read-bar-install')).display
  };
})()`;
const MAP_STATE = `(() => {
  const reading = document.querySelector('.vam-node.is-reading');
  const view = document.querySelector('.vam-viewport').getBoundingClientRect();
  const r = reading?.getBoundingClientRect();
  const button = document.querySelector('.vam-read-button');
  const b = button.getBoundingClientRect();
  return {
    readingId: reading?.dataset.nodeId ?? null, inView: !!r && r.left >= view.left - 1 && r.right <= view.right + 1 && r.top >= view.top - 1 && r.bottom <= view.bottom + 1,
    toolbarVisible: getComputedStyle(document.querySelector('.vam-toolbar')).visibility === 'visible', toolbarInert: document.querySelector('.vam-toolbar').hasAttribute('inert'),
    buttonText: button.textContent, buttonHidden: button.hidden, buttonSize: [Math.round(b.width), Math.round(b.height)], readingHidden: document.querySelector('.vam-read')?.hidden ?? null
  };
})()`;

async function bookPage(t, name, args, width, height, drive, payloadFile = path.join(root, 'tests/fixtures/sharing/viewer-payload.json'), patchHtml = null) {
  const chrome = findChrome();
  if (!chrome) return t.skip('no Chrome found (set CHROME_BIN)');
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), `vam-share-${name}-`));
  try {
    const out = path.join(directory, `${name}.html`);
    execFileSync(process.execPath, [path.join(root, 'scripts', 'make-share-demo.mjs'), '--out', out, '--lang', 'en', '--payload', payloadFile, ...args], { cwd: root });
    if (patchHtml) fs.writeFileSync(out, patchHtml(fs.readFileSync(out, 'utf8')));
    return await dumpDomLight(chrome, directory, pathToFileURL(out).href, 120000, async send => {
      const tools = pageTools(send);
      await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: width < 700 });
      await tools.reload();
      const shots = process.env.VAM_SHARE_SHOTS;
      const shot = async label => {
        if (!shots) return;
        fs.mkdirSync(shots, { recursive: true });
        fs.writeFileSync(path.join(shots, `${name}-${width}-${label}.png`), Buffer.from((await send('Page.captureScreenshot', { format: 'png' })).data, 'base64'));
      };
      return await drive({ ...tools, send, shot });
    });
  } finally {
    try { fs.rmSync(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); } catch (error) { console.warn(`could not remove temp directory: ${error.message}`); }
  }
}

/** A book payload variant written to a temp file: `change(data)` edits the fixture. */
function variantFile(name, change) {
  const data = payload();
  change(data);
  const file = path.join(os.tmpdir(), `vam-variant-${name}-${process.pid}.json`);
  fs.writeFileSync(file, JSON.stringify(data));
  process.once('exit', () => fs.rmSync(file, { force: true }));
  return file;
}

const NARROW_BAR = `(() => {
  const bar = document.querySelector('.vam-toolbar').getBoundingClientRect();
  const controls = Array.from(document.querySelectorAll('.vam-toolbar button, .vam-toolbar select')).filter(el => getComputedStyle(el).display !== 'none' && el.getClientRects().length);
  return {
    barHeight: Math.round(bar.height), overflow: document.documentElement.scrollWidth - window.innerWidth,
    controls: controls.map(el => { const r = el.getBoundingClientRect(); return { cls: el.className, w: Math.round(r.width), h: Math.round(r.height), inView: r.left >= -0.5 && r.right <= window.innerWidth + 0.5 }; })
  };
})()`;
function assertNarrowBar(bar, where) {
  assert.ok(bar.barHeight <= 56, `bar is one row ${where}: ${bar.barHeight}`);
  assert.ok(bar.overflow <= 0, `no horizontal overflow ${where}: ${bar.overflow}`);
  assert.ok(bar.controls.some(c => /vam-language/.test(c.cls)), `language select is in the bar ${where}`);
  for (const c of bar.controls) assert.ok(c.inView && c.w >= 44 && c.h >= 44, `control ${c.cls} whole and at least 44px ${where}: ${JSON.stringify(c)}`);
}

// ---- Reading page round 2: remembering the place (item 2) and the Aa text size (item 6). Headless Chrome at 375x640, 320x640, 1280x800.
const READ_POSITION = `(() => ({
  hash: location.hash, history: history.length,
  keys: Object.keys(localStorage).filter(key => key.startsWith('vam-read-pos')),
  stored: Object.fromEntries(Object.keys(localStorage).filter(key => key.startsWith('vam-read-pos')).map(key => [key, localStorage.getItem(key)])),
  resume: (() => { const el = document.querySelector('.vam-read-resume'); return el && !el.hidden && el.getClientRects().length ? { text: el.textContent, h: Math.round(el.getBoundingClientRect().height) } : null; })()
}))()`;
/** Makes localStorage throw on every call, in every document the tab loads from now on. */
const BROKEN_STORAGE = `(() => { const boom = () => { throw new DOMException('blocked', 'SecurityError'); }; Storage.prototype.getItem = boom; Storage.prototype.setItem = boom; Storage.prototype.removeItem = boom; })()`;

const SCALE_STATE = `(() => {
  const button = document.querySelector('.vam-read-scale');
  const menu = document.querySelector('.vam-read-scale-menu');
  const bar = document.querySelector('.vam-read-bar').getBoundingClientRect();
  const column = document.querySelector('.vam-read-column').getBoundingClientRect();
  const para = document.querySelector('.vam-read-note p') || document.querySelector('.vam-read-summary');
  const style = getComputedStyle(para);
  const b = button ? button.getBoundingClientRect() : null;
  return {
    button: b ? { w: Math.round(b.width), h: Math.round(b.height), right: Math.round(b.right), inBar: b.top >= bar.top - 0.5 && b.bottom <= bar.bottom + 0.5 && b.left >= 0 && b.right <= innerWidth + 0.5, expanded: button.getAttribute('aria-expanded'), label: button.getAttribute('aria-label'), text: button.textContent } : null,
    menuOpen: !!menu && !menu.hidden && menu.getClientRects().length > 0,
    items: menu ? Array.from(menu.querySelectorAll('[role="menuitemradio"]')).map(el => ({ scale: el.dataset.scale, checked: el.getAttribute('aria-checked'), text: el.textContent, h: Math.round(el.getBoundingClientRect().height), w: Math.round(el.getBoundingClientRect().width) })) : [],
    focus: document.activeElement === button ? 'button' : (document.activeElement?.dataset?.scale ?? document.activeElement?.tagName),
    barHeight: Math.round(bar.height), pageOverflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
    font: parseFloat(style.fontSize), lineRatio: Math.round(parseFloat(style.lineHeight) / parseFloat(style.fontSize) * 100) / 100,
    chapterTitle: parseFloat(getComputedStyle(document.querySelector('.vam-read-chapter-title')).fontSize),
    noteHeading: (() => { const h = document.querySelector('.vam-read-note h1, .vam-read-note h2, .vam-read-note h3'); return h ? parseFloat(getComputedStyle(h).fontSize) : null; })(),
    columnWidth: Math.round(column.width * 10) / 10, stored: (() => { try { return localStorage.getItem('vam-read-scale'); } catch { return 'blocked'; } })(),
    wide: matchMedia('(min-width: 601px)').matches
  };
})()`;

const PANEL_SCALE = `(() => {
  const panel = document.querySelector('.vam-inspector');
  const button = panel.querySelector('.vam-read-scale') || document.querySelector('.vam-toolbar .vam-read-scale');
  const menu = document.querySelector('.vam-inspector-heading .vam-read-scale-menu, .vam-toolbar .vam-read-scale-menu');
  const close = document.querySelector('.vam-bar-close');
  const r = button ? button.getBoundingClientRect() : null;
  const px = (sel, root = panel) => { const el = root.querySelector(sel); return el ? parseFloat(getComputedStyle(el).fontSize) : null; };
  const img = panel.querySelector('.vam-sample-detail img');
  return {
    has: !!button, inToolbar: !!button && !!button.closest('.vam-toolbar'), inHeading: !!button && !!button.closest('.vam-inspector-heading'),
    w: r && Math.round(r.width), h: r && Math.round(r.height), label: button && button.getAttribute('aria-label'), expanded: button && button.getAttribute('aria-expanded'),
    menuOpen: !!menu && !menu.hidden, items: menu ? Array.from(menu.querySelectorAll('[role="menuitemradio"]')).map(el => el.getAttribute('aria-checked')) : [],
    nextIsClose: !!button && (() => { const c = close && !close.hidden ? close : button.closest('.vam-inspector-heading')?.lastElementChild; return !!c && (button.nextElementSibling === c || button.nextElementSibling?.nextElementSibling === c); })(),
    closeButtons: Array.from(document.querySelectorAll('button')).filter(el => el.textContent.trim() === '\u95dc\u9589' || el.classList.contains('vam-bar-close') || el.parentElement?.classList.contains('vam-inspector-heading')).filter(el => el.getClientRects().length && getComputedStyle(el).visibility === 'visible' && !el.classList.contains('vam-read-scale')).length,
    scale: getComputedStyle(panel).getPropertyValue('--vam-read-scale').trim(),
    title: px('h3'), detail: px('.vam-sample-detail'), summary: px('.vam-sample-summary'),
    imgMax: img ? getComputedStyle(img).maxHeight : null, imgW: img ? Math.round(img.getBoundingClientRect().width) : null, panelW: Math.round(panel.getBoundingClientRect().width),
    overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth, panelOverflow: panel.scrollWidth - panel.clientWidth,
    stored: (() => { try { return localStorage.getItem('vam-read-scale'); } catch { return 'blocked'; } })()
  };
})()`;

// ---- Reading page round 2: pictures open full screen, sources fold, a short chapter named by the address stays the current one.
const svgData = (w, h) => 'data:image/svg+xml,' + encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}"><rect width="${w}" height="${h}" fill="#c33"/></svg>`);
function round2Book() {
  return variantFile('round2', data => {
    const set = (id, html) => { data.nodes.find(node => node.id === id).detailHtml = html; };
    set('amino', `<p>Lysine reacts fastest.</p><figure><img src="${svgData(400, 1600)}" alt="Tall alt" width="400" height="1600"><figcaption>Figure caption text</figcaption></figure><p><img src="${svgData(2000, 300)}" alt="Wide alt" width="2000" height="300"></p><p>Lead paragraph.</p><h3>Sources</h3><ul><li>One</li><li>Two</li></ul><ol><li>Three</li></ol><p>Trailing note after sources.</p>`);
    set('caramel', '<p>Sugar browns.</p><h2>References</h2><p>Just prose without a list.</p>');
    set('a2', '<p>Wider pans.</p><h3>來源：</h3><ul><li>A</li></ul><h3>After sources</h3><p>tail text</p>');
  });
}
const NOTE = id => `.vam-read-section[data-read-id="${id}"] .vam-read-note`;
const LIGHTBOX = `(() => {
  const box = document.querySelector('.vam-read-lightbox');
  const open = !!box && !box.hidden && box.getClientRects().length > 0;
  const img = box?.querySelector('img');
  const close = box?.querySelector('button');
  const r = el => { if (!el) return null; const b = el.getBoundingClientRect(); return { l: b.left, t: b.top, r: b.right, b: b.bottom, w: b.width, h: b.height }; };
  const active = document.activeElement;
  return {
    open, box: r(box), img: r(img), close: r(close), natural: img ? [img.naturalWidth, img.naturalHeight] : null,
    bg: box ? getComputedStyle(box).backgroundColor : null, position: box ? getComputedStyle(box).position : null,
    caption: box?.querySelector('.vam-read-lightbox-caption')?.textContent ?? null,
    touch: box ? [box, ...box.querySelectorAll('*')].map(el => getComputedStyle(el).touchAction).filter(value => value === 'none') : [],
    viewportMeta: document.querySelector('meta[name="viewport"]').content,
    boxOverflow: box ? box.scrollWidth - box.clientWidth : 0, pageOverflow: document.documentElement.scrollWidth - innerWidth,
    top: Math.round(document.scrollingElement.scrollTop),
    focus: active?.closest('.vam-read-lightbox') ? 'lightbox' : (active?.getAttribute?.('data-lb') ?? active?.tagName),
    focusAlt: active?.getAttribute?.('alt') ?? null
  };
})()`;

// ---- the ebook reader (`--ebook`): headless Chrome, 375x640 / 320x640 / 1280x800 (plan Validation 3-8)
const ebookPage = (t, name, width, height, drive, payloadFile) => bookPage(t, name, ['--ebook'], width, height, drive, payloadFile);
const EB_PAUSE = ms => new Promise(resolve => setTimeout(resolve, ms));
/** The page number at the bottom as [page, pages]. */
const EB_FOLIO = `(() => { const m = /^(\\d+)\\s*\\/\\s*(\\d+)$/.exec((document.querySelector('.eb-folio')?.textContent ?? '').trim()); return m ? [Number(m[1]), Number(m[2])] : null; })()`;
/** The shown page is the window `.eb-page`; other pages sit above or below it, hidden by its clip. In-page code: `const W = EB_WIN;` then `onWin(r)`. */
const EB_WIN_JS = `const W = document.querySelector('.eb-page').getBoundingClientRect(); const onWin = r => r.width > 0 && r.height > 0 && r.top >= W.top - 1 && r.bottom <= W.bottom + 1 && r.left >= -1 && r.right <= innerWidth + 1;`;
/** In-page: `indentOf(p)` is the visible first-line indent in em: the x of the first character minus the content-box left (no text-indent: a floated ::before makes it). */
const EB_INDENT_JS = `const indentOf = p => { const w = document.createTreeWalker(p, NodeFilter.SHOW_TEXT); let t; while ((t = w.nextNode())) { const k = t.data.length - t.data.trimStart().length; if (k < t.data.length) { const rg = document.createRange(); rg.setStart(t, k); rg.setEnd(t, k + 1); const c = getComputedStyle(p); const left = p.getBoundingClientRect().left + parseFloat(c.paddingLeft) + parseFloat(c.borderLeftWidth); return Math.round((rg.getClientRects()[0].left - left) / parseFloat(c.fontSize) * 10) / 10 + 0; } } return null; };`;
/** Pages, not scrolling: turns pages with the arrow keys until the element's first box is on the shown page (inside the window). */
async function ebShow(evaluate, key, selector) {
  for (let i = 0; i < 80; i++) {
    const away = await evaluate(`(() => { const W = document.querySelector('.eb-page').getBoundingClientRect(); const r = Array.from(document.querySelector(${JSON.stringify(selector)}).getClientRects()).find(r => r.width > 0 || r.height > 0); if (!r) return null; return r.top < W.top - 1 ? -1 : r.top >= W.bottom - 1 ? 1 : 0; })()`);
    if (away === 0) return true;
    if (away === null || away === undefined) return false;
    await key(away > 0 ? 'ArrowRight' : 'ArrowLeft');
    await EB_PAUSE(40);
  }
  return false;
}
/** True when an element has a box on the shown page: inside the window, which lies between the top bar and the page number. */
const EB_ON_PAGE = selector => `(() => { ${EB_WIN_JS} const el = document.querySelector(${JSON.stringify(selector)}); return Array.from(el.getClientRects()).some(onWin); })()`;
/** Walks the book from page 1 to the last page with the arrow keys; `expr` is evaluated on every page and the results are returned in order. */
async function ebWalk(evaluate, key, expr) {
  for (let i = 0; i < 400; i++) {
    const f = await evaluate(EB_FOLIO);
    if (!f || f[0] <= 1) break;
    await key('ArrowLeft');
    await EB_PAUSE(40);
  }
  const out = [];
  for (let i = 0; i < 400; i++) {
    out.push(await evaluate(expr));
    const f = await evaluate(EB_FOLIO);
    if (!f || f[0] >= f[1]) break;
    await key('ArrowRight');
    await EB_PAUSE(60);
  }
  return out;
}
/** In-page: `textLines(all)` lists "textNodeIndex:rectIndex" for every line box of the book's text (all, or only those whole inside the window); license notice and closed details (but not their summary) are skipped. */
const EB_LINES_JS = `${EB_WIN_JS}
  const textLines = all => { const out = []; let i = 0; const w = document.createTreeWalker(document.querySelector('.eb-book'), NodeFilter.SHOW_TEXT); let n;
    while ((n = w.nextNode())) { const idx = i++; const el = n.parentElement; if (!n.data.trim() || el.closest('#vam-license-notice') || (el.closest('details:not([open])') && !el.closest('summary'))) continue;
      const rg = document.createRange(); rg.selectNodeContents(n); Array.from(rg.getClientRects()).forEach((r, j) => { if (r.width > 0 && r.height > 0 && (all || onWin(r))) out.push(idx + ':' + j); }); }
    return out; };
  const imgBoxes = all => Array.from(document.querySelectorAll('.eb-book img')).map((img, i) => [i, img.getBoundingClientRect()]).filter(([, r]) => r.width > 0 && r.height > 0 && (all || onWin(r))).map(([i]) => i);`;
/** In-page: the paragraphs split by the shown page, as { text, shown, lines } (a paragraph with some lines in the window and some outside it). */
const EB_SPLITS = `(() => { ${EB_WIN_JS}
  const out = [];
  for (const p of document.querySelectorAll('.eb-book p:not(.eb-dup)')) {
    if (p.closest('#vam-license-notice, details:not([open])')) continue;
    const rg = document.createRange(); rg.selectNodeContents(p);
    const rects = Array.from(rg.getClientRects()).filter(r => r.width > 0 && r.height > 0).sort((a, b) => a.top - b.top);
    const lines = []; for (const r of rects) { const last = lines[lines.length - 1]; if (last && r.top < last.bottom - 2) { last.top = Math.min(last.top, r.top); last.bottom = Math.max(last.bottom, r.bottom); } else lines.push({ top: r.top, bottom: r.bottom }); }
    const shown = lines.filter(l => l.top >= W.top - 1 && l.bottom <= W.bottom + 1).length;
    if (shown > 0 && shown < lines.length) out.push({ text: p.textContent.slice(0, 30), shown, lines: lines.length});
  }
  return out; })()`;
/** The fixture book: a prologue (the root's note), three chapters, subsections, covers, a figure, sources, two card links. */
function ebookBook() {
  return variantFile('ebook', data => {
    const set = (id, patch) => Object.assign(data.nodes.find(node => node.id === id), patch);
    data.assets.pic = pngDataUri(40, 30, [180, 60, 60]);
    for (const id of ['root', 'heat', 'water', 'salt']) set(id, { cover: { asset: 'image-1' } });
    set('root', { detailHtml: '<p>Prologue text.</p>' });
    set('heat', { detailHtml: '<p><strong>Heat and food</strong></p><p>First paragraph of heat.</p><p><img src="vam-asset:pic" alt="pic one"></p><p>Second paragraph with <a class="vam-node-link" href="#vam-node-maillard">Maillard link</a> and <a class="vam-node-link" href="#vam-node-ghost">Ghost link</a>.</p><h2>Sources</h2><ul><li>A</li><li>B</li></ul><h2>References</h2><p>Prose without a list.</p>' });
    set('maillard', { detailHtml: '<p>Maillard text.</p><h3>Sources:</h3><ul><li>C</li></ul>' });
    set('water', { detailHtml: '<p>Water text.</p>' });
  });
}
const EB_TOP = ['root', 'heat', 'water', 'salt'];
const EB_STATE = `(() => {
  const q = s => Array.from(document.querySelectorAll(s));
  const vis = el => { const r = el.getBoundingClientRect(); const c = getComputedStyle(el); return r.width > 0 && r.height > 0 && c.visibility !== 'hidden' && c.display !== 'none'; };
  const eb = document.querySelector('.eb');
  const run = document.querySelector('.eb-run');
  const top = document.querySelector('.eb-top');
  return { cover: eb.classList.contains('is-cover'), tools: eb.classList.contains('tools-on'), run: run.textContent, runVisible: vis(run), runHeight: run.getBoundingClientRect().height,
    topOpacity: getComputedStyle(top).opacity, topChapter: document.querySelector('.eb-top-chapter').textContent, start: document.querySelector('.eb-start').textContent,
    overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth, active: document.activeElement?.className ?? null };
})()`;
const EB_STRUCTURE = `(() => {
  ${EB_INDENT_JS}
  const q = s => Array.from(document.querySelectorAll(s));
  const scripts = q('script').filter(s => !/json/.test(s.type)).map(s => s.textContent).join('\\n');
  const styles = q('style').map(s => s.textContent).join('\\n');
  const section = id => document.querySelector('.eb-chapter[data-eb-id="' + id + '"]');
  const lines = el => el.innerText.split('\\n').map(s => s.trim());
  const heat = section('heat');
  const para = heat.querySelector('.eb-prose p:not(.eb-dup)');
  const pc = getComputedStyle(para);
  const data = JSON.parse(document.getElementById('vam-ebook').textContent);
  const invite = document.querySelector('.eb-invite');
  const colophon = document.querySelector('.eb-colophon');
  const lastChapter = section('salt');
  const follows = (a, b) => !!(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING);
  const imprint = document.querySelector('.eb-imprint');
  const ic = getComputedStyle(imprint);
  const group = document.querySelector('.eb-notes-group[data-eb-notes-group]');
  const notesLink = heat.querySelector('.eb-notes-link');
  const groupOf = n => q('.eb-notes-group').find(g => g.dataset.ebNotesGroup === n);
  return {
    chapters: q('.eb-chapter').map(s => s.dataset.ebId), subsInside: q('.eb-sub').every(s => !!s.closest('.eb-chapter')) && q('.eb-sub').length > 0,
    subIds: q('.eb-sub').map(s => s.dataset.ebId), subsAreTop: q('.eb-sub').some(s => EB_TOP_IDS.includes(s.dataset.ebId)),
    toc: q('.eb-toc:not(.eb-drawer-toc) .eb-toc-item').map(a => a.dataset.ebGoto), drawerToc: q('.eb-drawer-toc .eb-toc-item').map(a => a.dataset.ebGoto),
    nexts: q('.eb-chapter').map(s => [s.dataset.ebId, s.querySelector('.eb-next')?.dataset.ebGoto ?? null]),
    mapDom: q('.vam-workspace, .vam-node, .vam-toolbar, .vam-stage, .vam-outline, [class*="vam-map"], [class*="vam-edge"], [data-outline-id]').length,
    mapButtons: q('button').filter(b => /map|心智圖/i.test(b.textContent + ' ' + (b.getAttribute('aria-label') ?? '') + ' ' + b.className)).length,
    installVisible: /install vam|安裝 ?vam/i.test(document.body.innerText),
    installCode: /install vam|安裝 ?vam/i.test(scripts + styles), mapCode: /vam-workspace|vam-toolbar|vam-stage|vam-outline|vam-canvas|vam-edge|vam-read-map|(?<!#)vam-node\\b/.test(scripts + styles),
    mapData: ['edges', 'viewport'].filter(k => k in data), nodeXY: data.nodes.some(n => 'x' in n || 'y' in n),
    titleCount: lines(heat).filter(l => l === 'Heat and food').length, dupHidden: heat.querySelectorAll('.eb-dup').length,
    para: { marginTop: pc.marginTop, marginBottom: pc.marginBottom, indent: indentOf(para), fontSize: pc.fontSize, align: pc.textAlign },
    fignums: q('.eb-chapter[data-eb-id="heat"] .eb-fignum').map(e => e.textContent), fignumsWater: q('.eb-chapter[data-eb-id="water"] .eb-fignum').map(e => e.textContent),
    countLine: notesLink?.textContent ?? null, groupCount: groupOf('Chapter 1')?.dataset.ebCount ?? null, groupItems: groupOf('Chapter 1')?.querySelectorAll('li').length ?? null, groupCountWater: groupOf('Chapter 2')?.dataset.ebCount ?? null,
    stayed: heat.querySelector('.eb-prose')?.textContent.includes('Prose without a list.'), sourcesGone: !heat.querySelector('.eb-prose')?.textContent.includes('Sources'),
    imprint: { count: q('.eb-imprint').length, inTitlePage: !!imprint.closest('.eb-titlepage'), inCover: !!imprint.closest('.eb-cover, .eb-cover-text'), position: ic.position, text: imprint.textContent },
    invite: { count: q('.eb-invite').length, afterLast: follows(lastChapter, invite), afterColophon: follows(colophon, invite), link: invite.querySelector('a')?.href ?? null },
    colophon: { title: colophon.querySelector('.eb-col-title').textContent, made: colophon.querySelector('.eb-col-made').textContent, url: colophon.querySelector('.eb-col-url')?.href ?? null, date: colophon.querySelector('.eb-col-date').textContent, license: !!colophon.querySelector('#vam-license-notice'), licenseText: colophon.querySelector('#vam-license-notice')?.textContent.trim().length > 0 },
    bookTitle: document.querySelector('.eb-title').textContent, links: { goto: heat.querySelector('a[data-eb-goto="maillard"]')?.textContent ?? null, ghostLink: !!heat.querySelector('a')?.textContent.includes('Ghost'), ghostText: heat.querySelector('.eb-prose').textContent.includes('Ghost link'), stale: q('a.vam-node-link').length },
    captions: q('.eb-fig .eb-captext').map(e => e.textContent), groups: q('.eb-notes-group').map(g => g.dataset.ebNotesGroup), scale: q('.vam-read-scale-item').length,
    // Paragraph rules per content language: two probe paragraphs (a paragraph that follows a paragraph, with an <em>),
    // measured as English, then with the page language switched to Traditional Chinese; both removed afterwards.
    langRules: (() => {
      const prose = heat.querySelector('.eb-prose'); const lang = document.documentElement.lang;
      const a = document.createElement('p'); a.textContent = 'Probe one.'; const b = document.createElement('p'); b.innerHTML = 'Probe two <em>stress</em>.';
      prose.append(a, b);
      const m = () => { const c = getComputedStyle(b); return { indent: indentOf(b), align: c.textAlign, emphasis: getComputedStyle(b.querySelector('em')).textEmphasisStyle, firstIndent: indentOf(para) }; };
      const en = m(); document.documentElement.lang = 'zh-TW'; const zh = m(); document.documentElement.lang = lang; a.remove(); b.remove();
      return { en, zh };
    })()
  };
})()`.replace('EB_TOP_IDS', JSON.stringify(EB_TOP));

// ---- the ebook as a page-flip reader: one page per screen, page numbers, flips, nested contents (2026-12-05 ebook-pages)
/** The fixture book with long chapters, so they run over several pages, and more figures. */
function ebookPagesBook() {
  return variantFile('ebook-pages', data => {
    const set = (id, patch) => Object.assign(data.nodes.find(node => node.id === id), patch);
    data.assets.pic = pngDataUri(40, 30, [180, 60, 60]);
    data.assets.tall = pngDataUri(300, 900, [60, 120, 60]);
    for (const id of ['root', 'heat', 'water', 'salt']) set(id, { cover: { asset: 'image-1' } });
    const paras = (name, count) => Array.from({ length: count }, (_, i) => `<p>${name} paragraph ${i + 1}. Water moves through food as it cooks, and the cook who knows where it goes can keep a roast juicy and a crust crisp.</p>`).join('');
    set('root', { detailHtml: '<p>Prologue text.</p>' });
    set('heat', { detailHtml: `<p><strong>Heat and food</strong></p><p>First paragraph of heat.</p><p><img src="vam-asset:pic" alt="pic one"></p>${paras('Heat', 12)}<p><img src="vam-asset:tall" alt="tall picture"></p>${paras('Heat late', 6)}` });
    set('maillard', { detailHtml: `${paras('Maillard', 8)}<h3>Sources:</h3><ul><li>C</li></ul>` });
    set('water', { detailHtml: `${paras('Water', 30)}<p><img src="vam-asset:pic" alt="pic water"></p>${paras('Water late', 10)}` });
  });
}
/** What the current page shows: the page box between the visible top chrome and the page number, and per kind of element what lies on it. */
const EB_PAGE_AUDIT = `(() => {
  ${EB_LINES_JS}
  const q = s => Array.from(document.querySelectorAll(s));
  const shown = el => { const c = getComputedStyle(el); return c.display !== 'none' && c.visibility !== 'hidden' && Number(c.opacity) > 0; };
  const onPage = el => Array.from(el.getClientRects()).filter(onWin);
  const heads = ['.eb-run', '.eb-top'].map(s => document.querySelector(s)).filter(el => el && shown(el)).map(el => el.getBoundingClientRect().bottom);
  const folio = document.querySelector('.eb-folio').getBoundingClientRect();
  const box = { top: Math.max(0, ...heads), bottom: folio.top };
  const leaves = q('.eb-pages :is(p, h1, h2, h3, h4, li, figure, .eb-chno, .eb-chlabel, .eb-ornament, .eb-next)').filter(el => !el.closest('.eb-dup') && shown(el) && onPage(el).length);
  const tops = leaves.map(el => Math.min(...onPage(el).map(r => r.top)));
  const openers = q('.eb-opener').filter(el => Array.from(el.getClientRects()).some(r => r.width > 0 && r.bottom > W.top + 1 && r.top < W.bottom - 1)).map(el => { const first = el.firstElementChild; return { id: el.closest('.eb-chapter').dataset.ebId, first: Math.round(Math.min(...onPage(first).map(r => r.top))), minTop: Math.round(Math.min(...tops)) }; });
  const figures = q('.eb-pages figure').filter(el => !el.closest('.eb-dup') && Array.from(el.getClientRects()).some(r => r.bottom > W.top && r.top < W.bottom)).map(el => { const r = el.getBoundingClientRect(); const img = el.querySelector('img').getBoundingClientRect(); return { alt: el.querySelector('.eb-captext')?.textContent ?? '', inside: r.left >= -1 && r.right <= innerWidth + 1 && r.top >= box.top - 1 && r.bottom <= box.bottom + 1 && img.height > 0, rect: [r.left, r.top, r.right, r.bottom].map(Math.round), box }; });
  const textBelow = leaves.filter(el => el.tagName === 'P').flatMap(onPage).filter(r => r.bottom > box.bottom + 1 || r.top < box.top - 1).length;
  const doc = document.scrollingElement;
  return { folio: ${EB_FOLIO}, lines: textLines(false), imgs: imgBoxes(false), openers, figures, textBelow, box, scroll: [doc.scrollHeight, doc.clientHeight, doc.scrollWidth, doc.clientWidth] };
})()`;

/** Front and end matter on the current page: which parts show, the order of the contents page, and the running head. */
const EB_MATTER = `(() => {
  ${EB_WIN_JS}
  const onPage = el => Array.from(el.getClientRects()).some(onWin);
  const has = s => Array.from(document.querySelectorAll(s)).some(onPage);
  const top = s => { const el = document.querySelector(s); return el && onPage(el) ? Math.round(el.getBoundingClientRect().top) : null; };
  return { title: has('.eb-title'), imprint: has('.eb-imprint'), bookTitles: document.querySelectorAll('.eb-booktitle').length,
    contents: [top('.eb-titlepage .eb-toc-hd'), top('.eb-titlepage .eb-start'), top('.eb-titlepage .eb-toc-item')],
    run: document.querySelector('.eb-run').textContent, book: document.querySelector('.eb-title').textContent,
    endTitle: has('.eb-end-title'), colophon: has('.eb-colophon'), invite: has('.eb-invite'), notes: has('.eb-notes'), chapterText: has('.eb-chapter p') };
})()`;

// ---- 圖集 and 圖解書: the book's kind in the file changes the reading layout; no kind, 插圖書 and an unknown value read as before
/** A picture paragraph (picture, caption, source line) and, when given, the paragraph that explains it. */
const kindPicture = (asset, caption, text) => `<p class="vam-picture-paragraph"><img src="vam-asset:${asset}" alt="${asset}"><br>${caption}<br><span class="vam-image-source">Source: Test, CC BY</span></p>${text ? `<p>${text}</p>` : ''}`;
const KIND_SENTENCE = 'The light comes from behind the windows, so anyone who stands up is only a dark line against it. ';
const KIND_FIGURE = '<div class="vam-figure"><svg class="vam-figure-svg" viewBox="0 0 480 140" role="img"><line class="fig-axis" x1="20" y1="100" x2="460" y2="100"></line><rect class="fig-bar-0" x="60" y="40" width="50" height="60"></rect><text class="fig-text-sm" x="85" y="34" text-anchor="middle">12%</text><text class="fig-text" x="85" y="122" text-anchor="middle">1791</text><text class="fig-text-inv" x="85" y="70" text-anchor="middle">7</text></svg></div>';
const KIND_CHART = '<svg id="mmd-1" viewBox="0 0 400 100" width="100%" style="max-width: 400px;" aria-roledescription="flowchart-v2"><text x="10" y="40" style="font-size:16px">A chart</text></svg>';
/** A book with every shape of picture and figure a kind book has: whole groups that fit a page, one that needs a narrower picture, tall and thin pictures, a picture alone, a figure and a chart. */
function kindBookFile() {
  return variantFile('ebook-kind', data => {
    const set = (id, patch) => Object.assign(data.nodes.find(node => node.id === id), patch);
    Object.assign(data.assets, { wide: pngDataUri(300, 200, [180, 60, 60]), sq: pngDataUri(200, 200, [60, 60, 180]), tall: pngDataUri(180, 320, [60, 120, 60]), scroll: pngDataUri(100, 300, [120, 120, 60]), cover: pngDataUri(100, 100, [90, 90, 90]) });
    for (const id of ['root', 'heat', 'water']) set(id, { cover: { asset: 'cover' } });
    set('heat', { detailHtml: `<p>Opening paragraph of the chapter.</p>${kindPicture('wide', 'A harbour at dusk', 'Short text about the harbour.')}${kindPicture('sq', 'The inner courtyard', KIND_SENTENCE.repeat(4))}${kindPicture('tall', 'A very tall window', KIND_SENTENCE.repeat(6))}${kindPicture('wide', 'A picture with no text under it', '')}${kindPicture('scroll', 'A long scroll', KIND_SENTENCE.repeat(2))}${KIND_FIGURE}<p>Diagram | A small bar figure (drawn from this chapter's text)</p><p>${KIND_SENTENCE.repeat(2)}</p>${KIND_CHART}<p>Diagram | A chart (drawn from this chapter's text)</p><p>${KIND_SENTENCE}</p><p>${KIND_SENTENCE.repeat(8)}</p>` });
    set('water', { detailHtml: `${kindPicture('wide', 'Water', KIND_SENTENCE.repeat(3))}${kindPicture('tall', 'Tall water', KIND_SENTENCE)}<p>${KIND_SENTENCE.repeat(10)}</p>` });
  });
}
/** In-page: every element of the book that has a box on the shown page, with its position (relative to the page window), rounded. */
const EB_SNAP = `(() => { ${EB_WIN_JS} const out = [];
  for (const el of document.querySelectorAll('.eb-book *')) { if (el.parentElement.closest('svg')) continue;
    const rs = Array.from(el.getClientRects()).filter(r => r.width > 0 && r.height > 0 && r.bottom > W.top && r.top < W.bottom && r.right > 0 && r.left < innerWidth);
    if (rs.length) out.push([el.tagName, String(el.getAttribute('class') ?? ''), ...rs.map(r => [Math.round(r.left), Math.round(r.top - W.top), Math.round(r.width), Math.round(r.height)])]); }
  return out; })()`;
const EB_SETTLED = `Array.from(document.images).every(img => img.complete)`;
/** In-page: what a new layout changes (the painted frames so far, the book's height, the page count, the narrowed pictures). `evaluate` does not wait for a promise, so the frames are counted in the page. */
const EB_LAYOUT = `(() => { if (window.ebFrames === undefined) { window.ebFrames = 0; const tick = () => { window.ebFrames++; requestAnimationFrame(tick); }; requestAnimationFrame(tick); }
  return { frames: window.ebFrames, look: JSON.stringify([document.querySelector('.eb-book').scrollHeight, (document.querySelector('.eb-folio')?.textContent ?? '').trim(), Array.from(document.querySelectorAll('[style*="--eb-pic-w"]'), el => el.getAttribute('style'))]) }; })()`;
/** Waits until every picture is in and the reader has laid the book out with them: on a busy machine its size watcher can run seconds late. */
async function ebSettle(evaluate) {
  for (let i = 0; i < 300 && !(await evaluate(EB_SETTLED)); i++) await EB_PAUSE(100);
  assert.ok(await evaluate(EB_SETTLED), 'every picture has loaded');
  let last = await evaluate(EB_LAYOUT);
  let same = 0;
  for (let i = 0; i < 150 && same < 3; i++) {
    await EB_PAUSE(200);
    const now = await evaluate(EB_LAYOUT);
    // A look counts only when the page painted two more frames since the last one: without frames nothing can have been laid out again.
    if (now.look !== last.look) { same = 0; last = now; } else if (now.frames >= last.frames + 2) { same++; last = now; }
  }
  assert.equal(same, 3, 'the layout came to rest');
}
async function ebSnapshot(t, name, width, height, args, payloadFile, patchHtml) {
  return bookPage(t, name, ['--ebook', ...args], width, height, async ({ evaluate, key }) => {
    await ebSettle(evaluate);
    const dom = await evaluate(`document.querySelector('.eb').outerHTML`);
    return { dom, pages: await ebWalk(evaluate, key, EB_SNAP) };
  }, payloadFile, patchHtml);
}

/** In-page: for every picture/figure group, its size, its pictures size and whether it has text, measured in the laid-out flow (no turning needed). */
const EB_GROUP_SIZES = `(() => { const flow = document.querySelector('.eb-flow'); const pageH = parseFloat(flow.style.getPropertyValue('--eb-page-h'));
  const ids = [...new Set(Array.from(document.querySelectorAll('.eb-book [data-eb-group]')).map(e => e.getAttribute('data-eb-group')))];
  return { pageH, vw: innerWidth, groups: ids.map(id => { const els = Array.from(document.querySelectorAll('.eb-book [data-eb-group="' + id + '"]')); const top = els[0].getBoundingClientRect().top; const bottom = Math.max(...els.map(e => e.getBoundingClientRect().bottom));
    const pic = els[0].matches('img, svg') ? els[0] : els[0].querySelector('img, svg'); const pr = pic.getBoundingClientRect(); const nat = pic.naturalWidth ? { w: pic.naturalWidth, h: pic.naturalHeight } : { w: pic.viewBox.baseVal.width, h: pic.viewBox.baseVal.height };
    return { id, label: els[0].textContent.trim().slice(0, 24) || els[0].tagName, extent: Math.round(bottom - top), members: els.length, text: els.some(e => e.tagName === 'P' && !e.matches('.vam-picture-paragraph, .eb-note-line')), drawn: pic.tagName.toLowerCase() === 'svg', pic: { w: Math.round(pr.width), h: Math.round(pr.height), nat } }; }) }; })()`;
/** In-page: for every group, which of its members are whole on the shown page and which only touch it. */
const EB_GROUP_PAGE = `(() => { ${EB_WIN_JS} const gs = {};
  for (const el of document.querySelectorAll('.eb-book [data-eb-group]')) { const r = el.getBoundingClientRect(); (gs[el.getAttribute('data-eb-group')] ??= []).push({ touch: r.bottom > W.top + 1 && r.top < W.bottom - 1, whole: r.top >= W.top - 1 && r.bottom <= W.bottom + 1 }); }
  return gs; })()`;
async function ebGroups(t, name, width, height, kind) {
  return bookPage(t, name, ['--ebook', '--kind', kind], width, height, async ({ evaluate, key }) => {
    await ebSettle(evaluate);
    const sizes = await evaluate(EB_GROUP_SIZES);
    const perPage = await ebWalk(evaluate, key, EB_GROUP_PAGE);
    for (const group of sizes.groups) {
      const rows = perPage.map((page, i) => ({ page: i + 1, members: page[group.id] })).filter(row => row.members && row.members.some(m => m.touch));
      group.pages = rows.map(row => row.page);
      group.together = rows.some(row => row.members.length === group.members && row.members.every(m => m.whole));
      // The picture (and its caption and credit lines: every member but the explaining text) whole on one page.
      group.leadWhole = rows.some(row => row.members.slice(0, group.text ? -1 : undefined).every(m => m.whole));
    }
    return sizes;
  }, kindBookFile());
}

// ---- a Mermaid chart in a 圖解書 or 圖集: its own width is a cap, a wide one shrinks to the page, and its labels are not cut or pushed by the reader's paragraph rules
/** A chart as Mermaid leaves it: width 100%, its natural width as max-width, and HTML labels (a paragraph in a span in a div in a foreignObject). */
const kindMermaid = (id, w, h, labels) => `<svg id="${id}" viewBox="0 0 ${w} ${h}" width="100%" style="max-width: ${w}px;" aria-roledescription="flowchart-v2">${labels.map((label, i) => `<g transform="translate(10, ${10 + i * 40})"><foreignObject width="${Math.min(w - 20, 120)}" height="24"><div style="display: table-cell; white-space: nowrap; line-height: 1.5; max-width: 200px; text-align: center;" xmlns="http://www.w3.org/1999/xhtml"><span class="nodeLabel"><p>${label}</p></span></div></foreignObject></g>`).join('')}</svg>`;
/** A chart as Obsidian draws it itself: its natural size only in width, height and viewBox, max-width 100%. */
const kindPele = (id, w, h) => `<svg id="${id}" class="pele pele-flowchart" viewBox="0 0 ${w} ${h}" width="${w}" height="${h}" style="height: auto; max-width: 100%;"><rect width="${w}" height="${h}" fill="none"/><text x="10" y="30">看守塔</text></svg>`;
function kindChartFile() {
  return variantFile('ebook-kind-chart', data => {
    const heat = data.nodes.find(node => node.id === 'heat');
    heat.detailHtml = `<p>Before the charts.</p>${kindMermaid('mmd-narrow', 120, 150, ['牢3囚', 'Watchtower', '看守塔'])}<p>Between the charts.</p>${kindMermaid('mmd-wide', 900, 120, ['牢3囚'])}<p>Obsidian's own.</p>${kindPele('pele-narrow', 120, 150)}${kindPele('pele-wide', 900, 120)}<p>After the charts.</p>`;
  });
}
const CHART_PROBE = `(() => { const prose = document.querySelector('.eb-book .eb-prose'); const pr = prose.getBoundingClientRect(); const cs = getComputedStyle(prose);
  const col = pr.width - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight); const colLeft = pr.left + parseFloat(cs.paddingLeft);
  const box = id => { const r = document.getElementById(id).getBoundingClientRect(); return { w: +r.width.toFixed(1), h: +r.height.toFixed(1), mid: +(r.left + r.width / 2 - (colLeft + col / 2)).toFixed(1) }; };
  const p = document.querySelector('#mmd-narrow p'); const c = getComputedStyle(p); const rg = document.createRange(); rg.selectNodeContents(p); const textW = rg.getBoundingClientRect().width;
  const before = c.textAutospace; p.style.textAutospace = 'no-autospace'; const plainW = rg.getBoundingClientRect().width; p.style.textAutospace = '';
  return { vw: innerWidth, col: +col.toFixed(1), narrow: box('mmd-narrow'), wide: box('mmd-wide'), peleNarrow: box('pele-narrow'), peleWide: box('pele-wide'), label: { margin: c.marginTop + '/' + c.marginBottom, before: getComputedStyle(p, '::before').content, autospace: before, textW: +textW.toFixed(2), plainW: +plainW.toFixed(2), overflow: p.closest('foreignObject').getBoundingClientRect().width } }; })()`;

// ---- a picture of a 圖集 or 圖解書 keeps its own ratio at every width, in every place a figure.eb-fig is made and also when the reader narrows it
/** Portrait covers (chapter opener, subsection cover), a picture alone, a picture with a caption line and text that is too long for the page. */
function kindPortraitFile() {
  return variantFile('ebook-kind-portrait', data => {
    const set = (id, patch) => Object.assign(data.nodes.find(node => node.id === id), patch);
    Object.assign(data.assets, { port: pngDataUri(800, 1200, [60, 120, 60]), thin: pngDataUri(360, 1200, [120, 60, 60]), land: pngDataUri(1200, 800, [60, 60, 180]), cover: pngDataUri(800, 1200, [90, 90, 90]) });
    for (const id of ['root', 'heat', 'water', 'salt', 'maillard', 'sugars', 's1']) set(id, { cover: { asset: 'cover' } });
    const alone = (asset, text) => `<p><img src="vam-asset:${asset}" alt="${asset}"></p><p>Source: Test, CC BY-SA 3.0, Wikimedia Commons</p>${text ? `<p>${text}</p>` : ''}`;
    // Which length makes the reader narrow a picture depends on the machine's fonts: one picture for every length from short to longer than a page.
    const every = Array.from({ length: 14 }, (_, n) => kindPicture('land', `Length ${n + 1}`, KIND_SENTENCE.repeat(n + 1))).join('');
    set('heat', { detailHtml: `${alone('port', KIND_SENTENCE.repeat(2))}${alone('thin', '')}${alone('land', KIND_SENTENCE)}${kindPicture('port', 'A portrait with a caption line', KIND_SENTENCE.repeat(9))}${kindPicture('thin', 'A thin one', KIND_SENTENCE.repeat(9))}${alone('port', KIND_SENTENCE.repeat(12))}${kindPicture('land', 'A landscape with a caption line', KIND_SENTENCE.repeat(4))}${alone('land', KIND_SENTENCE.repeat(4))}${every}` });
  });
}

const EB_PICTURE_RATIOS = `(() => Array.from(document.querySelectorAll('.eb-book .eb-fig img, .eb-book p.vam-picture-paragraph > img')).map(img => { const r = img.getBoundingClientRect(); return { where: (img.closest('.eb-opener-fig') ? 'opener ' : img.closest('.eb-sub') ? 'sub ' : '') + (img.getAttribute('alt') || 'cover'), own: +(img.naturalWidth / img.naturalHeight).toFixed(3), box: r.height ? +(r.width / r.height).toFixed(3) : 0, w: Math.round(r.width), h: Math.round(r.height), narrowed: !!img.closest('[style*="--eb-pic-w"]') }; }).filter(p => p.h > 0))()`;

// ---- the height a picture is narrowed for counts the heading that stays with it; a chart or figure taller than the page shrinks as a whole
const EB_HEADED_GROUPS = `(() => { const flow = document.querySelector('.eb-flow'); const pageH = parseFloat(flow.style.getPropertyValue('--eb-page-h'));
  const heads = 'h1, h2, h3, h4, h5, h6, p.eb-bold-head, .eb-subtitle';
  const leads = Array.from(document.querySelectorAll('.eb-book [data-eb-group]')).filter(el => el.previousElementSibling?.getAttribute('data-eb-group') !== el.getAttribute('data-eb-group'));
  return { pageH, groups: leads.map(lead => { const id = lead.getAttribute('data-eb-group'); const members = Array.from(document.querySelectorAll('.eb-book [data-eb-group="' + id + '"]')); const bottom = Math.max(...members.map(e => e.getBoundingClientRect().bottom));
    let top = lead.getBoundingClientRect().top; let head = lead.previousElementSibling; let headed = false; while (head && head.matches(heads)) { top = head.getBoundingClientRect().top; head = head.previousElementSibling; headed = true; }
    return { label: lead.textContent.trim().slice(0, 20), headed, narrowed: lead.style.getPropertyValue('--eb-pic-w') !== '', extent: Math.round(bottom - lead.getBoundingClientRect().top), withHead: Math.round(bottom - top) }; }) }; })()`;
function kindHeadedFile() {
  return variantFile('ebook-kind-headed', data => {
    Object.assign(data.assets, { land: pngDataUri(1200, 800, [60, 60, 180]) });
    const heat = data.nodes.find(node => node.id === 'heat');
    heat.detailHtml = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 12].map(n => `<h3>Heading ${n}</h3>${kindPicture('land', `Caption ${n}`, KIND_SENTENCE.repeat(n))}<p>${KIND_SENTENCE.repeat(3)}</p>`).join('');
  });
}

function kindTallFile() {
  return variantFile('ebook-kind-tall', data => {
    const heat = data.nodes.find(node => node.id === 'heat');
    const tallFigure = '<div class="vam-figure" id="fig-tall"><svg class="vam-figure-svg" viewBox="0 0 480 900" role="img"><rect class="fig-bar-0" x="60" y="40" width="50" height="800"></rect><text class="fig-text" x="85" y="34" text-anchor="middle">12%</text></svg></div>';
    heat.detailHtml = `<p>Before.</p>${tallFigure}<p>Diagram | A tall figure (drawn from this chapter's text)</p><p>Between.</p>${kindPele('pele-tall', 300, 800)}<p>Between.</p>${kindMermaid('mmd-tall', 200, 800, ['牢3囚'])}<p>${KIND_SENTENCE.repeat(3)}</p>${kindPele('pele-fits', 120, 100)}<p>After.</p>`;
  });
}
const EB_TALL = `(() => { ${EB_WIN_JS}
  const flow = document.querySelector('.eb-flow'); const pageH = parseFloat(flow.style.getPropertyValue('--eb-page-h'));
  const prose = document.querySelector('.eb-book .eb-prose'); const cs = getComputedStyle(prose); const pr = prose.getBoundingClientRect();
  const colMid = pr.left + parseFloat(cs.paddingLeft) + (pr.width - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight)) / 2;
  const one = (id, sel) => { const svg = document.querySelector(sel); const r = svg.getBoundingClientRect(); const vb = svg.viewBox.baseVal; const k = Math.min(r.width / vb.width, r.height / vb.height);
    return { id, pageH, boxH: +r.height.toFixed(1), drawnW: +(vb.width * k).toFixed(1), drawnH: +(vb.height * k).toFixed(1), ratio: +(vb.width / vb.height).toFixed(3), mid: +(r.left + r.width / 2 - colMid).toFixed(1) }; };
  return [one('fig-tall', '#fig-tall svg'), one('pele-tall', '#pele-tall'), one('mmd-tall', '#mmd-tall'), one('pele-fits', '#pele-fits')]; })()`;
const EB_TALL_PAGES = `(() => { ${EB_WIN_JS} const out = {};
  for (const sel of ['#fig-tall', '#pele-tall', '#mmd-tall', '#pele-fits']) { const r = document.querySelector(sel).getBoundingClientRect(); out[sel] = r.bottom > W.top + 1 && r.top < W.bottom - 1 ? { whole: r.top >= W.top - 1 && r.bottom <= W.bottom + 1 } : null; }
  return out; })()`;

// ---- 圖集: one scrolling page (experiences/sharing/ebook/atlas.ts), or one section at a time (atlas-pager.ts)
const ATLAS_WEB = 'https://upload.example.test/a.jpg';
/** Waits until every picture has loaded or failed and the sections have taken their shape from them. */
async function atlasSettle(evaluate) {
  for (let i = 0; i < 100 && !(await evaluate(EB_SETTLED)); i++) await EB_PAUSE(100);
  await EB_PAUSE(500);
}
/** A book with pictures of every shape (wide, square, tall, thin, a web one that does not load) and a flowchart, under chapters with covers. */
function atlasPictureFile() {
  return variantFile('atlas-pictures', data => {
    Object.assign(data.assets, { wide: pngDataUri(300, 200, [180, 60, 60]), sq: pngDataUri(200, 200, [60, 60, 180]), tall: pngDataUri(180, 320, [60, 120, 60]), thin: pngDataUri(100, 400, [120, 120, 60]), strip: pngDataUri(600, 100, [60, 120, 120]), cover: pngDataUri(160, 240, [90, 90, 90]) });
    for (const id of ['root', 'heat', 'water']) Object.assign(data.nodes.find(node => node.id === id), { cover: { asset: 'cover' } });
    const picture = (asset, note) => `<p class="vam-picture-paragraph"><img src="vam-asset:${asset}" alt="${asset}"><br>${note}</p>`;
    const pele = '<svg id="pele-chart" class="pele pele-flowchart" viewBox="0 0 400 120" width="400" height="120" style="height: auto; max-width: 100%;"><rect id="pele-box" x="20" y="20" width="160" height="60" style="fill: var(--pele-surface)"/><text id="pele-label" x="40" y="55" style="fill: var(--pele-fg)">Flow label</text></svg>';
    data.nodes.find(node => node.id === 'heat').detailHtml = `<h3>One</h3>${picture('wide', 'Caption')}<p>Text one. ${KIND_SENTENCE}</p><h3>Two</h3>${picture('tall', 'Caption')}<p>Text two.</p><h3>Three</h3>${picture('sq', 'Caption')}<p>Text three.</p><h3>Four</h3>${picture('thin', 'Caption')}<p>Text four.</p><h3>Five</h3>${picture('strip', 'Caption')}<p>Text five.</p><h3>Six</h3><p><img src="${ATLAS_WEB}" alt="web"></p><p>Text six.</p><h3>Seven</h3><p>Text seven.</p>${pele}<p>Text after the chart.</p>${kindMermaid('mmd-atlas', 700, 80, ['Label'])}`;
    data.nodes.find(node => node.id === 'water').detailHtml = `${picture('tall', 'Caption')}<p>Water text.</p>`;
  });
}
const ATLAS_PICTURES = `(() => ({ vw: innerWidth, vh: innerHeight, scrollW: document.documentElement.scrollWidth, at: !!document.querySelector('main.at'), eb: !!document.querySelector('.eb'), paged: !!document.querySelector('main.at.at-paged'),
  charts: Array.from(document.querySelectorAll('main.at svg')).map(svg => Math.round(svg.getBoundingClientRect().right)),
  plate: getComputedStyle(document.querySelector('#mmd-atlas')).backgroundColor,
  images: Array.from(document.querySelectorAll('main.at img')).map(img => { const r = img.getBoundingClientRect(); return { alt: img.alt, web: /^https?:/.test(img.getAttribute('src')), policy: img.getAttribute('referrerpolicy'), fit: getComputedStyle(img).objectFit, nw: img.naturalWidth, nh: img.naturalHeight, w: r.width, h: r.height }; }) }))()`;

const ATLAS_SOURCE_WORDS = {
  en: { sources: 'Sources', source: 'Source:', ask: 'Which would you rather keep?', answers: ['The crust.', 'The juice.'], title: 'Heat and food' },
  ja: { sources: '出典', source: '出典：', ask: 'どちらを残しますか。', answers: ['皮。', '汁。'], title: '熱と食べ物' }
};
/** The note of the chapter the credit cases live in; the English and the Japanese text have the same shape, as a translation has. */
function atlasCreditHtml(words, bracket) {
  const { sources, source } = words;
  return `<h2>Opening</h2>`
    + `<p class="vam-picture-paragraph"><img src="${ATLAS_WEB}" alt="alpha"><br>A caption<br>${source}<a href="https://credit.example.test/alpha">Alpha Credit</a></p><p>Text one.</p>`
    + `<p class="vam-picture-paragraph"><img src="${ATLAS_WEB}" alt="beta"><br>${source}Beta Credit</p><p>Text two.</p>`
    + `<p><img src="${ATLAS_WEB}" alt="gamma"></p><p>${source}Gamma Credit</p><p>Text three.</p>`
    + `<p class="vam-picture-paragraph"><img src="${ATLAS_WEB}" alt="delta"><br>${source}<a href="https://article.example.test/delta">Delta Article</a></p>`
    + `<p class="vam-picture-paragraph"><img src="${ATLAS_WEB}" alt="epsilon"><br>${source}<a href="https://list.example.test/epsilon">Epsilon Photo</a></p>`
    + `<p><img src="https://zeta-host.example.test/z.jpg" alt="zeta"></p>`
    + `<p><a href="https://page.example.test/eta"><img src="${ATLAS_WEB}" alt="eta"></a></p><p>${source}Eta Credit</p>`
    + `<table><thead><tr><th>A</th><th>B</th></tr></thead><tbody><tr><td>1</td><td>2</td></tr></tbody></table><p>${source}Theta Credit</p>`
    + (bracket ? `<p>The sky is blue（來源：<a href="https://report.example.test/iota">Iota Report</a>） and the sentence stays.</p>` : '<p>The sky is blue and the sentence stays.</p>')
    + `<blockquote><p>${words.ask}</p><ul>${words.answers.map(answer => `<li>${answer}</li>`).join('')}</ul></blockquote>`
    + `<h2>${sources}</h2><ul><li><a href="https://article.example.test/delta">Delta Article</a></li><li>Picture "epsilon": <a href="https://list.example.test/epsilon">Epsilon Photo</a></li></ul>`;
}
function atlasCreditsFile(language) {
  return variantFile(`atlas-credits-${language}`, data => {
    const set = (id, patch) => Object.assign(data.nodes.find(node => node.id === id), patch);
    set('heat', { detailHtml: atlasCreditHtml(ATLAS_SOURCE_WORDS.en, language === 'en') });
    set('water', { title: '你會說「不要！」，還是沉默？', detailHtml: '<p>Water text.</p><blockquote><p>你會說「不要！」，還是沉默？</p></blockquote>' });
    set('salt', { detailHtml: '<p>Salt text.</p><blockquote><p>Stay hungry, stay foolish.</p></blockquote>', links: ['https://card.example.test/salt'] });
    if (language === 'ja') {
      data.contentLanguage = 'en';
      data.languages = ['en', 'ja'];
      data.defaultLanguage = 'ja';
      data.translations = { ja: { title: data.title } };
      data.nodes.find(node => node.id === 'heat').translations = { ja: { title: ATLAS_SOURCE_WORDS.ja.title, summary: '熱', detailHtml: atlasCreditHtml(ATLAS_SOURCE_WORDS.ja, false) } };
    }
  });
}
/** In-page: what stands before the Sources section and what is in it, and the order of the sections and their questions. */
const ATLAS_CREDITS = `(() => { const main = document.querySelector('main.at'); const end = main.querySelector('.at-sources'); const before = main.cloneNode(true); before.querySelector('.at-sources').remove(); before.querySelectorAll('.at-bar, .at-language-box').forEach(el => el.remove());
  const hint = el => el ? el.textContent.trim() : null;
  const sections = Array.from(main.children).filter(el => el.tagName === 'SECTION').map(el => ({ kind: el.className.split(' ')[0], id: el.id, text: el.textContent.trim().slice(0, 30), buttons: Array.from(el.querySelectorAll('.at-answers button'), b => b.textContent) }));
  return { lang: document.documentElement.lang, heading: hint(main.querySelector('#heat h2')), before: { text: before.textContent, lines: before.querySelectorAll('.vam-image-source').length, links: Array.from(before.querySelectorAll('a'), a => a.getAttribute('href')).filter(h => !h.startsWith('#')), httpText: /https?:\\/\\//.test(before.textContent) },
    inside: { text: end.textContent, links: Array.from(end.querySelectorAll('a'), a => a.getAttribute('href')) },
    sections, salt: before.querySelector('#salt .at-text blockquote')?.textContent ?? null, saltLinkRow: !!end.querySelector('.vam-inspector-links'),
    waterHeading: main.querySelector('#water h2')?.textContent ?? null, questions: Array.from(main.querySelectorAll('.at-question'), q => q.textContent) }; })()`;
/** The same checks for the original and for a translation: every credit is on the last page, none before it. */
function assertAtlasCredits(report, words, label) {
  const seen = `${label}: ${JSON.stringify(report)}`;
  const before = report.before;
  assert.ok(!/(Source|來源|出處|出典)\s*[:：]/.test(before.text), `no source line before the last page: ${seen}`);
  assert.equal(before.lines, 0, `no automatic source line before the last page: ${seen}`);
  assert.deepEqual(before.links, [], `no source link before the last page: ${seen}`);
  assert.equal(before.httpText, false, `no web address before the last page: ${seen}`);
  const inside = report.inside;
  for (const credit of ['Alpha Credit', 'Beta Credit', 'Gamma Credit', 'Delta Article', 'Epsilon Photo', 'Eta Credit', 'Theta Credit', 'zeta-host.example.test']) assert.ok(inside.text.includes(credit), `${credit} is on the last page: ${seen}`);
  for (const href of ['https://credit.example.test/alpha', 'https://article.example.test/delta', 'https://list.example.test/epsilon', 'https://card.example.test/salt']) assert.ok(inside.links.includes(href), `${href} is on the last page: ${seen}`);
  assert.ok(inside.links.some(href => href.startsWith('https://zeta-host.example.test/')), `the automatic source line of a picture is on the last page: ${seen}`);
  assert.equal(inside.links.filter(href => href === 'https://list.example.test/epsilon').length, 1, `a picture already listed with the same link is not added twice: ${seen}`);
  assert.ok(before.text.includes('The sky is blue') && before.text.includes('the sentence stays'), `the sentence stays: ${seen}`);
}

const ATLAS_STATE = `(() => { const main = document.querySelector('main.at'); const sections = Array.from(main.children).filter(el => el.tagName === 'SECTION');
  return { paged: main.classList.contains('at-paged'), n: sections.length, shown: sections.map((el, i) => [el, i]).filter(([el]) => getComputedStyle(el).display !== 'none').map(([, i]) => i), count: main.querySelector('.at-count').textContent, stored: localStorage.getItem('vam-atlas-mode'), scrollY: Math.round(scrollY),
    contents: sections.findIndex(el => el.classList.contains('at-contents')), water: sections.findIndex(el => el.id === 'water'), size: getComputedStyle(main).fontSize }; })()`;
const ATLAS_TOP = index => `Math.round(Array.from(document.querySelector('main.at').children).filter(el => el.tagName === 'SECTION')[${index}].getBoundingClientRect().top)`;

module.exports = { assert, fs, os, path, execFileSync, spawn, pathToFileURL, test, load, root, plain, reapIfOrphaned, buildSync, releaseBuild, html, bundle, text, uiModule, scan, edge, parseMap, language, viewerDetail, topicLinks, dictionaries, build, cssTools, read, payload, levelOnePayload, writeLevelOne, LANGUAGES, INSTALL_URL, SVG_NAMESPACE, forbiddenFor, pick, settled, dumpDomLight, findChrome, pageTools, depthsOf, TOGGLE, CONTRAST_PROBE, imageData, zlib, pngDataUri, NODE_BASE, ringPayload, pageOf, withChrome, BOXES, rootedPayload, ROOTED_STATE, ROOTED_COLOURS, nestedPayload, NESTED_STATE, TITLE_FIT, BAR_PARTS, TITLE_FIT_MESSAGE, onlyVamCustomProperties, ringFixture, RING_ROOT, ringSample, runRingSample, ringShape, driveRingSample, mapAnswer, near, assertRingSample, coverFoldPayload, OVERLAPS, ACT_THEN_SNAPSHOT, scaleOf, SCREEN_RECT, MENU_ITEM, drift, VNode, videoFixture, PHONE_BAR, PHONE_NOTE, BOOK_ORDER, BOOK_TITLES, READING_AUDIT, READING_STATE, MAP_STATE, bookPage, variantFile, NARROW_BAR, assertNarrowBar, READ_POSITION, BROKEN_STORAGE, SCALE_STATE, PANEL_SCALE, svgData, round2Book, NOTE, LIGHTBOX, ebookPage, EB_PAUSE, EB_FOLIO, EB_WIN_JS, EB_INDENT_JS, ebShow, EB_ON_PAGE, ebWalk, EB_LINES_JS, EB_SPLITS, ebookBook, EB_TOP, EB_STATE, EB_STRUCTURE, ebookPagesBook, EB_PAGE_AUDIT, EB_MATTER, kindPicture, KIND_SENTENCE, KIND_FIGURE, KIND_CHART, kindBookFile, EB_SNAP, EB_SETTLED, EB_LAYOUT, ebSettle, ebSnapshot, EB_GROUP_SIZES, EB_GROUP_PAGE, ebGroups, kindMermaid, kindPele, kindChartFile, CHART_PROBE, kindPortraitFile, EB_PICTURE_RATIOS, EB_HEADED_GROUPS, kindHeadedFile, kindTallFile, EB_TALL, EB_TALL_PAGES, ATLAS_WEB, atlasSettle, atlasPictureFile, ATLAS_PICTURES, ATLAS_SOURCE_WORDS, atlasCreditHtml, atlasCreditsFile, ATLAS_CREDITS, assertAtlasCredits, ATLAS_STATE, ATLAS_TOP };
