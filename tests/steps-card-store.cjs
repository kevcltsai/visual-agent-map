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
  await s.repo.updateMap(s.path, map => { map.topicRelations = [{ kind: 'supports', from: map.nodes[0].id, to: map.nodes[1].id }]; });
  await s.repo.rebuildDerivedData(); const was = links(s.contents.get(note)); assert.equal(was.length, 1);
  await s.repo.updateNote(note, { detail: '改過的內文。' });
  assert.deepEqual(links(s.contents.get(note)), was);
  assert.equal((await s.repo.notesLinkedToMaps([s.path])).length, 0, 'no note names its map');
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

const cleaned = async s => { for (const note of s.notes) await s.repo.updateNote(note, { visualMode: 'on' }); return without(await s.repo.readNote(s.notes[0])); };
const noBlock = text => text.replace(/\n%%[\s\S]*$/, '\n');

test('a note that is written while its branch leaves the map keeps everything: the other write waited for its turn', async () => {
  const s = await setup({ cards: 6 }); await cleaned(s);
  const folder = s.app.vault.getAbstractFileByPath(s.path.replace('/Map.md', '/Notes'));
  for (const note of s.notes) {
    const giving = s.repo.cards.giveBack(note === s.notes[0] ? s.app.vault.getAbstractFileByPath(note) : folder);
    const writing = s.repo.updateNote(note, { lastError: 'meanwhile', status: 'error' });
    await Promise.all([giving, writing]);
    assert.match(s.contents.get(note), PROGRAM, note); assert.match(s.contents.get(note), /meanwhile/);
    await s.repo.cards.stays(folder); await s.repo.updateNote(note, { visualMode: 'off' });
  }
});

test('a note that cannot be written keeps its line in the map, and the others get their data; the line goes when its note has it', async () => {
  const s = await setup(); await cleaned(s);
  const { process } = s.app.vault, failed = []; s.repo.cards.failed = at => failed.push(at);
  s.app.vault.process = async (file, change) => { if (file.path === s.notes[0]) throw new Error('locked'); return process(file, change); };
  let atWrite; const seen = s.repo.updateMap(s.path, map => { map.nodes = []; }); await seen; atWrite = readCardData(s.contents.get(s.path)).cards.size;
  await new Promise(done => setTimeout(done, 30)); s.app.vault.process = process;
  assert.ok(atWrite >= 1); assert.deepEqual(failed, [s.notes[0]]);
  assert.match(s.contents.get(s.notes[1]), PROGRAM); assert.match(s.contents.get(s.notes[2]), PROGRAM);
  assert.equal(readCardData(s.contents.get(s.path)).cards.size, 1);
});

test('stopped between the map and the notes of cards that left it: the map still has their data', async () => {
  const s = await setup(); await cleaned(s); const { process } = s.app.vault;
  s.app.vault.process = async (file, change) => { if (file.path !== s.path) throw new Error('stopped'); return process(file, change); };
  s.repo.cards.failed = () => {}; await s.repo.updateMap(s.path, map => { map.nodes.shift(); }); s.app.vault.process = process;
  assert.equal(readCardData(s.contents.get(s.path)).cards.size, 3);
});

test('given back to the notes on another computer while a note was on its way here: nothing turns into the new kind again, and the note has its data', async () => {
  const s = await setup(), was = await cleaned(s), { process } = s.app.vault;
  const back = noBlock(s.contents.get(s.path)).replace('---\n', '---\nagent-map-cards-back: 1\n');
  s.app.vault.process = async (file, change) => { const text = await process(file, change); if (file.path === s.notes[0]) s.contents.set(s.path, back); return text; };
  await s.repo.updateNote(s.notes[0], { lastError: 'x', status: 'error' }); s.app.vault.process = process; s.repo.cards.touch(s.path);
  assert.equal(readCardData(s.contents.get(s.path)).state, 'none'); assert.match(s.contents.get(s.notes[0]), PROGRAM);
  const note = await restart(s).readNote(s.notes[0]); assert.equal(note.lastError, 'x'); assert.equal(note.detailAiHash, was.detailAiHash);
});

