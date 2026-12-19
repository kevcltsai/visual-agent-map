// Selection-mode group drag: dragging a picked card moves every picked card by one offset and saves it as one change.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const support = require('./support.cjs');
const dom = require('./support-dom.cjs');
// Sets the selection through the selection module: mode on or off, then the ticked topics; the picked topic is kept.
const setSelection = (view, mode, ids = [...view.selection.state.multiSelected]) => {
  const s = view.selection, keep = s.state.selected;
  if (s.state.multiSelectMode !== mode) s.toggleMultiSelect();
  s.setSelected(keep);
  return s.replaceMulti(ids);
};
const geometry = support.load('experiences/visual-map/relation-geometry.ts');
const SEP = '\u0000';

// root(0,0) -> a(400,0) -> c(800,0); root -> b(400,200); root -> d(400,400). Every card is 280 x 100.
function harness({ layout, notes = [] } = {}) {
  const frames = [], cancelled = [];
  const windowValues = { setTimeout: run => { run(); return 1; }, clearTimeout() {}, requestAnimationFrame: run => { frames.push(run); return frames.length; }, cancelAnimationFrame: id => { cancelled.push(id); } };
  const { VisualAgentMapView } = support.load('main.ts', { obsidian: { ...support.obsidian, Notice: dom.makeNotice(notes) } }, windowValues);
  const spec = [['root', null, 0, 0], ['a', 'root', 400, 0], ['b', 'root', 400, 200], ['c', 'a', 800, 0], ['d', 'root', 400, 400]];
  const nodes = spec.map(([id, parentId, x, y]) => Object.assign(support.node(id, parentId), { x, y }));
  const doc = support.map(nodes);
  if (layout) doc.layout = { direction: layout };
  const view = new VisualAgentMapView({ app: {} }, { settings: { ...support.DEFAULT_SETTINGS }, expansionBatches: new Map(), detailsShown: () => false, setOutlineActive() {} });
  view.map = doc; view.path = 'm/Map.md';
  const make = id => {
    const n = nodes.find(item => item.id === id);
    const handlers = new Map();
    return { id, handlers, style: { left: `${n.x}px`, top: `${n.y}px` }, offsetLeft: n.x, offsetTop: n.y, offsetWidth: 280, offsetHeight: 100,
      addEventListener(name, handler) { handlers.set(name, handler); }, removeEventListener(name) { handlers.delete(name); }, setPointerCapture() {} };
  };
  const cards = Object.fromEntries(nodes.map(n => [n.id, make(n.id)]));
  view.mapCanvas.cardEls = new Map(Object.entries(cards));
  const pathOf = () => { const attrs = {}; return { attrs, setAttribute(name, value) { attrs[name] = value; } }; };
  const edges = { 'root>a': pathOf(), 'a>c': pathOf(), 'root>b': pathOf(), 'root>d': pathOf() };
  view.mapCanvas.edgeEls = new Map(Object.entries(edges).map(([k, v]) => [k.replace('>', SEP), v]));
  const relation = pathOf();
  view.relationLines.relationEls = new Map([[`b${SEP}d`, relation]]);
  view.relationLines.relationHitEls = new Map(); view.relationLines.relationGapEls = new Map(); view.relationLines.placeRelationLabel = () => {};
  const references = [];
  view.chat = { hitTest: (x) => x >= 5000, setDropHighlight() {}, addTopicReference: id => references.push(id) };
  const changes = [];
  view.mapQueue.enqueue = work => work();
  view.mapWrite.mapChange = async change => { changes.push(change); };
  for (const n of nodes) view.enableDrag(cards[n.id], n);
  setSelection(view, true, ['a', 'b']);
  const down = (id, x = 0, y = 0) => cards[id].handlers.get('pointerdown')({ target: { closest: () => null }, button: 0, pointerId: 1, clientX: x, clientY: y });
  const fire = (id, name, x = 0, y = 0) => cards[id].handlers.get(name)?.({ type: name, clientX: x, clientY: y });
  const flush = () => { while (frames.length) frames.shift()(); };
  // Runs the saved changes against a fresh copy of the map and returns [id, x, y] for every card.
  const saved = () => { const copy = JSON.parse(JSON.stringify(doc)); changes.forEach(change => change(copy)); return Object.fromEntries(copy.nodes.map(n => [n.id, [n.x, n.y]])); };
  return { view, doc, cards, edges, relation, references, changes, down, fire, flush, saved, notes, cancelled };
}
const box = (x, y) => ({ x, y, width: 280, height: 100 });

