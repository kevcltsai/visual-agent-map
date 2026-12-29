// Several writes of one run as one undo step. Each rule for "all of them, or none" is run on the same table: which write fails, whether
// putting back fails too, and what becomes of the step when a running picture book saves. Run by the unit part (tests/steps-*.cjs).
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { load, obsidian } = require('./support.cjs');
const { History, joinSteps, joinCardUndo } = load('map-history.ts');
const { ChatUndo } = load('experiences/visual-map/chat-undo.ts', { obsidian });

/** Three writes, each a file that says "new" (written) or "old" (undone). `fails` names calls that throw, such as "undo b". */
const three = (fails = [], onBookSave = ['keep', 'keep', 'keep']) => {
  const files = { a: 'new', b: 'new', c: 'new' }, calls = [];
  const go = (kind, name, value) => async scope => {
    calls.push(`${kind} ${name}`);
    if (fails.includes(`${kind} ${name}`)) throw new Error(`${kind} ${name} failed`);
    files[name] = value;
    calls.scope = scope;
  };
  const steps = Object.keys(files).map((name, at) => ({ name, onBookSave: onBookSave[at], undo: go('undo', name, 'old'), redo: go('redo', name, 'new') }));
  return { files, calls, steps };
};
const folded = steps => {
  const history = new History(), mark = history.mark();
  for (const step of steps) history.push(step);
  history.collapseSince(mark, 'run');
  return { step: history.undoEntry, history, logs: [] };
};
const reply = async steps => {
  const history = new History(), logs = [];
  const map = { nodes: [] };
  const chat = new ChatUndo({
    session: () => ({ path: 'Map.md', map, history }), chatTurn: () => ({}), closed: () => false, app: () => ({ vault: {} }),
    plugin: () => ({ repo: { readMap: async () => map }, logs: { appendLog: (_level, line) => logs.push(line) } })
  });
  // What the check of the files says is tested on its own (tests/suites/map-chat.cjs); here they never changed.
  chat.chatReplyFingerprint = async () => 'same';
  history.openGroup();
  await history.ownWrites(async () => { for (const step of steps) history.push(step); });
  await chat.closeReply({}, 'Map.md', new Set(), null, true, true);
  return { step: history.undoEntry, history, logs };
};
const alone = steps => {
  const history = new History(), step = joinSteps(steps, 'run');
  history.push(step);
  return { step, history, logs: [] };
};
const RULES = { 'the writes of one run': alone, 'steps folded into one': folded, 'an AI chat reply': reply };

for (const [rule, make] of Object.entries(RULES)) {
  test(`${rule}: undo goes newest first, redo oldest first`, async () => {
    const w = three(), { step } = await make(w.steps);
    await step.undo();
    assert.deepEqual(w.files, { a: 'old', b: 'old', c: 'old' });
    await step.redo();
    assert.deepEqual(w.files, { a: 'new', b: 'new', c: 'new' });
    assert.deepEqual([...w.calls], ['undo c', 'undo b', 'undo a', 'redo a', 'redo b', 'redo c']);
  });
  test(`${rule}: a write that fails half-way puts back those that went, and its error is told`, async () => {
    const undo = three(['undo a']), u = await make(undo.steps);
    await assert.rejects(u.step.undo(), /^Error: undo a failed$/);
    assert.deepEqual(undo.files, { a: 'new', b: 'new', c: 'new' });
    assert.deepEqual([...undo.calls], ['undo c', 'undo b', 'undo a', 'redo b', 'redo c']);
    const redo = three(['redo c']), r = await make(redo.steps);
    await r.step.undo(); redo.calls.length = 0;
    await assert.rejects(r.step.redo(), /^Error: redo c failed$/);
    assert.deepEqual(redo.files, { a: 'old', b: 'old', c: 'old' });
    assert.deepEqual([...redo.calls], ['redo a', 'redo b', 'redo c', 'undo b', 'undo a']);
  });
  test(`${rule}: one that cannot be put back does not keep the others from it, and the first error is told`, async () => {
    const undo = three(['undo a', 'redo b']), u = await make(undo.steps);
    await assert.rejects(u.step.undo(), /^Error: undo a failed$/);
    assert.deepEqual(undo.files, { a: 'new', b: 'old', c: 'new' }, 'only b stays undone');
    if (make === reply) assert.deepEqual([...u.logs], ['Map chat undo was not put back: redo b failed']);
    const fails = [], redo = three(fails), r = await make(redo.steps);
    await r.step.undo(); fails.push('redo c', 'undo b');
    await assert.rejects(r.step.redo(), /^Error: redo c failed$/);
    assert.deepEqual(redo.files, { a: 'old', b: 'new', c: 'old' }, 'only b stays redone');
    if (make === reply) assert.deepEqual([...r.logs], ['Map chat undo was not put back: undo b failed']);
  });
  test(`${rule}: it stays when a book saves only when each write does`, async () => {
    for (const [saves, stays] of [[['keep', 'keep', 'keep'], true], [['keep', undefined, 'keep'], false], [['keep', 'drop', 'keep'], false]]) {
      const { step, history } = await make(three([], saves).steps);
      assert.equal(step.onBookSave, stays ? 'keep' : undefined, `${saves}`);
      history.bookSaved();
      assert.equal(history.canUndo, stays, `${saves}`);
    }
  });
}

test('the writes of one run: the repository of the enclosing write reaches each of them, and a write added later belongs to the step', async () => {
  const w = three(), steps = w.steps.slice(0, 2), step = joinSteps(steps, 'run'), scope = {};
  assert.equal(step.label, 'run'); assert.equal(step.onBookSave, 'keep');
  steps.push({ ...w.steps[2], onBookSave: undefined });
  assert.equal(step.onBookSave, undefined, 'asked at the save, not when the step was made');
  await step.undo(scope);
  assert.deepEqual([...w.calls], ['undo c', 'undo b', 'undo a']);
  assert.equal(w.calls.scope, scope);
});

test('cards that may stay behind (joinCardUndo) are the other rule: one that fails is left as it is and named, the rest go', async () => {
  const w = three(['undo b']), step = joinCardUndo(w.steps, 'run');
  await step.undo();
  assert.deepEqual(w.files, { a: 'old', b: 'new', c: 'old' });
  assert.deepEqual([...step.skipped], ['b']);
  await step.redo();
  assert.deepEqual([...w.calls], ['undo c', 'undo b', 'undo a', 'redo a', 'redo c'], 'nothing is put back, and b is not redone');
  const none = three(['undo a', 'undo b', 'undo c']);
  await assert.rejects(joinCardUndo(none.steps, 'run').undo());
  assert.equal(joinCardUndo(three([], ['keep', undefined, 'keep']).steps, 'run').onBookSave, 'keep');
  assert.equal(joinCardUndo(three([], ['keep', 'drop', 'keep']).steps, 'run').onBookSave, 'drop');
});
