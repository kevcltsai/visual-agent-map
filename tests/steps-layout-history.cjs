// 0.25 FG20-06/07/08/10: moved or copied branches, a re-parented branch and a new card are laid out against the
// measured card heights in the same history entry as the change; one AI "Create subtopics" is one undo step.
// Also a child batch (camera framing) and the re-space of quick-research cards against measured heights.
const { test } = require('node:test');
const assert = require('node:assert/strict');
// Obsidian's AbstractInputSuggest stand-in for the parent search field: tests call the subclass's own getSuggestions / selectSuggestion.
const suggests = [];
const { load, fixture, DEFAULT_SETTINGS, obsidian, withExpansionCoordinator, core, topicNote } = require('./support.cjs');
const replay = require('./support-replay.cjs');
const dom = require('./support-dom.cjs');
const { element } = dom;
const WIDTH = 300, GAP = 24;
const MAP = 'Agent Workspace/Topics/map-l/Map.md';

/** A view without a real vault: only the fields the method under test reads. */
function bareView(plugin, extra = {}) {
  const { VisualAgentMapView } = replay.load('experiences/visual-map/view.ts', { obsidian: { ...obsidian, Component: class {}, MarkdownRenderChild: class {} } }, { window: { setTimeout, clearTimeout }, CSS: { escape: s => s } });
  return Object.assign(Object.create(VisualAgentMapView.prototype), { plugin, renderingCard: false, ...extra });
}

/** A view over a fake vault; `spec` is [title, parentTitle|null, x, y] per node, `heights` maps title -> card height. */
async function harness(spec = [['Root', null, 80, 80]], heights = {}) {
  const { repo, app, contents } = fixture('en', { linkIndex: true });
  const settings = { ...DEFAULT_SETTINGS, language: 'en', cliModel: 'gpt-6-luna' };
  repo.settings = settings;
  const mapDoc = { id: 'map-l', title: 'Layout', version: 1, nodes: [], viewport: { x: 0, y: 0, zoom: 1 } };
  await repo.ensureTopicFolders('Agent Workspace/Topics/map-l');
  const byTitle = new Map();
  for (const [title, parentTitle, x, y] of spec) {
    const node = await repo.createNote(title, 'gpt-6-luna', mapDoc, MAP, 'workspace');
    Object.assign(node, { parentId: parentTitle ? byTitle.get(parentTitle).id : null, x, y });
    byTitle.set(title, node);
    mapDoc.nodes.push(node);
  }
  await app.vault.create(MAP, core.serializeMap(mapDoc));
  await repo.rebuildDerivedData();
  const Base = dom.makeModal();
  class Modal extends Base { open() { super.open(); dom.dismiss(this); } }
  const { VisualAgentMapView } = load('main.ts', { obsidian: { ...obsidian, AbstractInputSuggest: class { constructor(app, input) { this.inputEl = input; suggests.push(this); } close() {} }, Modal, Notice: dom.makeNotice([]) } }, { createFragment: dom.createFragment, createSvg: tag => ({ tag, attrs: {}, classes: [], children: [], setAttribute(n, v) { this.attrs[n] = v; }, addClass(n) { this.classes.push(n); }, appendChild(c) { this.children.push(c); } }) });
  const plugin = withExpansionCoordinator({
    repo, settings, running: new Set(), logs: { appendLog() {} }, rebuildDerivedData: () => repo.rebuildDerivedData(), expansionBatches: new Map(), releaseOutline() {}, setOutlineActive() {}, detailsShown: () => false
  });
  const view = new VisualAgentMapView({ app }, plugin);
  view.path = MAP; view.map = await repo.readMap(MAP); view.contentEl = element('div'); view.mapCanvas.stageEl = element('div');
  const focused = [];
  view.mapCamera.focusNode = node => focused.push(node.id); view.openDetails = () => {}; view.render = () => {};
  view.mapWrite.hydrate = async () => { view.notes = new Map(await Promise.all(view.map.nodes.map(async n => [n.id, await repo.readNote(n.path)]))); };
  await view.mapWrite.hydrate();
  const titleOf = id => view.notes.get(id)?.title ?? view.map.nodes.find(n => n.id === id)?.path;
  view.mapLayout.cardHeightOf = id => heights[titleOf(id)] ?? 180;
  const node = title => view.map.nodes.find(n => view.notes.get(n.id)?.title === title);
  const notesIn = folder => [...contents.keys()].filter(p => p.startsWith(`Agent Workspace/Topics/map-l/${folder}/`) && p.endsWith('.md'));
  const orphans = () => notesIn('Notes').filter(p => /agent-map-id: map-l/.test(contents.get(p)) && !view.map.nodes.some(n => n.path === p));
  const positions = () => JSON.stringify(view.map.nodes.map(n => [n.id, n.parentId, n.x, n.y]));
  const overlaps = () => {
    const found = [];
    for (const a of view.map.nodes) for (const b of view.map.nodes) {
      if (a.id >= b.id) continue;
      const ha = view.mapLayout.cardHeightOf(a.id), hb = view.mapLayout.cardHeightOf(b.id);
      if (Math.abs(a.x - b.x) < WIDTH && a.y < b.y + hb && b.y < a.y + ha) found.push([titleOf(a.id), titleOf(b.id)]);
    }
    return found;
  };
  const undoAll = async () => { while (view.history.canUndo) await view.historyTravel.travel(false); };
  return { repo, app, contents, view, node, notesIn, orphans, positions, overlaps, focused, titleOf, undoAll };
}

