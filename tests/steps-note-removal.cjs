// 「刪除筆記，保留標題和摘要」 of one card, several, or a branch: backed up first, one undo for all, and finished after a closed Obsidian.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const nodePath = require('node:path');
const vm = require('node:vm');
const { buildSync } = require('./build.cjs');
const { fixture, DEFAULT_SETTINGS, obsidian, core, withExpansionCoordinator } = require('./support.cjs');
const dom = require('./support-dom.cjs');

const MAP = 'Agent Workspace/Topics/old/Map.md', FOLDER = 'plugin/pending-removals';
let code;
function bundleOf(Notice) {
  code ??= buildSync({ stdin: { contents: "export * from './main'; export { finishRemovals, readNoteRemoval } from './experiences/visual-map/note-removal'; export { UnfinishedWork } from './core/unfinished-work'; export { MapCopies } from './experiences/visual-map/map-copy/map-copies';", resolveDir: nodePath.resolve(__dirname, '..'), loader: 'ts', sourcefile: 'removal-entry.ts' }, external: ['obsidian', 'node:*'] }).outputFiles[0].text;
  const module = { exports: {} };
  const ob = { Component: class {}, MarkdownRenderChild: class {}, ...obsidian, Notice, Modal: dom.makeModal(), setTooltip() {} };
  vm.runInNewContext(code, { module, exports: module.exports, require: name => (name === 'obsidian' ? ob : require(name)), console, TextDecoder, TextEncoder, Blob, crypto: require('node:crypto').webcrypto, process, AbortController, Option: class {}, HTMLInputElement: class {}, HTMLTextAreaElement: class {}, HTMLSelectElement: class {}, window: { setTimeout, clearTimeout, createFragment: dom.createFragment } });
  return module.exports;
}

/** Root over Stay and Trip; Trip over Food and Bare, a card without a note. */
async function harness() {
  const { repo, app, contents, files } = fixture('en', { linkIndex: true });
  const settings = (repo.settings = { ...DEFAULT_SETTINGS, language: 'en' });
  app.scope = { appScope: true };
  app.workspace = { ...app.workspace, requestSaveLayout() {} };
  app.vault.adapter.remove = async path => { files.delete(path); contents.delete(path); };
  const map = { id: 'old', title: 'old', version: 1, nodes: [], viewport: { x: 0, y: 0, zoom: 1 } };
  await repo.ensureTopicFolders('Agent Workspace/Topics/old');
  await app.vault.create(MAP, core.serializeMap(map));
  const ids = {}, path = {};
  for (const [title, parent] of [['Root', null], ['Stay', 'Root'], ['Trip', 'Root'], ['Food', 'Trip'], ['Bare', 'Trip']]) {
    const node = await repo.createNote(title, 'm', map, MAP, 'workspace', { detail: title === 'Bare' ? '' : `${title} text`, summary: `${title} in one line` });
    node.parentId = ids[parent] ?? null;
    map.nodes.push(node); ids[title] = node.id; path[title] = node.path;
  }
  await repo.saveMap(MAP, map);
  await repo.rebuildDerivedData();
  const notices = [], Notice = dom.makeNotice(notices), bundle = bundleOf(Notice), errors = [], views = [], backups = [], logs = { appendLog() {} };
  const kept = new bundle.UnfinishedWork(app.vault.adapter, FOLDER, bundle.readNoteRemoval);
  let queue = Promise.resolve();
  const plugin = withExpansionCoordinator({
    repo, app, settings, running: new Set(), logs, mapCopies: { removals: kept }, rebuildDerivedData: () => repo.rebuildDerivedData(), expansionBatches: new Map(), releaseOutline() {}, setOutlineActive() {}, detailsShown: () => false, closeStaleDetails() {}, syncOutline() {}, views: () => views,
    reread: 0, rereadAllViews() { this.reread++; },
    backupBookNote: async (file, text) => { backups.push([file, text]); return { ok: true }; },
    mutate(work) { const result = queue.then(async () => { await work(); for (const view of views) await view.mapDiskSync.synchronize(); }); queue = result.catch(error => { errors.push(error); }); return result; }
  });
  const view = new bundle.VisualAgentMapView({ app }, plugin);
  view.path = MAP; view.map = await repo.readMap(MAP); view.contentEl = dom.element('div'); view.mapCanvas.stageEl = dom.element('div');
  view.mapCamera.focusNode = () => {}; view.openDetails = () => {}; view.render = () => {};
  view.mapWrite.hydrate = async () => { view.notes = new Map(await Promise.all(view.map.nodes.map(async node => [node.id, await repo.readNote(node.path)]))); };
  await view.mapWrite.hydrate();
  views.push(view);
  const h = { trash: app.vault.adapter.trash, Notice, repo, app, contents, files, notices, errors, ids, path, view, plugin, bundle, backups, kept };
  h.idle = async () => { for (let i = 0; i < 4; i++) { await queue; await dom.tick(); } };
  h.remove = async (names, branch) => { view.topicRemoval.cardActions.deleteNotes(names.map(name => ids[name]), branch); await h.idle(); };
  h.travel = async again => { const done = view.historyTravel.travel(again); void done?.catch(() => {}); await done; await h.idle(); };
  h.has = title => contents.get(path[title]).includes(`${title} text`);
  h.said = () => notices.map(notice => String(notice.message ?? notice.text ?? notice)).join('\n');
  return h;
}

