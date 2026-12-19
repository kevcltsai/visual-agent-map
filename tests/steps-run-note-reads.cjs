// What an AI run reads and redraws: each note once, only the card that changed, and one redraw for progress steps that come together.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { load, obsidian } = require('./support.cjs');
const { harness, raHarness, fast, allIds, goodPlan, poll, notices, MAP } = require('./support-research-plan.cjs');

/** Counts the reads of each path through `method` of the repository, and how many were open at once. */
function count(target, method) {
  const of = new Map(), original = target[method].bind(target);
  const seen = { of, peak: 0, total: () => [...of.values()].reduce((sum, n) => sum + n, 0) };
  let open = 0;
  target[method] = async (...args) => {
    of.set(args[0], (of.get(args[0]) ?? 0) + 1);
    seen.peak = Math.max(seen.peak, ++open);
    try { await new Promise(resolve => setImmediate(resolve)); return await original(...args); } finally { open--; }
  };
  return seen;
}
const signal = () => new AbortController().signal;
const researchEach = async h => {
  for (const node of h.view.map.nodes) await h.repo.updateNote(node.path, { status: 'completed', summary: `S ${node.id}`, detail: 'D' });
  for (const node of h.view.map.nodes) h.view.notes.set(node.id, await h.repo.readNote(node.path, h.view.map));
};

test('mapPool keeps the order, holds the limit and starts nothing after a failure', async () => {
  const { mapPool } = load('core/map-pool.ts', { obsidian });
  let open = 0, peak = 0;
  const out = await mapPool([5, 4, 3, 2, 1], 2, async (n, at) => {
    peak = Math.max(peak, ++open);
    for (let i = 0; i < n; i++) await null;
    open--;
    return `${at}:${n}`;
  });
  assert.equal(JSON.stringify(out), JSON.stringify(['0:5', '1:4', '2:3', '3:2', '4:1']));
  assert.equal(peak, 2);
  const started = [];
  await assert.rejects(mapPool([1, 2, 3, 4, 5], 2, async n => { started.push(n); await null; if (n === 1) throw new Error('one'); await new Promise(resolve => setImmediate(resolve)); }), /one/);
  await new Promise(resolve => setTimeout(resolve, 5));
  assert.deepEqual(started, [1, 2]);
});

test('the two-blocks check reads each note once, and names the first card in the order given', async () => {
  const h = await harness({ children: 4, extraTree: true });
  const reads = count(h.repo, 'readPlanBlock');
  const ids = [...h.kids.map(kid => kid.id), h.otherKid.id];
  assert.equal(await h.view.planBlocks.twoBlocksStop(ids, signal()), undefined);
  assert.equal(reads.total(), 7, 'five cards and two roots');
  assert.ok(reads.peak > 1, 'a few at a time');
  const read = h.repo.readPlanBlock;
  h.repo.readPlanBlock = async path => ([h.kids[1].path, h.other.path].includes(path) ? { kind: 'ambiguous' } : read(path));
  assert.equal(await h.view.planBlocks.twoBlocksStop(ids, signal()), h.kids[1].id);
  assert.equal(await h.view.planBlocks.twoBlocksStop([h.otherKid.id, ...h.kids.map(kid => kid.id)], signal()), h.other.id, 'a root is checked right after its card');
});

test('the stored briefs of one tree read its root once', async () => {
  const h = await harness({ children: 4 });
  const reads = count(h.repo, 'readPlanBlock');
  await h.view.topicIntegration.storedBriefsFor(h.kids, async () => 'en', signal());
  assert.deepEqual([reads.of.get(h.root.path), reads.total()], [1, 5]);
});

test('marking the cards of a run reads each note once and looks at the tree once', async () => {
  const h = await harness({ children: 3 });
  // Every card rests on Kid1.
  h.view.map.topicRelations = h.kids.slice(1).map(kid => ({ kind: 'derives_from', from: kid.id, to: h.kids[0].id }));
  await researchEach(h);
  const reads = count(h.repo, 'readNote');
  let looks = 0;
  const list = h.view.treeAlignment.treeCardList.bind(h.view.treeAlignment);
  h.view.treeAlignment.treeCardList = () => { looks++; return list(); };
  await h.view.treeAlignment.markAligned(allIds(h));
  assert.equal(looks, 1);
  assert.ok([...reads.of.values()].every(n => n === 1), JSON.stringify([...reads.of]));
  assert.equal((await h.repo.readNote(h.root.path, h.view.map)).alignedTo.length, 4);
  for (const kid of h.kids.slice(1)) assert.equal((await h.repo.readNote(kid.path, h.view.map)).alignedTo.length, 1);
});

