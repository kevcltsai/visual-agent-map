// A9 fix: adding cards, folding and AI batches leave every other branch where it is (A1 40-card fixture, view level, no UI).
// Root cause pinned here: a batch of 5+ new cards, a fold/unfold and a height tidy each laid the WHOLE map out again.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { newLook } = require('./support-heights.cjs');
const support = require('./support.cjs');
const dom = require('./support-dom.cjs');
const MAP = 'Agent Workspace/Topics/map-d/Map.md';

/** `spec` is [title, parentTitle|null, x, y] per node; `extra` is merged into the map before it is saved. */
async function harness(spec, extra = {}) {
  const { repo, app } = support.fixture('en', { linkIndex: true });
  const settings = { ...support.DEFAULT_SETTINGS, language: 'en', cliModel: 'gpt-6-luna' };
  repo.settings = settings;
  const mapDoc = { id: 'map-d', title: 'Direction', version: 1, nodes: [], viewport: { x: 0, y: 0, zoom: 1 } };
  await repo.ensureTopicFolders('Agent Workspace/Topics/map-d');
  const byTitle = new Map();
  for (const [title, parentTitle, x, y] of spec) {
    const created = await repo.createNote(title, 'gpt-6-luna', mapDoc, MAP, 'workspace');
    Object.assign(created, { parentId: parentTitle ? byTitle.get(parentTitle).id : null, x, y });
    byTitle.set(title, created);
    mapDoc.nodes.push(created);
  }
  Object.assign(mapDoc, extra);
  await app.vault.create(MAP, support.core.serializeMap(mapDoc));
  await repo.rebuildDerivedData();
  const menus = [];
  class Menu {
    constructor() { this.items = []; menus.push(this); }
    addItem(callback) { const item = { checked: undefined, setTitle(value) { this.title = value; return this; }, setIcon(value) { this.icon = value; return this; }, setChecked(value) { this.checked = value; return this; }, onClick(handler) { this.click = handler; return this; } }; callback(item); this.items.push(item); return this; }
    addSeparator() { this.items.push({ separator: true }); return this; }
    showAtMouseEvent() { return this; }
  }
  const Base = dom.makeModal();
  class Modal extends Base { open() { super.open(); dom.dismiss(this); } }
  const createSvg = tag => ({ tag, attrs: {}, classes: [], children: [], setAttribute(n, v) { this.attrs[n] = v; }, getAttribute(n) { return this.attrs[n]; }, addClass(n) { this.classes.push(n); }, appendChild(c) { this.children.push(c); } });
  const { VisualAgentMapView } = support.load('main.ts', { obsidian: { ...support.obsidian, Modal, Menu, Notice: dom.makeNotice([]) } }, { createFragment: dom.createFragment, createSvg });
  let pending = Promise.resolve();
  const plugin = support.withExpansionCoordinator({
    repo, settings, running: new Set(), logs: { appendLog() {} }, rebuildDerivedData: () => repo.rebuildDerivedData(), expansionBatches: new Map(), releaseOutline() {}, setOutlineActive() {}, detailsShown: () => false,
    mutate: work => (pending = Promise.resolve().then(work))
  });
  const view = new VisualAgentMapView({ app }, plugin);
  view.path = MAP; view.map = await repo.readMap(MAP); view.contentEl = dom.element('div'); view.mapCanvas.stageEl = dom.element('div');
  let fits = 0;
  view.mapCamera.focusNode = () => {}; view.openDetails = () => {}; view.render = () => {}; view.mapCamera.fit = () => { fits++; };
  view.mapWrite.hydrate = async () => { view.notes = new Map(await Promise.all(view.map.nodes.map(async n => [n.id, await repo.readNote(n.path)]))); };
  await view.mapWrite.hydrate();
  view.mapLayout.cardHeightOf = () => 180;
  const named = title => view.map.nodes.find(n => view.notes.get(n.id)?.title === title);
  const menuTitles = () => menus.at(-1).items.map(item => (item.separator ? '---' : item.title));
  const choose = async title => { view.layoutControls.openLayoutMenu({}); menus.at(-1).items.find(item => item.title === title).click(); await pending; await pending; };
  return { repo, view, named, menus, menuTitles, choose, settled: () => pending, fits: () => fits, saved: () => repo.readMap(MAP), createSvg };
}

// The A1 fixture of scripts/perf-baseline.mjs (perfFixtureCards): root + 5 branches + 34 leaves, hand-placed. `turn` mirrors it for other directions.
const cards = (turn = ([x, y]) => [x, y]) => {
  const out = [['perf-root', null, ...turn([0, 0])]];
  [7, 7, 7, 7, 6].forEach((count, b) => {
    const branchY = (b - 2) * 680;
    out.push([`perf-b${b}`, 'perf-root', ...turn([380, branchY])]);
    for (let j = 0; j < count; j++) out.push([`perf-b${b}-l${j}`, `perf-b${b}`, ...turn([760, branchY + (j - 3) * 96])]);
  });
  return out;
};
const TURNS = {
  right: [{}, p => p],
  left: [{ layout: { direction: 'left' } }, ([x, y]) => [-x, y]],
  balanced: [{ layout: { direction: 'balanced' } }, ([x, y], i) => (i % 2 ? [-x, y] : [x, y])],
  down: [{ layout: { direction: 'down' } }, ([x, y]) => [Math.round(y * 3.4), x]]
};
async function fixtureHarness(dir) {
  const [extra, turn] = TURNS[dir];
  let n = 0;
  const spec = cards(([x, y]) => turn([x, y], 0));
  // Balanced: branches b1, b3 on the left; their leaves follow.
  const side = id => (/^perf-b[13]/.test(id) ? 1 : 0);
  const placed = dir === 'balanced' ? cards(p => p).map(([id, parent, x, y]) => [id, parent, side(id) ? -x : x, y]) : spec;
  const h = await harness(placed.map(([id, parent, x, y]) => [id, parent, x, y]), extra);
  void n;
  h.id = id => h.named(id).id;
  return h;
}
const chatApply = (h, actions) => {
  h.view.plugin.views ??= () => [h.view];
  return h.view.chatTurns.replyLoop.applyMapChatActions({ actions, rejected: [] }, { mdHashes: {}, topicHashes: {} }, () => true);
};
const snapshot = h => new Map(h.view.map.nodes.map(n => [n.id, [n.x, n.y]]));
const descendants = (nodes, id) => {
  const out = new Set([id]);
  for (let grew = true; grew;) { grew = false; for (const n of nodes) if (n.parentId && out.has(n.parentId) && !out.has(n.id)) { out.add(n.id); grew = true; } }
  return out;
};
// The cards that may legitimately move: the parent's subtree and the subtrees of its later siblings.
const affectedBy = (h, titleOfParent) => {
  const nodes = h.view.map.nodes, parent = h.named(titleOfParent);
  const at = nodes.findIndex(n => n.id === parent.id);
  const out = new Set();
  for (const id of [parent.id, ...nodes.filter((n, i) => n.parentId === parent.parentId && i > at).map(n => n.id)]) for (const d of descendants(nodes, id)) out.add(d);
  return out;
};
const assertStill = (before, h, allowed, label) => {
  for (const [id, point] of before) if (!allowed.has(id)) assert.deepEqual([h.view.map.nodes.find(n => n.id === id).x, h.view.map.nodes.find(n => n.id === id).y], point, `${label}: ${id} must not move`);
};
const DIRS = ['right', 'left', 'balanced', 'down'];
const overlapPairs = h => {
  const shown = h.view.map.nodes.filter(n => !n.collapsed), out = [];
  const box = n => ({ l: n.x, r: n.x + (n.width ?? 280), t: n.y, b: n.y + h.view.mapLayout.cardHeightOf(n.id) });
  for (let i = 0; i < shown.length; i++) for (let j = i + 1; j < shown.length; j++) {
    const a = box(shown[i]), b = box(shown[j]);
    if (a.l < b.r && b.l < a.r && a.t < b.b && b.t < a.b) out.push([shown[i].id, shown[j].id]);
  }
  return out;
};
const countWholeMap = h => { const count = { n: 0 }; const original = h.view.mapLayout.arrangeAll.bind(h.view.mapLayout); h.view.mapLayout.arrangeAll = (...args) => { count.n++; return original(...args); }; return count; };
const movedAtMost = (h, id, before, limit, label) => { const n = h.view.map.nodes.find(m => m.id === id), p = before.get(id); assert.ok(Math.max(Math.abs(n.x - p[0]), Math.abs(n.y - p[1])) <= limit, label); };