test('a branch: its notes go, titles and summaries stay, the rest of the map is untouched, and one undo brings every byte back', async () => {
  const h = await harness(), before = new Map(h.contents);
  await h.remove(['Trip'], true);
  assert.deepEqual(h.errors, []);
  assert.deepEqual(['Root', 'Stay', 'Trip', 'Food'].map(h.has), [true, true, false, false]);
  for (const title of ['Trip', 'Food']) {
    const note = await h.repo.readNote(h.path[title]);
    assert.deepEqual([note.title, note.summary, note.detail], [title, `${title} in one line`, '']);
    assert.equal(h.view.notes.get(h.ids[title]).detail, '', 'the open map shows it too');
  }
  assert.equal(h.contents.get(h.path.Bare), before.get(h.path.Bare), 'a card without a note is not written');
  assert.deepEqual(h.backups.map(([file]) => file).sort(), [h.path.Food, h.path.Trip].sort());
  for (const [file, text] of h.backups) assert.equal(text, before.get(file), 'backed up as it was');
  assert.match(h.said(), /2/);
  assert.equal((await h.kept.left()).length, 0);
  await h.travel(false);
  assert.deepEqual(h.errors, []);
  for (const [file, text] of before) assert.equal(h.contents.get(file), text, `${file} is back`);
  await h.travel(true);
  assert.deepEqual(['Trip', 'Food'].map(h.has), [false, false]);
});

test('the notice with its Undo goes when the notes are back, also by the key', async () => {
  const h = await harness();
  await h.remove(['Trip'], true);
  const [notice] = h.Notice.all;
  assert.equal(notice.hidden, false);
  h.view.history.bookSaved(); // a picture book that saves its progress meanwhile leaves the step
  await h.travel(false);
  assert.equal(notice.hidden, true);
});

test('one card, and several: only those', async () => {
  const one = await harness();
  await one.remove(['Trip'], false);
  assert.deepEqual(['Trip', 'Food'].map(one.has), [false, true]);
  const two = await harness();
  await two.remove(['Stay', 'Food'], false);
  assert.deepEqual(['Root', 'Stay', 'Trip', 'Food'].map(two.has), [true, false, true, false]);
  await two.travel(false);
  assert.deepEqual(['Stay', 'Food'].map(two.has), [true, true]);
});

test('nothing to delete says so and is no step to undo', async () => {
  const h = await harness();
  await h.remove(['Bare'], false);
  assert.deepEqual([h.backups.length, h.view.history.undoEntry], [0, undefined]);
  assert.equal(h.notices.length, 1);
});

test('a note that cannot be backed up is not touched, and what the map shows is read again', async () => {
  const h = await harness();
  h.plugin.backupBookNote = async () => ({ ok: false });
  await h.remove(['Trip'], true);
  assert.deepEqual(['Trip', 'Food'].map(h.has), [true, true]);
  assert.equal(h.errors.length, 1);
  assert.equal(h.plugin.reread, 1);
  assert.equal(h.view.history.undoEntry, undefined);
});

