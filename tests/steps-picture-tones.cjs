// The tones of a picture explained by cards (圖片展開): one set for the whole picture in 「閱讀」, and what it may not touch of the ring.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { load, obsidian, plain } = require('./support.cjs');
const { element } = require('./support-dom.cjs');
const { pictureTones, mayAddTone, changeTone } = load('core/plain-language/picture-tabs.ts', { obsidian });

const tab = (id, name = '十歲小孩', instruction = '講給十歲小孩聽') => ({ id, name, instruction });
const owners = [{ id: 'img' }, { id: 'belt', title: '皮帶' }, { id: 'shirt', title: '上衣' }];
const said = stored => plain(pictureTones(stored, owners, '、').map(tone => [tone.label, tone.places.map(place => `${place.owner}/${place.tabId}`)]));

test('the tabs the parts had are all listed: the same name and instruction is one tone, any other stays by itself', () => {
  assert.deepEqual(said({ belt: [tab('a'), tab('b', '同事', '像同事')], shirt: [tab('c'), tab('d', '同事', '像主管')], other: [tab('x')] }), [
    ['十歲小孩', ['belt/a', 'shirt/c']], ['同事 · 皮帶', ['belt/b']], ['同事 · 上衣', ['shirt/d']]]);
});
test('more than three are all there; another one is only added below three', () => {
  const four = { img: [tab('a', 'A'), tab('b', 'B')], belt: [tab('c', 'C')], shirt: [tab('d', 'D')] };
  assert.equal(said(four).length, 4);
  assert.equal(mayAddTone(pictureTones(four, owners)), false);
  assert.equal(mayAddTone(pictureTones({ img: four.img }, owners)), true);
});
test('one place changed leaves every other stored tab as it was', () => {
  const stored = { img: [tab('a')], belt: [tab('b'), tab('c', 'C')], strange: 'kept' };
  assert.deepEqual(plain(changeTone(stored, { owner: 'belt', tabId: 'b' }, null)), { img: [tab('a')], belt: [tab('c', 'C')], strange: 'kept' });
  assert.deepEqual(plain(changeTone(stored, { owner: 'img', tabId: 'a' }, null)), { belt: stored.belt, strange: 'kept' });
  assert.deepEqual(plain(changeTone(stored, { owner: 'belt', tabId: 'c' }, { name: 'N', instruction: 'I' })).belt, [tab('b'), tab('c', 'N', 'I')]);
});

// ---- On the map ----
const { fast, raHarness, MAP } = require('./support-research-plan.cjs');
const DRAFT = { name: '十歲小孩', instruction: '講給十歲小孩聽' };
const at = (x, y) => ({ kind: 'image-2d', x, y });
/** `old`: a picture without a topic, whose parts are trees of their own; else the parts hang under its topic. */
async function picture({ old = true } = {}) {
  const h = await fast({ make: raHarness, knowledge: true, children: 3 });
  const { map } = h.view;
  const [belt, shirt, below] = h.kids;
  if (old) { map.nodes = map.nodes.filter(node => node !== h.root); belt.parentId = shirt.parentId = null; }
  below.parentId = belt.id;
  map.canvasItems = [{ id: 'img', kind: 'annotated-image', path: 'a.png', x: 0, y: 0, w: 300, h: 450, note: '男生穿搭', ...(old ? {} : { topicId: h.root.id }),
    anchors: [{ id: 'a1', at: at(0.4, 0.6) }, { id: 'a2', at: at(0.5, 0.2) }],
    relations: [{ kind: 'related', from: 'a1', to: belt.id, ring: true }, { kind: 'related', from: 'a2', to: shirt.id, ring: true }] }];
  h.cards = old ? [belt, shirt, below] : [h.root, belt, shirt, below];
  for (const node of h.cards) await h.repo.updateNote(node.path, { summary: `原文 ${node.id}`, autoPreview: `原文預覽 ${node.id}`, detail: `### 內文\n\n原文內文 ${node.id}` });
  await h.repo.saveMap(MAP, map);
  h.view.session.open(MAP, await h.repo.readMap(MAP));
  h.calls = [];
  h.view.treeProof.levels.plainRun.call = async request => {
    h.calls.push(request);
    return { texts: new Map(request.cards.map(card => [card.id, { summary: `${request.style}：${card.summary}`, preview: `${request.style}預覽`, content: `### 內文\n\n${request.style}內文` }])), rejected: new Map(), lacking: new Set() };
  };
  h.sync = async () => { for (const node of h.view.map.nodes) h.view.notes.set(node.id, await h.repo.readNote(node.path, h.view.map)); };
  h.view.mapWrite.hydrate = h.sync;
  await h.sync();
  h.view.render = () => {};
  h.pv = h.view.treeProof.plain;
  h.undos = [];
  h.pv.offerUndo = (message, undo) => h.undos.push({ message, undo });
  h.tones = h.view.treeProof.pictureTones;
  h.read = async () => { h.tones.held.clear(); await h.tones.look('img'); }; // the test vault's files keep one modification time
  h.says = card => { const { summary, preview, detail } = h.tones.note('img', card.id, h.view.notes.get(card.id)); return { summary, preview, detail }; };
  h.names = () => plain(h.tones.tabsOf('img').map(each => each.name));
  h.tab = key => h.tones.tabsOf('img').find(each => each.id === (key ?? h.tones.activeTab('img')));
  /** All the ring draws from: the cards, the picture, and what each card says there. */
  h.ring = () => JSON.stringify([h.view.map.nodes, h.view.map.canvasItems, h.pv.display(h.view.map.nodes), h.pv.any(), h.cards.map(card => h.pv.previewNote(card.id, h.view.notes.get(card.id)))]);
  h.zones = () => JSON.stringify(h.view.edgeLayer.zoneTreesNow());
  h.travel = redo => h.view.plugin.mutate(() => h.view.historyTravel.travel(redo));
  return h;
}

