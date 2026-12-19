// Which proofread edits are accepted: the card family as read and the reply in, new texts and refusals out. No ports.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { load } = require('./support.cjs');
const { proofJudge } = load('core/steps/tree-proof/judge.ts');

const plain = value => JSON.parse(JSON.stringify(value));
const edit = (id, old, next, calc = [], answerChanged = false) => ({ id, old, new: next, why: `why ${id}`, calc, answerChanged });

/** `rows`: [id, parentId, detail, read extra]; the family is all of them, the first one the head. */
function family(rows, { changedBefore = [], quote = true } = {}) {
  const map = rows.map(([id, parentId, detail]) => ({ id, parentId, title: id, kind: 'question', researched: true, summary: id, detail }));
  const reads = new Map(rows.map(([id, , detail, extra = {}]) => [id, { summary: id, detail, locked: false, ...extra }]));
  const now = new Map(map.map(card => [card.id, { summary: card.summary, detail: card.detail }]));
  const judged = proofJudge(map, new Set(changedBefore)).family(
    rows.map(([id]) => ({ id, readonly: false })),
    reads,
    { now, changed: new Set(changedBefore), written: () => false, quote }
  );
  return { judged, now, verdicts: (edits, found = []) => judged.verdicts(rows[0][0], edits, found) };
}

const rows = [
  ['R', null, 'Cost is 30萬, so the shop earns a profit.'],
  ['C', 'R', 'Cost is 30萬 a month.'],
  ['a', 'C', 'Rent is 12萬 a month.'],
  ['b', 'C', 'Staff cost is 36萬 a month.']
];

test('the cards are judged lower first, the head last; an accepted edit comes back as the new text', () => {
  const f = family(rows);
  const verdicts = f.verdicts([
    edit('R', 'Cost is 30萬, so the shop earns a profit.', 'Cost is 48萬, so the shop makes a loss.', ['12萬+36萬=48萬'], true),
    edit('C', 'Cost is 30萬 a month.', 'Cost is 48萬 a month.', ['12萬+36萬=48萬'])
  ]);
  assert.deepEqual(plain(verdicts.order), ['C', 'R']);
  const card = verdicts.card('C', f.now);
  assert.deepEqual(plain(card.write.read), { summary: 'C', detail: 'Cost is 30萬 a month.' });
  assert.deepEqual(plain(card.write.next), { summary: 'C', detail: 'Cost is 48萬 a month.' });
  assert.deepEqual(plain(card.write.changes), [{ before: 'Cost is 30萬 a month.', after: 'Cost is 48萬 a month.', why: 'why C' }]);
  assert.deepEqual([plain(card.refused), card.unaligned, card.outdated, card.write.answerChanged], [[], false, false, false]);
  f.now.set('C', card.write.next);
  assert.equal(verdicts.card('R', f.now).write.answerChanged, true, 'the answer of a question tree');
});

test('a locked card is outdated, a wrong calculation is refused and leaves the head unaligned', () => {
  const f = family([rows[0], [...rows[1], { locked: true }], rows[2], rows[3]]);
  const verdicts = f.verdicts([
    edit('C', 'Cost is 30萬 a month.', 'Cost is 48萬 a month.'),
    edit('a', 'Rent is 12萬 a month.', 'Rent is 14萬 a month.'),
    edit('b', 'Staff cost is 36萬 a month.', 'Staff cost is 50萬 a month.', ['36萬+12萬=50萬'])
  ]);
  const of = id => {
    const { refused, outdated, unaligned, write } = verdicts.card(id, f.now);
    return [plain(refused), outdated, unaligned, !!write];
  };
  assert.deepEqual(of('C'), [['locked'], true, false, false]);
  assert.deepEqual(of('b'), [['calc'], false, true, false]);
});

