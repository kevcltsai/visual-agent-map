// A map that keeps the data of its cards gives it to their notes when it is deleted, so the trash is complete by itself. When the map
// comes back the notes let go of it again: on the disk they are what they were, whichever way it came back.
process.env.VAM_TEST_OWN_DATA = '1';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { harness } = require('./support-map-delete.cjs');

const MINE = "# my comment\nmy-own: 'mine'  # why\nstatus: 'in progress'\n";
/** An open map with a researched card, one with the user's own properties and text, and a plain one. */
async function deletable() {
  const h = harness(), a = await h.map('Alpha', ['One', 'Two', 'Three']), [one, two, three] = a.nodes.map(node => node.path);
  await h.repo.updateNote(one, { status: 'completed', research: 'What was found.', detail: '### Finding\n\nFifteen per cent.' });
  await h.repo.updateNote(two, { status: 'completed' });
  await h.plugin.rebuildDerivedData(); await h.settle();
  const disk = h.contents.raw;
  disk.set(two, `${disk.get(two).replace('---\n', `---\n${MINE}`)}\nMy last sentence.\n`);
  h.repo.cards.touch(two);
  const view = await h.open(a.mapPath);
  const files = () => Object.fromEntries([one, two, three].map(path => [path, disk.get(path)]));
  const cards = async () => JSON.stringify(await Promise.all([one, two, three].map(async path => ({ ...await h.repo.readNote(path) }))));
  const data = () => disk.get(a.mapPath);
  const was = { files: files(), cards: await cards(), data: data() };
  assert.match(was.data, /agent-map-cards/); assert.match(was.files[two], /# my comment\nmy-own: 'mine'  # why\nstatus: 'in progress'/);
  return { h, a, view, one, two, three, disk, files, cards, data, was,
    /** A delete that could not go through writes the lines of the map anew: in any order, with the same properties. */
    async same(how) {
      const lines = text => text.split('\n').map(line => (line.startsWith('{"id"') && line.endsWith('}}') ? JSON.stringify(Object.entries(JSON.parse(line).props).sort()) + JSON.parse(line).id : line)).sort();
      assert.deepEqual(files(), was.files, how); assert.equal(await cards(), was.cards, how);
      assert.deepEqual(lines(data()), lines(was.data), how);
    } };
}

for (const [at, what] of [[1, 'with its notes'], [0, 'without them']]) test(`a map deleted ${what} and restored: every note on the disk is what it was, and so is every card`, async () => {
  const d = await deletable(), { h, view } = d;
  await h.answer(view, at);
  assert.equal(h.files.has(d.one), at === 0);
  if (!at) assert.match(d.disk.get(d.one), /^status: completed$/m, 'without a map the note says it itself');
  await view.historyTravel.travel(false); await h.settle();
  await d.same('undo');
  await view.historyTravel.travel(true); await view.historyTravel.travel(false); await h.settle();
  await d.same('redo and undo');
  await view.historyTravel.travel(true); view.sessionState.history.clear();
  await view.mapFile.restoreFromUi(); await h.settle();
  await d.same('the Restore button');
});

for (const [at, what] of [[1, 'at the map file'], [3, 'at a note']]) test(`a delete that failed ${what} leaves what was there`, async () => {
  const d = await deletable();
  d.h.failTrashAt = at;
  await d.h.answer(d.view, 1);
  assert.equal(d.view.map?.id, d.a.id);
  await d.same('as it was');
});

test('a card that could not be removed keeps its note as it was', async () => {
  const d = await deletable(), file = d.h.app.vault.getAbstractFileByPath(d.one);
  d.h.failTrashAt = 1;
  await assert.rejects(d.h.repo.app.fileManager.trashFile(file), /disk says no/);
  await d.same('as it was');
});

test('what the user changed in a note while its map was gone stays, and the card says it', async () => {
  const d = await deletable(), { h, view } = d;
  await h.answer(view, 0);
  d.disk.set(d.one, `${d.disk.get(d.one).replace(/^status: completed$/m, 'status: error')}\nWritten meanwhile.\n`);
  h.repo.cards.touch(d.one);
  await view.historyTravel.travel(false); await h.settle();
  assert.equal(d.disk.get(d.one), `${d.was.files[d.one]}\nWritten meanwhile.\n`);
  assert.equal((await h.repo.readNote(d.one)).status, 'error');
});

test('a note that cannot be written keeps its record; the others and the map come back all the same', async () => {
  const d = await deletable(), { h, view, disk } = d, { cards } = h.repo;
  await h.answer(view, 1);
  const take = cards.takeRecord.bind(cards), failed = [];
  cards.failed = path => failed.push(path);
  cards.takeRecord = (file, change) => (file.path === d.one ? Promise.reject(new Error('disk says no')) : take(file, change));
  await view.historyTravel.travel(false); await h.settle();
  assert.equal(view.map?.id, d.a.id); assert.equal(await d.cards(), d.was.cards);
  assert.match(disk.get(d.one), /^status: completed$/m); assert.ok(failed.includes(d.one));
  assert.deepEqual([disk.get(d.two), disk.get(d.three)], [d.was.files[d.two], d.was.files[d.three]]);
});

test('what a note says newer is in the map file before the note lets go of it', async () => {
  const d = await deletable(), { h, view, disk } = d, { cards } = h.repo;
  await h.answer(view, 0);
  disk.set(d.one, disk.get(d.one).replace(/^status: completed$/m, 'status: error'));
  cards.touch(d.one);
  const take = cards.takeRecord.bind(cards), seen = [];
  cards.takeRecord = (file, change) => { seen.push(d.data().includes('error')); return take(file, change); };
  await view.historyTravel.travel(false); await h.settle();
  assert.ok(seen.length && seen.every(Boolean), JSON.stringify(seen));
});

test('a map that is gone although its delete failed: the notes keep all they were given', async () => {
  const d = await deletable(), { h, disk } = d, { cards } = h.repo;
  const trash = h.app.fileManager.trashFile, took = [];
  const take = cards.takeRecord.bind(cards);
  cards.takeRecord = (file, change) => { took.push(file.path); return take(file, change); };
  h.app.fileManager.trashFile = async item => { await trash(item); cards.touch(item.path); throw new Error('too late'); };
  await assert.rejects(h.repo.app.fileManager.trashFile(h.app.vault.getAbstractFileByPath(d.a.mapPath)), /too late/);
  assert.deepEqual(took, []);
  assert.match(disk.get(d.one), /^status: completed$/m); assert.match(disk.get(d.three), /^status: idea$/m);
});

test('giving the data back that fails at the second note leaves the first as it was', async () => {
  const d = await deletable(), { h } = d, change = h.app.vault.process;
  let writes = 0;
  h.app.vault.process = (file, ...rest) => (/\/Notes\//.test(file.path) && ++writes === 2 ? Promise.reject(new Error('disk full')) : change.call(h.app.vault, file, ...rest));
  await d.h.answer(d.view, 1);
  assert.ok(writes >= 2, String(writes)); assert.ok(h.files.has(d.a.mapPath));
  await d.same('as it was');
});

for (const [at, what] of [[1, 'with its notes'], [0, 'without them']]) test(`Obsidian set to delete for good, a map deleted ${what}: the notes say everything themselves, and come back as they were`, async () => {
  const d = await deletable(), { h, view } = d;
  h.app.vault.getConfig = key => (key === 'trashOption' ? 'none' : undefined);
  const trash = h.app.vault.adapter.trashLocal, texts = new Map();
  h.app.vault.adapter.trashLocal = async path => { texts.set(path, d.disk.get(path)); return trash(path); };
  await h.answer(view, at);
  assert.match(texts.get(d.one) ?? d.disk.get(d.one), /^status: completed$/m);
  await view.historyTravel.travel(false); await h.settle();
  await d.same('undo');
  h.failTrashAt = h.trash.length + 1;
  await h.answer(view, at);
  await d.same('the map could not go');
});
