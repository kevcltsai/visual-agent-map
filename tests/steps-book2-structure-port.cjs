// Picture-book engine v2: the REAL createBookStructurePort (experiences/visual-map/book-run-structure.ts) on a fixture repository
// (ported from the deleted v1 P2a/P2b cases): one transaction for add + archive + rename, rollback, rollback failure, restore.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { fixture, load, obsidian, core, DEFAULT_SETTINGS } = require('./support.cjs');

const { createBookStructurePort } = load('experiences/visual-map/book-run-structure.ts', { obsidian });
const TOPICS = 'Agent Workspace/Topics';
const MAP = `${TOPICS}/map-b/Map.md`;
const TITLES = ['BookRoot', 'ChapterA', 'ChapterB'];

async function harness() {
  const { repo, app, contents } = fixture('en', { linkIndex: true });
  repo.settings = { ...DEFAULT_SETTINGS, language: 'en' };
  const doc = { id: 'map-b', title: 'map-b', version: 1, nodes: [], viewport: { x: 0, y: 0, zoom: 1 } };
  await repo.ensureTopicFolders(`${TOPICS}/map-b`);
  await app.vault.create(MAP, core.serializeMap(doc));
  const nodes = [];
  for (const title of TITLES) {
    const node = await repo.createNote(title, 'gpt-6-luna', doc, MAP, 'workspace');
    node.parentId = nodes.length ? nodes[0].id : null;
    doc.nodes.push(node);
    nodes.push(node);
  }
  await repo.saveMap(MAP, doc);
  for (const n of nodes) await repo.updateNote(n.path, { summary: `summary of ${n.id}`, detail: `detail of ${n.id}` });
  await repo.rebuildDerivedData();
  const state = { saves: 0, failSave: () => false, rebuild: async () => undefined };
  const wrapped = Object.create(repo);
  wrapped.saveMap = async function (...args) {
    state.saves++;
    if (state.failSave(state.saves)) throw new Error('disk');
    return repo.saveMap.apply(this, args);
  };
  const port = createBookStructurePort({ repo: wrapped, rebuildDerivedData: scope => state.rebuild(scope ?? repo) });
  return { repo, app, contents, nodes, port, state };
}
const plain = v => JSON.parse(JSON.stringify(v));
const mapNow = h => h.repo.readMap(MAP);
const notePaths = h => [...h.contents.keys()].filter(k => !k.endsWith('Map.md')).sort();
const ADD_ARCHIVE_RENAME = h => ({
  create: [{ ref: 'n1', title: 'NewChapter', summary: 'fresh summary' }],
  archive: [{ id: h.nodes[2].id, path: h.nodes[2].path }],
  restore: [],
  rename: [{ id: h.nodes[1].id, path: h.nodes[1].path, title: 'RenamedA' }],
  edit(map, tools) {
    const made = tools.created('n1');
    map.nodes = map.nodes.filter(n => n.id !== h.nodes[2].id).map(n => (n.id === h.nodes[1].id ? { ...n, path: tools.pathOf(n.path) } : n));
    map.nodes.push({ id: made.id, path: made.path, parentId: h.nodes[0].id, x: 0, y: 0, collapsed: false });
  }
});