test('History: collapseSince runs undo newest first, redo oldest first, and is skipped after clear() or for fewer than two entries', async () => {
  const { History } = load('map-history.ts');
  const log = [];
  const entry = name => ({ undo: async () => { log.push(`u${name}`); }, redo: async () => { log.push(`r${name}`); } });
  const h = new History();
  h.push(entry('A'));
  const mark = h.mark();
  h.push(entry('B')); h.push(entry('C')); h.push(entry('D'));
  h.collapseSince(mark, 'batch');
  assert.equal(h.undoEntry.label, 'batch');
  const first = h.undo(); await first.undo();
  assert.deepEqual(log, ['uD', 'uC', 'uB']);
  assert.equal(h.undoEntry && h.canUndo, true, 'A is still its own entry');
  log.length = 0;
  const again = h.redo(); await again.redo();
  assert.deepEqual(log, ['rB', 'rC', 'rD']);
  // cleared in between: nothing collapses, the surviving entries stay separate
  const c = new History();
  const m = c.mark();
  c.push(entry('X')); c.clear(); c.push(entry('Y')); c.push(entry('Z'));
  c.collapseSince(m);
  c.undo(); c.undo();
  assert.equal(c.canUndo, false, 'Y and Z were two entries');
  // fewer than two entries: left as they are
  const s = new History(); const m2 = s.mark(); const only = entry('S'); s.push(only);
  s.collapseSince(m2, 'x');
  assert.equal(s.undoEntry, only);
  // a push after the mark also clears redo
  const r = new History(); r.push(entry('P')); r.undo(); const m3 = r.mark(); r.push(entry('Q')); r.push(entry('R')); r.collapseSince(m3);
  assert.equal(r.canRedo, false);
});

test('FG20-08: a new child is placed below a 400px sibling, a new root below the lowest root, one history entry each', async () => {
  const h = await harness([['Root', null, 80, 80], ['Tall', 'Root', 420, 80], ['Other', null, 80, 600]], { Tall: 400, Root: 180, Other: 180 });
  const before = h.positions();
  await h.view.topicCreate.addNode(h.node('Root'), 'Second');
  const second = h.node('Second');
  assert.deepEqual(h.overlaps(), [], 'no card on top of another');
  assert.equal(second.parentId, h.node('Root').id);
  assert.ok(second.y >= 80 + 400 + GAP, `Second starts below Tall (y=${second.y})`);
  await h.view.topicCreate.addNode(h.node('Root'), 'Third');
  assert.deepEqual(h.overlaps(), []);
  await h.view.topicCreate.addNode(null, 'Fresh root');
  const fresh = h.node('Fresh root');
  assert.equal(fresh.x, 80);
  assert.equal(fresh.y, 600 + 180 + GAP, 'below the lowest existing root');
  assert.deepEqual(h.overlaps(), []);
  // exactly one history entry per add
  await h.view.historyTravel.travel(false);
  assert.equal(h.node('Fresh root'), undefined); assert.ok(h.node('Third'));
  await h.view.historyTravel.travel(false);
  assert.equal(h.node('Third'), undefined); assert.ok(h.node('Second'));
  await h.view.historyTravel.travel(false);
  assert.equal(h.view.history.canUndo, false);
  assert.equal(h.positions(), before);
  assert.deepEqual(h.orphans(), []);
});

test('FG20-08: addNode with focus=false returns before focusNode and with focus=true focuses the laid-out card', async () => {
  const h = await harness();
  await h.view.topicCreate.addNode(h.node('Root'), 'Quiet', true, false);
  assert.deepEqual(h.focused, []);
  await h.view.topicCreate.addNode(h.node('Root'), 'Loud');
  assert.deepEqual(h.focused, [h.node('Loud').id]);
});

test('FG20-06: Move to... lays the moved branches out clear of the target\'s children; one undo restores the old positions', async () => {
  const spec = [['Root', null, 80, 80], ['Target', 'Root', 420, 80], ['Kid1', 'Target', 760, 80], ['Kid2', 'Target', 760, 304],
    ['Src', 'Root', 420, 700], ['Leaf1', 'Src', 760, 700], ['Leaf2', 'Src', 760, 924], ['Solo', 'Root', 420, 1200]];
  const h = await harness(spec, { Kid1: 200, Kid2: 200, Leaf1: 300, Leaf2: 300, Solo: 250 });
  const before = h.positions();
  h.view.selection.replaceMulti([h.node('Src').id, h.node('Solo').id]);
  h.view.runAvailability.mergeUnlocked = () => true;
  await h.view.topicMove.moveBranches(h.view.topicRemoval.selectedRoots(), h.node('Target'));
  assert.equal(h.node('Src').parentId, h.node('Target').id);
  assert.equal(h.node('Leaf1').parentId, h.node('Src').id);
  assert.deepEqual(h.overlaps(), []);
  assert.ok(h.node('Leaf1').x > h.node('Target').x, 'descendants moved with their root');
  assert.equal(h.node('Kid1').y, 80, 'existing children stay put'); assert.equal(h.node('Kid2').y, 304);
  assert.equal(h.view.selection.state.multiSelected.size, 0);
  await h.view.historyTravel.travel(false);
  assert.equal(h.positions(), before, 'one undo restores parents and positions');
  assert.equal(h.view.history.canUndo, false, 'one history entry');
});

test('FG20-06: Copy to... lays the copies out clear of the target\'s children; one undo removes them all', async () => {
  const spec = [['Root', null, 80, 80], ['Target', 'Root', 420, 80], ['Kid1', 'Target', 760, 80], ['Kid2', 'Target', 760, 304],
    ['Src', 'Root', 420, 700], ['Leaf', 'Src', 760, 700]];
  const h = await harness(spec, { Kid1: 200, Kid2: 200, Leaf: 300, Src: 200 });
  h.view.selection.replaceMulti([h.node('Src').id]);
  h.view.runAvailability.mergeUnlocked = () => true;
  const count = h.view.map.nodes.length;
  await h.view.topicMove.copySelected(h.node('Target'));
  assert.equal(h.view.map.nodes.length, count + 2);
  const copies = h.view.map.nodes.filter(n => !spec.some(s => h.titleOf(n.id) === s[0]));
  assert.equal(copies.length, 2);
  // copies get measured as the median height of rendered cards (180 here is the fake); give them real heights
  h.view.mapLayout.cardHeightOf = id => ({ Kid1: 200, Kid2: 200, Leaf: 300, Src: 200 })[h.titleOf(id)] ?? 200;
  assert.deepEqual(h.overlaps(), []);
  for (const copy of copies) assert.ok(copy.x >= h.node('Target').x + 300, 'under the target');
  await h.view.historyTravel.travel(false);
  assert.equal(h.view.map.nodes.length, count);
  assert.equal(h.view.history.canUndo, false, 'one history entry');
  assert.deepEqual(h.orphans(), []);
  await h.view.historyTravel.travel(true);
  assert.equal(h.view.map.nodes.length, count + 2);
  assert.deepEqual(h.overlaps(), []);
});