for (const dir of DIRS) {
  test(`A9 fix (${dir}): five new cards under a middle branch move only that branch and its later siblings, never the root`, async () => {
    const h = await fixtureHarness(dir);
    assert.equal(h.view.map.nodes.length, 40);
    const before = snapshot(h);
    const allowed = affectedBy(h, 'perf-b2');
    await chatApply(h, [0, 1, 2, 3, 4].map(i => ({ kind: 'add_child', parentId: h.id('perf-b2'), title: `child ${i}` })));
    assert.equal(h.view.map.nodes.length, 45);
    assert.deepEqual([h.named('perf-root').x, h.named('perf-root').y], before.get(h.id('perf-root')), 'root stays');
    assertStill(before, h, allowed, 'add 5');
    movedAtMost(h, h.id('perf-b2'), before, 180, 'the selected card moves at most one card height');
  });

  test(`A9 fix (${dir}): a batch of ten under another branch leaves the rest in place`, async () => {
    const h = await fixtureHarness(dir);
    const before = snapshot(h);
    const allowed = affectedBy(h, 'perf-b1');
    await chatApply(h, Array.from({ length: 10 }, (_, i) => ({ kind: 'add_child', parentId: h.id('perf-b1'), title: `batch ${i}` })));
    assert.equal(h.view.map.nodes.length, 50);
    assertStill(before, h, allowed, 'batch 10');
    movedAtMost(h, h.id('perf-b1'), before, 180, 'the selected card moves at most one card height');
  });

  test(`A9 fix (${dir}): folding moves nothing; unfolding moves only the unfolded branch's later siblings; the folded card stays within a card height`, async () => {
    const h = await fixtureHarness(dir);
    const before = snapshot(h);
    const card = h.named('perf-b2');
    const at = [card.x, card.y];
    h.view.layoutControls.toggleCollapsed(card);
    await h.settled(); await h.settled();
    assert.equal(h.named('perf-b2').collapsed, true);
    assertStill(before, h, new Set(), 'fold');
    h.view.layoutControls.toggleCollapsed(h.named('perf-b2'));
    await h.settled(); await h.settled();
    assert.equal(h.named('perf-b2').collapsed, false);
    assertStill(before, h, affectedBy(h, 'perf-b2'), 'unfold');
    const now = h.named('perf-b2');
    assert.ok(Math.max(Math.abs(now.x - at[0]), Math.abs(now.y - at[1])) <= 180, 'the selected card moves at most one card height');
  });

  for (const tidy of [false, true])
  test(`folding in the AI chat leaves every card, and what is in view, where the card's own button does (${dir}, tidy after fold ${tidy ? 'on' : 'off'})`, async () => {
    const places = [];
    for (const way of ['button', 'chat']) {
      const h = await fixtureHarness(dir);
      h.view.plugin.settings.autoTidyOnFold = tidy;
      // A card the user moved by hand: a new layout of the whole map would take it back.
      Object.assign(h.named('perf-b4'), { x: h.named('perf-b4').x + 37, y: h.named('perf-b4').y + 900 });
      const seen = [], name = node => h.view.notes.get(node.id ?? node).title;
      h.view.mapCamera.showBeside = id => seen.push(['beside', name(id)]);
      h.view.mapCamera.focusNode = node => seen.push(['on', name(node)]);
      const fold = async kind => {
        if (way === 'chat') assert.equal((await chatApply(h, [{ kind, nodeId: h.id('perf-b2') }]))[0].status, 'done');
        else h.view.layoutControls.toggleCollapsed(h.named('perf-b2'));
        await h.settled(); await h.settled();
        return h.view.map.nodes.map(n => [h.view.notes.get(n.id).title, n.x, n.y, !!n.collapsed]);
      };
      places.push([await fold('collapse_topic'), await fold('expand_topic'), seen]);
      assert.ok(seen.length, 'the camera shows it');
    }
    assert.equal(JSON.stringify(places[1]), JSON.stringify(places[0]));
  });

  test(`A9 fix (${dir}): a card that grew pushes only what it covers and its later siblings, not the whole map`, async () => {
    const h = await fixtureHarness(dir);
    const grown = h.id('perf-b2-l3');
    h.view.mapLayout.cardHeightOf = id => (id === grown ? 400 : 60);
    h.view.mapLayout.cardHeightOf = h.view.mapLayout.cardHeightOf.bind(h.view.mapLayout);
    const before = snapshot(h);
    const nodes = h.view.map.nodes;
    const allowed = new Set();
    const leaf = nodes.find(n => n.id === grown);
    nodes.filter((n, i) => n.parentId === leaf.parentId && i >= nodes.indexOf(leaf)).forEach(n => descendants(nodes, n.id).forEach(d => allowed.add(d)));
    for (const n of nodes) if (n.parentId === 'perf-root' || n.id === h.id('perf-root')) { /* later top-level branches may be pushed on */ }
    for (const n of nodes.filter((m, i) => m.parentId === h.id('perf-root') && i > nodes.findIndex(k => k.id === h.id('perf-b2')))) descendants(nodes, n.id).forEach(d => allowed.add(d));
    h.view.mapLayout.tidyAfterResize(h.view.map, new Set([grown]));
    assert.deepEqual([h.named('perf-root').x, h.named('perf-root').y], before.get(h.id('perf-root')), 'root stays');
    assertStill(before, h, allowed, 'grown card');
  });
}

const growLater = (h, grownIds) => {
  const nodes = h.view.map.nodes, allowed = new Set();
  const top = h.id('perf-root');
  for (const id of grownIds) {
    const leaf = nodes.find(n => n.id === id);
    nodes.filter((n, i) => n.parentId === leaf.parentId && i >= nodes.indexOf(leaf)).forEach(n => descendants(nodes, n.id).forEach(d => allowed.add(d)));
  }
  const b2 = nodes.findIndex(k => k.id === h.id('perf-b2'));
  for (const n of nodes.filter((m, i) => m.parentId === top && i > b2)) descendants(nodes, n.id).forEach(d => allowed.add(d));
  return allowed;
};
for (const dir of DIRS) {
  test(`A9 fix (${dir}): two neighbouring cards that grow together push the later ones apart, no whole-map layout, no overlap`, async () => {
    const h = await fixtureHarness(dir);
    const grown = [h.id('perf-b2-l2'), h.id('perf-b2-l3')];
    h.view.mapLayout.cardHeightOf = id => (grown.includes(id) ? 400 : 60);
    const before = snapshot(h), whole = countWholeMap(h);
    const allowed = growLater(h, grown);
    h.view.mapLayout.tidyAfterResize(h.view.map, new Set(grown));
    assert.equal(whole.n, 0, 'no whole-map layout');
    assertStill(before, h, allowed, 'two grown');
    assert.deepEqual(overlapPairs(h), [], 'no two cards overlap');
  });
  test(`A9 fix (${dir}): five new cards all measured taller than estimated stay local and do not overlap`, async () => {
    const h = await fixtureHarness(dir);
    const before = snapshot(h), allowed = affectedBy(h, 'perf-b2');
    await chatApply(h, [0, 1, 2, 3, 4].map(i => ({ kind: 'add_child', parentId: h.id('perf-b2'), title: `tall ${i}` })));
    const fresh = new Set(h.view.map.nodes.filter(n => !before.has(n.id)).map(n => n.id));
    assert.equal(fresh.size, 5);
    h.view.mapLayout.cardHeightOf = id => (fresh.has(id) ? 300 : 60);
    const whole = countWholeMap(h);
    h.view.mapLayout.tidyAfterResize(h.view.map, fresh);
    assert.equal(whole.n, 0, 'no whole-map layout');
    assertStill(before, h, allowed, 'taller batch');
    assert.deepEqual(overlapPairs(h), [], 'no two cards overlap');
    movedAtMost(h, h.id('perf-b2'), before, 180, 'the selected card moves at most one card height');
  });
}

test('A9 fix (up): five new cards under a middle branch move only that branch and its later siblings, never the root', async () => {
  const [extra] = [{ layout: { direction: 'up' } }];
  const spec = cards(([x, y]) => [Math.round(y * 3.4), -x]);
  const h = await harness(spec, extra); h.id = id => h.named(id).id;
  const before = snapshot(h), allowed = affectedBy(h, 'perf-b2');
  await chatApply(h, [0, 1, 2, 3, 4].map(i => ({ kind: 'add_child', parentId: h.id('perf-b2'), title: `child ${i}` })));
  assert.equal(h.view.map.nodes.length, 45);
  assert.deepEqual([h.named('perf-root').x, h.named('perf-root').y], before.get(h.id('perf-root')), 'root stays');
  assertStill(before, h, allowed, 'up add 5');
  movedAtMost(h, h.id('perf-b2'), before, 180, 'the selected card moves at most one card height');
});

test('A9 fix (down): a parent that grew over its own children pushes their row on instead of laying the whole map out', async () => {
  const h = await harness([['r', null, 0, 0], ['p1', 'r', 0, 300], ['c1', 'p1', 0, 600], ['c2', 'p1', 400, 600], ['q', 'r', 800, 300], ['d', 'q', 800, 600]], { layout: { direction: 'down' } });
  h.id = id => h.named(id).id;
  h.view.mapLayout.cardHeightOf = id => (id === h.id('p1') ? 400 : 60);
  const before = snapshot(h), whole = countWholeMap(h);
  h.view.mapLayout.tidyAfterResize(h.view.map, new Set([h.id('p1')]));
  assert.equal(whole.n, 0, 'no whole-map layout');
  assertStill(before, h, new Set([h.id('c1'), h.id('c2')]), 'grown parent');
  assert.ok(h.named('c1').y >= 700, 'the children are below the grown parent');
  assert.deepEqual(overlapPairs(h), [], 'no two cards overlap');
});

