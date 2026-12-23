// Picture-book work that was done for nothing: how often the neighbour passes, the chapter lookup and the progress read, and one bad note in a pass.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const S = require('./support.cjs');
const { NeighbourPlans } = S.load('experiences/visual-map/neighbour-plans.ts');
const { RunProgress } = S.load('experiences/visual-map/run-progress.ts');

// ---- neighbour lines ----
const stale = '角色：本文\n上一章：(9) Gone — old\n下一章：(9) Gone — old';
/** A run of a preface and `count` chapters, all planned, with stale neighbour lines; `bad` ids cannot be read. */
function neighbours(count, bad = []) {
  const order = ['root', ...Array.from({ length: count }, (_, i) => `c${i + 1}`)];
  const prompts = new Map(order.map(id => [`${id}.md`, stale]));
  const reads = [], writes = [];
  const drive = {
    rootId: 'root', controller: new AbortController(), planSkipped: new Set(),
    cards: new Map(order.map(id => [id, { path: `${id}.md`, title: id, summary: '', role: 'body' }])),
    parents: new Map(order.map(id => [id, id === 'root' ? null : 'root'])),
    stages: new Map(order.map(id => [id, 'planned'])),
    store: { state: { order, removed: ['gone'], chapters: { gone: { title: 'Gone' } } } }
  };
  const plans = new NeighbourPlans({
    dead: () => false,
    mayOverwriteCard: () => false,
    readCard: async path => {
      reads.push(path);
      if (bad.includes(path.slice(0, -3))) throw new Error('unreadable');
      return { path, title: path.slice(0, -3), summary: `about ${path}`, prompt: prompts.get(path), raw: prompts.get(path) };
    },
    updateNoteGuarded: async (path, patch, options) => {
      if (options.expectedContent !== prompts.get(path) || !options.authorize()) return 'discarded';
      writes.push(path); prompts.set(path, patch.prompt); return 'written';
    }
  });
  return { drive, plans, reads, writes, prompts };
}

test('neighbour passes: a chapter that cannot be read keeps its lines, the chapters after it are still put right', async () => {
  const skipped = neighbours(6, ['c2']);
  await skipped.plans.collectSkippedPlans(skipped.drive);
  assert.deepEqual([...skipped.drive.planSkipped], ['root', 'c1', 'c3', 'c4', 'c5', 'c6'], 'collected past the unreadable one');
  await skipped.plans.refreshSkippedPlans(skipped.drive);
  for (const id of ['c4', 'c5', 'c6']) assert.ok(!/Gone/.test(skipped.prompts.get(`${id}.md`)), `${id}: ${skipped.prompts.get(`${id}.md`)}`);
  assert.equal(skipped.prompts.get('c2.md'), stale);
  const removed = neighbours(6, ['c2']);
  await removed.plans.refreshAroundRemoved(removed.drive);
  for (const id of ['c4', 'c5', 'c6']) assert.ok(!/Gone/.test(removed.prompts.get(`${id}.md`)), id);
});

test('neighbour passes: with nothing to change each note is read once; after one card plan only the chapters beside it are looked at', async () => {
  const r = neighbours(30);
  await r.plans.collectSkippedPlans(r.drive);
  await r.plans.refreshSkippedPlans(r.drive);
  await r.plans.refreshAroundRemoved(r.drive);
  assert.ok(r.writes.length > 0);
  r.reads.length = r.writes.length = 0;
  await r.plans.refreshSkippedPlans(r.drive);
  assert.equal(r.reads.length, 31, 'the whole pass: one read a card');
  r.reads.length = 0;
  await r.plans.refreshAroundRemoved(r.drive);
  assert.equal(r.reads.length, 31);
  r.reads.length = 0;
  r.prompts.set('c11.md', '上一章：(9) Gone — old'); // not beside c20: left for the next full pass
  r.prompts.set('c21.md', '上一章：(9) Gone — old');
  await r.plans.refreshSkippedPlans(r.drive, 'c20');
  assert.ok(new Set(r.reads).size <= 5, `${[...new Set(r.reads)]}`);
  assert.deepEqual(r.writes, ['c21.md']);
  assert.match(r.prompts.get('c21.md'), /^上一章：\(20\) c20/);
});

test('neighbour passes: two cards planned at the same time both reach the chapter between them', async () => {
  const r = neighbours(5);
  r.drive.planSkipped.add('c3');
  await Promise.all([r.plans.refreshSkippedPlans(r.drive, 'c2'), r.plans.refreshSkippedPlans(r.drive, 'c4')]);
  assert.match(r.prompts.get('c3.md'), /上一章：\(2\) c2/);
  assert.match(r.prompts.get('c3.md'), /下一章：\(4\) c4/);
});

