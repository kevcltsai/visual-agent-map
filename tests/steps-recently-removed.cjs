// The ▾ beside Undo: a branch taken off the map goes back whole, on any day, with its parents, order and relation lines.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { load, fixture, DEFAULT_SETTINGS, obsidian, core, withExpansionCoordinator } = require('./support.cjs');
const dom = require('./support-dom.cjs');
const two = require('./support-two-maps.cjs');
const { element, find, findAll } = dom;
// Values made inside the bundle have other prototypes: compared as JSON.
const same = (a, b, why) => assert.deepEqual(JSON.parse(JSON.stringify(a)), JSON.parse(JSON.stringify(b)), why);
const TOPICS = 'Agent Workspace/Topics';
const MAP = `${TOPICS}/map-r/Map.md`;

const rb = load('experiences/visual-map/removed-branches.ts', { obsidian });
const node = (id, parentId, y = 0, x = 0) => ({ id, path: `Notes/${id}.md`, parentId, x, y, collapsed: false });
const doc = (nodes, more = {}) => ({ version: 1, id: 'm', title: 'M', nodes, viewport: { x: 0, y: 0, zoom: 1 }, ...more });
// root > (a, b > (b1, b2), c)
const tree = more => doc([node('root', null, 100), node('a', 'root', 0, 300), node('b', 'root', 100, 300), node('b1', 'b', 80, 600), node('b2', 'b', 120, 600), node('c', 'root', 200, 300)], more);
const without = (map, ids, more = {}) => ({ ...structuredClone(map), nodes: structuredClone(map.nodes.filter(n => !ids.includes(n.id))), ...more });
const remember = (after, before, ids) => { rb.rememberRemoved(after, before, ids, n => n.id.toUpperCase()); return rb.readRemovedBranches(after)[0]; };
const parked = n => `Unassigned/${n.id}.md`;
const kids = (map, id) => map.nodes.filter(n => n.parentId === id).map(n => n.id);

test('a branch goes back under its parent, in its order, with its relations, and the record goes', () => {
  const before = tree({ topicRelations: [{ kind: 'supports', from: 'b1', to: 'c', description: 'why' }, { kind: 'related', from: 'b', to: 'b2' }] });
  const after = without(before, ['b', 'b1', 'b2'], { topicRelations: undefined });
  const record = remember(after, before, ['b']);
  const saved = core.parseMap(core.serializeMap(after));
  same(rb.readRemovedBranches(saved)[0], JSON.parse(JSON.stringify(record)), 'kept in the map file');
  const back = rb.putBranchBack(saved, record, parked);
  same([back.parentId, back.atHome, back.missing, back.lostRelations], ['root', true, [], 0]);
  same(kids(saved, 'root'), ['a', 'b', 'c']);
  same(kids(saved, 'b'), ['b1', 'b2']);
  same(saved.topicRelations, before.topicRelations);
  assert.equal(saved.nodes.find(n => n.id === 'b1').path, 'Unassigned/b1.md');
  assert.equal(saved.removedBranches, undefined);
});

test('the branch follows a parent that moved since, and opens it when it is folded', () => {
  const before = tree(), after = without(before, ['b', 'b1', 'b2']);
  const record = remember(after, before, ['b']);
  Object.assign(after.nodes.find(n => n.id === 'root'), { x: 50, y: 400, collapsed: true });
  rb.putBranchBack(after, record, parked);
  const b1 = after.nodes.find(n => n.id === 'b1');
  same([b1.x, b1.y], [650, 380]);
  assert.equal(after.nodes.find(n => n.id === 'root').collapsed, false);
});

test('a parent that is gone too: the nearest one left takes it, else it is a tree of its own', () => {
  const before = tree(), first = without(before, ['b2']);
  const record = remember(first, before, ['b2']);
  const noB = without(first, ['b', 'b1']);
  same([rb.putBranchBack(noB, record, parked)].map(b => [b.parentId, b.atHome]), [['root', false]]);
  const empty = without(first, ['root', 'a', 'b', 'b1', 'c']);
  same([rb.putBranchBack(empty, record, parked)].map(b => [b.parentId, b.atHome]), [[null, false]]);
});

