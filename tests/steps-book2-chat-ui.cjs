// Picture-book engine v2, C5: the planning chat's plan edits as diff cards and the apply through BookRun.editPlan. Unit level.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { load } = require('./support-replay.cjs');

const chat = load('experiences/visual-map/book-ui-chat.ts');
const plain = v => JSON.parse(JSON.stringify(v));

const BIBLE = {
  v: 1, title: 'B', reader: '讀者甲', goal: '目標乙', architecture: 'narrative', through: '主軸丙', threads: [],
  voice: { sample: '', rules: [] }, style: { years: '', numerals: '', quotes: '' }, terms: [], factSummaries: {},
  chapters: [
    { id: 'a', title: '第一章', role: 'body', thesis: '論點一。第二句。', covers: ['甲', '乙'], overview: false, examples: [], bridge: '接下一章' },
    { id: 'b', title: '第二章', role: 'body', thesis: '論點二', covers: [], overview: false, examples: [] }
  ]
};
const NODES = [
  { id: 'r', parentId: null, title: '書' },
  { id: 'a', parentId: 'r', title: '第一章' },
  { id: 'b', parentId: 'r', title: '第二章' }
];
const base = (locked = []) => chat.bibleBaseline({ bible: BIBLE }, { rootId: 'r', nodes: NODES, locked: new Set(locked) });

test('bibleBaseline needs a bible', () => {
  assert.equal(chat.bibleBaseline({}, { rootId: 'r', nodes: NODES, locked: new Set() }), undefined);
  assert.equal(base().bible, BIBLE);
});

test('chapter and book edits become field cards with only the fields that change', () => {
  const cards = plain(chat.bibleEditDiff([
    { kind: 'book', through: '新主軸', reader: '讀者甲' },
    { kind: 'chapter', chapterId: 'a', thesis: '論點一。新第二句。', covers: ['甲', '乙'], role: 'body', bridge: '新銜接' },
    { kind: 'chapter', chapterId: 'zzz', thesis: 'x' },
    { kind: 'chapter', chapterId: 'b', thesis: '論點二' }
  ], base()));
  assert.equal(cards.length, 2, 'unchanged and unknown chapters make no card');
  assert.equal(cards[0].title, 'Book plan', 'the labels follow the UI language (English here), not a fixed Chinese text');
  assert.equal(cards[0].place, 'first');
  assert.deepEqual(cards[0].fields.map(f => [f.label, f.before, f.after]), [['Through-line', '主軸丙', '新主軸']]);
  assert.equal(cards[1].title, '第一章');
  assert.deepEqual(cards[1].fields.map(f => f.label), ['Thesis', 'Bridge']);
  const thesis = cards[1].fields[0];
  assert.deepEqual(thesis.parts.map(p => p.kind), ['same', 'del', 'ins'], 'a kept first sentence is shown as kept');
});

test('no change at all gives no cards', () => {
  assert.equal(chat.bibleEditDiff([{ kind: 'book', goal: '目標乙' }], base()), undefined);
  assert.equal(chat.bibleEditDiff([], base()), undefined);
});

test('structure edits give one lines card last, with the cost; locked cards are refused', () => {
  const ops = [
    { id: 'o1', reason: 'r', kind: 'add', title: '新章', summary: 's', parent: 'r', ref: 'n1' },
    { id: 'o2', reason: 'r', kind: 'rename', card: 'b', title: '改名' },
    { id: 'o3', reason: 'r', kind: 'remove', card: 'a' }
  ];
  const cards = plain(chat.bibleEditDiff([
    { kind: 'structure', op: ops[0] }, { kind: 'chapter', chapterId: 'b', thesis: '新論點二' },
    { kind: 'structure', op: ops[1] }, { kind: 'structure', op: ops[2] }
  ], base(['a'])));
  assert.equal(cards.length, 2);
  assert.equal(cards[0].title, '第二章');
  const card = cards[1];
  assert.equal(card.place, 'last');
  assert.deepEqual(card.fields, []);
  assert.equal(card.lines.length, 3, 'two applied changes and the locked refusal');
  assert.match(card.lines[0].text, /新章/);
  assert.match(card.lines[2].text, /第一章/, 'the refusal names the locked card');
  assert.ok(card.note, 'the cost note is there when something applies');
});

test('structure refusal sentences by code', () => {
  assert.notEqual(chat.structureRefusal('locked', 'X'), chat.structureRefusal('cycle', 'X'));
  assert.match(chat.structureRefusal('has_children', 'X'), /X/);
});

test('applyBibleEdits tells each refusal in its sentence and passes success through', async () => {
  const say = [];
  const run = out => ({ editPlan: async () => out });
  assert.equal(await chat.applyBibleEdits(run({ ok: true, applied: 1, skipped: 0 }), [], m => say.push(m)), true);
  assert.deepEqual(say, []);
  assert.equal(await chat.applyBibleEdits(run({ ok: true, applied: 1, skipped: 1 }), [], m => say.push(m)), true);
  assert.equal(say.length, 1, 'a skipped edit is told');
  say.length = 0;
  const codes = {};
  for (const code of ['wrong_phase', 'busy', 'missing', 'weird']) {
    assert.equal(await chat.applyBibleEdits(run({ ok: false, code }), [], m => say.push(m)), false);
    codes[code] = say.pop();
  }
  assert.equal(new Set(Object.values(codes)).size >= 3, true, 'wrong_phase, busy and the rest read differently');
  assert.match(codes.wrong_phase, /寫|started|plan/i);
  const thrown = { editPlan: async () => { throw new Error('x'); } };
  assert.equal(await chat.applyBibleEdits(thrown, [], m => say.push(m)), false);
  assert.equal(say.length, 1);
});

