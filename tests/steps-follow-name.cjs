// The file of a card follows the card's name: `[[name` in the user's own notes finds it. A file the user named stays.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { load, fixture, DEFAULT_SETTINGS, obsidian, core, plain, withExpansionCoordinator } = require('./support.cjs');
const dom = require('./support-dom.cjs');
const TOPICS = 'Agent Workspace/Topics';
const MAP = `${TOPICS}/map-u/Map.md`;
const NOTES = `${TOPICS}/map-u/Notes`;

async function harness(names = ['新卡片']) {
  const { repo, app, contents } = fixture('zh-TW', { linkIndex: true });
  repo.settings = { ...DEFAULT_SETTINGS, language: 'zh-TW', cliModel: 'gpt-6-luna' };
  const doc = { id: 'map-u', title: 'map-u', version: 1, nodes: [], viewport: { x: 0, y: 0, zoom: 1 } };
  await repo.ensureTopicFolders(`${TOPICS}/map-u`);
  await app.vault.create(MAP, core.serializeMap(doc));
  for (const name of names) {
    const made = await repo.createNote(name, 'gpt-6-luna', doc, MAP, 'workspace');
    if (doc.nodes.length) made.parentId = doc.nodes[0].id;
    doc.nodes.push(made);
  }
  await repo.saveMap(MAP, doc);
  await repo.rebuildDerivedData();
  const { VisualAgentMapView } = load('main.ts', { obsidian: { ...obsidian, Notice: dom.makeNotice([]) } }, { createFragment: dom.createFragment });
  const busy = new Set();
  const logged = [];
  const plugin = withExpansionCoordinator({
    repo, settings: repo.settings, running: new Set(), logs: { appendLog: (level, line) => logged.push(line) }, mutate: work => work(),
    rebuildDerivedData: async () => {}, expansionBatches: new Map(), releaseOutline() {}, setOutlineActive() {}, detailsShown: () => false,
    getBookPipelineProgress: () => undefined
  });
  const view = new VisualAgentMapView({ app }, plugin);
  view.path = MAP; view.map = await repo.readMap(MAP); view.contentEl = dom.element('div'); view.render = () => {};
  view.notes = new Map(await Promise.all(view.map.nodes.map(async n => [n.id, await repo.readNote(n.path)])));
  plugin.topicRuns.isRunning = path => busy.has(path);
  const files = () => [...contents.keys()].filter(path => path.startsWith(`${NOTES}/`)).map(path => path.slice(NOTES.length + 1)).sort();
  const rename = (at, title) => view.mapWrite.noteChange(view.map.nodes[at], { title });
  const agrees = async () => {
    const saved = await repo.readMap(MAP);
    assert.deepEqual(plain(saved.nodes.map(n => n.path)), plain(view.map.nodes.map(n => n.path)), 'the open map and the saved one');
    for (const n of saved.nodes) assert.ok(contents.has(n.path), `${n.path} is there`);
  };
  return { view, repo, app, contents, files, rename, agrees, busy, logged };
}

test('a new card that gets a name: its file has that name, a second one of the same name a number; undo and redo go all the way', async () => {
  const h = await harness(['Top', '新卡片', '新卡片']);
  assert.deepEqual(plain(h.files()), ['Top.md', '新卡片 2.md', '新卡片.md']);
  await h.rename(1, '牛肉湯');
  await h.rename(2, '牛肉湯');
  assert.deepEqual(plain(h.files()), ['Top.md', '牛肉湯 2.md', '牛肉湯.md'], h.logged.join());
  await h.agrees();
  await h.rename(1, '羊肉湯');
  assert.deepEqual(plain(h.files()), ['Top.md', '牛肉湯 2.md', '羊肉湯.md'], 'it follows every later name too');
  for (const want of [['Top.md', '牛肉湯 2.md', '牛肉湯.md'], ['Top.md', '新卡片 2.md', '牛肉湯.md'], ['Top.md', '新卡片 2.md', '新卡片.md']]) {
    await h.view.historyTravel.travel(false);
    assert.deepEqual(plain(h.files()), want.sort());
    await h.agrees();
  }
  for (let i = 0; i < 3; i++) await h.view.historyTravel.travel(true);
  assert.deepEqual(plain(h.files()), ['Top.md', '牛肉湯 2.md', '羊肉湯.md']);
  await h.agrees();
  assert.equal((await h.repo.readNote(h.view.map.nodes[1].path)).title, '羊肉湯');
});