test('group drag: every picked card moves by the same offset, in one change', () => {
  const h = harness();
  h.down('a'); h.fire('a', 'pointermove', 50, 30); h.flush();
  assert.equal(h.cards.a.style.left, '450px'); assert.equal(h.cards.a.style.top, '30px');
  assert.equal(h.cards.b.style.left, '450px'); assert.equal(h.cards.b.style.top, '230px');
  assert.equal(h.cards.c.style.left, '800px', 'a card that is not picked stays');
  h.fire('a', 'pointermove', 61, 40);
  h.fire('a', 'pointerup', 61, 40);
  assert.equal(h.changes.length, 1, 'one change is one undo step');
  assert.equal(h.view.canvasHold.dragging, false);
  assert.deepEqual(h.saved(), { root: [0, 0], a: [461, 40], b: [461, 240], c: [800, 0], d: [400, 400] });
});

test('group drag: the offset follows the zoom and the saved positions are rounded', () => {
  const h = harness();
  h.view.map.viewport.zoom = 2;
  h.down('b'); h.fire('b', 'pointermove', 51, 11); h.fire('b', 'pointerup', 51, 11);
  assert.deepEqual([h.saved().a, h.saved().b], [[426, 6], [426, 206]]);
});

test('group drag: an edge with both ends in the group uses both new positions, one end keeps the measured far end', () => {
  const h = harness();
  setSelection(h.view, h.view.selection.state.multiSelectMode, ['a', 'c']);
  h.down('a'); h.fire('a', 'pointermove', 0, 100); h.flush();
  assert.notEqual(h.edges['a>c'].attrs.d, undefined);
  assert.match(h.edges['a>c'].attrs.d, /^M 680 150 /, 'starts at the moved parent right edge, centre height');
  assert.match(h.edges['a>c'].attrs.d, / 800 150$/, 'ends at the moved child left edge, centre height');
  assert.match(h.edges['root>a'].attrs.d, /^M 280 50 .* 400 150$/, 'the root stays, the child end moved');
  assert.equal(h.edges['root>b'].attrs.d, undefined, 'an edge that touches no picked card is not touched');
});

test('group drag: a relation between two picked cards follows both', () => {
  const h = harness();
  setSelection(h.view, h.view.selection.state.multiSelectMode, ['b', 'd']);
  h.down('b'); h.fire('b', 'pointermove', 0, 40); h.flush();
  assert.equal(h.relation.attrs.d, geometry.relationPathData(box(400, 240), box(400, 440)));
});

test('click without moving more than 3px does not move and leaves the click to the click handler', () => {
  const h = harness();
  h.down('a'); h.fire('a', 'pointermove', 2, 2); h.flush(); h.fire('a', 'pointerup', 2, 2);
  assert.equal(h.changes.length, 0); assert.equal(h.cards.a.style.left, '400px');
  assert.equal(h.view.canvasHold.suppressClickUntil ?? 0, 0, 'a tap does not suppress the click');
});

test('after a drag the click that follows is suppressed', () => {
  const h = harness();
  h.down('a'); h.fire('a', 'pointermove', 40, 0); h.fire('a', 'pointerup', 40, 0);
  assert.ok(h.view.canvasHold.suppressClickUntil > Date.now() - 1);
});

test('pointercancel and lostpointercapture put the whole group back and write nothing', () => {
  for (const ending of ['pointercancel', 'lostpointercapture']) {
    const h = harness();
    h.down('a'); h.fire('a', 'pointermove', 60, 60); h.flush();
    assert.equal(h.cards.b.style.left, '460px');
    h.fire('a', 'pointermove', 70, 70); // a pending frame at the moment of the cancel
    h.fire('a', ending, 70, 70);
    assert.equal(h.changes.length, 0, ending);
    assert.equal(h.cards.a.style.left, '400px'); assert.equal(h.cards.b.style.top, '200px');
    assert.equal(h.view.canvasHold.dragging, false); assert.deepEqual(h.cancelled.length, 1, 'the pending frame is cancelled');
  }
});