test('neighbour passes: a note edited after the pass read it is computed again from its new text before the write', async () => {
  const r = neighbours(3);
  r.drive.planSkipped.add('c2');
  const read = r.plans.host.readCard; let edited = false;
  r.plans.host.readCard = async path => {
    const card = await read(path);
    if (path === 'c2.md' && !edited) { edited = true; r.prompts.set('c2.md', `${stale}\nowner line`); }
    return card;
  };
  await r.plans.refreshSkippedPlans(r.drive);
  assert.match(r.prompts.get('c2.md'), /owner line/);
  assert.ok(!/Gone/.test(r.prompts.get('c2.md')));
});

// ---- progress ----
test('progressOf: the order of a book with removed chapters is worked out a fixed number of times, not once per chapter with pictures', () => {
  let asked = 0;
  const ids = Array.from({ length: 200 }, (_, i) => `n${i}`);
  const state = { runId: 'r', phase: 'writing', status: 'running', budget: { used: 0, limit: 9 }, get order() { asked++; return ids; }, removed: ['n0'] };
  const drive = { store: { state }, stages: new Map(ids.map((id, i) => [id, i < 50 ? 'checked' : 'planned'])), imagesDone: new Set([...ids, 'elsewhere']), busy: new Set(), sub: new Map(), fixable: new Map(), reviewStep: new Map(), started: new Map(), config: {}, durations: { plan: [], write: [] } };
  const ports = { now: () => '2026-12-23T00:00:00.000Z' };
  const progress = new RunProgress({ log: () => {}, ports: () => ports }).progressOf(drive, true);
  assert.equal(progress.total, 199); assert.equal(progress.counts.checked, 49); assert.equal(progress.counts.planned, 150);
  assert.ok(asked <= 3, `asked ${asked} times`);
});

// ---- which open notes are chapters ----
function jobs(mapCount) {
  const { TFile } = S.obsidian;
  class MarkdownView {}
  const { BookChapterJobs } = S.load('experiences/visual-map/book-chapter-jobs.ts', { obsidian: { ...S.obsidian, MarkdownView } });
  const files = new Map(), text = new Map(), reads = [], calls = [];
  let scans = 0;
  const put = (path, content) => {
    if (!files.has(path)) files.set(path, new TFile(path));
    files.get(path).stat = { mtime: (files.get(path).stat.mtime ?? 0) + 1, size: content.length };
    text.set(path, content);
  };
  const book = (i, order) => {
    const nodes = ['r', 'a', 'b'].map((id, at) => ({ id, parentId: at ? 'r' : null, path: `M${i}/${id}.md`, x: 0, y: 0, collapsed: false }));
    const now = '2026-11-17T00:00:00.000Z';
    const bookPipeline = { v: 1, runId: `run${i}`, phase: 'writing', status: 'running', revision: 1, order, globalPlanned: true, attempts: { global: 0 }, revisions: {}, budget: { used: 0, limit: 10 }, startedAt: now, phaseStartedAt: now };
    return `---\nvisual-agent-map: true\n---\n\`\`\`agent-map\n${JSON.stringify({ id: `m${i}`, title: 'T', version: 1, nodes, viewport: { x: 0, y: 0, zoom: 1 }, ...(order ? { bookPipeline } : {}) })}\n\`\`\`\n`;
  };
  for (let i = 0; i < mapCount; i++) {
    put(`M${i}/Map.md`, book(i, i % 2 ? undefined : ['r', 'a', 'b']));
    for (const id of ['r', 'a', 'b']) put(`M${i}/${id}.md`, `---\nagent-map-node: true\n---\n`);
  }
  put('Broken/Map.md', '---\nvisual-agent-map: true\n---\nno map here');
  const app = {
    vault: { getMarkdownFiles: () => [...files.values()], getAbstractFileByPath: path => files.get(path) ?? null, read: async file => { reads.push(file.path); return text.get(file.path); } },
    metadataCache: { getFileCache: file => ({ frontmatter: { [/Map\.md$/.test(file.path) ? 'visual-agent-map' : 'agent-map-node']: true } }) },
    workspace: { getLeavesOfType: () => [] }
  };
  const { parseMap } = S.load('map-model.ts');
  const host = {
    app: () => app, isRunning: () => false, isApplyingNotes: () => false,
    readableMaps: async () => {
      scans++;
      const out = [];
      for (const file of files.values()) if (/Map\.md$/.test(file.path)) try { out.push({ file, map: parseMap(await app.vault.read(file)) }); } catch { /* skipped */ }
      return out;
    },
    applyNotes: async (...args) => { calls.push(args.slice(0, 2)); return 'applied'; },
    refindSlot: async (...args) => { calls.push(args.slice(0, 3)); return 'found'; }
  };
  return { jobs: new BookChapterJobs(host), files, put, book, reads, calls, scans: () => scans };
}

