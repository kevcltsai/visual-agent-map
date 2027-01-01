// B12: the three zoom tiers (overview / normal / detail) are a view-only state: a pure rule, one class toggle per real change, no repaint, no tidy-up.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { newLook, sawHeights } = require('./support-heights.cjs');
const fs = require('node:fs');
const path = require('node:path');
const support = require('./support.cjs');
const { obsidian } = support;
const { load } = require('./support-replay.cjs');

const root = path.join(__dirname, '..');
const read = file => fs.readFileSync(path.join(root, file), 'utf8');
const { nextZoomTier } = load('experiences/visual-map/zoom-tier.ts');

test('nextZoomTier: enters overview below 60% and detail above 125%, leaves at 65% / 130% going up and 55% / 120% going down', () => {
  const table = [
    ['normal', 1, 'normal'], ['normal', 0.6, 'normal'], ['normal', 0.59, 'overview'], ['normal', 1.25, 'normal'], ['normal', 1.26, 'detail'],
    ['overview', 0.64, 'overview'], ['overview', 0.65, 'normal'], ['overview', 1, 'normal'], ['overview', 1.3, 'detail'], ['overview', 0.25, 'overview'],
    ['detail', 1.3, 'detail'], ['detail', 1.2, 'detail'], ['detail', 1.19, 'normal'], ['detail', 0.55, 'normal'], ['detail', 0.54, 'overview'], ['detail', 2, 'detail']
  ];
  for (const [prev, zoom, want] of table) assert.equal(nextZoomTier(prev, zoom), want, `${prev} at ${zoom}`);
});

test('nextZoomTier: five round trips over each threshold switch exactly twice per trip; a wobble inside the 5 point band never switches', () => {
  const walk = (start, path) => {
    let tier = 'normal', switches = 0;
    for (const zoom of [start, ...path]) {
      const next = nextZoomTier(tier, zoom);
      if (next !== tier) switches++;
      tier = next;
    }
    return switches;
  };
  const steps = (from, to, n = 20) => Array.from({ length: n + 1 }, (_, i) => from + ((to - from) * i) / n);
  let down = [], up = [];
  for (let i = 0; i < 5; i++) {
    down = down.concat(steps(1, 0.4), steps(0.4, 1));
    up = up.concat(steps(1, 1.6), steps(1.6, 1));
  }
  assert.equal(walk(1, down), 10, 'overview: 5 trips, in and out');
  assert.equal(walk(1, up), 10, 'detail: 5 trips, in and out');
  const wobble = Array.from({ length: 40 }, (_, i) => (i % 2 ? 0.62 : 0.58));
  assert.equal(walk(1, [0.5, ...wobble]), 1, 'inside 55–65% the tier holds');
  const wobbleUp = Array.from({ length: 40 }, (_, i) => (i % 2 ? 1.22 : 1.28));
  assert.equal(walk(1, [1.4, ...wobbleUp]), 1, 'inside 120–130% the tier holds');
});

const framesDue = [];
const nextFrame = () => { for (const run of framesDue.splice(0)) run(); };
function makeView(zoom = 1) {
  framesDue.length = 0;
  const { VisualAgentMapView } = load('experiences/visual-map/view.ts', { obsidian: { ...obsidian, Component: class {}, MarkdownRenderChild: class {} } }, { window: { setTimeout, clearTimeout, requestAnimationFrame: run => framesDue.push(run) }, CSS: { escape: s => s }, performance });
  const view = Object.create(VisualAgentMapView.prototype);
  const toggles = [];
  const classes = new Set();
  const calls = { render: 0, arrange: 0, edges: 0, mutate: 0 };
  view.edgeLayer.drawEdges = () => { calls.edges++; };
  Object.assign(view, { settleLater: new Set(), map: { nodes: [{ id: 'a', path: 'a.md', parentId: null, x: 0, y: 0 }], viewport: { x: 40, y: 40, zoom } }, selection: { state: { selected: null } }, plugin: { mutate: async () => { calls.mutate++; } }, render() { calls.render++; }, paint() { calls.render++; }, topicChatRequestState: { topicChatOpen: null } });
  Object.assign(view.mapCamera, { saveViewport() {} });
  Object.assign(view.mapCanvas ??= {}, { viewportEl: {
      clientWidth: 1000, clientHeight: 600,
      toggleClass(name, on) { toggles.push([name, on]); on ? classes.add(name) : classes.delete(name); }
    }, stageEl: { style: { setProperty() {} }, querySelectorAll: () => [], setAttribute() {}, removeAttribute() {} }, zoomTier: 'normal', zoomTierEl: null, cardEls: new Map() });
  view.mapLayout.arrangeAll = () => { calls.arrange++; };
  view.treeProof.workOn = () => ({ writing: false, running: false });
  return { view, toggles, classes, calls };
}
const tierToggles = toggles => toggles.filter(([name]) => name === 'is-zoom-overview' || name === 'is-zoom-detail');