const GATE = { runId: 'run-1', phaseStartedAt: 't0', phase: 'gate' };
const PLAN = { runId: 'run-1', phaseStartedAt: 't0', bible: BIBLE, rootId: 'r', nodes: NODES, locked: ['b'], unlocked: ['a'], busy: false };
const fakeRun = (data, out) => { const calls = []; return { calls, state: () => ({ data }), editPlan: async edits => { calls.push(edits); return out; } }; };
const label = n => `wrote ${n}`;

test('applyBookChat: a done outcome counts what the engine applied and notes a skipped edit', async () => {
  const run = fakeRun(GATE, { ok: true, applied: 2, skipped: 1 });
  const out = plain(await chat.applyBookChat(run, [{ kind: 'book', through: 'x' }], PLAN, label));
  assert.equal(out.status, 'done');
  assert.equal(out.label, 'wrote 2');
  assert.equal(typeof out.note, 'string');
  assert.equal(run.calls.length, 1);
  assert.equal(plain(await chat.applyBookChat(fakeRun(GATE, { ok: true, applied: 1, skipped: 0 }), [], PLAN, label)).note, undefined);
});

test('applyBookChat: another run, a changed phase start, no gate or no plan is skipped without calling the engine', async () => {
  for (const [name, data, plan] of [
    ['other run', { ...GATE, runId: 'run-2' }, PLAN],
    ['changed phase start', { ...GATE, phaseStartedAt: 't1' }, PLAN],
    ['not at the gate', { ...GATE, phase: 'write' }, PLAN],
    ['no run', undefined, PLAN],
    ['no plan in the baseline', GATE, undefined],
    ['busy plan', GATE, { ...PLAN, busy: true }]
  ]) {
    const run = fakeRun(data, { ok: true, applied: 1, skipped: 0 });
    const out = plain(await chat.applyBookChat(run, [], plan, label));
    assert.equal(out.status, 'skipped', name);
    assert.equal(run.calls.length, 0, name);
  }
});

test('applyBookChat: engine refusals (wrong_phase, busy), nothing applied and a throw each read as their own outcome', async () => {
  const wrong = plain(await chat.applyBookChat(fakeRun(GATE, { ok: false, code: 'wrong_phase' }), [], PLAN, label));
  const busy = plain(await chat.applyBookChat(fakeRun(GATE, { ok: false, code: 'busy' }), [], PLAN, label));
  assert.equal(wrong.status, 'skipped');
  assert.equal(busy.status, 'skipped');
  assert.notEqual(wrong.reason, busy.reason);
  assert.equal(plain(await chat.applyBookChat(fakeRun(GATE, { ok: true, applied: 0, skipped: 2 }), [], PLAN, label)).status, 'skipped');
  const thrown = { state: () => ({ data: GATE }), editPlan: async () => { throw new Error('x'); } };
  assert.equal(plain(await chat.applyBookChat(thrown, [], PLAN, label)).status, 'failed');
});

test('baselineOfContext: the context plan as a baseline; busy or no bible gives none', () => {
  const b = chat.baselineOfContext(PLAN);
  assert.equal(b.bible, BIBLE);
  assert.deepEqual([...b.locked], ['b']);
  assert.equal(chat.baselineOfContext({ ...PLAN, busy: true }), undefined);
  assert.equal(chat.baselineOfContext({ ...PLAN, bible: undefined }), undefined);
  assert.equal(chat.baselineOfContext(undefined), undefined);
});

test('bookPlanChatInput: only at the gate; busy sends no bible; a bible too long is tooLarge; the opening rides along', () => {
  const card = { title: '書', settings: { a: 1 } };
  const tree = { rootId: 'r', nodes: NODES, locked: ['b'] };
  const view = { data: GATE, bible: BIBLE, busy: false };
  const ok = plain(chat.bookPlanChatInput(view, card, tree, 'hi'));
  assert.equal(ok.runId, 'run-1');
  assert.equal(ok.opening, 'hi');
  assert.deepEqual(ok.bible, BIBLE);
  assert.deepEqual(ok.locked, ['b']);
  assert.equal(chat.bookPlanChatInput({ ...view, data: { ...GATE, phase: 'write' } }, card, tree), undefined);
  assert.equal(chat.bookPlanChatInput({ ...view, data: undefined }, card, tree), undefined);
  assert.equal(chat.bookPlanChatInput({ ...view, bible: undefined }, card, tree), undefined);
  const busy = plain(chat.bookPlanChatInput({ ...view, busy: true }, card, tree));
  assert.equal(busy.busy, true);
  assert.equal(busy.bible, undefined);
  const big = plain(chat.bookPlanChatInput({ ...view, bible: { ...BIBLE, through: 'x'.repeat(70000) } }, card, tree));
  assert.equal(big.tooLarge, true);
  assert.equal(big.bible, undefined);
});

test('structureEdits: items become one structure edit per engine op', () => {
  const edits = plain(chat.structureEdits([{ kind: 'rename', nodeId: 'b', title: '新名' }], chat.baselineOfContext(PLAN), 'z'));
  assert.ok(edits.length >= 1);
  assert.ok(edits.every(e => e.kind === 'structure' && e.op));
});
