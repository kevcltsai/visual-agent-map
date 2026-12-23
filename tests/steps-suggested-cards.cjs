// The AI's suggested cards: read from the note, added as cards with only a title in one undo step, dismissed for good; the list in a
// selected card moves the others on the screen only. Owner 2026-12-24: he must be able to add many at once, and to make them go away.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { load, fixture, DEFAULT_SETTINGS, obsidian, core, withExpansionCoordinator } = require('./support.cjs');
const dom = require('./support-dom.cjs');
const { suggestionsIn, openSuggestions, withoutSuggestions } = load('core/suggested-cards.ts');
const { SelectedCardList } = load('experiences/visual-map/suggested-cards/selected-card-list.ts', { obsidian });
const { fillMapActions } = load('experiences/visual-map/map-actions-menu.ts', { obsidian });

const plain = value => JSON.parse(JSON.stringify(value));
const MAP = 'Agent Workspace/Topics/map-s/Map.md';
const DETAIL = '### 核心結論\n\n先聽空位。\n\n### 待確認問題\n\n- 可以接著研究：甲怎麼做。\n- 乙有多久？\n- 要你回答：預算多少？\n- [x] 可以接著研究：已查清\n\n### 來源\n\n- 示範\n';

test('suggestions: the titles without their label; a question for the user and a ticked one are none', () => {
  assert.deepEqual(plain(suggestionsIn('a', DETAIL)), ['甲怎麼做', '乙有多久？']);
  assert.deepEqual(plain(suggestionsIn('b', '## Open questions to check\n- Could research next: Which rent basis?\n- Your answer needed: Budget?\n')), ['Which rent basis?']);
  assert.deepEqual(plain(suggestionsIn('d', '### 不同看法與限制\n\n要你回答：預算多少？\n\n### 可以接著研究\n\n- 甲怎麼做\n\n### 來源\n\n- 示範\n')), ['甲怎麼做'], 'a note of today');
  assert.deepEqual(plain(suggestionsIn('e', '### Worth researching next\n\n- Rent basis\n')), ['Rent basis']);
  assert.deepEqual(plain(suggestionsIn('c', '### 核心結論\n\n- 不是建議\n')), []);
});

test('what was dealt with stays away, also when a later research words it anew or finds something else', () => {
  assert.deepEqual(plain(openSuggestions({ id: 'a' }, DETAIL)), ['甲怎麼做', '乙有多久？']);
  assert.deepEqual(plain(openSuggestions({ id: 'a', suggestionsLeft: ['乙有多久？'] }, DETAIL)), ['乙有多久？']);
  const again = DETAIL.replace('甲怎麼做', '甲該如何做').replace('乙有多久？', '丙是什麼？');
  assert.deepEqual(plain(openSuggestions({ id: 'a', suggestionsLeft: ['乙有多久？'] }, again)), []);
  assert.deepEqual(plain(openSuggestions({ id: 'a', suggestionsLeft: [] }, DETAIL)), []);
});