test('a file the user named stays, one with work on it stays, and so does one whose rename would open Obsidian\'s links window', async () => {
  const h = await harness(['Top', '新卡片', '新卡片', '新卡片']);
  const mine = h.view.map.nodes[1];
  await h.repo.moveExact(mine.path, `${NOTES}/我的檔名.md`);
  await h.repo.updateMap(MAP, map => { map.nodes[1].path = `${NOTES}/我的檔名.md`; });
  mine.path = `${NOTES}/我的檔名.md`;
  h.busy.add(h.view.map.nodes[2].path);
  const linked = h.view.map.nodes[3].path;
  await h.app.vault.create('Mine.md', `[[${linked}]]`);
  h.app.metadataCache.resolvedLinks['Mine.md'] = { [linked]: 1 };
  const before = h.files();
  for (const at of [1, 2, 3]) await h.rename(at, `名字 ${at}`);
  assert.deepEqual(plain(h.files()), plain(before));
  assert.equal((await h.repo.readNote(mine.path)).title, '名字 1');
  h.app.vault.getConfig = key => (key === 'alwaysUpdateLinks' ? true : undefined);
  await h.rename(3, '再換');
  assert.ok(h.files().includes('再換.md'), 'with "always update links" there is no window');
});

test('the card has its name also when its file cannot be renamed, and words typed since keep both as they are on undo', async () => {
  const h = await harness(['Top', '新卡片']);
  const move = h.repo.moveExact;
  h.repo.moveExact = async () => { throw new Error('read-only'); };
  assert.equal(await h.rename(1, '一'), 'written');
  assert.ok(h.files().includes('新卡片.md'));
  assert.ok(h.logged.some(line => line.includes('note_name_follow_failed')));
  h.repo.moveExact = move;
  await h.rename(1, '二');
  assert.ok(h.files().includes('二.md'));
  await h.repo.updateNote(h.view.map.nodes[1].path, { title: '別的' });
  await assert.rejects(h.view.historyTravel.travel(false));
  assert.ok(h.files().includes('二.md'), 'the file did not go back alone');
  await h.agrees();
});

test('the maintenance command knows today\'s default names in every language, and leaves numbered files of the right name', async () => {
  const { isDefaultNoteName, isNamedAfter } = load('core/default-note-names.ts');
  for (const name of ['新卡片', '新卡片 2', 'New card', 'New card 12', '新的子卡片', '新的子議題 3']) assert.ok(isDefaultNoteName(name), name);
  for (const name of ['新卡片的事', 'New cards', '卡片']) assert.ok(!isDefaultNoteName(name), name);
  assert.ok(isNamedAfter('湯 2', '湯') && isNamedAfter('湯', '湯') && !isNamedAfter('湯麵', '湯') && !isNamedAfter('湯 麵', '湯'));
  const h = await harness(['Top', '新卡片', '新卡片']);
  await h.repo.updateNote(h.view.map.nodes[1].path, { title: '牛肉湯' });
  assert.deepEqual(plain(await h.repo.normalizeGeneratedNoteFilenames()), { renamed: 1, failed: 0 });
  assert.deepEqual(plain(h.files()), ['Top.md', '新卡片 2.md', '牛肉湯.md']);
  assert.deepEqual(plain(await h.repo.normalizeGeneratedNoteFilenames()), { renamed: 0, failed: 0 }, 'nothing is left to do');
});