test('a card whose note was archived stays out and is named; the cards below it go one up', () => {
  const before = doc([node('root', null), node('a', 'root'), node('b', 'a'), node('c', 'b')]);
  const after = without(before, ['a', 'b', 'c']);
  const back = rb.putBranchBack(after, remember(after, before, ['a']), n => (n.id === 'b' ? undefined : parked(n)));
  same(back.missing, ['B']);
  same(after.nodes.map(n => [n.id, n.parentId]), [['root', null], ['a', 'root'], ['c', 'a']]);
});

test('a relation whose other end is gone is left out and counted; a new one on the same pair stays', () => {
  const before = tree({ topicRelations: [{ kind: 'supports', from: 'b1', to: 'c' }, { kind: 'related', from: 'b', to: 'a' }] });
  const after = without(before, ['b', 'b1', 'b2'], { topicRelations: undefined });
  const record = remember(after, before, ['b']);
  const later = without(after, ['c']);
  assert.equal(rb.putBranchBack(later, record, parked).lostRelations, 1);
  same(later.topicRelations, [{ kind: 'related', from: 'b', to: 'a' }]);
});

test('only the middle card left: it goes back alone, the cards that were below it stay where they are', () => {
  const before = tree(), after = without(before, ['b']);
  for (const n of after.nodes) if (n.parentId === 'b') n.parentId = null;
  const record = remember(after, before, ['b']);
  assert.equal(record.cards.length, 1);
  rb.putBranchBack(after, record, parked);
  same(kids(after, 'root'), ['a', 'b', 'c']);
  same(kids(after, 'b'), []);
});

test('two neighbours removed together keep their order whichever goes back first', () => {
  for (const order of [['a', 'b'], ['b', 'a']]) {
    const before = tree(), after = without(before, ['a', 'b', 'b1', 'b2']);
    rb.rememberRemoved(after, before, ['a', 'b'], n => n.id);
    for (const id of order) rb.putBranchBack(after, rb.readRemovedBranches(after).find(r => r.cards[0].node.id === id), parked);
    same(kids(after, 'root'), ['a', 'b', 'c'], order.join());
  }
});

test('brackets, note links and picture links point at the branch again; what changed on them since stays', () => {
  const canvas = links => [
    { id: 't', kind: 'text', text: 'note', x: 0, y: 0, ...(links && { links: ['b', 'c'] }) },
    { id: 's', kind: 'summary', parentId: 'root', members: ['a', 'b'], text: 'both' },
    { id: 's2', kind: 'summary', parentId: 'b', members: ['b1', 'b2'], text: 'inner' }
  ];
  const before = tree({ canvasItems: canvas(true) });
  const after = without(before, ['b', 'b1', 'b2'], { canvasItems: [{ id: 't', kind: 'text', text: 'new words', x: 5, y: 0, links: ['c'] }, { id: 's', kind: 'summary', parentId: 'root', members: ['a'], text: 'both' }] });
  rb.putBranchBack(after, remember(after, before, ['b']), parked);
  same(after.canvasItems, [
    { id: 't', kind: 'text', text: 'new words', x: 5, y: 0, links: ['c', 'b'] },
    { id: 's', kind: 'summary', parentId: 'root', members: ['a', 'b'], text: 'both' },
    { id: 's2', kind: 'summary', parentId: 'b', members: ['b1', 'b2'], text: 'inner' }
  ]);
});

test('a record another version wrote is left out of the list and stays in the file', () => {
  const map = tree({ removedBranches: [{ id: 'x', later: true }] });
  same(rb.readRemovedBranches(map), []);
  same(core.parseMap(core.serializeMap(map)).removedBranches, [{ id: 'x', later: true }]);
});

