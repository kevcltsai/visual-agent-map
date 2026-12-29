// 逐層看: how a tree is walked, how the whole map and the menu are laid out, and that looking at a map this way is never written.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { load, fixture, DEFAULT_SETTINGS, obsidian, withExpansionCoordinator, core } = require('./support.cjs');
const replay = require('./support-replay.cjs');
const dom = require('./support-dom.cjs');

const base = 'experiences/visual-map/levels';
const { LevelTree } = replay.load(`${base}/level-tree.ts`);
const { titleLines, wholeLayout, LEVEL_TOP, LEVEL_FOOT } = replay.load(`${base}/whole-layout.ts`);
const { farTitle } = replay.load(`${base}/level-face.ts`, { obsidian });
const { menuLayout } = replay.load(`${base}/menu-layout.ts`);
const plain = value => JSON.parse(JSON.stringify(value));
const DIRECTIONS = ['right', 'left', 'balanced', 'down', 'up', 'radial', 'timeline', 'fishbone'];

const card = (id, parentId, x, y) => ({ id, parentId, path: `${id}.md`, x, y });
/** `wide` first-level cards, each with `deep` below it. */
function cards(wide, deep) {
  const nodes = [card('root', null, 0, 0)];
  for (let i = 0; i < wide; i++) {
    nodes.push(card(`a${i}`, 'root', i % 2 ? -400 : 400, i * 100));
    for (let k = 0; k < deep; k++) nodes.push(card(`a${i}-${k}`, `a${i}`, i % 2 ? -800 : 800, i * 100 + k * 10));
  }
  return nodes;
}
function whole(nodes, direction, size = {}) {
  const tree = new LevelTree('root', nodes, [], direction), byId = new Map(nodes.map(node => [node.id, node]));
  const layout = wholeLayout({ tree, direction, width: 1460, height: 900, rootHeight: () => 120, at: id => byId.get(id), title: id => `Title ${id}`, ...size });
  return { tree, layout };
}
const covers = (a, b) => a.x < b.x + b.w - 0.5 && b.x < a.x + a.w - 0.5 && a.y < b.y + b.h - 0.5 && b.y < a.y + a.h - 0.5;

test('LevelTree: siblings in the order the map shows; a balanced map reads its right half first; a stored order counts where the place is the meaning', () => {
  const nodes = [card('root', null, 0, 0), card('l1', 'root', -400, 0), card('r2', 'root', 400, 200), card('r1', 'root', 400, 50), card('k', 'r1', 800, 0)];
  const order = direction => plain(new LevelTree('root', nodes, [], direction).kids('root'));
  assert.deepEqual(order('right'), ['l1', 'r1', 'r2']);
  assert.deepEqual(order('balanced'), ['r1', 'r2', 'l1']);
  assert.deepEqual(order('timeline'), ['l1', 'r2', 'r1']);
  const tree = new LevelTree('root', nodes, [{ id: 'txt', parentId: 'r1', x: 800, y: 90 }], 'right');
  assert.deepEqual(plain(tree.kids('r1')), ['k', 'txt'], 'a text on a card is read with its cards');
  assert.deepEqual(plain(tree.above('txt')), ['root', 'r1']);
  assert.deepEqual(plain(tree.under('root')).length, 5);
});

test('LevelTree: down goes on to what follows the parent and stops at the end; up goes to the parent', () => {
  const tree = new LevelTree('root', cards(3, 2), [], 'timeline');
  assert.equal(tree.step('a0', 1), 'a1');
  assert.equal(tree.step('a0-0', 1), 'a0-1');
  assert.equal(tree.step('a0-1', 1), 'a1', 'after the last one: the card after its parent');
  assert.equal(tree.step('a2-1', 1), null, 'the last card of the map');
  assert.equal(tree.step('a1-0', -1), 'a1');
  assert.equal(tree.step('a0', -1), null, 'the first card does not go to the topic');
  assert.equal(tree.step('root', 1), 'a0');
});

test('LevelTree: a card whose parents run in a circle is left out, and the walk ends', () => {
  const nodes = [card('root', null, 0, 0), card('a', 'root', 1, 0), card('b', 'c', 1, 0), card('c', 'b', 1, 0)];
  assert.deepEqual(plain(new LevelTree('root', nodes, [], 'right').ids()), ['root', 'a']);
});

for (const direction of DIRECTIONS)
  test(`whole map, ${direction}: every card of the first two levels is drawn, none covers another`, () => {
    for (const [wide, deep] of [[2, 1], [5, 5], [14, 2]]) {
      const { tree, layout } = whole(cards(wide, deep), direction), name = `${wide}x${deep}`;
      const boxes = [...layout.boxes];
      for (const id of ['root', ...tree.kids('root')]) assert.ok(layout.boxes.has(id), `${name}: ${id}`);
      assert.equal(boxes.length, 1 + wide + (layout.folded ? 0 : wide * deep), `${name}: the third level is all there or all put away`);
      for (const [a, one] of boxes) {
        assert.ok(one.x >= -0.5 && one.y >= -0.5 && one.x + one.w <= layout.width + 0.5 && one.y + one.h <= layout.height + 0.5, `${name}: ${a} is inside`);
        for (const [b, two] of boxes) if (a < b) assert.equal(covers(one, two), false, `${name}: ${a} covers ${b}`);
      }
      // A title is never smaller than 12 px on the screen; a map too wide for that is moved, not made smaller.
      for (const [id] of boxes) assert.ok(layout.fonts[tree.depth(id)] * layout.zoom >= 11.9, `${name}: ${id} can be read`);
    }
  });

test('whole map to the right: it fits between the name above and the buttons below; too many cards put the third level away', () => {
  const few = whole(cards(5, 5), 'right').layout;
  assert.equal(few.folded, false);
  assert.ok(few.top + few.height * few.zoom <= 900 - LEVEL_FOOT + 1 && few.top >= LEVEL_TOP - 1);
  assert.equal(whole(cards(8, 12), 'right', { height: 640 }).layout.folded, true);
  const small = whole(cards(5, 5), 'right', { width: 1140 }).layout;
  assert.ok(small.width * small.zoom <= 1140 + 1);
});

test('on a phone a long title has the lines it needs inside its card, clear of the number of its cards; a wide window is as before', () => {
  const title = () => 'Say what you want before you say how', count = () => '12 cards';
  const phone = whole(cards(5, 3), 'right', { width: 390, height: 560, title, count });
  const wide = whole(cards(5, 3), 'right', { title, count });
  assert.equal(phone.layout.countBelow, true, 'the number leaves the line of the title');
  assert.equal(wide.layout.countBelow, undefined);
  for (const id of ['a0', 'a1']) {
    const box = phone.layout.boxes.get(id), lines = titleLines(title(), phone.layout.fonts[1], box.w - 30);
    assert.ok(lines > 1 && box.h >= lines * 21, `${id}: ${lines} lines in ${box.h}`);
  }
  const boxes = ['a0', 'a1'].map(id => phone.layout.boxes.get(id));
  assert.ok(boxes[0].y + boxes[0].h <= boxes[1].y, 'no card on another');
});

test('one long title does not change the whole map: the third level stays, in the same places, and only that title is cut', () => {
  // Kevin's two maps of 2026-12-24: 35 and 37 names; the first has long ones, and showed two levels where the second showed three.
  const map = (counts, title) => {
    const nodes = [card('root', null, 0, 0)];
    counts.forEach((count, i) => {
      nodes.push(card(`a${i}`, 'root', 400, i * 100));
      for (let k = 0; k < count; k++) nodes.push(card(`a${i}-${k}`, `a${i}`, 800, i * 100 + k));
    });
    return ({ direction = 'right', ...size }) => whole(nodes, direction, { ...size, title });
  };
  const economy = [5, 6, 5, 6, 5, 5, 3], thinking = [3, 5, 5, 6, 4, 3, 4, 4, 3];
  const short = () => '人身攻擊', long = '邊際報酬遞減：加人為什麼越來越沒用', one = id => (id === 'a3-1' ? long : '人身攻擊');
  const huge = id => (id === 'a3-1' ? long.repeat(4) : '人身攻擊');
  for (const width of [1140, 1300, 1460, 1700, 2000])
    for (const height of [800, 900, 1100])
      for (const direction of ['right', 'left']) {
        const at = `${width}x${height} ${direction}`, size = { width, height, direction };
        const plainMap = map(economy, short)(size).layout;
        assert.equal(plainMap.folded, false, at);
        for (const title of [one, huge, () => long]) {
          const { layout } = map(economy, title)(size);
          assert.equal(layout.folded, false, `${at}: still three levels`);
          assert.deepEqual([...layout.boxes].map(([, box]) => Math.round(box.y)), [...plainMap.boxes].map(([, box]) => Math.round(box.y)), `${at}: the same rows`);
        }
        assert.equal(map(thinking, short)(size).layout.folded, false, at);
      }
  // On a wide screen there is room to say it whole: 17 characters of 13.5 px and the sides of the card.
  const wide = map(economy, one)({ width: 1700, height: 900 }).layout;
  assert.ok(wide.boxes.get('a3-1').w >= 17 * 13.5 + 22);
  // Too narrow for twelve characters, or too many cards for the height: only then the third level is put away, at the same width for
  // a title of 12 characters and for a longer one.
  const twelve = () => '定義：有理由地相信與行動';
  for (let width = 700; width <= 1300; width += 20) {
    const states = [twelve, one, huge, () => long].map(title => map(economy, title)({ width, height: 900 }).layout.folded);
    assert.equal(new Set(states).size, 1, `${width}: ${states}`);
    if (width === 700) assert.equal(states[0], true);
  }
  assert.equal(map(economy.map(count => count * 2), one)({ width: 1700, height: 700 }).layout.folded, true);
});