test('what the user wrote is in the trash when its note is deleted, and nothing is deleted when it can not be put there', async () => {
  const h = await harness(), before = ['Trip', 'Food'].map(title => h.contents.get(h.path[title]));
  const { trashSystem } = h.app.vault.adapter;
  h.app.vault.adapter.trashSystem = async () => { throw new Error('no trash'); };
  await h.remove(['Trip'], true);
  assert.deepEqual(['Trip', 'Food'].map(h.has), [true, true]);
  assert.equal(h.errors.length, 1);
  h.app.vault.adapter.trashSystem = trashSystem;
  await h.remove(['Trip'], true);
  assert.deepEqual([...h.trash.values()].sort(), before.sort(), 'byte for byte, one each');
  assert.deepEqual([...h.contents.keys()].filter(path => path.startsWith('.visual-agent-map')), []);
  // Obsidian set to its own trash folder, or no trash of the system here.
  const own = [];
  h.app.vault.adapter.trashLocal = async at => { own.push(at); };
  h.app.vault.getConfig = () => 'local';
  await h.remove(['Stay']);
  assert.match(own[0], /\/Deleted notes \d{4}-\d\d-\d\d \d{6}$/);
});

test('a note changed while it runs keeps its text, and undo leaves it alone', async () => {
  const h = await harness();
  h.plugin.backupBookNote = async (file) => { if (file === h.path.Food) h.contents.set(file, `${h.contents.get(file)}\nNew words.`); return { ok: true }; };
  await h.remove(['Trip'], true);
  assert.deepEqual(['Trip', 'Food'].map(h.has), [false, true]);
  await h.travel(false);
  assert.equal(h.has('Trip'), true);
  assert.match(h.contents.get(h.path.Food), /New words\./);
});

const workOf = (h, titles) => titles.map(title => ({ path: h.path[title], before: h.contents.get(h.path[title]), after: h.repo.bareNote(h.path[title], h.contents.get(h.path[title])) }));

test('closed in the middle: the next start backs up and empties the rest, and leaves a note that was changed since', async () => {
  const h = await harness(), notes = workOf(h, ['Trip', 'Food', 'Stay']), trashed = [];
  await h.kept.keep({ id: 'cut', notes });
  h.contents.set(h.path.Trip, notes[0].after); // done before it was closed
  h.contents.set(h.path.Stay, `${h.contents.get(h.path.Stay)}\nNew words.`);
  const { removed } = await h.bundle.finishRemovals(h.repo, h.kept, h.plugin.backupBookNote, async list => { trashed.push(...list.map(note => note.path)); });
  assert.deepEqual(trashed, [h.path.Food], 'only what is still there goes to the trash again');
  assert.deepEqual(['Trip', 'Food', 'Stay'].map(h.has), [false, false, true]);
  assert.equal(h.backups.length, 1);
  assert.deepEqual(Array.from(removed, note => note.path).sort(), [h.path.Food, h.path.Trip].sort(), 'both can go back, also the one done before');
  assert.equal((await h.kept.left()).length, 0);
});

test('closed in the middle: the start says so, and its Undo puts all of them back', async () => {
  const h = await harness(), before = new Map(h.contents), notes = workOf(h, ['Trip', 'Food']);
  await h.kept.keep({ id: 'cut', notes });
  h.contents.set(h.path.Trip, notes[0].after);
  const copies = new h.bundle.MapCopies(h.plugin);
  copies.removals = h.kept;
  await copies.finish();
  assert.deepEqual(['Trip', 'Food'].map(h.has), [false, false]);
  const [notice] = h.Notice.all;
  assert.match(h.said(), /2/);
  notice.actions[0].click();
  await h.idle();
  assert.deepEqual(h.errors, []);
  for (const [file, text] of before) assert.equal(h.contents.get(file), text, `${file} is back`);
  assert.equal(h.plugin.reread, 1);
  assert.equal((await h.kept.left()).length, 0);
});

