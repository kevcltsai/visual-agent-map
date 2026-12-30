// 「複製成新的心智圖」, with and without the notes: the copy can be opened before its files are written, and a closed Obsidian finishes them.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { fixture, load, obsidian } = require('./support.cjs');

const { bareNote, hasNoteText } = load('core/bare-note.ts', { obsidian });
const { UnfinishedWork } = load('core/unfinished-work.ts');
const { readPendingCopy, PendingNotes } = load('core/pending-notes.ts', { obsidian });
const { finishCopies, writeCopiedNotes } = load('experiences/visual-map/map-copy/copy-map.ts', { obsidian });
const plain = value => JSON.parse(JSON.stringify(value));
const FOLDER = 'plugin/pending-notes';

/** Trip over Food (over Soup) and Bed; Food's text links to Soup, to Bed and to a note outside. */
async function trip() {
  const data = fixture('en'), { repo, app, contents, files } = data;
  app.vault.adapter.remove = async path => { files.delete(path); contents.delete(path); };
  app.vault.getFiles = () => [...files.values()].filter(file => file.extension);
  app.fileManager.trashFile = async item => { for (const path of [...files.keys()]) if (path === item.path || path.startsWith(`${item.path}/`)) { files.delete(path); contents.delete(path); } };
  await app.vault.create('Outside.md', 'mine');
  const mapPath = await repo.createMap('Trip');
  const map = await repo.readMap(mapPath), ids = {};
  for (const [title, parent] of [['Root', null], ['Food', 'Root'], ['Soup', 'Food'], ['Bed', 'Root']]) {
    const node = await repo.createNote(title, 'model-a', map, mapPath, 'workspace', { detail: `${title} text`, summary: `${title} in one line` });
    node.parentId = ids[parent] ?? null;
    map.nodes.push(node); ids[title] = node.id;
  }
  map.topicRelations = [{ kind: 'supports', from: ids.Soup, to: ids.Food }, { kind: 'related', from: ids.Soup, to: ids.Bed }];
  map.canvasItems = [{ id: 's1', kind: 'summary', parentId: ids.Food, members: [ids.Soup], text: 'one' }, { id: 'b1', kind: 'boundary', members: [ids.Bed], label: 'x' }];
  await repo.saveMap(mapPath, map);
  const path = Object.fromEntries(map.nodes.map((node, i) => [['Root', 'Food', 'Soup', 'Bed'][i], node.path]));
  await repo.updateNote(path.Food, { detail: 'Food text [[Soup]] [[Bed]] [[Outside]]' });
  await repo.rebuildDerivedData();
  const was = new Map(contents);
  const store = () => new UnfinishedWork(app.vault.adapter, FOLDER, readPendingCopy);
  repo.pendingNotes.store = store();
  const untouched = () => { for (const [file, text] of was) assert.equal(contents.get(file), text, `${file} unchanged`); };
  return { ...data, mapPath, ids, path, store, untouched };
}
const titles = async (repo, map) => (await Promise.all(map.nodes.map(node => repo.readNote(node.path)))).map(note => note.title);

