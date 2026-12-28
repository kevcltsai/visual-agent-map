// A map that keeps its own data: the notes of its cards are read and written as before, while their files hold nothing of the program's
// (core/card-store.ts). Every place where a write can be cut off, and files that arrive in another order, lose no word of the user's.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { fixture, load, obsidian, repositoryModule, DEFAULT_SETTINGS } = require('./support.cjs');
const { Repository } = load('repository.ts', { obsidian });
const { readCardData, withCardBlock, splitNote } = load('core/card-data.ts', { obsidian });

const PROGRAM = /^(?:status|model|model-source|preview-initialized|detail-ai-hash|summary-ai-hash|updated|title|topic-id):/m;
async function setup({ cards = 3, kept = true } = {}) {
  const { app, contents, files } = fixture('zh-TW');
  const { process } = app.vault;
  // The fixture's write takes no time, a real one does: another write may come between.
  app.vault.process = async (file, change) => { await new Promise(r => setImmediate(r)); return process(file, change); };
  const repo = new Repository(app, { ...DEFAULT_SETTINGS, language: 'zh-TW' });
  const path = await repo.createMap('圖'), doc = await repo.readMap(path);
  for (let i = 0; i < cards; i++) doc.nodes.push(await repo.createNote(`卡 ${i}`, 'm', doc, path, 'workspace'));
  await repo.saveMap(path, doc);
  const notes = doc.nodes.map(node => node.path);
  await repo.updateNote(notes[0], { summary: 'AI 的摘要', detail: 'AI 的內文。', status: 'completed', aiDetail: 'result' });
  if (kept) contents.set(path, withCardBlock(contents.get(path)));
  repo.cards.start();
  const change = (at, text) => { contents.set(at, text); repo.cards.touch(at); };
  return { app, contents, files, repo, path, notes, doc, change };
}
const without = ({ detailWords, checkedText, ...note }) => JSON.parse(JSON.stringify(note));
/** A second start of Obsidian over the same files. */
const restart = ({ app }) => { const repo = new Repository(app, { ...DEFAULT_SETTINGS, language: 'zh-TW' }); repo.cards.start(); return repo; };

test('a write moves the program\'s own properties to the map, and everything reads as before', async () => {
  const s = await setup(), was = without(await s.repo.readNote(s.notes[0]));
  await s.repo.updateNote(s.notes[0], { visualMode: 'on' }, { keepUpdated: true });
  assert.doesNotMatch(s.contents.get(s.notes[0]), PROGRAM);
  const expected = { ...was, visualMode: 'on' };
  assert.deepEqual(without(await s.repo.readNote(s.notes[0])), expected);
  assert.deepEqual(without(await restart(s).readNote(s.notes[0])), expected);
  assert.equal(readCardData(s.contents.get(s.path)).cards.size, 1);
  assert.match(s.contents.get(s.notes[1]), PROGRAM, 'a note nobody wrote is as it was');
});

test('a map of the old kind is written as if there were no store', async () => {
  const s = await setup({ kept: false }), before = new Map(s.contents);
  await s.repo.readNote(s.notes[0]); assert.deepEqual([...s.contents], [...before]);
  await s.repo.updateNote(s.notes[0], { summary: 'x' }); assert.match(s.contents.get(s.notes[0]), PROGRAM);
  assert.equal(s.contents.get(s.path), before.get(s.path));
});

test('what a write returns and what a read gives is the same text, and a change that changes nothing writes nothing', async () => {
  const s = await setup(), file = s.repo.file(s.notes[0]);
  const text = await s.repo.app.vault.process(file, now => now.replace('AI 的內文。', '新的。').replace(/^status:.*$/m, 'status: error'));
  assert.equal(await s.repo.app.vault.read(file), text);
  const before = new Map(s.contents);
  assert.equal(await s.repo.app.vault.process(file, now => { assert.equal(now, text); return now; }), text);
  assert.deepEqual([...s.contents], [...before]);
  assert.equal(await restart(s).app.vault.read(file), text);
});

test('eight notes written at once and a pan of the map in between: every card has its own data', async () => {
  const s = await setup({ cards: 12 });
  await Promise.all([...s.notes.map((note, i) => s.repo.updateNote(note, { lastError: `e${i}`, status: 'error' })), s.repo.updateViewport(s.path, { x: 7, y: 8, zoom: 1 })]);
  const repo = restart(s);
  for (const [i, note] of s.notes.entries()) { assert.equal((await repo.readNote(note)).lastError, `e${i}`); assert.doesNotMatch(s.contents.get(note), PROGRAM); }
  assert.equal((await repo.readMap(s.path)).viewport.x, 7);
});

