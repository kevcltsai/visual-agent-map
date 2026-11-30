const { test } = require('node:test');
const assert = require('node:assert/strict');
const { LivingCoordinator } = require('./support.cjs').load('experiences/visual-map/living-node-coordinator.ts');

test('single flight: note paths are shared across views and maps; a second formal lease of the map with other paths is allowed', () => {
  const c = new LivingCoordinator();
  const a = c.acquire('m', 'v1', ['a.md', 'b.md'], true);
  assert.ok(a.current());
  const disjoint = c.acquire('m', 'v2', ['d.md'], true);
  assert.ok(disjoint.current(), 'disjoint formal rounds of one map run side by side');
  disjoint.release();
  assert.equal(c.acquire('m', 'v2', ['b.md', 'e.md'], true), undefined, 'an overlapping formal lease is refused');
  assert.equal(c.acquire('other', 'v3', ['b.md'], true), undefined);
  assert.equal(c.acquire('m', 'v2', ['a.md'], false), undefined);
  const trial = c.acquire('m', 'v2', ['c.md'], false);
  assert.ok(trial.current());
  assert.ok(c.busy('a.md'));
  trial.release();
  a.release();
  assert.equal(c.busy('a.md'), false);
  assert.ok(c.acquire('m', 'v2', ['a.md'], true));
});

test('single flight: cancelled provider retains lease until it actually settles', () => {
  const c = new LivingCoordinator();
  const a = c.acquire('m', 'v1', ['a.md'], false);
  c.stopView('v1');
  assert.equal(a.signal.aborted, true);
  assert.equal(a.current(), false);
  assert.equal(c.acquire('m', 'v2', ['a.md'], true), undefined);
  a.release();
  const b = c.acquire('m', 'v2', ['a.md'], true);
  a.release();
  assert.ok(b.current());
  assert.ok(c.busy('a.md'));
  c.unload();
  assert.equal(b.current(), false);
  b.release();
  assert.equal(c.acquire('m', 'v3', ['a.md'], true), undefined);
});

test('single flight: view stop leaves unrelated work running', () => {
  const c = new LivingCoordinator();
  const a = c.acquire('m', 'v1', ['a.md'], false);
  const b = c.acquire('m', 'v2', ['b.md'], true);
  a.stop();
  assert.equal(a.current(), false);
  assert.ok(b.current());
  a.release();
  b.release();
});

test('run registry: runs of a map are listed; a late subscriber replays progress; any view cancels; the last to leave cancels', () => {
  const c = new LivingCoordinator();
  const run = c.beginRun('Map.md');
  assert.deepEqual([...c.runsOf('Map.md')], [run]);
  const a = [], b = [];
  const leaveA = run.subscribe(e => a.push(e.kind));
  run.emit({ kind: 'start', total: 2 });
  run.emit({ kind: 'running', id: 'x' });
  const leaveB = run.subscribe(e => b.push(e.kind));
  assert.deepEqual(b, ['start', 'running']);
  leaveA();
  assert.equal(run.signal.aborted, false, 'leaving only unsubscribes while another view follows');
  leaveB();
  assert.equal(run.signal.aborted, true, 'the last view leaving cancels');
  run.emit({ kind: 'done' });
  assert.deepEqual([...c.runsOf('Map.md')], []);
  assert.ok(c.beginRun('Map.md'));
});

test('two runs of one map: disjoint leases both hold; an overlapping request finds the holder; stopping one leaves the other; release frees paths', () => {
  const c = new LivingCoordinator();
  const r1 = c.beginRun('Map.md');
  const r2 = c.beginRun('Map.md');
  assert.notEqual(r1, r2);
  assert.deepEqual([...c.runsOf('Map.md')], [r1, r2]);
  const l1 = c.acquire('m', 'v1', ['leaf1.md'], true, r1);
  const l2 = c.acquire('m', 'v1', ['side.md'], true, r2);
  assert.ok(l1 && l2, 'disjoint formal leases of one map both acquire');
  assert.equal(c.acquire('m', 'v1', ['mid.md', 'leaf1.md'], true), undefined, 'a round needing a held card is refused');
  assert.equal(c.runHolding(['mid.md', 'leaf1.md']), r1, 'and finds the round to follow');
  assert.equal(c.runHolding(['side.md']), r2);
  assert.equal(c.runHolding(['mid.md']), undefined);
  r1.cancel();
  l1.stop();
  assert.equal(r1.signal.aborted, true);
  assert.equal(r2.signal.aborted, false, 'stopping one round leaves the other running');
  assert.equal(l1.current(), false);
  assert.equal(l2.current(), true);
  l1.release();
  assert.equal(c.busy('leaf1.md'), false, 'release frees the paths');
  assert.equal(c.runHolding(['leaf1.md']), undefined);
  assert.ok(c.busy('side.md'));
  r1.emit({ kind: 'done' });
  assert.deepEqual([...c.runsOf('Map.md')], [r2]);
  l2.release();
  r2.emit({ kind: 'done' });
  assert.deepEqual([...c.runsOf('Map.md')], []);
});

test('a run that ended before a late subscriber still ends for it', () => {
  const c = new LivingCoordinator();
  const run = c.beginRun('Map.md');
  run.emit({ kind: 'start', total: 1 });
  run.emit({ kind: 'done', error: true });
  const seen = [];
  run.subscribe(e => seen.push(e));
  assert.deepEqual(seen.map(e => e.kind), ['start', 'done']);
  assert.equal(seen[1].error, true);
});

test('run registry: cancel by one subscriber is seen by all; a finished run is not cancelled by leaving; unload cancels', () => {
  const c = new LivingCoordinator();
  const run = c.beginRun('M');
  const leave = run.subscribe(() => {});
  run.subscribe(() => {});
  run.cancel();
  assert.equal(run.signal.aborted, true);
  const done = c.beginRun('N');
  const leaveDone = done.subscribe(() => {});
  done.emit({ kind: 'done' });
  leaveDone();
  assert.equal(done.signal.aborted, false);
  leave();
  const live = c.beginRun('O');
  c.unload();
  assert.equal(live.signal.aborted, true);
  assert.equal(c.beginRun('P'), undefined);
});

test('trial lease is distinguishable from a formal lease', () => {
  const c = new LivingCoordinator();
  const trial = c.acquire('m', 'v', ['a.md'], false);
  const formal = c.acquire('m', 'v', ['b.md'], true);
  assert.equal(c.trialBusy('a.md'), true);
  assert.equal(c.formalBusy('a.md'), false);
  assert.equal(c.trialBusy('b.md'), false);
  assert.equal(c.formalBusy('b.md'), true);
  trial.release(); formal.release();
  assert.equal(c.trialBusy('a.md'), false);
});
