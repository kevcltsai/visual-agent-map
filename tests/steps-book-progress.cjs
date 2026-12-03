// Picture-book progress model (core/book-pipeline/progress.ts): the one source the bar, the card lights and the chat read. Three
// lights per card, the three whole-book jobs, the six-cell stage row, the explanation code and the lit-light count.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const S = require('./support.cjs');
const machine = S.load('core/book-pipeline/machine.ts');
const { bookProgress, failedStepOf } = S.load('core/book-pipeline/progress.ts');

const plain = v => JSON.parse(JSON.stringify(v));
const NOW = '2026-12-04T00:00:00.000Z';
const ids = n => Array.from({ length: n }, (_, i) => `c${i}`);
const run = (order, extra = {}) => ({ ...machine.newBookPipeline({ runId: 'r', order, now: NOW, trial: order.slice(0, 2) }), ...extra });
const model = (data, stages = {}, extra = {}) => bookProgress({ data, stageOf: id => stages[id], active: true, ...extra });
const cell = (m, key) => m.stages.find(s => s.key === key);
const states = m => m.stages.map(s => s.state).join(',');
const lights = (m, id) => { const c = m.cards.find(x => x.nodeId === id); return [c.plan.state, c.write.state, c.proof.state].join(','); };

test('progress: a fresh run has every light off, the global plan running and a denominator of cards x 3 + 3', () => {
  const order = ids(4);
  const m = model(run(order), {}, { live: [{ nodeId: 'global', step: 'plan', startedAt: 5 }] });
  assert.equal(m.denominator, 15);
  assert.equal(m.lit, 0);
  assert.equal(m.say.code, 'global');
  assert.deepEqual(plain(m.say.job), { key: 'global', startedAt: 5 });
  assert.equal(states(m), 'run,off,off,off,off,off');
  for (const id of order) assert.equal(lights(m, id), 'off,off,off');
});

test('progress: card planning counts blinking lights and lit lights the same way in the row and on the cards', () => {
  const order = ids(32);
  const stages = Object.fromEntries(order.slice(0, 14).map(id => [id, 'planned']));
  const live = order.slice(14, 20).map((id, i) => ({ nodeId: id, step: 'plan', startedAt: i }));
  const m = model(run(order, { globalPlanned: true }), stages, { live });
  const plan = cell(m, 'plan');
  assert.deepEqual([plan.state, plan.running, plan.done, plan.total], ['run', 6, 14, 32]);
  assert.equal(m.cards.filter(c => c.plan.state === 'run').length, plan.running);
  assert.equal(m.say.code, 'plan');
  assert.equal(m.say.act, false);
  assert.deepEqual(plain(m.segments), { plan: 15, write: 0, proof: 0 });
  assert.equal(m.lit, 15);
});

test('progress: the chief editor is a book-level job with a clock; it is lit for a book under the minimum or once past planning', () => {
  const order = ids(5);
  const stages = Object.fromEntries(order.map(id => [id, 'planned']));
  const m = model(run(order, { globalPlanned: true }), stages, { live: [{ nodeId: machine.PLAN_EDIT_BUSY, step: 'plan', startedAt: 9 }] });
  assert.equal(m.say.code, 'chief');
  assert.deepEqual(plain(m.say.job), { key: 'chief', startedAt: 9 });
  assert.equal(m.jobs.chief.lit, false);
  assert.equal(m.lit, 6, 'five plans and the global plan');
  assert.equal(model(run(ids(2), { globalPlanned: true }), {}).jobs.chief.lit, true, 'two cards: no chief editor pass');
  assert.equal(model(run(order, { globalPlanned: true, phase: 'writing' }), stages).jobs.chief.lit, true);
});

