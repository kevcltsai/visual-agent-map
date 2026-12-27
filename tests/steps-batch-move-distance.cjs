// V3.3 P1.9 (ticket B19d): a batch move keeps the moved branches' distances to each other (and inside each branch). A real view over a fake vault (as tests/steps-layout-direction.cjs); no AI.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const support = require('./support.cjs');
const dom = require('./support-dom.cjs');
const MAP = 'Agent Workspace/Topics/map-b/Map.md';

/** `spec` is [title, parentTitle|null, x, y, branch layout?] per node. */
async function harness(spec, language = 'en', mapLayout) {
  const { repo, app, contents } = support.fixture(language, { linkIndex: true });
  const settings = { ...support.DEFAULT_SETTINGS, language, cliModel: 'gpt-6-luna' };
  repo.settings = settings;
  const mapDoc = { id: 'map-b', title: 'Batch', version: 1, nodes: [], viewport: { x: 0, y: 0, zoom: 1 }, ...(mapLayout ? { layout: mapLayout } : {}) };
  await repo.ensureTopicFolders('Agent Workspace/Topics/map-b');
  const byTitle = new Map();
  for (const [title, parentTitle, x, y, layout] of spec) {
    const created = await repo.createNote(title, 'gpt-6-luna', mapDoc, MAP, 'workspace');
    Object.assign(created, { parentId: parentTitle ? byTitle.get(parentTitle).id : null, x, y }, layout ? { layout } : {});
    byTitle.set(title, created);
    mapDoc.nodes.push(created);
  }
  await app.vault.create(MAP, support.core.serializeMap(mapDoc));
  await repo.rebuildDerivedData();
  const notices = [];
  const Base = dom.makeModal();
  class Modal extends Base { open() { super.open(); dom.dismiss(this); } }
  const { VisualAgentMapView } = support.load('main.ts', { obsidian: { ...support.obsidian, Modal, Notice: dom.makeNotice(notices) } }, { createFragment: dom.createFragment, createSvg: dom.createSvg });
  let pending = Promise.resolve();
  const plugin = support.withExpansionCoordinator({
    repo, settings, running: new Set(), logs: { appendLog() {} }, rebuildDerivedData: () => repo.rebuildDerivedData(), expansionBatches: new Map(), releaseOutline() {}, setOutlineActive() {}, detailsShown: () => false,
    mutate: work => (pending = Promise.resolve().then(work))
  });
  const view = new VisualAgentMapView({ app }, plugin);
  view.path = MAP; view.map = await repo.readMap(MAP); view.contentEl = dom.element('div'); view.mapCanvas.stageEl = dom.element('div');
  view.mapCamera.focusNode = () => {}; view.openDetails = () => {}; view.render = () => {}; view.mapCamera.fit = () => {};
  view.mapWrite.hydrate = async () => { view.notes = new Map(await Promise.all(view.map.nodes.map(async n => [n.id, await repo.readNote(n.path)]))); };
  await view.mapWrite.hydrate();
  view.mapLayout.cardHeightOf = () => 80;
  const named = title => view.map.nodes.find(n => view.notes.get(n.id)?.title === title);
  const select = titles => { if (!view.selection.state.multiSelectMode) view.selection.toggleMultiSelect(); view.selection.replaceMulti(titles.map(title => named(title).id)); };
  const bar = () => view.selectionBar.renderSelectionBar(dom.element('div'));
  const files = () => new Map([...contents].filter(([path]) => path.startsWith('Agent Workspace/Topics/map-b/')));
  return { app, repo, view, named, select, bar, notices, files, settled: () => pending };
}

const SPEC = [['Root', null, 1000, 80], ['A', 'Root', 1360, 0], ['A1', 'A', 1720, 0], ['B', 'Root', 1360, 300], ['B1', 'B', 1720, 300], ['Target', 'Root', 1360, 700], ['T1', 'Target', 1720, 700]];
const MOVED = ['A', 'A1', 'B', 'B1'];

