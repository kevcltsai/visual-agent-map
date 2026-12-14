// A10: "Tidy map" / "Tidy branch" show the result first. The pure part: the preview is a position diff of a copy,
// equal to what arrangeMap / arrangeNewBranch would write; the input map is never touched.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { load } = require('./support-replay.cjs');
const layout = load('map-layout.ts');
const preview = load('experiences/visual-map/layout-preview.ts');

const DIRECTIONS = ['right', 'left', 'down', 'up', 'balanced', 'radial', 'timeline', 'fishbone'];
const node = (id, parentId = null, extra = {}) => ({ id, parentId, path: `${id}.md`, x: 7, y: 9, collapsed: false, ...extra });
const tree = () => [
  node('root', null, { x: 80, y: 80 }),
  node('a', 'root'), node('b', 'root'), node('c', 'root'),
  node('a1', 'a'), node('a2', 'a'), node('b1', 'b'), node('folded', 'c', { collapsed: true }), node('hid', 'folded')
];
const mapOf = (direction, nodes = tree()) => ({ id: 'm', title: 'M', version: 1, nodes, viewport: { x: 0, y: 0, zoom: 1 }, ...(direction === 'right' ? {} : { layout: { direction } }) });
const snap = list => list.map(item => [item.id, item.x, item.y]);
const arrangeAll = map => { map.nodes = layout.arrangeMap(map.nodes, undefined, undefined, layout.layoutOf(map)); };

for (const direction of DIRECTIONS) {
  test(`A10: ${direction}: tidy-map preview equals arrangeMap and leaves the input alone`, () => {
    const map = mapOf(direction);
    const before = JSON.stringify(map);
    const result = preview.computeTidy(map, arrangeAll);
    assert.equal(JSON.stringify(map), before);
    const expected = mapOf(direction);
    arrangeAll(expected);
    const applied = JSON.parse(before).nodes;
    for (const [id, position] of result.positions) Object.assign(applied.find(item => item.id === id), position);
    assert.deepEqual(snap(applied), snap(expected.nodes));
    for (const [id, position] of result.positions) {
      const was = map.nodes.find(item => item.id === id);
      assert.ok(was.x !== position.x || was.y !== position.y, 'only moved cards are listed');
    }
    // N counts shown cards only (the folded branch's hidden card is not a card on the canvas).
    assert.equal(result.count, [...result.positions.keys()].filter(id => id !== 'hid').length);
  });
  test(`A10: ${direction}: applying the same arrange to the map writes exactly the preview`, () => {
    const map = mapOf(direction);
    const result = preview.computeTidy(map, arrangeAll);
    arrangeAll(map);
    for (const [id, position] of result.positions) {
      const now = map.nodes.find(item => item.id === id);
      assert.deepEqual([now.x, now.y], [position.x, position.y]);
    }
  });
}

test('A10: a tidy branch preview only lists the branch cards (none outside move)', () => {
  const nodes = [node('root', null, { x: 80, y: 80 }), node('a', 'root', { x: 440, y: 0 }), node('b', 'root', { x: 440, y: 400 }),
    node('a1', 'a', { x: 800, y: 3 }), node('a2', 'a', { x: 800, y: 4 })];
  const map = mapOf('right', nodes);
  const branch = m => { m.nodes = layout.arrangeNewBranch(m.nodes, 'a', new Set(['a1', 'a2']), undefined, undefined, layout.layoutOf(m)); };
  const before = JSON.stringify(map);
  const result = preview.computeTidy(map, branch);
  assert.equal(JSON.stringify(map), before);
  assert.ok(result.positions.size > 0);
  for (const id of result.positions.keys()) assert.ok(['a1', 'a2'].includes(id), `${id} moved outside the branch`);
});