test('a branch becomes a map: its cards, relations and brackets only, links follow the copies, the rest still points out', async () => {
  const h = await trip();
  const copy = await h.repo.duplicateMap(h.mapPath, 'Food', { rootId: h.ids.Food });
  const map = await h.repo.readMap(copy);
  assert.deepEqual(plain(await titles(h.repo, map)), ['Food', 'Soup']);
  assert.deepEqual([map.nodes[0].parentId, map.nodes[1].parentId], [null, map.nodes[0].id]);
  assert.equal(map.topicRelations.length, 1, 'a relation to a card outside is left behind');
  assert.deepEqual(plain(map.canvasItems.map(item => [item.kind, item.parentId, item.members])), [['summary', map.nodes[0].id, [map.nodes[1].id]]]);
  const food = h.contents.get(map.nodes[0].path);
  assert.match(food, /Food text/);
  assert.doesNotMatch(food, new RegExp(h.path.Soup.replace('.md', '')), 'the copy does not link to the original Soup');
  assert.match(food, /\[\[Outside/);
  h.untouched();
});

test('a branch takes the loose pictures along whose lines lead to its cards, with the words on them; the others stay', async () => {
  const h = await trip(), map = await h.repo.readMap(h.mapPath);
  const picture = (id, to) => ({ id, kind: 'annotated-image', path: `${id}.png`, x: 0, y: 0, width: 300, anchors: [{ id: `a-${id}`, x: 0.5, y: 0.5, label: 'door' }], relations: [{ kind: 'related', from: `a-${id}`, to }] });
  map.canvasItems.push(picture('shop', h.ids.Soup), picture('room', h.ids.Bed));
  const { branchAsMap } = load('experiences/visual-map/map-copy/copied-map.ts');
  const pictures = plain(branchAsMap(map, h.ids.Food).canvasItems.filter(item => item.kind === 'annotated-image'));
  assert.deepEqual(pictures.map(item => [item.id, item.anchors[0].label, item.relations.length]), [['shop', 'door', 1]]);
});

test('without the notes: titles, summaries and structure are copied, no text is', async () => {
  const h = await trip();
  const map = await h.repo.readMap(await h.repo.duplicateMap(h.mapPath, 'Bare', { withoutNotes: true }));
  const notes = await Promise.all(map.nodes.map(node => h.repo.readNote(node.path)));
  assert.deepEqual(plain(notes.map(note => [note.title, note.summary, note.detail])), ['Root', 'Food', 'Soup', 'Bed'].map(title => [title, `${title} in one line`, '']));
  assert.equal(map.topicRelations.length, 2);
  h.untouched();
});

test('notesLater: the map and its notes read before any file is there; every file is written once and nothing is kept after', async () => {
  const h = await trip();
  let copy;
  const path = await h.repo.duplicateMap(h.mapPath, 'Later', { notesLater: pending => (copy = pending) });
  const map = await h.repo.readMap(path);
  assert.equal(map.nodes.filter(node => h.contents.has(node.path)).length, 0);
  assert.deepEqual(plain(await titles(h.repo, map)), ['Root', 'Food', 'Soup', 'Bed']);
  assert.equal((await h.store().left()).length, 1, 'kept until it is done');
  const written = [], create = h.app.vault.create;
  h.app.vault.create = async (file, text) => { written.push(file); return create(file, text); };
  await writeCopiedNotes(h.repo, copy);
  assert.deepEqual(written.sort(), plain(map.nodes.map(node => node.path)).sort());
  assert.deepEqual(plain(await h.store().left()), []);
  const before = new Map(h.contents);
  await h.repo.rebuildDerivedData({ roots: [copy.root] });
  for (const node of map.nodes) assert.equal(h.contents.get(node.path).replace(/^updated: .*$/m, ''), before.get(node.path).replace(/^updated: .*$/m, ''), 'nothing is left to put right');
  h.untouched();
});

test('closed in the middle: the next start writes what is missing, completes a cut-off file and leaves what the user changed or removed', async () => {
  const h = await trip();
  let copy;
  const path = await h.repo.duplicateMap(h.mapPath, 'Later', { notesLater: pending => (copy = pending) });
  const [root, food, soup, bed] = copy.notes;
  await h.app.vault.create(root.path, 'My own words, longer than what the copy had. '.repeat(100));
  await h.app.vault.create(food.path, food.text.slice(0, 40));
  await h.repo.updateMap(path, map => { map.nodes = map.nodes.filter(node => node.id !== bed.id); });
  // A new start: nothing in memory, only what is kept.
  const kept = await h.store().left();
  assert.equal(kept.length, 1);
  h.repo.pendingNotes = new PendingNotes(() => h.app, () => false);
  h.repo.pendingNotes.store = h.store();
  for (const one of kept) h.repo.pendingNotes.hold(one);
  assert.equal((await h.repo.readNote(soup.path)).title, 'Soup', 'reads before its file is there');
  await finishCopies(h.repo, kept);
  assert.match(h.contents.get(root.path), /My own words/);
  assert.match(h.contents.get(food.path), /Food text/);
  assert.match(h.contents.get(soup.path), /Soup text/);
  assert.equal(h.contents.has(bed.path), false, 'a card taken off the map gets no note');
  assert.deepEqual(plain(await h.store().left()), []);
  h.untouched();
});

test('closed before the map was there: its folder goes, unless something of the user is in it', async () => {
  for (const mine of [false, true]) {
    const h = await trip();
    const root = h.repo.plannedMapFolder('Half');
    await h.app.vault.createFolder(root);
    if (mine) await h.app.vault.create(`${root}/Mine.md`, 'mine');
    const copy = { version: 1, id: 'c', mapId: 'gone', root, files: [], notes: [{ id: 'x', path: `${root}/Notes/X.md`, text: 'X' }] };
    await h.repo.pendingNotes.begin(copy);
    await finishCopies(h.repo, [copy]);
    assert.equal(h.files.has(root), mine);
    assert.equal(h.contents.has(`${root}/Notes/X.md`), false);
    assert.deepEqual(plain(await h.store().left()), []);
  }
});

test('a file that cannot be written: the first failure is told, and the notes still read', async () => {
  const h = await trip();
  let copy;
  const path = await h.repo.duplicateMap(h.mapPath, 'Later', { notesLater: pending => (copy = pending) });
  h.app.vault.create = async () => { throw new Error('disk full'); };
  await assert.rejects(writeCopiedNotes(h.repo, copy), /disk full/);
  assert.deepEqual(plain(await titles(h.repo, await h.repo.readMap(path))), ['Root', 'Food', 'Soup', 'Bed']);
  assert.equal((await h.store().left()).length, 1);
});

test('a card whose note is missing stops the copy before anything is made', async () => {
  const h = await trip();
  h.files.delete(h.path.Bed); h.contents.delete(h.path.Bed);
  const before = [...h.files.keys()];
  await assert.rejects(h.repo.duplicateMap(h.mapPath, 'Copy'));
  assert.deepEqual([...h.files.keys()], before);
});

test('unfinished work: a half-written or unreadable file is never taken for work', async () => {
  const h = await trip(), { adapter } = h.app.vault;
  await adapter.mkdir(FOLDER);
  await adapter.write(`${FOLDER}/a.json.writing`, '{"ver');
  await adapter.write(`${FOLDER}/b.json`, 'not json');
  await adapter.write(`${FOLDER}/c.json`, JSON.stringify({ version: 2 }));
  assert.deepEqual(plain(await h.store().left()), []);
  assert.equal(await adapter.exists(`${FOLDER}/a.json.writing`), false);
  assert.equal(await adapter.exists(`${FOLDER}/b.json`), true, 'kept for whoever looks');
});

test('bare note: what the user set on the card stays, what is about the text goes', async () => {
  const h = await trip();
  const file = h.app.vault.getAbstractFileByPath(h.path.Food);
  await h.app.vault.process(file, text => text.replace('---\n', '---\ncover: a.png\nresearch-overview: x\ncolor: red\ntags:\n  - mine\nmy-key: 7\n').replace(/$/, '\n\nA paragraph of mine.'));
  const before = h.contents.get(h.path.Food), after = h.repo.bareNote(h.path.Food, before);
  for (const kept of [/^color: red$/m, /- mine/, /^my-key: 7$/m, /Food in one line/, /^# Food$/m]) assert.match(after, kept);
  for (const gone of [/^cover:/m, /research-overview/, /Food text/, /A paragraph of mine/]) assert.doesNotMatch(after, gone);
  assert.equal(hasNoteText(before, after), true);
  assert.equal(hasNoteText(after, h.repo.bareNote(h.path.Food, after)), false, 'a card without a note has nothing to delete');
  assert.equal(typeof bareNote, 'function');
});