test('the number the user put in a summary stays, and is named when the Detail did not follow', () => {
  const f = family(
    [rows[0], ['C', 'R', 'Cost is 30萬 a month.', { summary: 'Cost is 50萬.', summaryBy: 'user' }]],
    { changedBefore: ['C'] }
  );
  const verdicts = f.verdicts([edit('C', 'Cost is 50萬.', 'Cost is 30萬.')]);
  const card = verdicts.card('C', f.now);
  assert.deepEqual([plain(card.refused), card.unaligned, card.write], [['own'], true, undefined]);
  f.now.set('C', { summary: 'Cost is 50萬.', detail: 'Cost is 30萬 a month.' });
  assert.deepEqual(plain(verdicts.ownStayed(f.now)), ['C']);
});

test('the call reads the cards the family cites, unless quoting is off', () => {
  const map = [
    ['R', null, 'Cost is 30萬, see [[X]].'],
    ['C', 'R', 'Cost is 30萬 a month.'],
    ['X', null, 'X is 5萬.']
  ].map(([id, parentId, detail]) => ({ id, parentId, title: id, kind: 'question', researched: true, summary: id, detail }));
  const asked = quote => {
    const reads = new Map(map.slice(0, 2).map(card => [card.id, { summary: card.summary, detail: card.detail, locked: false }]));
    const judged = proofJudge(map, new Set()).family([{ id: 'R', readonly: false }, { id: 'C', readonly: false }], reads, {
      now: new Map(map.map(card => [card.id, card])), changed: new Set(), written: () => false, quote
    });
    return [judged.quotes, plain(judged.asked.map(card => [card.id, card.readonly]))];
  };
  assert.deepEqual(asked(true), [true, [['R', false], ['C', false], ['X', true]]]);
  assert.deepEqual(asked(false), [false, [['R', false], ['C', false]]]);
});

test('each card is judged against the text the others really have: a card that could not be written does not count', () => {
  // R copies the number of C. C changes to 48萬; R follows with the same number only while C's edit can still go in or did.
  const f = family([
    ['R', null, 'Cost is 3000 (see [[C]]).'],
    ['C', 'R', 'Cost is 3000 a month.'],
    ['a', 'R', 'Rent is 4800 a month.']
  ]);
  const verdicts = f.verdicts([
    edit('C', 'Cost is 3000 a month.', 'Cost is 4800 a month.'),
    edit('R', 'Cost is 3000 (see [[C]]).', 'Cost is 4800 (see [[C]]).')
  ]);
  const written = verdicts.card('C', f.now).write.next;
  assert.deepEqual(plain(verdicts.card('R', new Map(f.now).set('C', written)).refused), []);
  assert.deepEqual(plain(verdicts.card('R', f.now).refused), ['cited'], 'C was not written: R would differ from the card it cites');
});

test('the numbers of the other cards are worked out once for a card, not again for each of its edits', () => {
  const count = edits => {
    let reads = 0;
    const map = ['R', 'C', 'a'].map((id, at) => ({ id, parentId: at ? 'R' : null, title: id, kind: 'question', researched: true, summary: id, detail: '' }));
    const line = at => `Cost ${at} is ${300 + at}萬.`;
    const family = new Map([
      ['R', { summary: 'R', detail: Array.from({ length: 10 }, (_, at) => line(at)).join('\n'), locked: false }],
      ...['C', 'a'].map(id => [id, { summary: id, get detail() { reads++; return 'Rent is 500萬, see [[R]].'; }, locked: false }])
    ]);
    const now = new Map(map.map(card => [card.id, { summary: card.summary, detail: card.detail }]));
    const verdicts = proofJudge(map, new Set())
      .family(map.map(({ id }) => ({ id, readonly: false })), family, { now, changed: new Set(), written: () => false, quote: false })
      .verdicts('R', Array.from({ length: edits }, (_, at) => edit('R', line(at), `Cost ${at} is 500萬.`)), []);
    reads = 0;
    assert.equal(verdicts.card('R', now).write.edits.length, edits);
    return reads;
  };
  // Each edit reads the two other cards once, as the evidence of its new text.
  assert.equal(count(10) - count(1), 9 * 2);
});