test('A10: nothing to move -> empty preview; a signature changes with any edit (cancel/stale detection)', () => {
  const map = mapOf('right');
  arrangeAll(map);
  const result = preview.computeTidy(map, arrangeAll);
  assert.equal(result.count, 0);
  const sig = preview.mapSignature(map);
  assert.equal(preview.mapSignature(JSON.parse(JSON.stringify(map))), sig);
  map.nodes[1].x += 1;
  assert.notEqual(preview.mapSignature(map), sig);
});

test('A10: a card the preview does not know keeps its own position; shown() overlays only listed ids', () => {
  const nodes = [node('r', null, { x: 1, y: 2 }), node('k', 'r', { x: 3, y: 4 })];
  const out = preview.overlayPositions(nodes, new Map([['k', { x: 30, y: 40 }]]));
  assert.deepEqual(snap(out), [['r', 1, 2], ['k', 30, 40]]);
  assert.deepEqual(snap(nodes), [['r', 1, 2], ['k', 3, 4]]);
});

// Canvas controls cleanup P1: Tidy applies at once. One undo step, a Notice with Undo, and nothing written when nothing moves.
const S = require('./support.cjs');
const dom = require('./support-dom.cjs');
const NoticeClass = dom.makeNotice([]);
const { VisualAgentMapView } = load(
  'experiences/visual-map/view.ts',
  { obsidian: { ...S.obsidian, Component: class {}, MarkdownRenderChild: class {}, Notice: NoticeClass } },
  { activeDocument: { activeElement: null }, window: { setTimeout, clearTimeout, createFragment: dom.createFragment }, CSS: { escape: s => s }, createDiv: o => dom.element('div', o), createEl: (tag, o) => dom.element(tag, o), createFragment: dom.createFragment }
);
const { History } = load('map-history.ts');
const lastNotice = () => NoticeClass.all.at(-1);
const noticeText = n => String(n.message);
function tidyHarness({ direction = 'right', messy = true, path = 'a.md' } = {}) {
  NoticeClass.all.length = 0;
  const view = Object.create(VisualAgentMapView.prototype);
  const map = mapOf(direction);
  if (!messy) arrangeAll(map);
  Object.assign(view, { map, path, closed: false, history: new History() });
  view.presentationSession.presentation = false;
  view.noteLoading.notesLoading = () => false;
  view.writes = 0;
  view.travelled = 0;
  view.queue = [];
  view.mapQueue.enqueue = work => { view.queue.push(work()); };
  view.historyTravel.travel = async () => { view.travelled++; };
  view.mapWrite.mapChange = async change => { change(view.map); view.writes++; view.history.push({ label: 'tidy', undo: async () => {}, redo: async () => {} }); };
  view.settled = () => Promise.all(view.queue);
  return view;
}
const pressUndo = n => { n.actions[0].click(); };

test('P1: tidy-map applies at once: one write, one undo step, a 4 second Notice "Tidied, N cards moved." with Undo', async () => {
  const view = tidyHarness();
  view.layoutControls.autoLayout();
  await view.settled();
  assert.equal(view.writes, 1);
  assert.equal(view.history.canUndo, true);
  const n = lastNotice();
  assert.match(noticeText(n), /^Tidied, \d+ cards moved\./);
  assert.equal(n.timeout, 4000);
  assert.deepEqual(n.actions.map(b => b.text), ['Undo']);
});

test('P1: nothing to move: no write, history unchanged, a "No cards need to move." Notice', async () => {
  const view = tidyHarness({ messy: false });
  view.layoutControls.autoLayout();
  await view.settled();
  assert.equal(view.writes, 0);
  assert.equal(view.history.canUndo, false);
  assert.equal(noticeText(lastNotice()), 'No cards need to move.');
  assert.deepEqual(lastNotice().actions, []);
});

test('P1: tidy twice in a row: the second says nothing to move and the history grows by one step only', async () => {
  const view = tidyHarness();
  view.layoutControls.autoLayout();
  await view.settled();
  view.layoutControls.autoLayout();
  await view.settled();
  assert.equal(view.writes, 1);
  assert.equal(view.history.past.length, 1);
  assert.equal(noticeText(lastNotice()), 'No cards need to move.');
});