test('B19d: a batch move keeps every pair of moved cards at the same distance', async () => {
  const h = await harness(SPEC);
  h.select(['A', 'B']);
  const pairs = () => MOVED.flatMap((one, i) => MOVED.slice(i + 1).map(two => [`${one}-${two}`, h.named(two).x - h.named(one).x, h.named(two).y - h.named(one).y]));
  const before = pairs();
  await h.view.topicMove.moveBranches(h.view.topicRemoval.selectedRoots(), h.named('Target'));
  assert.equal(h.named('A').parentId, h.named('Target').id);
  assert.deepEqual(pairs(), before);
});

test('B19d: the moved branches do not overlap the target\'s existing children', async () => {
  const h = await harness(SPEC);
  h.select(['A', 'B']);
  await h.view.topicMove.moveBranches(h.view.topicRemoval.selectedRoots(), h.named('Target'));
  const others = ['T1'].map(h.named);
  for (const title of MOVED) {
    const node = h.named(title);
    for (const other of others) {
      const apart = Math.abs(node.y - other.y) >= 80 || Math.abs(node.x - other.x) >= 200;
      assert.ok(apart, `${title} overlaps ${other.id}`);
    }
  }
});

test('B19d: a single branch move is laid out as before (under the target, distance inside kept)', async () => {
  const h = await harness(SPEC);
  const dist = h.named('A1').y - h.named('A').y;
  await h.view.topicMove.moveBranches([h.named('A')], h.named('Target'));
  assert.equal(h.named('A').parentId, h.named('Target').id);
  assert.equal(h.named('A1').y - h.named('A').y, dist);
  assert.ok(h.named('A').x > h.named('Target').x);
});

// B19d-x: a batch move to a parent that grows the same way carries every branch as a whole block; hand-placed offsets inside a branch stay.
const HAND = [['Root', null, 1000, 80], ['A', 'Root', 1360, 0], ['A1', 'A', 1720, -50], ['A2', 'A', 1790, 130], ['A3', 'A2', 2150, 260], ['B', 'Root', 1360, 300], ['B1', 'B', 1720, 300], ['C', 'Root', 1360, 500], ['Target', 'Root', 1360, 900], ['T1', 'Target', 1720, 900]];
const ALL_MOVED = ['A', 'A1', 'A2', 'A3', 'B', 'B1', 'C'];
const overlaps = h => {
  const nodes = h.view.map.nodes, bad = [];
  nodes.forEach((a, i) => nodes.slice(i + 1).forEach(b => { if (Math.abs(a.y - b.y) < 80 && Math.abs(a.x - b.x) < 200) bad.push(`${a.id}/${b.id}`); }));
  return bad;
};
const mapWrites = h => {
  const writes = [];
  for (const name of ['process', 'modify']) {
    const was = h.app.vault[name];
    if (typeof was === 'function') h.app.vault[name] = function (file, ...rest) { if ((file.path ?? file) === MAP) writes.push(name); return was.call(this, file, ...rest); };
  }
  return writes;
};

test('B19d-x: a hand-arranged branch keeps every inner offset when three branches move under a parent growing the same way; 0 overlaps, one write, one undo', async () => {
  const h = await harness(HAND);
  h.select(['A', 'B', 'C']);
  const rel = () => ALL_MOVED.flatMap((one, i) => ALL_MOVED.slice(i + 1).map(two => [`${one}-${two}`, h.named(two).x - h.named(one).x, h.named(two).y - h.named(one).y]));
  const before = rel(), coords = new Map(h.view.map.nodes.map(n => [n.id, [n.x, n.y]])), files = h.files(), past = h.view.history.past.length;
  const writes = mapWrites(h);
  await h.view.topicMove.moveBranches(h.view.topicRemoval.selectedRoots(), h.named('Target'));
  assert.equal(h.named('A').parentId, h.named('Target').id);
  assert.deepEqual(rel(), before, 'every pair of moved cards keeps its offset');
  assert.deepEqual(overlaps(h), [], 'nothing overlaps');
  assert.equal(writes.length, 1, 'Map.md is written once');
  assert.equal(h.view.history.past.length, past + 1, 'one history step');
  await h.view.history.undo().undo();
  assert.deepEqual(h.files(), files, 'one undo restores Map.md byte for byte');
  for (const n of h.view.map.nodes) assert.deepEqual([n.x, n.y], coords.get(n.id), `${n.id} back at its place`);
});