test('given back on another computer and the map arrives first: the notes read from the copy until their own arrive, no file is written, and what they say wins', async () => {
  const s = await setup(), was = await cleaned(s), copy = s.contents.get(s.path);
  const back = noBlock(copy).replace('---\n', '---\nagent-map-cards-back: 1\n');
  for (const repo of [s.repo, restart(s)]) {
    repo.cards.spare = async () => copy; s.contents.set(s.path, back); repo.cards.touch(s.path); const before = new Map(s.contents);
    assert.deepEqual(without(await repo.readNote(s.notes[0])), was); await repo.readMap(s.path); assert.deepEqual([...s.contents], [...before]);
  }
  // The other computer's note arrives: it holds its record, so the copy says nothing any more, also not of what was taken away there.
  const { joinNote } = load('core/card-data.ts', { obsidian });
  s.change(s.notes[0], joinNote(s.contents.get(s.notes[0]), { status: ' error' })); const note = await s.repo.readNote(s.notes[0]);
  assert.equal(note.status, 'error'); assert.equal(note.detailAiHash, '');
  // Written here before it arrived: whole, in the note.
  await s.repo.updateNote(s.notes[1], { lastError: 'y', status: 'error' }); assert.match(s.contents.get(s.notes[1]), PROGRAM); assert.equal(s.contents.get(s.path), back);
});

