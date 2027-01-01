// P6: the floating toolbar must not cover the canvas origin, and keyboard navigation must not write the viewport.
// Also the map canvas chrome: connection-check button, selection bar, empty-map hint, text direction, selection prune, hover wrap.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const support = require('./support.cjs');
const { obsidian, DEFAULT_SETTINGS } = support;
const { load } = require('./support-replay.cjs');
// Sets the selection through the selection module: mode on or off, then the ticked topics; the picked topic is kept.
const setSelection = (view, mode, ids = [...view.selection.state.multiSelected]) => {
  const s = view.selection, keep = s.state.selected;
  if (s.state.multiSelectMode !== mode) s.toggleMultiSelect();
  s.setSelected(keep);
  return s.replaceMulti(ids);
};

const root = path.join(__dirname, '..');
const read = file => fs.readFileSync(path.join(root, file), 'utf8');
const css = read('styles.css');
const rule = selector => css.split('\n').find(line => line.startsWith(selector + ' {')) || '';

function fakeEl(tag = 'div', init = {}) {
  return { tag, children: [], attrs: { ...(init.attr || {}) }, classes: new Set(), text: init.text, disabled: false, handlers: new Map(),
    createDiv(v) { return this.createEl('div', typeof v === 'string' ? { cls: v } : v); },
    createSpan(v) { return this.createEl('span', typeof v === 'string' ? { cls: v } : v); },
    createEl(name, v = {}) { const c = fakeEl(name, v); this.children.push(c); return c; },
    setAttr(k, v) { this.attrs[k] = v; }, addClass(...n) { n.forEach(x => this.classes.add(x)); },
    addEventListener(name, h) { this.handlers.set(name, h); } };
}
function bareView(plugin, extra = {}) {
  const { VisualAgentMapView } = load('experiences/visual-map/view.ts', { obsidian: { ...obsidian, Component: class {}, MarkdownRenderChild: class {} } }, { window: { setTimeout, clearTimeout }, CSS: { escape: s => s } });
  return Object.assign(Object.create(VisualAgentMapView.prototype), { plugin, renderingCard: false, selection: new (load('experiences/visual-map/topic-selection.ts').TopicSelection)(), ...extra });
}

const inset = load('experiences/visual-map/viewport-inset.ts');

test('inset is the measured toolbar bottom below the canvas top plus 8px, and 0 when not laid out', () => {
  assert.equal(inset.insetFromRects(100, { top: 112, bottom: 150 }), 58);
  assert.equal(inset.insetFromRects(100, { top: 112, bottom: 190.2 }), 99, 'a wrapped toolbar is taller; fractions round up');
  assert.equal(inset.insetFromRects(100, { top: 0, bottom: 0 }), 0);
  assert.equal(inset.insetFromRects(100, undefined), 0);
});

test('initial viewport: only the untouched default is lifted; a user viewport stays', () => {
  assert.deepEqual({ ...inset.initialViewport({ x: 40, y: 40, zoom: 1 }, 58) }, { x: 40, y: 58, zoom: 1 });
  assert.deepEqual({ ...inset.initialViewport({ x: 40, y: 40, zoom: 1 }, 30) }, { x: 40, y: 40, zoom: 1 });
  const moved = { x: 40, y: 12, zoom: 1 };
  assert.equal(inset.initialViewport(moved, 99), moved);
});

test('a card at the origin sits below the toolbar after the initial viewport, focus and show all', () => {
  const tools = 58;
  for (const [width, height, toolsInset] of [[1280, 800, tools], [380, 700, 99]]) {
    const size = { width, height };
    const initial = inset.initialViewport({ x: 40, y: 40, zoom: 1 }, toolsInset);
    assert.ok(initial.y >= toolsInset, `initial ${width}`);
    const focus = inset.focusViewport({ x: 0, y: 0, zoom: 1 }, { x: 140, y: 80 }, size, toolsInset);
    assert.ok(focus.y + 80 - 80 >= 0 && focus.y + 80 > toolsInset, 'card centre is below the toolbar');
    const fit = inset.fitViewport({ minX: 0, minY: 0, maxX: 280, maxY: 180 }, size, toolsInset);
    assert.ok(fit.y >= toolsInset, `fit top ${fit.y} >= ${toolsInset} at ${width}`);
    assert.ok(fit.y + 180 * fit.zoom <= height, 'fit bottom stays in the canvas');
    const tall = inset.fitViewport({ minX: 0, minY: 0, maxX: 800, maxY: 1500 }, size, toolsInset);
    assert.ok(tall.y >= toolsInset && tall.y + 1500 * tall.zoom <= height + 1e-6);
  }
});

const notices = [];
const shown = [];
function makeView(timers = { setTimeout, clearTimeout }) {
  const { VisualAgentMapView } = load('experiences/visual-map/view.ts', { obsidian: { ...obsidian, Component: class {}, MarkdownRenderChild: class {}, Notice: class { constructor(message) { notices.push(message); shown.push(this); } hide() { this.hidden = true; } } } }, { window: timers, ...timers, CSS: { escape: s => s } });
  const writes = [];
  const view = Object.create(VisualAgentMapView.prototype);
  view.selection = new (load('experiences/visual-map/topic-selection.ts').TopicSelection)();
  const nodes = [
    { id: 'a', path: 'a.md', parentId: null, x: 0, y: 0 },
    { id: 'b', path: 'b.md', parentId: 'a', x: 400, y: 2000 }
  ];
  Object.assign(view, { map: { nodes, viewport: { x: 40, y: 40, zoom: 1 } }, plugin: { repo: { updateMap: async (...args) => { writes.push(args); }, updateViewport(path, viewport) { return this.updateMap(path, map => { map.viewport = viewport; }); } }, mutate: async fn => { await fn(); } }, contentEl: { querySelector: selector => (selector === '.vam-map-tools' ? { getBoundingClientRect: () => ({ top: 12, bottom: 50 }) } : null) }, path: 'Map.md', viewportTimer: null, viewportQueued: false, history: {} });
  Object.assign(view.mapCanvas ??= {}, { cardEls: new Map(), summaryEls: new Map(), viewportEl: { clientWidth: 1000, clientHeight: 600, getBoundingClientRect: () => ({ left: 0, top: 0, right: 1000, bottom: 600 }) }, stageEl: { style: {}, querySelector: () => null } });
  view.selection.setSelected('a');
  view.mapCanvas.cardEls.set('b', { getBoundingClientRect: () => ({ left: 400, right: 680, top: 2000, bottom: 2180 }), focus() {} });
  view.keyboardNav.canvasNodes = () => nodes;
  view.mapCamera.transform = () => {};
  view.selectionState.selectMapNode = node => { view.selection.setSelected(node.id); };
  return { view, writes, nodes };
}

const flush = () => new Promise(resolve => setTimeout(resolve, 700));

test('arrow-key navigation moves the camera in memory and writes nothing to Map.md', async () => {
  const { view, writes, nodes } = makeView();
  const before = view.map.viewport.y;
  view.keyboardNav.moveKeyboardFocus(nodes[1]); // off screen: the camera follows
  assert.notEqual(view.map.viewport.y, before, 'camera followed the card');
  assert.equal(view.mapCamera.viewportTimer, null, 'no save was scheduled');
  await flush();
  assert.equal(writes.length, 0, 'zero Map.md writes');
});

test('mouse-driven focus and Show all still persist the viewport', async () => {
  const { view, writes, nodes } = makeView();
  view.mapCamera.focusNode(nodes[1]);
  await flush();
  assert.equal(writes.length, 1, 'focusNode persists');
  const second = makeView();
  second.nodes[1].y = 300;
  second.view.mapCamera.fit();
  await flush();
  assert.equal(second.writes.length, 1, 'Show all persists');
  assert.ok(second.view.map.viewport.y >= 58, 'Show all leaves the toolbar inset');
});

test('pending viewport flush claims the timer before writing and never writes twice', async () => {
  const { view } = makeView();
  let writes = 0;
  let release;
  const gate = new Promise(resolve => { release = resolve; });
  view.mapCamera.persistViewport = async () => {
    assert.equal(view.mapCamera.viewportTimer, null);
    writes++;
    await gate;
  };
  await view.mapCamera.flushPendingViewport();
  assert.equal(writes, 0);
  view.mapCamera.viewportTimer = setTimeout(() => assert.fail('flushed timer fired'), 60000);
  try {
    const first = view.mapCamera.flushPendingViewport();
    await view.mapCamera.flushPendingViewport();
    assert.equal(writes, 1);
    release();
    await first;
  } finally {
    if (view.mapCamera.viewportTimer !== null) clearTimeout(view.mapCamera.viewportTimer);
  }
});

test('pending viewport flush propagates a write failure without leaving the timer armed', async () => {
  const { view } = makeView();
  view.mapCamera.persistViewport = async () => { throw new Error('write failed'); };
  view.mapCamera.viewportTimer = setTimeout(() => assert.fail('flushed timer fired'), 60000);
  try {
    await assert.rejects(view.mapCamera.flushPendingViewport(), /write failed/);
    assert.equal(view.mapCamera.viewportTimer, null);
  } finally {
    if (view.mapCamera.viewportTimer !== null) clearTimeout(view.mapCamera.viewportTimer);
  }
});

// A hand-driven clock: the debounce is checked by moving time, not by waiting for it.
function manualClock() {
  let now = 0, next = 1;
  const due = new Map();
  return {
    setTimeout(fn, ms) { const id = next++; due.set(id, { at: now + ms, fn }); return id; },
    clearTimeout(id) { due.delete(id); },
    advance(ms) {
      now += ms;
      for (const [id, timer] of [...due].sort((a, b) => a[1].at - b[1].at)) {
        if (timer.at > now) continue;
        due.delete(id);
        timer.fn();
      }
    }
  };
}

test('B viewport debounce: 20 zoom steps 300 ms apart write Map.md once, about 500 ms after the last one', async () => {
  const clock = manualClock();
  const { view, writes } = makeView(clock);
  for (let i = 0; i < 20; i++) {
    view.map.viewport = { x: 40, y: 40, zoom: 1 + i / 20 };
    view.mapCamera.saveViewport();
    clock.advance(300);
    await new Promise(resolve => setImmediate(resolve));
  }
  assert.equal(writes.length, 0, 'nothing written while the zoom continues');
  clock.advance(200);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(writes.length, 1, 'one write once the zoom stops');
});

test('B viewport debounce: closing the view writes the last pending viewport at once', async () => {
  const clock = manualClock();
  const { view, writes } = makeView(clock);
  const stored = {};
  view.plugin.repo.updateMap = async (path, change) => { writes.push(path); change(stored); };
  view.map.viewport = { x: 7, y: 8, zoom: 1.5 };
  view.mapCamera.saveViewport();
  await view.mapCamera.flushPendingViewport();
  assert.equal(writes.length, 1);
  assert.deepEqual({ ...stored.viewport }, { x: 7, y: 8, zoom: 1.5 }, 'the last viewport is not lost');
  clock.advance(1000);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(writes.length, 1, 'the cancelled timer writes nothing more');
});

test('B viewport debounce: unload writes a viewport still in its wait, and one already queued behind other work', async () => {
  const clock = manualClock();
  const waiting = makeView(clock);
  waiting.view.plugin.viewportsPending = new Set();
  waiting.view.map.viewport = { x: 1, y: 2, zoom: 1.25 };
  waiting.view.mapCamera.saveViewport();
  assert.ok(waiting.view.plugin.viewportsPending.has(waiting.view.mapCamera));
  waiting.view.mapCamera.flushViewportOnUnload();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(waiting.writes.length, 1, 'the debounced viewport is written at unload');
  assert.equal(waiting.view.plugin.viewportsPending.size, 0);
  clock.advance(1000);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(waiting.writes.length, 1, 'its cancelled timer writes nothing more');

  const queued = makeView(clock);
  queued.view.plugin.mutate = () => new Promise(() => {}); // the queue is busy and never reaches this write
  queued.view.mapCamera.saveViewport();
  clock.advance(500);
  assert.equal(queued.view.mapCamera.viewportQueued, true);
  queued.view.mapCamera.flushViewportOnUnload();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(queued.writes.length, 1, 'the queued viewport is written at unload, not lost behind the queue');
});

test('viewport persistence stamps only the map whose path was written', async () => {
  const { view } = makeView();
  view.map.aim = {};
  const old = view.map;
  let release;
  const gate = new Promise(resolve => { release = resolve; });
  let writtenPath;
  const stored = { viewport: null };
  view.plugin.repo.updateMap = async (path, change) => {
    writtenPath = path;
    change(stored);
    await gate;
    return { aim: { contentLanguage: 'en' }, outputLanguage: 'en' };
  };
  const write = view.mapCamera.persistViewport();
  view.path = 'Other.md';
  view.map = { ...old, aim: {}, viewport: { x: 9, y: 9, zoom: 2 } };
  release();
  await write;
  assert.equal(writtenPath, 'Map.md');
  assert.deepEqual({ ...stored.viewport }, { x: 40, y: 40, zoom: 1 });
  assert.equal(view.map.aim.contentLanguage, undefined);
  assert.equal(view.map.outputLanguage, undefined);
  await view.mapCamera.persistViewport();
  assert.equal(view.map.aim.contentLanguage, 'en');
  assert.equal(view.map.outputLanguage, 'en');
});

test('Bug bash E #23: Show all and the branch frame use the width a card was resized to, not 280, so a wide rightmost card is not clipped', () => {
  const { view, nodes } = makeView();
  nodes[1].x = 400; nodes[1].y = 300; nodes[1].width = 560;
  view.mapCamera.fit();
  const wide = view.map.viewport;
  assert.ok((nodes[1].x + 560) * wide.zoom + wide.x <= 1000 + 1e-6, `right edge ${(nodes[1].x + 560) * wide.zoom + wide.x} stays inside the 1000px canvas`);
  // a card with no custom width: the same camera as with an explicit 280
  const plain = makeView(), explicit = makeView();
  for (const each of [plain, explicit]) { each.nodes[1].x = 400; each.nodes[1].y = 300; }
  explicit.nodes[1].width = 280;
  plain.view.mapCamera.fit(); explicit.view.mapCamera.fit();
  assert.equal(JSON.stringify(plain.view.map.viewport), JSON.stringify(explicit.view.map.viewport));
  // focus centres on the middle of the wide card
  const focus = makeView();
  focus.nodes[1].x = 400; focus.nodes[1].y = 300; focus.nodes[1].width = 560;
  focus.view.mapCamera.focusNode(focus.nodes[1]);
  const vp = focus.view.map.viewport;
  assert.equal(Math.round((400 + 280) * vp.zoom + vp.x), 500, 'the card centre (x + width / 2) lands mid-canvas');
});