test('B19d-x: moving the hand-arranged branches under a parent that grows the other way may re-arrange them, still 0 overlaps', async () => {
  const h = await harness(HAND.map(row => (row[0] === 'Target' ? [...row, { direction: 'down' }] : row)));
  h.select(['A', 'B', 'C']);
  await h.view.topicMove.moveBranches(h.view.topicRemoval.selectedRoots(), h.named('Target'));
  assert.equal(h.named('A').parentId, h.named('Target').id);
  assert.deepEqual(overlaps(h), []);
});

test('B19d-x: a card outside the moved branches that nothing covers keeps its exact place (no gap left by the layout)', async () => {
  const h = await harness([...HAND.filter(row => row[0] !== 'T1'), ['Y', 'Root', 1360, 700], ['O', 'Y', 2440, 1030]]);
  h.select(['A', 'B', 'C']);
  const was = new Map(h.view.map.nodes.map(n => [n.id, [n.x, n.y]]));
  await h.view.topicMove.moveBranches(h.view.topicRemoval.selectedRoots(), h.named('Target'));
  const movedIds = new Set(ALL_MOVED.map(title => h.named(title).id));
  const moved = [...movedIds].map(id => h.view.map.nodes.find(n => n.id === id));
  for (const n of h.view.map.nodes) {
    if (movedIds.has(n.id)) continue;
    const [x, y] = was.get(n.id);
    const covered = moved.some(m => Math.abs(m.y - y) < 80 && Math.abs(m.x - x) < 200);
    if (!covered) assert.deepEqual([n.x, n.y], [x, y], `${h.view.notes.get(n.id)?.title} was not covered, so it stays`);
  }
  assert.deepEqual(overlaps(h), []);
});

test('B19d-x: branches from different old parents are judged one by one: the same-way ones are carried whole, the other way may be re-arranged, 0 overlaps', async () => {
  const spec = [...HAND, ['Pd', 'Root', 1360, 1100, { direction: 'down' }], ['D', 'Pd', 1360, 1250], ['D1', 'D', 1360, 1400], ['W', 'Pd', 1720, 2306]];
  const h = await harness(spec);
  h.select(['A', 'B', 'C', 'D']);
  const keep = ['A', 'A1', 'A2', 'A3', 'B', 'B1', 'C'];
  const rel = () => keep.flatMap((one, i) => keep.slice(i + 1).map(two => [h.named(two).x - h.named(one).x, h.named(two).y - h.named(one).y]));
  const before = rel();
  const was = new Map(h.view.map.nodes.map(n => [n.id, [n.x, n.y]]));
  await h.view.topicMove.moveBranches(h.view.topicRemoval.selectedRoots(), h.named('Target'));
  assert.equal(h.named('D').parentId, h.named('Target').id);
  assert.deepEqual(rel(), before, 'the same-way branches keep every offset');
  const movedIds = new Set(['A', 'A1', 'A2', 'A3', 'B', 'B1', 'C', 'D', 'D1'].map(title => h.named(title).id));
  const finals = [...movedIds].map(id => h.view.map.nodes.find(n => n.id === id));
  for (const n of h.view.map.nodes) {
    if (movedIds.has(n.id)) continue;
    const [x, y] = was.get(n.id);
    if (!finals.some(m => Math.abs(m.y - y) < 80 && Math.abs(m.x - x) < 200)) assert.deepEqual([n.x, n.y], [x, y], `${h.view.notes.get(n.id)?.title} was not covered, so it stays`);
  }
  assert.deepEqual(overlaps(h), []);
});