test('dropping on the chat adds every picked card as a reference and writes nothing', () => {
  const h = harness();
  h.down('a'); h.fire('a', 'pointermove', 60, 0); h.flush();
  h.fire('a', 'pointermove', 6000, 0); h.fire('a', 'pointerup', 6000, 0);
  assert.equal(h.changes.length, 0); assert.deepEqual(h.references.sort(), ['a', 'b']);
  assert.equal(h.cards.a.style.left, '400px'); assert.equal(h.cards.b.style.left, '400px');
});

test('dragging a card that is not picked does not move anything; dropping it on the chat adds only that card', () => {
  const h = harness();
  h.down('d'); h.fire('d', 'pointermove', 60, 60); h.flush();
  assert.equal(h.cards.d.style.left, '400px'); assert.equal(h.cards.a.style.left, '400px'); assert.equal(h.view.canvasHold.dragging, true);
  h.fire('d', 'pointerup', 60, 60);
  assert.equal(h.changes.length, 0);
  const g = harness();
  g.down('d'); g.fire('d', 'pointermove', 6000, 0); g.fire('d', 'pointerup', 6000, 0);
  assert.deepEqual(g.references, ['d']); assert.equal(g.changes.length, 0);
});

test('a merging member blocks the whole group with one Notice', () => {
  const notes = [];
  const h = harness({ notes });
  h.view.mergeFlow.mergeDrafts.tasks.set(h.view.path, { mapPath: h.view.path, sources: [{ id: 'b', path: 'b.md' }], controller: new AbortController(), state: 'running' });
  h.down('a'); h.fire('a', 'pointermove', 40, 0); h.fire('a', 'pointermove', 80, 0); h.flush();
  assert.equal(notes.length, 1); assert.equal(notes[0], 'Merging; try again when it finishes');
  h.fire('a', 'pointerup', 80, 0);
  assert.equal(h.changes.length, 0); assert.equal(h.cards.a.style.left, '400px'); assert.equal(h.cards.b.style.left, '400px');
});

test('timeline: a group with a first-level topic does not move and says why once; without one it moves', () => {
  const notes = [];
  const h = harness({ layout: 'timeline', notes });
  h.down('a'); h.fire('a', 'pointermove', 40, 0); h.fire('a', 'pointermove', 60, 0); h.flush(); h.fire('a', 'pointerup', 60, 0);
  assert.equal(h.changes.length, 0); assert.equal(h.cards.a.style.left, '400px');
  assert.deepEqual(notes, ['First-level topics in a timeline are reordered by dragging and cannot move as a group; uncheck them and drag again']);
  const ok = harness({ layout: 'timeline' });
  setSelection(ok.view, ok.view.selection.state.multiSelectMode, ['c']);
  ok.down('c'); ok.fire('c', 'pointermove', 40, 0); ok.fire('c', 'pointerup', 40, 0);
  assert.equal(ok.changes.length, 1); assert.deepEqual(ok.saved().c, [840, 0]);
});

// ledger R1: a topic after a text block is not a first-level topic, even when its real parent is the root.
test('timeline: a group holding only a topic that follows a text block moves (it is not first-level)', () => {
  const notes = [];
  const h = harness({ layout: 'timeline', notes });
  h.doc.nodes.find(n => n.id === 'b').afterTextId = 'tx';
  setSelection(h.view, h.view.selection.state.multiSelectMode, ['b']);
  h.down('b'); h.fire('b', 'pointermove', 40, 0); h.fire('b', 'pointerup', 40, 0);
  assert.equal(h.changes.length, 1); assert.deepEqual(h.saved().b, [440, 200]);
  assert.deepEqual(notes, []);
  const first = harness({ layout: 'timeline', notes: [] });
  setSelection(first.view, first.view.selection.state.multiSelectMode, ['b']);
  first.down('b'); first.fire('b', 'pointermove', 40, 0); first.fire('b', 'pointerup', 40, 0);
  assert.equal(first.changes.length, 0, 'a real first-level topic still cannot move as a group');
});