test('FG20-07: This card > choosing a parent re-lays out the moved subtree at once; one undo restores it (decision 40)', async () => {
  const spec = [['R1', null, 80, 80]];
  for (let i = 1; i <= 7; i++) spec.push([`L${i}`, i === 1 ? 'R1' : `L${i - 1}`, 80 + 340 * i, 80]);
  spec.push(['R2', null, 80, 600], ['R2kid', 'R2', 420, 600]);
  const h = await harness(spec, { R2kid: 250, R2: 250 });
  const before = h.positions();
  const panel = element('div');
  h.view.runAvailability.mergeUnlocked = () => true;
  h.view.mapQueue.enqueue = fn => fn();
  h.view.renderInspector(panel, h.node('L4'));
  const field = dom.findAll(panel, i => i.tag === 'input' && i.attrs['aria-label'] === 'Parent card')[0];
  const suggest = suggests.find(item => item.inputEl === field);
  field.value = 'R2'; field.fire('input');
  const row = suggest.getSuggestions('R2').find(item => item.id === h.node('R2').id);
  assert.ok(row, 'the parent search lists R2');
  assert.equal(dom.findAll(panel, i => i.tag === 'button').find(b => b.text === 'Apply'), undefined, 'there is no Apply button');
  suggest.selectSuggestion(row, {});
  await dom.tick();
  await dom.tick();
  assert.equal(h.node('L4').parentId, h.node('R2').id);
  assert.deepEqual(h.overlaps(), []);
  assert.ok(h.node('L5').x > h.node('L4').x && h.node('L7').x > h.node('L6').x, 'descendants keep their column order');
  assert.ok(h.node('L4').x > h.node('R2').x && h.node('L4').x < h.node('R2').x + 400, 'the branch sits one column right of its new parent');
  await h.view.historyTravel.travel(false);
  assert.equal(h.positions(), before);
  assert.equal(h.view.history.canUndo, false, 'one history entry');
});

test('FG20-07: choosing no parent makes the branch a new tree below everything at once, without overlap (decision 40)', async () => {
  const h = await harness([['R1', null, 80, 80], ['A', 'R1', 420, 80], ['A1', 'A', 760, 80]], { A: 200, A1: 200, R1: 200 });
  const panel = element('div');
  h.view.runAvailability.mergeUnlocked = () => true;
  h.view.mapQueue.enqueue = fn => fn();
  h.view.renderInspector(panel, h.node('A'));
  const field = dom.findAll(panel, i => i.tag === 'input' && i.attrs['aria-label'] === 'Parent card')[0];
  const suggest = suggests.find(item => item.inputEl === field);
  field.value = 'A'; field.fire('input');
  suggest.selectSuggestion(suggest.getSuggestions('A').at(-1), {});
  await dom.tick(); await dom.tick();
  assert.equal(h.node('A').parentId, null);
  assert.deepEqual(h.overlaps(), []);
  assert.ok(h.node('A').y >= 80 + 200, 'below the remaining root');
  assert.equal(h.node('A1').parentId, h.node('A').id);
  await h.view.historyTravel.travel(false);
  assert.equal(h.node('A').parentId, h.node('R1').id); assert.equal(h.node('A').x, 420);
});




test('FG20-08: a new child goes after its siblings and clears a cousin tree below them (no new overlap)', async () => {
  const h = await harness([['A', null, 80, 80], ['A1', 'A', 440, 400], ['B', null, 80, 900], ['B1', 'B', 440, 604]], { A1: 180, B1: 180, A: 180, B: 180 });
  await h.view.topicCreate.addNode(h.node('A'), 'New');
  assert.deepEqual(h.overlaps(), []);
  assert.ok(h.node('New').y >= 400 + 180 + GAP, 'after its sibling, not in the gap above it');
});



test('after quick research the untouched batch cards are re-spaced against measured heights; a dragged card and siblings stay', async () => {
  const mk = (id, parentId, x, y) => ({ id, path: `${id}.md`, parentId, x, y, collapsed: false });
  const nodes = [mk('p', null, 0, 0), mk('s', 'p', 340, 0), mk('c1', 'p', 340, 220), mk('c2', 'p', 340, 440), mk('c3', 'p', 340, 660)];
  const heights = { p: 180, s: 180, c1: 180, c2: 180, c3: 180 };
  const writes = [];
  const view = bareView({ mutate: async fn => fn(), repo: { updateMap: async (p, fn) => { const doc = { nodes: JSON.parse(JSON.stringify(view.map.nodes)) }; fn(doc); writes.push(doc.nodes); } } },
    { map: { nodes }, closed: false, path: 'Map.md' });
  Object.assign(view.mapLayout, { cardHeightOf: id => heights[id] });
  const placed = new Map(['c1', 'c2', 'c3'].map(id => [id, { x: 340, y: nodes.find(n => n.id === id).y }]));
  Object.assign(heights, { c1: 500, c2: 500, c3: 500 }); // research filled the cards
  nodes.find(n => n.id === 'c3').y = 1234; // the user dragged c3
  await view.researchRun.respaceBatch(nodes[0], placed);
  assert.equal(writes.length, 1, 'one Map.md write');
  const by = Object.fromEntries(view.map.nodes.map(n => [n.id, n]));
  assert.equal(by.c3.y, 1234, 'dragged card stays');
  assert.equal(by.s.y, 0, 'sibling stays');
  const flow = ['s', 'c1', 'c2'].map(id => by[id]).sort((a, b) => a.y - b.y);
  for (let i = 1; i < flow.length; i++) assert.ok(flow[i].y >= flow[i - 1].y + heights[flow[i - 1].id], `no overlap ${flow[i - 1].id}/${flow[i].id}`);
  await view.researchRun.respaceBatch(nodes[0], placed);
  assert.equal(writes.length, 1, 'a second pass with nothing left to move writes nothing');
});