// B19d-y: each branch is judged by its own place. A branch hand-placed on the other side of its old parent than the target grows is laid out again (not carried), and the carried ones take their offset only from a carried branch.
const BASE = [['R', null, 1000, 80], ['A', 'R', 1360, 0], ['A1', 'A', 1720, 0], ['B', 'R', 1360, 200], ['B1', 'B', 1720, 200], ['T', 'R', 1360, 900], ['T1', 'T', 1720, 900]];
const COL = 360; // the target's child column: target.x + COL
const WRONG = [['Pl', 'R', 640, 400], ['Pl1', 'Pl', 280, 400], ['Pm', 'R', 640, 560], ['Pm1', 'Pm', 280, 560], ['Pn', 'R', 640, 720], ['Pn1', 'Pn', 280, 720]]; // right map, hand-placed left of R (the saved file drops a left layout here, so the data way is still right)
const DOWN_BRANCH = [['Pd', 'R', 1000, -300, { direction: 'down' }], ['D', 'Pd', 1000, -200], ['D1', 'D', 1000, -100]];
// Outside cards, one far away (never covered) and one pair (Y, O) right where the moved branches land.
const OUTSIDE = [['F', 'R', 1360, -400], ['F1', 'F', 1720, -400], ['Y', 'R', 1360, 1004], ['O', 'Y', 1720, 1004], ['O1', 'O', 2080, 1004]];
const without = (spec, ...titles) => spec.filter(row => !titles.includes(row[0]));
async function moveBatch(spec, titles, target, mapLayout, prepare) {
  const h = await harness(spec, 'en', mapLayout);
  if (prepare) prepare(h);
  const was = new Map(h.view.map.nodes.map(n => [h.view.notes.get(n.id).title, [n.x, n.y]]));
  h.select(titles);
  await h.view.topicMove.moveBranches(h.view.topicRemoval.selectedRoots(), h.named(target));
  const at = title => [h.named(title).x, h.named(title).y];
  const off = (one, two) => [h.named(two).x - h.named(one).x, h.named(two).y - h.named(one).y];
  const wasOff = (one, two) => [was.get(two)[0] - was.get(one)[0], was.get(two)[1] - was.get(one)[1]];
  return { h, was, at, off, wasOff };
}
const sameWay = ['A', 'A1', 'B', 'B1'];
const checkLaidOut = (r, roots, kids) => {
  const T = r.h.named('T');
  for (const title of roots) {
    assert.equal(r.h.named(title).parentId, T.id, `${title} is under the target`);
    assert.equal(r.h.named(title).x, T.x + COL, `${title} sits in the target's child column`);
  }
  for (const [kid, root] of kids) assert.ok(r.h.named(kid).x > r.h.named(root).x, `${kid} grows right of ${root}`);
  assert.deepEqual(overlaps(r.h), [], 'nothing overlaps');
};

test('B19d-y 1: two and three hand-placed wrong-side branches are all laid out in the target\'s child column; the outside cards stay', async () => {
  for (const [titles, kids] of [[['Pl', 'Pm'], [['Pl1', 'Pl'], ['Pm1', 'Pm']]], [['Pl', 'Pm', 'Pn'], [['Pl1', 'Pl'], ['Pm1', 'Pm'], ['Pn1', 'Pn']]]]) {
    const r = await moveBatch([...BASE, ...WRONG, ['F', 'R', 1360, -400]], titles, 'T');
    checkLaidOut(r, titles, kids);
    for (const title of ['A', 'A1', 'B', 'B1', 'T1', 'F']) assert.deepEqual(r.at(title), r.was.get(title), `${title} did not move`);
  }
});

test('B19d-y 2: wrong-side branches that land on an outside card push only what they cover (that card with the siblings after it), the far card stays', async () => {
  const r = await moveBatch([...BASE, ...WRONG, ...OUTSIDE], ['Pl', 'Pm'], 'T');
  checkLaidOut(r, ['Pl', 'Pm'], [['Pl1', 'Pl'], ['Pm1', 'Pm']]);
  assert.deepEqual(r.at('F'), r.was.get('F'));
  assert.deepEqual(r.at('F1'), r.was.get('F1'));
  const push = r.at('Y')[1] - r.was.get('Y')[1];
  assert.ok(push > 0, 'the covered card was pushed');
  for (const title of ['Y', 'O', 'O1']) assert.deepEqual(r.at(title), [r.was.get(title)[0], r.was.get(title)[1] + push], `${title} moves with its branch`);
});