test('the text beside the suggestions does not repeat them; what only the user can answer stays', () => {
  const text = withoutSuggestions(DETAIL);
  assert.ok(!text.includes('甲怎麼做') && !text.includes('乙有多久'));
  assert.match(text, /### 待確認問題[\s\S]*要你回答：預算多少？[\s\S]*### 來源\n\n- 示範/);
  assert.equal(withoutSuggestions('### 結論\n\n一句話\n\n### 待確認問題\n\n- 甲\n\n### 來源\n\n- 示範\n'), '### 結論\n\n一句話\n\n### 來源\n\n- 示範\n');
  assert.equal(withoutSuggestions('### 結論\n\n- 甲\n'), '### 結論\n\n- 甲\n');
});

async function harness() {
  const { repo, app, contents } = fixture('en', { linkIndex: true });
  const settings = { ...DEFAULT_SETTINGS, language: 'en', cliModel: 'gpt-6-luna' };
  repo.settings = settings;
  const doc = { id: 'map-s', title: 'S', version: 1, nodes: [], viewport: { x: 0, y: 0, zoom: 1 } };
  await repo.ensureTopicFolders('Agent Workspace/Topics/map-s');
  for (const title of ['Root', 'Branch']) {
    const node = await repo.createNote(title, 'gpt-6-luna', doc, MAP, 'workspace');
    node.parentId = doc.nodes[0]?.id ?? null;
    doc.nodes.push(node);
  }
  await app.vault.create(MAP, core.serializeMap(doc));
  await repo.rebuildDerivedData();
  let queue = Promise.resolve();
  const { VisualAgentMapView } = load('main.ts', { obsidian: { ...obsidian, Modal: dom.makeModal(), Notice: dom.makeNotice([]) } }, { createFragment: dom.createFragment });
  const plugin = withExpansionCoordinator({
    repo, settings, running: new Set(), logs: { appendLog() {} }, rebuildDerivedData: () => repo.rebuildDerivedData(), expansionBatches: new Map(), releaseOutline() {}, setOutlineActive() {}, detailsShown: () => false,
    currentModelChoice: () => ({ model: 'gpt-6-luna' }), mutate: work => (queue = queue.then(work))
  });
  const view = new VisualAgentMapView({ app }, plugin);
  view.path = MAP; view.map = await repo.readMap(MAP); view.contentEl = dom.element('div'); view.mapCanvas.stageEl = dom.element('div');
  view.openDetails = () => {}; view.render = () => {};
  view.mapWrite.hydrate = async () => { view.notes = new Map(await Promise.all(view.map.nodes.map(async n => [n.id, await repo.readNote(n.path)]))); };
  await view.mapWrite.hydrate();
  view.suggested.cards.shown = true;
  const [root, branch] = view.map.nodes.map(node => node.id);
  const researched = () => { for (const id of [root, branch]) if (view.notes.get(id)) Object.assign(view.notes.get(id), { status: 'completed', detail: DETAIL }); };
  researched();
  const stored = async () => (await repo.readMap(MAP)).nodes;
  const settled = async work => { work(); await queue; await queue; };
  const undo = async () => { await view.historyTravel.travel(false); researched(); };
  return { view, repo, root, branch, stored, settled, undo, researched, contents };
}

// Owner 2026-12-24: "我想要先把這個功能給拿掉. 整個心智圖變得太吵了".
test('switched off, as VAM ships it: nothing is offered anywhere, a note shows its whole text, and what was dealt with stays on the map', async () => {
  const h = await harness();
  await h.settled(() => h.view.suggested.cards.dismiss([{ id: h.branch, titles: ['甲怎麼做'] }]));
  h.view.suggestedState = undefined;
  const { cards, list } = h.view.suggested;
  assert.equal(cards.shown, false);
  assert.deepEqual(plain([cards.all(), cards.of(h.root), h.view.suggested.opener()]), [[], [], null]);
  assert.equal(cards.textWithout(h.root, DETAIL), DETAIL);
  const card = dom.element('div');
  card.isConnected = true;
  h.view.mapCanvas.cardEls = new Map([[h.root, card]]);
  h.view.selection.state.selected = h.root;
  list.sync();
  assert.equal(card.children.length, 0);
  assert.deepEqual(plain((await h.stored()).find(node => node.id === h.branch).suggestionsLeft), ['乙有多久？']);
});

test('several cards at once: every one hangs under its own card with only a title, and one undo takes them all back', async () => {
  const h = await harness();
  await h.settled(() => h.view.suggested.cards.add([{ id: h.root, titles: ['乙有多久？'] }, { id: h.branch, titles: ['甲怎麼做', '乙有多久？'] }]));
  const nodes = await h.stored(), made = nodes.slice(2);
  assert.deepEqual(plain(made.map(node => node.parentId)), [h.root, h.branch, h.branch]);
  assert.equal(new Set(made.map(node => node.path)).size, 3, 'two cards of the same title are two notes');
  const note = await h.repo.readNote(made[1].path);
  assert.equal(note.title, '甲怎麼做');
  assert.equal(note.detail, '');
  assert.notEqual(note.status, 'completed', 'nothing was researched');
  assert.ok(made[1].y < made[2].y, 'in the order suggested');
  assert.deepEqual(plain(h.view.suggested.cards.all()), [{ id: h.root, titles: ['甲怎麼做'] }], 'what was not chosen waits');
  await h.undo();
  assert.equal((await h.stored()).length, 2);
  assert.equal(h.view.suggested.cards.of(h.branch).length, 2, 'and the suggestions are back');
});

test('dismissed: gone from the map as read again, no card is made, the note keeps its text, undo brings it back', async () => {
  const h = await harness();
  const path = h.view.map.nodes[1].path, text = h.contents.get(path);
  await h.settled(() => h.view.suggested.cards.dismiss([{ id: h.branch, titles: ['甲怎麼做', '乙有多久？'] }]));
  h.view.map = await h.repo.readMap(MAP);
  assert.deepEqual(plain(h.view.suggested.cards.of(h.branch)), []);
  assert.equal(h.view.map.nodes.length, 2);
  assert.equal(h.contents.get(path), text);
  await h.undo();
  assert.equal(h.view.suggested.cards.of(h.branch).length, 2);
});

test('pressed twice: the second press finds nothing left to add', async () => {
  const h = await harness(), one = [{ id: h.branch, titles: ['甲怎麼做'] }];
  await h.settled(() => { h.view.suggested.cards.add(one); h.view.suggested.cards.add(one); });
  assert.equal((await h.stored()).length, 3);
});

test('a card that is not researched, or belongs to a picture book, has no suggestions', async () => {
  const h = await harness();
  h.view.notes.get(h.branch).status = 'idea';
  assert.deepEqual(plain(h.view.suggested.cards.all().map(card => card.id)), [h.root]);
  h.researched();
  h.view.map.nodes[0].treeKind = 'book';
  assert.deepEqual(plain(h.view.suggested.cards.all()), []);
});

test('the map menu has the entry above the outline only while there are suggestions', () => {
  const rows = suggested => {
    const titles = [];
    const item = { setTitle(text) { titles.push(text); return item; }, setIcon: () => item, onClick: () => item };
    fillMapActions({ addItem: fill => fill(item), addSeparator() {} }, undefined, { map: true, present: null, proposals: null, suggested });
    return titles;
  };
  assert.deepEqual(rows(() => {}), ['Add suggested cards…', ...rows(null)]);
  assert.ok(!rows(null).includes('Add suggested cards…'));
});

test('the list of the selected card: the card under it steps aside on the screen, the map stays as it is, and a drag puts all back', () => {
  const card = y => {
    const el = Object.assign(dom.element('div'), { style: { left: '0px', top: `${y}px`, setProperty() {} }, offsetHeight: 100, offsetLeft: 0, isConnected: true });
    return Object.defineProperty(el, 'offsetTop', { get: () => parseFloat(el.style.top) });
  };
  const map = { id: 'm', viewport: { x: 0, y: 0, zoom: 1 }, nodes: [{ id: 'a', x: 0, y: 0, parentId: null }, { id: 'b', x: 0, y: 120, parentId: null }] };
  const cardEls = new Map([['a', card(0)], ['b', card(120)]]), before = JSON.stringify(map);
  let selected = 'a', titles = ['One', 'Two'], drawn = 0;
  const layout = { viewHeights: null, imageRootBox: () => undefined, tidyAfterResize(copy, grown) { assert.deepEqual([...grown], ['a']); copy.nodes[1].y = 300; } };
  const list = new SelectedCardList({
    session: () => ({ map }), selection: () => ({ state: { selected, multiSelectMode: false, multiSelected: new Set() } }),
    mapCanvas: () => ({ cardEls, textEls: new Map(), zoomTier: 'normal', viewportEl: null }), mapLayout: () => layout,
    edgeLayer: () => ({ drawEdges: () => drawn++ }), suggested: () => ({ of: () => titles }), canvasNodes: () => list.display(map.nodes), elsewhere: () => false, legend: () => ({ keepOff() {} }), transform() {}
  });
  globalThis.window ??= { setTimeout() {} };
  list.sync();
  assert.equal(cardEls.get('b').style.top, '300px');
  assert.equal(JSON.stringify(map.nodes), JSON.stringify(JSON.parse(before).nodes), 'nothing of it is on the map');
  assert.equal(layout.viewHeights, null);
  assert.ok(drawn, 'the lines follow');
  const camera = map.viewport.y;
  list.hold('b');
  assert.equal(map.viewport.y - camera, 180, 'the map moves instead, so the dragged card stays under the pointer');
  assert.equal(cardEls.get('b').style.top, '120px');
  list.release();
  assert.equal(cardEls.get('b').style.top, '300px');
  titles = [];
  list.sync();
  assert.equal(cardEls.get('b').style.top, '120px', 'dealt with: everything back');
  selected = null;
  list.sync();
  assert.equal(JSON.stringify(map.nodes), JSON.stringify(JSON.parse(before).nodes));
});
