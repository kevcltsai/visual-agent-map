// The user moves what VAM notes down out of the notes of a map, or back (core/own-data.ts): no word of theirs is touched, every card reads
// the same at every moment in between, and an Obsidian that is closed after any single write goes on where it was.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { fixture, load, obsidian, plain, DEFAULT_SETTINGS } = require('./support.cjs');
const { Repository } = load('repository.ts', { obsidian });
const { readCardData } = load('core/card-data.ts', { obsidian });
const { moveData, countMove, finishMoves, readDataMove } = load('core/own-data.ts', { obsidian });
const { UnfinishedWork } = load('core/unfinished-work.ts');

const PROGRAM = /^(?:model|model-source|preview-initialized|detail-ai-hash|summary-ai-hash|updated|topic-id|agent-map-references):/m;
const PLACE = /^- (?:母議題|子議題|所屬主題|所屬心智圖)/m;
const memory = () => { const files = new Map(), folders = new Set(); return { files, exists: async p => files.has(p) || folders.has(p), mkdir: async p => { folders.add(p); }, read: async p => { if (!files.has(p)) throw new Error('none'); return files.get(p); }, write: async (p, t) => { files.set(p, t); }, rename: async (a, b) => { if (files.has(b)) throw new Error('Destination file already exists!'); files.set(b, files.get(a)); files.delete(a); }, remove: async p => { files.delete(p); }, list: async f => ({ files: [...files.keys()].filter(p => p.startsWith(f + '/')), folders: [] }) }; };
const start = (app, spare) => { const repo = new Repository(app, { ...DEFAULT_SETTINGS, language: 'zh-TW' }); repo.cards.spare = async path => spare.get(path) ?? null; repo.cards.start(); stores.add(repo.cards); return repo; };
const stores = new Set();
const stateOf = async (repo, path) => { await repo.readMap(path); return repo.cards.knownState(path); };
function portsOf(repo, app, disk, spare, device = 'mac') {
  const file = path => app.vault.getAbstractFileByPath(path);
  return { cards: repo.cards, file, hasNote: path => repo.hasNote(path), deriver: (map, at) => repo.noteDeriver(map, at), kept: new UnfinishedWork(disk, 'moves', readDataMove), keepCopy: async (path, content) => { spare.set(path, content); }, device, notKept: () => new Error('not kept'), notWritten: () => new Error('not written') };
}
async function setup() {
  const { app, contents, files } = fixture('zh-TW'), plain = new Repository(app, { ...DEFAULT_SETTINGS, language: 'zh-TW' });
  const path = await plain.createMap('圖'), doc = await plain.readMap(path);
  for (let i = 0; i < 7; i++) { doc.nodes.push(await plain.createNote(`卡 ${i}`, 'm', doc, path, 'workspace')); if (i) doc.nodes[i].parentId = doc.nodes[0].id; }
  doc.topicRelations = [{ id: 'r', from: doc.nodes[1].id, to: doc.nodes[2].id, kind: 'supports' }];
  await plain.saveMap(path, doc); await plain.rebuildDerivedData({ roots: [], mapIds: [doc.id] });
  const notes = doc.nodes.map(node => node.path);
  await plain.updateNote(notes[0], { summary: 'AI 的摘要', detail: 'AI 的內文。', status: 'completed', aiDetail: 'result' });
  await plain.updateNote(notes[1], { detail: '混著我的句子。' });
  const edit = (i, change) => contents.set(notes[i], change(contents.get(notes[i])));
  edit(1, text => text.replace(/^---\n/, '---\n# 我的註解\nmine:   "a b"   # 留著\nstatus: done\n').replace(/^status: (?!done).*\n/m, '') + '\n最後面我寫的字。\n');
  edit(2, text => text.replace(/\n/g, '\r\n'));
  edit(3, text => text.replace(/^---\n/, '---\nbad: [a\n'));
  edit(4, text => text.replace(/^---\n/, '---\nai-card: true\n'));
  // As Obsidian has it: nothing indexed for properties it cannot read, and an event for every new file.
  const { getFileCache } = app.metadataCache, { create } = app.vault;
  app.metadataCache.getFileCache = file => { try { return getFileCache(file); } catch { return {}; } };
  app.vault.create = async (at, text) => { const file = await create(at, text); for (const cards of stores) cards.touch(at); return file; };
  const disk = memory(), spare = new Map();
  return { app, contents, files, path, notes, doc, disk, spare };
}
const session = s => { const repo = start(s.app, s.spare); return { repo, ports: portsOf(repo, s.app, s.disk, s.spare) }; };
const seen = async (repo, notes) => { const all = []; for (const path of notes) { const { detailWords, checkedText, updated, content, ...note } = await repo.readNote(path).catch(error => ({ error: true })); all.push(JSON.parse(JSON.stringify(note))); } return all; };
const texts = s => new Map(s.notes.map(path => [path, s.contents.get(path)]));