test('Bug bash E #24: Show all says so when the 25% floor keeps cards off screen, and stays quiet when everything fits', () => {
  const { translate } = load('i18n.ts');
  for (const language of ['en', 'zh-TW', 'zh-CN']) assert.notEqual(translate(language, 'ui.fit_clamped'), 'ui.fit_clamped', `${language} has the hint`);
  assert.equal(translate('zh-TW', 'ui.fit_clamped'), '有些卡片在畫面外，拖曳畫布可以看到其餘部分。');
  const big = makeView();
  notices.length = 0;
  const said = [];
  big.view.mapCanvas.announcer = { setText: text => said.push(text) };
  big.nodes[1].x = 6000; big.nodes[1].y = 3000;
  big.view.mapCamera.fit();
  assert.equal(big.view.map.viewport.zoom, 0.25, 'the floor is kept');
  assert.deepEqual(notices, [translate('en', 'ui.fit_clamped')]);
  assert.deepEqual(said, [translate('en', 'ui.fit_clamped')], 'announced in the live region too');
  const small = makeView();
  notices.length = 0;
  small.view.mapCanvas.announcer = { setText: text => said.push(text) };
  said.length = 0;
  small.nodes[1].x = 400; small.nodes[1].y = 300;
  small.view.mapCamera.fit();
  assert.deepEqual(notices, []);
  assert.deepEqual(said, []);
  // the shared fit helper keeps its signature and floor (the sharing viewer uses it)
  const inset = load('experiences/visual-map/viewport-inset.ts');
  assert.equal(inset.fitViewport({ minX: 0, minY: 0, maxX: 9000, maxY: 9000 }, { width: 1000, height: 600 }, 0).zoom, 0.25);
});

// Backlog B11, B79: the button said 「顯示全部」 and stopped at 25%, with most cards of a big map off the canvas.
test('「顯示全部」 pressed: every card is on the canvas however big the map is, and nothing says some are not', () => {
  const big = makeView();
  big.nodes[1].x = 3000; big.nodes[1].y = 90000;
  big.view.mapCamera.fit();
  assert.equal(big.view.map.viewport.zoom, 0.25, 'a map framed by itself keeps to a size one can read');
  notices.length = 0;
  big.view.mapCamera.showAll();
  const { clientWidth: width, clientHeight: height } = big.view.mapCanvas.viewportEl;
  const boxes = big.nodes.map(({ x, y }) => ({ x, y, w: 280, h: 180 }));
  assert.equal(inset.anyBoxOffscreen(boxes, big.view.map.viewport, { width, height }), false);
  assert.deepEqual(notices, []);
  const whole = { ...big.view.map.viewport };
  big.view.mapCamera.zoomBy(1 / 1.2);
  assert.deepEqual({ ...big.view.map.viewport }, whole, 'zooming out there does not jump back in');
  big.view.mapCamera.zoomBy(1.05);
  assert.ok(Math.abs(big.view.map.viewport.zoom - whole.zoom * 1.05) < 1e-9, 'the wheel goes on from there');
  big.view.mapCamera.zoomBy(1 / 1.2);
  assert.ok(Math.abs(big.view.map.viewport.zoom - whole.zoom) < 1e-9, 'and back out as far as the whole map');
  big.view.mapCamera.zoomIn();
  assert.ok(Math.abs(big.view.map.viewport.zoom - 0.25) < 1e-9, 'one press of the button: titles can be read again');
  big.view.mapCamera.zoomIn();
  assert.ok(Math.abs(big.view.map.viewport.zoom - 0.3) < 1e-9);
  big.view.mapCamera.showAll();
  big.view.mapCamera.focusNode(big.nodes[1]);
  assert.equal(big.view.map.viewport.zoom, 0.25, 'a search leads to a card one can see');
});

test('a map left as small as 「顯示全部」 made it opens again at the same place', () => {
  const { parseMap, serializeMap } = load('map-model.ts');
  const map = { version: 1, id: 'm', title: 'M', nodes: [], viewport: { x: 630, y: 37, zoom: 0.038 } };
  assert.deepEqual({ ...parseMap(serializeMap(map)).viewport }, { x: 630, y: 37, zoom: 0.038 });
});

// B6 (Leon's trial): a 34-card map made on an empty map was framed at the zoom floor and centred, so the top cards were
// cut off. At the floor the frame starts at the top of the map (and on the central card's side horizontally).
test('show all at the zoom floor starts at the top of a too-tall map instead of cutting both ends', () => {
  const inset = load('experiences/visual-map/viewport-inset.ts');
  const size = { width: 1200, height: 800 };
  const box = { top: 58, right: 0, bottom: 68, left: 0 };
  const tall = { minX: -200, minY: -1800, maxX: 1000, maxY: 1800 };
  const vp = inset.fitViewport(tall, size, box);
  assert.equal(vp.zoom, 0.25);
  assert.equal(vp.y + tall.minY * vp.zoom, box.top + 40, 'the top card sits just below the toolbar');
  assert.ok(vp.y + tall.maxY * vp.zoom > size.height, 'the cut falls on the far end');
  // The width still fits: it stays centred.
  assert.ok(Math.abs(vp.x + ((tall.minX + tall.maxX) / 2) * vp.zoom - size.width / 2) < 1e-6);
  // Too wide: the side of the central card is shown.
  const wide = { minX: 0, minY: 0, maxX: 8000, maxY: 400 };
  const left = inset.fitViewport(wide, size, box, undefined, { x: 100, y: 200 });
  assert.equal(left.x + wide.minX * left.zoom, 40, 'a root on the left: left end shown');
  const right = inset.fitViewport(wide, size, box, undefined, { x: 7900, y: 200 });
  assert.equal(right.x + wide.maxX * right.zoom, size.width - 40, 'a root on the right: right end shown');
  // A map that fits is centred exactly as before.
  const small = { minX: 0, minY: 0, maxX: 800, maxY: 400 };
  const fit = inset.fitViewport(small, size, box);
  assert.ok(Math.abs(fit.y + 200 * fit.zoom - (box.top + (size.height - box.top - box.bottom) / 2)) < 1e-6);
});


test('show all beside the floating chat window: a map wider than the free part starts right of the window, never under it', () => {
  const inset = load('experiences/visual-map/viewport-inset.ts');
  // A 640px window: the canvas is 568 wide, the chat covers 311 of it, the tabs on the right take 40.
  const size = { width: 568, height: 600 };
  const box = { top: 0, right: 40, bottom: 68, left: 311 };
  const map = { minX: 0, minY: 0, maxX: 1000, maxY: 300 };
  const left = inset.fitViewport(map, size, box, undefined, { x: 140, y: 150 });
  assert.equal(left.zoom, 0.25);
  assert.equal(left.x, 311 + 12, 'the central card is clear of the chat window');
  const right = inset.fitViewport(map, size, box, undefined, { x: 900, y: 150 });
  assert.equal(right.x + 1000 * right.zoom, 568 - 40 - 12, 'a map growing left keeps its central card on the right');
  const small = { ...map, maxX: 400 };
  const fit = inset.fitViewport(small, size, box);
  assert.ok(fit.x >= 311 && fit.x + 400 * fit.zoom <= 528, 'a map that fits is centred in the free part');
});

// Show all frames annotated images too, anchors or not: right-clicking the picture is the only way to place the first anchor.
const annotatedImage = (id, x, y, w = 320, h = 237) => ({ kind: 'annotated-image', id, path: 'p.png', x, y, w, h, anchors: [], relations: [] });
const inCanvas = (box, vp, size = { width: 1000, height: 600 }) =>
  box.x * vp.zoom + vp.x >= 0 && (box.x + box.w) * vp.zoom + vp.x <= size.width &&
  box.y * vp.zoom + vp.y >= 0 && (box.y + box.h) * vp.zoom + vp.y <= size.height;

test('Show all takes in an annotated image with no anchors, far to the left of the cards', () => {
  const { view, nodes } = makeView();
  nodes[0].x = 500; nodes[0].y = 0;
  nodes[1].x = 500; nodes[1].y = 200;
  const image = annotatedImage('i', -200, 0);
  view.map.canvasItems = [image];
  view.mapCamera.fit();
  assert.ok(inCanvas(image, view.map.viewport), `image inside the canvas at ${JSON.stringify(view.map.viewport)}`);
  assert.ok(view.map.viewport.y + image.y * view.map.viewport.zoom >= 50, 'its top stays below the toolbar');
});

test('Show all frames a map that has only an annotated image, and leaves a map with neither alone', () => {
  const only = makeView();
  only.nodes.length = 0;
  const image = annotatedImage('i', 900, 700);
  only.view.map.canvasItems = [image];
  only.view.mapCamera.fit();
  assert.ok(inCanvas(image, only.view.map.viewport), `image inside the canvas at ${JSON.stringify(only.view.map.viewport)}`);
  const empty = makeView();
  empty.nodes.length = 0;
  empty.view.map.canvasItems = [];
  const before = { ...empty.view.map.viewport };
  empty.view.mapCamera.fit();
  assert.deepEqual({ ...empty.view.map.viewport }, before, 'nothing to frame: the camera stays');
});

test('framing a ring leaves out annotated images that are not part of it', () => {
  const plain = makeView(), withImage = makeView();
  for (const each of [plain, withImage]) {
    each.nodes[1].y = 300;
    each.view.mapCamera.fitOnly = new Set(['a', 'b']);
  }
  withImage.view.map.canvasItems = [annotatedImage('other', -3000, -3000)];
  plain.view.mapCamera.fit(); withImage.view.mapCamera.fit();
  assert.deepEqual({ ...withImage.view.map.viewport }, { ...plain.view.map.viewport });
  const lone = makeView();
  lone.nodes.length = 0;
  lone.view.mapCamera.fitOnly = new Set(['a']);
  lone.view.map.canvasItems = [annotatedImage('other', 900, 700)];
  const before = { ...lone.view.map.viewport };
  lone.view.mapCamera.fit();
  assert.deepEqual({ ...lone.view.map.viewport }, before, 'a ring with no cards frames nothing');
});

test('an annotated image too far from the cards for the zoom floor gets the off-screen notice', () => {
  const { translate } = load('i18n.ts');
  const { view, nodes } = makeView();
  nodes[1].y = 300;
  view.map.canvasItems = [annotatedImage('far', -6000, 0)];
  notices.length = 0;
  view.mapCamera.fit();
  assert.equal(view.map.viewport.zoom, 0.25);
  assert.deepEqual(notices, [translate('en', 'ui.fit_clamped')]);
});

// Show all frames plain images too: a picture the user placed must not be left off screen.
const plainImage = (id, x, y, w = 320, h = 237) => ({ kind: 'image', id, path: 'p.png', x, y, w, h });

test('Show all takes in a plain image far to the left of the cards', () => {
  const { view, nodes } = makeView();
  nodes[0].x = 500; nodes[0].y = 0;
  nodes[1].x = 500; nodes[1].y = 200;
  const image = plainImage('i', -200, 0);
  view.map.canvasItems = [image];
  view.mapCamera.fit();
  assert.ok(inCanvas(image, view.map.viewport), `image inside the canvas at ${JSON.stringify(view.map.viewport)}`);
});

test('Show all frames a map that has only a plain image', () => {
  const { view, nodes } = makeView();
  nodes.length = 0;
  const image = plainImage('i', 900, 700);
  view.map.canvasItems = [image];
  view.mapCamera.fit();
  assert.ok(inCanvas(image, view.map.viewport), `image inside the canvas at ${JSON.stringify(view.map.viewport)}`);
});

test('framing a ring leaves out plain images', () => {
  const plain = makeView(), withImage = makeView();
  for (const each of [plain, withImage]) {
    each.nodes[1].y = 300;
    each.view.mapCamera.fitOnly = new Set(['a', 'b']);
  }
  withImage.view.map.canvasItems = [plainImage('other', -3000, -3000)];
  plain.view.mapCamera.fit(); withImage.view.mapCamera.fit();
  assert.deepEqual({ ...withImage.view.map.viewport }, { ...plain.view.map.viewport });
  const lone = makeView();
  lone.nodes.length = 0;
  lone.view.mapCamera.fitOnly = new Set(['a']);
  lone.view.map.canvasItems = [plainImage('other', 900, 700)];
  const before = { ...lone.view.map.viewport };
  lone.view.mapCamera.fit();
  assert.deepEqual({ ...lone.view.map.viewport }, before, 'a ring with no cards frames nothing');
});

test('a plain image too far from the cards for the zoom floor gets the off-screen notice', () => {
  const { translate } = load('i18n.ts');
  const { view, nodes } = makeView();
  nodes[1].y = 300;
  view.map.canvasItems = [plainImage('far', -6000, 0)];
  notices.length = 0;
  view.mapCamera.fit();
  assert.equal(view.map.viewport.zoom, 0.25);
  assert.deepEqual(notices, [translate('en', 'ui.fit_clamped')]);
});
test('Persona 13: the off-screen notice judges the real canvas, so cards only the toolbar insets squeeze do not trigger it', () => {
  const { view, nodes } = makeView(); nodes[1].y = 1900; // 2080px tall: the inset-reduced fit area needs < 25%, but the whole canvas holds it at 25%
  notices.length = 0;
  view.mapCamera.fit();
  const vp = view.map.viewport;
  assert.equal(vp.zoom, 0.25);
  assert.ok(vp.y >= 0 && (nodes[1].y + 180) * vp.zoom + vp.y <= 600 + 1e-6, 'every card is inside the 600px canvas');
  assert.deepEqual(notices, [], 'no notice while all cards are on screen');
  nodes[1].y = 3000; // now a card really is below the canvas
  view.mapCamera.fit();
  assert.equal(notices.length, 1, 'a card truly off screen still says so');
});