test('A9 fix: the push keeps the spacing of the map (compact 12, spacious 48)', async () => {
  for (const [spacing, gap] of [['compact', 12], ['spacious', 48]]) {
    const h = await harness([['r', null, 0, 0], ['a', 'r', 380, 0], ['b', 'r', 380, 70]], { layout: { direction: 'right', spacing } });
    h.id = id => h.named(id).id;
    h.view.mapLayout.cardHeightOf = id => (id === h.id('a') ? 200 : 60);
    h.view.mapLayout.tidyAfterResize(h.view.map, new Set([h.id('a')]));
    assert.equal(h.named('b').y, 200 + gap, `${spacing}: the later card sits one gap below`);
  }
});

// P1.4-a: one child added by hand (createNode) goes after its last sibling along the growth axis and pushes only the later
// sibling subtrees, in every direction; an independent root tree far away stays.
for (const [dir, near] of [['right', false], ['left', false], ['down', false], ['up', false], ['right', true], ['left', true], ['down', true], ['up', true]]) {
  test(`P1.4-a (${dir}${near ? ', other tree within reach' : ''}): a new child goes after its last sibling, pushes ${near ? 'the following branches and the tree they now cover' : 'only the following branches and no other tree'}`, async () => {
    const spec = [['R', null, 0, 0], ['J', null, 0, 0], ['K', 'J', 0, 0], ['L', 'K', 0, 0]];
    for (const b of ['A', 'B', 'C']) { spec.push([b, 'R', 0, 0]); for (let i = 0; i < 3; i++) spec.push([`${b}${i}`, b, 0, 0]); }
    const vertical = dir === 'down' || dir === 'up';
    // The map is laid out whole once, saved, and the other root tree stands clear of everything the push can reach.
    const laid = support.layout.arrangeMap(spec.map(([id, parent]) => ({ id, parentId: parent, x: 0, y: 0, path: id })), undefined, () => 180, dir);
    const at = new Map(laid.map(n => [n.id, n]));
    // Far away: the other tree stands clear of everything the push can reach. Within reach: its card L sits one gap past the
    // last card of branch C, where the pushed branch C will cover it.
    const c2 = at.get('C2'), far = vertical ? { x: 9000, y: 0 } : { x: 0, y: 9000 };
    const spot = id => (!near ? { x: at.get(id).x + (['J', 'K', 'L'].includes(id) ? far.x : 0), y: at.get(id).y + (['J', 'K', 'L'].includes(id) ? far.y : 0) } : id === 'L' ? (vertical ? { x: c2.x + 280 + 24, y: c2.y } : { x: c2.x, y: c2.y + 180 + 24 }) : at.get(id));
    const placed = spec.map(([id, parent]) => [id, parent, spot(id).x, spot(id).y]);
    const h = await harness(placed, { layout: { direction: dir } });
    h.id = id => h.named(id).id;
    const before = snapshot(h), parent = h.named('B');
    const kids = h.view.map.nodes.filter(n => n.parentId === parent.id);
    const last = kids[kids.length - 1];
    await h.view.topicCreate.addNode(parent, 'fresh');
    const fresh = h.view.map.nodes.find(n => !before.has(n.id));
    assert.equal(fresh.parentId, parent.id);
    const lastNow = h.view.map.nodes.find(n => n.id === last.id);
    assert.deepEqual([lastNow.x, lastNow.y], before.get(last.id), 'the previous sibling stays');
    if (vertical) {
      assert.equal(fresh.y, last.y, 'same row as its siblings');
      assert.ok(fresh.x >= last.x + 280, 'after the previous sibling along x');
      assert.ok(fresh.x - last.x <= 280 + 100, 'right next to the previous sibling, not slid away');
    } else {
      assert.ok(fresh.x === last.x, 'same column as its siblings');
      assert.ok(fresh.y >= last.y + 180, 'after the previous sibling along y');
      assert.ok(fresh.y - last.y <= 180 + 100, 'right next to the previous sibling, not slid away');
    }
    // Only the branch's own subtree and the subtrees of its later siblings (root tree R) may move; never the other root tree.
    const allowed = new Set([...descendants(h.view.map.nodes, parent.id), ...descendants(h.view.map.nodes, h.id('C')), ...(near ? descendants(h.view.map.nodes, h.id('J')) : [])]);
    assertStill(before, h, allowed, `add child ${dir}`);
    if (near) {
      for (const t of ['J', 'K', 'L']) assert.notDeepEqual([h.named(t).x, h.named(t).y], before.get(h.id(t)), `${t} (other tree) is pushed off the branch that grew over it`);
    } else for (const t of ['J', 'K', 'L']) assert.deepEqual([h.named(t).x, h.named(t).y], before.get(h.id(t)), `${t} (other tree) stays`);
    assert.ok(h.view.map.nodes.some(n => before.get(n.id) && (before.get(n.id)[0] !== n.x || before.get(n.id)[1] !== n.y)), 'the later branch was pushed');
    assert.deepEqual(overlapPairs(h), [], 'no two cards overlap');
  });
}

test('Tidy after fold: the Layout menu switch is saved; with it on, a fold or unfold arranges the whole map and centres on that card', async () => {
  const h = await fixtureHarness('right');
  let saves = 0;
  h.view.plugin.saveSettings = async () => { saves++; };
  h.view.layoutControls.openLayoutMenu({});
  const item = h.menus.at(-1).items.find(entry => entry.title === 'Tidy map after fold / unfold');
  assert.equal(item.checked, false, 'off by default');
  item.click();
  assert.equal(h.view.plugin.settings.autoTidyOnFold, true);
  assert.equal(saves, 1);
  const { computeTidy } = support.load('experiences/visual-map/layout-preview.ts');
  const tidyLeft = () => computeTidy(h.view.map, copy => h.view.mapLayout.arrangeAll(copy)).positions.size;
  const focused = [];
  h.view.mapCamera.focusNode = node => focused.push(node.id);
  h.view.mapCanvas.cardEls.set(h.id('perf-b0'), { offsetHeight: 180 });
  for (const collapsed of [true, false]) {
    const steps = h.view.history.past.length;
    // The repaint after the fold measures the revealed cards: every card turns out shorter than the guess.
    h.view.flushChatRender = () => { h.view.mapLayout.cardHeightOf = () => (collapsed ? 180 : 60); };
    h.view.layoutControls.toggleCollapsed(h.named('perf-b2'));
    await h.settled(); await h.settled(); await h.settled();
    assert.equal(h.named('perf-b2').collapsed, collapsed);
    assert.equal(tidyLeft(), 0, 'Tidy map right after it has nothing left to move');
    assert.equal(h.view.history.past.length, steps + 1, 'the fold and its tidy are one undo step');
  }
  assert.deepEqual(focused, [h.id('perf-b2'), h.id('perf-b2')], 'the camera centres on the clicked card each time');
  assert.deepEqual(overlapPairs(h), []);
});

for (const dir of ['right', 'down', 'balanced']) test(`folding to the first level (${dir}) and opening a branch again shows its cards beside it, not where they once were`, async () => {
  const h = await fixtureHarness(dir);
  await h.choose('Expand all'); await h.choose('Tidy map'); await h.settled();
  await h.choose('Expand to level 1'); await h.settled();
  const shown = () => new Set(Array.from(support.core.visibleNodes(h.view.map.nodes), node => node.id));
  assert.equal(shown().size, 6);
  const shownBeside = [];
  h.view.mapCamera.showBeside = id => shownBeside.push(id);
  for (const name of ['perf-b2', 'perf-b0', 'perf-b4']) {
    h.view.layoutControls.toggleCollapsed(h.named(name)); await h.settled(); await h.settled();
    assert.equal(shownBeside.at(-1), h.named(name).id, 'the camera is asked to show the opened cards');
    const branch = h.named(name);
    const kids = h.view.map.nodes.filter(node => node.parentId === branch.id);
    assert.ok(kids.length >= 6);
    const across = dir === 'down' ? 'x' : 'y';
    const from = Math.min(...kids.map(k => k[across])), to = Math.max(...kids.map(k => k[across]));
    assert.ok(from <= branch[across] && branch[across] <= to, `${name}: ${from}..${to} around ${branch[across]}`);
    const seen = shown();
    assert.deepEqual(overlapPairs(h).filter(([a, b]) => seen.has(a) && seen.has(b)), []);
  }
});

test('a text block and a nested fold go with the folded card that moves; a hidden card the run placed itself is not moved twice', () => {
  const { carryFoldedBranches } = support.load('experiences/visual-map/folded-branch.ts');
  const node = (id, parentId, x, y, collapsed = false) => ({ id, path: `${id}.md`, parentId, x, y, collapsed });
  const before = [node('r', null, 0, 0), node('a', 'r', 330, 0, true), node('b', 'a', 660, 0, true), node('c', 'b', 990, 0), node('d', 'a', 660, 200)];
  const after = before.map(n => (n.id === 'a' ? { ...n, x: 340, y: 500 } : n.id === 'd' ? { ...n, x: 1, y: 2 } : n));
  const text = (id, parentId) => ({ kind: 'text', id, text: 'x', parentId, x: 660, y: 100 });
  const items = [text('txt-1', 'b'), text('txt-2', 'r')];
  const out = carryFoldedBranches(before, after, items, new Set());
  assert.deepEqual(Object.fromEntries(out.nodes.map(n => [n.id, `${n.x},${n.y}`])), { r: '0,0', a: '340,500', b: '670,500', c: '1000,500', d: '1,2' });
  assert.deepEqual(Array.from(out.items, i => `${i.x},${i.y}`), ['670,600', '660,100']);
  assert.equal(carryFoldedBranches(before, before, items, new Set()), null);
});