test('add + archive + rename succeed in one transaction; the map and the notes agree', async () => {
  const h = await harness();
  const bRaw = h.contents.get(h.nodes[2].path);
  const result = await h.port(MAP, ADD_ARCHIVE_RENAME(h));
  assert.deepEqual(plain(result), { ok: true });
  const map = await mapNow(h);
  assert.equal(map.nodes.length, 3);
  const ids = map.nodes.map(n => n.id);
  assert.ok(!ids.includes(h.nodes[2].id), 'the archived card left the map');
  const created = map.nodes.find(n => ![h.nodes[0].id, h.nodes[1].id].includes(n.id));
  assert.equal((await h.repo.readNote(created.path)).title, 'NewChapter');
  assert.match(created.path, /\/Notes\//, 'the new card is in Notes, not Unassigned');
  assert.equal((await h.repo.readNote(map.nodes.find(n => n.id === h.nodes[1].id).path)).title, 'RenamedA');
  const archived = notePaths(h).filter(p => /\/Archive\//.test(p));
  assert.equal(archived.length, 1);
  const body = raw => raw.slice(raw.indexOf('\n---\n') + 5);
  assert.equal(body(h.contents.get(archived[0])), body(bRaw), 'the archived note keeps its text');
  assert.match(h.contents.get(archived[0]), /title: ChapterB/);
  assert.ok(!h.contents.has(h.nodes[2].path), 'and is no longer in Notes');
  for (const n of map.nodes) assert.ok(h.contents.has(n.path), 'every map node has its note');
  assert.ok(!notePaths(h).some(p => /\/Unassigned\//.test(p)), 'nothing is left unassigned');
});

test('a failed transaction with a good rollback: the map is unchanged and the new notes are parked in Unassigned', async () => {
  const h = await harness();
  const mapBefore = h.contents.get(MAP);
  const notesBefore = notePaths(h);
  const fieldsBefore = await Promise.all(h.nodes.map(async n => { const x = await h.repo.readNote(n.path); return [x.title, x.summary, x.detail]; }));
  h.state.failSave = n => n === 1;
  const result = await h.port(MAP, ADD_ARCHIVE_RENAME(h));
  assert.equal(result.ok, false);
  assert.equal(result.rollbackFailed, undefined);
  assert.equal(h.contents.get(MAP), mapBefore, 'Map.md is byte-identical');
  assert.deepEqual(plain(await Promise.all(h.nodes.map(n => h.repo.readNote(n.path).then(x => x.title)))), TITLES);
  for (const [i, n] of h.nodes.entries()) {
    assert.ok(h.contents.has(n.path), 'the old note is in place');
    const x = await h.repo.readNote(n.path);
    assert.deepEqual(plain([x.title, x.summary, x.detail]), fieldsBefore[i], 'with its text');
  }
  const added = notePaths(h).filter(p => !notesBefore.includes(p));
  assert.equal(added.length, 1, 'one new note remains');
  assert.match(added[0], /\/Unassigned\//, 'and it is parked as unassigned');
  assert.ok(!notePaths(h).some(p => /\/Notes\/NewChapter/.test(p)), 'none is left in Notes');
  assert.ok(!notePaths(h).some(p => /\/Archive\//.test(p)));
});

test('a failed rollback returns rollback_failed', async () => {
  const h = await harness();
  h.state.failSave = n => n >= 1;
  h.state.rebuild = async () => { throw new Error('rebuild'); };
  const result = await h.port(MAP, ADD_ARCHIVE_RENAME(h));
  assert.deepEqual(plain(result), { ok: false, code: 'rollback_failed', rollbackFailed: true });
});

test('restore moves archived cards back to Notes with their text', async () => {
  const h = await harness();
  assert.deepEqual(plain(await h.port(MAP, ADD_ARCHIVE_RENAME(h))), { ok: true });
  const archivePath = notePaths(h).find(p => /\/Archive\//.test(p));
  const detail = (await h.repo.readNote(archivePath)).detail;
  const created = (await mapNow(h)).nodes.find(n => ![h.nodes[0].id, h.nodes[1].id].includes(n.id));
  const result = await h.port(MAP, {
    create: [],
    archive: [{ id: created.id, path: created.path }],
    restore: [{ id: h.nodes[2].id, path: archivePath }],
    rename: [],
    edit(map, tools) {
      map.nodes = map.nodes.filter(n => n.id !== created.id);
      map.nodes.push({ id: h.nodes[2].id, path: tools.pathOf(archivePath), parentId: h.nodes[0].id, x: 0, y: 0, collapsed: false });
    }
  });
  assert.deepEqual(plain(result), { ok: true });
  const map = await mapNow(h);
  const back = map.nodes.find(n => n.id === h.nodes[2].id);
  assert.ok(back, 'the card is in the map again');
  assert.match(back.path, /\/Notes\//);
  assert.ok(h.contents.has(back.path));
  assert.ok(!h.contents.has(archivePath), 'it left Archive');
  const note = await h.repo.readNote(back.path);
  assert.equal(note.title, 'ChapterB');
  assert.equal(note.detail, detail, 'the text did not change');
  assert.ok(!map.nodes.some(n => n.id === created.id), 'the added card is parked again');
});