test('Persona 13: pressing Show all twice leaves one visible notice', () => {
  const { view, nodes } = makeView();
  nodes[1].x = 6000; nodes[1].y = 3000;
  notices.length = 0; shown.length = 0;
  view.mapCamera.fit();
  view.mapCamera.fit();
  assert.equal(shown.filter(n => !n.hidden).length, 1, 'the earlier notice is hidden before the next shows');
});

test('Bug bash E #13: in a narrow pane the toolbar actions wrap inside the pane and the zoom controls stay inside its left edge', () => {
  const actions = rule('.vam-toolbar-actions');
  assert.match(actions, /flex-wrap: wrap/, 'actions wrap instead of running past the pane');
  assert.match(actions, /max-width: 100%/, 'actions never grow wider than the toolbar');
  assert.match(actions, /margin-left: auto/, 'still pushed to the end when there is room');
  const zoom = css.split('\n').filter(line => line.startsWith('.vam-zoom-controls {')).join('\n');
  assert.match(zoom, /max-width: calc\(100% - 24px\)/, 'zoom controls leave the 12px gap on both sides');
  assert.match(zoom, /flex-wrap: wrap/);
  assert.match(zoom, /right: 12px/);
  assert.match(css, /\.vam-workspace\.has-inspector \.vam-zoom-controls \{ right: auto; left: 12px; \}/, 'the inspector shift rule stays');
});

test('Bug bash E #35: opening another map in the same tab asks the workspace to refresh the window title; the same map or no file does not', async () => {
  const { view } = makeView();
  // B16 (V3.3 P1.7): setState opens a new tab when this tab's map has running work; these fixtures have none, so the swap stays in this tab.
  view.hasRunningWork = () => false;
  const opened = [];
  view.openMap = async file => { opened.push(file); view.path = file; };
  const swap = { history: true };
  await view.setState({ file: 'Other/Map.md' }, swap);
  assert.deepEqual(opened, ['Other/Map.md']);
  assert.equal(swap.layout, true, 'result.layout makes Obsidian redraw the tab and the OS window title');
  const same = { history: true };
  await view.setState({ file: 'Other/Map.md' }, same);
  assert.equal(same.layout, undefined, 'the title refresh itself sets the same state again: no layout loop');
  const none = { history: true };
  await view.setState({}, none);
  assert.equal(none.layout, undefined);
});

test('Bug bash E #35 (round 2): the header title refresh (same file, map switched through openMap) also asks for the layout refresh, once', async () => {
  const { view } = makeView();
  view.openMap = async () => { throw new Error('same file: no openMap'); };
  view.path = 'Map.md';
  view.titleRefresh = true; // what paint() sets right before it calls leaf.setViewState after the title changed
  const refresh = { history: true };
  await view.setState({ file: 'Map.md' }, refresh);
  assert.equal(refresh.layout, true);
  const again = { history: true };
  await view.setState({ file: 'Map.md' }, again);
  assert.equal(again.layout, undefined, 'only the refresh asked for, so no loop');
  const src = fs.readFileSync(path.join(root, 'experiences/visual-map/view.ts'), 'utf8');
  assert.match(src, /this\.titleRefresh = true;\s*void this\.leaf\.setViewState/, 'paint() raises the flag right before the refresh');
});

test('Bug bash E #35 (follow-up): through the real paint() and a leaf that behaves like Obsidian (setViewState -> view.setState(state, result) -> updateTitle when result.layout), a map switch and a rename each refresh the window title once, with no loop', async () => {
  // paint() is run for real up to the title refresh; the first thing after it reads activeDocument, which ends the run on purpose.
  const stop = new Error('paint stops here: the title refresh is the part under test');
  const { VisualAgentMapView } = load('experiences/visual-map/view.ts', { obsidian: { ...obsidian, Component: class {}, MarkdownRenderChild: class {}, Notice: class { hide() {} } } }, {
    window: { setTimeout, clearTimeout, clearInterval }, CSS: { escape: s => s },
    get activeDocument() { return { get activeElement() { throw stop; } }; }
  });
  const view = Object.create(VisualAgentMapView.prototype);
  const titles = [];
  const workspace = { updateTitle() { titles.push(view.getDisplayText()); } };
  // what Obsidian does for leaf.setViewState: hand the state to the view with a result object, then redraw the title when the view asked for a layout refresh
  const leaf = { setViewState: async viewState => { const result = { history: true }; await view.setState(viewState.state, result); if (result.layout) workspace.updateTitle(); } };
  const maps = { 'A.md': { title: 'Map A', nodes: [] }, 'B.md': { title: 'Map B', nodes: [] } };
  Object.assign(view, { leaf, path: 'A.md', map: maps['A.md'], headerTitle: 'Map A', closed: false, paintCount: 0, plugin: { syncOutline() {} }, notes: new Map(), livingRunState: { aiStatusMemo: new Map() } });
  // the switcher / openMap path: the other map is read, then painted
  view.openMap = async file => { view.path = file; view.map = maps[file]; try { view.paint(); } catch (error) { if (error !== stop) throw error; } };
  // B16 (V3.3 P1.7): setState opens a new tab when this tab's map has running work; these fixtures have none, so the swap stays in this tab.
  view.hasRunningWork = () => false;
  const settle = () => new Promise(resolve => setTimeout(resolve, 60));
  await leaf.setViewState({ type: 'visual-agent-map', state: { file: 'B.md' } });
  assert.deepEqual(titles, ['Map B'], 'the switch itself refreshes the window title, after the new map is the display text');
  await settle();
  assert.deepEqual(titles, ['Map B', 'Map B'], 'paint() then asks once more for the changed header title, which is the end of it');
  await settle();
  assert.equal(titles.length, 2, 'no refresh loop');
  // a rename in place (same file): only paint()'s refresh runs
  view.map = { ...view.map, title: 'Renamed' };
  try { view.paint(); } catch (error) { if (error !== stop) throw error; }
  await settle();
  assert.deepEqual(titles.slice(2), ['Renamed']);
  // painting again with the same title asks for nothing
  try { view.paint(); } catch (error) { if (error !== stop) throw error; }
  await settle();
  assert.equal(titles.length, 3);
});

test('the empty-map hint ignores pointer events but its Topic button receives them', () => {
  assert.match(rule('.vam-empty'), /pointer-events: none/);
  assert.match(rule('.vam-empty button'), /pointer-events: auto/);
});
// B62: +, - and Show all did nothing on a map with nothing on it, and looked as if they would.
test('on a map with nothing on it the zoom buttons rest and the usage button does not', () => {
  const { restZoomButtons } = load('experiences/visual-map/empty-map.ts', { obsidian });
  const buttons = [{ disabled: false }, { disabled: false }, { disabled: false }], asked = [];
  restZoomButtons({ querySelectorAll: name => (asked.push(name), buttons) });
  assert.deepEqual(buttons.map(button => button.disabled), [true, true, true]);
  assert.deepEqual(asked, [':scope > button:not(.vam-usage-button)']);
  const render = read('experiences/visual-map/view.ts');
  const show = render.indexOf('t("ui.show_all")'), rest = render.indexOf('if (!this.map.nodes.length && !this.map.canvasItems?.length) restZoomButtons(zoom);');
  assert.ok(show > 0 && rest > show && rest < render.indexOf('this.layoutControls.renderLayoutButton(zoom'), 'after the three zoom buttons, before 排版');
});


test('the selection bar joins names with the localized list separator and reads each name direction-aware', () => {
  const titles = new Map([['a', { title: 'Alpha' }], ['b', { title: 'שלום' }], ['c', { title: 'C' }]]);
  const view = bareView({ expansionBatches: new Map(), settings: { ...DEFAULT_SETTINGS, language: 'en' } }, { notes: titles, map: { nodes: [] }, path: 'Map.md' });
  view.selection.replaceMulti(['a', 'b', 'c']);
  view.mergeFlow.mergeCheck = () => ({ ok: true }); view.runAvailability.multiResearchKey = () => 'k';
  const bar = view.selectionBar.renderSelectionBar(fakeEl());
  const names = bar.children[0];
  // B09: the bar reads "3 selected"; the names moved to the aria-label.
  assert.equal(names.text, '3 selected');
  assert.ok(names.attrs['aria-label'].includes('Alpha, שלום'), names.attrs['aria-label']);
  assert.ok(!names.attrs['aria-label'].includes('、'));
  const { translate } = load('i18n.ts');
  assert.equal(translate('en', 'ui.list_separator'), ', ');
  assert.equal(translate('zh-TW', 'ui.list_separator'), '、');
});


test('card title, map title, outline rows and parent-picker rows carry dir="auto"; rows align to the start edge', () => {
  const view = read('experiences/visual-map/view.ts');
  assert.match(view, /title\.setAttr\("dir", "auto"\)/);
  assert.match(read('experiences/visual-map/map-top.ts'), /cls: "vam-map-title", attr: \{ dir: "auto" \}/);
  assert.match(read('ui/outline-view.ts'), /button\.setAttr\("dir", "auto"\)/);
  assert.match(read('ui/topic-tree.ts'), /button\.setAttr\("dir", "auto"\)/);
  for (const sel of ['.vam-outline-note', '.vam-topic-tree-row']) {
    assert.match(rule(sel), /text-align: start/); assert.doesNotMatch(rule(sel), /text-align: left/);
  }
});


test('the topic tree rows get dir="auto" when built', () => {
  const { renderTopicTree } = load('ui/topic-tree.ts');
  const rows = [];
  const tree = fakeEl();
  tree.createEl = (name, v) => { const c = fakeEl(name, v); c.style = {}; c.dataset = {}; rows.push(c); return c; };
  const host = fakeEl(); host.createDiv = () => tree;
  renderTopicTree(host, { nodes: [{ id: 'a', parentId: null, path: 'a.md' }], title: () => 'שלום', label: 'l', selectable: () => true, onChoose() {}, rootChoice: 'None' });
  assert.equal(rows.length, 2);
  for (const row of rows) assert.equal(row.attrs.dir, 'auto');
});


test('render prunes multiSelected to existing nodes and leaves selecting mode on an empty map before the toolbar is built', () => {
  const view = read('experiences/visual-map/view.ts');
  assert.match(view, /this\.selection\.prune\(new Set\(\[\.\.\.shown\.map\(node => node\.id\), \.\.\.this\.levels\.ids\(\)\]\)\)/);
  const reset = view.indexOf('if (!this.map.nodes.length) this.selection.exitMultiSelect("emptyMap");');
  const toolbar = view.indexOf('const tools = createDiv("vam-map-tools");');
  assert.ok(reset > 0 && reset < toolbar, 'reset must precede the toolbar that reads the selection mode');
  assert.match(view.slice(reset, toolbar), /this\.selection\.exitMultiSelect\("emptyMap"\)/);
});


test('a very long word in the hover preview title wraps instead of clipping', () => {
  assert.match(rule('.vam-hover-card strong'), /overflow-wrap: anywhere/);
});

test('the selection bar is a narrow strip along the canvas bottom, count ellipsised, and select mode draws no hint', () => {
  const css = fs.readFileSync(path.join(root, 'styles.css'), 'utf8');
  const bar = css.split('\n').find(line => line.startsWith('.vam-selection-bar {'));
  assert.ok(bar && /bottom: 0; left: 0; right: 0/.test(bar) && /min-height: 44px/.test(bar), 'full width along the bottom');
  const names = css.split('\n').find(line => line.startsWith('.vam-selection-bar > span'));
  assert.match(names, /text-overflow: ellipsis/);
  const source = fs.readFileSync(path.join(root, 'experiences/visual-map/view.ts'), 'utf8');
  assert.match(source, /!this\.selection\.state\.multiSelectMode && !this\.plugin\.settings\.canvasHintSeen/, 'no hint while selecting topics');
});


test('bar children keep the same order and fixed labels at counts 1-3 (count span first); no card picked draws nothing', () => {
  const view = bareView({ expansionBatches: new Map(), settings: { ...DEFAULT_SETTINGS, language: 'en' } }, { notes: new Map([['a', { title: 'A very long title '.repeat(8) }], ['b', { title: 'B' }], ['c', { title: 'C' }]]), map: { nodes: [] }, path: 'Map.md' });
  view.mergeFlow.mergeCheck = () => ({ ok: true }); view.runAvailability.multiResearchKey = () => 'k';
  const shapes = [];
  setSelection(view, false, []);
  assert.equal(view.selectionBar.renderSelectionBar(fakeEl()).children.length, 0);
  for (const ids of [['a'], ['a', 'b'], ['a', 'b', 'c']]) {
    setSelection(view, false, ids);
    const bar = view.selectionBar.renderSelectionBar(fakeEl());
    assert.equal(bar.children[0].tag, 'span');
    shapes.push(bar.children.slice(1).map(c => c.text).join('|'));
  }
  assert.equal(new Set(shapes).size, 1, shapes.join(' / '));
});


// ---- UX review A theme 2: floating controls over cards ----
test('clearToolbar: a saved viewport that puts a card under the toolbar moves down by the overlap, at most the inset; otherwise it is untouched', () => {
  const v = { x: 0, y: 0, zoom: 1 };
  assert.equal(inset.clearToolbar(v, 58, []), v, 'no card under the toolbar: the very same viewport');
  assert.equal(inset.clearToolbar(v, 0, [10]), v, 'no inset measured: untouched');
  assert.deepEqual({ ...inset.clearToolbar(v, 58, [20]) }, { x: 0, y: 38, zoom: 1 }, 'the highest card ends at the inset');
  assert.deepEqual({ ...inset.clearToolbar(v, 58, [30, 20, 40]) }, { x: 0, y: 38, zoom: 1 });
  assert.equal(inset.clearToolbar(v, 58, [-5000]).y, 58, 'a card far above moves the map by at most the inset');
  assert.equal(inset.clearToolbar(v, 58, [80]), v, 'a card already below the inset needs no move');
  assert.equal(inset.clearToolbar({ x: 5, y: 12, zoom: 0.5 }, 58, [12]).zoom, 0.5);
});