test('the time of a row: today and yesterday in words, else the date', () => {
  const { removedAt } = load('experiences/visual-map/recently-removed.ts', { obsidian });
  const now = new Date(2026, 11, 23, 21, 0);
  assert.match(removedAt(new Date(2026, 11, 23, 20, 41).toISOString(), now), /^(today|今天) 20:41$/i);
  assert.match(removedAt(new Date(2026, 11, 22, 23, 59).toISOString(), now), /^(yesterday|昨天) 23:59$/i);
  assert.doesNotMatch(removedAt(new Date(2026, 11, 20, 9, 5).toISOString(), now), /day/i);
});

// ---- on a real vault ----
async function harness() {
  const { repo, app } = fixture('en', { linkIndex: true });
  const settings = { ...DEFAULT_SETTINGS, language: 'en', cliModel: 'gpt-6-luna' };
  repo.settings = settings;
  const map = { id: 'map-r', title: 'R', version: 1, nodes: [], viewport: { x: 0, y: 0, zoom: 1 } };
  await repo.ensureTopicFolders(`${TOPICS}/map-r`);
  await app.vault.create(MAP, core.serializeMap(map));
  const made = {};
  for (const [title, parent, x, y] of [['Root', null, 0, 300], ['Shop', 'Root', 400, 0], ['Rent', 'Root', 400, 300], ['Street', 'Rent', 800, 200], ['Lease', 'Rent', 800, 500], ['Staff', 'Root', 400, 700]]) {
    const card = await repo.createNote(title, 'gpt-6-luna', map, MAP, 'workspace');
    Object.assign(card, { x, y, parentId: parent && made[parent].id });
    map.nodes.push(card);
    made[title] = card;
  }
  map.topicRelations = [{ kind: 'supports', from: made.Lease.id, to: made.Staff.id }];
  await repo.saveMap(MAP, map);
  await repo.rebuildDerivedData();
  let pending = Promise.resolve();
  const notices = [];
  class Modal { constructor() { this.titleEl = element('title'); this.contentEl = element('div'); this.modalEl = element('div'); } open() {} close() {} }
  const { VisualAgentMapView } = load('main.ts', { obsidian: { ...obsidian, Modal, Notice: dom.makeNotice(notices) } }, { createFragment: dom.createFragment, CSS: { escape: text => text }, requestAnimationFrame: () => 1, cancelAnimationFrame() {} });
  const open = async () => {
    const plugin = withExpansionCoordinator({
      app, repo, settings, running: new Set(), logs: { appendLog() {} }, rebuildDerivedData: () => repo.rebuildDerivedData(), expansionBatches: new Map(), releaseOutline() {}, setOutlineActive() {}, detailsShown: () => false,
      mutate: work => (pending = pending.then(work))
    });
    const view = new VisualAgentMapView({ app }, plugin);
    view.path = MAP; view.map = await repo.readMap(MAP); view.contentEl = element('div');
    view.mapCanvas.stageEl = element('div');
    view.mapCanvas.stageEl.createDiv = (build => options => { const el = build(options); el.createSvg = (tag, o) => { const svg = el.createEl(tag, o); svg.createSvg = (t, p) => svg.createEl(t, p); return svg; }; return el; })(view.mapCanvas.stageEl.createDiv.bind(view.mapCanvas.stageEl));
    view.openDetails = () => {};
    view.mapWrite.hydrate = async () => { view.notes = new Map(await Promise.all(view.map.nodes.map(async n => [n.id, await repo.readNote(n.path)]))); };
    await view.mapWrite.hydrate();
    view.render = () => { view.mapCanvas.cardEls = new Map(); };
    return view;
  };
  const settle = async () => { for (let i = 0; i < 6; i++) { await pending; await dom.tick(); } };
  const shape = async () => { const m = await repo.readMap(MAP); return JSON.stringify([m.nodes.map(n => [n.id, n.parentId, n.x, n.y, n.path]), m.topicRelations]); };
  const list = async (view, others = [], left = 400) => {
    const parent = element('div'), at = x => ({ getBoundingClientRect: () => ({ left: x }) });
    parent.createDiv = (build => options => {
      const anchor = build(options), make = anchor.createDiv.bind(anchor);
      return Object.assign(anchor, { ownerDocument: { addEventListener() {}, removeEventListener() {} }, closest: () => at(44), createDiv: o => Object.assign(make(o), at(left)) });
    })(parent.createDiv.bind(parent));
    view.topicMove.recentlyRemoved.close();
    view.topicMove.recentlyRemoved.render(parent, files => others.push(...files));
    find(parent, i => i.hasClass('vam-recent-button')).click();
    await settle();
    const rows = findAll(parent, i => i.hasClass('vam-recent-row'));
    return { parent, rows, text: row => findAll(row, i => i.hasClass('vam-recent-name') || i.hasClass('vam-recent-detail')).map(i => i.text), button: row => find(row, i => i.tag === 'button') };
  };
  return { repo, app, made, open, settle, shape, list, notices };
}