test('a map saved from an older copy, or put back whole, takes no card data back', async () => {
  const s = await setup(), old = await s.repo.readMap(s.path), oldText = s.contents.get(s.path);
  await s.repo.updateNote(s.notes[0], { lastError: 'later', status: 'error' });
  await s.repo.saveMap(s.path, old); assert.equal((await restart(s).readNote(s.notes[0])).lastError, 'later');
  await s.repo.app.vault.process(s.repo.file(s.path), () => oldText); assert.equal((await restart(s).readNote(s.notes[0])).lastError, 'later');
});

test('stopped after the note and before the map: the text is there and never counts as the AI\'s', async () => {
  const s = await setup(), { process } = s.app.vault;
  await s.repo.updateNote(s.notes[0], { visualMode: 'on' });
  s.app.vault.process = async (file, change) => { if (file.path === s.path) throw new Error('stopped'); return process(file, change); };
  await assert.rejects(s.repo.updateNote(s.notes[0], { detail: '更新的 AI 內文。', aiDetail: 'rewrite' }), /stopped/);
  s.app.vault.process = process;
  const note = await restart(s).readNote(s.notes[0]), { isPureAiDetail } = load('core/detail-ai-hash.ts', { obsidian });
  assert.equal(note.detail, '更新的 AI 內文。'); assert.equal(isPureAiDetail(note), false);
  // Obsidian went on: the next write brings the map up to date.
  await s.repo.updateNote(s.notes[0], { visualMode: 'off' }); assert.equal(isPureAiDetail(await restart(s).readNote(s.notes[0])), true);
});

test('a card that leaves the map takes its data along, and has it when it comes back under another id', async () => {
  const s = await setup();
  await s.repo.updateNote(s.notes[0], { visualMode: 'on' });
  const was = without(await s.repo.readNote(s.notes[0]));
  const away = await s.repo.moveUnique(s.notes[0], s.repo.topicFolder(s.path, 'Unassigned'));
  assert.match(s.contents.get(away), PROGRAM);
  await s.repo.updateMap(s.path, map => { map.nodes = map.nodes.filter(node => node.path !== s.notes[0]); });
  assert.equal(readCardData(s.contents.get(s.path)).cards.size, 0);
  assert.equal((await s.repo.readNote(away)).detailAiHash, was.detailAiHash);
  const back = await s.repo.moveUnique(away, s.repo.topicFolder(s.path, 'Notes'));
  await s.repo.updateNote(back, { visualMode: 'off' }); assert.match(s.contents.get(back), PROGRAM, 'not on the map yet');
  await s.repo.updateMap(s.path, map => { map.nodes.push({ id: 'other-id', path: back, parentId: null, x: 0, y: 0, collapsed: false }); });
  await s.repo.updateNote(back, { visualMode: 'on' }); assert.doesNotMatch(s.contents.get(back), PROGRAM);
  assert.deepEqual(without(await restart(s).readNote(back)), was);
});

test('a card taken off the map without a move still gets its data back', async () => {
  const s = await setup(); await s.repo.updateNote(s.notes[0], { visualMode: 'on' });
  await s.repo.updateMap(s.path, map => { map.nodes.shift(); });
  assert.match(s.contents.get(s.notes[0]), PROGRAM);
});

test('a renamed note is the same card before the map knows its new name, and a copy of it is none', async () => {
  const s = await setup(); await s.repo.updateNote(s.notes[0], { visualMode: 'on' });
  const was = without(await s.repo.readNote(s.notes[0])), to = s.notes[0].replace('卡 0', '新名');
  await s.app.vault.create(s.notes[0].replace('.md', ' 2.md'), s.contents.get(s.notes[0]));
  await s.app.vault.rename(s.repo.file(s.notes[0]), to); s.repo.cards.renamed(s.notes[0], to);
  await s.repo.updateNote(to, { lastError: 'x', status: 'error' });
  assert.equal((await s.repo.readNote(to)).detailAiHash, was.detailAiHash);
  assert.equal((await s.repo.readNote(s.notes[0].replace('.md', ' 2.md'))).detailAiHash, '');
  await s.repo.updateMap(s.path, map => { map.nodes[0].path = to; });
  assert.equal((await restart(s).readNote(to)).lastError, 'x');
});

test('an older map file over the new one: a copy lies under it, nothing is written for it, and the next write brings it back', async () => {
  const s = await setup(), old = s.contents.get(s.path).replace(/\n%%[\s\S]*$/, '\n');
  await s.repo.updateNote(s.notes[0], { visualMode: 'on' });
  const was = without(await s.repo.readNote(s.notes[0])), copy = s.contents.get(s.path);
  s.repo.cards.spare = async at => at === s.path ? copy : null;
  s.change(s.path, old); const before = new Map(s.contents);
  assert.deepEqual(without(await s.repo.readNote(s.notes[0])), was); assert.deepEqual([...s.contents], [...before]);
  await s.repo.updateViewport(s.path, { x: 1, y: 1, zoom: 1 });
  assert.equal(readCardData(s.contents.get(s.path)).cards.size, 1);
  // Put back by the user on another computer: the copy is of an earlier round and is not used.
  s.change(s.path, old.replace('---\n', '---\nagent-map-cards-back: 1\n'));
  await s.repo.updateViewport(s.path, { x: 2, y: 2, zoom: 1 }); assert.equal(readCardData(s.contents.get(s.path)).state, 'none');
  s.change(s.path, old.replace('---\n', '---\nagent-map-cards-back: 0\n')); assert.deepEqual(without(await s.repo.readNote(s.notes[0])), was);
});