test('B19d-y 3 (smoke c3): the top branch grows like the target, one is hand-placed left of its parent: the carried ones keep their offsets, the wrong-side one is laid out again right of the target', async () => {
  for (const [titles, withOutside] of [[['A', 'Pl'], false], [['A', 'B', 'Pl'], false], [['A', 'B', 'Pl'], true]]) {
    const r = await moveBatch([...BASE, ...WRONG, ...(withOutside ? OUTSIDE : [])], titles, 'T');
    assert.deepEqual(r.off('A', 'A1'), r.wasOff('A', 'A1'));
    if (titles.includes('B')) { assert.deepEqual(r.off('A', 'B'), r.wasOff('A', 'B')); assert.deepEqual(r.off('A', 'B1'), r.wasOff('A', 'B1')); }
    checkLaidOut(r, titles, [['A1', 'A'], ['Pl1', 'Pl']]);
    if (withOutside) { assert.deepEqual(r.at('F'), r.was.get('F')); assert.ok(r.at('Y')[1] > r.was.get('Y')[1], 'the covered card was pushed'); }
  }
});

test('B19d-y 4: the top branch is the wrong-side one (or one of another way): the carried branches still land in the target\'s child column, not a column further', async () => {
  const top = await moveBatch([...BASE, ['K', 'R', 640, -100], ['K1', 'K', 280, -100]], ['A', 'B', 'K'], 'T');
  assert.deepEqual(top.off('A', 'B'), top.wasOff('A', 'B'), 'the carried pair keeps its offset');
  checkLaidOut(top, ['A', 'B', 'K'], [['A1', 'A'], ['B1', 'B'], ['K1', 'K']]);
  const down = await moveBatch([...BASE, ...DOWN_BRANCH], ['A', 'B', 'D'], 'T');
  assert.deepEqual(down.off('A', 'B'), down.wasOff('A', 'B'));
  checkLaidOut(down, ['A', 'B', 'D'], [['A1', 'A'], ['B1', 'B'], ['D1', 'D']]);
});

test('B19d-y 5: branches that all grow like the target and land on an outside card: offsets kept, only the covered card (with its siblings after it) is pushed, 1, 2 and 3 branches', async () => {
  const C = [['C', 'R', 1360, 400], ['C1', 'C', 1720, 400]];
  for (const titles of [['A'], ['A', 'B'], ['A', 'B', 'C']]) {
    const r = await moveBatch([...BASE, ...C, ...OUTSIDE], titles, 'T');
    const moved = ['A', 'A1', 'B', 'B1', 'C', 'C1'].filter(title => titles.includes(title[0]));
    for (const one of moved) for (const two of moved) assert.deepEqual(r.off(one, two), r.wasOff(one, two), `${one}-${two} keeps its offset`);
    assert.deepEqual(overlaps(r.h), []);
    assert.deepEqual(r.at('F'), r.was.get('F'));
    assert.ok(r.at('Y')[1] > r.was.get('Y')[1] && r.at('O')[1] > r.was.get('O')[1], 'the covered card and its parent were pushed');
    for (const title of ['T1', ...['A', 'B', 'C'].filter(t => !titles.includes(t))]) assert.deepEqual(r.at(title), r.was.get(title), `${title} did not move`);
  }
});

test('B19d-y 6: a single wrong-side branch, and a single branch of another way, are laid out under the target on the side it grows', async () => {
  const left = await moveBatch([...BASE, ...WRONG], ['Pl'], 'T');
  checkLaidOut(left, ['Pl'], [['Pl1', 'Pl']]);
  const down = await moveBatch([...BASE, ...DOWN_BRANCH], ['D'], 'T');
  checkLaidOut(down, ['D'], [['D1', 'D']]);
});

test('B19d-y 7: two branches of another way (the old parent grows down) landing on an outside card are laid out again; 0 overlaps, the far card stays', async () => {
  const r = await moveBatch([...BASE, ...DOWN_BRANCH, ['Pe', 'R', 1000, -900, { direction: 'down' }], ['E', 'Pe', 1000, -800], ['E1', 'E', 1000, -700], ...OUTSIDE], ['D', 'E'], 'T');
  checkLaidOut(r, ['D', 'E'], [['D1', 'D'], ['E1', 'E']]);
  assert.deepEqual(r.at('F'), r.was.get('F'));
  assert.ok(r.at('Y')[1] > r.was.get('Y')[1], 'the covered card was pushed');
});