test('removed, closed, opened again, put back: the map file is as before, in one undo step', async () => {
  const h = await harness();
  const first = await h.open();
  const before = await h.shape();
  await first.topicRemoval.removeToUnassigned(first.map.nodes.find(n => n.id === h.made.Rent.id), true);
  const view = await h.open();
  assert.equal(view.map.nodes.length, 3);
  const { rows, text, button } = await h.list(view);
  assert.equal(rows.length, 1);
  same([text(rows[0])[0], text(rows[0]).length], ['Rent', 2]);
  assert.match(text(rows[0])[1], /^3 cards · today \d\d:\d\d · was under “Root”$/);
  button(rows[0]).click();
  await h.settle();
  assert.equal(await h.shape(), before);
  assert.equal((await h.repo.readNote(h.made.Lease.path)).topicState, 'active');
  assert.equal(h.notices.length, 0);
  assert.equal((await h.list(view)).rows.length, 0);
  await view.historyTravel.travel(false);
  assert.equal(view.map.nodes.length, 3);
  assert.equal((await h.list(view)).rows.length, 1, 'undone: it can go back again');
});

test('undoing the removal takes the row away; pointing at a row draws the branch and leaves the map alone', async () => {
  const h = await harness();
  const view = await h.open();
  await view.topicRemoval.removeToUnassigned(view.map.nodes.find(n => n.id === h.made.Rent.id), true);
  const removed = await h.shape();
  const { rows } = await h.list(view);
  rows[0].fire('pointerenter');
  const cards = findAll(view.mapCanvas.stageEl, i => i.hasClass('vam-put-back-card'));
  same(cards.map(c => c.text).sort(), ['Lease', 'Rent', 'Street']);
  assert.equal(await h.shape(), removed);
  assert.ok(find(rows[0], i => i.tag === 'button').hasClass('mod-cta'), 'the row that is drawn has the filled button');
  await view.historyTravel.travel(false);
  assert.equal((await h.list(view)).rows.length, 0);
});

test('a note that left no place is listed apart, and a merged card is not a branch to put back', async () => {
  const h = await harness();
  const view = await h.open();
  const card = title => view.map.nodes.find(n => n.id === h.made[title].id);
  await view.topicRemoval.removeToUnassigned(card('Rent'), false, card('Staff').id);
  const others = [];
  const { rows, text, button } = await h.list(view, others);
  same(text(rows[0]), ['1 other note has no saved place']);
  button(rows[0]).click();
  assert.equal(others.length, 1);
});

test('several selected branches leave one row each', async () => {
  const h = await harness();
  const view = await h.open();
  view.selection.replaceMulti([h.made.Rent.id, h.made.Shop.id]);
  view.topicRemoval.removeSelectedNow();
  await h.settle();
  const { rows, text } = await h.list(view);
  same(rows.map(r => text(r)[0]).sort(), ['Rent', 'Shop']);
});