test('the map swapped mid-drag ends the drag without writing', () => {
  const h = harness();
  h.down('a'); h.fire('a', 'pointermove', 40, 0);
  h.view.map = { ...h.view.map, id: 'other' };
  h.fire('a', 'pointermove', 80, 0);
  assert.equal(h.view.canvasHold.dragging, false); assert.equal(h.changes.length, 0);
});

test('a member removed from the map before the drop is skipped, the rest still move', () => {
  const h = harness();
  h.down('a'); h.fire('a', 'pointermove', 40, 0); h.fire('a', 'pointerup', 40, 0);
  const copy = JSON.parse(JSON.stringify(h.doc)); copy.nodes = copy.nodes.filter(n => n.id !== 'b');
  h.changes[0](copy);
  assert.deepEqual(copy.nodes.find(n => n.id === 'a') && [copy.nodes.find(n => n.id === 'a').x, copy.nodes.find(n => n.id === 'a').y], [440, 0]);
});

test('single card drag outside selection mode is unchanged', () => {
  const h = harness();
  setSelection(h.view, false, []);
  h.down('d'); h.fire('d', 'pointermove', 30, 20); h.flush(); h.fire('d', 'pointerup', 30, 20);
  assert.equal(h.cards.d.style.left, '430px'); assert.equal(h.changes.length, 1); assert.deepEqual(h.saved().d, [430, 420]); assert.deepEqual(h.saved().a, [400, 0]);
});

test('fishbone: a picked head and topic move the spine with them', () => {
  const h = harness({ layout: 'fishbone' });
  const spine = { attrs: {}, setAttribute(name, value) { this.attrs[name] = value; } };
  h.view.edgeLayer.spineEls = new Map([['root', spine]]);
  h.view.keyboardNav.canvasNodes = () => h.doc.nodes;
  setSelection(h.view, h.view.selection.state.multiSelectMode, ['a', 'b']);
  h.down('a'); h.fire('a', 'pointermove', 0, 50); h.flush();
  assert.equal(spine.attrs.d, geometry.fishboneSpinePathData(box(0, 0), [box(400, 50), box(400, 250), box(400, 400)]));
});

// UI check of 55ab3563: some group releases never reached the card, the drag stayed on and the cards stayed at the drag
// position until Esc. The document and the window end it too, once.
const withDocument = h => {
  const listen = () => { const on = new Map(); return { on, addEventListener(name, fn) { on.set(name, fn); }, removeEventListener(name, fn) { if (on.get(name) === fn) on.delete(name); } }; };
  const win = listen(), doc = { ...listen(), defaultView: win };
  h.view.contentEl = { ownerDocument: doc };
  return { doc, win, docFire: (name, x, y, pointerId = 1) => doc.on.get(name)?.({ type: name, clientX: x, clientY: y, pointerId }) };
};

test('a group release that reaches only the document still ends the drag and saves it (empty canvas)', () => {
  const h = harness(); const d = withDocument(h);
  h.down('a'); h.fire('a', 'pointermove', 40, 10);
  d.docFire('pointerup', 9, 9, 2);
  assert.equal(h.view.canvasHold.dragging, true, 'another pointer does not end it');
  d.docFire('pointerup', 40, 10);
  assert.equal(h.view.canvasHold.dragging, false); assert.equal(h.changes.length, 1);
  assert.deepEqual([h.saved().a, h.saved().b], [[440, 10], [440, 210]]);
  assert.deepEqual([...d.doc.on.keys(), ...d.win.on.keys()], [], 'no listener is left on the document or window');
  assert.equal(h.cards.a.handlers.size, 1, 'only pointerdown stays on the card');
  h.fire('a', 'pointerup', 40, 10);
  assert.equal(h.changes.length, 1, 'a late card release saves nothing more');
});

test('a lost capture at the document or a window blur puts the group back and writes nothing', () => {
  for (const ending of ['lostpointercapture', 'pointercancel', 'blur']) {
    const h = harness(); const d = withDocument(h);
    h.down('a'); h.fire('a', 'pointermove', 60, 60); h.flush();
    assert.equal(h.cards.b.style.left, '460px');
    if (ending === 'blur') d.win.on.get('blur')(); else d.docFire(ending, 60, 60);
    assert.equal(h.view.canvasHold.dragging, false, ending); assert.equal(h.changes.length, 0, ending);
    assert.equal(h.cards.a.style.left, '400px', ending); assert.equal(h.cards.b.style.top, '200px', ending);
    assert.deepEqual([...d.doc.on.keys(), ...d.win.on.keys()], [], ending);
  }
});