test('P1: Undo on the Notice undoes the tidy while it is still the newest step', async () => {
  const view = tidyHarness();
  view.layoutControls.autoLayout();
  await view.settled();
  pressUndo(lastNotice());
  await view.settled();
  assert.equal(view.travelled, 1);
});

test('P1: Undo after another edit was made does nothing and keeps that edit (the Notice only closes)', async () => {
  const view = tidyHarness();
  view.layoutControls.autoLayout();
  await view.settled();
  const later = { label: 'rename', undo: async () => {}, redo: async () => {} };
  view.history.push(later);
  const n = lastNotice();
  pressUndo(n);
  await view.settled();
  assert.equal(view.travelled, 0);
  assert.equal(view.history.undoEntry, later, 'the later edit is still the newest step');
  assert.equal(n.hidden, true);
});

test('P1: Undo after another map was opened does nothing to that map', async () => {
  const view = tidyHarness();
  view.layoutControls.autoLayout();
  await view.settled();
  const n = lastNotice();
  view.path = 'b.md';
  view.mapQueue.mapOpenEpoch++;
  view.map = mapOf('right');
  const before = JSON.stringify(view.map);
  pressUndo(n);
  await view.settled();
  assert.equal(view.travelled, 0);
  assert.equal(JSON.stringify(view.map), before);
});

function holdQueue(view) {
  const held = [];
  view.mapQueue.enqueue = work => { held.push(work); };
  return async () => { for (const work of held.splice(0)) await work(); };
}

test('P1: Undo clicked while another history-pushing write is already queued leaves that write and does nothing', async () => {
  const view = tidyHarness();
  view.layoutControls.autoLayout();
  await view.settled();
  const flush = holdQueue(view);
  const later = { label: 'rename', undo: async () => {}, redo: async () => {} };
  // A write queued before the click runs first, and pushes its own history step.
  view.mapQueue.enqueue(async () => { view.history.push(later); });
  pressUndo(lastNotice());
  await flush();
  assert.equal(view.travelled, 0);
  assert.equal(view.history.undoEntry, later, 'the queued write is still the newest step');
});

test('P1: Undo clicked, then another map opens before the queue runs: that map is not touched', async () => {
  const view = tidyHarness();
  view.layoutControls.autoLayout();
  await view.settled();
  const flush = holdQueue(view);
  pressUndo(lastNotice());
  view.path = 'b.md';
  view.mapQueue.mapOpenEpoch++;
  view.map = mapOf('right');
  view.history = new History();
  const before = JSON.stringify(view.map);
  await flush();
  assert.equal(view.travelled, 0);
  assert.equal(JSON.stringify(view.map), before);
});

test('P1: tidy does not run in presentation mode, while notes load, or without a map', async () => {
  for (const patch of [{ presentation: true }, { notesLoading: () => true }, { map: null }]) {
    const view = tidyHarness();
    Object.assign(view, patch);
    if (patch.presentation) view.presentationSession.presentation = patch.presentation;
    if (patch.notesLoading) view.noteLoading.notesLoading = patch.notesLoading;
    view.layoutControls.autoLayout();
    view.layoutControls.runTidy('a');
    await view.settled();
    assert.equal(view.writes, 0);
    assert.equal(view.queue.length, 0);
    assert.equal(NoticeClass.all.length, 0);
  }
});

test('P1: tidy-branch in a whole-map layout appends the "moves cards outside it" note to the Notice', async () => {
  const view = tidyHarness({ direction: 'radial' });
  view.layoutControls.runTidy('a');
  await view.settled();
  assert.match(noticeText(lastNotice()), /Tidied, \d+ cards moved\. This layout arranges the whole map/);
});
