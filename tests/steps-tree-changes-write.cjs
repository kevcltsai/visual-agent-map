// Tree kinds P6: writing `aligned-to` (repository) and the changed / affected marks (view).
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { fixture, core } = require('./support.cjs');

const MAP = 'Agent Workspace/Topics/map-a/Map.md';
const HASH = (c) => `${c}`.repeat(14);

async function noteFixture() {
  const { repo, app, contents } = fixture('en');
  const mapDoc = { id: 'map-a', title: 'map-a', version: 1, nodes: [], viewport: { x: 0, y: 0, zoom: 1 } };
  await repo.ensureTopicFolders('Agent Workspace/Topics/map-a');
  await app.vault.create(MAP, core.serializeMap(mapDoc));
  const node = await repo.createNote('Card', 'gpt-6-luna', mapDoc, MAP, 'workspace');
  mapDoc.nodes.push(node);
  await repo.saveMap(MAP, mapDoc);
  return { repo, contents, node, path: node.path };
}

test('repository writeAlignedTo: sets only the key; body and updated keep their bytes; same value writes nothing', async () => {
  const { repo, contents, path } = await noteFixture();
  const before = contents.get(path);
  assert.equal(await repo.writeAlignedTo(path, [`a:${HASH('1')}`]), 'written');
  const after = contents.get(path);
  assert.ok(after.includes('aligned-to'));
  assert.equal(after.split('---').slice(2).join('---'), before.split('---').slice(2).join('---'));
  assert.ok(!/^updated:/m.test(after));
  assert.equal(JSON.stringify((await repo.readNote(path, undefined)).alignedTo), JSON.stringify([`a:${HASH('1')}`]));
  assert.equal(await repo.writeAlignedTo(path, [`a:${HASH('1')}`]), 'same');
  assert.equal(contents.get(path), after);
  assert.equal(await repo.writeAlignedTo(path, []), 'written');
  assert.equal(contents.get(path), before);
  assert.equal(await repo.writeAlignedTo(path, []), 'same');
});

test('repository writeAlignedTo: an ai-locked card and a refused authorize are skipped', async () => {
  const { repo, contents, path } = await noteFixture();
  assert.equal(await repo.writeAlignedTo(path, [`a:${HASH('1')}`], { authorize: () => false }), 'skipped');
  assert.ok(!contents.get(path).includes('aligned-to'));
  await repo.writeAiLocked(path, true);
  const locked = contents.get(path);
  assert.equal(await repo.writeAlignedTo(path, [`a:${HASH('1')}`]), 'skipped');
  assert.equal(contents.get(path), locked);
});

test('repository writeAlignedTo: a bad stored shape reads as none', async () => {
  const { repo, contents, path } = await noteFixture();
  contents.set(path, contents.get(path).replace(/^---\n/, '---\naligned-to: nonsense\n'));
  assert.equal((await repo.readNote(path, undefined)).alignedTo, undefined);
});