test('re-space race: a drag queued before the re-space wins, and memory and disk stay identical (so the next mapChange sees no conflict)', async () => {
  const mk = (id, parentId, x, y) => ({ id, path: `${id}.md`, parentId, x, y, collapsed: false });
  const nodes = [mk('p', null, 0, 0), mk('c1', 'p', 340, 0), mk('c2', 'p', 340, 220)];
  const disk = { nodes: JSON.parse(JSON.stringify(nodes)) };
  let chain = Promise.resolve();
  const plugin = { mutate: fn => { const run = chain.then(fn); chain = run.catch(() => {}); return run; }, repo: { updateMap: async (_p, fn) => { fn(disk); } } };
  const view = bareView(plugin, { map: { nodes }, closed: false, path: 'Map.md' });
  Object.assign(view.mapLayout, { cardHeightOf: () => 500 });
  const placed = new Map([['c1', { x: 340, y: 0 }], ['c2', { x: 340, y: 220 }]]);
  // The user drags c2: the drag is queued first and lands in memory and on disk before the re-space runs.
  const drag = plugin.mutate(async () => { nodes[2].y = 900; disk.nodes[2].y = 900; });
  await Promise.all([drag, view.researchRun.respaceBatch(nodes[0], placed)]);
  assert.equal(view.map.nodes[2].y, 900, 'the dragged card keeps its position');
  assert.equal(disk.nodes[2].y, 900);
  assert.deepEqual(JSON.parse(JSON.stringify(view.map.nodes)), disk.nodes, 'memory equals disk: mapChange raises no conflict dialog and keeps history');
});

test('History (chat 04, chat 05): a group holds back every entry pushed inside ownWrites past the 80-entry cap and hands them back in order; a push outside it is its own step; clear() empties it', async () => {
  const { History } = load('map-history.ts');
  const entry = label => ({ label, undo: async () => {}, redo: async () => {} });
  const h = new History(); const earlier = entry('earlier'); h.push(earlier);
  h.openGroup();
  await h.ownWrites(async () => { for (let i = 0; i < 90; i++) h.push(entry(`e${i}`)); });
  assert.equal(h.undoEntry, earlier, 'grouped entries are not undo steps of their own');
  const outside = entry('outside'); h.push(outside); assert.equal(h.undoEntry, outside, 'a push outside ownWrites (another job\'s) is not held back'); h.undo();
  const taken = h.closeGroup();
  assert.deepEqual([...taken].map(e => e.label), Array.from({ length: 90 }, (_, i) => `e${i}`));
  assert.equal(h.undoEntry, earlier);
  h.push(entry('after')); assert.equal(h.undoEntry.label, 'after', 'a closed group no longer holds anything back');
  const c = new History(); c.openGroup(); await c.ownWrites(async () => { c.push(entry('old map')); c.clear(); c.push(entry('new map')); });
  assert.deepEqual([...c.closeGroup()].map(e => e.label), ['new map'], 'what was collected before clear() is gone with that history');
  assert.equal(new History().closeGroup().length, 0, 'no group: nothing');
});

const SIBLINGS = [['Root', null, 80, 80], ['A', 'Root', 420, 80], ['B', 'Root', 420, 304], ['C', 'Root', 420, 528], ['D', 'Root', 420, 752]];
const childTitles = h => Array.from(h.view.map.nodes.filter(n => n.parentId === h.node('Root').id).sort((a, b) => a.y - b.y).map(n => h.titleOf(n.id)));

test('persona 11: a card dragged above its siblings keeps that place after Auto layout', async () => {
  const h = await harness(SIBLINGS);
  await h.view.mapWrite.mapChange(map => h.view.topicMove.placeDroppedCard(map, map.nodes.find(n => n.id === h.node('D').id), { x: 420, y: 0 }));
  assert.deepEqual(childTitles(h), ['D', 'A', 'B', 'C'], 'the drop itself');
  await h.view.mapWrite.mapChange(map => h.view.mapLayout.arrangeAll(map));
  assert.deepEqual(childTitles(h), ['D', 'A', 'B', 'C'], 'Auto layout lays the cards out in the new order');
  await h.undoAll();
  assert.deepEqual(childTitles(h), ['A', 'B', 'C', 'D'], 'one undo puts it back');
});

test('persona 11: dropping a card where it already sits, or in the middle, changes only what moved', async () => {
  const h = await harness(SIBLINGS);
  await h.view.mapWrite.mapChange(map => h.view.topicMove.placeDroppedCard(map, map.nodes.find(n => n.id === h.node('D').id), { x: 430, y: 760 }));
  assert.deepEqual(Array.from(h.view.map.nodes, n => h.titleOf(n.id)), ['Root', 'A', 'B', 'C', 'D'], 'array order untouched');
  await h.view.mapWrite.mapChange(map => h.view.topicMove.placeDroppedCard(map, map.nodes.find(n => n.id === h.node('A').id), { x: 420, y: 400 }));
  await h.view.mapWrite.mapChange(map => h.view.mapLayout.arrangeAll(map));
  assert.deepEqual(childTitles(h), ['B', 'A', 'C', 'D']);
});

test('persona 11: a card dropped on empty canvas, away from its siblings, keeps its place in the order', async () => {
  const h = await harness(SIBLINGS);
  await h.view.mapWrite.mapChange(map => h.view.topicMove.placeDroppedCard(map, map.nodes.find(n => n.id === h.node('D').id), { x: 1500, y: 0 }));
  await h.view.mapWrite.mapChange(map => h.view.topicMove.placeDroppedCard(map, map.nodes.find(n => n.id === h.node('A').id), { x: 420, y: 3000 }));
  assert.deepEqual(Array.from(h.view.map.nodes, n => h.titleOf(n.id)), ['Root', 'A', 'B', 'C', 'D'], 'array order untouched');
});