test('zoomed far out every title stays inside its card, and the topic is as large as in 「摘要全開」 with its card grown for it', () => {
  const long = '每個人的代謝速度不同，由 CYP1A2 基因決定，而且會隨年齡、懷孕和用藥改變';
  for (const direction of DIRECTIONS)
    for (const title of ['咖啡因', long, 'A2A receptor binding and sleep pressure']) {
      const { tree, layout } = whole(cards(4, 3), direction);
      for (const [id, box] of layout.boxes) {
        const depth = tree.depth(id), font = layout.fonts[depth];
        const far = farTitle(title, { box, face: layout.faces.get(id), font, more: 0, topic: !depth });
        const size = font * far.grow;
        assert.ok(far.rows * size * 1.1 <= far.height, `${direction} ${id}: ${far.rows} lines of ${size} in ${far.height}`);
        assert.ok(far.grow >= 1, `${direction} ${id}: never smaller than close by`);
        if (!depth) assert.ok(Math.abs(size - 33) < 0.01);
        else assert.equal(far.height, box.h, 'only the topic grows');
      }
    }
  // The rule that hides what a card says far out must not take the title of these cards with it.
  const css = require('node:fs').readFileSync('styles.css', 'utf8');
  assert.match(css, /is-zoom-overview \.vam-level-card:not\(\.is-measuring\) \.vam-level-title \{ visibility: visible;/);
});

test('menu beside a card being read: its level in the order of the map, the card above it beside it; thin shows the level alone', () => {
  for (const direction of DIRECTIONS) {
    const { tree } = whole(cards(5, 4), direction);
    const at = 'a1-2', menu = menuLayout({ tree, at, direction, height: 900, thin: false });
    for (const id of tree.kids('a1')) assert.ok(menu.boxes.has(id), `${direction}: ${id}`);
    assert.ok(menu.boxes.has('a1'), `${direction}: the way back`);
    const boxes = [...menu.boxes];
    for (const [a, one] of boxes) for (const [b, two] of boxes) if (a < b) assert.equal(covers(one, two), false, `${direction}: ${a} covers ${b}`);
    assert.ok(boxes.every(([, box]) => box.x + box.w <= menu.end + 0.5), `${direction}: nothing under the text`);
    const same = menuLayout({ tree, at: 'a1-3', direction, height: 900, thin: false });
    assert.deepEqual(plain([...same.boxes]), plain(boxes), `${direction}: the menu stands still while a level is read`);
    const thin = menuLayout({ tree, at, direction, height: 900, thin: true });
    assert.ok(thin.end < menu.end && !thin.boxes.has('a1'), `${direction}: thin`);
  }
});

const MAP = 'Agent Workspace/Topics/map-v/Map.md';
/** A real view over a fake vault; its canvas has no size, so nothing is drawn. */
async function harness({ mapView, more = [], notices = [] } = {}) {
  const { repo, app, contents } = fixture('en', { linkIndex: true });
  const settings = { ...DEFAULT_SETTINGS, language: 'en', ...(mapView ? { mapView } : {}) };
  repo.settings = settings;
  const map = { id: 'map-v', title: 'Levels', version: 1, nodes: [], viewport: { x: 11, y: 22, zoom: 0.8 } };
  await repo.ensureTopicFolders('Agent Workspace/Topics/map-v');
  for (const [title, x] of [['Root', 0], ['A', 400], ['B', 400], ...more]) {
    const node = await repo.createNote(title, 'gpt-6-luna', map, MAP, 'workspace');
    Object.assign(node, { parentId: map.nodes[0]?.id ?? null, x, y: map.nodes.length * 200 });
    map.nodes.push(node);
  }
  await app.vault.create(MAP, core.serializeMap(map));
  await repo.rebuildDerivedData();
  const { VisualAgentMapView } = load('main.ts', { obsidian: { ...obsidian, Modal: dom.makeModal(), Notice: dom.makeNotice(notices) } }, { createFragment: dom.createFragment });
  const plugin = withExpansionCoordinator({
    repo, settings, running: new Set(), logs: { appendLog() {} }, rebuildDerivedData: () => repo.rebuildDerivedData(), expansionBatches: new Map(), releaseOutline() {}, setOutlineActive() {}, detailsShown: () => false, saveSettings: async () => {}
  });
  const view = new VisualAgentMapView({ app }, plugin);
  view.path = MAP; view.map = await repo.readMap(MAP); view.contentEl = dom.element('div'); view.edgeLayer.zonesEl = dom.element('g'); view.render = () => {};
  view.mapWrite.hydrate = async () => { view.notes = new Map(await Promise.all(view.map.nodes.map(async n => [n.id, await repo.readNote(n.path)]))); };
  await view.mapWrite.hydrate();
  const id = title => view.map.nodes.find(n => view.notes.get(n.id)?.title === title).id;
  /** These cards have a text of their own. */
  const text = (...titles) => titles.forEach(title => Object.assign(view.notes.get(id(title)), { detail: `What ${title} says at length.` }));
  return { view, repo, contents, settings, notices, id, text };
}

test('逐層看 is what a map opens with; 「摘要全開」 chosen last stays', async () => {
  const h = await harness();
  h.view.levels.settle();
  assert.equal(h.view.levels.holds(h.id('A')), true);
  const all = await harness({ mapView: 'all' });
  all.view.levels.settle();
  assert.equal(all.view.levels.holds(all.id('A')), false);
});

// ---- Pictures with cards around them ----
/** `ids` hang on a picture as an older map has it: a ring of cards, no topic made for the picture. */
const ringed = (view, ids) => {
  view.map.canvasItems = [{
    id: 'pic', kind: 'annotated-image', path: 'pic.png', x: 0, y: -900, w: 720, h: 480,
    anchors: ids.map((_, i) => ({ id: `at${i}`, at: { kind: 'image-2d', x: 0.1 + 0.1 * i, y: 0.5 } })),
    relations: ids.map((id, i) => ({ kind: 'related', from: `at${i}`, to: id, ring: true }))
  }];
};
const ringMap = async (cards, below) => {
  const h = await harness({ more: [...cards, ...below].map(name => [name, 400]) }), { view, id } = h;
  for (const name of cards) view.map.nodes.find(node => node.id === id(name)).parentId = null;
  below.forEach((name, i) => { view.map.nodes.find(node => node.id === id(name)).parentId = id(cards[i % cards.length]); });
  ringed(view, cards.map(id));
  return h;
};

test('cards around a picture without a topic of its own are no trees: no area, no name, no tabs, and 閱讀 leaves them in place', async () => {
  const { view, id } = await ringMap(['P1', 'P2', 'P3'], ['K1', 'K2', 'K3']);
  assert.deepEqual(plain(view.edgeLayer.zoneTreesNow().map(tree => tree.rootId)), [id('Root')], 'the knowledge tree beside it keeps its area');
  view.levels.settle();
  assert.deepEqual(['A', 'P1', 'K1', 'P3', 'K3'].map(name => view.levels.holds(id(name))), [true, false, false, false, false]);
  // Alone on a map there is nothing to read level by level: the map shows as it is, as it does with a topic for the picture.
  view.map.nodes = view.map.nodes.filter(node => !['Root', 'A', 'B'].some(name => id(name) === node.id));
  view.levels.settle();
  assert.equal(view.levels.holds(id('P1')), false);
  // One the user gave a tab of its own keeps the area, the only place where its tabs are chosen.
  view.map.plainTabs = { [id('P2')]: [{ id: 'easy', name: 'Easy', instruction: 'Short sentences.' }] };
  assert.deepEqual(plain(view.edgeLayer.zoneTreesNow().map(tree => tree.rootId)), [id('P2')]);
});

test('a picture whose cards have nothing below them is not read as a list of loose topics', async () => {
  const { view, id } = await ringMap(['P1', 'P2', 'P3', 'P4', 'P5'], []);
  view.map.nodes = view.map.nodes.filter(node => !['Root', 'A', 'B'].some(name => id(name) === node.id));
  view.levels.settle();
  assert.equal(view.levels.holds(id('P1')), false);
});

test('閱讀 keeps the lines from a picture: to a card that stays where it was, and to one it shows, which the line then meets there', async () => {
  const { view, id } = await ringMap(['P1', 'P2'], ['K1', 'K2', 'Deep']), { levels, mapCanvas, relationLines: lines } = view;
  view.map.nodes.find(node => node.id === id('Deep')).parentId = id('A');
  const edges = mapCanvas.edgesEl = dom.element('g');
  mapCanvas.stageEl = dom.element('div');
  const line = (key, from, to, anchor) => {
    const path = dom.element('path');
    path.setAttribute = (name, value) => { path[name] = value; };
    edges.appendChild(path);
    lines.relationEls.set(key, path);
    lines.relationData.set(key, { from, to, kind: 'related' });
    if (anchor) lines.anchorLinks.set(key, { imageId: 'pic', anchorId: from, topicId: to, point: { x: 10, y: 20 }, fromAnchor: true });
    return path;
  };
  const ring = line('ring', 'at0', id('P1'), true), hand = line('hand', 'at1', id('A'), true), between = line('between', id('P1'), id('K2')), read = line('read', id('A'), id('P1'));
  const deep = line('deep', 'at1', id('Deep'), true);
  const none = { spineEls: new Map(), refs: { refCardEls: new Map(), refConnectorEls: new Map() } };
  const hidden = () => [ring, hand, between, read].map(path => path.classList.contains('is-in-levels'));
  levels.settle();
  const shown = levels.trees.get(id('Root'));
  shown.at = { x: 5000, y: 700 };
  shown.layout = { boxes: new Map([[id('Root'), { x: 0, y: 0, w: 80, h: 60 }], [id('A'), { x: 100, y: 40, w: 300, h: 60 }]]) };
  levels.afterLines(none);
  assert.deepEqual(hidden(), [false, false, false, true], 'only a line between two cards that ends on a card shown elsewhere steps back');
  const ends = hand.d.match(/-?[\d.]+/g).map(Number);
  assert.deepEqual([ends.at(-2), ends.at(-1) > 740 && ends.at(-1) < 800], [5100, true], 'to the edge of the card where it is read');
  assert.equal(deep.d, hand.d, 'a card that is only named in the group of another: to that one');
  levels.at = id('A');
  levels.afterLines(none);
  assert.deepEqual(hidden(), [false, true, false, true], 'a card open for reading covers the map: no line to a card that is not there');
});

test('picking several cards stays in 逐層看: the open card stays open and selected, a press ticks, and when it ends reading goes on', async () => {
  const h = await harness({ more: [['C', 400]] }), { levels, selection } = h.view, press = (id, keys = {}) => levels.press(keys, id, () => levels.open(id));
  h.text('A', 'B', 'C');
  h.view.selectionState.applySelectionChange = () => {};
  levels.host.keysAreLoose = () => false;
  const paint = () => { levels.settle(); levels.endPicking(); };
  paint();
  selection.click(h.id('A'));
  levels.at = h.id('A');
  press(h.id('B'), { metaKey: true });
  assert.deepEqual([...selection.state.multiSelected], [h.id('B')], 'the open card is read, not picked');
  press(h.id('A'), { metaKey: true });
  paint();
  assert.equal(levels.holds(h.id('A')), true, 'the map does not change to 「摘要全開」');
  assert.equal(levels.readingId, h.id('A'));
  assert.deepEqual([selection.state.multiSelectMode, selection.state.selected], [true, h.id('A')]);
  assert.deepEqual([...selection.state.multiSelected], [h.id('B'), h.id('A')]);
  press(h.id('C'));
  assert.equal(selection.state.multiSelected.has(h.id('C')), true, 'while picking a press without a key ticks too');
  assert.equal(levels.readingId, h.id('A'));
  levels.open(h.id('B'));
  assert.deepEqual([selection.state.multiSelected.size, selection.state.selected], [3, h.id('B')], 'opening another card keeps the ticks');
  selection.exitMultiSelect('backgroundRun');
  paint();
  assert.deepEqual([levels.readingId, selection.state.selected], [h.id('B'), h.id('B')], 'a research has started');
  selection.toggleMultiSelect();
  press(h.id('C'));
  paint();
  let read = null;
  levels.host.select = node => { read = node.id; };
  selection.escape();
  paint();
  assert.deepEqual([levels.readingId, read], [h.id('B'), h.id('B')], 'cancelled: the open card is selected again');
});

test('the ticked cards were removed: picking ends, so the next press opens a card; the AI pointing at cards ticks none', async () => {
  const h = await harness(), { levels, selection } = h.view;
  levels.settle();
  selection.marquee([h.id('A'), h.id('B')], 'enter', { canMultiSelect: true });
  levels.settle();
  assert.equal(selection.state.multiSelectMode, true);
  levels.ticked = 2;
  selection.afterRemove();
  levels.settle();
  assert.equal(selection.state.multiSelectMode, false);
  selection.chatSelect([h.id('A')]);
  assert.equal(levels.host.picks().ids.size, 0);
});

test('a frame or bracket being named shows the map itself, and 逐層看 comes back when it is done', async () => {
  const h = await harness(), { levels, summaries } = h.view;
  levels.settle();
  summaries.pendingSummary = { id: 'sum-1', members: [h.id('A')] };
  levels.settle();
  assert.equal(levels.holds(h.id('A')), false);
  summaries.pendingSummary = null;
  levels.settle();
  assert.equal(levels.holds(h.id('A')), true);
});

test('cards folded on the map itself: a frame or a bracket on them is refused with the reason, and the view stays', async () => {
  const h = await harness({ more: [['C', 400]] }), { levels, summaries, selection, chatMapLinks } = h.view;
  levels.settle();
  h.view.mapCanvas.cardEls = new Map([[h.id('Root'), dom.element('div')]]);
  h.view.mapCanvas.announcer = dom.element('div');
  selection.marquee([h.id('A'), h.id('B')], 'enter', { canMultiSelect: true });
  chatMapLinks.openAddBoundary();
  await dom.tick();
  assert.equal(h.view.map.canvasItems?.length ?? 0, 0, 'no frame is written');
  summaries.foldedAway([h.id('Root'), h.id('A')]) && assert.fail('one card that shows is enough');
  summaries.summaryEntryCheck = ids => ({ ok: true, parentId: h.id('Root'), members: ids });
  summaries.addSummaryOver([h.id('A')]);
  assert.equal(summaries.drawing, false);
  assert.deepEqual(h.notices.map(text => /folded/.test(text)), [true, true]);
  levels.settle();
  assert.equal(levels.showing, true);
});

test('a frame that cannot be drawn, or is gone, does not keep the map waiting for its name', async () => {
  const h = await harness(), { levels, summaries } = h.view;
  levels.settle();
  h.view.map.canvasItems = [{ id: 'f1', kind: 'boundary', members: [h.id('A')] }];
  summaries.editBoundaryLabel('f1');
  assert.equal(summaries.drawing, false, 'no field was drawn');
  summaries.labelEdit = { id: 'f1', draft: '' };
  levels.settle();
  assert.equal(levels.showing, false);
  h.view.map.canvasItems = [];
  levels.settle();
  assert.equal(levels.showing, true, 'the frame was removed or another map was opened');
});

test('a tick that draws the map anew keeps the keyboard on that card, so Esc is heard; one in a field is left alone', async () => {
  const h = await harness(), { levels } = h.view, focused = [];
  levels.settle();
  levels.host.pick = () => { levels.faces = new Map([[h.id('A'), { focus: () => focused.push('A') }]]); };
  for (const loose of [true, false]) {
    levels.host.keysAreLoose = () => loose;
    levels.press({ metaKey: true }, h.id('A'), () => assert.fail('it opened'));
  }
  assert.deepEqual(focused, ['A']);
});

test('逐層看 comes back after a name was typed on the map only when no button is down and no small window is open', async () => {
  const h = await harness(), { levels, mapCanvas } = h.view;
  let popover = null, renders = 0, held = true;
  mapCanvas.viewportEl = Object.assign(dom.element('div'), { isConnected: true, ownerDocument: { querySelector: () => popover } });
  Object.defineProperty(mapCanvas, 'pointerHeld', { get: () => held });
  h.view.render = () => { renders += 1; };
  const wait = () => new Promise(resolve => setTimeout(resolve, 300));
  h.view.summaries.pendingSummary = { id: 'sum-1', members: [h.id('A')] };
  levels.settle();
  h.view.summaries.pendingSummary = null;
  levels.map = h.view.map;
  levels.comesBack();
  await wait();
  assert.equal(renders, 0, 'a drag goes on');
  held = false; popover = {};
  await wait();
  assert.equal(renders, 0, 'the colours stay open');
  popover = null;
  await wait();
  assert.equal(renders, 1);
});

test('one card ticked with a key and taken off again by the mode button: picking starts empty and stays on', async () => {
  const h = await harness(), { levels, selection } = h.view;
  h.view.selectionState.applySelectionChange = () => levels.paintPicks();
  levels.host.keysAreLoose = () => false;
  levels.settle();
  levels.press({ metaKey: true }, h.id('A'), () => assert.fail('it opened'));
  selection.toggleMultiSelect();
  levels.paintPicks();
  levels.settle();
  assert.equal(selection.state.multiSelectMode, true);
  assert.equal(levels.escape(), false, 'Esc belongs to the picking');
});

test('a map with two trees opens before its trees have a size', async () => {
  const h = await harness(), { levels } = h.view;
  const second = h.view.map.nodes.find(n => n.id === h.id('B'));
  second.parentId = null;
  h.view.map.nodes.push({ ...second, id: 'b1', parentId: second.id, x: second.x + 400 });
  levels.settle();
  assert.equal(levels.trees.size, 2);
  assert.ok([...levels.trees.values()].every(tree => !tree.layout));
  assert.ok(levels.trees.has(levels.nearest()));
});

test('a card open already: the map centring it again keeps the list or the sentence that shows; a click starts it afresh', async () => {
  const h = await harness(), { levels } = h.view;
  h.text('A');
  levels.settle();
  levels.open(h.id('A'));
  levels.passage = { quote: 'One sentence.', seen: true };
  levels.show = 'related';
  assert.equal(levels.open(h.id('A'), false), true);
  assert.equal(levels.show, 'related');
  assert.ok(levels.passage);
  const left = levels.place();
  levels.open(h.id('A'));
  assert.equal(levels.show, 'text');
  assert.equal(levels.passage, null);
  levels.restore(left);
  assert.equal(levels.show, 'related', 'back from a related card: its list is open again');
});

test('the camera of 逐層看 is never written: an edit while it shows keeps the map\'s own one, on disk and in Undo', async () => {
  const h = await harness(), own = { x: 11, y: 22, zoom: 0.8 };
  h.view.levels.settle();
  h.view.levels.kept = { ...own }; // what paint() keeps once the camera of the map is known
  h.view.map.viewport = { x: 500, y: 600, zoom: 1.5 };
  const before = h.contents.get(MAP);
  await h.view.mapWrite.mapChange(map => { map.nodes.find(n => n.id === h.id('A')).collapsed = true; });
  const saved = await h.repo.readMap(MAP);
  assert.equal(saved.nodes.some(n => n.collapsed), true, 'the edit is saved');
  assert.deepEqual(plain(saved.viewport), own);
  assert.notEqual(h.contents.get(MAP), before);
  await h.view.historyTravel.travel(false);
  assert.deepEqual(plain((await h.repo.readMap(MAP)).viewport), own);
  // Leaving the view gives the map its camera back.
  h.settings.mapView = 'all';
  h.view.levels.settle();
  assert.deepEqual(plain(h.view.map.viewport), own);
});

test('a map with several trees opens: the switch asks for the nearest tree before any tree has its layout', async () => {
  const h = await harness({ more: [['C', 800]] }), node = title => h.view.map.nodes.find(n => n.id === h.id(title));
  node('B').parentId = null;
  node('C').parentId = h.id('B');
  h.view.levels.settle();
  assert.deepEqual([...h.view.levels.trees.values()].map(tree => Boolean(tree.layout)), [false, false]);
  assert.ok([h.id('Root'), h.id('B')].includes(h.view.levels.nearest()));
});

test('a card open for reading: the conclusion right under the title, then why it failed with 「再研究」 and 「回報這個問題」, then why it is marked, in one line', () => {
  const { drawReadingPage } = replay.loadLevels(`${base}/reading-page.ts`, { obsidian });
  const root = dom.element('div'), again = [], reported = [];
  const marked = { id: 'a', title: 'A', line: 'So it is.', points: '', body: '', why: 'A card below changed\nNext: Integrate', kind: '', tag: { text: 'Affected', look: 'vam-change-tag is-affected' }, change: 'affected', status: 'error', failed: 'The network was cut off.', below: [], note: undefined, color: undefined, text: false };
  drawReadingPage(root, { card: marked, path: [], kids: [], suggested: [], show: 'text' }, { naming: () => false, marks() {}, tools() {}, more() {}, markdown() {}, relatedBack() {}, again: id => again.push(id), report: id => () => reported.push(id) });
  const page = root.children[0], rows = page.children.map(child => child.cls ?? child.className);
  assert.deepEqual(plain(rows).slice(1, 5), ['vam-read-head', 'vam-read-line', 'vam-read-failed', 'vam-read-why']);
  assert.match(dom.texts(page.children[1]).join('|'), /Affected/);
  assert.equal(dom.texts(page.children[4]).join(''), 'A card below changed. Next: Integrate');
  const [retry, report] = page.querySelector('.vam-read-failed').querySelectorAll('button');
  retry.click(); report.click();
  assert.deepEqual([again, reported], [['a'], ['a']]);
});

test('the switch of an open card has 「建議卡片」 only while there are some; pressed, each can be added or dismissed, or all', () => {
  const { drawReadingPage, SuggestedInView } = replay.loadSource(`import './${base}/level-cards.ts'; export { drawReadingPage } from './${base}/reading-page.ts'; export { SuggestedInView } from './experiences/visual-map/suggested-cards/in-view.ts';`, { obsidian });
  const card = { id: 'a', title: 'A', line: 'So it is.', points: '', body: '', why: '', kind: '', tag: null, below: [], bullets: [], text: false };
  const said = [], quiet = { naming: () => false, marks() {}, tools() {}, more() {}, markdown() {}, relatedBack() {}, show: what => said.push(what), suggestedList: (into, titles) => SuggestedInView.prototype.draw.call(offers, into, 'a', titles) };
  const offers = { open: () => said.push('whole'), cards: { add: ([{ titles }]) => said.push(['add', ...titles]), dismiss: ([{ titles }]) => said.push(['drop', ...titles]) } };
  const page = (suggested, show) => { const root = dom.element('div'); drawReadingPage(root, { card, path: [], kids: [], show, suggested, related: true }, quiet); return root; };
  const buttons = root => dom.findAll(root, el => el.tag === 'button');
  assert.equal(buttons(page([], 'text')).length, 3, 'back to the whole map, the text and the related cards');
  const list = buttons(page(['One', 'Two'], 'suggested')).slice(4);
  for (const button of list) button.click();
  assert.deepEqual(plain(said), [['add', 'One'], ['drop', 'One'], ['add', 'Two'], ['drop', 'Two'], ['add', 'One', 'Two'], ['drop', 'One', 'Two'], 'whole']);
});

test('查不到來源: a press on the tag, on the map or in 逐層看, says why, researches again or puts the tag away; a new text brings it back', () => {
  const menus = [];
  class Menu {
    constructor() { this.rows = []; menus.push(this); }
    addItem(fill) { const row = { setTitle(text) { this.title = text; return this; }, setIcon() { return this; }, setIsLabel() { return this; }, onClick(run) { this.run = run; return this; } }; fill(row); this.rows.push(row); return this; }
    showAtPosition(at) { this.at = at; }
  }
  const run = replay.loadSource(`
    export { CardMarks, pressTag } from './experiences/visual-map/card-marks.ts';
    export { drawTag } from './experiences/visual-map/levels/level-face.ts';
    export { unsourcedHash } from './core/research-unsourced.ts';`, { obsidian: { ...obsidian, Menu } });
  const said = { summary: 'Most break even in year one.', detail: 'Most break even in year one.' };
  const marked = text => ({ ...text, researchUnsourced: [{ count: 3, hash: run.unsourcedHash(text) }] });
  const notes = new Map([['a', marked(said)]]), again = [], plugin = { settings: { ...DEFAULT_SETTINGS }, saveSettings: async () => {} };
  const el = dom.element('div'), tag = () => dom.find(el, item => item.cls?.includes('is-unsourced'));
  const marks = new run.CardMarks({ session: () => ({ map: null, notes }), plugin: () => plugin, cardContext: () => ({}), mapCanvas: () => ({ cardEls: new Map([['a', el]]) }), treeProof: () => ({ tagOf: () => undefined }), view: () => ({ cardRuns: { tabState: () => undefined }, render() { marks.paintTreeTag(el, 'a'); }, researchStatus: { }, researchBar: { chooseAgain: ids => again.push(...ids) }, edgeLayer: { shownChanges: () => ({ changed: new Set(), affected: new Set() }) }, treeAlignment: { treeChanges: () => ({ changed: new Set(), affected: new Set() }), changeHint: () => '' } }) });
  // The fake page knows no `:scope >`.
  el.querySelector = selector => dom.find(el, item => item.cls?.split(' ').includes(selector.split('.').pop()));
  marks.paintTreeTag(el, 'a');
  tag().getBoundingClientRect = () => ({ left: 5, bottom: 9 });
  tag().click();
  assert.deepEqual(plain(menus[0].at), { x: 5, y: 9 });
  assert.equal(menus[0].rows.length, 3);
  menus[0].rows[1].run();
  assert.deepEqual(again, ['a']);
  // 逐層看 draws the tag again: it opens the same menu, at its own place.
  const level = dom.element('div');
  run.drawTag(level, { tag: { text: 'No source found', look: 'vam-proof-tag is-unsourced', press: run.pressTag(tag()) } });
  const copy = dom.find(level, item => item.tag === 'button');
  copy.getBoundingClientRect = () => ({ left: 70, bottom: 80 });
  copy.click();
  assert.deepEqual(plain(menus[1].at), { x: 70, y: 80 });
  menus[1].rows[2].run();
  assert.equal(tag(), undefined, 'put away');
  // The card's menu still says why 可信度 is low, and shows the tag again.
  const list = new Menu();
  marks.addPutAwayTag(list, 'a');
  assert.match(list.rows[0].title, /3/);
  list.rows[0].run();
  assert.ok(tag(), 'back');
  const none = new Menu();
  marks.addPutAwayTag(none, 'a');
  assert.equal(none.rows.length, 0, 'no row while the tag shows');
  tag().getBoundingClientRect = () => ({ left: 5, bottom: 9 });
  tag().click();
  menus.at(-1).rows[2].run();
  notes.set('a', marked({ summary: 'Another text.', detail: 'Another text.' }));
  marks.paintTreeTag(el, 'a');
  assert.ok(tag(), 'a new text is marked again');
});

test('in the reading screen with tabs a card read before opens on the tab it was left on; one not read yet starts with the cards below', async () => {
  const h = await harness({ more: [['C', 800]] }), { levels } = h.view, node = title => h.view.map.nodes.find(n => n.id === h.id(title));
  node('C').parentId = h.id('B');
  h.settings.readingLook = 'tabs';
  levels.settle();
  levels.open(h.id('B'));
  assert.equal(levels.show, 'kids');
  levels.show = 'text';
  levels.open(h.id('C'));
  assert.equal(levels.back(), true);
  assert.equal(levels.show, 'text', 'back where it was left');
  levels.show = 'related';
  levels.beside = 'kids';
  levels.open(h.id('A'));
  levels.open(h.id('B'));
  assert.equal(levels.show, 'kids', 'the list of related cards is not opened again by itself');
});

// ---- A group, and the text of one card (reading-way.ts) ------------------------------------------------------------------------------

/** Root over A, B and D; B over C and E; C over F. B, C, D and F have a text. */
async function groups() {
  const h = await harness({ more: [['C', 800], ['D', 400], ['E', 800], ['F', 1200]] }), { levels } = h.view, selected = [];
  const under = (title, parent) => { h.view.map.nodes.find(n => n.id === h.id(title)).parentId = h.id(parent); };
  under('C', 'B'); under('E', 'B'); under('F', 'C');
  h.text('B', 'C', 'D', 'F');
  levels.host.select = node => selected.push(node.id);
  levels.settle();
  const names = ids => [...ids].map(id => h.view.notes.get(id).title);
  const shown = () => ({ at: levels.at && names([levels.at])[0], text: levels.readsText, here: levels.here && names([levels.here])[0], unfolded: names(levels.way.unfolded), asked: names(levels.way.asked) });
  const tree = levels.trees.get(h.id('Root')).tree;
  return { ...h, levels, selected, shown, tree, press: title => levels.pressed(tree, h.id(title)), open: (title, how) => levels.open(h.id(title), true, how) };
}
test('a press on the whole map opens the group a card stands in, unfolded down to it; never a text', async () => {
  for (const [title, at, unfolded] of [['Root', 'Root', []], ['B', 'B', []], ['D', 'Root', []], ['E', 'B', []], ['C', 'B', ['C']], ['F', 'B', ['C']], ['A', 'Root', []]]) {
    const h = await groups();
    h.open(title, { group: true });
    assert.deepEqual(h.shown(), { at, text: false, here: title, unfolded, asked: [] }, title);
    assert.deepEqual(h.selected, [h.id(title)], 'the chat is about the card pressed');
  }
});
test('back from a text always shows its card: a search that found it while another group was open, and the first text further down', async () => {
  const h = await groups();
  h.open('Root', { group: true });
  h.open('F');
  h.levels.back();
  assert.deepEqual([h.shown().at, h.shown().unfolded], ['B', ['C']], 'found by a search: its own group');
  h.levels.way.clear();
  h.open('Root', { group: true });
  h.open('F', { text: true });
  h.levels.back();
  assert.deepEqual([h.shown().at, h.shown().here, h.shown().unfolded], ['Root', 'F', ['B', 'C']], 'read from there: that page, unfolded down to it');
});
test('the second half of a double-click selects no word on the page it opened; a later one does', () => {
  const { ignoresSecondPress } = replay.load(`${base}/reading-page.ts`, { obsidian });
  let press, opened = true;
  ignoresSecondPress({ addEventListener: (type, run) => { assert.equal(type, 'mousedown'); press = run; } }, () => opened);
  const held = detail => { let stopped = false; press({ detail, preventDefault: () => { stopped = true; } }); return stopped; };
  assert.deepEqual([held(1), held(2)], [false, true]);
  opened = false;
  assert.equal(held(2), false);
});
test('a text ends with the way back, also when the card has cards below: only its group says where reading goes on', async () => {
  const { levels, tree, open, id } = await groups();
  open('B', { group: true });
  assert.ok(levels.nextOf(tree, id('B')).length, 'the group leads on');
  open('B', { text: true });
  assert.equal(levels.readsText, true);
  assert.deepEqual([...levels.nextOf(tree, id('B'))], []);
});
test('from elsewhere (search, a link, a related card) a text opens; a card without one says so where it stands', async () => {
  const h = await groups();
  h.open('F');
  assert.deepEqual([h.shown().at, h.shown().text], ['F', true]);
  h.levels.back();
  assert.deepEqual(h.shown(), { at: 'B', text: false, here: 'F', unfolded: ['C'], asked: [] }, 'back to its group, unfolded down to it');
  h.open('E');
  assert.deepEqual(h.shown(), { at: 'B', text: false, here: 'E', unfolded: ['C'], asked: ['E'] });
  h.open('B');
  assert.equal(h.shown().text, false, 'with cards below the group comes first');
  h.levels.land(h.id('B'), 'at length');
  assert.deepEqual([h.shown().at, h.shown().text, h.levels.passage.quote], ['B', true, 'at length'], 'one sentence of it: its text');
  h.levels.land(h.id('F'), 'at length');
  assert.deepEqual([h.shown().at, h.shown().text], ['F', true], 'also when its group is what was open');
});
test('a press in a group unfolds, opens a text, or says that there is none; back leads to that group as it was', async () => {
  const h = await groups();
  h.open('Root', { group: true });
  h.press('B');
  h.press('C');
  assert.deepEqual(h.shown(), { at: 'Root', text: false, here: 'C', unfolded: ['B', 'C'], asked: [] }, 'nobody leaves the page');
  h.press('E');
  assert.deepEqual(h.shown().asked, ['E']);
  h.press('E');
  assert.deepEqual(h.shown().asked, []);
  h.press('F');
  assert.deepEqual([h.shown().at, h.shown().text], ['F', true]);
  h.levels.back();
  assert.deepEqual(h.shown(), { at: 'Root', text: false, here: 'F', unfolded: ['B', 'C'], asked: [] }, 'the group it was opened from, not the nearest one');
  h.open('C', { text: true });
  assert.deepEqual([h.shown().at, h.shown().text], ['C', true], '「讀內文」 of a card with cards below');
  h.levels.back();
  assert.deepEqual([h.shown().at, h.shown().here], ['Root', 'C']);
  h.press('C');
  assert.deepEqual(h.shown().unfolded, ['B'], 'pressed again it folds');
  h.levels.back();
  assert.deepEqual([h.levels.at, h.levels.was], [null, h.id('C')], 'then the whole map, at the card read last');
});
// Obsidian stood still for good after a press on a point of a card without a text (2026-12-29): the page of its group sent it to the text,
// which opened that page again. `draw` and `toPart` do here what the drawing does (reading-flow.ts), for every way to a part of a text.
test('a part of a text is looked for once: no card opens itself again and again, whatever it has and wherever it is pressed', async () => {
  for (const key of ['Root', 'B', 'C', 'D', 'E', 'F'])
    for (const [way, how, before] of [['on the whole map', {}], ['in its group', { text: true }, 'Root'], ['from the list of a text', { text: true }, 'D']]) {
      const h = await groups(), { levels } = h, open = levels.open.bind(levels);
      let opened = 0, scrolled = 0;
      levels.open = (...args) => (opened < 20 ? (opened++, open(...args)) : false);
      levels.draw = () => {
        levels.page = { querySelectorAll: () => [] };
        const alone = levels.readsText && levels.show === 'text', at = levels.at;
        const toPart = part => (alone ? scrolled++ : levels.open(at, true, { text: true, part }));
        levels.arriving.from = undefined;
        levels.arrive({ root: {}, toPart }, []);
      };
      if (before) h.open(before, { text: before === 'D', group: before !== 'D' });
      if (before === 'D') Object.assign(levels, { show: 'related', beside: 'text' });
      opened = 0;
      h.open(key, { ...how, part: 'a point' });
      for (let i = 0; i < 100; i++) await Promise.resolve();
      const text = ['B', 'C', 'D', 'F'].includes(key) && levels.readsText;
      assert.deepEqual([opened, scrolled], [1, text ? 1 : 0], `${key}, ${way}`);
    }
});
test('a link in a text leads back to that text, also from the group of a card without one', async () => {
  const h = await groups();
  h.open('D');
  h.open('F', { link: h.id('D') });
  assert.equal(h.levels.linkTo(h.id('F')).from, h.id('D'));
  h.levels.back();
  assert.deepEqual([h.shown().at, h.shown().text], ['D', true]);
  h.open('E', { link: h.id('D') });
  assert.deepEqual([h.shown().at, h.shown().here], ['B', 'E']);
  h.open('B', { text: true });
  assert.equal(h.levels.linkTo(h.id('B')), null, 'another page of the same card is not where the link led');
  h.levels.back();
  h.levels.back();
  assert.deepEqual([h.shown().at, h.shown().text], ['D', true]);
});
test('the lists of a text belong to it: from there back leads to where the text was opened', async () => {
  const h = await groups();
  h.open('Root', { group: true });
  h.open('D', { text: true });
  h.levels.show = 'related';
  h.levels.beside = 'text';
  assert.equal(h.levels.readsText, true);
  h.open('D', { text: true, part: '' });
  h.levels.back();
  assert.deepEqual([h.shown().at, h.shown().here], ['Root', 'D']);
  h.levels.show = 'related';
  h.levels.beside = 'kids';
  assert.equal(h.levels.readsText, false, 'the list of a group');
});
test('from a jump to another map one comes back to the same page, with its group unfolded', async () => {
  const h = await groups();
  h.open('B', { group: true });
  h.open('C', { text: true });
  h.levels.show = 'related';
  h.levels.beside = 'text';
  const left = h.levels.place();
  h.levels.back();
  h.open('C');
  assert.equal(h.shown().at, 'B', 'opened anew it is a group');
  h.levels.restore(left);
  assert.deepEqual([h.shown().at, h.shown().text, h.levels.show], ['C', true, 'related']);
});
test('the map search may ask for the same card again: the page stays, also when the card stands in a group', async () => {
  const h = await groups();
  h.open('E', { group: true });
  h.press('C');
  h.open('E', { group: true });
  h.levels.open(h.id('E'), false);
  assert.deepEqual(h.shown().asked, [], 'nothing was asked anew');
});
test('a card being named: a new one has a page of its own, one that says something is named where it stands', async () => {
  const h = await groups(), { levels } = h;
  h.view.notes.get(h.id('E')).summary = h.view.notes.get(h.id('E')).preview = '';
  h.open('Root', { group: true });
  levels.showNaming(h.id('E'));
  assert.deepEqual([h.shown().at, h.shown().text], ['E', true]);
  h.open('Root', { group: true });
  levels.showNaming(h.id('D'));
  assert.deepEqual([h.shown().at, h.shown().here], ['Root', 'D']);
  levels.showNaming(h.id('F'));
  assert.deepEqual([h.shown().at, h.shown().unfolded], ['B', ['C']], 'not in sight: its group opens');
});
test('what a page showed may go: the group with the card is what is left', async () => {
  const h = await groups(), { levels } = h;
  h.open('C', { text: true });
  h.view.notes.get(h.id('C')).detail = '';
  levels.fit();
  assert.deepEqual(h.shown(), { at: 'B', text: false, here: 'C', unfolded: ['C'], asked: [] }, 'its text was removed');
  h.open('D');
  h.view.notes.get(h.id('D')).detail = '';
  levels.fit();
  assert.deepEqual([h.shown().at, h.shown().text], ['D', true], 'nothing below either: the page says so and has what makes a text');
});
test('the arrows: from a group to the group beside it, a text only scrolls', async () => {
  const h = await groups(), { levels, tree } = h, part = { scrollTop: 100, dataset: { scroll: 'page' } };
  h.view.map.nodes.find(n => n.id === h.id('E')).parentId = h.id('D');
  levels.settle();
  const now = levels.trees.get(h.id('Root')).tree;
  h.open('B', { group: true });
  levels.walkGroup({ key: 'ArrowDown' }, now, part);
  assert.equal(h.shown().at, 'D');
  levels.walkGroup({ key: 'ArrowUp' }, now, part);
  assert.equal(h.shown().at, 'B');
  levels.walkGroup({ key: 'ArrowUp' }, now, part);
  assert.equal(h.shown().at, 'B', 'A has nothing below: there is no group before this one');
  h.open('F');
  levels.walkGroup({ key: 'ArrowDown' }, now, part);
  assert.deepEqual([h.shown().at, part.scrollTop > 100], ['F', true]);
  let kept = 0;
  levels.scrollers = () => [part];
  const event = key => ({ key, target: { closest: () => null }, preventDefault: () => kept++, stopPropagation: () => kept++ });
  for (const key of ['Escape', 'a']) levels.onReadingKey(event(key), tree);
  assert.equal(kept, 0, 'every other key is left to the map: Esc is answered there');
});
test('the end of a group: the first text in it, wherever it is, and the next group; the end of a text offers no other card', async () => {
  const h = await groups(), { levels, tree } = h, next = id => levels.nextOf(tree, h.id(id)).map(({ title, kind }) => [kind, title]);
  assert.deepEqual(plain(next('Root')), [['below', 'B']], 'A has none');
  assert.deepEqual(plain(next('B')), [['below', 'C']]);
  assert.deepEqual(plain(next('F')), []);
});

test('trees far apart on the map stand close together in 逐層看, in the same order; one beside another stays where it is', () => {
  const { closeGaps } = replay.load(`${base}/tree-column.ts`);
  const tree = (x, y) => ({ at: { x, y }, layout: { width: 800, height: 400 } });
  const trees = [tree(0, 9000), tree(0, 100), tree(2000, 5000), tree(0, 4000)];
  closeGaps(trees);
  assert.deepEqual(trees.map(({ at }) => at.y), [100 + 2 * 496, 100, 5000, 100 + 496]);
});

test('the whole map: a wide screen gives its room to the conclusions of the first level, and a full map ends above the buttons', () => {
  const nodes = cards(4, 2), width = size => whole(nodes, 'right', { width: size }).layout.boxes.get('a0').w;
  assert.ok(width(2400) > width(1250) + 250);
  const { layout } = whole(cards(9, 4), 'right', { width: 900, height: 660 });
  assert.ok(LEVEL_TOP + layout.height * layout.zoom <= 660 - LEVEL_FOOT + 1);
});

test('the other layouts: a timeline keeps its topic as wide as in the other rows, a balanced map gives a wide screen to its conclusions', () => {
  const nodes = cards(6, 0), box = (direction, width) => whole(nodes, direction, { width, rootHeight: () => 300 }).layout.boxes;
  // Two levels only: with names below, the row has no room for the third.
  const row = whole(cards(9, 3), 'timeline', { width: 1240 }).layout;
  assert.equal(row.boxes.get('root').w, 300);
  assert.ok(row.boxes.get('a0').x >= 300, 'the first card starts after it');
  const [narrow, wide] = [box('balanced', 1000), box('balanced', 2400)];
  assert.ok(wide.get('a0').w > narrow.get('a0').w + 150 && wide.get('a1').w === wide.get('a0').w);
});

test('leaving 逐層看: a camera too far out to read goes to the card read last; one that shows it stays where the user left it', async () => {
  const leave = async (zoom, read) => {
    const h = await harness({ mapView: 'levels' }), { levels, map } = h.view;
    h.view.mapCanvas.viewportEl = Object.assign(dom.element('div'), { clientWidth: 1000, clientHeight: 800 });
    levels.settle();
    levels.kept = { x: 0, y: 0, zoom };
    if (read) levels.read = h.id(read);
    h.settings.mapView = 'all';
    levels.settle();
    return { ...map.viewport, card: map.nodes.find(n => n.id === h.id(read || 'A')) };
  };
  const far = await leave(0.25, 'B');
  assert.equal(far.zoom, 0.9);
  assert.ok(Math.abs((far.card.x + 140) * far.zoom + far.x - 500) < 40, 'the card is in the middle');
  assert.deepEqual([(await leave(0.25)).zoom, (await leave(0.7, 'A')).zoom, (await leave(0.7, 'A')).x], [0.25, 0.7, 0]);
});

test('the map\'s own camera comes back: after presenting, and when nothing was read before looking at 「摘要全開」 again; it is also what is saved', async () => {
  const h = await harness({ mapView: 'levels' }), { levels, map } = h.view, own = { x: 5, y: 6, zoom: 0.25 };
  h.view.mapCanvas.viewportEl = Object.assign(dom.element('div'), { clientWidth: 1000, clientHeight: 800 });
  const [enter, leave] = [() => { levels.settle(); levels.kept ??= { ...map.viewport }; levels.framedRoot = map.nodes[0].id; }, () => levels.settle()];
  map.viewport = { ...own };
  enter();
  h.view.presentationSession.presentation = {};
  leave();
  assert.equal(map.viewport.zoom, 0.9, 'the cards can be read');
  assert.deepEqual(plain(levels.keptViewport), own, 'saved as the user left it');
  h.view.presentationSession.presentation = null;
  enter();
  assert.deepEqual(plain(levels.kept), own);
  levels.open(h.id('B'));
  h.settings.mapView = 'all';
  leave();
  assert.equal(map.viewport.zoom, 0.9, 'to the card just read');
  map.viewport = { x: -200, y: -300, zoom: 1 };
  assert.equal(levels.keptViewport, null, 'moved by the user: that is the camera now');
  h.settings.mapView = 'levels';
  enter();
  h.settings.mapView = 'all';
  leave();
  assert.deepEqual(plain(map.viewport), { x: -200, y: -300, zoom: 1 }, 'nothing was read since');
});

test('the open card is removed: the group above it opens, and Undo opens the card again unless another was opened since', async () => {
  const h = await harness({ more: [['C', 800]] }), { levels, map } = h.view, c = h.id('C');
  map.nodes.find(n => n.id === c).parentId = h.id('B');
  const { viewportEl, stageEl } = h.view.mapCanvas = Object.assign(h.view.mapCanvas, { viewportEl: dom.element('div'), stageEl: dom.element('div') });
  assert.ok(viewportEl && stageEl);
  h.text('A', 'C');
  const all = map.nodes, paint = nodes => { map.nodes = nodes; levels.settle(); levels.paintAll(); };
  paint(all);
  levels.open(c);
  levels.trail = [h.id('B')];
  paint(all.filter(n => n.id !== c));
  assert.deepEqual([levels.readingId, levels.here], [h.id('Root'), h.id('B')], 'nothing is below B any more: it is read in the group of the topic');
  paint(all);
  assert.deepEqual([levels.readingId, levels.readsText], [c, true]);
  levels.trail = [h.id('B')];
  paint(all.filter(n => n.id !== c));
  levels.open(h.id('A'));
  paint(all);
  assert.equal(levels.readingId, h.id('A'));
});

test('a card is removed after the notes came in: the map stays where the user dragged it, and is framed anew only while nobody moved it', async () => {
  const h = await harness({ more: [['C', 800]] }), { levels, map } = h.view;
  Object.assign(h.view.mapCanvas, { viewportEl: Object.assign(dom.element('div'), { clientWidth: 1000, clientHeight: 800 }), stageEl: dom.element('div') });
  // Only the camera counts here, not what is drawn.
  for (const part of ['arrange', 'drawWhole', 'paintLive', 'paintPicks', 'takeKeys', 'watchFor']) levels[part] = () => {};
  h.view.edgeLayer.drawTreeZones = levels.switches.place = () => {};
  let loading = true, framed = 0;
  h.view.cardMenu.cardMenuWhileLoading = () => loading;
  Object.assign(h.view, { registerEvent() {} }).app.metadataCache.on = () => ({});
  levels.frame = () => { framed++; levels.framed = { ...map.viewport }; };
  const paint = () => { levels.settle(); levels.paintAll(); };
  paint();
  loading = false;
  paint();
  assert.equal(framed, 2, 'once more with the notes');
  loading = true;
  paint();
  loading = false;
  map.viewport = { ...map.viewport, y: map.viewport.y - 200 };
  map.nodes = map.nodes.filter(n => n.id !== h.id('C'));
  paint();
  assert.equal(framed, 2, 'dragged by the user: it stays');
});

test('a size reported just after a paint frames the map again, but not once the map went to a new card or was moved in between', async () => {
  const h = await harness({ more: [['C', 800]] }), { levels, map } = h.view;
  const later = [];
  let sized;
  const defaultView = {
    MutationObserver: class { observe() {} disconnect() {} },
    ResizeObserver: class { constructor(run) { sized = run; } observe() {} disconnect() {} },
    setTimeout: run => later.push(run)
  };
  const stageEl = Object.assign(dom.element('div'), { ownerDocument: { defaultView }, isConnected: true });
  Object.assign(h.view.mapCanvas, { viewportEl: Object.assign(dom.element('div'), { clientWidth: 1000, clientHeight: 800 }), stageEl });
  for (const part of ['arrange', 'drawWhole', 'paintLive', 'paintPicks', 'takeKeys']) levels[part] = () => {};
  h.view.edgeLayer.drawTreeZones = levels.switches.place = () => {};
  Object.assign(h.view, { registerEvent() {} }).app.metadataCache.on = () => ({});
  let framed = 0;
  levels.frame = () => { framed++; levels.framed = { ...map.viewport }; };
  const draw = () => { while (later.length) later.shift()(); };
  levels.settle(); levels.paintAll(); draw();
  const before = framed;
  sized(); draw();
  assert.equal(framed, before + 1, 'nobody moved it: framed for the new size');
  sized();
  map.viewport = { ...map.viewport, y: map.viewport.y - 900 };
  draw();
  assert.equal(framed, before + 1, 'it went to a card before the drawing came: it stays there');
  draw(); sized(); draw();
  assert.equal(framed, before + 1);
  // After 「顯示全部」 the whole map stays in sight in a canvas of another size, until the user moves it.
  let whole = 0;
  levels.host.showAll = () => { whole++; levels.tookAll(); };
  levels.tookAll(); sized(); draw();
  assert.deepEqual([whole, framed], [1, before + 1], 'all of it again, not one tree at the size it is read at');
  map.viewport = { ...map.viewport, y: map.viewport.y - 900 };
  sized(); draw();
  assert.equal(whole, 1, 'moved by the user: it stays');
  // Pressed in 「編輯」 it says nothing about 「閱讀」, which still opens at the size it is read at.
  const reading = Object.assign(Object.create(Object.getPrototypeOf(levels)), { map, framed: null, framedRoot: '' });
  Object.defineProperty(reading, 'active', { value: false });
  reading.tookAll();
  assert.equal(reading.framed, null);
});

test('the topic of the map opens with the conclusions of the cards below it, like any other card, and its text is one tab away', async () => {
  const h = await harness(), { levels } = h.view, root = h.id('Root');
  levels.settle();
  levels.open(root);
  assert.equal(levels.show, 'kids');
  const { drawReadingPage } = replay.loadLevels(`${base}/reading-page.ts`, { obsidian });
  const card = (id, line) => ({ id, title: id, line, points: '', body: 'Its text.', why: '', kind: '', tag: null, look: {}, change: '', status: '', failed: '', below: [], bullets: [], text: false });
  const page = show => {
    const into = dom.element('div');
    drawReadingPage(into, { card: card('Root', 'All of it.'), path: [], kids: [card('A', 'What A says.'), card('B', 'What B says.')], show, suggested: [], related: false }, { naming: () => false, marks() {}, tools() {}, more() {}, markdown() {}, relatedBack() {} });
    return dom.texts(into).join('|');
  };
  assert.match(page('kids'), /2 cards below\|Text\|.*What A says\..*What B says\./);
  assert.doesNotMatch(page('text'), /What A says/);
  // Left on its text, it opens there again; a topic with nothing below has only its text.
  h.settings.readingLook = 'tabs';
  levels.show = 'text';
  levels.open(h.id('A'));
  assert.equal(levels.show, 'text');
  levels.open(root);
  assert.equal(levels.show, 'text');
});

test('a card with a text is read without buttons to edit it; one without a text keeps AI and Note beside the sentence that names them', () => {
  const { drawReadingPage } = replay.loadLevels(`${base}/reading-page.ts`, { obsidian });
  const drawn = more => {
    const into = dom.element('div'), at = [];
    const card = { id: 'a', title: 'A', line: 'So it is.', points: '', body: '', why: '', kind: '', tag: null, below: [], bullets: [], text: false, ...more };
    drawReadingPage(into, { card, path: [], kids: [], show: 'text', suggested: [], related: false }, { naming: () => false, marks() {}, tools: el => at.push(['tools', el.parent.cls]), more: el => at.push(['more', el.cls]), markdown() {}, relatedBack() {} });
    return plain(at);
  };
  assert.deepEqual(drawn({ body: 'Its text.' }), [['more', 'vam-read-head']]);
  assert.deepEqual(drawn({}), [['more', 'vam-read-head'], ['tools', 'vam-read-empty']]);
  assert.deepEqual(drawn({ text: true }), [], 'a text block of the map has no note');
});

test('a research on the card being read can be stopped there, and a slow one sent again: the buttons of the hidden card stand beside its state, once, and go with it', async () => {
  const h = await harness(), { levels } = h.view, a = h.id('A'), head = dom.element('div'), pressed = [], here = {};
  h.text('A');
  levels.settle();
  levels.open(a);
  const behind = { '.vam-node-stop': { textContent: 'Stop research', click: () => pressed.push('stop') } };
  h.view.mapCanvas.cardEls = new Map([[a, { querySelector: selector => behind[selector.split(' > ')[1]] ?? null }]]);
  const { paintRun } = replay.load(`${base}/card-parts.ts`, { obsidian });
  const made = head.createEl.bind(head);
  head.createEl = (tag, options) => (here[options.cls] = Object.defineProperty(Object.assign(made(tag, options), { remove() { delete here[options.cls]; } }), 'textContent', { value: '', writable: true }));
  head.querySelector = selector => here[selector.split('> .')[1]] ?? null;
  paintRun(levels.host, head, a);
  const first = here['vam-read-stop'];
  assert.deepEqual(Object.keys(here), ['vam-read-stop'], 'nothing is slow yet');
  behind['.vam-node-resend'] = { textContent: 'Send again', click: () => pressed.push('resend') };
  behind['.vam-research-slow'] = { textContent: 'Slow, still waiting' };
  paintRun(levels.host, head, a);
  assert.equal(here['vam-read-stop'], first, 'the same button stays, so a press on it is not lost');
  assert.equal(first.textContent, 'Stop research');
  assert.deepEqual([here['vam-read-resend'].textContent, here['vam-read-resend'].title], ['Send again', 'Slow, still waiting']);
  first.click();
  here['vam-read-resend'].click();
  assert.deepEqual(pressed, ['stop', 'resend']);
  delete behind['.vam-node-resend'];
  paintRun(levels.host, head, a);
  assert.deepEqual(Object.keys(here), ['vam-read-stop'], 'sent again: the button goes, stop stays');
  delete behind['.vam-node-stop'];
  paintRun(levels.host, head, a);
  assert.deepEqual(here, {}, 'nothing runs, no button');
});

test('the state of a research keeps its parts apart: step, stage and time do not run together', () => {
  const { statusOf } = replay.load(`${base}/level-face.ts`, { obsidian });
  /** What stands in the chip, and what is on screen as one line. */
  const drawn = (children, textContent, slow) => {
    const chip = { parts: [], createSpan(options) { this.parts.push(options); } };
    statusOf({ className: 'vam-status', children: children.map(([cls, text]) => ({ className: cls, textContent: text })), textContent, parentElement: { querySelector: selector => (selector.endsWith('> .vam-research-slow') && slow ? { className: 'vam-status vam-research-slow', textContent: slow } : null) } }, chip);
    return chip;
  };
  const said = (...args) => { const chip = drawn(...args); return chip.textContent || chip.parts.map(part => part.text).join(''); };
  const running = [['vam-research-step', '0/2 done'], ['vam-research-stage', 'Waiting'], ['vam-research-elapsed', ' ・0:12']];
  assert.equal(said(running, '0/2 doneWaiting ・0:12'), '0/2 done · Waiting · 0:12');
  assert.deepEqual(drawn(running, '').parts.map(part => part.cls), ['vam-research-step', 'vam-research-stage', 'vam-research-elapsed'], 'each keeps its own place: on a narrow card the stage gives way, not the time');
  assert.equal(said([['vam-research-stage', 'Waiting'], ['', '']], 'Waiting'), 'Waiting');
  assert.equal(said([], 'Queued'), 'Queued');
  assert.equal(said(running, '', 'Still waiting'), '0/2 done · Waiting · 0:12 · Still waiting', 'an AI that does not answer is said here too, not only on the free map');
  assert.match(drawn(running, '', 'Still waiting').className, /\bis-slow\b/, 'only then may the line go on over the next one');
  assert.doesNotMatch(drawn(running, '').className, /\bis-slow\b/, 'the state itself stays on one line: a break would leave a dot at its start');
  assert.equal(drawn(running, '', 'Still waiting').parts.at(-1).cls, 'vam-research-slow', 'a part of the chip, without a dot of its own');
});

test('⋯ on the card being read opens the list its right button has, and the press does not open the card again', async () => {
  const h = await harness(), { levels } = h.view, a = h.id('A'), opened = [];
  levels.settle();
  levels.open(a);
  levels.host.cardMenu = () => ({ openCardMenu: (event, id, at) => opened.push([id, at]) });
  const face = dom.element('div'), presses = [];
  face.addEventListener('click', () => presses.push('card'));
  levels.faces.set(a, face);
  levels.drawMore(face, a);
  const [more] = face.children;
  assert.equal(more.attrs['aria-haspopup'], 'menu');
  more.click();
  assert.deepEqual(opened, [[a, face]]);
  assert.deepEqual(presses, []);
  // 「樣式」 from that list opens at the card one sees, not at the hidden one of the map.
  face.offsetWidth = 158;
  assert.equal(levels.anchorOf(a), face);
  assert.equal(levels.anchorOf(h.id('B')), null);
});

test('the list of a card in 逐層看, which has no toolbar, also has AI and Style, and they open at the card; the map\'s own list stays short', async () => {
  const h = await harness(), { view } = h, node = view.map.nodes.find(n => n.id === h.id('A')), at = dom.element('div'), opened = [];
  const contextOf = view.cardActionContext.bind(view);
  view.cardMenu.host.cardActionContext = target => { const ctx = contextOf(target); return { ...ctx, host: { ...ctx.host, openAiMenu: (card, opener) => opened.push(['ai', card.id, opener]), openStyle: (card, opener) => opened.push(['style', card.id, opener]) } }; };
  const list = anchor => {
    const rows = [], menu = { addSeparator() {}, addItem(fill) { const row = { setTitle(text) { this.title = text; return this; }, setIcon() { return this; }, setWarning() { return this; }, setDisabled() { return this; }, onClick(run) { this.run = run; return this; }, setSubmenu: () => ({ addSeparator() {}, addItem() {} }) }; fill(row); rows.push(row); return this; } };
    view.cardMenu.uiParts.drawInDom = () => {};
    view.cardMenu.uiParts.menuHint = () => {};
    view.cardMenu.addCardMenuActions(menu, node, true, anchor);
    return rows;
  };
  assert.deepEqual(plain(list().map(row => row.title)), ['Open note', 'Quick research', 'Add subcard', 'Add sibling card', 'Remove from map', 'More']);
  const rows = list(() => at);
  assert.deepEqual(plain(rows.map(row => row.title)), ['AI', 'Open note', 'Style…', 'Quick research', 'Add subcard', 'Add sibling card', 'Remove from map', 'More']);
  rows[0].run();
  rows[2].run();
  assert.deepEqual(opened, [['ai', node.id, at], ['style', node.id, at]]);
});

test('a paint puts the switches in place once, and the new viewport has its classes while it is still empty', () => {
  const { LevelView } = replay.load(`${base}/level-view.ts`, { obsidian });
  const view = Object.create(LevelView.prototype), placed = [], has = {};
  const node = name => ({ toggleClass: (cls, on) => void (has[`${name}.${cls}`] = on) });
  Object.assign(view, { host: { mapCanvas: () => ({}), plugin: () => ({ settings: {} }) }, active: false, painting: false, switches: { place: () => placed.push('switch') } });
  view.afterLines({});
  assert.equal(placed.length, 1, 'lines drawn on their own (a card dragged) move the switches');
  view.painting = true; // settle() began a paint
  view.afterLines({});
  assert.equal(placed.length, 1, 'inside a paint, paint() does it');
  view.active = true;
  const viewport = { ...node('viewport'), parentElement: node('canvas') };
  assert.equal(view.mark(viewport), viewport);
  assert.deepEqual(has, { 'viewport.has-levels': true, 'canvas.is-levels-shown': true, 'canvas.is-calm': true });
});

test('a switch under the buttons at the lower edge counts as out of sight: the one at the top left takes over', () => {
  const { LevelSwitch } = replay.load(`${base}/level-switch.ts`, { obsidian }, { getComputedStyle: () => ({ getPropertyValue: () => '24px' }) });
  let given, tell;
  class IntersectionObserver { constructor(run, options) { tell = run; given = options; } observe() {} disconnect() {} }
  const viewportEl = { ownerDocument: { defaultView: { IntersectionObserver } }, parentElement: {}, querySelectorAll: () => [] };
  const view = new LevelSwitch({ mapCanvas: () => ({ viewportEl }) }, {}, { order: () => ['r'], flows: () => true, readable: () => true });
  const away = [], bar = { toggleClass() {} };
  view.draw = () => ({ addClass() {}, toggleClass: (_, on) => away.push(on) });
  view.keep(new Map([['r', bar]]));
  assert.equal(given.root, viewportEl);
  assert.equal(given.rootMargin, '0px 0px -110px', 'the buttons and what the status bar takes');
  // The browser speaks only when a share passes one of the given numbers: just below one, it must count as out of sight already.
  const [, whole] = given.threshold;
  for (const intersectionRatio of [1, whole - 0.005]) tell([{ intersectionRatio, target: bar }]);
  assert.deepEqual(away, [true, false], 'cut by the edge a little, then more without another word');
});

test('switches in place are left alone: a change on the map measures no name again and adds no element', () => {
  const { LevelSwitch } = replay.load(`${base}/level-switch.ts`, { obsidian });
  const made = [];
  let measured = 0, x = 10;
  let zoom = '1';
  const larger = () => Math.min(2, Math.max(1, 0.9 / Number(zoom)));
  const label = { textContent: 'Tree', getAttribute: name => (name === 'x' ? x : 5), getBBox: () => (measured++, { width: 100 * larger() }) };
  const stageEl = { style: { getPropertyValue: () => zoom } };
  const at = (x, width) => ({ '--vam-name-x': `${x}px`, '--vam-name-y': '5px', '--vam-name-width': `${width}px` });
  const settings = { mapView: 'levels' }, zoneEls = new Map([['r', { label }]]);
  let levels = 3;
  const view = new LevelSwitch(
    { session: () => ({ map: { nodes: [] } }), mapCanvas: () => ({ stageEl, zoneEls }), suspended: () => false, plugin: () => ({ settings }), edgeLayer: () => ({ zoneTreesNow: () => [{ rootId: 'r', kind: 'knowledge', ids: ['r', 'a'] }] }) },
    { unchecked: () => false },
    { order: () => ['r'], flows: () => true, readable: () => true, levelsShown: () => levels, pickedBelow: () => false }
  );
  Object.assign(view, {
    keep() {}, mayFold() {},
    draw() { const bar = { dataset: {}, css: null, setCssProps(css) { bar.css = { ...css }; }, isConnected: true, remove() { bar.isConnected = false; } }; made.push(bar); this.els.push(bar); return bar; }
  });
  view.place();
  view.place();
  assert.deepEqual([made.length, measured, made[0].css], [1, 1, at(10, 100)]);
  x = 40;
  view.place();
  assert.deepEqual([made.length, measured, made[0].css], [1, 1, at(40, 100)], 'a tree that moved takes its switch along');
  settings.mapView = 'all';
  view.place();
  assert.deepEqual([made.length, measured, made[0].isConnected], [2, 1, false], 'the other view is a new switch');
  made[1].isConnected = false; // a new paint threw the stage away
  view.place();
  assert.equal(made.length, 3);
  levels = 2;
  view.place();
  assert.equal(made.length, 4, 'the third level was folded: the button says the other thing');
  // Zoomed out, the name is drawn larger: the place says so itself, whatever the zoom the name was measured at.
  zoom = '0.6';
  label.textContent = 'Longer tree';
  view.place();
  assert.equal(measured, 2, 'a new name is measured');
  assert.equal(Math.round(parseFloat(made[3].css['--vam-name-width'])), 100, 'its width is kept as at full size');
  const css = require('node:fs').readFileSync(require('node:path').join(__dirname, '..', 'styles.css'), 'utf8');
  assert.match(css, /\.vam-level-switch \{[^}]*left: calc\(var\(--vam-name-x, 0px\) \+ var\(--vam-name-width, 0px\) \* min\(2, max\(1, calc\(0\.9 \/ var\(--vam-zoom, 1\)\)\)\)\)/);
  assert.match(css, /\.vam-tree-zone text \{ font-size: calc\(16px \* min\(2, max\(1, calc\(0\.9 \/ var\(--vam-zoom, 1\)\)\)\)\)/, 'the name grows by the same rule');
});

test('a map framed again by itself (the bar of the ticked cards takes room) stays at the tree it stands at', () => {
  const { LevelView } = replay.load(`${base}/level-view.ts`, { obsidian });
  const view = more => Object.assign(Object.create(LevelView.prototype), { trees: new Map([['a', {}], ['b', {}]]), framedRoot: 'b', framed: null, refit: false, ...more });
  assert.equal(view({ refit: true }).stands(), 'b');
  assert.equal(view({ framed: {} }).stands(), 'b', 'while its notes are still being read');
  assert.equal(view({}).stands(), undefined, 'a map just opened looks for its tree');
  assert.equal(view({ refit: true, framedRoot: 'gone' }).stands(), undefined);
  assert.match(require('node:fs').readFileSync(`${__dirname}/../${base}/level-view.ts`, 'utf8'), /this\.anchor\.card\.id\) : this\.stands\(\)/);
});

test('「顯示全部」 pressed: one tree keeps its own size only where all of it is in sight; a card being read is closed first', () => {
  const { LevelView } = replay.load(`${base}/level-view.ts`, { obsidian });
  const press = (tall, { whole = true, reading = false, wide = 900, foot = 0 } = {}) => {
    const did = [];
    const view = Object.assign(Object.create(LevelView.prototype), {
      active: true, at: reading ? 'x' : null, others: () => [], back: () => Boolean(did.push('closed')), frame: () => did.push('own size'),
      trees: new Map([['a', { layout: { zoom: 1, top: 58, width: wide, height: tall } }]]),
      host: { mapCanvas: () => ({ viewportEl: { clientWidth: 1000, clientHeight: 800 } }) }
    });
    return [view.frameAll(whole, foot), ...did];
  };
  assert.deepEqual(press(646), [true, 'own size']);
  assert.deepEqual(press(648), [false], 'it runs on under the buttons: the caller frames all of it');
  assert.deepEqual(press(400, { wide: 961 }), [false], 'or past the side');
  assert.deepEqual(press(400, { foot: Infinity }), [false], 'the chat floats over the map: the caller frames what is left beside it');
  assert.deepEqual([press(600, { foot: 142 })[0], press(602, { foot: 142 })[0]], [true, false], 'the line of the first tasks stands higher than the buttons');
  assert.deepEqual(press(2000, { reading: true }), [false, 'closed']);
  assert.deepEqual(press(2000, { whole: false }), [true, 'own size'], 'a map framed by itself opens at a size one can read');
});

test('the card read before is not picked along: picking starts with the card that is pressed', () => {
  const { readingPort } = replay.load(`${base}/reading-port.ts`, { obsidian });
  const { TopicSelection } = replay.load('experiences/visual-map/topic-selection.ts', { obsidian });
  const start = () => {
    const selection = new TopicSelection(), touched = [];
    const port = readingPort({ app: {}, contentEl: {} }, {}, selection, { canSelectTopics: () => true, applySelectionChange: change => touched.push(...change.touched) });
    return { selection, port, touched, ids: () => [...selection.state.multiSelected] };
  };
  const { selection, port, touched, ids } = start();
  selection.setSelected('a'); // Opened and closed again.
  port.pick('b', null);
  assert.deepEqual([ids(), selection.state.selected], [['b'], 'b']);
  assert.ok(touched.includes('a'), 'its frame goes');
  port.pick('c', null);
  assert.deepEqual([ids(), selection.state.multiSelectMode], [['b', 'c'], true], 'a ticked card stays ticked');
  port.pick('b', null);
  assert.deepEqual(ids(), ['c']);

  const reading = start();
  reading.selection.setSelected('a');
  reading.port.pick('b', 'a');
  assert.deepEqual([reading.ids(), reading.selection.state.selected], [['b'], 'a'], 'the open card stays the one that is read');
  reading.port.pick('a', 'a');
  assert.deepEqual(reading.ids(), ['b', 'a'], 'and can be ticked itself');
});