test('isObscured: outside the canvas or under any floating control counts, a clear card does not, touching edges do not', () => {
  const view = { left: 0, top: 0, right: 1000, bottom: 600 };
  const covers = [{ left: 12, top: 12, right: 400, bottom: 50 }, { left: 700, top: 540, right: 988, bottom: 588 }];
  assert.equal(inset.isObscured({ left: 100, top: 100, right: 380, bottom: 280 }, view, covers), false);
  assert.equal(inset.isObscured({ left: 100, top: 30, right: 380, bottom: 210 }, view, covers), true, 'under the toolbar');
  assert.equal(inset.isObscured({ left: 100, top: 30, right: 380, bottom: 210 }, view, []), false, 'no covers');
  assert.equal(inset.isObscured({ left: 750, top: 400, right: 900, bottom: 560 }, view, covers), true, 'under the zoom controls');
  assert.equal(inset.isObscured({ left: 100, top: 50, right: 380, bottom: 230 }, view, covers), false, 'touching the toolbar edge');
  assert.equal(inset.isObscured({ left: 900, top: 100, right: 1180, bottom: 280 }, view, covers), true, 'past the canvas edge');
});

test('moveKeyboardFocus brings a card hidden under the toolbar into view, and leaves a clear card alone', () => {
  for (const [top, follows] of [[20, true], [200, false]]) {
    const { view, nodes } = makeView();
    view.contentEl = { querySelector: selector => (selector === '.vam-map-tools' ? { getBoundingClientRect: () => ({ left: 12, top: 12, right: 400, bottom: 50 }) } : null) };
    view.mapCanvas.cardEls.set('b', { getBoundingClientRect: () => ({ left: 100, right: 380, top, bottom: top + 180 }), focus() {} });
    const before = view.map.viewport.y;
    view.keyboardNav.moveKeyboardFocus(nodes[1]);
    assert.equal(view.map.viewport.y !== before, follows, `top ${top}`);
  }
});

test('the selected card\'s tool row ends left of bookmarks standing at the canvas\'s right edge, and only of those', () => {
  const bar = { style: { visibility: '' }, getBoundingClientRect: () => ({ left: 850, right: 892, top: 200, bottom: 400 }) };
  const hidden = { ...bar, style: { visibility: 'hidden' } };
  // Bookmarks beside a tree (not `is-edge`) are not asked for; a map with no tabs has none.
  for (const [edge, slides] of [[[bar], true], [[hidden], false], [[], false]]) {
    const { view } = makeView();
    view.contentEl = { querySelector: () => null, querySelectorAll: selector => (selector === '.vam-plain-bar.is-edge' ? edge : [bar]) };
    const css = {};
    const tools = { toggleClass() {}, style: { setProperty: (name, value) => (css[name] = value), removeProperty: name => delete css[name] }, getBoundingClientRect: () => ({ width: 300, height: 32 }) };
    const card = { getBoundingClientRect: () => ({ left: 600, right: 900, top: 300, bottom: 480 }), querySelector: selector => (selector === ':scope > .vam-node-tools' ? tools : null) };
    view.cardToolbar.alignCardTools(card);
    const end = 890 + parseFloat(css.translate ?? '0');
    assert.equal(end <= 850, slides, `row ends at ${end}`);
  }
});

test('applyInitialViewport moves a saved viewport that draws a card under the toolbar, in memory only; a clear one stays', () => {
  for (const [saved, moves] of [[{ x: 0, y: 0, zoom: 1 }, true], [{ x: 0, y: 300, zoom: 1 }, false]]) {
    const { view, writes } = makeView();
    view.map.viewport = { ...saved };
    view.keyboardNav.canvasNodes = () => view.map.nodes;
    view.map.nodes[0].x = 684; view.map.nodes[0].y = 0;
    view.map.nodes[1].x = 5000; view.map.nodes[1].y = 5000;
    view.mapCanvas.viewportEl.getBoundingClientRect = () => ({ left: 0, top: 0, right: 1440, bottom: 700 });
    view.contentEl = { querySelector: selector => (selector === '.vam-map-tools' ? { getBoundingClientRect: () => ({ left: 12, top: 12, right: 720, bottom: 50 }) } : null) };
    view.mapCamera.applyInitialViewport();
    assert.equal(view.map.viewport.y, moves ? 58 : 300, `saved y ${saved.y}`);
    assert.equal(view.mapCamera.viewportTimer, null);
    assert.equal(writes.length, 0, 'nothing written');
  }
});

test('applyInitialViewport lifts a saved viewport only on the first paint of a map; a later render leaves a view the user panned to', () => {
  const { view } = makeView();
  view.path = 'Maps/A/Map.md';
  view.map.viewport = { x: 0, y: 0, zoom: 1 };
  view.keyboardNav.canvasNodes = () => view.map.nodes;
  view.map.nodes[0].x = 684; view.map.nodes[0].y = 0;
  view.map.nodes[1].x = 5000; view.map.nodes[1].y = 5000;
  view.mapCanvas.viewportEl.getBoundingClientRect = () => ({ left: 0, top: 0, right: 1440, bottom: 700 });
  view.contentEl = { querySelector: selector => (selector === '.vam-map-tools' ? { getBoundingClientRect: () => ({ left: 12, top: 12, right: 720, bottom: 50 }) } : null) };
  view.mapCamera.applyInitialViewport();
  assert.equal(view.map.viewport.y, 58, 'first paint lifts the card clear');
  view.map.viewport = { x: 0, y: 0, zoom: 1 }; // the user pans the card back under the toolbar
  view.mapCamera.applyInitialViewport();
  assert.equal(view.map.viewport.y, 0, 'a re-render keeps the panned view');
  view.path = 'Maps/B/Map.md';
  view.mapCamera.applyInitialViewport();
  assert.equal(view.map.viewport.y, 58, 'another map is cleared on its first paint');
});

test('render order: toolbar overlay before the viewport, zoom controls in a second overlay after it', () => {
  const source = read('experiences/visual-map/view.ts');
  const render = source.slice(source.indexOf('  render(step = false): void {'));
  const at = text => render.indexOf(text);
  assert.ok(at('const overlay = canvas.createDiv("vam-canvas-overlay");') > at('this.mapCanvas.viewportEl = canvas.createDiv("vam-viewport");'));
  assert.ok(at('canvas.insertBefore(overlay, this.mapCanvas.viewportEl);') > at('const overlay = canvas.createDiv("vam-canvas-overlay");'));
  const controls = at('const controls = canvas.createDiv("vam-canvas-overlay vam-canvas-controls");');
  assert.ok(controls > at('canvas.insertBefore(overlay, this.mapCanvas.viewportEl);'), 'the controls overlay is appended after the viewport');
  assert.ok(at('const zoom = controls.createDiv("vam-zoom-controls");') > controls);
  assert.equal(render.includes('overlay.createDiv("vam-zoom-controls")'), false);
});

// ---- Map trial bug 5: Show all and focus keep the card area clear of the zoom bar and an overlay chat panel ----
test('four-sided inset: a number is the top only; Show all keeps the lowest card above a bottom inset and the leftmost right of a left inset', () => {
  const bounds = { minX: 0, minY: 0, maxX: 900, maxY: 1200 }, size = { width: 1000, height: 600 };
  const old = inset.fitViewport(bounds, size, 58);
  assert.deepEqual({ ...inset.fitViewport(bounds, size, { top: 58, right: 0, bottom: 0, left: 0 }) }, { ...old }, 'a number equals a top-only object');
  const bottom = inset.fitViewport(bounds, size, { top: 58, right: 0, bottom: 68, left: 0 });
  assert.ok(bottom.y >= 58 - 1e-6, 'top kept');
  assert.ok(bottom.y + 1200 * bottom.zoom <= 600 - 68 + 1e-6, `lowest card bottom ${bottom.y + 1200 * bottom.zoom} stays above the zoom bar at 532`);
  assert.ok(old.y + 1200 * old.zoom > 600 - 68, 'without the bottom inset the card would sit under the bar');
  const left = inset.fitViewport({ minX: 0, minY: 0, maxX: 900, maxY: 300 }, size, { top: 58, right: 0, bottom: 0, left: 300 });
  assert.ok(left.x >= 300 - 1e-6, `leftmost card ${left.x} is right of the panel edge 300`);
  assert.ok(inset.fitViewport({ minX: 0, minY: 0, maxX: 900, maxY: 300 }, size, 58).x < 300, 'contrast: the old number inset puts the leftmost card under a 300px left panel');
  assert.ok(left.x + 900 * left.zoom <= 1000 + 1e-6, 'the right edge stays in the canvas');
  const focus = inset.focusViewport({ x: 0, y: 0, zoom: 1 }, { x: 140, y: 80 }, size, { top: 58, right: 0, bottom: 68, left: 300 });
  assert.equal(focus.x, 300 + (1000 - 300) / 2 - 140);
  assert.equal(focus.y, 58 + (600 - 58 - 68) / 2 - 80);
  assert.deepEqual({ ...inset.focusViewport({ x: 0, y: 0, zoom: 1 }, { x: 140, y: 80 }, size, 58) }, { zoom: 1, x: 500 - 140, y: 58 + (600 - 58) / 2 - 80 }, 'a number keeps the old centring');
});

test('Show all measures the zoom bar and the overlay chat panel; a docked panel and a missing bar add nothing', () => {
  const rects = { tools: { left: 12, top: 12, right: 400, bottom: 50 }, zoom: { left: 900, top: 540, right: 990, bottom: 590 }, chat: { left: 0, top: 0, right: 300, bottom: 600 } };
  const fixture = parts => {
    const { view, nodes } = makeView();
    nodes[0].x = 0; nodes[0].y = 0; nodes[1].x = 600; nodes[1].y = 1020;
    view.mapCanvas.cardEls.set('a', { getBoundingClientRect: () => ({}) });
    view.contentEl = { querySelector: selector => ({ '.vam-map-tools': parts.tools, '.vam-zoom-controls': parts.zoom, '.vam-map-chat.is-overlay': parts.chat })[selector] ? { getBoundingClientRect: () => ({ '.vam-map-tools': parts.tools, '.vam-zoom-controls': parts.zoom, '.vam-map-chat.is-overlay': parts.chat })[selector] } : null };
    view.mapCanvas.stageEl = { style: {}, querySelector: () => null };
    return { view, nodes };
  };
  const bare = fixture({ tools: rects.tools });
  bare.view.mapCamera.fit();
  assert.deepEqual({ ...bare.view.mapCamera.canvasInsets() }, { top: 58, right: 0, bottom: 0, left: 0 }, 'no bar, no overlay: top only');
  const withBar = fixture({ tools: rects.tools, zoom: rects.zoom });
  withBar.view.mapCamera.fit();
  assert.deepEqual({ ...withBar.view.mapCamera.canvasInsets() }, { top: 58, right: 0, bottom: 68, left: 0 });
  const v = withBar.view.map.viewport;
  assert.ok(withBar.nodes[1].y * v.zoom + v.y + 180 * v.zoom <= 600 - 68 + 1e-6, `lowest card bottom stays above the zoom bar (zoom ${v.zoom})`);
  const overlay = fixture({ tools: rects.tools, zoom: rects.zoom, chat: rects.chat });
  overlay.nodes[0].y = 400; overlay.nodes[1].x = 400; overlay.nodes[1].y = 400;
  overlay.view.mapCamera.fit();
  const o = overlay.view.map.viewport;
  assert.ok(overlay.nodes[0].x * o.zoom + o.x >= 300 - 1e-6, `leftmost card ${overlay.nodes[0].x * o.zoom + o.x} is right of the panel edge`);
  assert.equal(overlay.view.mapCamera.canvasInsets().left, 300);
});

// ---- UX review A theme 3: zoom keeps the selected card ----
function zoomFixture({ selected = 'a', viewport = { x: 100, y: 200, zoom: 0.4 }, tools = { left: 12, top: 12, right: 700, bottom: 50 } } = {}) {
  const { view, nodes } = makeView();
  Object.assign(view.map, { viewport: { ...viewport } });
  nodes[0].x = 300; nodes[0].y = 150; nodes[1].x = 5000; nodes[1].y = 5000;
  view.selection.setSelected(selected);
  // Cards are drawn where the current viewport puts them (280 x 180 card units).
  const rectOf = node => { const v = view.map.viewport; const left = 0 + node.x * v.zoom + v.x, top = node.y * v.zoom + v.y; return { left, top, right: left + 280 * v.zoom, bottom: top + 180 * v.zoom }; };
  for (const node of nodes) view.mapCanvas.cardEls.set(node.id, { getBoundingClientRect: () => rectOf(node), focus() {} });
  view.contentEl = { querySelector: selector => (selector === '.vam-map-tools' ? { getBoundingClientRect: () => tools } : null) };
  return { view, nodes, rectOf };
}
const centre = rect => ({ x: (rect.left + rect.right) / 2, y: (rect.top + rect.bottom) / 2 });

test('zoom −/+ keeps the selected card centre where it is on screen; without a selection it zooms around the canvas centre', () => {
  const { view, nodes, rectOf } = zoomFixture();
  const before = centre(rectOf(nodes[0]));
  view.mapCamera.zoomBy(1.2, view.mapCamera.selectionAnchor() ?? undefined);
  const after = centre(rectOf(nodes[0]));
  assert.ok(Math.abs(before.x - after.x) < 1e-6 && Math.abs(before.y - after.y) < 1e-6, 'card centre did not move');
  assert.ok(view.map.viewport.zoom > 0.4);
  const none = zoomFixture({ selected: null });
  assert.equal(none.view.mapCamera.selectionAnchor(), null, 'no selection: no anchor');
  const v = { ...none.view.map.viewport };
  none.view.mapCamera.zoomBy(2, none.view.mapCamera.selectionAnchor() ?? undefined);
  assert.ok(Math.abs((500 - (500 - v.x) * (none.view.map.viewport.zoom / v.zoom)) - none.view.map.viewport.x) < 1e-6, 'centred on the 1000px canvas middle');
});

test('a selected card outside the canvas is not used as the zoom anchor', () => {
  const { view } = zoomFixture({ viewport: { x: 5000, y: 5000, zoom: 1 } });
  assert.equal(view.mapCamera.selectionAnchor(), null);
});