const kidOrder = h => Array.from(h.view.map.nodes.filter(n => n.parentId === h.node('Root').id).map(n => h.titleOf(n.id)));
const dropAt = (h, title, x, y) => h.view.mapWrite.mapChange(map => h.view.topicMove.placeDroppedCard(map, map.nodes.find(n => n.id === h.node(title).id), { x, y }));

for (const direction of ['radial', 'timeline', 'fishbone']) {
  test(`drag reorder (${direction}): a card dropped above a sibling takes its place in the array, survives Auto layout, one undo restores order and position`, async () => {
    const h = await harness(SIBLINGS);
    await h.view.mapWrite.mapChange(map => { map.layout = { direction }; });
    const origin = { x: h.node('D').x, y: h.node('D').y };
    await dropAt(h, 'D', 420, 0);
    assert.deepEqual(kidOrder(h), ['D', 'A', 'B', 'C']);
    await h.view.mapWrite.mapChange(map => h.view.mapLayout.arrangeAll(map));
    assert.deepEqual(kidOrder(h), ['D', 'A', 'B', 'C'], 'Auto layout keeps the order');
    await h.view.historyTravel.travel(false); await h.view.historyTravel.travel(false);
    assert.deepEqual(kidOrder(h), ['A', 'B', 'C', 'D'], 'undo restores the order');
    assert.deepEqual({ x: h.node('D').x, y: h.node('D').y }, origin, 'and the position');
  });
}

test('drag reorder (radial): a drop that crosses no sibling leaves the array alone; a drop into the middle lands between', async () => {
  const h = await harness(SIBLINGS);
  await h.view.mapWrite.mapChange(map => { map.layout = { direction: 'radial' }; });
  await dropAt(h, 'D', 430, 770);
  assert.deepEqual(kidOrder(h), ['A', 'B', 'C', 'D']);
  await dropAt(h, 'A', 420, 400);
  assert.deepEqual(kidOrder(h), ['B', 'A', 'C', 'D']);
  await dropAt(h, 'D', 420, 5000);
  assert.deepEqual(kidOrder(h), ['B', 'A', 'C', 'D'], 'dropped below everything it already is below: no change');
  await dropAt(h, 'A', 420, 9000);
  assert.deepEqual(kidOrder(h), ['B', 'C', 'D', 'A'], 'dropped below the last one');
});

const BAL = [['Root', null, 80, 80], ['A', 'Root', 420, 80], ['B', 'Root', 420, 304], ['L1', 'Root', -300, 80], ['L2', 'Root', -300, 304], ['C', 'Root', 420, 528]];

test('drag reorder (balanced): only the siblings on the card\'s own side are reordered; the other side keeps its order, Auto layout keeps both', async () => {
  const h = await harness(BAL);
  await h.view.mapWrite.mapChange(map => { map.layout = { direction: 'balanced' }; });
  await dropAt(h, 'C', 420, 0);
  const right = kidOrder(h).filter(t => !t.startsWith('L'));
  const left = kidOrder(h).filter(t => t.startsWith('L'));
  assert.deepEqual(right, ['C', 'A', 'B']);
  assert.deepEqual(left, ['L1', 'L2']);
  await h.view.mapWrite.mapChange(map => h.view.mapLayout.arrangeAll(map));
  assert.deepEqual(kidOrder(h).filter(t => !t.startsWith('L')), ['C', 'A', 'B'], 'right side order after Auto layout');
  assert.deepEqual(kidOrder(h).filter(t => t.startsWith('L')), ['L1', 'L2']);
  await h.undoAll();
  assert.deepEqual(kidOrder(h).filter(t => !t.startsWith('L')), ['A', 'B', 'C']);
});

test('drag reorder (balanced): dragging one left card below its left sibling does not touch the right side', async () => {
  const h = await harness(BAL);
  await h.view.mapWrite.mapChange(map => { map.layout = { direction: 'balanced' }; });
  const before = kidOrder(h);
  await dropAt(h, 'L1', -300, 900);
  assert.deepEqual(kidOrder(h).filter(t => !t.startsWith('L')), ['A', 'B', 'C']);
  assert.deepEqual(kidOrder(h).filter(t => t.startsWith('L')), ['L2', 'L1']);
  assert.notDeepEqual(kidOrder(h), before);
});

const groupDrop = (h, titles, dx, dy) => {
  const origins = new Map(titles.map(t => [h.node(t).id, { x: h.node(t).x, y: h.node(t).y }]));
  return h.view.mapWrite.mapChange(h.view.cardDrop.groupDropEdit(origins, dx, dy));
};

for (const direction of ['radial', 'timeline', 'fishbone']) {
  test(`group drag reorder (${direction}): two picked cards dropped above the others keep their relative order, survive Auto layout, one undo restores`, async () => {
    const h = await harness(SIBLINGS);
    await h.view.mapWrite.mapChange(map => { map.layout = { direction }; });
    const origin = ['C', 'D'].map(t => ({ x: h.node(t).x, y: h.node(t).y }));
    await groupDrop(h, ['C', 'D'], 0, -800);
    assert.deepEqual(kidOrder(h), ['C', 'D', 'A', 'B']);
    await h.view.mapWrite.mapChange(map => h.view.mapLayout.arrangeAll(map));
    assert.deepEqual(kidOrder(h), ['C', 'D', 'A', 'B'], 'Auto layout keeps the order');
    await h.view.historyTravel.travel(false); await h.view.historyTravel.travel(false);
    assert.deepEqual(kidOrder(h), ['A', 'B', 'C', 'D'], 'one undo (plus the layout) restores the order');
    assert.deepEqual(['C', 'D'].map(t => ({ x: h.node(t).x, y: h.node(t).y })), origin, 'and the positions');
  });
}

