// Rebuilding the notes of a map writes a few at a time (renaming a map of 200 cards took 3.7 s, one after another).
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { fixture, load, obsidian, DEFAULT_SETTINGS } = require('./support.cjs');
const { Repository } = load('repository.ts', { obsidian });

async function map(cards) {
  const { app, contents } = fixture('en');
  const repo = new Repository(app, { ...DEFAULT_SETTINGS, language: 'en' });
  const path = await repo.createMap('M'), doc = await repo.readMap(path);
  for (let i = 0; i < cards; i++) doc.nodes.push(await repo.createNote(`Card ${i}`, 'model-a', doc, path, 'workspace'));
  await repo.saveMap(path, doc);
  await repo.rebuildDerivedData();
  const paths = doc.nodes.map(node => node.path), right = new Map(contents);
  // A wrong generated field in every note: each has to be written again.
  for (const note of paths) contents.set(note, contents.get(note).replace(/^topic-state: active$/m, 'topic-state: archived'));
  return { app, repo, contents, paths, right };
}

test('several notes are written at a time, each ends as before, and a second rebuild writes nothing', async () => {
  const { app, repo, contents, paths, right } = await map(20);
  const process = app.vault.process; let running = 0, most = 0, writes = 0;
  app.vault.process = async (file, change) => {
    writes++; most = Math.max(most, ++running);
    await new Promise(resolve => setTimeout(resolve, 2));
    await process(file, change); running--;
  };
  await repo.rebuildDerivedData();
  assert.ok(most > 1 && most <= 8, `${most} at a time`);
  assert.equal(writes, 20);
  for (const note of paths) assert.equal(contents.get(note), right.get(note));
  writes = 0;
  await repo.rebuildDerivedData();
  assert.equal(writes, 0);
});

test('a failed write: no further note is started, and the error comes once the writes under way have ended', async () => {
  const { app, repo } = await map(30);
  const process = app.vault.process; let running = 0, started = 0;
  app.vault.process = async (file, change) => {
    const mine = ++started; running++;
    await new Promise(resolve => setTimeout(resolve, mine === 2 ? 1 : 15));
    running--;
    if (mine === 2) throw new Error('disk full');
    return process(file, change);
  };
  await assert.rejects(repo.rebuildDerivedData(), /disk full/);
  assert.equal(running, 0, 'a caller that undoes the writes does not race with them');
  const then = started;
  assert.ok(then <= 8, `${then} started`);
  await new Promise(resolve => setTimeout(resolve, 40));
  assert.equal(started, then);
});

test('the maps are read a few at a time, and come back in the order of the files with the unreadable ones apart', async () => {
  const { readMaps } = load('core/repository-note-lookups.ts', { obsidian });
  const files = Array.from({ length: 20 }, (_, i) => ({ path: `${i}.md` }));
  let running = 0, most = 0;
  const { readable, failures } = await readMaps(files, async path => {
    most = Math.max(most, ++running);
    await new Promise(resolve => setTimeout(resolve, path === '0.md' ? 15 : 1)); running--;
    if (path === '3.md' || path === '7.md') throw new Error(`bad ${path}`);
    return { id: path };
  });
  assert.ok(most > 1 && most <= 8, `${most} at a time`);
  assert.deepEqual(readable.map(item => [item.file.path, item.map.id]).flat().join(), files.filter(f => !['3.md', '7.md'].includes(f.path)).map(f => `${f.path},${f.path}`).join());
  assert.deepEqual([...failures.map(item => item.path)], ['3.md', '7.md']);
  assert.match(failures[0].error, /bad 3\.md/);
});
