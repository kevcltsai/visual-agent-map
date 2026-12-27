// A folder or another map of this vault that is too much for one request: the notes that bear on the task are picked, never all of them sent (B74).
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { fixture, obsidian } = require('./support.cjs');
const { load } = require('./support-replay.cjs');
const plain = value => JSON.parse(JSON.stringify(value));
const quiet = { setTimeout: (...args) => { const timer = setTimeout(...args); if (args[1] > 1000) timer.unref(); return timer; }, clearTimeout };
const src = load('experiences/visual-map/map-sources.ts', { obsidian }, { window: quiet });
const pick = load('core/source-pick.ts');

/** 428 notes in one folder, 14 of them on sleep: about 480,000 characters, as in the walk through that found this. */
async function vault() {
  const data = fixture();
  await data.app.vault.createFolder('Life');
  for (let i = 0; i < 414; i++) (await data.app.vault.create(`Life/雜記 ${i}.md`, '今天買菜，天氣很好。'.repeat(110))).stat = { mtime: i, size: 1 };
  for (let i = 0; i < 14; i++) (await data.app.vault.create(`Life/睡眠 ${i}.md`, `## 睡眠\n${'睡眠要固定。'.repeat(180)}`)).stat = { mtime: 0, size: 1 };
  return data;
}
const characters = groups => groups.reduce((sum, group) => sum + group.documents.reduce((all, document) => all + document.content.length, 0), 0);
const LIMIT = 100_000;
const resolve = (data, topics, sources, over = {}) => src.resolveMapSources(
  { app: data.app, readMap: path => data.repo.readMap(path), external: { sources: [], scope: {}, topics, fits: texts => texts.reduce((sum, text) => sum + text.length, 0) <= LIMIT, ...over } },
  sources, 'Cur/Map.md', new AbortController().signal);
const FOLDER = { kind: 'folder', path: 'Life' };

test('a folder too large for a request: only the notes on the subject, and the panel is told how many were left', async () => {
  const data = await vault();
  const { groups, externalReads } = await resolve(data, [{ own: '為什麼睡眠不足' }], [FOLDER]);
  assert.ok(characters(groups) <= pick.PICK_CHARACTER_LIMIT, `${characters(groups)} characters`);
  assert.equal(groups.length, 1); assert.equal(groups[0].id, 'folder:Life'); assert.equal(groups[0].picked, true);
  for (const document of groups[0].documents) { assert.match(document.path, /睡眠/); assert.equal(document.external, false); assert.equal(document.key, document.path); }
  const read = externalReads.get(src.sourceReadLabel(FOLDER));
  assert.equal(read.total, 428); assert.equal(read.read.length, groups[0].documents.length);
});
test('every card of a batch gets its own notes, and one that nothing bears on gets none', async () => {
  const { groups } = await resolve(await vault(), [{ card: 'a', own: '睡眠' }, { card: 'b', own: '量子穿隧' }], [FOLDER]);
  assert.ok(groups[0].documents.length); for (const document of groups[0].documents) assert.deepEqual(Object.keys(document.forCards), ['a']);
});
test('a message that no note matches still gets some of the folder the user chose, the newest first, within the same limit', async () => {
  const { groups } = await resolve(await vault(), [{ own: '幫我看看', message: true }], [FOLDER]);
  assert.equal(groups[0].documents[0].path, 'Life/雜記 413.md');
  assert.ok(characters(groups) <= pick.PICK_CHARACTER_LIMIT);
  assert.deepEqual(plain((await resolve(await vault(), [{ own: '量子穿隧' }], [FOLDER])).groups), [], 'a card, not a message');
});
test('a folder that fits goes in whole, as before; so does a single note beside a folder that does not', async () => {
  const data = await vault();
  await data.app.vault.createFolder('Small'); await data.app.vault.create('Small/a.md', 'a'); await data.app.vault.create('one.md', '別的事');
  const small = await resolve(data, [{ own: '睡眠' }], [{ kind: 'folder', path: 'Small' }]);
  assert.deepEqual(plain(small.groups.map(group => [group.id, group.picked ?? false])), [['folder:Small', false]]);
  assert.equal(small.externalReads.size, 0);
  const both = await resolve(data, [{ own: '睡眠' }], [FOLDER, { kind: 'file', path: 'one.md' }]);
  assert.deepEqual(plain(both.groups.map(group => group.id)), ['files:one.md', 'folder:Life']);
  assert.ok(characters(both.groups) <= pick.PICK_CHARACTER_LIMIT);
});
test('another map with many cards is picked from too', async () => {
  const data = await vault();
  const path = await data.repo.createMap('Big'); const map = await data.repo.readMap(path);
  map.nodes = data.app.vault.getMarkdownFiles().filter(file => file.path.startsWith('Life/')).map((file, i) => ({ id: `n${i}`, parentId: null, path: file.path, x: 0, y: 0, collapsed: false }));
  await data.repo.saveMap(path, map);
  const { groups } = await resolve(data, [{ own: '睡眠' }], [{ kind: 'map', path }]);
  assert.equal(groups[0].picked, true); assert.ok(characters(groups) <= pick.PICK_CHARACTER_LIMIT);
});
test('a note in the folder and in the vault\'s own notes is a candidate once', async () => {
  const data = await vault();
  const files = [...Array(14)].map((_, i) => ({ key: `vault:Life/睡眠 ${i}.md`, name: `Life/睡眠 ${i}.md`, stamp: '1' }));
  const own = { label: '', files, text: async () => assert.fail('read twice'), document: () => assert.fail('chosen twice'), group: () => assert.fail('a group') };
  const { groups } = await resolve(data, [{ own: '睡眠' }], [FOLDER, src.OWN_NOTES_SOURCE], { own });
  const paths = groups.flatMap(group => group.documents.map(document => document.path));
  assert.equal(new Set(paths).size, paths.length); assert.ok(paths.length > 1);
});