test('progress: the plan review waits for the owner; reload (no drive) keeps the gate', () => {
  const order = ids(4);
  const stages = Object.fromEntries(order.map(id => [id, 'planned']));
  const data = run(order, { globalPlanned: true, planEdited: true, phase: 'gate1' });
  for (const active of [true, false]) {
    const m = model(data, stages, { active });
    assert.equal(states(m), 'on,wait,off,off,off,off');
    assert.equal(m.say.code, 'confirm');
    assert.equal(m.say.act, true);
  }
});

test('progress: the trial runs its two cards; the write and proof cells stay off until writing', () => {
  const order = ids(6);
  const stages = Object.fromEntries(order.map(id => [id, 'planned']));
  stages.c0 = 'written';
  const data = machine.startTrial(run(order, { globalPlanned: true, planEdited: true, phase: 'gate1' }), NOW);
  const m = model(data, stages, { live: [{ nodeId: 'c0', step: 'proof', startedAt: 1 }, { nodeId: 'c1', step: 'images', startedAt: 2 }] });
  assert.equal(states(m), 'on,on,run,off,off,off');
  const trial = cell(m, 'trial');
  assert.deepEqual([trial.running, trial.done, trial.total], [2, 0, 2]);
  assert.equal(lights(m, 'c0'), 'on,on,run');
  assert.equal(lights(m, 'c1'), 'on,run,off');
  assert.equal(m.say.code, 'trial');
});

test('progress: the trial review waits; a checked trial card is proof-lit only once its AI proofread is done', () => {
  const order = ids(6);
  const stages = Object.fromEntries(order.map(id => [id, 'planned']));
  stages.c0 = 'checked';
  stages.c1 = 'checked';
  const data = { ...machine.startTrial(run(order, { globalPlanned: true, planEdited: true, phase: 'gate1' }), NOW), phase: 'gate1' };
  data.aiProof = { c0: { key: '0:x', attempts: 1, round: 0, step: 'proof', done: true, checked: 1 } };
  for (const active of [true, false]) {
    const m = model(data, stages, { active });
    assert.equal(states(m), 'on,on,on,wait,off,off');
    assert.equal(m.say.code, 'review');
    assert.equal(lights(m, 'c0'), 'on,on,on');
  }
  const planning = { ...data, phase: 'planning' };
  assert.equal(lights(model(planning, stages), 'c1'), 'on,on,off', 'AI proofread still due in the trial');
});

test('progress: no trial skips the trial cells; write and proof run together with counts equal to the card lights', () => {
  const order = ids(7);
  const stages = Object.fromEntries(order.map(id => [id, 'planned']));
  const data = machine.confirmGate1(run(order, { globalPlanned: true, planEdited: true, phase: 'gate1' }), NOW);
  const live = [
    ...order.slice(0, 4).map((id, i) => ({ nodeId: id, step: 'write', startedAt: i })),
    ...order.slice(4, 7).map((id, i) => ({ nodeId: id, step: 'proof', startedAt: i }))
  ];
  for (const id of order.slice(4)) stages[id] = 'written';
  const m = model(data, stages, { live });
  assert.equal(states(m), 'on,on,skip,skip,run,run');
  const write = cell(m, 'write');
  const proof = cell(m, 'proof');
  assert.equal(write.running, m.cards.filter(c => c.write.state === 'run').length);
  assert.equal(proof.running, m.cards.filter(c => c.proof.state === 'run').length);
  assert.deepEqual([write.running, write.done, proof.running, proof.done], [4, 3, 3, 0]);
  assert.equal(m.say.code, 'write');
});