// A card that grew because text was written into it: the cards below keep the usual space, and the move goes with the writing step.
const grownHarness = async (spacing, rows) => {
  const h = await harness([['r', null, 0, 0], ...rows], { layout: { direction: 'right', spacing } });
  h.id = id => h.named(id).id;
  const { view } = h;
  // A drawn card is as tall as its summary: 100, or 120 and more for a long one.
  const tall = id => { const text = view.notes.get(id)?.summary ?? ''; return text.startsWith('tall') ? Number(text.slice(5)) : 100; };
  view.mapLayout.cardHeightOf = tall;
  const draw = () => { view.mapCanvas.cardEls = new Map(view.map.nodes.map(n => [n.id, { isConnected: false, get offsetHeight() { return tall(n.id); } }])); view.cardFit.settleCardHeights(); };
  view.render = draw; draw();
  // Waits for the writes the settling queued.
  h.still = async () => { for (let i = 0; i < 12; i++) { await h.settled(); await new Promise(resolve => setTimeout(resolve, 2)); } };
  h.write = async (title, summary) => { await view.mapWrite.noteChange(h.named(title), { summary }); await h.still(); };
  h.travel = async redo => { await view.historyTravel.travel(redo); await h.still(); };
  h.ys = () => Object.fromEntries(['a', 'b', 'c'].map(title => [title, h.named(title).y]));
  return h;
};
const ROWS = [['a', 'r', 380, 0], ['b', 'r', 380, 124], ['c', 'r', 380, 248]];
test('a card that grew to 2px above the next one pushes the cards below to the usual space; one that still has room moves nothing', async () => {
  const h = await grownHarness('standard', ROWS);
  await h.write('a', 'tall 122');
  assert.deepEqual(h.ys(), { a: 0, b: 146, c: 270 });
  const roomy = await grownHarness('standard', [['a', 'r', 380, 0], ['b', 'r', 380, 300], ['c', 'r', 380, 410]]);
  await roomy.write('a', 'tall 200');
  assert.deepEqual(roomy.ys(), { a: 0, b: 300, c: 410 }, 'cards the user placed with room, and two close ones that did not grow, stay');
});
test('a card with its summary field open is not content that grew: nothing moves, nothing to undo', async () => {
  const h = await grownHarness('standard', ROWS);
  const start = h.ys(), a = h.id('a');
  let open = false;
  const height = id => (open && id === a ? 122 : 100);
  h.view.mapLayout.cardHeightOf = height;
  const draw = () => { h.view.mapCanvas.cardEls = new Map(h.view.map.nodes.map(n => [n.id, { isConnected: false, offsetHeight: height(n.id), querySelector: s => (open && n.id === a && s === '.vam-card-summary-input' ? {} : null) }])); h.view.cardFit.settleCardHeights(); };
  draw(); await h.still();
  open = true; draw(); await h.still();
  assert.deepEqual(h.ys(), start);
  assert.equal(h.view.history.canUndo, false);
  open = false; draw(); await h.still();
  assert.deepEqual(h.ys(), start);
});
test('the usual space is that of the map (compact 12, spacious 48)', async () => {
  for (const [spacing, gap] of [['compact', 12], ['spacious', 48]]) {
    const h = await grownHarness(spacing, [['a', 'r', 380, 0], ['b', 'r', 380, 100 + gap], ['c', 'r', 380, 200 + 2 * gap]]);
    await h.write('a', `tall ${98 + gap}`);
    assert.deepEqual(h.ys(), { a: 0, b: 98 + 2 * gap, c: 198 + 3 * gap }, spacing);
  }
});
test('one undo takes back the text and the places it moved, one redo brings both again; twice in a row too', async () => {
  const h = await grownHarness('standard', ROWS);
  const start = h.ys();
  await h.write('a', 'tall 160'); const first = h.ys();
  await h.write('a', 'tall 220'); const second = h.ys();
  assert.notDeepEqual(first, start); assert.notDeepEqual(second, first);
  await h.travel(false); assert.deepEqual(h.ys(), first);
  await h.travel(false); assert.deepEqual(h.ys(), start);
  assert.equal(h.view.history.canUndo, false, 'the moves left no step of their own');
  await h.travel(true); assert.deepEqual(h.ys(), first);
  await h.travel(true); assert.deepEqual(h.ys(), second);
  await h.travel(false); await h.travel(false); assert.deepEqual(h.ys(), start);
  assert.deepEqual(Object.fromEntries((await h.saved()).nodes.filter(n => n.parentId).map(n => [h.view.notes.get(n.id).title, n.y])), start, 'Map.md too');
});
test('a card moved by hand after it was pushed stays there when the text is undone', async () => {
  const h = await grownHarness('standard', ROWS);
  await h.write('a', 'tall 160');
  h.named('c').y = 900; await h.view.mapWrite.persist();
  await h.travel(false);
  assert.deepEqual(h.ys(), { a: 0, b: 124, c: 900 });
});
test('a run that writes its undo step last takes the moves made while it wrote, not the moves of other steps', async () => {
  const h = await grownHarness('standard', ROWS);
  const writing = new Set([h.id('a')]);
  h.view.treeProof.levels.isWriting = id => writing.has(id);
  await h.write('c', 'tall 130');
  const before = h.ys(), steps = h.view.history.past.length;
  const { repo } = h;
  const path = h.named('a').path;
  await repo.updateNote(path, { summary: 'tall 160' });
  await h.view.mapWrite.hydrate(); h.view.render(); await h.still();
  assert.notDeepEqual(h.ys(), before, 'precondition: the card grew while the run was going');
  assert.equal(h.view.history.past.length, steps, 'no step of its own');
  h.view.history.pushSolo({ undo: () => repo.updateNote(path, { summary: '' }), redo: () => repo.updateNote(path, { summary: 'tall 160' }) }, [h.id('a')]);
  await h.travel(false);
  assert.deepEqual(h.ys(), before);
  await h.travel(false);
  assert.notEqual(h.view.notes.get(h.id('c')).summary, 'tall 130', 'the next undo is the step before the run');
});
test('a move handed to the step of a run can still be taken back out of it', async () => {
  const { History } = support.load('map-history.ts');
  const history = new History(), did = [];
  const move = { ids: new Set(['a']), waits: true, undo: async () => { did.push('undo move'); }, redo: async () => { did.push('redo move'); } };
  history.push({ undo: async () => {}, redo: async () => {} });
  history.follow(move);
  history.pushSolo({ undo: async () => { did.push('undo run'); }, redo: async () => {} }, ['a']);
  history.unfollow(move);
  await history.undo().undo();
  assert.deepEqual(did, ['undo run']);
});
test('cards the user had put over each other are over each other again after the undo', async () => {
  const rows = [['a', 'r', 380, 0], ['b', 'r', 380, 80], ['c', 'r', 380, 248]];
  const h = await grownHarness('standard', rows);
  await h.write('a', 'tall 160');
  assert.notEqual(h.ys().b, 80, 'precondition: the grown card pushed the other');
  await h.travel(false);
  assert.deepEqual(h.ys(), { a: 0, b: 80, c: 248 });
});
test('selection mode, where every card is a row taller, moves nothing; a card that grows in it still does', async () => {
  const h = await grownHarness('standard', ROWS);
  const { view } = h, plain = view.mapLayout.cardHeightOf;
  let row = 0;
  view.mapLayout.cardHeightOf = id => plain(id) + row;
  view.render = () => { view.mapCanvas.cardEls = new Map(view.map.nodes.map(n => [n.id, { isConnected: false, get offsetHeight() { return plain(n.id) + row; } }])); view.cardFit.settleCardHeights(); };
  const start = h.ys();
  view.selection.toggleMultiSelect(); row = 19; view.render(); await h.still();
  assert.deepEqual(h.ys(), start);
  assert.equal(view.history.canUndo, false);
  await h.write('a', 'tall 122');
  assert.equal(h.ys().b, 122 + 19 + 24);
  const there = h.ys();
  view.selection.toggleMultiSelect(); row = 0; view.render(); await h.still();
  assert.deepEqual(h.ys(), there);
});
test('the end of a brief research batch lays its cards out in the usual space, also the ones it moved while they ran; one over a card the user moved is not', async () => {
  for (const dragged of [false, true]) {
    const h = await grownHarness('standard', ROWS);
    const { view } = h, plain = view.mapLayout.cardHeightOf, running = new Set([h.id('a'), h.id('b')]);
    view.cardFit.host.workOn = id => ({ writing: false, running: running.has(id) });
    const tall = id => plain(id) + (running.has(id) ? 84 : 0);
    view.mapLayout.cardHeightOf = tall;
    view.render = () => { view.mapCanvas.cardEls = new Map(view.map.nodes.map(n => [n.id, { isConnected: false, get offsetHeight() { return tall(n.id); } }])); view.cardFit.settleCardHeights(); };
    let finish;
    h.view.plugin.quickExpandPending = new Set();
    view.treeProof.levels.cards = () => new Promise(resolve => { finish = resolve; });
    const cards = ['a', 'b'].map(title => h.named(title));
    const ended = view.researchRun.startShallowResearch(h.named('r'), cards, {});
    view.render(); await h.still();
    assert.deepEqual(h.ys(), { a: 0, b: 208, c: 416 }, 'precondition: they were moved while they ran');
    if (dragged) { h.named('b').y = 150; await view.mapWrite.persist(); }
    running.clear(); await h.write('a', 'tall 140');
    finish(); await ended; await h.still();
    const { a, b, c } = h.ys();
    assert.ok(b >= a + 140 && c >= b + 100, `no overlap: ${JSON.stringify(h.ys())}`);
    if (!dragged) assert.equal(b - a, 164, 'the usual space');
  }
});
test('a card that got a longer text while no view showed the map gets its room when the map is opened again; opening moves nothing else', async () => {
  const h = await grownHarness('standard', ROWS);
  const { view } = h, open = async () => { newLook(view); view.render(); await h.still(); };
  const start = h.ys();
  await open();
  assert.deepEqual(h.ys(), start);
  await h.repo.updateNote(h.named('a').path, { summary: 'tall 160' });
  view.render = () => {}; await view.mapWrite.hydrate(); await h.still();
  view.render = () => { view.mapCanvas.cardEls = new Map(view.map.nodes.map(n => [n.id, { isConnected: false, get offsetHeight() { return view.mapLayout.cardHeightOf(n.id); } }])); view.cardFit.settleCardHeights(); };
  await open();
  assert.deepEqual(h.ys(), { a: 0, b: 184, c: 308 });
  h.named('b').y = 150; await view.mapWrite.persist();
  await open();
  assert.equal(h.ys().b, 150, 'a card the user put close stays');
});
test('the room a running card took for its progress is given back when the run ends; one undo brings the first layout back', async () => {
  const h = await grownHarness('standard', ROWS);
  const { view } = h, plain = view.mapLayout.cardHeightOf, start = h.ys(), running = new Set();
  view.cardFit.host.workOn = id => ({ writing: false, running: running.has(id) });
  const tall = id => plain(id) + (running.has(id) ? 84 : 0);
  view.mapLayout.cardHeightOf = tall;
  view.render = () => { view.mapCanvas.cardEls = new Map(view.map.nodes.map(n => [n.id, { isConnected: false, get offsetHeight() { return tall(n.id); } }])); view.cardFit.settleCardHeights(); };
  for (const id of ['a', 'b']) running.add(h.id(id));
  view.render(); await h.still();
  assert.deepEqual(h.ys(), { a: 0, b: 208, c: 416 }, 'nothing is covered while they run');
  running.delete(h.id('a')); await h.write('a', 'tall 120');
  running.delete(h.id('b')); await h.write('b', 'tall 140');
  assert.deepEqual(h.ys(), { a: 0, b: 144, c: 308 }, 'the usual space under the text that stays');
  await h.travel(false);
  assert.deepEqual(h.ys(), { a: 0, b: 144, c: 268 }, 'the other card keeps its text and its room');
  await h.travel(false);
  assert.deepEqual(h.ys(), start);
  assert.equal(view.history.canUndo, false);
  // A run that failed leaves no text: everything is where it was, with nothing to undo.
  running.add(h.id('a')); view.render(); await h.still();
  running.clear(); view.render(); await h.still();
  assert.deepEqual(h.ys(), start);
});