test('the percentage reset keeps the selected card and brings it into view when it ends up hidden', () => {
  // Zoomed out 0.4: the card sits at the top (under the toolbar) after the reset around its centre would push it out.
  const hidden = zoomFixture({ viewport: { x: 100, y: 20, zoom: 0.4 }, tools: { left: 12, top: 12, right: 700, bottom: 50 } });
  hidden.nodes[0].y = 0;
  hidden.view.mapCamera.resetZoom();
  assert.equal(hidden.view.map.viewport.zoom, 1);
  const rect = hidden.rectOf(hidden.nodes[0]);
  assert.ok(!inset.isObscured(rect, { left: 0, top: 0, right: 1000, bottom: 600 }, [{ left: 12, top: 12, right: 700, bottom: 50 }]), `card is visible after the reset (top ${rect.top})`);
  // A card that stays in view is left where the anchor put it (no extra camera move).
  const fine = zoomFixture({ viewport: { x: 100, y: 200, zoom: 0.5 } });
  const c0 = centre(fine.rectOf(fine.nodes[0]));
  fine.view.mapCamera.resetZoom();
  const c1 = centre(fine.rectOf(fine.nodes[0]));
  assert.ok(Math.abs(c0.x - c1.x) < 1e-6 && Math.abs(c0.y - c1.y) < 1e-6);
});

test('the zoom buttons anchor on the selection; the way back to 100% is the command, with no button for it', () => {
  const render = read('experiences/visual-map/view.ts');
  assert.match(render, /this\.mapCamera\.zoomBy\(1 \/ 1\.2, this\.mapCamera\.selectionAnchor\(\) \?\? undefined\)/);
  assert.match(render, /this\.mapCamera\.zoomIn\(\)/);
  assert.match(read('experiences/visual-map/map-camera.ts'), /this\.zoomBy\(stepIn\(this\.map\.viewport\.zoom\), this\.selectionAnchor\(\) \?\? undefined\)/);
  assert.doesNotMatch(render, /cls: "vam-zoom"/);
  assert.match(read('main.ts') + read('experiences/visual-map/card-actions.ts') + render, /map-zoom-reset/);
});

// ---- UX review A theme 4: status bar clearance ----
test('statusBarClearance: how far the floating status bar reaches into a target, 0 when it does not', () => {
  const target = { left: 0, right: 1000, bottom: 760 };
  assert.equal(inset.statusBarClearance(target, { left: 604, right: 1000, top: 733, bottom: 760 }), 27);
  assert.equal(inset.statusBarClearance(target, { left: 604, right: 1000, top: 732.4, bottom: 760 }), 28, 'rounds up');
  assert.equal(inset.statusBarClearance(target, null), 0, 'no status bar');
  assert.equal(inset.statusBarClearance(target, { left: 604, right: 604, top: 733, bottom: 760 }), 0, 'zero width');
  assert.equal(inset.statusBarClearance(target, { left: 604, right: 1000, top: 760, bottom: 760 }), 0, 'zero height');
  assert.equal(inset.statusBarClearance({ left: 0, right: 500, bottom: 760 }, { left: 604, right: 1000, top: 733, bottom: 760 }), 0, 'no horizontal overlap');
  assert.equal(inset.statusBarClearance({ left: 0, right: 604, bottom: 760 }, { left: 604, right: 1000, top: 733, bottom: 760 }), 0, 'touching edges');
  assert.equal(inset.statusBarClearance({ left: 0, right: 1000, bottom: 700 }, { left: 604, right: 1000, top: 733, bottom: 760 }), 0, 'status bar starts below the target');
});

test('the zoom controls, canvas hint, selection bar add the status bar clearance; the viewer defines the variable', () => {
  // The base rules keep their plain pixels (map-chat.cjs and the selection bar test read them); a following rule adds the clearance.
  assert.match(css, /^\.vam-zoom-controls \{ bottom: calc\(12px \+ var\(--vam-status-clearance, 0px\)\); \}$/m);
  assert.match(css, /^\.vam-canvas-overlay > \.vam-canvas-hint \{ bottom: calc\(12px \+ var\(--vam-status-clearance, 0px\)\); \}$/m);
  assert.match(css, /^\.vam-selection-bar \{ bottom: var\(--vam-status-clearance, 0px\); \}$/m);
  assert.match(read('experiences/sharing/viewer/viewer.css'), /--vam-status-clearance: 0px;/);
  const view = read('experiences/visual-map/view.ts');
  assert.match(read('experiences/visual-map/canvas-chrome.ts'), /^  syncStatusBarClearance\(\): void/m);
  assert.match(view, /onResize\(\): void \{[^}]*this\.canvasChrome\.syncStatusBarClearance\(\);/);
  assert.match(view, /this\.canvasChrome\.statusBarObserver\?\.disconnect\(\);/);
});

test('theme 5: the chat body adds the status bar clearance to its bottom padding, after the base rule', () => {
  assert.match(css, /^\.vam-map-chat > \.vam-map-chat-body \{ padding-bottom: calc\(12px \+ var\(--vam-status-clearance, 0px\)\); \}$/m);
  assert.ok(css.indexOf('.vam-map-chat > .vam-map-chat-body {') > css.indexOf('.vam-map-chat-body { display: flex'), 'after the base rule');
});

