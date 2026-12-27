// A map stays a map when the user renames its file: it is known by its mark, not by the name `Map.md`.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { fixture, load, core, obsidian } = require('./support.cjs');

async function renamed() {
  const f = fixture('zh-TW');
  const { repo, app, contents } = f;
  const usual = await repo.createMap('旅行');
  const root = usual.slice(0, -'/Map.md'.length);
  const map = await repo.readMap(usual);
  const card = await repo.createNote('台南', 'gpt-6-luna', map, usual, 'workspace');
  map.nodes.push(card);
  await repo.saveMap(usual, map);
  await repo.rebuildDerivedData();
  const path = `${root}/我的旅行.md`;
  await app.vault.rename(app.vault.getAbstractFileByPath(usual), path);
  return { ...f, root, usual, path, id: map.id, contents };
}

test('a renamed map file is still the map of its folder: nothing calls it broken or puts a second map there', async () => {
  const { repo, root, usual, path, contents } = await renamed();
  assert.deepEqual([...(await repo.brokenTopics())], []);
  const before = contents.get(path);
  await assert.rejects(repo.rebuildMissingMap(root));
  const other = await repo.createMap('別的');
  await assert.rejects(repo.relinkMissingMap(root, other));
  assert.equal(contents.has(usual), false, 'no second map');
  assert.ok(contents.has(other), 'the other map stays where it was');
  assert.equal(contents.get(path), before);
});

test('a renamed map file is found by what asks a folder for its map', async () => {
  const { repo, app, root, path, id } = await renamed();
  assert.deepEqual({ ...(await repo.publishedMap(root)) }, { id, path });
  const { mapFolderOf } = load('experiences/visual-map/attachment-store.ts', { obsidian });
  const { nodes } = await repo.readMap(path);
  assert.equal(mapFolderOf(app, path), root);
  assert.equal(mapFolderOf(app, nodes[0].path), root);
});

test('renaming the topic keeps the name the user gave the map file', async () => {
  const { repo, app, contents, path } = await renamed();
  const next = await repo.renameTopic(path, '長途旅行');
  assert.match(next, /長途旅行\/我的旅行\.md$/);
  assert.equal(core.parseMap(contents.get(next)).title, '長途旅行');
  const saved = await repo.readMap(next);
  assert.ok(app.vault.getAbstractFileByPath(saved.nodes[0].path), 'the cards still find their notes');
});

test('a folder that really has no map is still offered for repair', async () => {
  const { repo, app, root, path } = await renamed();
  await app.vault.rename(app.vault.getAbstractFileByPath(path), 'Elsewhere.md');
  assert.deepEqual([...(await repo.brokenTopics())].map(item => item.root), [root]);
  assert.equal(await repo.rebuildMissingMap(root), `${root}/Map.md`);
});