// A map saved when summaries were cut at 3 lines: on its first look, a card whose summary now shows whole and covers the next one pushes it once; a map with room is not written, and a second look moves nothing.
const openingHarness = async (rows, tall) => {
  const h = await harness([['r', null, 0, 0], ...rows], { layout: { direction: 'right', spacing: 'standard' } });
  const { view } = h;
  const ownerDocument = { defaultView: { getComputedStyle: () => ({ lineHeight: '20px' }) } };
  const heightOf = id => (tall.has(h.named(view.notes.get(id)?.title ?? '')?.id) || tall.has(id) ? 180 : 100);
  view.mapLayout.cardHeightOf = heightOf;
  const cardsNow = () => new Map(view.map.nodes.map(n => [n.id, { isConnected: false, style: {}, dataset: {}, get offsetHeight() { return heightOf(n.id); }, querySelector: () => ({ ownerDocument, offsetHeight: tall.has(n.id) ? 140 : 40 }) }]));
  view.mapCanvas.cardEls = cardsNow();
  h.installCards = () => { view.mapCanvas.cardEls = cardsNow(); };
  h.open = async () => { view.cardFit.settleCardHeights(); for (let i = 0; i < 12; i++) { await h.settled(); await new Promise(resolve => setTimeout(resolve, 2)); } };
  return h;
};
test('first look: a long summary that covers the next card pushes it; a second look and a map with room write nothing', async () => {
  const tall = new Set();
  const h = await openingHarness([['a', 'r', 380, 0], ['b', 'r', 380, 124]], tall);
  tall.add(h.named('a').id);
  await h.open();
  assert.equal(h.named('b').y >= 180, true, 'b is below the grown a');
  const after = h.named('b').y, writes = h.view.history.past.length;
  await h.open();
  assert.equal(h.named('b').y, after);
  assert.equal(h.view.history.past.length, writes, 'the second look writes nothing');
  const ownerDocument = { defaultView: { getComputedStyle: () => ({ lineHeight: '20px' }) } };
  const roomy = await openingHarness([['a', 'r', 380, 0], ['b', 'r', 380, 300]], new Set());
  roomy.view.mapCanvas.cardEls.forEach(c => { c.querySelector = () => ({ ownerDocument, offsetHeight: 140 }); });
  await roomy.open();
  assert.equal(roomy.named('b').y, 300, 'room enough: nothing moves');
  assert.equal(roomy.view.history.past.length, 0);
});
// The plugin was reloaded (an update, a restart) under a big map with cards the AI just added: nobody touched the map.
const bigMap = () => {
  const rows = [];
  // Every branch stands where its user left it, not where a whole layout would put it.
  for (let b = 0; b < 20; b++) {
    rows.push([`b${b}`, 'r', 380, b * 900 + (b % 3) * 70]);
    for (let c = 0; c < 6; c++) rows.push([`b${b}c${c}`, `b${b}`, 760, b * 900 + c * 124]);
  }
  return rows;
};
const places = h => new Map(h.view.map.nodes.map(n => [n.id, `${n.x},${n.y}`]));
const movedFrom = (h, before) => Array.from(h.view.map.nodes).filter(n => before.get(n.id) !== `${n.x},${n.y}`).map(n => h.view.notes.get(n.id).title).sort();
// The cards are drawn again. No summary field is open and no picture is there: only the text of a card in `tall` got taller.
const drawnAgain = h => {
  h.installCards();
  h.view.mapCanvas.cardEls.forEach(c => { const q = c.querySelector; c.querySelector = sel => (sel === '.vam-card-cover' || sel === '.vam-card-summary-input' ? null : q(sel)); });
};
test('reload under a big map, "Tidy map after fold / unfold" on: only the card a long summary covers and those after it make room, with no undo step', async () => {
  const tall = new Set();
  const h = await openingHarness(bigMap(), tall);
  h.view.plugin.settings.autoTidyOnFold = true;
  tall.add(h.named('b7c3').id);
  const before = places(h);
  await h.open();
  assert.deepEqual(movedFrom(h, before), ['b7c4', 'b7c5']);
  assert.equal(h.view.history.canUndo, false, 'undo is not spent on a move the user did not make');
});
test('reload under a big map: long summaries that cover no card move nothing, also when they stand closer than the layout would put them', async () => {
  const tall = new Set();
  const h = await openingHarness(bigMap().filter(([name]) => name !== 'b7c4').map(row => (row[0] === 'b7c5' ? ['b7c5', 'b7', 760, 7 * 900 + 3 * 124 + 185] : row)), tall);
  h.view.plugin.settings.autoTidyOnFold = true;
  tall.add(h.named('b7c3').id);
  const before = places(h);
  await h.open();
  assert.deepEqual(movedFrom(h, before), []);
});
test('a card drawn taller a moment after the map opened (its text is the same) is still part of opening: only a real cover makes room, with no undo step', async () => {
  for (const covers of [true, false]) {
    const tall = new Set();
    // b7c5 stands clear of a grown b7c3, but closer than the layout would put it.
    const rows = covers ? bigMap() : bigMap().filter(([name]) => name !== 'b7c4').map(row => (row[0] === 'b7c5' ? ['b7c5', 'b7', 760, 7 * 900 + 3 * 124 + 185] : row));
    const h = await openingHarness(rows, tall);
    h.view.plugin.settings.autoTidyOnFold = true;
    await h.open();
    const before = places(h);
    tall.add(h.named('b7c3').id);
    drawnAgain(h);
    await h.open();
    assert.deepEqual(movedFrom(h, before), covers ? ['b7c4', 'b7c5'] : []);
    assert.equal(h.view.history.canUndo, false);
  }
});
test('opening a map with one covered card and many tall cards that stand close: only the covered one gets room, the small gaps do not add up', async () => {
  const tall = new Set();
  // Fifteen tall cards (180) that stand 6 apart, closer than the layout would put them; the third covers the fourth by 10.
  let y = 0;
  const rows = Array.from({ length: 15 }, (_, i) => { const row = [`c${i}`, 'r', 380, y]; y += i === 2 ? 170 : 186; return row; });
  const h = await openingHarness(rows, tall);
  for (const [title] of rows) tall.add(h.named(title).id);
  const before = new Map(rows.map(([title, , , at]) => [title, at]));
  await h.open();
  const shifts = rows.map(([title]) => h.named(title).y - before.get(title));
  assert.deepEqual(shifts.slice(0, 3), [0, 0, 0]);
  assert.ok(shifts[3] >= 10 && shifts[3] <= 60, `one push: ${shifts}`);
  assert.deepEqual(new Set(shifts.slice(3)), new Set([shifts[3]]), 'the cards after it keep their places to each other');
  await h.open();
  assert.deepEqual(rows.map(([title]) => h.named(title).y - before.get(title)), shifts, 'a second look moves nothing');
});
test('undo of a move made for a card that grew is not made again right away', async () => {
  const tall = new Set();
  const h = await openingHarness(bigMap(), tall);
  h.view.plugin.settings.autoTidyOnFold = true;
  await h.open();
  const before = places(h);
  tall.add(h.named('b7c3').id);
  h.view.notes.get(h.named('b7c3').id).summary = 'A longer summary. '.repeat(20);
  drawnAgain(h);
  await h.open();
  assert.deepEqual(movedFrom(h, before), ['b7c4', 'b7c5'], 'a card that grew moves what it covers, not the whole map');
  assert.equal(h.view.history.canUndo, true);
  await h.view.historyTravel.travel(false);
  await h.open();
  assert.deepEqual(movedFrom(h, before), [], 'undo holds');
});
test('a card a chat reply adds with a long summary makes room when the reply ends, in the reply\'s own undo step; opening the map again moves nothing', async () => {
  const tall = new Set();
  const h = await openingHarness(bigMap(), tall);
  const { view } = h;
  await h.open();
  // Only waits: a look of the test's own would hide that the reply left none.
  const still = async () => { for (let i = 0; i < 12; i++) { await h.settled(); await new Promise(resolve => setTimeout(resolve, 2)); } };
  const before = places(h), old = new Set(view.map.nodes.map(n => n.id));
  // Every card not on the map before the reply is drawn tall.
  view.render = () => { for (const n of view.map.nodes) if (!old.has(n.id)) tall.add(n.id); drawnAgain(h); view.cardFit.settleCardHeights(); };
  view.chatHighlight.selectReply = () => {}; // these cards are only heights: nothing to highlight
  await chatApply(h, [{ kind: 'add_child', parentId: h.named('b7').id, title: 'long', summary: 'A long summary. '.repeat(20) }]);
  await still();
  const at = () => Array.from(view.map.nodes, n => ({ id: n.id, x: n.x, y: n.y, h: view.mapLayout.cardHeightOf(n.id) }));
  const covering = () => at().flatMap(a => at().filter(b => a.id !== b.id && Math.abs(a.x - b.x) < 280 && a.y <= b.y && a.y + a.h > b.y).map(b => [a.id, b.id]));
  assert.equal(view.map.nodes.length, old.size + 1);
  assert.deepEqual(covering(), [], 'no card is covered once the reply ended');
  const placed = places(h);
  newLook(view);
  view.render(); await still();
  assert.deepEqual(movedFrom(h, placed), [], 'opening again moves nothing');
  await view.historyTravel.travel(false); await still();
  assert.equal(view.map.nodes.length, old.size, 'one undo takes the card back');
  assert.deepEqual(movedFrom(h, before), [], 'and every card stands where it was');
});
test('first look: a map opened zoomed out (under 60%) has no cards covering each other, and a later look moves nothing', async () => {
  const tall = new Set();
  const h = await openingHarness([['a', 'r', 380, 0], ['b', 'r', 380, 124]], tall);
  tall.add(h.named('a').id);
  h.view.mapCanvas.zoomTier = 'overview';
  h.view.cardFit.settleCardHeights();
  for (let i = 0; i < 12; i++) { await h.settled(); await new Promise(resolve => setTimeout(resolve, 2)); }
  assert.equal(h.named('b').y >= 180, true, 'b is below the grown a already at the first look');
  const after = h.named('b').y, writes = h.view.history.past.length;
  h.view.mapCanvas.zoomTier = 'normal';
  h.view.cardFit.settleFirstLookAfterTier();
  h.view.cardFit.settleCardHeights();
  await h.settled();
  assert.equal(h.named('b').y, after);
  assert.equal(h.view.history.past.length, writes, 'back at normal zoom nothing more is written');
});