test('a group drag released on a card through the document still ends the drag', () => {
  const h = harness(); const d = withDocument(h);
  h.view.selectionState.canSelectTopics = () => true;
  h.view.cardDrop.reparentTargetAt = () => ({ node: h.doc.nodes.find(n => n.id === 'd'), invalid: false });
  const moved = [];
  h.view.topicMove.moveBranches = async (roots, target) => { moved.push([roots.map(r => r.id).sort(), target.id]); };
  h.cards.d.classList = { add() {}, remove() {} };
  h.down('a'); h.fire('a', 'pointermove', 40, 400);
  d.docFire('pointerup', 40, 400);
  assert.equal(h.view.canvasHold.dragging, false); assert.deepEqual(moved, [[['a', 'b'], 'd']]);
  assert.equal(h.cards.a.style.left, '400px', 'the cards go back; the move repaints them under the new parent');
});

// UI check of 55ab3563: a group drag grabbed at a card's checkbox un-ticked that card on release (the click after the drag).
const renderedCheckbox = () => {
  const { VisualAgentMapView: View } = support.load('main.ts', { obsidian: support.obsidian }, { requestAnimationFrame: run => { run(); return 1; }, cancelAnimationFrame() {} });
  const element = tag => ({ tag, children: [], dataset: {}, style: {}, listeners: new Map(), classList: { add() {}, remove() {} },
    createDiv(options) { const child = element('div'); child.cls = options?.cls ?? options; this.children.push(child); return child; },
    createEl(name, options) { const child = element(name); child.text = options?.text; child.type = options?.type; this.children.push(child); return child; },
    createSpan(options) { const child = element('span'); child.cls = options?.cls; this.children.push(child); return child; },
    setAttr(name, value) { this[name] = value; }, addClass(name) { this.cls = name; }, toggleClass() {}, setPointerCapture() {}, closest: () => null,
    addEventListener(name, fn) { this.listeners.set(name, fn); }, removeEventListener(name) { this.listeners.delete(name); }, querySelector() { return null; }
  });
  const nodes = [support.node('a'), Object.assign(support.node('b'), { x: 400 })];
  const view = new View({ app: {} }, support.attachTopicRuns({ running: new Set(), activeTasks: new Map(), expansionBatches: new Map(), detailsShown: () => false, setOutlineActive() {} }));
  view.mapCanvas.stageEl = element('stage'); view.map = support.map(nodes);
  view.notes = new Map(nodes.map(n => [n.id, { title: n.id, summary: '', status: 'completed' }]));
  view.render = () => {}; view.mapQueue.enqueue = work => work(); view.mapWrite.mapChange = async () => {};
  view.mapCanvas.edgeEls = new Map(); view.relationLines.relationEls = new Map(); view.relationLines.relationHitEls = new Map(); view.relationLines.relationGapEls = new Map();
  setSelection(view, true, ['a', 'b']);
  for (const n of nodes) view.renderNode(n);
  const card = view.mapCanvas.cardEls.get('a');
  const box = view.selectionState.cardChecks.get('a');
  const click = () => { const e = { prevented: false, preventDefault() { this.prevented = true; }, stopPropagation() {} }; box.checked = !box.checked; box.listeners.get('click')(e); if (e.prevented) box.checked = !box.checked; };
  return { view, card, box, click };
};

test('a group drag grabbed at the checkbox keeps the card ticked; a plain checkbox click still unticks it', () => {
  const h = renderedCheckbox();
  assert.equal(h.box.checked, true);
  h.card.listeners.get('pointerdown')({ target: h.box, button: 0, pointerId: 1, clientX: 0, clientY: 0 });
  h.card.listeners.get('pointermove')({ type: 'pointermove', clientX: 60, clientY: 40 });
  h.card.listeners.get('pointerup')({ type: 'pointerup', clientX: 60, clientY: 40 });
  h.click();
  assert.deepEqual([...h.view.selection.state.multiSelected].sort(), ['a', 'b']); assert.equal(h.box.checked, true);
  h.view.canvasHold.suppressClickUntil = 0;
  h.click();
  assert.deepEqual([...h.view.selection.state.multiSelected], ['b'], 'a plain click on the checkbox unticks');
});