test('out and back again: every card reads the same, the notes are clean in between and come back byte for byte', async () => {
  const s = await setup(), before = texts(s), { repo, ports } = session(s), was = await seen(repo, s.notes);
  const planned = await countMove(ports, s.path, false), out = await moveData(ports, s.path, false);
  assert.equal(out.notes, planned.notes); assert.deepEqual([...out.left].sort(), [...planned.left]); assert.deepEqual([...planned.left], [s.notes[3], s.notes[4]]); assert.equal(out.notes, 5);
  assert.equal(await stateOf(repo, s.path), 'own');
  for (const i of [0, 1, 2, 5, 6]) { assert.doesNotMatch(s.contents.get(s.notes[i]), PROGRAM); assert.doesNotMatch(s.contents.get(s.notes[i]), PLACE); }
  assert.match(s.contents.get(s.notes[1]), /# 我的註解\nmine: {3}"a b" {3}# 留著\nstatus: done\n/); assert.match(s.contents.get(s.notes[1]), /支持：/); assert.match(s.contents.get(s.notes[1]), /最後面我寫的字。/);
  for (const i of [3, 4]) assert.equal(s.contents.get(s.notes[i]), before.get(s.notes[i]));
  assert.deepEqual(await seen(repo, s.notes), was); assert.deepEqual(await seen(session(s).repo, s.notes), was);
  const back = await moveData(ports, s.path, true); assert.equal(back.notes, 5);
  assert.deepEqual([...texts(s)], [...before]);
  assert.equal(readCardData(s.contents.get(s.path)).state, 'none'); assert.match(s.contents.get(s.path), /^agent-map-cards-back: 1$/m);
  assert.doesNotMatch(s.contents.get(s.path), /contents:start|%%/); assert.deepEqual((await repo.readMap(s.path)).nodes, s.doc.nodes);
  assert.equal(await stateOf(repo, s.path), 'notes'); assert.equal((await ports.kept.left()).length, 0);
  await moveData(ports, s.path, false); assert.match(s.contents.get(s.path), /agent-map-cards 2\n/); assert.deepEqual(await seen(session(s).repo, s.notes), was);
});

test('back after a restart, with words typed and a card researched since: all of it stays, and the notes say again where they stand', async () => {
  const s = await setup(), first = session(s), was = await seen(first.repo, s.notes);
  await moveData(first.ports, s.path, false);
  const { repo, ports } = session(s); await finishMoves(ports, assert.fail); assert.equal((await ports.kept.left()).length, 0, 'the texts are let go of at the next start');
  s.contents.set(s.notes[5], s.contents.get(s.notes[5]) + '\n新打的字。\n'); await repo.updateNote(s.notes[6], { detail: '新的研究。', status: 'completed', aiDetail: 'result' });
  const now = await seen(repo, s.notes); await moveData(ports, s.path, true);
  assert.match(s.contents.get(s.notes[5]), /新打的字。/); for (const i of [0, 1, 2, 5, 6]) assert.match(s.contents.get(s.notes[i]), PLACE);
  const after = await seen(session(s).repo, s.notes); assert.deepEqual(after.filter((_, i) => i !== 1), now.filter((_, i) => i !== 1));
  assert.equal(after[0].status, was[0].status);
});

test('a value of the user under a name VAM uses too is in the note as they wrote it, also when the note is written anew on the way back and later', async () => {
  const s = await setup(), { repo, ports } = session(s), own = s.notes[1]; await moveData(ports, s.path, false);
  s.contents.set(own, s.contents.get(own) + '\n新打的字。\n'); await moveData(ports, s.path, true);
  assert.match(s.contents.get(own), /^status: done$/m); assert.doesNotMatch(s.contents.get(own), /vam-keeps/);
  await repo.updateNote(own, { summary: '改' }); await repo.rebuildDerivedData({ roots: [], paths: [own] });
  assert.match(s.contents.get(own), /^status: done$/m); assert.doesNotMatch(s.contents.get(own), /vam-keeps/);
});

const FRONT = /^\uFEFF?---\r?\n[\s\S]*?\n---/;
test('back after a restart: the comments, quotes and names of the user\'s own properties are as they were, and the properties of VAM are all there again', async () => {
  const s = await setup(), before = texts(s); await moveData(session(s).ports, s.path, false);
  const { ports } = session(s); await finishMoves(ports, assert.fail); await moveData(ports, s.path, true);
  assert.match(s.contents.get(s.notes[1]), /^---\n# 我的註解\nmine: {3}"a b" {3}# 留著\nstatus: done\n/);
  for (const i of [0, 1, 2, 5, 6]) {
    const props = text => text.match(FRONT)[0].split(/\r?\n/).filter(line => !/^updated:/.test(line)).sort().join('\n');
    assert.equal(props(s.contents.get(s.notes[i])), props(before.get(s.notes[i]))); assert.equal(s.contents.get(s.notes[i]).replace(FRONT, ''), before.get(s.notes[i]).replace(FRONT, ''));
  }
});

test('a card added since: the notes put back as they were change only where they say what is around them', async () => {
  const s = await setup(), { repo, ports } = session(s), before = s.contents.get(s.notes[1]); await moveData(ports, s.path, false);
  const map = await repo.readMap(s.path); map.nodes.push(await repo.createNote('新卡', 'm', map, s.path, 'workspace')); map.nodes.at(-1).parentId = map.nodes[1].id; await repo.saveMap(s.path, map);
  await moveData(ports, s.path, true); const now = s.contents.get(s.notes[1]); assert.match(now, /^- 子議題：.*新卡/m);
  const rest = text => text.replace(/^(?: *- (?:"?子議題).*|- 子議題.*)\n/gm, ''); assert.equal(rest(now), rest(before));
});

test('typed while Obsidian was closed halfway, or while the notes are cleaned: the way back keeps it', async () => {
  for (const stop of [1, 3, 99]) {
    const s = await setup(), one = session(s), { process } = s.app.vault; let writes = 0;
    const type = () => { for (const i of [0, 1, 2, 5, 6]) s.contents.set(s.notes[i], s.contents.get(s.notes[i]) + `手機打的 ${i}`); };
    s.app.vault.process = async (file, change) => { if (writes++ === stop) throw new Error('closed'); if (stop === 99 && writes === 2) type(); return process(file, change); };
    await moveData(one.ports, s.path, false).catch(() => undefined); s.app.vault.process = process; if (stop !== 99) type();
    const { ports } = session(s); if (stop !== 99) await finishMoves(ports, assert.fail);
    await moveData(stop === 99 ? one.ports : ports, s.path, true);
    for (const i of [0, 1, 2, 5, 6]) assert.match(s.contents.get(s.notes[i]), new RegExp(`手機打的 ${i}`), `${stop}, note ${i}`);
  }
});

for (const back of [false, true]) test(`closed ${back ? 'on the way back' : 'on the way out'}, and nothing has read a map when the next start goes on: all of it is done`, async () => {
  for (const stop of [1, 2, 4]) {
    const s = await setup(), one = session(s), was = await seen(one.repo, s.notes), { process } = s.app.vault; let writes = 0;
    if (back) { await moveData(one.ports, s.path, false); await one.ports.kept.done(s.doc.id); }
    s.app.vault.process = async (file, change) => { if (writes++ >= stop) throw new Error('closed'); return process(file, change); };
    await assert.rejects(moveData(one.ports, s.path, back)); s.app.vault.process = process;
    const two = session(s); await finishMoves(two.ports, (work, error) => { throw error; }); s.spare.clear();
    const now = await seen(session(s).repo, s.notes), but = all => all.filter((_, i) => !back || i !== 1); assert.deepEqual(but(now), but(was));
    for (const i of [0, 2, 5, 6]) assert[back ? 'match' : 'doesNotMatch'](s.contents.get(s.notes[i]), PROGRAM);
    assert.equal(await stateOf(two.repo, s.path), back ? 'notes' : 'own');
  }
});

test('a note that starts with the sign some editors put there goes out and back like any other', async () => {
  for (const again of [false, true]) {
    const s = await setup(), { read, process } = s.app.vault, BOM = '\uFEFF'; s.contents.set(s.notes[0], BOM + s.contents.get(s.notes[0])); const before = s.contents.get(s.notes[0]);
    // As Obsidian does it: a read leaves the sign out, a change sees it.
    s.app.vault.read = async file => (await read(file)).replace(/^\uFEFF/, ''); s.app.vault.cachedRead = s.app.vault.read; s.app.vault.process = process;
    const one = session(s); await moveData(one.ports, s.path, false); assert.doesNotMatch(s.contents.get(s.notes[0]), PROGRAM); assert.ok(s.contents.get(s.notes[0]).startsWith(BOM));
    const { ports } = again ? session(s) : one; if (again) await finishMoves(ports, assert.fail);
    await moveData(ports, s.path, true); const now = s.contents.get(s.notes[0]); assert.ok(now.startsWith(BOM)); assert.match(now, PROGRAM); if (!again) assert.equal(now, before);
  }
});

test('what the user has in the map file is there after out and back: a name of their own, empty lines, Windows line ends', async () => {
  for (const eol of ['\n', '\r\n']) {
    const s = await setup(), { ports } = session(s), own = '我的筆記\n\n\n\n```\na\n\n\n\nb\n```';
    s.contents.set(s.path, s.contents.get(s.path).replace(/\n---\n/, `\naliases:\n  - 圖\n---\n${own}\n`).replace(/\n/g, eol));
    await moveData(ports, s.path, false); await moveData(ports, s.path, true); const now = s.contents.get(s.path);
    assert.match(now, /^aliases:\r?\n {2}- 圖\r?$/m); assert.ok(now.includes(own.replace(/\n/g, eol)), now.slice(0, 400)); assert.doesNotMatch(now, /contents:start|%%/);
  }
});

test('a note that was away on the way back returns and is moved out again: its data goes to the map', async () => {
  const s = await setup(), { repo, ports } = session(s); await moveData(ports, s.path, false);
  const was = (await seen(repo, s.notes))[0], text = s.contents.get(s.notes[0]), file = s.files.get(s.notes[0]);
  s.contents.delete(s.notes[0]); s.files.delete(s.notes[0]); repo.cards.touch(s.notes[0]); await moveData(ports, s.path, true); await moveData(ports, s.path, false);
  s.contents.set(s.notes[0], text); s.files.set(s.notes[0], file); s.spare.clear(); assert.deepEqual((await seen(session(s).repo, s.notes))[0], was);
});

test('a note that came back clean after its map was put back, then moved out and back again: its data is never lost', async () => {
  const s = await setup(), { repo, ports } = session(s); await moveData(ports, s.path, false);
  const was = (await seen(repo, s.notes))[0], text = s.contents.get(s.notes[0]), file = s.files.get(s.notes[0]);
  s.contents.delete(s.notes[0]); s.files.delete(s.notes[0]); repo.cards.touch(s.notes[0]); await moveData(ports, s.path, true);
  s.contents.set(s.notes[0], text); s.files.set(s.notes[0], file); repo.cards.touch(s.notes[0]); await moveData(ports, s.path, false);
  s.spare.clear(); assert.deepEqual((await seen(session(s).repo, s.notes))[0], was);
  await moveData(ports, s.path, true); s.spare.clear(); assert.deepEqual((await seen(session(s).repo, s.notes))[0], was); assert.match(s.contents.get(s.notes[0]), PROGRAM);
});

test('one of the two signs around the list was deleted: the list goes all the same on the way back', async () => {
  for (const sign of ['start', 'end']) {
    const s = await setup(), { ports } = session(s); await moveData(ports, s.path, false);
    s.contents.set(s.path, s.contents.get(s.path).replace(`<!-- visual-agent-map:contents:${sign} -->\n`, '')); await moveData(ports, s.path, true);
    assert.doesNotMatch(s.contents.get(s.path).split('```agent-map')[0], /contents:|\[\[|%%/);
  }
});

test('changed since: only what was changed is written anew, also in the same session', async () => {
  const s = await setup(), before = texts(s), { repo, ports } = session(s);
  await moveData(ports, s.path, false); await repo.updateNote(s.notes[6], { summary: '改過' });
  const map = await repo.readMap(s.path); map.viewport.x = 99; await repo.saveMap(s.path, map);
  await moveData(ports, s.path, true);
  for (const i of [0, 1, 2, 3, 4, 5]) assert.equal(s.contents.get(s.notes[i]), before.get(s.notes[i]));
  assert.match(s.contents.get(s.notes[6]), /改過/); assert.equal((await repo.readMap(s.path)).viewport.x, 99);
});

for (const back of [false, true]) test(`closed after any single write ${back ? 'on the way back' : 'on the way out'}: each card reads the same, and the next start does the rest`, async () => {
  for (let stop = 0; ; stop++) {
    const s = await setup(), before = texts(s), one = session(s);
    if (back) await moveData(one.ports, s.path, false);
    const was = await seen(one.repo, s.notes), { process } = s.app.vault; let writes = 0;
    s.app.vault.process = async (file, change) => { if (writes++ >= stop) throw new Error('closed'); return process(file, change); };
    const ended = await moveData(one.ports, s.path, back).then(() => true, () => false); s.app.vault.process = process;
    const two = session(s); assert.deepEqual(await seen(two.repo, s.notes), was, `after ${stop} writes`);
    await finishMoves(two.ports, (work, error) => { throw error; });
    assert.deepEqual(await seen(two.repo, s.notes), was); assert.equal(await stateOf(two.repo, s.path), back ? 'notes' : 'own');
    if (back) assert.deepEqual([...texts(s)], [...before]);
    else for (const i of [0, 1, 2, 5, 6]) assert.doesNotMatch(s.contents.get(s.notes[i]), PROGRAM);
    if (ended) { assert.ok(stop >= 6); return; }
  }
});

test('nothing is written when what the notes hold cannot be kept first', async () => {
  const s = await setup(), before = new Map(s.contents), { ports } = session(s);
  s.disk.read = async () => 'cut off'; await assert.rejects(moveData(ports, s.path, false), /not kept/); assert.deepEqual([...s.contents], [...before]);
});

test('closed while what is kept is replaced: the next start has the whole of one of the two', async () => {
  for (const at of ['write', 'remove', 'rename']) {
    const disk = memory(), kept = new UnfinishedWork(disk, 'moves', value => value), real = disk[at];
    await kept.keep({ id: 'a', n: 1 }); disk[at] = async () => { throw new Error('closed'); }; await assert.rejects(kept.keep({ id: 'a', n: 2 })); disk[at] = real;
    assert.deepEqual(plain(await kept.left()), [{ id: 'a', n: at === 'rename' ? 2 : 1 }], at); assert.equal((await kept.kept('a')).id, 'a'); await kept.done('a'); assert.equal(disk.files.size, 0);
  }
});

test('another computer does not go on with it', async () => {
  const s = await setup(), { repo, ports } = session(s), { process } = s.app.vault;
  s.app.vault.process = async () => { throw new Error('closed'); }; await assert.rejects(moveData(ports, s.path, false)); s.app.vault.process = process;
  await finishMoves({ ...ports, device: 'other' }, assert.fail); assert.equal(await stateOf(repo, s.path), 'notes'); assert.equal((await ports.kept.left()).length, 1);
});

test('back with a note that is gone: the others are done, and its data stands ready when it returns', async () => {
  const s = await setup(), first = session(s); await moveData(first.ports, s.path, false);
  const { repo, ports } = session(s), was = (await seen(repo, s.notes))[0], text = s.contents.get(s.notes[0]), file = s.files.get(s.notes[0]);
  s.contents.delete(s.notes[0]); s.files.delete(s.notes[0]); repo.cards.touch(s.notes[0]);
  const { left } = await moveData(ports, s.path, true); assert.ok(left.includes(s.notes[0]));
  s.contents.set(s.notes[0], text); s.files.set(s.notes[0], file);
  assert.deepEqual((await seen(session(s).repo, s.notes))[0], was);
});

test('an older map file lies over the one with the data: the way back still has all of it', async () => {
  const s = await setup(), old = s.contents.get(s.path), { repo, ports } = session(s), was = await seen(repo, s.notes);
  await moveData(ports, s.path, false); s.spare.set(s.path, s.contents.get(s.path)); s.contents.set(s.path, old); repo.cards.touch(s.path);
  const two = session(s); await finishMoves(two.ports, assert.fail); assert.deepEqual(await seen(two.repo, s.notes), was);
  await moveData(two.ports, s.path, true); s.spare.clear(); assert.deepEqual((await seen(session(s).repo, s.notes)).filter((_, i) => i !== 1), was.filter((_, i) => i !== 1));
});

test('a new map, a copy of a map and a card taken to a map of its own keep their data as they should', async () => {
  const s = await setup(), { repo } = session(s), was = await seen(repo, s.notes);
  const made = await repo.createMap('新的'); assert.equal(await stateOf(repo, made), 'own');
  assert.equal(await stateOf(repo, await repo.createMap('拆出來', [], s.doc.id)), 'notes', 'from a map of the old kind');
  s.contents.set(s.notes[3], s.contents.get(s.notes[3]).replace('bad: [a\n', ''));
  const copy = await repo.duplicateMap(s.path, '副本'); assert.equal(await stateOf(repo, copy), 'own');
  const { nodes } = await repo.readMap(copy); for (const i of [0, 1, 2, 5]) { assert.doesNotMatch(s.contents.get(nodes[i].path), PROGRAM); assert.doesNotMatch(s.contents.get(nodes[i].path), PLACE); }
  const notes = await seen(session(s).repo, nodes.map(node => node.path)); assert.equal(notes[0].status, was[0].status); assert.equal(notes[0].detailAiHash, was[0].detailAiHash);
});
