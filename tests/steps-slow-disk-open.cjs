// The first map of a vault on a slow disk (a synced folder whose files are not on this computer yet): what VAM reads before it, the maps
// and, while Obsidian has no index, every note, and then the cards of that map. The disk here is as Obsidian's own is: however many
// files are asked for at once, it reads one after the other. A test whose disk answered them all together (0.41.0 had only such) sees nothing.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { fixture, load, obsidian, DEFAULT_SETTINGS } = require('./support.cjs');
/** Obsidian's adapter: the one public way past its line is `readLocalFile`. */
class Disk { getFullPath(path) { return `/vault/${path}`; } static readLocalFile(path) { return Disk.now.fetch(path.slice('/vault/'.length)); } }
obsidian.FileSystemAdapter = Disk;
const { Repository } = load('repository.ts', { obsidian });
const { createNoteReadContext } = load('core/note-read-context.ts', { obsidian });
const { MapFiles } = load('experiences/visual-map/map-files.ts', { obsidian });
const { fetchMaps } = load('experiences/visual-map/card-store-host.ts', { obsidian });
const { NoteLoading } = load('experiences/visual-map/note-loading.ts', { obsidian });
const { element, texts } = require('./support-dom.cjs');
const { withCardBlock, readCardData } = load('core/card-data.ts', { obsidian });

const AT_ONCE = 8;
/** `maps` maps of two cards each. The first read of a file waits for the disk, which answers all it was asked so far together: `waits` counts how often. */
async function slowVault(maps, { indexed = true } = {}) {
  const { app, contents } = fixture('en');
  const made = new Repository(app, { ...DEFAULT_SETTINGS, language: 'en' }), paths = [], notes = [];
  for (let i = 0; i < maps; i++) {
    const path = await made.createMap(`Map ${i}`), map = await made.readMap(path);
    for (const name of ['One', 'Two']) map.nodes.push(await made.createNote(`${name} of ${i}`, 'model-a', map, path, 'workspace'));
    await made.saveMap(path, map);
    paths.push(path); notes.push(...map.nodes.map(node => node.path));
  }
  if (!indexed) app.metadataCache.getFileCache = () => null;
  const disk = { waits: 0, most: 0, asked: [], here: new Map() };
  disk.fetch = path => { if (!disk.here.has(path)) disk.here.set(path, new Promise(done => disk.asked.push(done))); return disk.here.get(path); };
  let line = Promise.resolve();
  for (const method of ['read', 'cachedRead']) app.vault[method] = file => (line = line.then(() => disk.fetch(file.path)).then(() => contents.get(file.path)));
  Disk.now = disk;
  app.vault.adapter = Object.assign(new Disk(), app.vault.adapter);
  disk.run = async work => {
    let ended = false; const result = work().finally(() => { ended = true; });
    while (!ended) {
      for (let i = 0; i < 5; i++) await new Promise(done => setImmediate(done));
      const now = disk.asked.splice(0);
      if (now.length) { disk.waits++; disk.most = Math.max(disk.most, now.length); now.forEach(answer => answer()); }
    }
    return result;
  };
  const repo = new Repository(app, { ...DEFAULT_SETTINGS, language: 'en' });
  repo.cards.start();
  return { app, repo, contents, disk, paths, notes };
}

test('the maps are read some at a time before the first note is', async () => {
  const { repo, disk, notes } = await slowVault(40);
  assert.equal((await disk.run(() => repo.readNote(notes[0]))).title, 'One of 0');
  assert.ok(disk.waits <= 40 / AT_ONCE + 2, `${disk.waits} waits for 40 maps`);
  assert.ok(disk.most <= AT_ONCE, `${disk.most} files at once`);
});

test('without an index of Obsidian, the notes are read some at a time to find the maps, and the maps keep their order', async () => {
  const { repo, disk, paths } = await slowVault(20, { indexed: false });
  const found = await disk.run(() => repo.mapFiles());
  assert.deepEqual(found.map(file => file.path).sort(), [...paths].sort());
  assert.ok(disk.waits <= Math.ceil(repo.app.vault.getMarkdownFiles().length / AT_ONCE) + 2 + 20 / AT_ONCE, `${disk.waits} waits for ${repo.app.vault.getMarkdownFiles().length} files`);
});