// The undo history keeps every saved change for the life of the map. A change built inside the drag shared its scope with the
// card, so each drop kept the whole replaced card tree (about 2,300 nodes on a 72-card map) in memory until the map was closed.
// Everything the view or the loaded module could hold on to is defined here at the top level, so only the saved change can
// keep a card alive (the harness above shares one scope between its cards and the closures it hands to the view).
const idle = () => {};
const noFrame = run => { run(); return 1; };
const leakModule = support.load('main.ts', { obsidian: support.obsidian }, { setTimeout: noFrame, clearTimeout: idle, requestAnimationFrame: noFrame, cancelAnimationFrame: idle });
const leakPlugin = { settings: { ...support.DEFAULT_SETTINGS }, expansionBatches: new Map(), detailsShown: idle, setOutlineActive: idle };
const savedChanges = [];
const keepChange = async change => { savedChanges.push(change); };
const runNow = work => work();
function dropOneCard(multi) {
  const nodes = [['root', null, 0, 0], ['a', 'root', 400, 0], ['b', 'root', 400, 200]].map(([id, parentId, x, y]) => Object.assign(support.node(id, parentId), { x, y }));
  const view = new leakModule.VisualAgentMapView({ app: {} }, leakPlugin);
  view.map = support.map(nodes); view.path = 'm/Map.md';
  const cards = {};
  for (const n of nodes) {
    const handlers = new Map();
    cards[n.id] = { handlers, style: {}, offsetLeft: n.x, offsetTop: n.y, offsetWidth: 280, offsetHeight: 100,
      addEventListener(name, handler) { handlers.set(name, handler); }, removeEventListener(name) { handlers.delete(name); }, setPointerCapture: idle };
  }
  view.mapCanvas.cardEls = new Map(Object.entries(cards));
  view.mapCanvas.edgeEls = new Map(); view.relationLines.relationEls = new Map(); view.relationLines.relationHitEls = new Map(); view.relationLines.relationGapEls = new Map();
  view.mapQueue.enqueue = runNow; view.mapWrite.mapChange = keepChange;
  for (const n of nodes) view.enableDrag(cards[n.id], n);
  if (multi) setSelection(view, true, ['a', 'b']);
  const id = 'a';
  cards[id].handlers.get('pointerdown')({ target: { closest: () => null }, button: 0, pointerId: 1, clientX: 0, clientY: 0 });
  cards[id].handlers.get('pointermove')({ type: 'pointermove', clientX: 50, clientY: 30 });
  cards[id].handlers.get('pointerup')({ type: 'pointerup', clientX: 50, clientY: 30 });
  view.mapCanvas.cardEls = new Map(); // a repaint replaces the cards
  return Object.values(cards).map(card => new WeakRef(card));
}
const collect = () => { require('node:v8').setFlagsFromString('--expose-gc'); require('node:vm').runInNewContext('gc')(); };
for (const multi of [false, true]) {
  test(`a saved ${multi ? 'group' : 'single-card'} drop keeps no card element alive through the undo history`, async () => {
    savedChanges.length = 0;
    const refs = dropOneCard(multi);
    assert.equal(savedChanges.length, 1);
    for (let i = 0; i < 4; i++) { await new Promise(resolve => setImmediate(resolve)); collect(); }
    assert.equal(refs.filter(ref => ref.deref()).length, 0);
    assert.equal(savedChanges.length, 1);
  });
}

/** A small repeatable random source. */
const seeded = seed => () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
/** Random tree rows; some are broken on purpose: a loop, a repeated id, a parent that is not there. */
const randomNodes = (random, count) => Array.from({ length: count }, (_, i) => {
  const id = `n${random() < 0.05 ? Math.floor(random() * count) : i}`;
  const parent = random() < 0.15 ? null : random() < 0.1 ? `n${Math.floor(random() * (count + 2))}` : `n${Math.floor(random() * Math.max(1, i))}`;
  return Object.assign(support.node(id, parent === id ? null : parent), { x: Math.floor(random() * 1500), y: Math.floor(random() * 900), collapsed: random() < 0.1 });
});

