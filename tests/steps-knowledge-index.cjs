// The past-card index keeps what it read per file. After a change only the changed files are read again, and the result must be what a
// fresh read of the whole vault gives: shown here with long random sequences of changes, also while a load is running.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { load, obsidian } = require('./support.cjs');
const retrieval = load('experiences/visual-map/knowledge-retrieval.ts', { obsidian });
const corpus = load('experiences/visual-map/cross-map-corpus.ts', { obsidian });
const live = () => new AbortController().signal;
const plain = value => JSON.parse(JSON.stringify(value));

/** A vault of maps and notes behind the index's IO; `before(kind, path)` runs while a read is under way (its result is taken first). */
function vaultIo(vault, { during } = {}) {
  const io = { maps: 0, notes: 0, running: 0, most: 0 };
  const read = async take => {
    io.most = Math.max(io.most, ++io.running);
    const value = take();
    await null;
    during?.();
    await null;
    io.running--;
    return value;
  };
  return Object.assign(io, {
    mapPaths: () => read(() => [...vault.maps].filter(([, map]) => map.marked).map(([path]) => path).sort()),
    readMap: path => read(() => { io.maps++; const map = vault.maps.get(path); return map && !map.broken ? { id: map.id, title: map.title, nodes: map.nodes.map(node => ({ ...node })) } : null; }),
    noteFrontmatter: path => Promise.resolve(vault.notes.get(path)?.fm ? { ...vault.notes.get(path).fm } : null),
    readNote: path => read(() => { io.notes++; const note = vault.notes.get(path); return note && !note.broken ? { title: note.title, summary: '', detail: note.body } : null; })
  });
}

function random(seed) {
  let state = seed;
  const next = () => { state = (state * 1664525 + 1013904223) >>> 0; return state / 2 ** 32; };
  return { chance: p => next() < p, pick: list => list[Math.floor(next() * list.length)] };
}

/** One random change of the vault, reported as main.ts reports it (the paths, and whether the file is a map by marker or place). */
function change(vault, rnd, report) {
  const isMap = path => vault.maps.get(path)?.marked === true || /^Maps\/[^/]+\/Map\.md$/.test(path);
  const told = (...paths) => report(paths, isMap(paths[0]));
  const n = ++vault.count;
  const mapPath = rnd.pick([...vault.maps.keys()]);
  const map = vault.maps.get(mapPath);
  const notePath = rnd.pick([...vault.notes.keys()]);
  const note = vault.notes.get(notePath);
  const place = () => rnd.pick([`Maps/M${n}`, 'Notes', mapPath.slice(0, mapPath.lastIndexOf('/'))]);
  const newNote = () => ({ title: `Card ${n}`, body: `text ${n}`, fm: { 'agent-map-node': true } });
  const changes = {
    editNote: () => { note.title = `Title ${n}`; note.body = `body ${n}`; told(notePath); },
    lock: () => { note.fm['ai-locked'] = !note.fm['ai-locked']; told(notePath); },
    archive: () => { note.fm['topic-state'] = note.fm['topic-state'] === 'archived' ? 'active' : 'archived'; told(notePath); },
    unreadableNote: () => { note.broken = !note.broken; told(notePath); },
    deleteNote: () => { vault.notes.delete(notePath); vault.gone.push(notePath); told(notePath); },
    restoreNote: () => { const path = rnd.pick(vault.gone); if (!path || vault.notes.has(path)) return; vault.notes.set(path, newNote()); told(path); },
    renameNote: () => {
      const to = `${place()}/Renamed ${n}.md`;
      vault.notes.delete(notePath); vault.notes.set(to, note); vault.gone.push(notePath); told(to, notePath);
      // The map follows in a write of its own, or not at all.
      if (rnd.chance(0.7)) for (const [path, item] of vault.maps) for (const node of item.nodes) if (node.path === notePath) { node.path = to; told(path); }
    },
    newCard: () => { const path = `${place()}/Card ${n}.md`; vault.notes.set(path, newNote()); told(path); map.nodes.push({ id: `n${n}`, path }); told(mapPath); },
    shareCard: () => { map.nodes.push({ id: `n${n}`, path: notePath }); told(mapPath); },
    removeCard: () => { map.nodes.splice(0, 1); told(mapPath); },
    renameMapTitle: () => { map.title = `Map ${n}`; told(mapPath); },
    sameId: () => { map.id = rnd.pick([...vault.maps.values()]).id; told(mapPath); },
    ownId: () => { map.id = `map-${n}`; told(mapPath); },
    noId: () => { map.id = ''; told(mapPath); },
    marker: () => { map.marked = !map.marked; told(mapPath); },
    unreadableMap: () => { map.broken = !map.broken; told(mapPath); },
    moveMap: () => { const to = rnd.pick([`Maps/M${n}/Map.md`, `Elsewhere/Map ${n}.md`]); vault.maps.delete(mapPath); vault.maps.set(to, map); told(to, mapPath); },
    deleteMap: () => { if (vault.maps.size < 4) return; vault.maps.delete(mapPath); told(mapPath); },
    newMap: () => { const path = rnd.pick([`Maps/M${n}/Map.md`, `Elsewhere/Map ${n}.md`]); vault.maps.set(path, { id: `map-${n}`, title: `Map ${n}`, marked: true, nodes: [{ id: `n${n}`, path: notePath }] }); told(path); },
    otherFile: () => report([`Journal/Day ${n}.md`], false)
  };
  const name = rnd.pick(Object.keys(changes));
  changes[name]();
  return name;
}