// A card with a picture: until the picture is there its frame is 96 px high. `sizes`: card name -> [text height, picture height or null while it loads, long summary].
const picturedHarness = async (rows, sizes) => {
  const h = await openingHarness(rows, new Set());
  const nameOf = id => h.view.notes.get(id)?.title, of = id => sizes[nameOf(id)];
  const heightOf = id => (of(id) ? of(id)[0] + (of(id)[1] ?? 96) : 100);
  h.view.mapLayout.cardHeightOf = heightOf;
  const ownerDocument = { defaultView: { getComputedStyle: () => ({ lineHeight: '20px' }) } };
  h.view.mapCanvas.cardEls = new Map(h.view.map.nodes.map(n => [n.id, { isConnected: false, style: {}, dataset: { nodeId: n.id }, get offsetHeight() { return heightOf(n.id); }, querySelector: sel => (sel === '.vam-card-summary-input' ? null : sel === '.vam-card-cover' ? (of(n.id) ? { offsetHeight: of(n.id)[1] ?? 96 } : null) : { ownerDocument, offsetHeight: of(n.id)?.[2] ? 140 : 40 }) }]));
  const asked = [], layer = h.view.cardCoverLayer;
  layer.unsized = card => !!of(card.dataset.nodeId) && of(card.dataset.nodeId)[1] === null;
  layer.loadNow = cards => cards.forEach(card => asked.push(nameOf(card.dataset.nodeId)));
  const wait = async () => { for (let i = 0; i < 12; i++) { await h.settled(); await new Promise(resolve => setTimeout(resolve, 2)); } };
  h.arrive = async (name, height) => { sizes[name][1] = height; const id = h.named(name).id, card = h.view.mapCanvas.cardEls.get(id); h.view.cardFit.heights.record(id, card.offsetHeight); h.view.cardFit.settleCardHeights([card], new Map([[id, card]])); await wait(); };
  return { h, asked };
};
test('first look: a long summary whose picture is still loading gets its picture at once and makes room when it arrives, with no undo step; a second opening moves nothing', async () => {
  // Without the picture a (260 + 96) leaves b alone; with it (260 + 300) it covers b by 60. c stands clear.
  const sizes = { a: [260, null, true], d: [100, null, false] };
  const { h, asked } = await picturedHarness([['a', 'r', 380, 0], ['b', 'r', 380, 500], ['c', 'r', 380, 2000], ['d', 'r', 380, 3000], ['e', 'r', 380, 3250]], sizes);
  await h.open();
  assert.deepEqual(asked, ['a'], 'only the card that needs its picture now; the others load when they are scrolled to');
  assert.equal(h.named('b').y, 500);
  await h.arrive('a', 300);
  assert.deepEqual(['b', 'c', 'd', 'e'].map(name => h.named(name).y), [584, 2000, 3000, 3250]);
  assert.equal(h.view.history.canUndo, false);
  await h.arrive('d', 300);
  assert.equal(h.named('e').y, 3250, 'a card the user put over another, short summary: stays');
  const before = places(h);
  newLook(h.view);
  await h.open();
  assert.deepEqual(movedFrom(h, before), [], 'second opening');
});
test('first look: a card placed under one whose picture was not there yet makes room, also when the whole-px heights are 1 px apart', async () => {
  for (const off of [0, -1, 1]) {
    const { h, asked } = await picturedHarness([['a', 'r', 380, 0], ['b', 'r', 380, 100 + 96 + 24 + off]], { a: [100, null, false] });
    await h.open(); await h.arrive('a', 300);
    assert.deepEqual([asked, h.named('b').y], [['a'], 424], `off by ${off}`);
  }
});
test('first look: a card pushed at the opening gets its own picture at once, and with it makes room for the next one', async () => {
  // a covers b. Without its picture b (100 + 96) fits above c; with it (100 + 300) it covers c. d has room for all of it.
  const { h, asked } = await picturedHarness([['a', 'r', 380, 0], ['b', 'r', 380, 150], ['c', 'r', 380, 620], ['d', 'r', 380, 3000]], { a: [180, 1, true], b: [100, null, false] });
  await h.open();
  assert.deepEqual([asked, ['b', 'c', 'd'].map(name => h.named(name).y)], [['b'], [205, 620, 3000]]);
  await h.arrive('b', 420);
  assert.deepEqual(['b', 'c', 'd'].map(name => h.named(name).y), [205, 749, 3000]);
  const before = places(h);
  newLook(h.view);
  await h.open();
  assert.deepEqual([movedFrom(h, before), h.view.history.canUndo], [[], false], 'second opening');
});
test('a card that grew while zoomed out (a research ended) pushes the next card when the zoom returns to normal', async () => {
  const tall = new Set();
  const h = await openingHarness([['a', 'r', 380, 0], ['b', 'r', 380, 124]], tall);
  await h.settled();
  h.installCards();
  h.view.cardFit.settleCardHeights();
  const before = h.named('b').y;
  h.view.mapCanvas.zoomTier = 'overview';
  tall.add(h.named('a').id);
  // These cards carry no picture: only their text grew.
  h.installCards();
  h.view.mapCanvas.cardEls.forEach(c => { const q = c.querySelector; c.querySelector = sel => (sel === '.vam-card-cover' || sel === '.vam-card-summary-input' ? null : q(sel)); });
  h.view.cardFit.settleCardHeights();
  assert.equal(h.named('b').y, before, 'zoomed out nothing moves');
  h.view.mapCanvas.zoomTier = 'normal';
  h.view.cardFit.settleFirstLookAfterTier();
  for (let i = 0; i < 12; i++) { await h.settled(); await new Promise(resolve => setTimeout(resolve, 2)); }
  assert.equal(h.named('b').y >= 180, true, 'b is below the grown a after the zoom came back');
});
test('push hints measure a card at the zoom it is drawn at, not the stored zoom that is still behind while zooming', () => {
  const layout = support.load('experiences/visual-map/map-layout.ts');
  // Drawn at 100% (400 x 200 on screen for a 400 x 200 card) while the map still says 0.3.
  const card = { isConnected: true, offsetWidth: 400, getBoundingClientRect: () => ({ left: 10, top: 20, right: 410, bottom: 220, width: 400, height: 200 }), querySelectorAll: () => [] };
  const hints = layout.pushHintsFor({ viewport: { x: 0, y: 0, zoom: 0.3 }, nodes: [], canvasItems: [] }, new Map([['a', card]]), new Map());
  assert.deepEqual({ ...hints.boxOf('a') }, { dx: 0, dy: 0, w: 400, h: 200 });
});
test('push hints: a summary bracket reaches as far as its line and text are drawn, not to the dot its svg has at the origin of the map', () => {
  const layout = support.load('experiences/visual-map/map-layout.ts');
  const box = (left, top, width, height) => ({ left, top, width, height, right: left + width, bottom: top + height });
  const card = { isConnected: true, offsetWidth: 280, getBoundingClientRect: () => box(800, 2500, 280, 240), querySelectorAll: () => [] };
  const svg = { getBoundingClientRect: () => box(0, 0, 1, 1) }, line = { getBoundingClientRect: () => box(1090, 2500, 16, 240) }, text = { getBoundingClientRect: () => box(1112, 2600, 200, 30) };
  const bracket = { isConnected: true, children: [svg, text], querySelectorAll: sel => (assert.equal(sel, '.vam-summary-brace path, .vam-summary-text'), [line, text]) };
  const map = { viewport: { x: 0, y: 0, zoom: 1 }, nodes: [{ id: 'a', parentId: 'p', x: 800, y: 2500 }], canvasItems: [{ id: 's', kind: 'summary', parentId: 'p', members: ['a'], text: 'S' }] };
  const { decorations } = layout.pushHintsFor(map, new Map([['a', card]]), new Map([['s', bracket]]));
  assert.deepEqual(JSON.parse(JSON.stringify(decorations)), [{ members: ['a'], pad: { l: 0, t: 0, r: 232, b: 0 } }]);
});
test('cardsOverlapAny measures each shown card at most once and answers as it did with a measure per pair', () => {
  const layout = support.load('map-layout.ts'), graph = support.load('map-graph.ts');
  // The answer as it was computed before: both boxes measured for every pair.
  const pairwise = (nodes, ids, heightOf, widthOf, room = 0) => {
    const shown = graph.visibleNodes(nodes);
    const box = n => ({ left: n.x, right: n.x + (widthOf?.(n.id) ?? n.width ?? graph.CARD_WIDTH), top: n.y, bottom: n.y + heightOf(n.id) });
    return shown.some(n => ids.has(n.id) && shown.some(o => {
      if (o.id === n.id) return false;
      const a = box(n), b = box(o);
      return a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom + room;
    }));
  };
  let seed = 11;
  const random = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
  const seen = { true: 0, false: 0 };
  for (let run = 0; run < 600; run++) {
    const count = 1 + Math.floor(random() * 14);
    const nodes = Array.from({ length: count }, (_, i) => Object.assign(support.node(`n${random() < 0.05 ? 0 : i}`, i && random() < 0.8 ? `n${Math.floor(random() * i)}` : null),
      { x: Math.floor(random() * 4000), y: Math.floor(random() * 2500), collapsed: random() < 0.15, ...(random() < 0.3 ? { width: 200 + Math.floor(random() * 300) } : {}) }));
    const heights = new Map(nodes.map(n => [n.id, 60 + Math.floor(random() * 300)]));
    const ids = new Set(nodes.filter(() => random() < 0.4).map(n => n.id));
    const widthOf = random() < 0.5 ? id => (id === 'n1' ? 700 : undefined) : undefined, room = random() < 0.5 ? 0 : 40;
    const calls = [];
    const now = layout.cardsOverlapAny(nodes, ids, id => { calls.push(id); return heights.get(id); }, widthOf, room);
    assert.equal(now, pairwise(nodes, ids, id => heights.get(id), widthOf, room), `run ${run}`);
    assert.ok(calls.length <= nodes.length, `${calls.length} measures for ${nodes.length} cards`);
    seen[now]++;
  }
  assert.ok(seen.true > 50 && seen.false > 50, 'both answers came up often');
  let measured = 0;
  layout.cardsOverlapAny([support.node('a', null), support.node('b', null)], new Set(['gone']), () => { measured++; return 10; });
  assert.equal(measured, 0, 'nothing is measured when no card of the set is shown');
});

