// P1.3-d: dragging a card onto its own descendant is refused (no write, a notice), and the drag's map position
// follows where the stage is on screen (left panel open or closed, any zoom).
const { test } = require('node:test');
const assert = require('node:assert/strict');
const support = require('./support.cjs');
const dom = require('./support-dom.cjs');

// root(0,0) -> a(400,0) -> c(800,0). Every card is 280 x 100.
function harness() {
  const frames = [], notes = [];
  const windowValues = { setTimeout: run => { run(); return 1; }, clearTimeout() {}, requestAnimationFrame: run => { frames.push(run); return frames.length; }, cancelAnimationFrame() {} };
  const { VisualAgentMapView } = support.load('main.ts', { obsidian: { ...support.obsidian, Notice: dom.makeNotice(notes) } }, windowValues);
  const spec = [['root', null, 0, 0], ['a', 'root', 400, 0], ['c', 'a', 800, 0]];
  const nodes = spec.map(([id, parentId, x, y]) => Object.assign(support.node(id, parentId), { x, y }));
  const view = new VisualAgentMapView({ app: {} }, { settings: { ...support.DEFAULT_SETTINGS }, pendingSuggestions: new Map(), expansionBatches: new Map(), detailsShown: () => false, setOutlineActive() {} });
  view.map = support.map(nodes); view.path = 'm/Map.md';
  const cards = Object.fromEntries(nodes.map(n => {
    const handlers = new Map();
    return [n.id, { id: n.id, handlers, style: { left: `${n.x}px`, top: `${n.y}px` }, offsetLeft: n.x, offsetTop: n.y, offsetWidth: 280, offsetHeight: 100,
      addEventListener(name, handler) { handlers.set(name, handler); }, removeEventListener(name) { handlers.delete(name); }, setPointerCapture() {}, classList: { add() {}, remove() {} } }];
  }));
  view.mapCanvas.cardEls = new Map(Object.entries(cards));
  view.mapCanvas.edgeEls = new Map(); view.relationLines.relationEls = new Map(); view.relationLines.relationHitEls = new Map(); view.relationLines.relationGapEls = new Map(); view.relationLines.placeRelationLabel = () => {};
  view.chat = { hitTest: () => false, setDropHighlight() {}, addTopicReference() {} };
  const changes = [];
  view.mapQueue.enqueue = work => work();
  view.mapWrite.mapChange = async change => { changes.push(change); };
  view.selectionState.canSelectTopics = () => true;
  const stage = { left: 0, top: 0 };
  view.mapCanvas.stageEl = { getBoundingClientRect: () => ({ left: stage.left, top: stage.top }) };
  for (const n of nodes) view.enableDrag(cards[n.id], n);
  const down = (id, x, y) => cards[id].handlers.get('pointerdown')({ target: { closest: () => null }, button: 0, pointerId: 1, clientX: x, clientY: y });
  const fire = (id, name, x, y) => cards[id].handlers.get(name)?.({ type: name, clientX: x, clientY: y });
  const flush = () => { while (frames.length) frames.shift()(); };
  return { view, cards, stage, changes, notes, down, fire, flush };
}

// The same screen spot (the middle of card c) in two layouts: left panel open (zoom 0.25, the stage sits 360px right) and collapsed (zoom 0.41).
for (const [name, zoom, left, shiftAfterPress] of [['left panel open', 0.25, 360, 0], ['left panel collapsed', 0.41, 0, 0], ['panel opens during the drag', 0.25, 0, 180]]) {
  test(`drag hover finds the descendant under the pointer: ${name}`, () => {
    const h = harness();
    h.view.map.viewport.zoom = zoom;
    h.stage.left = left; h.stage.top = 20;
    const seen = [];
    const original = h.view.cardDrop.reparentTargetAt.bind(h.view);
    h.view.cardDrop.reparentTargetAt = (...args) => { const r = original(...args); seen.push(r); return r; };
    const pressX = left + (400 + 140) * zoom, pressY = 20 + 50 * zoom;
    h.down('a', pressX, pressY);
    h.stage.left += shiftAfterPress;
    const overC = [h.stage.left + (800 + 140) * zoom, 20 + 50 * zoom];
    h.fire('a', 'pointermove', ...overC); h.flush();
    assert.equal(seen.at(-1)?.node.id, 'c', 'the pointer is over card c');
    assert.equal(seen.at(-1)?.invalid, true, 'c is a descendant of a');
    h.fire('a', 'pointerup', ...overC);
    assert.equal(h.changes.length, 0, 'nothing is written');
    assert.equal(h.notes.length, 1, 'a notice is shown');
  });
}

test('a card dropped with its middle on its own descendant is refused even when the hover missed it', () => {
  const h = harness();
  h.down('a', 0, 0);
  // The card lands at x=700: its middle (840) is over c (800..1080) but the pointer (its top-left corner, 700) is not.
  h.fire('a', 'pointermove', 300, 0); h.flush();
  assert.equal(h.cards.a.style.left, '700px');
  h.fire('a', 'pointerup', 300, 0);
  assert.equal(h.changes.length, 0, 'nothing is written');
  assert.equal(h.notes.length, 1, 'a notice is shown');
  assert.equal(h.cards.a.style.left, '400px', 'the card goes back');
});

test('a card dropped on empty space is still written', () => {
  const h = harness();
  h.down('a', 0, 0);
  h.fire('a', 'pointermove', 0, 300); h.flush(); h.fire('a', 'pointerup', 0, 300);
  assert.equal(h.changes.length, 1);
  assert.equal(h.notes.length, 0);
});

test('a picked group dropped with a card middle on a descendant of a dragged branch is refused, nothing written', () => {
  const h = harness();
  h.view.selection.toggleMultiSelect();
  h.view.selection.setSelected('a');
  h.view.selection.replaceMulti(['a', 'root']);
  h.view.topicRemoval.selectedRoots = () => [h.view.map.nodes.find(n => n.id === 'a')];
  h.down('a', 0, 0);
  // a lands at x=700: its middle (840) is over c (800..1080), a descendant of a that is not picked.
  h.fire('a', 'pointermove', 300, 0); h.flush();
  h.fire('a', 'pointerup', 300, 0);
  assert.equal(h.changes.length, 0, 'nothing is written');
  assert.equal(h.notes.length, 1, 'a notice is shown');
  assert.equal(h.cards.a.style.left, '400px', 'the cards go back');
});