test('marks that follow a rewritten summary, and marks of a map that is closed, read the notes a few at a time', async () => {
  const h = await harness({ children: 6 });
  await researchEach(h);
  await h.view.treeAlignment.markAligned([h.root.id]);
  const before = await h.repo.readNote(h.kids[0].path, h.view.map);
  await h.repo.updateNote(h.kids[0].path, { summary: 'another' });
  const after = await h.repo.readNote(h.kids[0].path, h.view.map);
  const reads = count(h.repo, 'readNote');
  const marks = async () => (await h.repo.readNote(h.root.path, h.view.map)).alignedTo.find(item => item.startsWith(h.kids[0].id));
  const old = await marks();
  reads.of.clear();
  await h.view.treeAlignment.followSummaries(h.view.map, [{ id: h.kids[0].id, before, after }]);
  assert.ok(reads.peak > 1);
  assert.equal(reads.total(), 8, 'seven cards, and the one that is written again right before its write');
  assert.notEqual(await marks(), old);
  reads.peak = 0;
  h.view.closed = true;
  await h.view.treeAlignment.markAligned([h.root.id], { path: MAP, id: 'map-a' });
  assert.ok(reads.peak > 1);
});

test('a research reads the card above it once for the two texts made of it', async () => {
  const h = await harness({ children: 1 });
  const cards = h.view.cardContext;
  const reads = count(h.repo, 'readNote');
  const above = cards.ancestorNotes(h.kids[0]);
  const texts = await cards.ancestorContext(h.kids[0], 'en', above), titles = await cards.ancestorPathContext(h.kids[0], above);
  assert.equal(reads.of.get(h.root.path), 1);
  assert.equal(texts, await cards.ancestorContext(h.kids[0], 'en'));
  assert.equal(titles, await cards.ancestorPathContext(h.kids[0]));
  assert.match(titles, /^- Root/);
});

test('a card that starts or is written reads its own note again, not the whole map', async () => {
  const h = await fast();
  let hydrates = 0;
  h.view.mapWrite.hydrate = async () => { hydrates++; };
  h.start();
  await h.finished();
  for (const kid of h.kids) assert.ok((await h.note(kid)).detail.includes('NEW-'));
  assert.equal(h.view.notes.get(h.root.id).detail, (await h.note(h.root)).detail, 'the integrated card shows its new text');
  assert.ok(h.view.notes.get(h.root.id).detail.includes('NEW-Root'));
  assert.equal(hydrates, 0);
});

test('the sources a caller has just read are not read again by the batch; without that word it reads them', async () => {
  const h = await raHarness({ knowledge: true, children: 2, plan: goodPlan });
  const group = { id: 'g', name: 'g', location: 'g', documents: [{ path: 'S.md', content: 'SOURCE' }] };
  let reads = 0;
  h.view.cardContext.readMapSourceGroups = async () => { reads++; return [group]; };
  await h.view.researchAll.startResearchAll();
  assert.equal(h.asks.length, 3, JSON.stringify(notices.slice(-2)));
  for (const ask of h.asks) assert.equal(ask.groups.filter(item => item.id === 'g').length, 1);
  assert.equal(reads, 1);
  await h.view.multiResearch.batchSources([group], 1, { model: 'gpt-6-luna', reasoning: 'low' }, undefined);
  assert.equal(reads, 2);
});

test('progress steps that come together redraw the map once, and the end draws at once', async () => {
  const { ProgressRender } = load('experiences/visual-map/progress-render.ts', { obsidian });
  let drawn = 0;
  const progress = new ProgressRender(() => drawn++);
  for (let i = 0; i < 5; i++) progress.soon();
  assert.equal(drawn, 0);
  await poll(() => drawn === 1, 'the redraw');
  progress.soon();
  progress.now();
  assert.equal(drawn, 2);
  await new Promise(resolve => setTimeout(resolve, 200));
  assert.equal(drawn, 2, 'the one that waited is not drawn after the end');
});

test('a run whose first redraw fails is over: the next one can start', async () => {
  for (const [start, running] of [
    [h => h.view.researchAll.startResearchAll(), h => h.view.researchAllRuns.isRunning(h.view.runAvailability.researchAllKey())],
    [h => h.view.treeProof.startTreeProof(), h => h.view.treeProof.proofRuns.isRunning(h.view.researchAll.treeProofKey())],
    [h => h.view.treeProof.levels.start('outline'), h => h.view.researchAllRuns.isRunning(h.view.runAvailability.researchAllKey())]
  ]) {
    const h = await raHarness({ knowledge: true, children: 2, plan: goodPlan });
    let first = true;
    h.view.render = () => { if (!first) return; first = false; throw new Error('paint broke'); };
    await start(h).catch(() => {});
    assert.equal(first, false);
    assert.equal(running(h), false);
    assert.match(notices.at(-1), /paint broke/);
  }
});