test('a map file that changes while the others are read counts as it is at the end', async () => {
  const { app, repo, contents, disk, paths, notes } = await slowVault(20);
  const { cachedRead } = app.vault; let changed = false;
  app.vault.cachedRead = file => cachedRead(file).then(text => {
    if (file.path === paths[19] && !changed) { changed = true; contents.set(paths[0], withCardBlock(contents.get(paths[0]))); repo.cards.touch(paths[0]); }
    return text;
  });
  await disk.run(() => repo.readNote(notes[0]));
  assert.equal(readCardData(contents.get(paths[0])).state, 'whole');
  assert.equal(repo.cards.keeps(paths[0]), true);
});

test('the notes on no map (archived, taken off) are read some at a time before the first map opens', async () => {
  const { repo, app, contents, disk, notes } = await slowVault(8);
  const { create } = app.vault, text = contents.get(notes[0]);
  for (let i = 0; i < 40; i++) await create(`${notes[0].slice(0, notes[0].indexOf('/Notes/'))}/Archive/Old ${i}.md`, text.replace(/^node-id:.*$/m, `node-id: old-${i}`));
  assert.equal(await disk.run(() => repo.adoptOrphanNodeNotes()), 0);
  assert.ok(disk.waits <= 40 / AT_ONCE + 4, `${disk.waits} waits for 40 notes`);
});

test('an empty tab says that the maps are being read, until the last open under way ends; a quick one and a drawn tab say nothing', async () => {
  const contentEl = element('content'), later = ms => new Promise(done => setTimeout(done, ms));
  const loading = new NoteLoading({ contentEl: () => contentEl, closed: () => false });
  const said = () => [...texts(contentEl)].join(' ').includes('Reading your maps');
  await loading.whileOpening(() => later(20));
  assert.equal(said(), false, 'a quick open');
  let endFirst, failSecond;
  const first = loading.whileOpening(() => new Promise(done => { endFirst = done; }));
  const second = loading.whileOpening(() => new Promise((_, fail) => { failSecond = fail; }));
  await later(450);
  assert.equal(said(), true, 'still empty after 0.4 s');
  endFirst(); await first;
  assert.equal(said(), true, 'the second map is still being read');
  failSecond(new Error('gone')); await assert.rejects(second, /gone/);
  assert.equal(contentEl.children.length, 0, 'nothing is left behind, also after a failure');
  contentEl.createDiv({ text: 'a map' });
  await loading.whileOpening(() => later(450));
  assert.equal(contentEl.children.length, 1, 'a tab that shows something');
});

test('the cards of the map that opens are read some at a time', async () => {
  const { repo, disk, paths, notes } = await slowVault(20);
  const map = await disk.run(() => repo.readMap(paths[0]));
  const before = disk.waits, ctx = createNoteReadContext(map);
  const read = await disk.run(() => Promise.all(notes.slice(0, 8).map(path => repo.readNote(path, map, ctx))));
  assert.equal(read[0].title, 'One of 0');
  assert.ok(disk.waits - before <= 2, `${disk.waits - before} waits for 8 cards`);
});

test('the map that opens and its cards are read before the other maps of the vault', async () => {
  const { repo, disk, paths, notes } = await slowVault(40);
  await disk.run(() => repo.cards.lookFirst(paths[7]));
  const map = await disk.run(() => repo.readMap(paths[7]));
  const read = await disk.run(() => Promise.all(map.nodes.map(node => repo.readNote(node.path, map, createNoteReadContext(map)))));
  assert.equal(read[0].title, 'One of 7');
  assert.ok(disk.waits <= 3, `${disk.waits} waits: the map, then its cards`);
  await disk.run(() => repo.readNote(notes[0]));
  assert.ok(disk.waits <= 3 + 40 / AT_ONCE + 2, `${disk.waits} waits: any other note waits for all maps, read some at a time`);
});