test('the Undo of that start leaves a note changed since, and names it', async () => {
  const h = await harness(), before = new Map(h.contents);
  await h.kept.keep({ id: 'cut', notes: workOf(h, ['Trip', 'Food']) });
  const copies = new h.bundle.MapCopies(h.plugin);
  copies.removals = h.kept;
  await copies.finish();
  h.contents.set(h.path.Food, `${h.contents.get(h.path.Food)}\nNew words.`);
  h.Notice.all[0].actions[0].click();
  await h.idle();
  assert.equal(h.contents.get(h.path.Trip), before.get(h.path.Trip));
  assert.match(h.contents.get(h.path.Food), /New words\./);
  assert.equal(h.Notice.all.length, 2);
  assert.match(h.Notice.all[1].message, /Food/);
  assert.doesNotMatch(h.Notice.all[1].message, /Trip/);
});

test('a backup that fails at that start: what is gone is told with its Undo, the rest keeps its text, and no later start deletes again', async () => {
  const h = await harness(), before = new Map(h.contents), good = h.plugin.backupBookNote, notes = workOf(h, ['Trip', 'Food']);
  await h.kept.keep({ id: 'cut', notes });
  h.contents.set(h.path.Trip, notes[0].after); // done before it was closed
  const copies = new h.bundle.MapCopies(h.plugin);
  copies.removals = h.kept;
  h.plugin.backupBookNote = async () => ({ ok: false });
  await copies.finish();
  assert.deepEqual(['Trip', 'Food'].map(h.has), [false, true]);
  const [notice] = h.Notice.all;
  assert.deepEqual([h.Notice.all.length, notice.timeout], [1, 0], 'it stays until it is read');
  assert.match(h.said(), /backup could not be saved[^]*: 1\./);
  notice.actions[0].click();
  await h.idle();
  for (const [file, text] of before) assert.equal(h.contents.get(file), text, `${file} is back`);
  h.plugin.backupBookNote = good;
  await copies.finish();
  for (const [file, text] of before) assert.equal(h.contents.get(file), text, `${file} stays`);
  assert.equal((await h.kept.left()).length, 0);
});

test('a backup that fails at that start before any note is gone: it is told, without an Undo', async () => {
  const h = await harness();
  await h.kept.keep({ id: 'cut', notes: workOf(h, ['Trip', 'Food']) });
  const copies = new h.bundle.MapCopies(h.plugin);
  copies.removals = h.kept;
  h.plugin.backupBookNote = async () => ({ ok: false });
  await copies.finish();
  assert.deepEqual(['Trip', 'Food'].map(h.has), [true, true]);
  assert.deepEqual([h.Notice.all.length, h.Notice.all[0].actions.length, h.Notice.all[0].timeout], [1, 0, 0]);
});

/** Every write in the plugin's folder and of these notes fails until the returned function is called. */
function fullDisk(h, titles) {
  const { write } = h.app.vault.adapter, raw = h.repo.updateNoteRawGuarded, full = async () => { throw new Error('no space left'); };
  h.app.vault.adapter.write = full;
  h.repo.updateNoteRawGuarded = function (file, ...rest) { return titles.some(title => h.path[title] === file) ? full() : raw.call(this, file, ...rest); };
  return () => { h.app.vault.adapter.write = write; h.repo.updateNoteRawGuarded = raw; };
}

test('the Undo of that start on a full disk: what fits goes back, the rest is told and can be pressed again', async () => {
  const h = await harness(), before = new Map(h.contents);
  await h.kept.keep({ id: 'cut', notes: workOf(h, ['Trip', 'Food']) });
  const copies = new h.bundle.MapCopies(h.plugin);
  copies.removals = h.kept;
  await copies.finish();
  const room = fullDisk(h, ['Food']);
  h.Notice.all[0].actions[0].click();
  await h.idle();
  assert.deepEqual(['Trip', 'Food'].map(h.has), [true, false]);
  assert.equal(h.Notice.all.length, 2, 'no word of a change that nobody made');
  assert.match(h.said(), /not back yet: 1\./);
  room();
  h.Notice.all[1].actions[0].click();
  await h.idle();
  for (const [file, text] of before) assert.equal(h.contents.get(file), text, `${file} is back`);
  assert.equal(h.Notice.all.length, 2);
  assert.equal((await h.kept.left()).length, 0);
});