test('a map file that is cut off in the card data: a copy is read, and what is written stays in the note', async () => {
  const s = await setup(); await s.repo.updateNote(s.notes[0], { visualMode: 'on' }); await s.repo.updateNote(s.notes[1], { visualMode: 'on' });
  const was = without(await s.repo.readNote(s.notes[1])), copy = s.contents.get(s.path), cut = copy.slice(0, copy.lastIndexOf('"props"'));
  s.repo.cards.spare = async () => copy; s.change(s.path, cut);
  assert.deepEqual(without(await s.repo.readNote(s.notes[1])), was);
  await s.repo.updateNote(s.notes[1], { lastError: 'x', status: 'error' }); assert.match(s.contents.get(s.notes[1]), PROGRAM); assert.equal(s.contents.get(s.path), cut);
  assert.equal((await restart(s).readNote(s.notes[1])).lastError, 'x');
});

test('the notes that arrive before the map, or after it, read right as soon as both are there', async () => {
  const from = await setup(), to = await setup({ kept: false }); // two computers with the same words
  for (const [i, note] of to.notes.entries()) from.contents.set(from.notes[i], from.contents.get(from.notes[i]));
  await from.repo.updateNote(from.notes[0], { visualMode: 'on' });
  const was = without(await from.repo.readNote(from.notes[0]));
  for (const order of [[from.path, from.notes[0]], [from.notes[0], from.path]]) {
    const at = await setup({ kept: false });
    // The same card ids on both sides.
    for (const [key, text] of [...from.contents]) if (at.contents.has(key)) at.change(key, key === from.path || key === from.notes[0] ? at.contents.get(key) : text);
    for (const key of order) { at.change(key, from.contents.get(key)); await at.repo.updateViewport(at.path, { x: 3, y: 3, zoom: 1 }); assert.match(at.contents.get(at.notes[0]), /AI 的內文。/); }
    at.change(from.path, from.contents.get(from.path));
    assert.deepEqual(without(await at.repo.readNote(at.notes[0])), was, order.join());
  }
});

test('a late link update of Obsidian is measured in the file, not in the text VAM reads: it is put right all the same', async () => {
  const s = await setup();
  await s.app.vault.createFolder('來源'); await s.app.vault.create('來源/舊名.md', '原文');
  await s.repo.updateNote(s.notes[0], { sourcePaths: ['來源/舊名.md'] });
  for (const first of [true, false]) {
    // The first time the note still holds everything itself; the second time the map has it.
    const [from, to] = first ? ['舊名', '更長的新名字'] : ['更長的新名字', '再改'];
    if (first) { const { note, props } = splitNote(s.contents.get(s.notes[0])); s.contents.set(s.notes[0], load('core/card-data.ts', { obsidian }).joinNote(note, props).replace('\n---\n', '\ntitle: 卡 0\nupdated: 2026-01-01T00:00:00.000Z\n---\n')); s.change(s.path, withCardBlock(s.contents.get(s.path).replace(/\n%%[\s\S]*$/, '\n'))); }
    const before = s.contents.get(s.notes[0]), link = `[[來源/${from}]]`, at = before.lastIndexOf(link); assert.ok(at > 0);
    await s.app.vault.rename(s.repo.file(`來源/${from}.md`), `來源/${to}.md`);
    await s.repo.replaceSourcePaths([[`來源/${from}.md`, `來源/${to}.md`]]);
    const good = s.contents.get(s.notes[0]); assert.doesNotMatch(good, PROGRAM);
    s.contents.set(s.notes[0], good.slice(0, at) + `[[${to}]]` + good.slice(at + link.length));
    await s.repo.renameWatch.check(s.notes[0]);
    assert.equal(s.contents.get(s.notes[0]), good);
  }
});

test('a card that gets another note: the first note keeps its own data, the other gets none of it', async () => {
  const s = await setup(); await s.repo.updateNote(s.notes[0], { visualMode: 'on' }); const was = without(await s.repo.readNote(s.notes[0]));
  const other = (await s.repo.createNote('另一篇', 'm', await s.repo.readMap(s.path), s.path, 'workspace')).path;
  await s.repo.updateMap(s.path, map => { map.nodes[0].path = other; });
  assert.deepEqual(without(await s.repo.readNote(s.notes[0])), was); assert.equal((await s.repo.readNote(other)).detailAiHash, '');
});

