// Picture-book work that was done for nothing: how often the neighbour passes, the chapter lookup and the progress read, and one bad note in a pass.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const S = require('./support.cjs');
const { NeighbourPlans } = S.load('experiences/visual-map/neighbour-plans.ts');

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