for (const old of [true, false]) test(`${old ? 'an older picture' : 'a picture with a topic'}: a new tone is one for all its cards; every text is there once rewritten, and the ring is exactly as it was`, async () => {
  const h = await picture({ old });
  const ring = h.ring(), zones = h.zones();
  await h.tones.addTab('img', DRAFT);
  await h.read();
  assert.deepEqual(h.names(), ['十歲小孩']);
  assert.equal(h.says(h.kids[0]).summary, `原文 ${h.kids[0].id}`, 'not rewritten yet: the original');
  assert.equal(h.tones.outdated('img', h.tab()).cards.length, h.cards.length, 'and it says how many it would write');
  await h.tones.rewrite('img', false);
  await h.sync(); await h.read();
  assert.equal(h.calls.flatMap(call => call.cards).length, h.cards.length);
  for (const card of h.cards) {
    assert.equal(h.says(card).summary, `${DRAFT.instruction}：原文 ${card.id}`);
    assert.equal(h.says(card).preview, `${DRAFT.instruction}預覽`);
    assert.match(h.says(card).detail, new RegExp(`${DRAFT.instruction}內文`));
  }
  assert.equal(h.tones.outdated('img', h.tab()).cards.length, 0);
  assert.equal(h.ring(), ring);
  assert.equal(h.zones(), zones, 'no grey frame, no bookmarks');
  await h.tones.select('img', null);
  assert.equal(h.says(h.kids[1]).summary, `原文 ${h.kids[1].id}`);
});

test('the tabs a part had on the ring: all listed, one with the same name and tone is one; changing or deleting it reaches both sides', async () => {
  const h = await picture();
  const [belt, shirt, below] = h.kids;
  for (const part of [belt, shirt]) { await h.pv.addTab(part.id, DRAFT); await h.pv.select(part.id, null); }
  await h.pv.addTab(belt.id, { name: '同事', instruction: '像同事' }); await h.pv.select(belt.id, null);
  await h.pv.addTab(shirt.id, { name: '同事', instruction: '像主管' }); await h.pv.select(shirt.id, null);
  await h.pv.select(belt.id, h.pv.tabsOf(belt.id)[0].id);
  await h.view.treeProof.rewritePlain([belt.id]);
  await h.sync(); await h.read();
  const title = card => h.view.notes.get(card.id).title;
  assert.deepEqual(h.names(), ['十歲小孩', `同事 · ${title(shirt)}`, `同事 · ${title(belt)}`], 'in the order of the parts on the picture');
  await h.tones.select('img', h.tones.tabsOf('img')[0].id);
  assert.equal(h.says(belt).summary, `${DRAFT.instruction}：原文 ${belt.id}`, 'written on the ring, read here');
  assert.equal(h.says(shirt).summary, `原文 ${shirt.id}`);
  assert.deepEqual(plain(h.tones.outdated('img', h.tab()).cards), [shirt.id]);
  assert.equal(h.pv.activeTab(belt.id), h.pv.tabsOf(belt.id)[0].id, 'the ring stays on the tab the user chose there');
  await h.tones.rewrite('img', false);
  await h.sync(); await h.read();
  assert.equal(h.says(shirt).summary, `${DRAFT.instruction}：原文 ${shirt.id}`);
  assert.equal(h.view.map.plainTabs.img, undefined, 'each card has its place already');
  await h.tones.editTab('img', h.tab().id, { name: '小孩', instruction: '講給小孩聽' });
  assert.deepEqual([belt, shirt].map(part => h.pv.tabsOf(part.id)[0].name), ['小孩', '小孩']);
  await h.undos.at(-1).undo();
  assert.deepEqual([belt, shirt].map(part => h.pv.tabsOf(part.id)[0].name), ['十歲小孩', '十歲小孩']);
  const before = h.cards.map(card => h.contents.get(card.path));
  await h.tones.deleteTab('img', h.tab().id);
  assert.deepEqual([belt, shirt].map(part => h.pv.tabsOf(part.id).length), [1, 1]);
  assert.ok(![belt, shirt, below].some(card => /講給十歲/.test(h.contents.get(card.path))));
  await h.undos.at(-1).undo();
  assert.deepEqual([belt, shirt].map(part => h.pv.tabsOf(part.id).length), [2, 2]);
  assert.deepEqual(h.cards.map(card => h.contents.get(card.path)), before, 'one undo brings all of it back, byte for byte');
});