// ---- taking cards off the map closes the place they took ----
const spanOf = h => { const ys = h.view.map.nodes.map(n => n.y); return Math.max(...ys) - Math.min(...ys); };
test('removing a branch closes its place for one card (a key, the menu, the AI chat) and for several picked; undo puts every card back', async () => {
  const ways = {
    key: (h, id) => h.view.topicRemoval.removeToUnassigned(h.view.map.nodes.find(n => n.id === id), true),
    picked: async (h, id) => { h.view.selection.replaceMulti([id]); await h.view.topicRemoval.removeSelected(); }
  };
  for (const [way, remove] of Object.entries(ways)) {
    const h = await fixtureHarness('right');
    const before = snapshot(h), tall = spanOf(h);
    await remove(h, h.id('perf-b2')); await h.settled();
    assert.equal(h.view.map.nodes.some(n => n.id === [...before.keys()][0]), true, way);
    assert.equal(h.view.map.nodes.length, 32, way);
    assert.ok(spanOf(h) <= tall - 500, `${way}: ${spanOf(h)} after, ${tall} before`);
    assert.deepEqual((await h.saved()).nodes.map(n => [n.id, n.x, n.y]), h.view.map.nodes.map(n => [n.id, n.x, n.y]), `${way}: saved as shown`);
    await h.view.historyTravel.travel(false);
    assert.deepEqual([...snapshot(h)].sort(), [...before].sort(), `${way}: undo`);
  }
});