test('a diamond drawn while zoomed out or in gets the padding it has at normal zoom', () => {
  const draw = zoom => {
    const { view, classes, toggles } = makeView(zoom);
    view.mapCamera.transform();
    toggles.length = 0;
    const style = { height: '', removeProperty(name) { delete this[name]; } };
    // Zoomed out the title gives the card no height; zoomed in the summary shows more lines.
    const card = { offsetWidth: 270, style, get clientHeight() { return classes.has('is-zoom-overview') ? 60 : classes.has('is-zoom-detail') ? 200 : 90; } };
    view.cardFit.fitKindShapeBody(card, 'hypothesis');
    return { padding: style.padding, toggles, classes: [...classes] };
  };
  const normal = draw(1);
  assert.match(normal.padding, /px/);
  assert.deepEqual(tierToggles(normal.toggles), []);
  for (const [zoom, name] of [[0.4, 'is-zoom-overview'], [1.5, 'is-zoom-detail']]) {
    const far = draw(zoom);
    assert.equal(far.padding, normal.padding, name);
    assert.deepEqual(tierToggles(far.toggles), [[name, false], [name, true]], 'one switch, put back');
    assert.ok(far.classes.includes(name));
  }
});

test('the view toggles the tier classes only when the tier changes, and never repaints or arranges', () => {
  const { view, toggles, classes, calls } = makeView(1);
  view.mapCamera.transform();
  const first = tierToggles(toggles).length;
  const applied = () => ({ overview: classes.has('is-zoom-overview'), detail: classes.has('is-zoom-detail') });
  assert.deepEqual(applied(), { overview: false, detail: false }, 'normal has neither class');
  const setZoom = zoom => { view.map.viewport.zoom = zoom; view.mapCamera.transform(); };
  // Moves inside one tier: no toggle at all.
  for (const zoom of [0.9, 1.1, 1.2, 0.7, 1]) setZoom(zoom);
  assert.equal(tierToggles(toggles).length, first, 'zoom moves inside the normal tier toggle nothing');
  let changes = 0;
  const seen = () => JSON.stringify(applied());
  for (let trip = 0; trip < 5; trip++) {
    for (const zoom of [0.8, 0.62, 0.58, 0.5, 0.4, 0.58, 0.62, 0.66, 1, 1.2, 1.28, 1.31, 1.6, 1.28, 1.21, 1.19, 1]) {
      const before = seen(), count = tierToggles(toggles).length;
      setZoom(zoom);
      const after = seen();
      if (before !== after) changes++;
      else assert.equal(tierToggles(toggles).length, count, `no toggle at ${zoom} when the tier stays`);
    }
  }
  assert.equal(changes, 5 * 4, 'normal<->overview and normal<->detail, in and out, five times');
  assert.equal(view.mapCanvas.zoomTier, 'normal');
  assert.deepEqual(applied(), { overview: false, detail: false });
  assert.deepEqual([calls.render, calls.arrange, calls.mutate], [0, 0, 0], 'no repaint, no arrange, no write');
});

test('the wheel keeps the point under the cursor fixed across both tier changes', () => {
  const { view } = makeView(1);
  const cursor = { x: 333, y: 217 };
  const worldAt = () => ({ x: (cursor.x - view.map.viewport.x) / view.map.viewport.zoom, y: (cursor.y - view.map.viewport.y) / view.map.viewport.zoom });
  const before = worldAt();
  for (const factor of [0.8, 0.8, 0.8, 0.8, 0.8, 1.25, 1.25, 1.25, 1.25, 1.25, 1.25, 1.25, 1.25]) {
    view.mapCamera.zoomBy(factor, cursor);
    const now = worldAt();
    assert.ok(Math.abs(now.x - before.x) < 1e-6 && Math.abs(now.y - before.y) < 1e-6, `anchor holds at zoom ${view.map.viewport.zoom}`);
  }
  assert.ok(view.mapCanvas.zoomTier === 'detail' || view.mapCanvas.zoomTier === 'normal');
});

test('a tier change redraws the edges once but a height change it causes is never tidied: no push in overview or detail', async () => {
  const { view, calls } = makeView(1);
  view.mapCamera.transform();
  assert.equal(calls.edges, 0, 'the first transform draws no edges');
  view.map.viewport.zoom = 1.5; view.mapCamera.transform();
  assert.equal(calls.edges, 1, 'entering detail redraws the edges for the taller cards');
  view.map.viewport.zoom = 1.6; view.mapCamera.transform();
  assert.equal(calls.edges, 1, 'a move inside the tier does not');
  // settleCardHeights: the same growth that is tidied at normal zoom is left alone in a tier.
  const settle = tier => {
    const state = makeView(1);
    const v = state.view;
    const nodes = [
      { id: 'a', path: 'a.md', parentId: null, x: 0, y: 0, width: 280 },
      { id: 'b', path: 'b.md', parentId: 'a', x: 0, y: 200, width: 280 }
    ];
    const heights = { a: 150, b: 150 };
    v.map.nodes = nodes;
    v.map.id = 'm';
    v.mapCanvas.zoomTier = tier;
    v.mapLayout.cardHeightOf = id => heights[id];
    v.mapCanvas.cardEls = new Map(Object.keys(heights).map(id => [id, { get offsetHeight() { return heights[id]; }, dataset: {}, style: { height: '', setProperty(k, v) { this[k] = v; } }, querySelector: () => null, createSpan() {}, toggleClass() {} }]));
    v.mapCanvas.hiddenTab = () => false; v.noteLoading.noteLoad = null; v.renderHold = 0; v.history = {}; v.canvasHold.dragging = false;
    v.mapLayout.ringTidyNeeded = () => false;
    newLook(v);
    v.cardFit.settleCardHeights();
    heights.a = 300;
    v.cardFit.settleCardHeights();
    return state.calls.mutate;
  };
  assert.equal(settle('normal'), 1, 'control: at normal zoom a card that grew over its neighbour is tidied');
  assert.equal(settle('detail'), 0, 'detail: nothing moves');
  assert.equal(settle('overview'), 0, 'overview: nothing moves');
});

