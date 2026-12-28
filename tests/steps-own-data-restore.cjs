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
    async same(how) { assert.deepEqual(files(), was.files, how); assert.equal(await cards(), was.cards, how); assert.equal(data(), was.data, how); } };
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

test('a delete that failed half-way puts back what was there', async () => {
  const d = await deletable();
  d.h.failTrashAt = 3;
  await d.h.answer(d.view, 1);
  await d.same('put back');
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

test('a note that cannot be written keeps its record, and the map comes back all the same', async () => {
  const d = await deletable(), { h, view } = d;
  await h.answer(view, 1);
  const process = h.app.vault.process;
  h.repo.cards.takeRecord = async () => { throw new Error('disk says no'); };
  await view.historyTravel.travel(false); await h.settle();
  h.app.vault.process = process;
  assert.equal(view.map?.id, d.a.id); assert.equal(await d.cards(), d.was.cards);
});