// B22, B68: one card taken to another parent. Before, its old branch was laid out again as a whole, and a bracket that still named the
// card was taken for a box across the whole map, which pushed everything in between tens of thousands of units away.
const heights = { offsetWidth: 280, isConnected: true, querySelectorAll: () => [] };
/** The cards and the bracket `item` as drawn on the screen, at zoom 1. */
const drawn = (h, item) => {
  const rect = (x, y, width, height) => ({ left: x, top: y, right: x + width, bottom: y + height, width, height });
  const card = n => rect(n.x, n.y, 280, 180);
  for (const n of h.view.map.nodes) { const at = card(n); h.view.mapCanvas.cardEls.set(n.id, { ...heights, getBoundingClientRect: () => at }); }
  const over = item.members.map(id => card(h.view.map.nodes.find(n => n.id === id)));
  const line = rect(Math.max(...over.map(r => r.right)) + 10, Math.min(...over.map(r => r.top)), 16, Math.max(...over.map(r => r.bottom)) - Math.min(...over.map(r => r.top)));
  h.view.mapCanvas.summaryEls.set(item.id, { isConnected: true, children: [], querySelectorAll: () => [{ getBoundingClientRect: () => line }] });
};
for (const dir of ['right', 'left', 'down']) {
  test(`B22 (${dir}): a card taken to another parent leaves the cards of its old branch where the user put them, but for the freed place`, async () => {
    const h = await fixtureHarness(dir), map = h.view.map, id = h.id;
    h.view.mapLayout.arrangeAll(map);
    // Put by hand, further out than the layout would have it, with free room around.
    const own = map.nodes.find(n => n.id === id('perf-b0-l0')), along = dir === 'down' ? 'y' : 'x', across = dir === 'down' ? 'x' : 'y';
    own[along] += dir === 'left' ? -120 : 120;
    const before = snapshot(h);
    h.view.topicMove.moveWithin(map, id('perf-b0-l3'), id('perf-b4'));
    const place = title => map.nodes.find(n => n.id === id(title));
    const old = title => before.get(id(title));
    assert.equal(place('perf-b0-l3').parentId, id('perf-b4'));
    assert.equal(place('perf-b0-l0')[along], old('perf-b0-l0')[along === 'x' ? 0 : 1], 'the place the user gave it stays');
    // The gap closes: the ones around it are nearer to each other than they were, and none lies on another.
    const i = across === 'x' ? 0 : 1;
    assert.ok(place('perf-b0-l4')[across] - place('perf-b0-l2')[across] < old('perf-b0-l4')[i] - old('perf-b0-l2')[i], 'the freed place closes');
    assert.deepEqual(overlapPairs(h), []);
  });

  test(`B68 (${dir}): a card taken out of a bracket does not push the map apart`, async () => {
    const h = await fixtureHarness(dir), map = h.view.map, id = h.id;
    const item = { id: 's1', kind: 'summary', parentId: id('perf-b2'), members: ['l1', 'l2', 'l3'].map(leaf => id(`perf-b2-${leaf}`)), text: 'S', x: 0, y: 0 };
    map.canvasItems = [item];
    h.view.mapLayout.arrangeAll(map);
    drawn(h, item);
    const before = snapshot(h);
    h.view.topicMove.moveWithin(map, id('perf-b2-l2'), id('perf-b0-l0'));
    const far = map.nodes.filter(n => n.id !== id('perf-b2-l2')).map(n => Math.hypot(n.x - before.get(n.id)[0], n.y - before.get(n.id)[1]));
    assert.ok(Math.max(...far) <= 700, `the furthest other card moved ${Math.round(Math.max(...far))}`);
    assert.deepEqual(overlapPairs(h), []);
  });

  test(`B22 (${dir}): a card put in front of another one takes that place; the cards there keep what the user arranged`, async () => {
    const h = await fixtureHarness(dir), id = h.id, along = dir === 'down' ? 'y' : 'x', across = dir === 'down' ? 'x' : 'y';
    await h.view.mapWrite.mapChange(map => {
      h.view.mapLayout.arrangeAll(map);
      for (const leaf of ['l0', 'l4']) map.nodes.find(n => n.id === id(`perf-b3-${leaf}`))[along] += dir === 'left' ? -120 : 120;
    });
    const at = title => h.view.map.nodes.find(n => n.id === id(title)), before = snapshot(h), old = title => before.get(id(title))[along === 'x' ? 0 : 1];
    // A branch with seven cards of its own, and one card: in front of the third.
    for (const who of ['perf-b0-l3', 'perf-b1']) {
      assert.equal(await h.view.topicMove.chatMoveBefore(at(who), at('perf-b3'), at('perf-b3-l2')), true);
      const row = h.view.map.nodes.filter(n => n.parentId === id('perf-b3'));
      assert.equal(row[row.findIndex(n => n.id === id('perf-b3-l2')) - 1].id, id(who));
      for (let i = 1; i < row.length; i++) assert.ok(row[i][across] > row[i - 1][across], `${who}: seen in the order they are kept`);
      for (const leaf of ['perf-b3-l0', 'perf-b3-l4']) assert.equal(at(leaf)[along], old(leaf), `${who}: the place the user gave ${leaf} stays`);
      assert.deepEqual(overlapPairs(h), []);
    }
  });

  test(`B22 (${dir}): a card put in front of a folded one, folded itself, or under a folded one lands in order and covers nothing`, async () => {
    const across = dir === 'down' ? 'x' : 'y';
    for (const [who, to, next, fold] of [['b0-l3', 'root', 'b2', 'b2'], ['b1', 'b3', 'b3-l2', 'b1'], ['b0-l3', 'b3', 'b3-l2', 'b3'], ['b1', 'b3', 'b3-l2', 'b3']]) {
      const h = await fixtureHarness(dir), id = title => h.id(`perf-${title}`), at = title => h.view.map.nodes.find(n => n.id === id(title));
      // Folded, then tidied: the others come close, and the cards inside keep places nobody sees.
      await h.view.mapWrite.mapChange(map => { h.view.mapLayout.arrangeAll(map); map.nodes.find(n => n.id === id(fold)).collapsed = true; h.view.mapLayout.arrangeAll(map); });
      await h.view.topicMove.chatMoveBefore(at(who), at(to), at(next));
      const said = `${who} in front of ${next}, ${fold} folded`;
      const row = h.view.map.nodes.filter(n => n.parentId === id(to));
      assert.equal(row[row.findIndex(n => n.id === id(next)) - 1].id, id(who), said);
      for (let i = 1; i < row.length; i++) assert.ok(row[i][across] > row[i - 1][across], `${said}: seen in the order they are kept`);
      const hidden = new Set(h.view.map.nodes.filter(n => n.collapsed).flatMap(n => [...descendants(h.view.map.nodes, n.id)].filter(d => d !== n.id)));
      const shown = h.view.map.nodes.filter(n => !hidden.has(n.id));
      const crowd = shown.flatMap((a, i) => shown.slice(0, i).filter(b => Math.abs(a.x - b.x) < 280 && Math.abs(a.y - b.y) < 180).map(b => [a.id, b.id]));
      assert.equal(crowd.length, 0, `${said}: nothing is covered`);
      // The card itself stands between its neighbours, not a screen away.
      const i = row.findIndex(n => n.id === id(who)), reach = dir === 'down' ? 280 : 180;
      if (who === 'b1' && fold === 'b1') assert.ok(row[i + 1][across] - row[i][across] <= reach + 60, `${said}: no hole after a folded card`);
    }
  });
}

test('B22: a card put in front of one that stands around a picture leaves that ring as the picture arranges it', async () => {
  const h = await fixtureHarness('right'), id = title => h.id(`perf-${title}`);
  const leaves = [0, 1, 2, 3].map(i => id(`b3-l${i}`));
  await h.view.mapWrite.mapChange(map => {
    h.view.mapLayout.arrangeAll(map);
    const root = map.nodes.find(n => n.id === id('b3'));
    map.canvasItems = [{ id: 'img', kind: 'annotated-image', path: 'a.png', x: root.x + 500, y: root.y, w: 720, h: 360, topicId: root.id,
      anchors: leaves.map((_, i) => ({ id: `p${i}`, at: { kind: 'image-2d', x: 0.2 + 0.2 * i, y: i % 2 ? 0.8 : 0.2 } })),
      relations: leaves.map((to, i) => ({ kind: 'supports', from: `p${i}`, to, ring: true })) }];
    h.view.mapLayout.arrangeAll(map);
  });
  const at = who => h.view.map.nodes.find(n => n.id === who);
  const { ringTreeIds } = support.load('map-layout-text.ts');
  for (const leaf of leaves) assert.ok(ringTreeIds(h.view.map.nodes, h.view.map.canvasItems).has(leaf), 'the picture has its ring');
  const places = () => leaves.map(leaf => `${at(leaf).x},${at(leaf).y}`).join(' ');
  await h.view.topicMove.chatMoveBefore(at(id('b0-l3')), at(id('b3')), at(leaves[1]));
  const after = places();
  await h.view.mapWrite.mapChange(map => h.view.mapLayout.arrangeBranch(map, id('b3'), new Set(leaves), undefined));
  assert.equal(after, places(), 'arranged again, the ring stays as it was');
});

test('B22: a card that AI moves into or out of a branch nobody sees (a card further up is folded) keeps real places, and the map can be read again', async () => {
  for (const dir of DIRS)
    for (const folded of [['b3'], ['root'], ['b3', 'b3-l2'], ['b0'], ['b0', 'b3']])
      for (const [who, to, next] of [['b0-l3', 'b3-l2', 'x1'], ['b1', 'b3-l2', 'x1'], ['x1', 'b0', 'b0-l2'], ['x1', 'b0', null], ['b0-l3', 'b3-l2', null]]) {
        const h = await fixtureHarness(dir), id = title => h.id(`perf-${title}`), said = `${dir}, ${folded} folded: ${who} to ${to}, before ${next}`;
        await h.view.mapWrite.mapChange(map => {
          // Two of the leaves hang one level deeper, so that a card two levels up can be the folded one.
          for (const leaf of ['b3-l3', 'b3-l4']) map.nodes.find(n => n.id === id(leaf)).parentId = id('b3-l2');
          h.view.mapLayout.arrangeAll(map);
          for (const title of folded) map.nodes.find(n => n.id === id(title)).collapsed = true;
        });
        const real = title => (title === 'x1' ? 'b3-l3' : title), at = title => h.view.map.nodes.find(n => n.id === id(real(title)));
        const before = snapshot(h);
        if (next) assert.equal(await h.view.topicMove.chatMoveBefore(at(who), at(to), at(next)), true, said);
        else await h.view.topicMove.moveTopic(at(who), at(to));
        const saved = await h.saved();
        assert.equal(saved.nodes.length, before.size, said);
        for (const n of saved.nodes) assert.ok(Number.isFinite(n.x) && Number.isFinite(n.y) && Math.abs(n.x) + Math.abs(n.y) < 40000, `${said}: ${n.id} at ${n.x}, ${n.y}`);
        assert.equal(saved.nodes.find(n => n.id === id(real(who))).parentId, id(real(to)), said);
      }
});