test('stylesheet: tiers show only what the ticket says, the old 60% rules stay', () => {
  const css = read('styles.css');
  const view = read('experiences/visual-map/view.ts');
  assert.match(css, /\.vam-viewport\.is-zoom-overview[^{]*\{[^}]*visibility:\s*hidden/, 'overview hides the card body without changing its size');
  assert.match(css, /\.vam-viewport\.is-zoom-overview[^{]*\.vam-card-title[^{]*\{[^}]*visibility:\s*visible/, 'the title stays');
  assert.match(css, /\.vam-viewport\.is-zoom-overview[^{]*\.vam-status-error/, 'anomaly labels stay');
  assert.match(css, /\.vam-viewport\.is-zoom-overview \.vam-node > \.vam-card-title \{[^}]*min\([^)]*var\(--vam-zoom[^}]*zoom:[^}]*position:\s*absolute[^}]*-webkit-line-clamp:\s*2/, 'the overview title grows as the map zooms out, two lines at most, placed over the card so the card keeps its size');
  assert.match(css, /\.vam-viewport\.is-zoom-overview[^{]*\.vam-node-stop[^{]*\{[^}]*scale\(calc\([^)]*var\(--vam-zoom/, 'the stop button is counter-scaled');
  assert.ok(!css.includes('vam-card-detail-line'), 'no links / type / sub-topics line at the bottom of a card');
  assert.doesNotMatch(css, /\.vam-viewport\.is-zoom-detail[^{]*\.vam-card-summary[^{]*\{[^}]*-webkit-line-clamp/, 'the detail tier shows the summary whole too');
  assert.ok(css.includes('.vam-viewport.is-zoomed-out .vam-node-header > .vam-node-rerun'), 'is-zoomed-out rule kept');
  assert.match(read('experiences/visual-map/zoom-tier.ts'), /const TOOLS_MIN_ZOOM = 0\.6;/);
  assert.match(read('experiences/visual-map/map-camera.ts'), /const RELATION_LABEL_MIN_ZOOM = 0\.6;/);
  assert.match(read('experiences/visual-map/map-camera.ts'), /\["is-zoomed-out", zoom < TOOLS_MIN_ZOOM\]/);
  assert.ok(!read('experiences/visual-map/card-body.ts').includes('vam-card-detail-line'), 'a card is not built with a detail line');
  assert.ok(read('experiences/visual-map/card-run-face.ts').includes('"vam-node-stop"'), 'the stop buttons carry vam-node-stop');
});

// ---- Layout and share ignore the tier's taller cards ----
const layoutMod = load('map-layout.ts');
const { VisualAgentMapView: RealView } = support.load('main.ts', { obsidian: support.obsidian });
function tierView(tier) {
  const nodes = [support.node('r', null), support.node('a', 'r'), support.node('b', 'r')];
  const view = new RealView({ app: {} }, { settings: { ...support.DEFAULT_SETTINGS }, expansionBatches: new Map(), detailsShown: () => false, setOutlineActive() {} });
  view.map = support.map(nodes);
  view.map.id = 'm';
  const normal = { r: 100, a: 120, b: 100 };
  const tall = { r: 220, a: 260, b: 220 };
  sawHeights(view, normal);
  view.mapCanvas.zoomTier = tier;
  const heights = tier === 'normal' ? normal : tall;
  view.mapCanvas.cardEls = new Map(Object.entries(heights).map(([id, h]) => [id, { offsetHeight: h, dataset: {} }]));
  return view;
}

test('B12 layout: cardHeightOf and the arranged y are the same in detail and overview as at normal zoom', () => {
  const place = tier => {
    const view = tierView(tier);
    const placed = layoutMod.arrangeMap(view.map.nodes, undefined, view.mapLayout.cardHeightOf, 'right');
    return { h: ['r', 'a', 'b'].map(id => view.mapLayout.cardHeightOf(id)), y: placed.map(n => [n.id, n.x, n.y]) };
  };
  const normal = place('normal');
  assert.deepEqual(normal.h, [100, 120, 100], 'control: normal reads the drawn heights');
  assert.deepEqual(place('detail'), normal, 'detail');
  assert.deepEqual(place('overview'), normal, 'overview');
  const fresh = tierView('detail');
  newLook(fresh);
  assert.equal(fresh.mapLayout.cardHeightOf('a'), undefined, 'no record in a tier and no set height: never the enlarged offsetHeight');
});

test('B12 layout: a card first painted while zoomed in or out is arranged at its held height, not the median', () => {
  for (const tier of ['detail', 'overview']) {
    const view = tierView(tier);
    sawHeights(view, { r: 100, a: 120 });
    view.mapCanvas.cardEls.set('b', { offsetHeight: 79, dataset: { detailHold: '1' }, style: { height: '79px' } });
    assert.equal(view.mapLayout.cardHeightOf('b'), 79, tier);
  }
});

test('B12 share: ringHeights in detail equal the normal ones, and none are written without a record', () => {
  const ringOf = tier => {
    const view = tierView(tier);
    view.path = 'Map.md';
    view.noteLoading.notesLoading = () => false;
    view.notes = new Map();
    const ids = ['a', 'b'];
    view.map.nodes.forEach(n => { n.parentId = null; });
    view.map.canvasItems = [{ id: 'img', kind: 'annotated-image', path: 'img.png', x: 0, y: 300, w: 400, h: 300,
      anchors: ids.map((id, i) => ({ id: `an${id}`, at: { kind: 'image-2d', x: 0.2 + i * 0.4, y: 0.5 } })),
      relations: ids.map(id => ({ kind: 'related', from: `an${id}`, to: id, ring: true })) }];
    const snap = view.mapExport.shareSnapshot();
    return snap === 'none' || snap === 'empty' ? snap : snap.ringHeights;
  };
  const normal = ringOf('normal');
  assert.equal(JSON.stringify([...normal]), JSON.stringify([['a', 120], ['b', 100]]), 'control: normal reads the drawn heights');
  assert.equal(JSON.stringify([...ringOf('detail')]), JSON.stringify([['a', 120], ['b', 100]]));
  assert.equal(JSON.stringify([...ringOf('overview')]), JSON.stringify([['a', 120], ['b', 100]]));
});

// ---- B12-x: the detail tier keeps each card's own frame ----
function fakeCard(height) {
  const card = {
    title: { style: { setProperty(k, v) { this[k] = v; }, removeProperty(k) { this[k] = ''; } } },
    natural: height, tall: false, style: { height: '', setProperty(k, v) { this[k] = v; }, removeProperty(k) { this[k] = ''; } }, dataset: {}, classes: new Set(),
    get offsetHeight() { return this.style.height !== '' ? parseFloat(this.style.height) : (this.tall ? this.natural * 2 : this.natural); },
    get scrollHeight() { return this.tall ? this.natural * 2 : this.natural; },
    get clientHeight() { return this.offsetHeight; },
    toggleClass(name, on) { on ? this.classes.add(name) : this.classes.delete(name); },
    querySelector(selector) { if (selector === ':scope > .vam-card-title') return this.title; return selector === '.vam-card-cover' && !this.pictured ? null : { setAttribute() {} }; }
  };
  return card;
}
function detailView(heights) {
  const { view } = makeView(1);
  const cards = Object.fromEntries(Object.entries(heights).map(([id, h]) => [id, fakeCard(h)]));
  view.mapCanvas.cardEls = new Map(Object.entries(cards));
  view.cardFit.ensureClipParts = () => {};
  view.cardPaintPass.mapNodeById = () => ({});
  view.mapCanvas.viewportEl.toggleClass = (name, on) => { if (name === 'is-zoom-detail') for (const c of Object.values(cards)) c.tall = on; };
  return { view, cards };
}

test('a "+" row under the card (downward layout) is not content: the held card is not cut', () => {
  const { view, cards } = detailView({ a: 119 });
  Object.defineProperty(cards.a, 'scrollHeight', { get: () => (cards.a.classes.has('is-measuring') ? 119 : 143) });
  view.map.viewport.zoom = 1.5; view.mapCamera.transform();
  assert.ok(!cards.a.classes.has('is-clipped'), 'no fade and no ellipsis');
  assert.ok(!cards.a.classes.has('is-measuring'), 'the row is back after measuring');
  assert.match(require('node:fs').readFileSync('styles.css', 'utf8'), /^\.vam-view \.vam-node\.is-measuring > \.vam-card-edge \{ top: 0; bottom: auto; flex-direction: row; transform: none; scale: 1; \}$/m);
});

test('a cover that arrives on a held card: it is held again at its height with the picture', () => {
  const { view, cards } = detailView({ a: 119 });
  view.map.viewport.zoom = 1.5; view.mapCamera.transform();
  cards.a.dataset.nodeId = 'a';
  cards.a.pictured = true;
  cards.a.natural = 260; // the picture is in now
  Object.defineProperty(cards.a, 'scrollHeight', { get: () => cards.a.natural });
  sawHeights(view, { a: 119 });
  view.cardFit.fitKindShape = () => {};
  view.cardCoverLayer.afterCoverSized(cards.a);
  nextFrame();
  assert.equal(cards.a.style.height, '260px');
  assert.ok(!cards.a.classes.has('is-clipped'));
  assert.equal(view.cardFit.heights.seenHeight('a'), 260);
});

test('a picture that grows a card while zoomed in makes room at once, the same way as at normal zoom; zooming alone does not', () => {
  const { view, cards } = detailView({ a: 119 });
  view.map.viewport.zoom = 1.5; view.mapCamera.transform();
  const queued = [];
  view.mapLayout.crowded = (_map, grew) => { queued.push([...grew]); return false; };
  cards.a.pictured = true;
  cards.a.dataset.nodeId = 'a';
  sawHeights(view, { a: 119 });
  view.cardFit.settleCardHeights();
  assert.deepEqual(queued, [], 'no picture arrived: nothing is written');
  cards.a.natural = 260;
  view.cardFit.settleCardHeights([cards.a]);
  assert.deepEqual(queued, [['a']]);
  assert.equal(view.cardFit.heights.seenHeight('a'), 260, 'the layout sees the card with its picture');
});

test('B12-x: at 150% each card keeps its normal frame height (nothing grows, so nothing overlaps); back at normal it is released', () => {
  const { view, cards } = detailView({ a: 119, b: 140 });
  view.map.viewport.zoom = 1.5; view.mapCamera.transform();
  assert.equal(view.mapCanvas.zoomTier, 'detail');
  assert.deepEqual([cards.a.offsetHeight, cards.b.offsetHeight], [119, 140], 'frames are the normal heights');
  assert.ok(cards.a.classes.has('is-clipped'), 'the extra lines are cut inside the frame, with the fade');
  view.map.viewport.zoom = 1; view.mapCamera.transform();
  assert.equal(view.mapCanvas.zoomTier, 'normal');
  assert.equal(cards.a.style.height, '', 'normal zoom: the hold is gone');
  assert.ok(!cards.a.classes.has('is-clipped'));
});

test('overview: the title laid over the card no longer gives it height, so each card is held at its normal height; back at normal it is released', () => {
  const { view, cards } = detailView({ a: 99, b: 250 });
  // The overview class takes the title out of the flow: unheld, a card would shrink by its title line.
  view.mapCanvas.viewportEl.toggleClass = (name, on) => { if (name === 'is-zoom-overview') for (const c of Object.values(cards)) c.natural += on ? -33 : 33; };
  view.map.viewport.zoom = 0.4; view.mapCamera.transform();
  assert.equal(view.mapCanvas.zoomTier, 'overview');
  assert.deepEqual([cards.a.offsetHeight, cards.b.offsetHeight], [99, 250], 'frames are the normal heights');
  assert.deepEqual([cards.a.title.style['--vam-held-height'], cards.b.title.style['--vam-held-height']], ['99px', '250px'], 'B11: the title is told the held height');
  view.map.viewport.zoom = 1; view.mapCamera.transform();
  assert.equal(view.mapCanvas.zoomTier, 'normal');
  assert.deepEqual([cards.a.style.height, cards.b.style.height], ['', ''], 'normal zoom: the hold is gone');
  assert.deepEqual([cards.a.title.style['--vam-held-height'], cards.b.title.style['--vam-held-height']], ['', ''], 'and so is the held height');
  assert.deepEqual([cards.a.offsetHeight, cards.b.offsetHeight], [99, 250]);
});

test('overview: a map opened already zoomed out (no normal height seen yet) still holds each card at its normal height', () => {
  const { view, cards } = detailView({ a: 79, b: 250 });
  const on = new Set();
  // The overview class takes the title out of the flow: unheld, a card shrinks by its title line.
  view.mapCanvas.viewportEl.toggleClass = (name, yes) => {
    if (name !== 'is-zoom-overview' || on.has(name) === yes) return;
    yes ? on.add(name) : on.delete(name);
    for (const c of Object.values(cards)) c.natural += yes ? -33 : 33;
  };
  newLook(view);
  view.mapCanvas.zoomTier = 'overview'; view.mapCanvas.zoomTierEl = view.mapCanvas.viewportEl; view.mapCanvas.viewportEl.toggleClass('is-zoom-overview', true);
  view.cardFit.measureClippedBatch = () => {};
  view.cardFit.holdDetailHeights(false);
  assert.deepEqual([cards.a.offsetHeight, cards.b.offsetHeight], [79, 250], 'held at the normal heights, read with the tier class off');
  assert.ok(on.has('is-zoom-overview'), 'the tier class is back on');
});

test('overview: the cards of a tab are held at the height of their own texts, and never lower than the original, so their titles show whole; nothing is recorded or tidied', () => {
  const { view, cards } = detailView({ a: 59 });
  const card = cards.a;
  card.classList = { contains: name => name === 'vam-plain-held' };
  // The overview class takes the title out of the flow: unheld, the card collapses to its padding.
  let on = false;
  view.mapCanvas.viewportEl.toggleClass = (name, yes) => { if (name === 'is-zoom-overview' && on !== yes) { on = yes; card.natural += yes ? -33 : 33; } };
  view.map.id = 'm'; sawHeights(view, { a: 119 });
  view.mapCanvas.stageEl = { querySelector: () => card };
  view.mapCanvas.zoomTier = 'overview'; view.mapCanvas.zoomTierEl = view.mapCanvas.viewportEl; view.mapCanvas.viewportEl.toggleClass('is-zoom-overview', true);
  view.mapCanvas.hiddenTab = () => false; view.noteLoading.noteLoad = null; view.cardFit.measureClippedBatch = () => {};
  view.cardFit.settleCardHeights();
  assert.equal(card.offsetHeight, 119, 'a card without text has the room of the original');
  const again = () => { view.cardFit.releaseDetailHeights(); view.cardFit.settleCardHeights(); return card.offsetHeight; };
  card.natural = 150 - 33;
  assert.equal(again(), 150, 'a longer text keeps its own height');
  card.natural = 59 - 33;
  view.map.id = 'another map';
  assert.equal(again(), 59, 'nothing known of the original: the height of the card itself');
  view.map.id = 'm';
  assert.equal(view.cardFit.heights.seenHeight('a'), 119, 'what is known of the original stays');
});

test('B12-x: a card painted inside the detail tier is held at its last normal height', () => {
  const { view, cards } = detailView({ a: 119 });
  view.map.id = 'm'; sawHeights(view, { a: 119 });
  view.mapCanvas.zoomTier = 'detail'; cards.a.tall = true;
  view.mapCanvas.hiddenTab = () => false; view.noteLoading.noteLoad = null;
  view.cardFit.settleCardHeights();
  assert.equal(cards.a.offsetHeight, 119);
});

test('B28-x: the overview rule lets the new-card name field show (same rule as the title), and no tier rule hides it again', () => {
  const css = read('styles.css');
  const rules = [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map(m => ({ sel: m[1].trim(), body: m[2] }));
  const overview = rules.filter(r => r.sel.includes('is-zoom-overview'));
  const hide = overview.find(r => /\.vam-node > :is\(\.vam-node-header, [^()]*\)\s*$/.test(r.sel) && /visibility:\s*hidden/.test(r.body));
  assert.ok(hide, 'the overview hide rule exists (this test is about what it spares)');
  assert.ok(!hide.sel.includes('.vam-card-title-input'), 'the hide rule does not name it');
  const spare = overview.find(r => /visibility:\s*visible/.test(r.body) && r.sel.split(',').some(s => /\.vam-node > \.vam-card-title-input$/.test(s.trim())));
  assert.ok(spare, 'a visible rule names .vam-node > .vam-card-title-input under is-zoom-overview');
  assert.ok(css.indexOf(spare.sel) > css.indexOf(hide.sel), 'the spare rule comes after the hide rule (same specificity, later wins)');
  assert.doesNotMatch(spare.body, /!important/); assert.doesNotMatch(spare.sel, /:has\(/);
  // No other zoom tier rule hides direct children of a node.
  const others = rules.filter(r => /is-zoom-|is-zoomed-out/.test(r.sel) && /visibility:\s*hidden/.test(r.body) && r !== hide);
  assert.deepEqual(others.map(r => r.sel).filter(s => /card-title-input/.test(s)), []);
});

test('cards unfolded while zoomed have no seen height: their pictures still get room after a new layout', () => {
  const { view, cards } = detailView({ a: 119, b: 376 });
  view.map.viewport.zoom = 1.5; view.mapCamera.transform();
  const queued = [];
  view.mapLayout.crowded = (_map, grew) => { queued.push([...grew]); return false; };
  cards.b.pictured = true;
  sawHeights(view, { a: 119 });
  view.cardFit.settleCardHeights();
  assert.deepEqual(queued, [], 'zooming alone moves nothing');
  view.cardFit.heights.layOutAgain();
  view.cardFit.settleCardHeights();
  assert.deepEqual([...new Set(queued.flat())], ['b']);
});

test('a wheel step restyles the cards only where the counter-scale changes, and reads their heights before it writes', () => {
  const { view } = makeView(1);
  const log = [];
  view.mapCanvas.stageEl.style.setProperty = (name, value) => log.push(`${name}=${value}`);
  // After the first time the value goes to the elements that read it (counter-zoom.ts): here one tool row stands for them.
  const row = { closest: () => null, style: { setProperty: (name, value) => log.push(`row ${name}=${value}`) } };
  view.mapCanvas.stageEl.querySelectorAll = selector => (selector.includes('.vam-node-tools') ? [row] : []);
  view.cardFit.holdDetailHeights = () => log.push('heights read');
  view.cardFit.remeasureDetailClips = () => {};
  const setZoom = zoom => { view.map.viewport.zoom = zoom; view.mapCamera.transform(); };
  for (const zoom of [1, 1.1, 1.2, 1.24]) setZoom(zoom);
  assert.deepEqual(log, ['--vam-zoom=1'], 'every rule that reads it is at its limit from 100% up');
  log.length = 0;
  setZoom(1.4);
  assert.deepEqual(log, ['heights read']);
  setZoom(1);
  log.length = 0;
  setZoom(0.5);
  assert.deepEqual(log, ['heights read', 'row --vam-zoom=0.5'], 'read first: not worked out twice');
  // A redraw makes a new stage, which needs the value again.
  view.mapCanvas.stageEl = { ...view.mapCanvas.stageEl, style: { setProperty: (name, value) => log.push(`new ${name}=${value}`) } };
  setZoom(0.5);
  assert.equal(log.at(-1), 'new --vam-zoom=0.5');
});

test('B11 stylesheet: on a held card the overview title shows whole lines only (at least one, two at most), never a line cut through', () => {
  const css = read('styles.css');
  const rule = css.split('\n').find(line => line.startsWith('.vam-view .vam-viewport.is-zoom-overview .vam-node[data-detail-hold] > .vam-card-title {'));
  assert.ok(rule, 'a rule for the held card title');
  assert.match(rule, /var\(--vam-held-height, [^)]*\)/, 'reads the height card-fit.ts sets');
  assert.match(rule, /bottom: auto;/, 'the box is as tall as its lines, not as the room');
  assert.match(rule, /min-height: 1lh;/);
  assert.match(rule, /max-height: clamp\(1lh, round\(down, [^;]*, 1lh\), 2lh\);/, 'rounded down to whole lines');
  // B11 (PR 601 recheck): with only the max-height a two-line clamp lost its second line with no ellipsis ("每月固定與變動成本"
  // showed without "本"). The clamp now counts the same whole lines, so the cut line ends in "…".
  const room = rule.match(/max-height: clamp\(1lh, round\(down, calc\(([^;]*?) \+ 0\.2lh\), 1lh\), 2lh\);/)[1];
  const clamp = rule.match(/-webkit-line-clamp: ([^;]*);/);
  assert.ok(clamp, 'the held title sets its own line clamp');
  assert.equal(clamp[1], `clamp(1, round(down, tan(atan2(calc(${room} + 0.2lh), 1lh)), 1), 2)`, 'the same room and the same fifth-of-a-line rule as the max-height');
  const parent = css.split('\n').find(line => line.startsWith('.vam-viewport.is-zoom-overview .vam-node > .vam-card-title {'));
  assert.match(parent, /display: -webkit-box;/, 'the clamp needs the box display of the overview title');
});

// ---- A big map (more than 60 cards): the wheel never waits for what touches every card at once ----
function bigView() {
  const { view, cards } = detailView(Object.fromEntries(Array.from({ length: 150 }, (_, i) => [`c${i}`, 100 + i])));
  const classes = new Set(), log = [];
  Object.assign(view.mapCanvas.viewportEl, {
    hasClass: name => classes.has(name),
    getBoundingClientRect: () => ({ width: 1000, height: 600 }),
    toggleClass(name, on) {
      if (classes.has(name) !== on) log.push(`${on ? '+' : '-'}${name} with ${Object.values(cards).filter(card => card.dataset.detailHold).length} held`);
      on ? classes.add(name) : classes.delete(name);
    }
  });
  let edges = 0;
  view.edgeLayer.drawEdges = () => { edges++; };
  const setZoom = zoom => { view.map.viewport.zoom = zoom; view.mapCamera.transform(); };
  // The pictures come by themselves while the time passes.
  const rest = async ms => { for (const end = Date.now() + ms; Date.now() < end;) { nextFrame(); await new Promise(done => setTimeout(done, 5)); } };
  setZoom(1);
  nextFrame(); // the map has been on the screen: from now on a hand may be on it
  log.length = 0;
  return { view, cards, classes, log, setZoom, rest, held: () => Object.values(cards).filter(card => card.style.height !== '').length, edges: () => edges };
}

test('a big map: turning through the limits changes no card; at the first pause all cards are held before the overview shows', async () => {
  const big = bigView();
  for (const zoom of [0.9, 0.79, 0.7, 0.62, 0.55, 0.49]) big.setZoom(zoom);
  assert.deepEqual([big.log, big.held()], [[], 0], 'the wheel still turns');
  assert.equal(big.view.mapCanvas.zoomTier, 'overview', 'what asks for the tier knows at once');
  await big.rest(400);
  assert.ok(big.log.includes('+is-zoom-overview with 150 held'), big.log.join(', '));
  assert.ok(big.log.includes('+is-zoomed-out with 0 held'));
  assert.deepEqual([big.cards.c0.offsetHeight, big.cards.c149.offsetHeight], [100, 249], 'at their normal heights');
  assert.equal(big.edges(), 0, 'every card keeps its size, so its lines are right as they are');
});

test('a big map: back from the overview the cards are let go after a pause, and a quick turn there and back leaves nothing behind', async () => {
  const big = bigView();
  big.setZoom(0.5);
  await big.rest(400);
  assert.equal(big.held(), 150);
  big.setZoom(1);
  assert.equal(big.held(), 150, 'not at this turn of the wheel');
  await big.rest(600);
  assert.deepEqual([big.held(), [...big.classes]], [0, []]);
  assert.equal(big.edges(), 0);
  big.log.length = 0;
  for (const zoom of [0.7, 0.5, 0.7, 1]) big.setZoom(zoom);
  await big.rest(600);
  assert.deepEqual([big.log, big.held()], [[], 0]);
});

test('a big map: from the overview past normal zoom into detail no card is held again and none is looked at there', async () => {
  const big = bigView();
  big.setZoom(0.5);
  await big.rest(400);
  assert.equal(big.held(), 150);
  let looks = 0;
  const { heights } = big.view.cardFit, look = heights.look.bind(heights);
  heights.look = seen => { looks++; return look(seen); };
  for (const zoom of [0.8, 1, 1.4]) big.setZoom(zoom);
  await big.rest(600);
  assert.deepEqual([big.view.mapCanvas.zoomTier, big.held(), big.edges(), looks], ['detail', 0, 0, 0]);
  big.setZoom(1);
  await big.rest(600);
  assert.deepEqual([big.held(), looks], [0, 1], 'back at normal zoom they are looked at once');
});

test('a big map drawn in the overview: its cards are held, none is asked whether it is cut, and the height handle tells the held height', async () => {
  const big = bigView();
  big.setZoom(0.5);
  await big.rest(400);
  const said = {}, asked = [];
  for (const [id, card] of Object.entries(big.cards)) {
    card.style.height = '';
    delete card.dataset.detailHold;
    const { querySelector } = card, toggle = card.toggleClass;
    card.querySelector = selector => selector === '.vam-card-resize-y' ? { setAttribute: (name, value) => { said[id] = `${name}=${value}`; } } : querySelector?.call(card, selector) ?? null;
    card.toggleClass = function (name, on) { if (name === 'is-measuring') asked.push(id); return toggle?.call(this, name, on); };
  }
  big.view.cardFit.holdPainted(false);
  assert.deepEqual([big.held(), asked], [150, []]);
  assert.deepEqual([said.c0, said.c149], ['aria-valuenow=100', 'aria-valuenow=249']);
});

// ---- A big map that is opened: nobody has a hand on it yet, so its cards are at their own heights when they are looked at ----
/** Opens a made-up map as 閱讀 does: drawn at the zoom it was saved with, then taken to `to`, and only then looked at. Columns with the usual space; every 7th card stands right under the one before it, and one of those overlaps it by 1 px. */
async function opened({ n, direction, spacing, gap, tall }, saved, to = saved) {
  const { view, cards } = detailView(Object.fromEntries(Array.from({ length: n }, (_, i) => [`c${i}`, tall(i)])));
  const way = direction === 'left' ? -1 : 1, touching = [];
  let y = 0;
  const nodes = Object.keys(cards).map((id, i) => {
    const node = { id, path: `${id}.md`, parentId: i ? 'c0' : null, x: i ? 400 * way : 0, y };
    if (!i) return node;
    const near = i % 7 === 3;
    if (near) touching.push([id, `c${i + 1}`]);
    y += Math.round(tall(i)) + (near ? (i === 10 ? -1 : 0) : gap);
    return node;
  });
  Object.assign(view.map, { version: 1, id: 'm', title: 'm', layout: { direction, spacing }, nodes, viewport: { x: 0, y: 0, zoom: saved } });
  for (const [id, card] of Object.entries(cards)) {
    // A card tells its height in whole pixels; what it covers is measured to the fraction.
    Object.defineProperty(card, 'offsetHeight', { get: () => (card.style.height !== '' ? parseFloat(card.style.height) : Math.round(card.natural)) });
    Object.assign(card, { offsetWidth: 270, isConnected: true, querySelectorAll: () => [], getBoundingClientRect() {
      const { zoom } = view.map.viewport, node = view.map.nodes.find(one => one.id === id), h = card.style.height !== '' ? parseFloat(card.style.height) : card.natural;
      return { left: node.x * zoom, top: node.y * zoom, right: (node.x + 270) * zoom, bottom: (node.y + h) * zoom, width: 270 * zoom, height: h * zoom };
    } });
  }
  const classes = new Set();
  Object.assign(view.mapCanvas.viewportEl, { hasClass: name => classes.has(name), toggleClass: (name, on) => { on ? classes.add(name) : classes.delete(name); }, getBoundingClientRect: () => ({ width: 1000, height: 600 }) });
  newLook(view);
  view.cardFit.cardsPastOldClamp = () => new Set(Object.keys(cards));
  const { heights } = view.cardFit, before = Object.fromEntries(nodes.map(node => [node.id, node.y]));
  let work = Promise.resolve();
  Object.assign(heights.host, {
    enqueue: job => (work = work.then(job)),
    makeRoom: async (ids, room) => { view.mapLayout.tidyAfterResize(view.map, ids, { opening: room === 'covered' }); return null; }
  });
  // The stage gets its zoom before the cards are on it, and again when they are.
  const drawn = view.mapCanvas.cardEls;
  view.mapCanvas.cardEls = new Map();
  view.mapCamera.applyStageTransform();
  view.mapCanvas.cardEls = drawn;
  view.mapCamera.transform();
  view.cardFit.holdPainted();
  const heldAtFirst = Object.values(cards).filter(card => card.dataset.detailHold).length;
  if (to !== saved) { view.map.viewport.zoom = to; view.mapCamera.transform(); }
  view.cardFit.settleCardHeights();
  await work;
  const at = Object.fromEntries(view.map.nodes.map(node => [node.id, node.y]));
  return { view, at, heldAtFirst, moved: Object.keys(at).filter(id => at[id] !== before[id]).length, spaces: touching.map(([a, b]) => at[b] - at[a] - cards[a].natural) };
}
const CROWDED = [
  { n: 90, direction: 'right', spacing: 'spacious', gap: 48, tall: i => 120 + (i % 5) * 31 + 0.34 },
  { n: 140, direction: 'left', spacing: 'compact', gap: 12, tall: i => 99 + (i % 4) * 47 + 0.28 }
];
for (const map of CROWDED) {
  test(`a big map (${map.n} cards, ${map.direction}, ${map.spacing}) saved zoomed out and opened at 100%: cards that touch get the same room as on a map saved at 100%`, async () => {
    const want = await opened(map, 1);
    assert.ok(want.moved > 0 && want.spaces.length > 3, 'control: at 100% there is something to move');
    assert.ok(want.spaces.every(space => Math.abs(space - map.gap) < 0.01), `control: each pair stands apart: ${want.spaces}`);
    for (const saved of [0.4, 0.575]) {
      const got = await opened(map, saved, 1);
      assert.equal(got.heldAtFirst, map.n, 'it was drawn in the overview first, with its cards held');
      assert.deepEqual(got.spaces, want.spaces, `saved at ${saved}: no pair stays as it was`);
      assert.deepEqual(got.at, want.at, `saved at ${saved}: every card stands where it stands on the other map`);
    }
  });
}

test('a big map opened zoomed in: its cards are held like those of a small map, so no pair is pushed that was not before; seen once, it holds none', async () => {
  for (const map of CROWDED) {
    const { heldAtFirst, spaces, view } = await opened(map, 1.5);
    assert.equal(heldAtFirst, map.n);
    assert.ok(spaces.some(space => space < 0) && spaces.some(space => space >= map.gap - 0.5), `only what covers the next card by a whole pixel moves: ${spaces}`);
    for (const card of view.mapCanvas.cardEls.values()) { card.style.height = ''; delete card.dataset.detailHold; }
    view.cardFit.holdPainted();
    assert.ok([...view.mapCanvas.cardEls.values()].every(card => !card.dataset.detailHold), 'drawn again in detail: nothing is held');
  }
});