test('chapter lookup: every map is read once; a tab switch reads none, a saved map only itself; the answer follows the maps', async () => {
  const r = jobs(6);
  const look = async (...paths) => [...(await r.jobs.bookChapterPaths(paths))];
  assert.deepEqual(await look('M0/a.md', 'M1/a.md'), ['M0/a.md'], 'only the note of a map with a book');
  assert.equal(r.reads.length, 7, 'six maps and the broken one');
  assert.equal(r.jobs.chapterMaps.get('M0/a.md'), 'M0/Map.md');
  r.reads.length = 0;
  assert.deepEqual(await look('M0/a.md', 'M2/b.md'), ['M0/a.md', 'M2/b.md']);
  assert.deepEqual(r.reads, [], 'no map changed');
  r.put('M0/Map.md', r.book(0, ['r', 'b']));
  assert.deepEqual(await look('M0/a.md', 'M0/b.md', 'M2/b.md'), ['M0/b.md', 'M2/b.md'], 'a chapter that left the book');
  assert.deepEqual(r.reads, ['M0/Map.md']);
  assert.equal(r.jobs.chapterMaps.has('M0/a.md'), false);
  r.files.delete('M2/Map.md');
  assert.deepEqual(await look('M2/b.md'), []);
  assert.equal(r.jobs.chapterMaps.has('M2/b.md'), false, 'a deleted map');
});

test('chapter jobs: the map the chapter was last seen in is read, not every map; a chapter that moved is still found', async () => {
  const r = jobs(6);
  const signal = new AbortController().signal;
  await r.jobs.bookChapterPaths(['M2/a.md']);
  r.reads.length = 0;
  assert.equal(await r.jobs.runBookNotes('M2/a.md', signal), 'applied');
  assert.equal(await r.jobs.runBookRefind('M2/a.md', 'u', signal), 'found');
  assert.deepEqual(r.calls, [['M2/Map.md', 'a'], ['M2/Map.md', 'a', 'u']]);
  assert.deepEqual(r.reads, ['M2/Map.md', 'M2/Map.md']); assert.equal(r.scans(), 0);
  r.jobs.chapterMaps.set('M2/a.md', 'M4/Map.md');
  assert.equal(await r.jobs.runBookNotes('M2/a.md', signal), 'applied');
  assert.deepEqual(r.calls.at(-1), ['M2/Map.md', 'a']); assert.equal(r.scans(), 1);
  await assert.rejects(r.jobs.runBookNotes('M1/a.md', signal), error => error.code === 'missing');
});

// ---- the bar and the card button ----
test('"open this chapter": a note that cannot be opened says why', async () => {
  const said = [];
  const { BookBar } = S.load('experiences/visual-map/book-bar.ts', { obsidian: { ...S.obsidian, Notice: class { constructor(text) { said.push(text); } } } });
  const file = new S.obsidian.TFile('a.md');
  const bar = new BookBar({ session: () => ({ map: { nodes: [{ id: 'a', path: 'a.md' }] } }), app: () => ({ vault: { getAbstractFileByPath: () => file }, workspace: { getLeaf: () => ({ openFile: async () => { throw new Error('cannot open'); } }) } }) });
  await bar.openBookChapter('a');
  assert.equal(said.length, 1); assert.match(said[0], /cannot open/);
});

test('the card rerun button: while a run is in another phase a card does not read the saved book again', () => {
  const { BookChapterRewrite } = S.load('experiences/visual-map/book-chapter-rewrite.ts', { obsidian: S.obsidian });
  let asked = 0;
  const map = { nodes: [], get bookPipeline() { asked++; return {}; } };
  const rewrite = new BookChapterRewrite({ session: { map, path: 'M' }, hasBookPipeline: () => true, plugin: { getBookPipelineProgress: () => ({ phase: 'planning', active: true }) } });
  assert.equal(rewrite.why({ id: 'a' }, true), undefined);
  assert.equal(asked, 0);
});