test('the roots of a selection and a refused drop target are the same as with one walk of the whole map per card', () => {
  const h = harness();
  const { descendants, canParent } = support.load('map-model.ts');
  const random = seeded(7);
  let refused = 0, allowed = 0, dropped = 0;
  for (let run = 0; run < 400; run++) {
    const nodes = randomNodes(random, 2 + Math.floor(random() * 25));
    h.view.map = { ...h.doc, nodes };
    const picked = new Set(nodes.filter(() => random() < 0.5).map(n => n.id));
    setSelection(h.view, true, [...picked]);
    const old = nodes.filter(n => picked.has(n.id) && !nodes.some(p => picked.has(p.id) && descendants(nodes, p.id).has(n.id)));
    assert.deepEqual(h.view.topicRemoval.selectedRoots().map(n => nodes.indexOf(n)), old.map(n => nodes.indexOf(n)), `run ${run}`);
    if (old.length < picked.size) dropped++;
    const target = nodes[Math.floor(random() * nodes.length)], found = nodes.find(n => n.id === target.id);
    const roots = nodes.filter(() => random() < 0.2);
    h.view.mapCanvas.cardEls = new Map([[target.id, { offsetLeft: 0, offsetTop: 0, offsetWidth: 10, offsetHeight: 10 }]]);
    const result = h.view.cardDrop.reparentTargetAt(5, 5, roots, 'none');
    if (!roots.length || roots.every(root => root.parentId === target.id && !root.afterTextId)) { assert.equal(result, null); continue; }
    const inside = roots.some(root => root.id === target.id || descendants(nodes, root.id).has(target.id));
    const invalid = inside || !roots.every(root => canParent(nodes, root.id, target.id));
    assert.equal(result.node, found); assert.equal(result.invalid, invalid, `run ${run}`);
    if (invalid) refused++; else allowed++;
  }
  assert.ok(refused > 20 && allowed > 20 && dropped > 20, 'both answers came up often');
});

test('the roots of a large selection read each parent once, not once per pair of cards', () => {
  const h = harness();
  let reads = 0;
  const nodes = Array.from({ length: 120 }, (_, i) => {
    const node = support.node(`n${i}`, null);
    Object.defineProperty(node, 'parentId', { get() { reads++; return i ? 'n0' : null; } });
    return node;
  });
  h.view.map = { ...h.doc, nodes };
  setSelection(h.view, true, nodes.map(n => n.id));
  reads = 0;
  assert.deepEqual(h.view.topicRemoval.selectedRoots().map(n => n.id), ['n0']);
  assert.ok(reads <= 240, `${reads} reads for 120 cards`);
});

test('one drag step measures the cards that stay before it writes any line, and still sees a card that moved meanwhile', () => {
  const h = harness();
  const log = [];
  for (const el of Object.values(h.cards)) {
    const left = { value: el.offsetLeft };
    Object.defineProperty(el, 'offsetLeft', { get() { log.push('read'); return left.value; }, set(value) { left.value = value; } });
  }
  for (const path of [...Object.values(h.edges), h.relation]) { const write = path.setAttribute; path.setAttribute = function (...args) { log.push('write'); return write.apply(this, args); }; }
  const lines = h.view.cardDragLines.groupDragEdges(new Map([['a', h.cards.a], ['b', h.cards.b]]));
  log.length = 0;
  lines.update(10, 20);
  assert.ok(log.includes('read') && log.includes('write'));
  assert.ok(log.lastIndexOf('read') < log.indexOf('write'), log.join(' '));
  assert.equal(log.filter(entry => entry === 'read').length, 3, 'root, c and d once each');
  assert.match(h.edges['a>c'].attrs.d, / 800 50$/);
  h.cards.c.offsetLeft = 900;
  lines.update(10, 20);
  assert.match(h.edges['a>c'].attrs.d, / 900 50$/, 'the line ends where the card is now');
});