test('a tone only one part had: a rewrite writes the other cards too, and the ring gets no tab of it', async () => {
  const h = await picture();
  const [belt, shirt] = h.kids;
  await h.pv.addTab(belt.id, DRAFT); await h.pv.select(belt.id, null);
  await h.read();
  await h.tones.select('img', h.tones.tabsOf('img')[0].id);
  const zones = h.zones(), steps = h.view.session.history.past?.length;
  await h.tones.rewrite('img', false);
  await h.sync(); await h.read();
  for (const card of h.cards) assert.equal(h.says(card).summary, `${DRAFT.instruction}：原文 ${card.id}`);
  assert.deepEqual(h.names(), ['十歲小孩'], 'still one tone');
  assert.equal(h.pv.tabsOf(shirt.id).length, 0);
  assert.equal(h.zones(), zones);
  assert.equal(h.view.session.history.past?.length, steps + 1, 'one step to take back: the texts');
  await h.travel(false);
  await h.sync(); await h.read();
  assert.equal(h.says(shirt).summary, `原文 ${shirt.id}`);
  assert.equal(h.tones.outdated('img', h.tab()).cards.length, h.cards.length);
});

test('three tones are the most one can add; undo takes the new one away and redo brings it back, shown', async () => {
  const h = await picture();
  for (const name of ['A', 'B', 'C', 'D']) await h.tones.addTab('img', { name, instruction: name });
  assert.deepEqual(h.names(), ['A', 'B', 'C']);
  await h.travel(false);
  assert.deepEqual(h.names(), ['A', 'B']);
  assert.equal(h.tones.activeTab('img'), undefined);
  await h.travel(true);
  assert.equal(h.tab().name, 'C');
});