test('B19d-y 8: in a down map a branch hand-placed above its parent is laid out again below the target (the side is judged on y), the one below its parent is carried', async () => {
  const spec = [['R', null, 1000, 80], ['A', 'R', 1000, 300], ['A1', 'A', 1000, 500], ['P', 'R', 1000, -300], ['P1', 'P', 1000, -500], ['T', 'R', 1360, 300], ['T1', 'T', 1360, 500]];
  const r = await moveBatch(spec, ['A', 'P'], 'T', { direction: 'down' });
  const T = r.h.named('T');
  for (const title of ['A', 'A1', 'P', 'P1']) assert.ok(r.h.named(title).y > T.y, `${title} is below the target`);
  assert.ok(r.h.named('P1').y > r.h.named('P').y, 'P1 grows down from P');
  assert.deepEqual(r.off('A', 'A1'), r.wasOff('A', 'A1'));
  assert.deepEqual(overlaps(r.h), []);
});

test('B19d-y 9: balanced map: a branch from the other side of the root is laid out on the target\'s side, a branch from the same side is carried; a target that is the root lays the batch out again (sides are the layout\'s job)', async () => {
  const bal = [['R', null, 1000, 80], ['E', 'R', 1360, 0], ['E1', 'E', 1720, 0], ['F', 'R', 1360, 200], ['F1', 'F', 1720, 200], ['G', 'R', 1360, 400], ['G1', 'G', 1720, 400], ['L', 'R', 640, 0], ['L1', 'L', 280, 0], ['M', 'R', 640, 200], ['M1', 'M', 280, 200], ['T', 'E', 1720, 900], ['T1', 'T', 2080, 900]];
  const L = { direction: 'balanced' };
  const other = await moveBatch(bal, ['L', 'M'], 'T', L);
  for (const title of ['L', 'M']) assert.ok(other.h.named(title).x > other.h.named('T').x, `${title} is right of the target`);
  assert.deepEqual(overlaps(other.h), []);
  const same = await moveBatch(bal, ['F', 'G'], 'T', L);
  assert.deepEqual(same.off('F', 'G'), same.wasOff('F', 'G'));
  assert.deepEqual(same.off('F', 'F1'), same.wasOff('F', 'F1'));
  const root = await moveBatch(without(bal, 'T', 'T1'), ['E', 'F'], 'R', L);
  assert.equal(root.h.named('E').parentId, root.h.named('R').id);
  assert.deepEqual(overlaps(root.h), []);
});

test('B19d-y 10: a collapsed target is opened by a batch of three; the carried branches keep their offsets', async () => {
  const r = await moveBatch([...BASE, ['C', 'R', 1360, 400], ['C1', 'C', 1720, 400]], ['A', 'B', 'C'], 'T', undefined, h => { h.named('T').collapsed = true; });
  assert.equal(r.h.named('T').collapsed, false);
  for (const [one, two] of [['A', 'B'], ['A', 'C'], ['A', 'C1'], ['B', 'B1']]) assert.deepEqual(r.off(one, two), r.wasOff(one, two));
  checkLaidOut(r, ['A', 'B', 'C'], [['A1', 'A'], ['B1', 'B'], ['C1', 'C']]);
});

test('B19d-y 11: radial, timeline and fishbone maps keep laying the whole map out on a batch move (A9 decision #18); they still move every branch under the target', async () => {
  for (const direction of ['radial', 'timeline', 'fishbone']) {
    const r = await moveBatch(BASE, ['A', 'B'], 'T', { direction });
    for (const title of ['A', 'B']) assert.equal(r.h.named(title).parentId, r.h.named('T').id, `${direction}: ${title} is under the target`);
    assert.deepEqual(overlaps(r.h), [], `${direction}: nothing overlaps`);
  }
});