/** Map 0 keeps the data of its cards itself: its first note has none of it left. */
async function keptVault() {
  const s = await slowVault(12), { contents, paths, notes, app } = s;
  contents.set(paths[0], withCardBlock(contents.get(paths[0])));
  const before = new Repository(app, { ...DEFAULT_SETTINGS, language: 'en' }); before.cards.start();
  await s.disk.run(() => before.updateNote(notes[0], { status: 'completed', summary: 'Kept summary' }));
  assert.doesNotMatch(contents.get(notes[0]), /^status:/m);
  const repo = new Repository(app, { ...DEFAULT_SETTINGS, language: 'en' }); repo.cards.start();
  return { ...s, repo };
}

test('a card written while the other maps are still being read loses nothing its map keeps, and its first read had that too', async () => {
  const s = await keptVault(), { repo, disk, paths, notes, contents } = s;
  await disk.run(() => repo.cards.lookFirst(paths[0]));
  assert.equal((await disk.run(() => repo.readNote(notes[0]))).status, 'completed');
  await disk.run(() => repo.updateNote(notes[0], { detail: 'Written early' }));
  const again = new Repository(s.app, { ...DEFAULT_SETTINGS, language: 'en' }); again.cards.start();
  const note = await disk.run(() => again.readNote(notes[0]));
  assert.deepEqual([note.status, note.summary, note.detail], ['completed', 'Kept summary', 'Written early']);
  assert.equal(readCardData(contents.get(paths[0])).state, 'whole');
});

test('the map that opens lists a note whose data another map keeps: it is read again once that map was', async () => {
  const s = await keptVault(), { repo, disk, paths, notes, contents } = s, told = [];
  const own = (await disk.run(() => new Repository(s.app, { ...DEFAULT_SETTINGS, language: 'en' }).readMap(paths[1]))).nodes[0].path;
  contents.set(paths[1], contents.get(paths[1]).replaceAll(own, notes[0]));
  repo.cards.changed = list => told.push(...list);
  await disk.run(() => repo.cards.lookFirst(paths[1]));
  assert.notEqual((await disk.run(() => repo.readNote(notes[0]))).status, 'completed', 'map 0 was not read yet');
  await disk.run(() => repo.readNote(notes[9]));
  assert.deepEqual(told, [notes[0]]);
  assert.equal((await disk.run(() => repo.readNote(notes[0]))).status, 'completed');
});

test('the map that opens changes while the others are read: what is read next is the new text', async () => {
  const { repo, disk, paths, notes, contents } = await slowVault(20);
  await disk.run(() => repo.cards.lookFirst(paths[3]));
  const map = await disk.run(() => repo.readMap(paths[3]));
  contents.set(map.nodes[0].path, contents.get(map.nodes[0].path).replaceAll('One of 3', 'Changed'));
  repo.cards.touch(map.nodes[0].path);
  assert.equal((await disk.run(() => repo.readNote(map.nodes[0].path))).title, 'Changed');
  assert.ok(notes.length);
});

test('a vault last used with an older version, which kept no last map: its first map is found without the others, with an index and without', async () => {
  for (const indexed of [true, false]) {
    const { app, repo, disk, paths } = await slowVault(40, { indexed });
    app.loadLocalStorage = () => null;
    const files = new MapFiles({ app: () => app, plugin: () => ({ repo, settings: repo.settings }) });
    const found = await disk.run(() => files.firstMap(() => false));
    assert.equal(found, [...paths].sort((a, b) => a.localeCompare(b))[0]);
    assert.ok(disk.waits <= 2, `${disk.waits} waits, index: ${indexed}`);
  }
});

test('what is read for the notes on no map is fetched before the write queue is taken, so a map opens meanwhile', async () => {
  const { repo, disk, paths, contents, notes } = await slowVault(12);
  const map = JSON.parse(contents.get(paths[3]).match(/```agent-map\n([\s\S]*?)\n```/)[1]);
  contents.set(paths[3], contents.get(paths[3]).replace(/```agent-map\n[\s\S]*?\n```/, () => '```agent-map\n' + JSON.stringify({ ...map, nodes: map.nodes.slice(1) }) + '\n```'));
  await disk.run(() => fetchMaps(repo));
  const before = disk.waits;
  await disk.run(() => repo.adoptOrphanNodeNotes());
  assert.equal(disk.waits, before, 'nothing is left to wait for');
  assert.ok(contents.get(paths[3]).includes(notes[6]), 'and the note is back on its map');
});