const links = text => (text.split('references:start -->')[1] ?? '').split('\n').filter(line => line.startsWith('- '));
test('the links under a note stay when it is written, and a note set aside still says which map it came from', async () => {
  const s = await setup(), [note] = s.notes;
  await s.repo.rebuildDerivedData(); const was = links(s.contents.get(note)); assert.ok(was.length >= 2);
  await s.repo.updateNote(note, { detail: '改過的內文。' });
  assert.deepEqual(links(s.contents.get(note)), was);
  assert.deepEqual(await s.repo.notesLinkedToMaps([s.path]), s.notes);
  await s.repo.updateMap(s.path, map => { map.nodes = map.nodes.filter(node => node.path !== note); });
  const aside = await s.repo.moveUnique(note, s.repo.topicFolder(s.path, 'Unassigned'));
  await s.repo.rebuildDerivedData();
  assert.ok(links(s.contents.get(aside)).some(line => line.includes(`[[${s.path.replace(/\.md$/, '')}|`)), s.contents.get(aside));
});

test('damaged card data is put right by the next write of the map, but only after the damaged text was kept', async () => {
  const s = await setup(); await s.repo.updateNote(s.notes[0], { visualMode: 'on' }); await s.repo.updateNote(s.notes[1], { visualMode: 'on' });
  const was = without(await s.repo.readNote(s.notes[0])), good = s.contents.get(s.path), broken = good.replace(/^\{"id".*$/m, line => line.slice(0, 40));
  s.repo.cards.spare = async () => good; s.change(s.path, broken);
  const kept = []; let room = false; s.repo.cards.keepDamaged = async text => { kept.push(text); return room; };
  await s.repo.updateViewport(s.path, { x: 1, y: 0, zoom: 1 }); assert.equal(readCardData(s.contents.get(s.path)).state, 'damaged', 'no copy, no repair');
  room = true; kept.length = 0; const before = s.contents.get(s.path);
  await s.repo.updateViewport(s.path, { x: 2, y: 0, zoom: 1 });
  assert.deepEqual(kept, [before]); assert.equal(readCardData(s.contents.get(s.path)).state, 'whole');
  s.repo.cards.spare = undefined; assert.deepEqual(without(await restart(s).readNote(s.notes[0])), was);
});

test('a card changed in an open editor: the editor gets its text without the program\'s data, the map gets the data', async () => {
  const s = await setup(); await s.repo.updateNote(s.notes[0], { visualMode: 'on' });
  const { cards } = s.repo, raw = s.contents.get(s.notes[0]), joined = cards.joined(s.notes[0], raw);
  assert.match(joined, PROGRAM);
  const shown = cards.edited(s.notes[0], joined.replace('AI 的內文。', '對話改的。').replace(/^status:.*$/m, 'status: error'));
  assert.equal(shown, raw.replace('AI 的內文。', '對話改的。'));
  s.change(s.notes[0], shown); await new Promise(done => setTimeout(done, 20));
  const note = await restart(s).readNote(s.notes[0]); assert.equal(note.status, 'error'); assert.match(note.detail, /對話改的/);
});

test('an error after the note was written: what left it still reaches the map', async () => {
  const s = await setup(), { process } = s.app.vault;
  s.app.vault.process = async (file, change) => { const text = await process(file, change); if (file.path === s.notes[0]) throw new Error('late'); return text; };
  await assert.rejects(s.repo.updateNote(s.notes[0], { visualMode: 'on' }), /late/); s.app.vault.process = process;
  assert.equal((await s.repo.readNote(s.notes[0])).status, 'completed');
  await s.repo.updateViewport(s.path, { x: 3, y: 0, zoom: 1 }); assert.equal((await restart(s).readNote(s.notes[0])).status, 'completed');
});

test('a map file nobody can read: its cards read as before, also after a restart when there is a copy, and nothing is written into it', async () => {
  const s = await setup(); await s.repo.updateNote(s.notes[0], { visualMode: 'on' });
  const was = without(await s.repo.readNote(s.notes[0])), good = s.contents.get(s.path), broken = good.slice(0, good.indexOf('"nodes"'));
  s.change(s.path, broken); assert.deepEqual(without(await s.repo.readNote(s.notes[0])), was);
  const again = restart(s); again.cards.spare = async () => good; assert.deepEqual(without(await again.readNote(s.notes[0])), was);
  await again.updateNote(s.notes[0], { lastError: 'x', status: 'error' }); assert.match(s.contents.get(s.notes[0]), PROGRAM); assert.equal(s.contents.get(s.path), broken);
  s.contents.set(s.path, good); again.cards.touch(s.path); assert.equal((await again.readNote(s.notes[0])).lastError, 'x');
});