test('the keyboard draws a row too, only one row is marked, and a parent that is gone is said in that row', async () => {
  const h = await harness();
  const view = await h.open();
  const card = title => view.map.nodes.find(n => n.id === h.made[title].id);
  await view.topicRemoval.removeToUnassigned(card('Street'), false);
  await view.topicRemoval.removeToUnassigned(card('Rent'), true);
  const { rows, text, button } = await h.list(view);
  assert.match(text(rows[1])[1], /^1 card · today \d\d:\d\d · the card above it is gone, so it goes under “Root”$/);
  rows[0].fire('pointerenter');
  button(rows[1]).fire('focus');
  same(rows.map(r => button(r).hasClass('mod-cta')), [false, true]);
  same(findAll(view.mapCanvas.stageEl, i => i.hasClass('vam-put-back-card')).map(c => c.text), ['Street']);
});

test('level by level: nothing is drawn at the map\'s own places, and a card it does not show is opened', async () => {
  const h = await harness();
  const view = await h.open();
  await view.topicRemoval.removeToUnassigned(view.map.nodes.find(n => n.id === h.made.Rent.id), true);
  view.levelsState = { holds: () => true, ids: () => [] };
  const { rows, button } = await h.list(view);
  rows[0].fire('pointerenter');
  assert.equal(findAll(view.mapCanvas.stageEl, i => i.hasClass('vam-put-back-card')).length, 0);
  const opened = [];
  view.mapCamera.focusNode = node => opened.push(node.id);
  button(rows[0]).click();
  await h.settle();
  assert.deepEqual(opened, [h.made.Rent.id]);
});

test('in a narrow pane the list moves right until its left side shows; with room it stays under its arrow', async () => {
  const h = await harness(), view = await h.open();
  const right = async left => find((await h.list(view, [], left)).parent, i => i.hasClass('vam-recent-list')).style.right;
  assert.deepEqual([await right(-2), await right(52)], ['-54px', undefined]);
});

test('a bracket that moved on, or became a text block, stays as it is when a card it once held comes back', () => {
  const bracket = { id: 's', kind: 'summary', parentId: 'root', members: ['a', 'b'], text: 'both' };
  const before = tree({ canvasItems: [bracket] });
  for (const now of [{ id: 's', kind: 'summary', parentId: 'c', members: ['a'], text: 'both' }, { id: 'txt-s', kind: 'text', text: 'both', x: 0, y: 0, parentId: 'root' }]) {
    const after = without(before, ['b', 'b1', 'b2'], { canvasItems: [{ ...bracket, members: ['a'] }] });
    const record = remember(after, before, ['b']);
    after.nodes.find(node => node.id === 'a').parentId = 'c';
    after.canvasItems = [now];
    rb.putBranchBack(after, record, parked);
    same(after.canvasItems, [now]);
  }
});

test('a text block hanging on a removed card leaves with it and comes back with it, in one undo step each', async () => {
  for (const picked of [false, true]) {
    const h = await harness(), view = await h.open();
    const card = title => view.map.nodes.find(node => node.id === h.made[title].id);
    await view.mapWrite.mapChange(map => { map.canvasItems = [
      { id: 'txt-1', kind: 'text', text: 'Ask the landlord first', x: 1200, y: 500, parentId: h.made.Lease.id },
      { id: 'txt-2', kind: 'text', text: 'Free words', x: 1200, y: 900, links: [h.made.Lease.id] }
    ]; });
    const items = async () => (await h.repo.readMap(MAP)).canvasItems ?? [];
    const before = JSON.stringify([await h.shape(), await items()]);
    if (picked) { view.selection.toggleMultiSelect(); view.selection.replaceMulti([h.made.Rent.id]); view.topicRemoval.removeSelectedNow(); }
    else await view.topicRemoval.removeToUnassigned(card('Rent'), true);
    await h.settle();
    same((await items()).map(item => item.id), ['txt-2'], 'it does not stay behind over what takes the place; free words do');
    await view.historyTravel.travel(false);
    assert.equal(JSON.stringify([await h.shape(), await items()]), before, 'undone');
    await view.historyTravel.travel(true);
    const { rows, button } = await h.list(view);
    button(rows[0]).click();
    await h.settle();
    const [text] = (await items()).filter(item => item.id === 'txt-1'), lease = card('Lease');
    same([text.text, text.parentId, text.x - lease.x, text.y - lease.y], ['Ask the landlord first', h.made.Lease.id, 400, 0]);
  }
});