// B19d-z (G2 Rev): the top branch grows the other way. The moved branches keep their sibling order (in the saved map and on screen) and the carried ones land next to the target's children, not far above it.
const REV = [['R', null, 1000, 80], ['L', 'R', 640, -300], ['L1', 'L', 280, -300], ['A', 'R', 1360, 0], ['A1', 'A', 1720, 0], ['B', 'R', 1360, 300], ['B1', 'B', 1720, 300], ['T', 'R', 1360, 1500], ['T1', 'T', 1720, 1500]];
const CARD = 80; // the test card height
async function checkOrderAndAnchor(spec, titles, expectedOrder) {
  const r = await moveBatch(spec, titles, 'T');
  const T = r.h.named('T'), slot = r.h.named('T1').y;
  const saved = await r.h.repo.readMap(MAP);
  const title = id => r.h.view.notes.get(id).title;
  const savedKids = saved.nodes.filter(n => n.parentId === T.id).map(n => title(n.id));
  assert.deepEqual([...savedKids], ['T1', ...expectedOrder], 'saved sibling order');
  const onScreen = r.h.view.map.nodes.filter(n => n.parentId === T.id).sort((a, b) => a.y - b.y).map(n => title(n.id));
  assert.deepEqual([...onScreen], ['T1', ...expectedOrder], 'on-screen sibling order (by y) is the saved order');
  // New children go after T's existing child: none may sit more than one card height above its slot (the bug put them ~1700 above).
  for (const name of expectedOrder) assert.ok(r.h.named(name).y >= slot - CARD, `${name} (y ${r.h.named(name).y}) is within one card height above T's first child slot (y ${slot})`);
  assert.deepEqual(overlaps(r.h), [], 'nothing overlaps');
  return r;
}

test('B19d-z 1 (G2 Rev): the top branch grows the other way: the moved branches keep their order l, a, b and the carried ones land by the target, not above it', async () => {
  const r = await checkOrderAndAnchor(REV, ['L', 'A', 'B'], ['L', 'A', 'B']);
  assert.ok(r.off('A', 'B')[1] >= r.wasOff('A', 'B')[1], 'the carried pair is not squeezed (it may only be spread)');
  assert.equal(r.h.named('L').y, r.h.named('T1').y + CARD + 24, 'the first moved child lands right below T1 (card height 80 + layout gap 24 = 1604)');
  assert.deepEqual(r.off('A', 'A1'), r.wasOff('A', 'A1'));
  assert.ok(r.h.named('L1').x > r.h.named('L').x, 'the other-way branch grows right of the target');
});

test('B19d-z 2: a branch of another way between two carried ones, and as the last one: the order a, m, b / a, b, m stays and nothing lands far above the target', async () => {
  const MID = [...REV.filter(row => row[0] !== 'L' && row[0] !== 'L1'), ['M', 'R', 640, 150], ['M1', 'M', 280, 150]];
  await checkOrderAndAnchor(MID, ['A', 'M', 'B'], ['A', 'M', 'B']);
  // Regression guard (this case also passed before the fix, it is not red-first).
  const LAST = [...REV.filter(row => row[0] !== 'L' && row[0] !== 'L1'), ['M', 'R', 640, 700], ['M1', 'M', 280, 700]];
  await checkOrderAndAnchor(LAST, ['A', 'B', 'M'], ['A', 'B', 'M']);
});

test('B19d-z 3: branches from different old parents keep their on-screen order a, m, z even when the saved array lists the other parent first', async () => {
  // Q (and its child Z, lowest on screen) comes first in the saved array; A under P is the highest, M (other way, under R) sits between.
  const CROSS = [['R', null, 1000, 80], ['Q', 'R', 1360, 500], ['Z', 'Q', 1720, 600], ['P', 'R', 1360, -100], ['A', 'P', 1720, 0], ['M', 'R', 640, 300], ['M1', 'M', 280, 300], ['T', 'R', 1360, 1500], ['T1', 'T', 1720, 1500]];
  await checkOrderAndAnchor(CROSS, ['A', 'M', 'Z'], ['A', 'M', 'Z']);
});

test('a batch move draws the map once: ending the selection repaints only the cards that had it', async () => {
  const h = await harness(SPEC);
  h.select(['A', 'B']);
  const ids = ['A', 'B'].map(title => h.named(title).id);
  let draws = 0;
  h.view.render = () => { draws++; };
  const painted = [];
  h.view.mapCanvas.cardEls = new Map(h.view.map.nodes.map(node => [node.id, dom.element('div')]));
  h.view.selectionState.paintCards = cards => painted.push(...cards);
  await h.view.topicMove.moveBranches(h.view.topicRemoval.selectedRoots(), h.named('Target'));
  assert.equal(draws, 1);
  assert.equal(h.view.selection.state.multiSelected.size, 0);
  for (const id of ids) assert.ok(painted.includes(id));
});