test('progress: needs-review lights the failing step orange; book proof counts in the proof segment; done with warns asks the owner', () => {
  const order = ids(3);
  const stages = { c0: 'checked', c1: 'needs-review', c2: 'needs-review' };
  const issues = { c1: 'write failed: timeout', c2: 'unmet: C1' };
  const data = { ...run(order, { globalPlanned: true, planEdited: true }), phase: 'done', bookProof: { key: 'b', attempts: 1, round: 0, step: 'proof', done: true, checked: 1 } };
  delete data.trial;
  const m = bookProgress({ data, stageOf: id => stages[id], issueOf: id => issues[id], active: false });
  assert.equal(lights(m, 'c1'), 'on,warn,off');
  assert.equal(lights(m, 'c2'), 'on,on,warn');
  assert.equal(lights(m, 'c0'), 'on,on,on');
  assert.deepEqual(plain(m.segments), { plan: 5, write: 2, proof: 2 });
  assert.equal(m.lit, 9);
  assert.equal(m.denominator, 12);
  assert.equal(m.say.code, 'done_review');
  assert.equal(cell(m, 'proof').state, 'warn');
  assert.equal(failedStepOf('plan failed: x'), 'plan');
  assert.equal(failedStepOf(undefined), 'proof');
});

test('progress: the whole-book proofread is a job with a clock; ETA passes only when the runner has one', () => {
  const order = ids(3);
  const stages = Object.fromEntries(order.map(id => [id, 'checked']));
  const data = { ...run(order, { globalPlanned: true, planEdited: true, phase: 'writing' }) };
  delete data.trial;
  const m = model(data, stages, { live: [{ nodeId: machine.BOOK_PROOF_BUSY, step: 'proof', startedAt: 3 }], etaSeconds: 120 });
  assert.equal(m.say.code, 'book_proof');
  assert.deepEqual(plain(m.say.job), { key: 'bookProof', startedAt: 3 });
  assert.equal(cell(m, 'proof').state, 'run');
  assert.equal(m.etaSeconds, 120);
  assert.equal(model(data, stages).etaSeconds, undefined);
  assert.equal(model(data, stages, { active: false }).say.code, 'stopped');
});

test('progress (live 12-04): a finished book with a 2-card trial counts the trial 2/2 even when a trial card needs a look later or is written again', () => {
  const order = ids(6);
  const stages = Object.fromEntries(order.map(id => [id, 'checked']));
  stages.c1 = 'needs-review';
  const issues = { c1: 'unmet: C1' };
  const bookProof = { key: 'b', attempts: 1, round: 0, step: 'proof', done: true, checked: 1 };
  const data = { ...run(order, { globalPlanned: true, planEdited: true }), phase: 'done', bookProof };
  const m = bookProgress({ data, stageOf: id => stages[id], issueOf: id => issues[id], active: false });
  const trial = cell(m, 'trial');
  assert.deepEqual([trial.state, trial.running, trial.done, trial.warn, trial.total], ['on', 0, 2, 0, 2]);
  assert.equal(cell(m, 'proof').warn, 1, 'the card still asks for a look in the proofread cell');
  const writing = { ...data, phase: 'writing' };
  delete writing.bookProof;
  stages.c1 = undefined;
  const rewrite = model(writing, stages, { live: [{ nodeId: 'c1', step: 'write', startedAt: 1 }] });
  assert.deepEqual([cell(rewrite, 'trial').running, cell(rewrite, 'trial').done], [0, 2], 'a trial card written again belongs to the writing cell');
});

test('progress CSS (live 12-04): a passed gate (確認方向, 看試寫) lights like a done step; orange only while it waits or warns', () => {
  const css = require('node:fs').readFileSync(require('node:path').join(__dirname, '..', 'styles.css'), 'utf8');
  const gate = /\.vam-book-stage\.is-confirm, \.vam-book-stage\.is-review \{ --vam-book-light: ([^;]+); \}/.exec(css);
  assert.ok(gate, 'the gate cells set their light colour');
  assert.doesNotMatch(gate[1], /orange/, 'a passed gate is not orange');
  assert.match(css, /\.vam-book-stage\[data-state="wait"\] \.vam-book-stage-dot, \.vam-book-stage\[data-state="warn"\] \.vam-book-stage-dot[^{]*\{ background: var\(--color-orange\)/);
  assert.match(css, /\.vam-book-stage\[data-state="on"\] \.vam-book-stage-dot[^{]*\{ background: var\(--vam-book-light\)/);
});