function startVault(maps = 4, cards = 5) {
  const vault = { maps: new Map(), notes: new Map(), gone: [], count: 0 };
  for (let m = 0; m < maps; m++) {
    const nodes = Array.from({ length: cards }, (_, c) => ({ id: `m${m}c${c}`, path: c === 0 ? `Notes/Loose ${m}.md` : `Maps/${m}/Card ${c}.md` }));
    vault.maps.set(m === 0 ? 'Elsewhere/First.md' : `Maps/${m}/Map.md`, { id: `map-${m}`, title: `Map ${m}`, marked: true, nodes });
    for (const node of nodes) vault.notes.set(node.path, { title: `Title ${node.id}`, body: `body ${node.id}`, fm: { 'agent-map-node': true } });
  }
  return vault;
}

test('index: after any sequence of changes, also ones that arrive during a load, it gives what a fresh read of the vault gives', async () => {
  const seen = new Set();
  for (let seed = 1; seed <= 60; seed++) {
    const rnd = random(seed * 7919);
    const vault = startVault();
    let late = 0;
    const report = (paths, isMap) => index.changed(paths, isMap);
    const io = vaultIo(vault, { during: () => { if (late > 0 && rnd.chance(0.2)) { late--; seen.add(`${change(vault, rnd, report)} during a load`); } } });
    const index = new retrieval.KnowledgeIndex(() => io);
    const done = [];
    for (let step = 0; step < 50; step++) {
      for (let i = rnd.pick([0, 1, 1, 2, 4]); i > 0; i--) { const name = change(vault, rnd, report); done.push(name); seen.add(name); }
      late = rnd.pick([0, 0, 1, 3]);
      const kept = await index.get();
      late = 0;
      const fresh = await corpus.loadAuthorizedCards(vaultIo(vault), live());
      assert.deepEqual(plain(kept), plain(fresh), `seed ${seed}, step ${step}, after ${done.slice(-6).join(', ')}`);
      assert.deepEqual(plain(await index.mapTitles()), [...vault.maps].filter(([, map]) => map.marked && !map.broken).sort(([a], [b]) => (a < b ? -1 : 1)).map(([, map]) => map.title));
    }
  }
  assert.equal(seen.size, 40, 'every kind of change happened between loads and during one');
});

test('index: after one card changed only that card is read again; after a map changed only that map and its new cards', async () => {
  const vault = startVault(20, 30);
  const io = vaultIo(vault);
  const index = new retrieval.KnowledgeIndex(() => io);
  assert.equal((await index.get()).length, 600);
  assert.deepEqual([io.maps, io.notes], [20, 600]);
  assert.equal(io.most, 8, 'eight reads wait at the same time, never more');
  vault.notes.get('Maps/3/Card 4.md').title = 'New title';
  index.changed(['Maps/3/Card 4.md'], false);
  assert.ok((await index.get()).some(card => card.title === 'New title'));
  assert.deepEqual([io.maps, io.notes], [20, 601]);
  vault.notes.set('Maps/5/New.md', { title: 'New card', body: '', fm: { 'agent-map-node': true } });
  index.changed(['Maps/5/New.md'], false);
  vault.maps.get('Maps/5/Map.md').nodes.push({ id: 'new', path: 'Maps/5/New.md' });
  index.changed(['Maps/5/Map.md'], true);
  assert.equal((await index.get()).length, 601);
  assert.deepEqual([io.maps, io.notes], [21, 602]);
});

test('index: an unrelated file that changes during a load does not stop or repeat it', async () => {
  const vault = startVault(3, 10);
  let left = 5;
  const io = vaultIo(vault, { during: () => { if (left-- > 0) index.changed([`Journal/${left}.md`], false); } });
  const index = new retrieval.KnowledgeIndex(() => io);
  assert.equal((await index.get()).length, 30);
  assert.deepEqual([io.maps, io.notes], [3, 30]);
});

test('index: a vault that cannot be read, or never stops changing, is an error the caller sees, and the next message tries again', async () => {
  const vault = startVault();
  let broken = true, restless = false;
  const io = vaultIo(vault, { during: () => { if (restless) index.changed(['Maps/1/Map.md'], true); } });
  const paths = io.mapPaths;
  io.mapPaths = () => (broken ? Promise.reject(new Error('disk gone')) : paths());
  const index = new retrieval.KnowledgeIndex(() => io);
  await assert.rejects(index.get(), /disk gone/);
  broken = false; restless = true;
  await assert.rejects(index.get(), /kept changing/);
  restless = false;
  assert.equal((await index.get()).length, 20);
});

test('index: a stopped message does not leave the failure of its load unhandled', async () => {
  const stopped = new AbortController(); stopped.abort();
  let unhandled = 0;
  const count = () => { unhandled++; };
  process.on('unhandledRejection', count);
  assert.deepEqual(plain(await retrieval.raceAbort(Promise.reject(new Error('late')), stopped.signal, [])), []);
  await new Promise(resolve => setTimeout(resolve, 5));
  process.off('unhandledRejection', count);
  assert.equal(unhandled, 0);
});
