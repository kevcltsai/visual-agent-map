'use strict';
// Several cards checked with one press: how many at a time, what stops all of them, what is left to do and what the user is told.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { load, obsidian } = require('./support.cjs');
const { NoteCheckBatches } = load('experiences/visual-map/note-check-batch.ts', { obsidian });
const plain = value => JSON.parse(JSON.stringify(value));
const settled = () => new Promise(resolve => setImmediate(resolve));
const cardsOf = count => Array.from({ length: count }, (_, at) => ({ id: `c${at}`, path: `c${at}.md`, title: `C${at}`, mapId: 'm', mapPath: 'T/Map.md' }));

function world() {
  const results = new Map(), open = new Map(), log = { started: [], most: 0, told: 0, seen: [] };
  const checks = {
    of: id => results.get(id), result: id => results.get(id), isRunning: id => open.has(id), see: id => log.seen.push(id),
    stop: id => open.get(id)?.({ why: 'stopped' }),
    start: (card, rest) => new Promise(resolve => {
      log.started.push([card.id, rest]);
      open.set(card.id, (end = {}) => { open.delete(card.id); const check = { card, items: [], left: [], ...end }; results.set(card.id, check); resolve(check); });
      log.most = Math.max(log.most, open.size);
    })
  };
  const batches = new NoteCheckBatches(checks, () => log.told++, check => !!check.why || check.left.length > 0);
  const end = async (id, how) => { open.get(id)(how); await settled(); };
  return { batches, checks, results, open, log, end, batch: () => batches.of('m'), all: async how => { while (open.size) await end([...open.keys()][0], how); } };
}

test('three at a time until all are through; then nothing is left and the last one tells of the end', async () => {
  const w = world(), run = w.batches.start(cardsOf(7));
  await settled();
  assert.deepEqual([w.open.size, w.batches.done(w.batch()), w.batch().running], [3, 0, true]);
  await w.end('c1');
  assert.deepEqual([w.open.size, w.batches.done(w.batch())], [3, 1]);
  await w.all();
  await run;
  assert.deepEqual([w.log.most, w.log.started.length, w.batch().running, w.batches.left(w.batch()).length], [3, 7, false, 0]);
});
test('Stop keeps what is done; the rest begins with those that were cut off and leaves the finished ones alone', async () => {
  const w = world(), run = w.batches.start(cardsOf(5));
  await settled();
  await w.end('c0');
  w.batches.stop('m');
  await run;
  assert.deepEqual(plain(w.batches.left(w.batch()).map(card => card.id)), ['c1', 'c2', 'c3', 'c4']);
  w.log.started.length = 0;
  const rest = w.batches.rest('m');
  await settled();
  await w.all();
  await rest;
  assert.deepEqual(plain(w.log.started), [['c1', true], ['c2', true], ['c3', true], ['c4', false]], 'a card never begun has nothing to go on from');
  assert.equal(w.batches.left(w.batch()).length, 0);
});
test('the usage limit ends all of it, and so do three failures in a row; one failure does not', async () => {
  for (const [why, starts] of [['budget', 3], ['failed', 5]]) {
    const w = world(), run = w.batches.start(cardsOf(9));
    await settled();
    await w.all({ why });
    await run;
    assert.deepEqual([w.batch().running, w.log.started.length <= starts, w.batches.left(w.batch()).length], [false, true, 9], why);
  }
  const w = world(), run = w.batches.start(cardsOf(4));
  await settled();
  await w.end('c0', { why: 'failed' });
  await w.all();
  await run;
  assert.deepEqual([w.log.started.length, plain(w.batches.left(w.batch()).map(card => card.id))], [4, ['c0']]);
});
test('a second press while it runs starts nothing; one press puts the line away for all cards', async () => {
  const w = world(), run = w.batches.start(cardsOf(2));
  await settled();
  await w.batches.start(cardsOf(3));
  w.batches.see('m');
  assert.deepEqual([w.batch().cards.length, w.batch().seen], [2, false], 'a running one cannot be put away');
  await w.all();
  await run;
  w.batches.see('m');
  assert.deepEqual([w.batch().seen, w.log.seen], [true, ['c0', 'c1']]);
});
test('Obsidian closes: nothing more is started', async () => {
  const w = world(), run = w.batches.start(cardsOf(6));
  await settled();
  w.batches.dispose();
  await w.all();
  await run;
  assert.deepEqual([w.log.started.length, w.batches.all().length, w.log.told], [3, 0, 0], 'and nobody is told');
});
test('checked before, then stopped at once: opening the old result does not make it a finished one, and the rest checks the whole card', async () => {
  const w = world(), run = w.batches.start(cardsOf(1)), old = { card: { id: 'c0' }, items: [{ id: '1' }], left: [] };
  await settled();
  await w.end('c0', { why: 'stopped', previous: old });
  await run;
  w.results.set('c0', old);
  assert.equal(w.batches.left(w.batch()).length, 1);
  w.log.started.length = 0;
  const rest = w.batches.rest('m');
  await settled();
  await w.all();
  await rest;
  assert.deepEqual([plain(w.log.started), w.batches.left(w.batch()).length], [[['c0', false]], 0]);
});
test('the usage limit while others still run: it is told as ended only when they ended, and cannot be started again before', async () => {
  const w = world(), run = w.batches.start(cardsOf(5));
  await settled();
  await w.end('c0', { why: 'budget' });
  await w.batches.rest('m');
  assert.deepEqual([w.batch().running, w.log.started.length], [true, 3]);
  await w.all();
  await run;
  assert.deepEqual([w.batch().running, w.batches.left(w.batch()).map(card => card.id).join()], [false, 'c0,c3,c4']);
});
test('a card that waits and was checked by itself meanwhile is not checked again; one of which only sentences were picked is', async () => {
  const w = world(), run = w.batches.start(cardsOf(5));
  await settled();
  w.batches.stop('m');
  await run;
  w.results.set('c3', { items: [], left: [] });
  w.results.set('c4', { items: [], left: [], picked: true });
  assert.equal(w.batches.left(w.batch()).map(card => card.id).join(), 'c0,c1,c2,c4');
});