test('the words of a text block whose card can not come back go to the nearest card above it that is there', () => {
  const words = { id: 't', kind: 'text', text: 'words', x: 700, y: 90, parentId: 'b1' };
  const before = tree({ canvasItems: [words] }), after = without(before, ['b', 'b1', 'b2']);
  rb.takeHangingTexts(after, new Set(['b', 'b1', 'b2']));
  const record = remember(after, before, ['b']);
  rb.putBranchBack(after, record, node => (node.id === 'b1' ? undefined : parked(node)));
  same(after.canvasItems.map(item => [item.id, item.text, item.parentId]), [['t', 'words', 'b']]);
});

test('removing a card that another map cites says which map', async () => {
  const h = await harness();
  const ref = { id: 'ref-1', mapId: 'map-r', nodeId: h.made.Staff.id, parentId: 'x', x: 0, y: 0, pathHint: MAP };
  const other = `${TOPICS}/map-o/Map.md`;
  await h.repo.ensureTopicFolders(`${TOPICS}/map-o`);
  const doc = { id: 'map-o', title: 'Opening plan', version: 1, nodes: [], viewport: { x: 0, y: 0, zoom: 1 } };
  await h.app.vault.create(other, core.serializeMap(doc));
  const card = await h.repo.createNote('Team', 'gpt-6-luna', doc, other, 'workspace');
  doc.nodes.push(card); doc.knowledgeRefs = [{ ...ref, parentId: card.id }];
  await h.repo.saveMap(other, doc);
  const view = await h.open(), node = title => view.map.nodes.find(item => item.id === h.made[title].id);
  await view.topicRemoval.removeToUnassigned(node('Shop'), false);
  await h.settle();
  assert.deepEqual(h.notices, [], 'nobody cites Shop');
  await view.topicRemoval.removeToUnassigned(node('Staff'), false);
  await h.settle();
  assert.deepEqual(h.notices.map(String), ['"Opening plan" cites "Staff" and can’t read it now. Undo, and it can again.']);
});

test('every way a cited card leaves its map says so, and undoing takes the message away', async () => {
  const cited = h => h.shown.filter(notice => /cites "Q"/.test(String(notice.message)));
  const both = h => h.viewA.map.nodes.filter(node => [h.ids.q, h.ids.r].includes(node.id)).map(({ id, path }) => ({ id, path }));
  const merge = (h, target) => h.viewA.mergeFlow.mergeSelected('Both', { path: two.MAP_A, mapId: h.viewA.map.id, parentId: null, targetId: target?.id ?? null, sources: [...(target ? [{ id: target.id, path: target.path }] : []), ...both(h)] });
  const ways = {
    'removed': h => h.viewA.topicRemoval.removeToUnassigned(h.node('q'), true),
    'removed, its cards handed on': h => h.viewA.topicRemoval.removeToUnassignedEntry(h.node('q'), false, h.ids.z),
    'picked and removed': h => { h.viewA.selection.setSelected(h.ids.q); h.viewA.selection.replaceMulti([h.ids.q, h.ids.r]); return h.viewA.topicRemoval.removeSelected(); },
    'merged into a new card': h => merge(h),
    'merged into the card above': h => merge(h, h.node('p')),
    'made a map of its own': async h => { h.viewA.knowledgeRefLayer.split.start(h.node('q')); for (let i = 0; i < 40; i++) await h.idle(); }
  };
  for (const [way, go] of Object.entries(ways)) for (const early of [false, true]) {
    const h = await two.markedMap();
    await h.repo.updateMap(two.MAP_B, map => { map.knowledgeRefs = [{ id: 'ref-1', mapId: 'map-a', nodeId: h.ids.q, parentId: h.ids.anchor, x: 0, y: 0, pathHint: two.MAP_A }]; });
    await h.viewB.mapDiskSync.synchronize();
    const { vault } = h.app, read = vault.cachedRead.bind(vault); let open = () => {}, asked = 0;
    // The other maps are read slowly: the step is undone before the answer is there.
    if (early) vault.cachedRead = async file => { if (file.path === two.MAP_B) { asked++; await new Promise(done => { open = done; }); } return read(file); };
    await go(h); await h.idle(); await h.idle();
    assert.deepEqual(h.errors, [], way);
    if (!early) assert.deepEqual(cited(h).map(notice => notice.hidden), [false], way);
    else assert.equal(asked, 1, way);
    await h.viewA.historyTravel.travel(false); await h.idle();
    if (early) { open(); await h.idle(); await h.idle(); assert.deepEqual(cited(h), [], `${way}, undone before the answer`); }
    else assert.deepEqual(cited(h).map(notice => notice.hidden), [true], `${way}, undone`);
  }
});