test('theme 7: the outline row buttons keep a transparent background under Obsidian\'s button rule, hover and active still tint', () => {
  assert.match(css, /^\.vam-outline-tree \.vam-outline-toggle, \.vam-outline-tree \.vam-outline-note \{ border: 0; box-shadow: none; background: transparent;/m);
  assert.match(css, /^\.vam-outline-tree \.vam-outline-note:hover, \.vam-outline-tree \.vam-outline-note\.is-active \{ background: var\(--background-modifier-hover\); \}$/m);
  assert.doesNotMatch(css, /^\.vam-outline-(toggle|note)(, |:hover|\.is-active)[^{]*\{[^}]*background/m, 'no unscoped (0,1,0) outline background rule is left');
});

// ---- persona #39: the card tool row and the multi-select bar never cover cards ----
// A 13-card map in the standard layout (column 360, gap 24, card 280 x 60..120) shown at 60%.
function thirteenCards(zoom, origin) {
  const heights = [120, 80, 100, 60, 90, 70, 110, 60, 80, 100, 60, 90, 70];
  const cards = [];
  let y = 0;
  heights.forEach((h, i) => {
    const col = i === 0 ? 0 : i <= 4 ? 1 : 2;
    if (i === 0 || i === 1 || i === 5) y = 0;
    cards.push({ id: i, x: col * 360, y, w: 280, h });
    y += h + 24;
  });
  return cards.map(c => ({ id: c.id, left: origin.x + c.x * zoom, top: origin.y + c.y * zoom, right: origin.x + (c.x + c.w) * zoom, bottom: origin.y + (c.y + c.h) * zoom }));
}
const overlapsAny = (rect, list) => list.some(o => rect.left < o.right && o.left < rect.right && rect.top < o.bottom && o.top < rect.bottom);
test('chooseCardToolsSpot: with 13 cards at 60%, the selected card\'s tool row covers no other card and no floating control, for every card', () => {
  const zoom = 0.6;
  const visible = { left: 0, right: 1400, top: 0, bottom: 900 };
  const controls = [{ left: 12, top: 12, right: 330, bottom: 52 }]; // the top-left canvas toolbar
  const cards = thirteenCards(zoom, { x: 40, y: 20 });
  const size = { width: 220, height: 32 };
  let legacyCovers = 0;
  for (const card of cards) {
    const others = cards.filter(o => o.id !== card.id);
    const row = { left: card.right - 10 * zoom - size.width, right: card.right - 10 * zoom };
    const spot = inset.chooseCardToolsSpot({ card, row, size, others, controls, visible });
    const moved = d => ({ left: d.left + spot.pan.dx, right: d.right + spot.pan.dx, top: d.top + spot.pan.dy, bottom: d.bottom + spot.pan.dy });
    // The old placement (above the card, right-aligned, 6px overlap) is what the test must catch: it covers neighbours on this map.
    const old = { left: row.left, right: row.right, top: card.top + 6 - size.height, bottom: card.top + 6 };
    if (overlapsAny(old, others)) legacyCovers++;
    assert.equal(spot.overlap, 0, `card ${card.id}: row on ${spot.side} covers a neighbour`);
    assert.equal(overlapsAny(spot.rect, others.map(moved)), false, `card ${card.id}: row rectangle meets a neighbour`);
    assert.equal(overlapsAny(spot.rect, controls), false, `card ${card.id}: row under the canvas toolbar`);
    assert.equal(overlapsAny(moved(card), controls), false, `card ${card.id}: card under the canvas toolbar`);
    assert.ok(spot.rect.left >= visible.left && spot.rect.right <= visible.right && spot.rect.top >= visible.top && spot.rect.bottom <= visible.bottom, `card ${card.id}: row inside the canvas`);
  }
  assert.ok(legacyCovers >= 3, `the old placement covers neighbours on this map (${legacyCovers} cards)`);
});
test('side tool row on the right clears the "+" button (14 card units) at low and high zoom; on the left only the plain 4px', () => {
  for (const zoom of [0.3, 0.6, 1, 2.5]) {
    assert.ok(inset.cardToolsSideGap('right', zoom) >= 14, `right gap at ${zoom}`);
    assert.equal(inset.cardToolsSideGap('right', zoom), 14 + 4 / zoom);
    assert.equal(inset.cardToolsSideGap('left', zoom), 4 / zoom);
  }
  // The spot chooser reserves that width: a row beside the card on the right starts that far from the card edge.
  const card = { left: 100, right: 300, top: 100, bottom: 200 };
  const boxed = [{ left: 0, right: 99, top: 90, bottom: 210 }, { left: 120, right: 280, top: 0, bottom: 99 }, { left: 120, right: 280, top: 201, bottom: 300 }];
  const spot = inset.chooseCardToolsSpot({ card, row: { left: 80, right: 290 }, size: { width: 200, height: 32 }, others: boxed, controls: [], visible: { left: 0, right: 1000, top: 0, bottom: 600 }, rightGap: 14 * 0.5 + 4 });
  assert.equal(spot.side, 'right');
  assert.equal(spot.rect.left, card.right + 14 * 0.5 + 4);
});
test('chooseCardToolsSpot still: with a card that runs out of sight on any side, the row lies whole in sight and clear of the bars, and no pan is asked', () => {
  const visible = { left: 0, right: 1000, top: 0, bottom: 700 }, size = { width: 220, height: 34 };
  const controls = [{ left: 0, right: 700, top: 0, bottom: 50 }, { left: 600, right: 1000, top: 650, bottom: 700 }];
  const jammed = [
    { left: 300, right: 600, top: -900, bottom: 1600 }, { left: 300, right: 600, top: -200, bottom: 690 }, { left: 300, right: 600, top: 40, bottom: 1200 },
    { left: -100, right: 1100, top: -100, bottom: 800 }, { left: 620, right: 960, top: 300, bottom: 1500 }
  ];
  for (const card of jammed) {
    const right = Math.min(card.right - 10, 992), row = { left: right - size.width, right };
    const others = [{ left: card.left - 500, right: card.left - 6, top: -900, bottom: 1600 }, { left: card.right + 6, right: card.right + 500, top: -900, bottom: 1600 }];
    const spot = inset.chooseCardToolsSpot({ card, row, size, others, controls, visible, still: true, title: { left: card.left, right: card.right, top: card.top, bottom: card.top + 40 } });
    const { rect } = spot, name = JSON.stringify(card);
    assert.ok(rect.left >= 0 && rect.right <= 1000 && rect.top >= 0 && rect.bottom <= 700, `in sight ${name} ${JSON.stringify(rect)}`);
    assert.ok(!controls.some(control => inset.rectsIntersect(rect, control)), `clear of the bars ${name}`);
    assert.deepEqual({ ...spot.pan }, { dx: 0, dy: 0 }, `no pan ${name}`);
    assert.ok(spot.side === 'top' || spot.side === 'bottom', name);
    const drawn = spot.side === 'top' ? card.top + 6 + spot.inset : card.bottom - 6 - spot.inset;
    assert.equal(drawn, spot.side === 'top' ? rect.bottom : rect.top, `the inset the stylesheet gets puts it there ${name}`);
  }
});

test('chooseCardToolsSpot: a card in the top-left corner pans clear of the canvas toolbar; a free card is not moved', () => {
  const visible = { left: 0, right: 1400, top: 0, bottom: 900 };
  const controls = [{ left: 12, top: 12, right: 330, bottom: 52 }];
  const size = { width: 220, height: 32 };
  const corner = { left: 20, top: 20, right: 300, bottom: 80 };
  const spot = inset.chooseCardToolsSpot({ card: corner, row: { left: 70, right: 290 }, size, others: [], controls, visible });
  assert.ok(spot.pan.dx > 0 || spot.pan.dy > 0, 'the canvas moves');
  assert.equal(overlapsAny({ left: corner.left + spot.pan.dx, right: corner.right + spot.pan.dx, top: corner.top + spot.pan.dy, bottom: corner.bottom + spot.pan.dy }, controls), false);
  const free = { left: 500, top: 400, right: 780, bottom: 460 };
  const calm = inset.chooseCardToolsSpot({ card: free, row: { left: 550, right: 770 }, size, others: [], controls, visible });
  assert.deepEqual({ ...calm.pan }, { dx: 0, dy: 0 }); assert.equal(calm.side, 'top');
  // Boxed in on every side: the side covering least wins and the row still lies in the canvas after the pan.
  const walls = [{ left: 0, top: 0, right: 1400, bottom: 395 }, { left: 0, top: 465, right: 1400, bottom: 900 }, { left: 0, top: 395, right: 495, bottom: 465 }, { left: 785, top: 395, right: 1400, bottom: 465 }];
  const boxed = inset.chooseCardToolsSpot({ card: free, row: { left: 550, right: 770 }, size, others: walls, controls, visible });
  assert.ok(boxed.overlap > 0);
});
test('chooseCardToolsSpot: a row above or below keeps touching its own card; a tight gap above sends it beside the card, not slid off', () => {
  // Measured in Obsidian at 40% (2026-11-06): 9.5px between this card and the one above, a card down-left, a 171x32 row.
  const visible = { left: -400, right: 1400, top: -200, bottom: 900 };
  const card = { left: 0, top: 100, right: 110, bottom: 145 };
  const others = [
    { left: 0, top: 50, right: 110, bottom: 90.5 },
    { left: 0, top: 155, right: 110, bottom: 200 },
    { left: -142, top: 124, right: -32, bottom: 162 }
  ];
  const size = { width: 171, height: 32 };
  const row = { left: card.right - 4 - size.width, right: card.right - 4 };
  const spot = inset.chooseCardToolsSpot({ card, row, size, others, controls: [], visible });
  assert.equal(spot.overlap, 0);
  if (spot.side === 'top' || spot.side === 'bottom') {
    const shared = Math.min(spot.rect.right, card.right) - Math.max(spot.rect.left, card.left);
    assert.ok(shared >= 32, `row on ${spot.side} shares ${shared}px with its card`);
  } else assert.equal(spot.side, 'right', 'the free side beside the card');
});
test('chooseCardToolsSpot: a card above the bottom-right zoom controls pans up, never off the bottom of the canvas', () => {
  const inset = load('experiences/visual-map/viewport-inset.ts');
  const visible = { left: 684, right: 1900, top: 127, bottom: 1200 };
  const zoom = { left: 1602, top: 1123, right: 1888, bottom: 1163 };
  const card = { left: 1484, right: 1624, top: 1100, bottom: 1141 };
  const spot = inset.chooseCardToolsSpot({ card, row: { left: 1451, right: 1624 }, size: { width: 173, height: 34 }, others: [], controls: [zoom], visible });
  const moved = { left: card.left + spot.pan.dx, right: card.right + spot.pan.dx, top: card.top + spot.pan.dy, bottom: card.bottom + spot.pan.dy };
  assert.ok(moved.bottom <= visible.bottom && moved.top >= visible.top, `card stays on the canvas: ${JSON.stringify(moved)}`);
  assert.ok(moved.right <= visible.right && moved.left >= visible.left, `card stays on the canvas: ${JSON.stringify(moved)}`);
  assert.equal(inset.rectsIntersect(moved, zoom), false, 'and clear of the controls');
  assert.equal(inset.rectsIntersect(spot.rect, zoom), false, 'with its tool row');
  // Down still wins near the top of the canvas (the toolbar case), so the old behaviour stays where it fits.
  const tools = { left: 700, top: 139, right: 1500, bottom: 201 };
  const high = { left: 1000, right: 1140, top: 150, bottom: 190 };
  const under = inset.chooseCardToolsSpot({ card: high, row: { left: 967, right: 1140 }, size: { width: 173, height: 34 }, others: [], controls: [tools], visible });
  assert.ok(under.pan.dy > 0, 'a card under the top toolbar still pans down');
});
// A full repaint hands focus back to the selected card, whose focusin measures the tool row. On a stage without its transform the
// card reads at scale 1 with no pan, so the row "needed" a pan of thousands of pixels and the whole map left the canvas (owner, 2026-11-06).
test('a repaint gives the new stage its viewport before any card is drawn or focused', () => {
  const view = read('experiences/visual-map/view.ts');
  const paint = view.slice(view.indexOf('private paint(): void {'), view.indexOf('private renderNode('));
  const stage = paint.indexOf('this.mapCanvas.stageEl = this.mapCanvas.viewportEl.createDiv("vam-stage")');
  const applied = paint.indexOf('this.mapCamera.applyStageTransform()');
  const firstFocus = paint.indexOf('.focus({ preventScroll: true })', stage);
  const firstCard = paint.indexOf('this.renderNode(', stage);
  assert.ok(stage >= 0 && firstFocus > stage && firstCard > stage, 'paint still has the steps this test orders');
  assert.ok(applied > stage, 'the stage gets its transform in paint');
  assert.ok(applied < firstFocus && applied < firstCard, 'before a card is drawn or focused');
  assert.match(require('node:fs').readFileSync(require('node:path').join(__dirname, '..', 'experiences/visual-map/map-camera.ts'), 'utf8'), /\n  applyStageTransform\(\): void \{[\s\S]*?style\.transform = `translate\(\$\{x\}px, \$\{y\}px\) scale\(\$\{zoom\}\)`/);
  assert.match(require('node:fs').readFileSync(require('node:path').join(__dirname, '..', 'experiences/visual-map/map-camera.ts'), 'utf8'), /\n  applyStageTransform\(\): void \{[\s\S]*?--vam-zoom/, 'the tool row counter-scale is measured right too');
});
test('card tools: labelled buttons from the card action list (Style, Note, More) in the selected card toolbar; no Add, no icon-only hover tools, no + circle', () => {
  const view = ['view.ts', 'card-toolbar.ts'].map(name => read(`experiences/visual-map/${name}`)).join('\n');
  // B08: the toolbar is drawn from the action list (CARD_TOOLBAR), each button's class from CARD_TOOL_CLASSES.
  assert.match(view, /paintCardToolbar\(tools: HTMLElement, node: MapNode, firstText = false\): void \{[\s\S]*?actionsFor\("toolbar", ctx\)/);
  assert.match(read('experiences/visual-map/card-menu.ts'), /openCardMoreMenu\(button: HTMLElement, node: MapNode\)/, 'the toolbar More menu');
  const classes = view.slice(view.indexOf('const CARD_TOOL_CLASSES'), view.indexOf('};', view.indexOf('const CARD_TOOL_CLASSES')));
  assert.doesNotMatch(classes, /vam-ai-explore/, 'no AI explore button: the chat window is the one way into AI');
  for (const cls of ['vam-card-tool-style', 'vam-detail-button']) assert.match(classes, new RegExp(`"${cls}"`), `${cls} button`);
  assert.match(view, /"vam-card-tool-more"/, 'the More button');
  assert.doesNotMatch(view, /vam-add-child-tool/, 'the toolbar has no Add (the edge + and Cmd-Enter add a subtopic)');
  assert.doesNotMatch(view, /"vam-node-tool"|"vam-fold-tool"|"vam-structure-tool"|"vam-select-subtopics-tool"|"vam-add-child"/, 'no icon-only hover tools, no + circle');
  assert.match(fs.readFileSync(path.join(root, 'experiences/visual-map/selection-bar.ts'), 'utf8'), /private openSelectionMoreMenu\(/, 'the selection bar keeps its More');
  assert.match(view, /alignCardTools\(card: HTMLElement\)[\s\S]*placeCardTools\(card, tools/);
  const { translate } = load('i18n.ts');
  for (const lang of ['en', 'zh-TW', 'zh-CN']) for (const key of ['ui.card_more', 'ui.selection_more_hint', 'ui.selection_more', 'ui.selected_count_0']) {
    assert.notEqual(translate(lang, key), key, `${lang} ${key}`);
  }
  const css = fs.readFileSync(path.join(root, 'styles.css'), 'utf8');
  assert.match(css, /\.vam-node > \.vam-node-tools\.is-below \{[^}]*top: calc\(100% - 6px/);
  assert.match(css, /\.vam-node > \.vam-node-tools\.is-side-right \{/);
  assert.match(css, /\.vam-node > \.vam-node-tools\.is-side-left \{/);
  // A row beside the card keeps an invisible bridge over the gap, so the pointer does not leave the card on the way to it.
  assert.match(css, /\.vam-node > \.vam-node-tools\.is-side-left::after \{ left: 100%; \}/);
  // Leaving the card hides the row only after a moment, and it stays clickable meanwhile (visibility, not pointer-events, hides it).
  assert.match(css, /\.vam-node > \.vam-node-tools \{ position: absolute;[^}]*opacity: 0; visibility: hidden;[^}]*visibility 0s linear 300ms/);
  assert.doesNotMatch(css, /\.vam-node > \.vam-node-tools \{ position: absolute;[^}]*pointer-events: none/);
  assert.match(css, /\.vam-node:focus-within > \.vam-node-tools, \.vam-viewport:not\(\.is-selecting\) \.vam-node\.is-selected > \.vam-node-tools \{ opacity: 1; visibility: visible; transform: none; transition-delay: 0s; \}/);
  assert.doesNotMatch(css, /\.vam-node:hover > \.vam-node-tools/, 'hover alone no longer shows the toolbar');
  assert.match(css, /\.vam-node > \.vam-node-tools\.is-side-right::after \{ right: 100%; \}/);
  assert.match(css, /is-side-right::after \{ content: ""; position: absolute;[^}]*width: calc\(var\(--vam-tools-gap, 4px\) \+ 6px\)/);
});
test('selection bar: nothing before the first card is picked; then a narrow bottom bar whose main button follows the count', () => {
  const view = bareView({ expansionBatches: new Map(), settings: { ...DEFAULT_SETTINGS, language: 'en' } }, { notes: new Map([['a', { title: 'A' }], ['b', { title: 'B' }]]), map: { nodes: [] }, path: 'Map.md' });
  view.mergeFlow.mergeCheck = () => ({ ok: true }); view.runAvailability.multiResearchKey = () => 'k';
  const host = () => { const el = fakeEl(); el.toggleClass = (name, on) => (on ? el.classes.add(name) : el.classes.delete(name)); return el; };
  setSelection(view, true, []);
  const none = host(); const empty = view.selectionBar.renderSelectionBar(none);
  assert.equal(empty.children.length, 0, 'no content before a card is picked');
  assert.ok(empty.classes.has('is-empty')); assert.equal(none.classes.has('has-selection-bar'), false);
  const labels = bar => bar.children.filter(c => c.tag === 'button').map(c => c.text);
  setSelection(view, true, ['a']);
  const one = host(); const oneBar = view.selectionBar.renderSelectionBar(one);
  assert.deepEqual(labels(oneBar), ['Merge', 'Research', 'Check against the web', 'Color ▾', 'Size ▾', 'Move to…', '⋯', 'Done'], 'P3 order; B09: no "?" (it is the ⋯ menu\'s last row)');
  assert.ok(one.classes.has('has-selection-bar'));
  assert.ok(oneBar.children.find(c => c.text === 'Research').classes.has('mod-cta'));
  assert.equal(oneBar.children.find(c => c.text === 'Merge').classes.has('mod-cta'), false);
  setSelection(view, true, ['a', 'b']);
  const two = view.selectionBar.renderSelectionBar(host());
  assert.ok(two.children.find(c => c.text === 'Merge').classes.has('mod-cta'));
  assert.equal(two.children.find(c => c.text === 'Research').classes.has('mod-cta'), false);
  for (const button of two.children.filter(c => c.tag === 'button')) assert.ok(button.attrs['aria-label'] || button.text, 'every button is named');
  assert.ok(two.children.find(c => c.classes.has('vam-selection-more')).attrs['aria-label']);
  assert.equal(two.children.find(c => c.classes.has('vam-selection-help')), undefined);
  const css = fs.readFileSync(path.join(root, 'styles.css'), 'utf8');
  assert.match(css, /^\.vam-selection-bar \{[^}]*bottom: 0; left: 0; right: 0;/m);
  assert.match(css, /^\.vam-selection-bar\.is-empty \{ display: none; \}/m);
  assert.match(css, /^\.vam-canvas\.has-selection-bar \{ padding-bottom: 44px;/m);
});

test('selection bar (B09): an action that cannot run keeps its button (aria-disabled, never natively disabled) and the reason is one line under the row; "Selected N" reads in every language', () => {
  const notices = [], RealNotice = obsidian.Notice; obsidian.Notice = class { constructor(m) { notices.push(m); } };
  const view = bareView({ expansionBatches: new Map(), settings: { ...DEFAULT_SETTINGS, language: 'en' } }, { notes: new Map([['a', { title: 'A' }], ['b', { title: 'B' }]]), map: { nodes: [] }, path: 'Map.md' });
  obsidian.Notice = RealNotice; let merges = 0; view.mergeFlow.openMerge = () => { merges++; };
  view.runAvailability.multiResearchKey = () => 'k';
  const host = () => { const el = fakeEl(); el.toggleClass = (name, on) => (on ? el.classes.add(name) : el.classes.delete(name)); return el; };
  const { translate } = load('i18n.ts');
  view.mergeFlow.mergeCheck = () => ({ ok: false, reason: 'ui.merge_needs_two' });
  setSelection(view, true, ['a']);
  const workspace = host(); const off = view.selectionBar.renderSelectionBar(workspace);
  const merge = off.children.find(c => c.text === 'Merge');
  assert.equal(merge.disabled, false); assert.equal(merge.attrs['aria-disabled'], 'true'); assert.equal(merge.attrs.title, translate('en', 'ui.merge_needs_two'));
  const why = off.children.filter(c => c.tag === 'span' && c.text === translate('en', 'ui.merge_needs_two'));
  assert.equal(why.length, 1); assert.equal(why[0].text, translate('en', 'ui.merge_needs_two'));
  merge.handlers.get('click')({ stopPropagation() {} }); assert.equal(merges, 0, 'a click on the aria-disabled Merge never opens the merge'); assert.deepEqual(notices, [translate('en', 'ui.merge_needs_two')], 'and says why');
  assert.equal(off.children.at(-1), why[0], 'the reason line is below the row'); assert.ok(off.classes.has('has-why')); assert.ok(workspace.classes.has('has-selection-why'));
  view.mergeFlow.mergeCheck = () => ({ ok: true });
  setSelection(view, true, ['a', 'b']);
  const okWorkspace = host(); const on = view.selectionBar.renderSelectionBar(okWorkspace);
  assert.equal(on.children.filter(c => c.tag === 'span' && c.attrs['aria-hidden'] !== 'true').length, 1, 'only the count span (and the group dividers): no reason line'); assert.equal(okWorkspace.classes.has('has-selection-why'), false);
  assert.equal(on.children.find(c => c.text === 'Merge').attrs['aria-disabled'], undefined);
  assert.equal(translate('zh-TW', 'ui.selected_count_0', 3), '已選 3 張'); assert.equal(translate('en', 'ui.selected_count_0', 3), '3 selected');
  assert.equal(translate('zh-TW', 'ui.card_action_off_no_lockable'), '選取的卡都不能鎖定');
});

// F13b: Show all with a card selected whose tool row can only sit beside it (docked chat, canvas 640 wide at left 384).
function fitWithToolsFixture(clock) {
  const { view } = makeView(clock);
  const canvas = { left: 384, top: 126, right: 1024, bottom: 800 };
  const nodes = [{ id: 'c1', x: 0, y: 0 }, { id: 'c2', x: 0, y: 180 }, { id: 'c3', x: 0, y: 360 }, { id: 'c0', x: -360, y: 180 }]
    .map(n => ({ ...n, path: n.id + '.md', parentId: null }));
  view.map = { nodes, viewport: { x: 0, y: 0, zoom: 1 } };
  view.keyboardNav.canvasNodes = () => nodes;
  delete view.mapCamera.transform; // the real transform: it re-aligns the open tool row, which can pan
  view.mapCanvas.textEls = new Map(); view.mapCanvas.summaryEls = new Map();
  view.mapCanvas.viewportEl = { toggleClass() {}, clientWidth: 640, clientHeight: 674, getBoundingClientRect: () => canvas };
  view.mapCanvas.stageEl = { style: { setProperty() {} }, querySelector: () => null, setAttribute() {}, removeAttribute() {} };
  view.contentEl = { querySelector: () => null };
  view.mapCamera.canvasInsets = () => ({ top: 0, right: 0, bottom: 0, left: 0 });
  view.mapCanvas.announcer = null;
  const style = { removeProperty() {}, setProperty() {} };
  const tools = { style, toggleClass() {}, getBoundingClientRect: () => ({ width: 173, height: 32 }) };
  const rectOf = node => { const v = view.map.viewport; const left = canvas.left + node.x * v.zoom + v.x, top = canvas.top + node.y * v.zoom + v.y; return { left, top, right: left + 280 * v.zoom, bottom: top + 180 * v.zoom, width: 280 * v.zoom, height: 180 * v.zoom }; };
  for (const node of nodes) view.mapCanvas.cardEls.set(node.id, { isConnected: true, getBoundingClientRect: () => rectOf(node), querySelector: () => tools });
  view.selection.setSelected('c2');
  view.setupFloating = null;
  return { view, canvas, nodes, rectOf };
}
test('F13b: Show all keeps the fitted viewport when the selected card tool row would pan the canvas, and every card stays inside it', () => {
  const { view, canvas, nodes, rectOf } = fitWithToolsFixture();
  const fitted = inset.fitViewport({ minX: -360, minY: 0, maxX: 280, maxY: 540 }, { width: 640, height: 674 }, { top: 0, right: 0, bottom: 0, left: 0 });
  view.mapCamera.fit();
  assert.deepEqual({ ...view.map.viewport }, { ...fitted }, 'the viewport is the one fit computed');
  for (const node of nodes) {
    const r = rectOf(node);
    assert.ok(r.left >= canvas.left && r.right <= canvas.right && r.top >= canvas.top && r.bottom <= canvas.bottom, `card ${node.id} inside the canvas`);
  }
});
test('F13b: a user selection (not a framing action) still pans a card clear of the toolbar tool row', () => {
  const { view } = fitWithToolsFixture();
  view.map.viewport = { ...inset.fitViewport({ minX: -360, minY: 0, maxX: 280, maxY: 540 }, { width: 640, height: 674 }, { top: 0, right: 0, bottom: 0, left: 0 }) };
  const before = view.map.viewport.x;
  view.cardToolbar.alignCardTools(view.mapCanvas.cardEls.get('c2'));
  assert.notEqual(view.map.viewport.x, before, 'the canvas still pans outside a framing action');
});

test('A card that 逐層看 draws in place of the map moves no camera, also while a repaint has not hidden the map card yet', () => {
  const { view } = fitWithToolsFixture();
  view.map.viewport = { ...inset.fitViewport({ minX: -360, minY: 0, maxX: 280, maxY: 540 }, { width: 640, height: 674 }, { top: 0, right: 0, bottom: 0, left: 0 }) };
  const before = { ...view.map.viewport };
  const card = view.mapCanvas.cardEls.get('c2');
  card.dataset = { nodeId: 'c2' };
  card.hasClass = () => false;
  view.mapCamera.inLevels = id => id === 'c2';
  view.cardToolbar.alignCardTools(card);
  assert.deepEqual({ ...view.map.viewport }, before);
});
test('The pinned 逐層看／摘要全開 switch leaves the corner to 完成選取 while cards are picked', () => {
  const css = require('node:fs').readFileSync(require('node:path').join(__dirname, '..', 'styles.css'), 'utf8');
  const left = rule => Number(css.match(new RegExp(rule + ' \\{[^}]*left: (\\d+)px'))[1]);
  // The icon: 30px wide, 2px padding and 1px border on both sides.
  assert.ok(left('\\.is-selecting > \\.vam-level-switch\\.is-fixed') >= left('\\.vam-map-tools') + 36);
});

// Review round 1, M3: framing a reply's ring with one to three cards must show the picture they circle too.
test('M3: fitCards on ring cards frames the picture as well, not only the cards (and plain fit-only frames are unchanged)', () => {
  const { view, nodes } = makeView();
  nodes[0].x = 0; nodes[0].y = 0; nodes[1].parentId = null; nodes[1].x = 0; nodes[1].y = 800;
  view.map.canvasItems = [{ id: 'img', kind: 'annotated-image', path: 'a.png', x: 100, y: 100, w: 720, h: 600, anchors: [{ id: 'p', at: { kind: 'image-2d', x: 0.5, y: 0.5 } }], relations: [{ kind: 'related', from: 'p', to: 'b', ring: true }] }];
  view.mapCamera.fitCards(new Set(['b']));
  const v = view.map.viewport;
  const inside = (x, y) => x * v.zoom + v.x >= -1e-6 && x * v.zoom + v.x <= 1000 + 1e-6 && y * v.zoom + v.y >= -1e-6 && y * v.zoom + v.y <= 600 + 1e-6;
  assert.ok(inside(100, 100) && inside(820, 700), 'both corners of the picture are on screen');
  assert.ok(inside(0, 800) && inside(280, 980), 'and so is the card');
  // A card that is no ring member frames only itself, as before.
  const other = makeView();
  other.nodes[1].x = 0; other.nodes[1].y = 800;
  other.view.map.canvasItems = [{ id: 'img', kind: 'annotated-image', path: 'a.png', x: 100, y: 100, w: 720, h: 600, anchors: [], relations: [] }];
  other.view.mapCamera.fitCards(new Set(['b']));
  const o = other.view.map.viewport;
  assert.ok(Math.abs(o.zoom - 1) < 1e-9 || o.zoom > v.zoom, 'the picture is not part of this frame');
});

test('F5: with the + circle gone, no CSS rule is left for it and the row keeps its stacking order', () => {
  assert.ok(css.match(/\.vam-node > \.vam-node-tools \{[^}]*z-index: (\d+)/), 'the row has a stacking order');
  assert.doesNotMatch(css, /\.vam-add-child/, 'no rule for the removed + button');
});

test('card tool rows: stay clickable below 60% zoom, and with several cards selected only focus shows one', () => {
  const view = bareView({});
  const toggles = [];
  view.mapCanvas.viewportEl = { toggleClass: (name, on) => { if (name !== 'is-zoom-overview' && name !== 'is-zoom-detail') toggles.push([name, on]); } }; // the B12 tier classes have their own test
  view.mapCanvas.stageEl = { style: { setProperty() {} }, querySelectorAll: () => [] };
  view.map = { viewport: { x: 0, y: 0, zoom: 0.59 } };
  view.mapCamera.applyStageTransform();
  view.map.viewport.zoom = 0.6;
  view.mapCamera.applyStageTransform();
  assert.deepEqual(toggles.filter(([name]) => name === 'is-zoomed-out'), [['is-zoomed-out', true], ['is-zoomed-out', false]]);
  assert.deepEqual(toggles.filter(([name]) => name === 'is-edge-tight').map(([, on]) => on), [true, true], 'the edge button keeps only its plus while its words do not fit the column gap');
  toggles.length = 0;
  view.selection.setSelected('a');
  view.selection.replaceMulti([]);
  view.cardToolbar.syncToolsVisibility();
  view.selection.replaceMulti(['a', 'b']);
  view.cardToolbar.syncToolsVisibility();
  assert.deepEqual(toggles, [['is-multi-selected', false], ['is-multi-selected', true]]);
  assert.doesNotMatch(css, /is-zoomed-out \.vam-node > \.vam-node-tools/, 'a zoomed-out row is never shown-but-dead: no rule hides or disables it');
  assert.match(css, /\.vam-viewport\.is-multi-selected:not\(\.is-selecting\) \.vam-node\.is-selected:not\(:focus-within\) > \.vam-node-tools \{[^}]*visibility: hidden/);
});

test('card tool rows: a full repaint keeps the several-selected class on the new viewport', () => {
  const src = fs.readFileSync(path.join(root, 'experiences/visual-map/view.ts'), 'utf8');
  const made = src.indexOf('this.mapCanvas.viewportEl = this.levels.mark(canvas.createDiv("vam-viewport"));');
  assert.ok(made > 0, 'render makes the viewport');
  const next = src.slice(made, src.indexOf('const overlay = canvas.createDiv', made));
  assert.match(next, /this\.cardToolbar\.syncToolsVisibility\(\);/, 'the new viewport gets is-multi-selected before cards show');
});

// V3.3 B28 fix: the selected card's tool row must never sit over its own edge entries ("+ card", "✦ AI card"). Both are
// counter-scaled below 100% (styles.css), so on screen the pills keep their 22px height, 4px off the card edge, and the
// column (right/left: two pills, 8px gap) or row (up/down: 74px + 8px + 70px) is centred on the card's side.
function edgePillRect(card, side, zoom) {
  const k = zoom * Math.max(1, 1 / zoom), off = 4 * k, cx = (card.left + card.right) / 2, cy = (card.top + card.bottom) / 2;
  const colH = (22 * 2 + 8) * k, colW = 74 * k, rowW = (74 + 8 + 70) * k, rowH = 22 * k;
  if (side === 'right') return { left: card.right + off, right: card.right + off + colW, top: cy - colH / 2, bottom: cy + colH / 2 };
  if (side === 'left') return { left: card.left - off - colW, right: card.left - off, top: cy - colH / 2, bottom: cy + colH / 2 };
  if (side === 'down') return { left: cx - rowW / 2, right: cx + rowW / 2, top: card.bottom + off, bottom: card.bottom + off + rowH };
  return { left: cx - rowW / 2, right: cx + rowW / 2, top: card.top - off - rowH, bottom: card.top - off };
}
test('B28 fix: at 30%, 41% and 100% the tool row never covers the edge entries in any direction (they are a rect it avoids)', () => {
  const visible = { left: 0, right: 2000, top: 0, bottom: 1400 }, size = { width: 173, height: 32 };
  for (const zoom of [0.3, 0.41, 1]) {
    const w = 280 * zoom, h = 180 * zoom, card = { left: 900, top: 600, right: 900 + w, bottom: 600 + h };
    const above = { left: card.left, right: card.right, top: card.top - h, bottom: card.top };
    const below = { left: card.left, right: card.right, top: card.bottom, bottom: card.bottom + h };
    const beside = { left: card.right + 40 * zoom, right: card.right + 40 * zoom + w, top: card.top, bottom: card.bottom };
    // Neighbours that push the row onto the entries' side when the entries are not avoided.
    const crowd = { right: [above, below], left: [above, below, beside], down: [above], up: [] };
    for (const side of ['right', 'left', 'down', 'up']) {
      const pill = edgePillRect(card, side, zoom);
      const row = { left: card.right - 10 * zoom - size.width, right: card.right - 10 * zoom };
      const spot = inset.chooseCardToolsSpot({ card, row, size, others: crowd[side], controls: [], visible, rightGap: inset.cardToolsSideGap('right', zoom) * zoom, avoid: [pill] });
      assert.equal(inset.rectsIntersect(spot.rect, pill), false, `${Math.round(zoom * 100)}% ${side}: row ${spot.side} ${JSON.stringify(spot.rect)} covers the entries ${JSON.stringify(pill)}`);
    }
  }
});
test('B28 fix: the view hands the selected card\'s own edge entries to the tool-row placement (41%, right-growing map)', () => {
  const { view } = makeView();
  const canvas = { left: 0, top: 0, right: 1400, bottom: 900 }, zoom = 0.41;
  const nodes = [{ id: 'c1', x: 0, y: 0 }, { id: 'c2', x: 0, y: 180 }, { id: 'c3', x: 0, y: 360 }, { id: 'c0', x: -360, y: 180 }]
    .map(n => ({ ...n, path: n.id + '.md', parentId: null }));
  view.map = { nodes, viewport: { x: 500, y: 300, zoom } };
  view.mapCanvas.viewportEl = { toggleClass() {}, clientWidth: 1400, clientHeight: 900, getBoundingClientRect: () => canvas };
  view.contentEl = { querySelector: () => null };
  view.mapCamera.canvasInsets = () => ({ top: 0, right: 0, bottom: 0, left: 0 });
  const rectOf = node => { const v = view.map.viewport; const left = canvas.left + node.x * v.zoom + v.x, top = canvas.top + node.y * v.zoom + v.y; return { left, top, right: left + 280 * v.zoom, bottom: top + 180 * v.zoom, width: 280 * v.zoom, height: 180 * v.zoom }; };
  const classes = new Set();
  const tools = { style: { removeProperty() {}, setProperty() {} }, toggleClass: (name, on) => (on ? classes.add(name) : classes.delete(name)), getBoundingClientRect: () => ({ width: 173, height: 32 }) };
  const c2 = nodes[1];
  const edge = { getBoundingClientRect: () => edgePillRect(rectOf(c2), 'right', view.map.viewport.zoom) };
  for (const node of nodes) view.mapCanvas.cardEls.set(node.id, { isConnected: true, getBoundingClientRect: () => rectOf(node), querySelector: selector => (selector === ':scope > .vam-node-tools' ? tools : node === c2 && selector === ':scope > .vam-card-edge' ? edge : null) });
  view.cardToolbar.alignCardTools(view.mapCanvas.cardEls.get('c2'));
  assert.equal(classes.has('is-side-right'), false, 'the row is not put beside the card over the "+ card" entries');
});

test('a folded card keeps its Expand button clear of its own tool row, and pressing the button does not focus the card', () => {
  const { view } = makeView();
  const canvas = { left: 0, top: 0, right: 1400, bottom: 900 };
  const nodes = [0, 1, 2].map(i => ({ id: `c${i}`, x: 0, y: i * 126, path: `c${i}.md`, parentId: null }));
  view.map = { nodes, viewport: { x: 500, y: 300, zoom: 0.82 } };
  view.mapCanvas.viewportEl = { toggleClass() {}, clientWidth: 1400, clientHeight: 900, getBoundingClientRect: () => canvas };
  view.contentEl = { querySelector: () => null };
  view.mapCamera.canvasInsets = () => ({ top: 0, right: 0, bottom: 0, left: 0 });
  const rectOf = node => { const v = view.map.viewport, left = node.x * v.zoom + v.x, top = node.y * v.zoom + v.y; return { left, top, right: left + 280 * v.zoom, bottom: top + 102 * v.zoom, width: 280 * v.zoom, height: 102 * v.zoom }; };
  const foldOf = node => { const card = rectOf(node); return { left: card.right - 52, right: card.right - 12, top: card.top + 11, bottom: card.top + 30 }; };
  const place = foldShown => {
    const classes = new Set(), style = {};
    const tools = { style: { removeProperty: name => { delete style[name]; }, setProperty: (name, value) => { style[name] = value; } }, toggleClass: (name, on) => (on ? classes.add(name) : classes.delete(name)), getBoundingClientRect: () => ({ width: 120, height: 32 }) };
    for (const node of nodes) view.mapCanvas.cardEls.set(node.id, { isConnected: true, getBoundingClientRect: () => rectOf(node), querySelector: selector => (selector === ':scope > .vam-node-tools' ? tools : foldShown && selector === '.vam-node-header > .vam-collapse-button' ? { getBoundingClientRect: () => foldOf(node) } : null) });
    view.cardToolbar.alignCardTools(view.mapCanvas.cardEls.get('c1'));
    const card = rectOf(nodes[1]), zoom = view.map.viewport.zoom;
    if (classes.has('is-side-left') || classes.has('is-side-right') || classes.has('is-below')) return false;
    const bottom = card.top + 6 + parseFloat(style['--vam-tools-inset'] || '0') * zoom;
    const right = card.right - 10 * zoom + parseFloat(style.translate || '0') * zoom;
    return inset.rectsIntersect({ left: right - 120, right, top: bottom - 32, bottom }, foldOf(nodes[1]));
  };
  assert.equal(place(true), false, 'the row is not over the Expand button');
  const button = { on: {}, classes: [], attrs: {}, addClass(...names) { this.classes.push(...names); }, setAttr(name, value) { this.attrs[name] = value; }, addEventListener(name, run) { this.on[name] = run; } };
  let opened = 0, kept = 0;
  const order = [];
  view.uiParts.foldButton({ createEl: () => button, closest: selector => (selector === '.vam-node' ? { isConnected: true, focus: () => order.push('focus') } : null) }, 4, () => { opened++; order.push('open'); });
  button.on.mousedown({ preventDefault: () => kept++ });
  button.on.click({ stopPropagation() {} });
  assert.deepEqual([opened, kept, button.attrs['aria-expanded']], [1, 1, 'false']);
  assert.deepEqual(order, ['focus', 'open'], 'the click gives the card the focus, so the arrow keys go on from it');
  // Leaving another card's text field redraws the canvas while the focus moves: the old card is gone, the new one takes it.
  const redrawn = { focus: () => order.push('new card') };
  const old = { isConnected: true, dataset: { nodeId: 'c1' }, focus() { this.isConnected = false; } };
  view.contentEl = { querySelector: selector => (selector === '[data-node-id="c1"]' ? redrawn : null) };
  view.uiParts.foldButton({ createEl: () => button, closest: () => old }, 4, () => order.push('open'));
  order.length = 0;
  button.on.click({ stopPropagation() {} });
  assert.deepEqual(order, ['new card', 'open']);
});

test('chooseCardToolsSpot: at 25% a selected 70x25 card keeps its centre free of the tool row, so the second click of a double-click hits the card', () => {
  const card = { left: 400, right: 470, top: 300, bottom: 325 };
  const size = { width: 173, height: 32 };
  const row = { left: card.right - 2.5 - size.width, right: card.right - 2.5 };
  // Neighbours 14px above and below and on both sides: only a row pushed deep into the card clears them.
  const others = [{ left: 380, right: 490, top: 200, bottom: 286 }, { left: 380, right: 490, top: 339, bottom: 440 }, { left: 200, right: 396, top: 286, bottom: 339 }, { left: 474, right: 700, top: 286, bottom: 339 }];
  const visible = { left: 0, right: 1400, top: 0, bottom: 900 };
  const spot = inset.chooseCardToolsSpot({ card, row, size, others, controls: [], visible });
  const centre = { x: (card.left + card.right) / 2, y: (card.top + card.bottom) / 2 };
  const hit = spot.rect.left <= centre.x && centre.x <= spot.rect.right && spot.rect.top <= centre.y && centre.y <= spot.rect.bottom;
  assert.equal(hit, false, `row on ${spot.side} (inset ${spot.inset}) sits over the card centre: the double-click would press the row`);
  const reach = spot.side === 'top' ? spot.rect.bottom - card.top : spot.side === 'bottom' ? card.bottom - spot.rect.top : 0;
  assert.ok(reach < (card.bottom - card.top) / 2, `row reaches ${reach}px into a 25px card`);
});

test('chooseCardToolsSpot: at 25% the tool row stays off the card title (empty header and status chip) when another clear spot exists', () => {
  const card = { left: 400, right: 470, top: 300, bottom: 325 };
  const size = { width: 173, height: 32 };
  const row = { left: card.right - 2.5 - size.width, right: card.right - 2.5 };
  const visible = { left: 0, right: 1400, top: 0, bottom: 900 };
  const above = { left: 380, right: 490, top: 200, bottom: 270 };
  const below = { left: 380, right: 490, top: 355, bottom: 440 };
  const cases = [
    { name: 'empty header (title 5-10px down), room above and below', title: { left: 404, right: 466, top: 305, bottom: 310 }, others: [above, below] },
    { name: 'status chip (title 11-16px down), room above and below', title: { left: 404, right: 466, top: 311, bottom: 316 }, others: [above, below] },
    { name: 'status chip, only above is free', title: { left: 404, right: 466, top: 311, bottom: 316 }, others: [below] }
  ];
  for (const c of cases) {
    const spot = inset.chooseCardToolsSpot({ card, row, size, others: c.others, controls: [], visible, title: c.title });
    assert.equal(inset.rectsIntersect(spot.rect, c.title), false, `${c.name}: row on ${spot.side} (inset ${spot.inset}) covers the title, so a double-click would not rename`);
    assert.equal(c.others.some(o => inset.rectsIntersect(spot.rect, o)), false, `${c.name}: row covers a neighbour`);
  }
});
test('chooseCardToolsSpot: a spot over the title is still taken when every other spot covers a neighbour', () => {
  const card = { left: 400, right: 470, top: 300, bottom: 325 };
  const size = { width: 173, height: 32 };
  const row = { left: card.right - 2.5 - size.width, right: card.right - 2.5 };
  const others = [{ left: 380, right: 490, top: 200, bottom: 286 }, { left: 380, right: 490, top: 339, bottom: 440 }, { left: 200, right: 396, top: 286, bottom: 339 }, { left: 474, right: 700, top: 286, bottom: 339 }];
  const title = { left: 404, right: 466, top: 305, bottom: 310 };
  const spot = inset.chooseCardToolsSpot({ card, row, size, others, controls: [], visible: { left: 0, right: 1400, top: 0, bottom: 900 }, title });
  assert.ok(spot.rect, 'a spot is still chosen');
});

test('Show all reads each card height from the drawn card, with no search of the page per card', () => {
  const { view, nodes } = makeView();
  nodes[1].x = 400; nodes[1].y = 300;
  let searches = 0;
  view.mapCanvas.stageEl = { ...view.mapCanvas.stageEl, querySelector() { searches++; return { offsetHeight: 900 }; } };
  view.mapCanvas.cardEls = new Map(nodes.map(n => [n.id, { offsetHeight: 900, querySelector: () => null }]));
  view.mapCamera.fit();
  assert.equal(searches, 0);
  const vp = view.map.viewport;
  assert.ok((300 + 900) * vp.zoom + vp.y <= 600 + 1e-6, 'the drawn height is what is framed');
});

test('opening a branch pans just enough to show its cards, at the same zoom, and never pushes the opened card out', () => {
  const { panToShow } = support.load('experiences/visual-map/viewport-pan.ts');
  const size = { width: 1056, height: 774 }, inset = { top: 0, right: 40, bottom: 80, left: 0 };
  const box = (x, y) => ({ x, y, w: 280, h: 80 });
  const view = { x: 0, y: 0, zoom: 1 };
  const kept = box(540, 240);
  const pan = (boxes, keep = kept) => { const v = panToShow(view, boxes, keep, size, inset); return [v.x, v.y, v.zoom]; };
  assert.deepEqual(pan([box(700, 100), box(700, 400)]), [0, 0, 1], 'all shown: nothing moves');
  assert.deepEqual(pan([box(900, 100), box(900, 400)]), [-180, 0, 1], 'cut off on the right: only that much, only sideways');
  assert.deepEqual(pan([box(700, -100), box(700, 200)]), [0, 116, 1], 'above the canvas');
  const [, y] = pan([box(700, 100), box(700, 2000)]);
  assert.equal(y, 16 - 240, 'more cards than fit: as far as the opened card allows');
  const [, up] = pan([box(700, -2000), box(700, 100)]);
  assert.equal(up, 774 - 80 - 16 - 320, 'and the same the other way');
});
test('the tools of a selected card keep off 「逐層看／摘要全開」 beside the name of its tree', () => {
  const { view } = makeView();
  const canvas = { left: 0, top: 0, right: 1000, bottom: 800 };
  const cardRect = { left: 330, top: 186, right: 502, bottom: 246, width: 172, height: 60 };
  const tight = { left: 176, top: 152, right: 301, bottom: 177 };
  const placed = bars => {
    view.map = { nodes: [{ id: 'c1', x: 0, y: 0, path: 'c1.md', parentId: null }], viewport: { x: 0, y: 0, zoom: 0.6 } };
    view.mapCanvas.viewportEl = { toggleClass() {}, clientWidth: 1000, clientHeight: 800, getBoundingClientRect: () => canvas, querySelectorAll: () => bars };
    view.contentEl = { querySelector: () => null };
    const classes = new Set(), style = { removeProperty: name => delete style[name], setProperty: (name, value) => (style[name] = value) };
    const tools = { style, toggleClass: (name, on) => (on ? classes.add(name) : classes.delete(name)), getBoundingClientRect: () => ({ width: 226, height: 36 }) };
    const card = { isConnected: true, getBoundingClientRect: () => cardRect, querySelector: selector => (selector === ':scope > .vam-node-tools' ? tools : null) };
    view.mapCanvas.cardEls.clear();
    view.mapCanvas.cardEls.set('c1', card);
    view.cardToolbar.alignCardTools(card);
    return JSON.stringify([[...classes].sort(), style]);
  };
  const free = placed([]);
  assert.notEqual(placed([{ getBoundingClientRect: () => tight }]), free);
  // One that is away has no size and changes nothing.
  assert.equal(placed([{ getBoundingClientRect: () => ({ left: 0, top: 0, right: 0, bottom: 0 }) }]), free);
});

// B20: a pan carried the open row over 「閱讀｜編輯」 or under the bars in the corners, and nothing fitted it again.
test('a pan fits the selected card\'s tool row anew once the map rests, and never moves the map again for it', () => {
  const timers = new Map();
  let next = 0, fitted = 0;
  const { view, canvas } = fitWithToolsFixture({ setTimeout: fn => (timers.set(++next, fn), next), clearTimeout: id => timers.delete(id) });
  view.map.viewport = { x: 200, y: 200, zoom: 1 };
  view.mapCamera.transform();
  timers.clear();
  const align = view.cardToolbar.alignCardTools;
  view.cardToolbar.alignCardTools = function (card) { fitted++; return align.call(this, card); };
  for (let i = 0; i < 20; i++) {
    view.map.viewport = { ...view.map.viewport, x: canvas.right - canvas.left - 40 - i };
    view.mapCamera.transform();
  }
  assert.equal(fitted, 0, 'nothing is measured while the map moves');
  const rested = { ...view.map.viewport };
  for (const run of [...timers.values()]) run();
  assert.equal(fitted, 1);
  assert.deepEqual({ ...view.map.viewport }, rested);
});
test('chooseCardToolsSpot still: a card that shows little more than its edge beside or behind a bar has its row on the free side of that bar', () => {
  const visible = { left: 72, right: 960, top: 125, bottom: 700 }, size = { width: 225, height: 36 };
  // Measured boxes: their sides are no own properties, like those of a DOMRect.
  const box = (left, top, right, bottom) => Object.create({ left, top, right, bottom });
  const bars = [box(84, 629, 213, 663), box(683, 621, 988, 663), box(940, 675, 1000, 700)];
  for (const [card, title] of [[box(132, 667, 314, 731), 'behind the help buttons'], [box(780, 667, 962, 731), 'behind the zoom bar'], [box(910, 667, 1092, 731), 'behind the zoom bar and half out of sight']]) {
    const row = { left: card.right - 6 - size.width, right: card.right - 6 };
    const { rect, pan } = inset.chooseCardToolsSpot({ card, row, size, others: [], controls: bars, visible, still: true });
    assert.ok(!bars.some(bar => inset.rectsIntersect(rect, bar)), `${title} ${JSON.stringify(rect)}`);
    assert.ok(rect.top >= visible.top && rect.bottom <= visible.bottom, title);
    assert.deepEqual({ ...pan }, { dx: 0, dy: 0 });
  }
});
test('every bar over the canvas is one a tool row and the keyboard keep clear of, also the help buttons and the bar of Obsidian', () => {
  const { view } = makeView();
  const at = (left, top) => ({ getBoundingClientRect: () => ({ left, top, right: left + 100, bottom: top + 30 }) });
  const found = { '.vam-zoom-controls': at(800, 600), '.vam-map-legend': at(10, 600) };
  view.contentEl = { querySelector: name => found[name] ?? null, ownerDocument: { querySelector: name => (name === '.status-bar' ? at(900, 670) : null) } };
  view.containerEl = undefined;
  assert.deepEqual(Array.from(view.keyboardNav.floatingControlRects(), rect => rect.left).sort((a, b) => a - b), [10, 800, 900]);
});