test('a rewrite that needs a place for the other cards never writes the map outside the write queue: that would clear every undo step', async () => {
  const h = await picture(), [belt] = h.kids;
  await h.pv.addTab(belt.id, DRAFT); await h.pv.select(belt.id, null);
  await h.read(); await h.tones.select('img', h.tones.tabsOf('img')[0].id);
  const { plugin } = h.view, mutate = plugin.mutate.bind(plugin), write = h.view.mapWrite.mapChange.bind(h.view.mapWrite), outside = [];
  let inside = 0;
  plugin.mutate = (work, ...rest) => mutate(async () => { inside++; try { await work(); } finally { inside--; } }, ...rest);
  h.view.mapWrite.mapChange = (...given) => { if (!inside) outside.push(new Error('here').stack); return write(...given); };
  await h.tones.rewrite('img', false);
  assert.ok(h.view.map.plainTabs.img, 'the picture got a place');
  assert.deepEqual(outside, []);
});
test('a rewrite that writes nothing (not agreed to, or failed) leaves the stored tabs as they were; two presses at once are one', async () => {
  const h = await picture(), [belt] = h.kids;
  await h.pv.addTab(belt.id, DRAFT); await h.pv.select(belt.id, null);
  await h.read(); await h.tones.select('img', h.tones.tabsOf('img')[0].id);
  const before = plain(h.view.map.plainTabs), { plugin } = h.view, confirm = plugin.confirmAiUsage, steps = h.view.session.history.past?.length;
  plugin.confirmAiUsage = async () => false;
  await h.tones.rewrite('img', false);
  assert.deepEqual(plain(h.view.map.plainTabs), before);
  assert.equal(h.view.session.history.past?.length, steps);
  assert.equal(h.tab().name, DRAFT.name, 'the same tone still shows');
  plugin.confirmAiUsage = confirm;
  await Promise.all([h.tones.rewrite('img', false), h.tones.rewrite('img', false)]);
  assert.equal(h.view.map.plainTabs.img.length, 1);
});
test('the ring on a tab: a card read on the page of the picture is not on that tab, so it can be renamed and researched; on the ring it is as before', async () => {
  const h = await picture(), [belt] = h.kids;
  await h.pv.addTab(belt.id, DRAFT); h.pv.display(h.view.map.nodes);
  const { plain: tabs } = h.view.treeProof, off = () => [tabs.refuses([belt.id]), h.view.treeProof.actionState(belt, [belt.id], false).readOnly];
  assert.deepEqual(off(), [true, 'plain']);
  h.tones.reading = () => 'img';
  assert.deepEqual(off(), [false, false]);
  await h.read();
  const running = new Map([[belt.id, h.pv.tabsOf(belt.id)[0]]]);
  assert.equal(h.tones.shows(belt.id, running), false, 'the original is read: no mark of the rewrite');
  await h.tones.select('img', h.tones.tabsOf('img')[0].id);
  assert.equal(h.tones.shows(belt.id, running), true);
  assert.deepEqual([...off(), h.pv.locked().size], [true, 'plain', h.cards.length], 'a tone is read: like a tab of a tree, only its text can be changed, and it says so');
  await h.tones.select('img', null);
  assert.deepEqual(off(), [false, false]);
  h.tones.reading = () => null;
  assert.deepEqual(off(), [true, 'plain']);
});
test('全部研究 while the picture is read: the original is researched also when the ring is on a tab; a tone refuses and says where to go', async () => {
  const h = await picture(), { researchBar, treeProof } = h.view, parts = h.kids.slice(0, 2);
  const opened = [], said = [], refuses = h.pv.refuses.bind(h.pv);
  researchBar.openCardChoice = trees => opened.push(trees.map(tree => tree.rootId).sort());
  h.pv.refuses = ids => { const no = refuses(ids); said.push(no); return no; };
  const press = () => { opened.length = said.length = 0; researchBar.pressResearchAll(element('button')); return [plain(opened), plain(said), researchBar.opensWindow()]; };
  const [asEver] = press();
  assert.equal(asEver.length, 1);
  for (const part of parts) await h.pv.addTab(part.id, DRAFT);
  h.pv.display(h.view.map.nodes);
  assert.deepEqual(press(), [[], [true], false], 'on the ring');
  h.tones.reading = () => 'img';
  assert.deepEqual(press(), [asEver, [], true]);
  await h.read(); await h.tones.select('img', h.tones.tabsOf('img')[0].id);
  assert.deepEqual(press(), [[], [true], false]);
  assert.equal(treeProof.summaryLacking(parts[0].id, ''), false, 'and no summary is typed beside a tone');
});
test('a map with a picture book beside it: a tone can be read, and nothing is offered that could not start', async () => {
  const h = await picture();
  await h.tones.addTab('img', DRAFT); await h.read();
  const buttons = () => { const into = element('div'); h.view.treeProof.pictureTabs.paint(into, 'img'); return into.querySelectorAll('button').length; };
  assert.equal(buttons(), 4, 'the original, the tone with its rewrite, and ⋯');
  h.view.researchAll.zonesAllowed = () => false;
  assert.equal(buttons(), 2);
});
test('the ring on a tab, the picture read in the original: the chat may write its cards, their note opens at the text that is read, and no summary is typed into the tab', async () => {
  const h = await picture(), [belt, shirt] = h.kids, { treeProof } = h.view;
  await h.pv.addTab(belt.id, DRAFT); h.pv.display(h.view.map.nodes);
  const tab = h.pv.tabsOf(belt.id)[0].id;
  assert.deepEqual([h.pv.locked().has(belt.id), treeProof.openedCard(belt.id), treeProof.summaryLacking(belt.id, '原文')], [true, tab, true], 'on the ring: the tab, which has no text yet');
  h.tones.reading = () => 'img';
  assert.deepEqual([h.pv.locked().size, treeProof.openedCard(belt.id), treeProof.summaryLacking(belt.id, '原文')], [0, undefined, false]);
  await h.read(); await h.tones.select('img', h.tones.tabsOf('img')[0].id);
  assert.equal(treeProof.openedCard(belt.id), tab, 'read in the tone: its text');
  assert.equal(treeProof.openedCard(shirt.id), undefined, 'this part has no text of it');
  h.tones.reading = () => null;
  assert.equal(h.pv.locked().has(belt.id), true);
});
test('a card on its way out, its note already gone: choosing a tone says nothing about the missing file', async () => {
  const h = await picture(), [belt] = h.kids, plugin = h.view.plugin, opened = [];
  plugin.openDetails = async file => void opened.push(file.path);
  h.tones.reading = () => 'img';
  await h.tones.addTab('img', DRAFT); await h.read();
  h.view.selection.setSelected(belt.id);
  const choose = key => h.tones.select('img', key), key = h.tones.tabsOf('img')[0].id;
  await choose(key);
  assert.deepEqual(opened, [belt.path], 'an open note follows the tone');
  const vault = h.view.noteRecord.vault(), found = vault.getAbstractFileByPath.bind(vault);
  vault.getAbstractFileByPath = path => (path === belt.path ? null : found(path));
  await choose(null);
  assert.equal(opened.length, 1);
});
