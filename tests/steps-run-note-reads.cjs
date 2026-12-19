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
