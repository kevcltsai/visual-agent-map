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