test('a card that grows pushes a text block out of the way, and the text block of a card that is pushed goes along', async () => {
  const h = await harness(), view = await h.open();
  const id = title => h.made[title].id;
  await view.mapWrite.mapChange(map => { map.canvasItems = [
    { id: 'txt-own', kind: 'text', text: 'under its card', x: 800, y: 420, parentId: id('Street'), width: 200 },
    { id: 'txt-next', kind: 'text', text: 'beside Lease', x: 1100, y: 500, parentId: id('Lease'), width: 200 }
  ]; });
  let tall = false;
  view.mapLayout.cardHeightOf = key => (key.startsWith('txt-') ? 40 : tall && key === id('Street') ? 500 : 180);
  view.mapLayout.textWidthOf = () => 200;
  const now = async () => { const map = await h.repo.readMap(MAP); return key => map.nodes.find(node => node.id === key) ?? map.canvasItems.find(item => item.id === key); };
  const was = await now();
  tall = true;
  await view.mapWrite.mapChange(map => view.mapLayout.cardsGrew(map, new Set([id('Street')]), 'resized'));
  const at = await now(), street = at(id('Street')), own = at('txt-own'), lease = at(id('Lease'));
  same([street.x, street.y], [800, 200], 'the card that grew stays');
  assert.ok(own.y >= street.y + 500, `its text block is clear of it: ${own.y}`);
  assert.ok(lease.y >= own.y + 40, `Lease makes room for both: ${lease.y}`);
  assert.equal(at('txt-next').y - lease.y, was('txt-next').y - was(id('Lease')).y, 'and takes its own text block along');
});

test('a branch that becomes a tree of its own does not land on a text block', async () => {
  const h = await harness(), view = await h.open();
  await view.mapWrite.mapChange(map => { map.canvasItems = [{ id: 'txt-1', kind: 'text', text: 'low words', x: 0, y: 940, parentId: h.made.Staff.id, width: 560 }]; });
  view.mapLayout.cardHeightOf = key => (key.startsWith('txt-') ? 200 : 180);
  view.mapLayout.textWidthOf = () => 560;
  await view.topicMove.moveBranches([view.map.nodes.find(node => node.id === h.made.Shop.id)], null);
  const map = await h.repo.readMap(MAP), shop = map.nodes.find(node => node.id === h.made.Shop.id), text = map.canvasItems[0];
  same([text.x, text.y], [0, 940]);
  const apart = shop.y >= text.y + 200 || shop.y + 180 <= text.y || shop.x >= text.x + 560;
  assert.ok(apart, `the tree is clear of the words: ${shop.x},${shop.y}`);
});