test('an older map file over the new one: what is still in memory is newer than any copy, and lines that are gone are read all the same', async () => {
  const s = await setup(); await cleaned(s); const copy = s.contents.get(s.path);
  await s.repo.updateNote(s.notes[0], { lastError: 'newest', status: 'error' }); const was = without(await s.repo.readNote(s.notes[0])), whole = s.contents.get(s.path);
  for (const spare of [undefined, async () => copy]) {
    s.repo.cards.spare = spare; s.change(s.path, noBlock(copy)); assert.deepEqual(without(await s.repo.readNote(s.notes[0])), was);
    await s.repo.updateViewport(s.path, { x: Math.random(), y: 0, zoom: 1 }); assert.deepEqual(without(await restart(s).readNote(s.notes[0])), was);
  }
  // A block with fewer lines, as an older copy of the same map has it.
  s.change(s.path, whole.replace(/^\{"id".*\n/m, '')); assert.deepEqual(without(await s.repo.readNote(s.notes[0])), was);
  const again = restart(s); again.cards.spare = async () => whole; assert.deepEqual(without(await again.readNote(s.notes[0])), was);
  await again.updateNote(s.notes[0], { visualMode: 'off' }); assert.equal((await restart(s).readNote(s.notes[0])).lastError, 'newest');
});

test('one file that cannot be read does not hide the other maps, and is read again', async () => {
  const s = await setup(), was = await cleaned(s), { cachedRead } = s.app.vault, repo = restart(s); let left = 1;
  await s.app.vault.create('A/Map.md', '---\nvisual-agent-map: true\n---\n');
  s.app.vault.cachedRead = async file => { if (file.path.endsWith('Map.md') && left-- > 0) throw new Error('busy'); return cachedRead(file); };
  await repo.readNote(s.notes[0]); assert.deepEqual(without(await repo.readNote(s.notes[0])), was);
});

test('a map that is moved while it is written: what the write brought is in the file at its new place', async () => {
  const s = await setup(); await cleaned(s); const to = s.path.replace('Map.md', 'Moved.md'), { process } = s.app.vault; let moved = false;
  s.app.vault.process = async (file, change) => { const text = await process(file, change); if (!moved && file.path === s.path) { moved = true; await s.app.vault.rename(file, to); s.repo.cards.renamed(s.path, to); await s.repo.readNote(s.notes[1]); } return text; };
  await s.repo.updateNote(s.notes[0], { lastError: 'one', status: 'error' });
  await s.repo.updateNote(s.notes[0], { lastError: 'two', status: 'error' }); s.app.vault.process = process;
  assert.match(s.contents.get(to), /two/); assert.doesNotMatch(s.contents.get(s.notes[0]), PROGRAM);
});

test('a map that is deleted past VAM while a note is written: the note has it all', async () => {
  const s = await setup(); await cleaned(s); const { process } = s.app.vault;
  s.app.vault.process = async (file, change) => { const text = await process(file, change); if (file.path === s.notes[0]) { s.contents.delete(s.path); s.files.delete?.(s.path); s.app.vault.getAbstractFileByPath(s.path) && await s.app.vault.adapter.remove?.(s.path); } return text; };
  const lookup = s.app.vault.getAbstractFileByPath; s.app.vault.getAbstractFileByPath = at => at === s.path && !s.contents.has(at) ? null : lookup(at);
  await s.repo.updateNote(s.notes[0], { lastError: 'x', status: 'error' }); s.app.vault.process = process;
  assert.match(s.contents.get(s.notes[0]), PROGRAM); assert.match(s.contents.get(s.notes[0]), /last-error: x/);
});

test('a note renamed twice before its map knows, each time said by VAM and by the vault', async () => {
  const s = await setup(), was = await cleaned(s), { cards } = s.repo, names = [s.notes[0], s.notes[0].replace('卡 0', 'B'), s.notes[0].replace('卡 0', 'C')];
  for (const [from, to] of [[0, 1], [1, 2]]) { await s.app.vault.rename(s.repo.file(names[from]), names[to]); cards.renamed(names[from], names[to]); cards.renamed(names[from], names[to]); }
  assert.deepEqual(without(await s.repo.readNote(names[2])), was);
});

test('only the map part of a file is damaged: what puts it back leaves the newer card data in it', async () => {
  const s = await setup(); await cleaned(s); const copy = s.contents.get(s.path);
  await s.repo.updateNote(s.notes[0], { lastError: 'newest', status: 'error' });
  for (const repo of [s.repo, restart(s)]) {
    s.contents.set(s.path, s.contents.get(s.path).replace('"nodes"', '"nodes')); repo.cards.touch(s.path); await repo.readNote(s.notes[1]);
    await repo.app.vault.process(repo.file(s.path), () => copy); assert.equal((await restart(s).readNote(s.notes[0])).lastError, 'newest');
  }
});

test('the properties of a card from the index of Obsidian have what the map keeps; a value of the user\'s own does not stand in for it', async () => {
  const s = await setup(), { cardProperties } = load('core/card-vault.ts', { obsidian }); assert.ok(cardProperties);
  await cleaned(s); await s.repo.updateNote(s.notes[0], { pipelineStage: 'written' });
  assert.equal(s.repo.cards.properties(s.notes[0], {}).status, 'completed');
  const both = s.repo.cards.properties(s.notes[0], { status: 'done', summary: 'x' }); assert.equal(both.status, 'completed'); assert.equal(both.summary, 'x');
  assert.equal(s.repo.cards.properties(s.notes[0], { status: 'error' }).status, 'error');
});

test('the user writes `status: done` in a clean note: VAM reads its own, and both are there after the next write', async () => {
  const s = await setup(), was = await cleaned(s), note = s.notes[0];
  s.contents.set(note, s.contents.get(note).replace(/^(topic-state: .*\n)/m, '$1status: done\n')); assert.deepEqual(without(await s.repo.readNote(note)), was);
  await s.repo.updateNote(note, { lastError: 'x', status: 'error' }); assert.match(s.contents.get(note), /^topic-state: .*\nstatus: done$/m); assert.doesNotMatch(s.contents.get(note), /vam-keeps/);
  assert.equal((await restart(s).readNote(note)).status, 'error');
});

test('a rename that fails after a note was written again: the map has its old name and paths, and the card data written meanwhile', async () => {
  const s = await setup(); await cleaned(s); const { repo } = s, rebuild = repo.rebuildDerivedData.bind(repo); let once = true;
  repo.rebuildDerivedData = async scope => { if (!once) return rebuild(scope); once = false; await repo.updateNote(s.notes[0].replace('/圖/', '/新名/'), { lastError: 'meanwhile', status: 'error' }); throw new Error('later step'); };
  await assert.rejects(repo.renameTopic(s.path, '新名'), error => /later step/.test(error.message) && !/rollback also failed/.test(error.message));
  const doc = await restart(s).readMap(s.path); assert.equal(doc.title, '圖'); assert.deepEqual(Array.from(doc.nodes, node => node.path), Array.from(s.notes));
  assert.equal((await restart(s).readNote(s.notes[0])).lastError, 'meanwhile');
});

test('stopped after the note and before the map: a summary the user typed into the file is still theirs', async () => {
  const { summaryOwner } = load('core/detail-ai-hash.ts', { obsidian });
  // One the AI wrote and the user changed in the file; one typed where there never was a summary.
  for (const patch of [{ visualMode: 'on' }, { status: 'running' }]) for (const [at, edit] of [[0, text => text.replace(/AI 的摘要/g, '我改過的摘要。')], [1, text => text.replace(/^summary: .*$/m, 'summary: 我直接打的。').replace(/(## 目前摘要\n+)[^\n]+/, '$1我直接打的。')]]) {
    const s = await setup(), note = s.notes[at], { process } = s.app.vault; s.contents.set(note, edit(s.contents.get(note)));
    assert.equal(summaryOwner(await s.repo.readNote(note)), 'user');
    s.app.vault.process = async (file, change) => { if (file.path === s.path) throw new Error('stopped'); return process(file, change); };
    await assert.rejects(s.repo.updateNote(note, patch), /stopped/); s.app.vault.process = process;
    assert.doesNotMatch(s.contents.get(note), /^status:/m); assert.equal(summaryOwner(await restart(s).readNote(note)), 'user', s.contents.get(note));
    await s.repo.updateNote(note, { visualMode: 'off' }); assert.equal(summaryOwner(await restart(s).readNote(note)), 'user');
  }
  const s = await setup(); await cleaned(s); assert.equal(summaryOwner(await restart(s).readNote(s.notes[0])), 'ai'); assert.doesNotMatch(s.contents.get(s.notes[0]), /manual/);
});

test('a note without its properties, taken out by the user or on their way: written or moved away, the line in the map stays for when they come back', async () => {
  for (const act of [s => s.repo.app.vault.process(s.repo.file(s.notes[0]), text => `${text}\n一句。\n`), s => s.repo.moveUnique(s.notes[0], s.repo.topicFolder(s.path, 'Unassigned')),
    s => s.repo.updateMap(s.path, map => { map.nodes.shift(); })]) {
    const s = await setup(), was = await cleaned(s), raw = s.contents.get(s.notes[0]);
    s.change(s.notes[0], raw.replace(/^---[\s\S]*?\n---\n/, '')); await act(s); await new Promise(done => setTimeout(done, 20));
    assert.equal(readCardData(s.contents.get(s.path)).cards.size, 3);
    if (s.contents.has(s.notes[0]) && s.contents.get(s.path).includes('卡 0.md')) { s.change(s.notes[0], raw); assert.deepEqual(without(await restart(s).readNote(s.notes[0])), was); }
  }
});

test('a card that gets a note without a record of its own reads none of the first note\'s', async () => {
  const s = await setup(); await cleaned(s); const other = s.notes[0].replace('卡 0', '另一篇');
  await s.app.vault.create(other, '---\nagent-map-node: true\nnode-id: x\n---\n# 另一篇\n\n我的字。\n');
  await s.repo.updateMap(s.path, map => { map.nodes[0].path = other; }); assert.equal((await s.repo.readNote(other)).detailAiHash, ''); assert.equal((await s.repo.readNote(other)).status, 'idea');
});

test('a write that gives a note its properties again returns what is read right after it', async () => {
  const s = await setup(); await cleaned(s); s.change(s.notes[0], '# 卡 0\n\n一句。\n');
  const text = await s.repo.app.vault.process(s.repo.file(s.notes[0]), now => `---\nagent-map-node: true\nstatus: idea\n---\n${now}`);
  assert.equal(await s.repo.app.vault.read(s.repo.file(s.notes[0])), text);
});