test('group drag reorder (radial): dropped below the last sibling keeps the pair in order; a drop that crosses nothing changes nothing', async () => {
  const h = await harness(SIBLINGS);
  await h.view.mapWrite.mapChange(map => { map.layout = { direction: 'radial' }; });
  await groupDrop(h, ['A', 'B'], 0, 30);
  assert.deepEqual(kidOrder(h), ['A', 'B', 'C', 'D'], 'no sibling crossed');
  await groupDrop(h, ['A', 'B'], 0, 2000);
  assert.deepEqual(kidOrder(h), ['C', 'D', 'A', 'B']);
});

test('group drag reorder (balanced): picked right cards reorder on their side only; the left side keeps its order', async () => {
  const h = await harness(BAL);
  await h.view.mapWrite.mapChange(map => { map.layout = { direction: 'balanced' }; });
  await groupDrop(h, ['B', 'C'], 0, -600);
  assert.deepEqual(kidOrder(h).filter(t => !t.startsWith('L')), ['B', 'C', 'A']);
  assert.deepEqual(kidOrder(h).filter(t => t.startsWith('L')), ['L1', 'L2']);
  await h.view.mapWrite.mapChange(map => h.view.mapLayout.arrangeAll(map));
  assert.deepEqual(kidOrder(h).filter(t => !t.startsWith('L')), ['B', 'C', 'A'], 'Auto layout keeps it');
});

test('group drag (right map): picked cards dropped in their lane take their on-screen places; dropped off the lane only move', async () => {
  const h = await harness(SIBLINGS);
  await groupDrop(h, ['C', 'D'], 0, -800);
  assert.deepEqual(kidOrder(h), ['C', 'D', 'A', 'B']);
  const far = await harness(SIBLINGS);
  await groupDrop(far, ['C', 'D'], 3000, -800);
  assert.deepEqual(kidOrder(far), ['A', 'B', 'C', 'D']);
});

test('balanced reading order: presentation and search follow the book order (right half, then left); a right map stays by y', async () => {
  const { bookReadingOrder } = load('experiences/visual-map/presentation-order.ts');
  const h = await harness(BAL);
  await h.view.mapWrite.mapChange(map => { map.layout = { direction: 'balanced' }; });
  h.view.keyboardNav.canvasNodes = () => h.view.map.nodes;
  h.view.mapFind.mapSearch = { query: '' };
  const book = Array.from(bookReadingOrder(h.view.map));
  assert.deepEqual(book.map(id => h.titleOf(id)), ['Root', 'A', 'B', 'C', 'L1', 'L2']);
  assert.deepEqual(Array.from(h.view.presentationSession.presentationOrder()), book, 'presentation == book');
  assert.deepEqual(Array.from(h.view.mapFind.mapSearchResult().order), book, 'search == book');
  const r = await harness(BAL);
  r.view.keyboardNav.canvasNodes = () => r.view.map.nodes;
  r.view.mapFind.mapSearch = { query: '' };
  const byY = ['Root', 'L1', 'A', 'L2', 'B', 'C'];
  assert.deepEqual(Array.from(r.view.presentationSession.presentationOrder(), id => r.titleOf(id)), byY);
  assert.deepEqual(Array.from(r.view.mapFind.mapSearchResult().order, id => r.titleOf(id)), byY);
});

test('drag reorder (radial): a drag into a different parent (reparent) still puts the card last under the new parent', async () => {
  const h = await harness([...SIBLINGS, ['A1', 'A', 600, 80]]);
  await h.view.mapWrite.mapChange(map => { map.layout = { direction: 'radial' }; });
  await h.view.topicMove.moveTopic(h.node('D'), h.node('A'));
  const kids = Array.from(h.view.map.nodes.filter(n => n.parentId === h.node('A').id).map(n => h.titleOf(n.id)));
  assert.deepEqual(kids, ['A1', 'D']);
  assert.deepEqual(kidOrder(h), ['A', 'B', 'C']);
});

test('drag reorder: a right-direction map is unchanged by the new rule, and a drop with no parent does not throw', async () => {
  const h = await harness(SIBLINGS);
  await dropAt(h, 'Root', 90, 90);
  assert.deepEqual(kidOrder(h), ['A', 'B', 'C', 'D']);
});

test('persona 11: Alt+arrow trades places with the sibling, stays after Auto layout, is one undo, and stops at the ends', async () => {
  const h = await harness(SIBLINGS);
  await h.view.topicMove.shiftSiblingByKey(h.node('D'), -1);
  assert.deepEqual(childTitles(h), ['A', 'B', 'D', 'C']);
  await h.view.mapWrite.mapChange(map => h.view.mapLayout.arrangeAll(map));
  assert.deepEqual(childTitles(h), ['A', 'B', 'D', 'C'], 'the new order survives Auto layout');
  await h.view.historyTravel.travel(false); await h.view.historyTravel.travel(false);
  assert.deepEqual(childTitles(h), ['A', 'B', 'C', 'D'], 'one undo for the move');
  const before = h.positions();
  await h.view.topicMove.shiftSiblingByKey(h.node('A'), -1);
  await h.view.topicMove.shiftSiblingByKey(h.node('D'), 1);
  await h.view.topicMove.shiftSiblingByKey(h.node('Root'), 1);
  assert.equal(h.positions(), before, 'first/last/root: nothing written');
  await h.view.topicMove.shiftSiblingByKey(h.node('A'), 1);
  assert.deepEqual(childTitles(h), ['B', 'A', 'C', 'D']);
});

test('persona 11: shiftSibling moves only siblings and returns the same array when nothing moves', () => {
  const { shiftSibling } = load('map-layout.ts');
  const nodes = [{ id: 'r', parentId: null }, { id: 'a', parentId: 'r' }, { id: 'x', parentId: 'a' }, { id: 'b', parentId: 'r' }, { id: 'c', parentId: 'r' }];
  assert.deepEqual(shiftSibling(nodes, 'c', -1).map(n => n.id), ['r', 'a', 'x', 'c', 'b']);
  assert.deepEqual(shiftSibling(nodes, 'a', 1).map(n => n.id), ['r', 'b', 'x', 'a', 'c']);
  for (const [id, offset] of [['a', -1], ['c', 1], ['r', 1], ['zz', 1]]) assert.equal(shiftSibling(nodes, id, offset), nodes);
});

