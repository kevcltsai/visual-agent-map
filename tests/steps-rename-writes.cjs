// Renaming a map writes each card's note once: its new links and what a rebuild derives from the new title go in one write, and
// a write that fails puts every note back. On a big map a second write of every note was a third of the wait.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { fixture, load, obsidian, DEFAULT_SETTINGS } = require('./support.cjs');
const { Repository } = load('repository.ts', { obsidian });
const { withCardBlock } = load('core/card-data.ts', { obsidian });

const CARDS = 20;
async function setup(kept) {
  const { app, contents, files } = fixture('zh-TW', { linkIndex: true });
  const writes = [];
  const hook = { failAt: null };
  const process = app.vault.process;
  app.vault.process = async (file, change) => {
    const note = /\/Notes\//.test(file.path);
    const at = file.path;
    const fail = () => {
      if (hook.failAt?.(at, note, writes)) { hook.failAt = null; throw new Error('disk says no'); }
    };
    if (note) writes.push(at);
    if (hook.after === false) fail();
    const text = await process(file, change);
    if (hook.after === true) fail();
    return text;
  };
  const repo = new Repository(app, { ...DEFAULT_SETTINGS, language: 'zh-TW' });
  const path = await repo.createMap('圖'), doc = await repo.readMap(path);
  for (let i = 0; i < CARDS; i++) {
    const node = await repo.createNote(`卡 ${i}`, 'm', doc, path, 'workspace');
    if (i) node.parentId = doc.nodes[Math.floor((i - 1) / 3)].id;
    doc.nodes.push(node);
  }
  await repo.saveMap(path, doc);
  doc.nodes.forEach((node, i) => {
    const to = doc.nodes[(i + 1) % doc.nodes.length].path.replace(/\.md$/, '');
    contents.set(node.path, `${contents.get(node.path).trimEnd()}\n\n使用者寫的：看 [[${to}]]。\n`);
  });
  repo.cards.start();
  await repo.rebuildDerivedData({ roots: [repo.topicRoot(path)] });
  if (kept) {
    // 用產品自己的搬移（畫面上的「把 VAM 的紀錄移出筆記」）做出「卡片資料存在圖裡」
    const { moveData, readDataMove } = load('core/own-data.ts', { obsidian });
    const { UnfinishedWork } = load('core/unfinished-work.ts');
    const disk = new Map();
    const memory = { exists: async p => disk.has(p), mkdir: async p => disk.set(p, ''), read: async p => disk.get(p), write: async (p, t) => { disk.set(p, t); }, rename: async (a, b) => { disk.set(b, disk.get(a)); disk.delete(a); }, remove: async p => { disk.delete(p); }, list: async f => ({ files: [...disk.keys()].filter(p => p.startsWith(f + '/')), folders: [] }) };
    await moveData({ cards: repo.cards, file: p => app.vault.getAbstractFileByPath(p), hasNote: p => repo.hasNote(p), deriver: (m, at) => repo.noteDeriver(m, at), kept: new UnfinishedWork(memory, 'moves', readDataMove), keepCopy: async () => {}, device: 'mac', notKept: () => new Error('not kept'), notWritten: () => new Error('not written') }, path, false);
    assert.match(contents.get(path), /```agent-map-cards/);
    assert.doesNotMatch(contents.get(doc.nodes[5].path), /^status:/m);
  }
  await repo.rebuildDerivedData({ roots: [repo.topicRoot(path)] });
  await repo.rebuildDerivedData({ roots: [repo.topicRoot(path)] });
  writes.length = 0;
  const others = [];
  const modify = app.vault.modify, write = app.vault.adapter?.write;
  if (modify) app.vault.modify = async (file, text) => { if (/\/Notes\//.test(file.path)) writes.push(file.path); others.push('modify'); return modify.call(app.vault, file, text); };
  if (write) app.vault.adapter.write = async (p, text) => { if (/\/Notes\//.test(p)) writes.push(p); return write.call(app.vault.adapter, p, text); };
  for (const node of doc.nodes) assert.match(contents.get(node.path), /\[\[[^\]]*\/Notes\//, `${node.path} has a full path link before the rename`);
  return { app, contents, files, repo, path, writes, hook };
}
const root = path => path.slice(0, path.lastIndexOf('/'));

for (const kept of [false, true]) {
  const format = kept ? 'the map keeps the card data' : 'the notes keep the card data';

  test(`a rename writes each card's note once, and nothing is left for a rebuild (${format})`, async () => {
    const s = await setup(kept);
    const old = `${root(s.path)}/`;
    const next = await s.repo.renameTopic(s.path, '新名');
    const notes = [...s.contents.keys()].filter(path => path.startsWith(`${root(next)}/Notes/`));
    assert.equal(notes.length, CARDS);
    for (const note of notes) {
      assert.ok(s.writes.filter(path => path === note).length <= 1, `${note} was written ${s.writes.filter(path => path === note).length} times`);
      assert.ok(!s.contents.get(note).includes(old), `${note} still names the old folder`);
      assert.ok(s.contents.get(note).includes(`[[${root(next)}/Notes/`), `${note} has the new path`);
    }
    console.log('writes per note', format, JSON.stringify([...new Set(notes.map(n => s.writes.filter(p => p === n).length))]), 'modify?', !!s.app.vault.modify, 'adapter.write?', !!s.app.vault.adapter?.write);
    const before = new Map(s.contents);
    s.writes.length = 0;
    await s.repo.rebuildDerivedData({ roots: [root(next)] });
    assert.deepEqual(s.writes, []);
    assert.deepEqual([...s.contents], [...before]);
  });

  for (const after of [false, true])
    for (const nth of [1, CARDS / 2, CARDS]) {
      test(`note write ${nth} fails ${after ? 'after' : 'before'} it lands: every file is as it was (${format})`, async () => {
        const s = await setup(kept), before = new Map(s.contents);
        s.hook.after = after;
        s.hook.failAt = (path, note, writes) => note && writes.length === nth;
        await assert.rejects(s.repo.renameTopic(s.path, '新名'), /disk says no/);
        assert.equal(new Set(s.writes.map(path => path.split('/').pop())).size, nth, 'no further note is started');
        assert.deepEqual(new Map(s.contents), before);
      });
    }

  for (const after of [false, true])
    test(`the map's write fails ${after ? 'after' : 'before'} it lands: every file is as it was (${format})`, async () => {
      const s = await setup(kept), before = new Map(s.contents);
      s.hook.after = after;
      s.hook.failAt = path => path.endsWith('/Map.md');
      await assert.rejects(s.repo.renameTopic(s.path, '新名'), /disk says no/);
      assert.deepEqual(new Map(s.contents), before);
    });
}