test('an undo that was cut off and cannot be finished: it says that notes are not back, and the next start or a press gives them back', async () => {
  for (const press of [true, false]) {
    const h = await harness(), before = new Map(h.contents), notes = workOf(h, ['Trip', 'Food']);
    await h.kept.keep({ id: 'cut', back: true, notes });
    for (const note of notes) h.contents.set(note.path, note.after);
    const copies = new h.bundle.MapCopies(h.plugin);
    copies.removals = h.kept;
    const room = fullDisk(h, ['Trip', 'Food']);
    await copies.finish();
    assert.equal(h.Notice.all.length, 1);
    assert.match(h.said(), /not back yet: 2\./);
    assert.doesNotMatch(h.said(), /deleted/);
    room();
    if (press) { h.Notice.all[0].actions[0].click(); await h.idle(); } else await copies.finish();
    for (const [file, text] of before) assert.equal(h.contents.get(file), text, `${file} is back`);
    assert.equal((await h.kept.left()).length, 0);
  }
});

test('undo of a removal whose notes cannot all be written: it says why, and pressing undo again puts the rest back', async () => {
  for (const full of [['Food'], ['Trip', 'Food']]) {
    const h = await harness(), before = new Map(h.contents);
    await h.remove(['Trip'], true);
    const room = fullDisk(h, full);
    await assert.rejects(h.view.historyTravel.travel(false), new RegExp(`not back yet: ${full.length}\\.`));
    await h.idle();
    assert.deepEqual(['Trip', 'Food'].map(h.has), [full.length === 1, false]);
    room();
    await h.travel(false);
    for (const [file, text] of before) assert.equal(h.contents.get(file), text, `${file} is back`);
    assert.equal((await h.kept.left()).length, 0);
    await h.travel(true);
    assert.deepEqual(['Trip', 'Food'].map(h.has), [false, false], 'and both go again');
  }
});

test('a failure in the words of the product is shown as it is, also with a count that reads like an HTTP status', () => {
  const { PlainError, plainNotice } = require('./support.cjs').load('ai/plain-error.ts');
  assert.equal(plainNotice(new PlainError('Cards whose notes are not back yet: 518.'), 'en'), 'Cards whose notes are not back yet: 518.');
  assert.doesNotMatch(plainNotice(new Error('Request failed with status 518.'), 'en'), /518/);
});

test('undo of a removal on a full disk still puts the notes back where they fit', async () => {
  const h = await harness(), before = new Map(h.contents);
  await h.remove(['Trip'], true);
  const room = fullDisk(h, []);
  await h.travel(false);
  room();
  for (const [file, text] of before) assert.equal(h.contents.get(file), text, `${file} is back`);
});

test('an undo that was cut off is finished at the next start, without a word', async () => {
  const h = await harness(), before = new Map(h.contents);
  await h.remove(['Trip'], true);
  // Killed after the first note: nothing is written any more, and nothing takes the kept work away.
  const write = h.repo.updateNoteRawGuarded, done = h.kept.done;
  let writes = 0;
  h.repo.updateNoteRawGuarded = function (...args) { return writes++ ? new Promise(() => {}) : write.apply(this, args); };
  h.kept.done = async () => {};
  void h.view.historyTravel.travel(false);
  for (let i = 0; i < 40 && writes < 2; i++) await dom.tick();
  assert.equal(['Trip', 'Food'].filter(h.has).length, 1, 'half of them');
  h.repo.updateNoteRawGuarded = write; h.kept.done = done;
  const said = h.notices.length;
  const copies = new h.bundle.MapCopies(h.plugin);
  copies.removals = h.kept;
  await copies.finish();
  for (const [file, text] of before) assert.equal(h.contents.get(file), text, `${file} is back`);
  assert.equal(h.notices.length, said);
  assert.equal((await h.kept.left()).length, 0);
});

test('AI that started to write one of the cards after the menu opened stops all of it', async () => {
  const h = await harness();
  h.view.topicRemoval.aiWriting = id => id === h.ids.Food;
  await h.remove(['Trip'], true);
  assert.deepEqual(['Trip', 'Food'].map(h.has), [true, true]);
  assert.equal(h.notices.length, 1);
});