test('persona 23: orderSiblings puts the listed children in the given order among the places they hold, and returns the same array when nothing changes', () => {
  const { orderSiblings } = load('map-layout.ts');
  const nodes = [{ id: 'r', parentId: null }, { id: 'a', parentId: 'r' }, { id: 'x', parentId: 'a' }, { id: 'b', parentId: 'r' }, { id: 'y', parentId: 'q' }, { id: 'c', parentId: 'r' }, { id: 'd', parentId: 'r' }];
  assert.deepEqual(orderSiblings(nodes, 'r', ['d', 'c', 'b', 'a']).map(n => n.id), ['r', 'd', 'x', 'c', 'y', 'b', 'a']);
  assert.deepEqual(orderSiblings(nodes, 'r', ['c', 'a']).map(n => n.id), ['r', 'c', 'x', 'b', 'y', 'a', 'd'], 'a subset trades only its own places');
  for (const ids of [['a', 'b', 'c', 'd'], ['a', 'c'], ['a'], ['a', 'x'], ['a', 'a'], ['a', 'zz']]) assert.equal(orderSiblings(nodes, 'r', ids), nodes, ids.join());
});

test('History.remove takes one named entry out wherever it is: the middle of the undo stack, the redo stack, or nowhere', async () => {
  const { History } = load('map-history.ts');
  const e = label => ({ label, undo: async () => {}, redo: async () => {} });
  const h = new History();
  const [a, b, c, other] = ['a', 'b', 'c', 'x'].map(e);
  h.push(a); h.push(b); h.push(c);
  assert.equal(h.remove(b), true);
  assert.equal(h.undo(), c);
  assert.equal(h.undo(), a);
  assert.equal(h.canUndo, false);
  assert.equal(h.remove(c), true, 'in the redo stack');
  assert.equal(h.redo(), a);
  assert.equal(h.remove(other), false);
  assert.equal(h.canRedo, false);
});

test('joinCardUndo: undo runs the cards newest first, skips the ones changed since and names them; redo goes oldest first; all changed is an error', async () => {
  const { joinCardUndo, runCardUndo, reverseCardUndo } = load('map-history.ts');
  const log = [], changed = new Set();
  const item = name => ({ name, undo: async () => { if (changed.has(name)) throw new Error('changed'); log.push(`undo ${name}`); }, redo: async () => { if (changed.has(name)) throw new Error('changed'); log.push(`redo ${name}`); } });
  const items = ['A', 'B', 'C'].map(item);
  const entry = joinCardUndo(items, 'proofread');
  assert.equal(entry.label, 'proofread');
  changed.add('B');
  await entry.undo();
  assert.deepEqual(log, ['undo C', 'undo A']);
  assert.deepEqual([...entry.skipped], ['B']);
  log.length = 0; changed.clear();
  await entry.redo();
  assert.deepEqual(log, ['redo A', 'redo C'], 'what the undo left alone is not redone: the user had taken it back');
  assert.deepEqual([...entry.skipped], []);
  ['A', 'B', 'C'].forEach(name => changed.add(name));
  await assert.rejects(entry.undo());
  assert.deepEqual([...entry.skipped], ['C', 'A']);
  await joinCardUndo([], 'none').undo();
  changed.clear(); log.length = 0;
  const reverse = reverseCardUndo(items[0]);
  await reverse.undo(); await reverse.redo();
  assert.deepEqual(log, ['redo A', 'undo A']);
  const part = await runCardUndo(items);
  assert.deepEqual([...part.done.map(x => x.name)], ['C', 'B', 'A']);
});

test('joinCardUndo (B3): a quiet item is bookkeeping, not a card: when every card changed since, the step throws, the quiet item does not run, and nothing says it is done', async () => {
  const { joinCardUndo } = load('map-history.ts');
  const log = [], changed = new Set(['A', 'B']);
  const item = name => ({ name, undo: async () => { if (changed.has(name)) throw new Error('changed'); log.push(`undo ${name}`); }, redo: async () => { log.push(`redo ${name}`); } });
  const owed = { name: 'run', quiet: true, undo: async () => { log.push('undo owed'); }, redo: async () => { log.push('redo owed'); } };
  const entry = joinCardUndo([item('A'), item('B'), owed], 'rewrite');
  await assert.rejects(entry.undo(), /Nothing was changed|沒有改動/);
  assert.deepEqual(log, [], 'the quiet item did not run');
  changed.delete('A');
  await entry.undo();
  assert.deepEqual(log, ['undo A', 'undo owed']);
  assert.deepEqual([...entry.skipped], ['B'], 'only cards are named');
  log.length = 0;
  await entry.redo();
  assert.deepEqual(log, ['redo A', 'redo owed']);
});

test('a card let go on top of another stops at the nearest free place: the others stay, one undo takes it back', async () => {
  const h = await harness(SIBLINGS);
  const before = h.positions();
  const others = () => ['Root', 'A', 'B', 'C'].map(title => [h.node(title).x, h.node(title).y]);
  const stood = others();
  const at = { x: h.node('B').x + 150, y: h.node('B').y + 20 };
  const clear = h.view.mapLayout.clearOffset(h.view.map, new Map([[h.node('D').id, at]]));
  assert.notDeepEqual([clear.x, clear.y], [0, 0]);
  await h.view.mapWrite.mapChange(h.view.cardDrop.cardDropEdit(h.node('D').id, at, at.x + WIDTH / 2));
  assert.deepEqual(h.overlaps(), []);
  assert.deepEqual(others(), stood, 'no other card moved');
  assert.deepEqual([h.node('D').x, h.node('D').y], [at.x + clear.x, at.y + clear.y]);
  await h.view.historyTravel.travel(false);
  assert.equal(h.positions(), before);
});

test('a group let go on top of others keeps its shape; dropped clear of every card nothing is corrected', async () => {
  const h = await harness(SIBLINGS);
  const apart = () => [h.node('D').x - h.node('C').x, h.node('D').y - h.node('C').y];
  const shape = apart();
  await groupDrop(h, ['C', 'D'], 40, -400);
  assert.deepEqual(h.overlaps(), []);
  assert.deepEqual(apart(), shape);
  await groupDrop(h, ['C', 'D'], 2000, 13);
  const free = h.view.mapLayout.clearOffset(h.view.map, new Map([[h.node('C').id, { x: 5000, y: 7 }]]));
  assert.deepEqual([free.x, free.y], [0, 0], 'a free place is kept to the point');
});

test('a group let go among its own siblings: each card takes the place it was let go at in the order, what comes after moves on, one undo takes it back', async () => {
  const h = await harness(SIBLINGS);
  const before = h.positions();
  const order = () => childTitles(h);
  assert.deepEqual(order(), ['A', 'B', 'C', 'D']);
  await groupDrop(h, ['C', 'D'], 0, (h.node('A').y + h.node('B').y) / 2 - h.node('C').y);
  // B stands between the two where they were let go.
  assert.deepEqual(order(), ['A', 'C', 'B', 'D']);
  assert.deepEqual(h.overlaps(), []);
  await h.view.historyTravel.travel(false);
  assert.equal(h.positions(), before);
});

test('nearestFreeOffset: the shortest way out, past a second card it would land on; touching is not covering', () => {
  const { nearestFreeOffset } = load('map-layout.ts');
  const box = (x, y, w = 100, h = 50) => ({ x, y, w, h });
  const way = (at, ...others) => { const { x, y } = nearestFreeOffset([at], others, 10); return [x, y]; };
  assert.deepEqual(way(box(0, 40), box(0, 0)), [0, 20], 'down by what is missing and the gap');
  assert.deepEqual(way(box(0, 50), box(0, 0)), [0, 0], 'only touching');
  assert.deepEqual(way(box(90, 0), box(0, 0)), [20, 0], 'sideways when that is nearer');
  assert.deepEqual(way(box(0, 40), box(0, 0), box(0, 95)), [0, -100], 'below there is no room: above');
  assert.deepEqual(way(box(0, 40), box(0, 0), box(0, 116)), [0, 16], 'a place with half the gap to the next card will do');
});

test('nearestFreeOffset: of two ways about as long, the one on the same side of the parent; a much nearer place still wins', () => {
  const { nearestFreeOffset, sameSideOf } = load('map-layout.ts');
  const box = (x, y, w = 100, h = 50) => ({ x, y, w, h });
  const parent = box(0, 0, 100, 400), from = box(200, 0);
  const way = (at, others) => { const { x, y } = nearestFreeOffset([at], [parent, ...others], 10, sameSideOf(parent, from, at)); return [x, y]; };
  assert.deepEqual(way(box(-10, 100), []), [120, 0], 'let go over the parent, a little nearer to its left: right, where it came from');
  assert.deepEqual(way(box(-80, 100), []), [-30, 0], 'nearly off it on the left: there');
  assert.deepEqual(way(box(-150, 100), [box(-150, 90)]), [0, 50], 'let go beside the parent on the left on purpose: it stays there');
  assert.equal(nearestFreeOffset([box(-10, 100)], [parent], 10).x, -100, 'without a parent only the way counts');
});

test('diagrams VAM adds to a card by itself count as part of the step that wrote it; anything else on top hides its Undo', () => {
  const { History } = load('map-history.ts');
  const h = new History();
  const step = label => ({ label, undo: async () => {}, redo: async () => {} });
  const integration = step('integration'), diagrams = step('diagrams');
  h.pushSolo(integration);
  h.noteWrites(integration, ['a.md', 'b.md']);
  assert.equal(h.stepsBackTo(integration), 1);
  h.pushDiagrams(diagrams, 'b.md');
  assert.equal(h.stepsBackTo(integration), 2, 'both go back');
  h.pushDiagrams(step('of another card'), 'c.md');
  assert.equal(h.stepsBackTo(integration), 0);
  h.undo();
  h.push(step('drag'));
  assert.equal(h.stepsBackTo(integration), 0, 'the user did something else since');
  h.undo();
  h.undo();
  h.undo();
  assert.equal(h.stepsBackTo(integration), 0, 'already undone');
  h.redo();
  assert.equal(h.stepsBackTo(integration), 1);
});

test('a first map that folds is laid out once more after the folded cards were drawn: their 「展開 N」 row makes them taller', async () => {
  const { ChatReplyLayout } = load('experiences/visual-map/chat-reply-layout.ts');
  const node = (id, parentId) => ({ id, parentId, path: `${id}.md`, x: 0, y: 0 });
  const run = async wholeZoom => {
    const map = { id: 'm', nodes: [node('r'), node('a', 'r'), node('b', 'r'), node('a1', 'a'), node('b1', 'b')], canvasItems: [] };
    const log = [];
    let drawn = 'open';
    const layout = new ChatReplyLayout({
      session: () => ({ map, path: 'm.md' }), closed: () => false, placesLocally: () => false, chatHighlight: () => ({}),
      flushChatRender: () => { drawn = map.nodes.some(n => n.collapsed) ? 'folded' : 'open'; },
      mapChange: async change => change(map), arrangeAll: () => log.push(drawn), cardHeightOf: () => () => 80, cardWidthOf: () => () => 280,
      camera: () => ({ wholeZoom: () => wholeZoom, fitCards() {} })
    });
    const reply = { anchor: { path: 'm.md', id: 'm' }, scope: null, same: () => true, lines: [], run: { created: map.nodes.map(n => n.id) }, resized: new Set(), batched: true };
    await layout.layOut(reply, { tidy: (_, work) => work() }, [], false);
    return { log, folded: map.nodes.filter(n => n.collapsed).map(n => n.id) };
  };
  const big = await run(0.1);
  assert.deepEqual(big.folded, ['a', 'b']);
  assert.equal(big.log.at(-1), 'folded', 'the last layout measures the cards as they stand folded');
  assert.deepEqual(await run(1), { log: ['open'], folded: [] }, 'a map that fits is laid out once');
});
