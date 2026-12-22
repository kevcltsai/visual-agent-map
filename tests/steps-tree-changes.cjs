// Tree kinds P5: what changed and what is affected (from `aligned-to`), and the order of the families of a whole-tree proofread.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { load } = require('./support.cjs');
const tc = load('experiences/visual-map/tree-changes.ts');

const plain = value => JSON.parse(JSON.stringify(value));
const sorted = set => [...set].sort();
// R <- [A, B]; A <- [a1, a2]; K (another tree) supports A.
const make = () => {
  const cards = [
    { id: 'R', parentId: null, basisIds: ['A', 'B'], researched: true, summary: 'Root', detail: 'Total 48萬.' },
    { id: 'A', parentId: 'R', basisIds: ['a1', 'a2', 'K'], researched: true, summary: 'A', detail: 'Cost 12萬 and 36萬.' },
    { id: 'B', parentId: 'R', basisIds: [], researched: true, summary: 'B', detail: 'Staff.' },
    { id: 'a1', parentId: 'A', basisIds: [], researched: true, summary: 'a1', detail: 'Rent 12萬.' },
    { id: 'a2', parentId: 'A', basisIds: [], researched: true, summary: 'a2', detail: 'Staff 36萬.' },
    { id: 'K', parentId: null, basisIds: [], researched: true, summary: 'K', detail: 'Seats 55.' }
  ];
  return cards;
};
const aligned = cards => {
  const byId = new Map(cards.map(card => [card.id, card]));
  return cards.map(card => ({ ...card, alignedTo: tc.currentAlignment(card, byId) }));
};
const edit = (cards, id, patch) => cards.map(card => (card.id === id ? { ...card, ...patch } : card));

test('alignment: one entry per researched basis card, sorted; a picture, a diagram or a new layout does not change it', () => {
  const [one] = tc.alignmentOf([{ id: 'x', summary: 'S', detail: 'Rent 12萬.' }]);
  assert.match(one, /^x:[0-9a-f]{14}$/);
  const a = tc.alignmentOf([{ id: 'b', summary: 'S', detail: 'Rent 12萬.' }, { id: 'a', summary: 'S', detail: 'T' }]);
  assert.deepEqual(a.map(item => item.split(':')[0]), ['a', 'b']);
  const base = tc.alignmentOf([{ id: 'x', summary: 'S', detail: 'Rent 12萬.' }]);
  assert.deepEqual(tc.alignmentOf([{ id: 'x', summary: 'S', detail: 'Rent 12萬.\n\n![[a.png]]\n\n```mermaid\ngraph TD;A-->B\n```' }]), base);
  assert.notDeepEqual(tc.alignmentOf([{ id: 'x', summary: 'S', detail: 'Rent 13萬.' }]), base);
  const cards = make();
  const byId = new Map(cards.map(card => [card.id, card]));
  assert.deepEqual(tc.currentAlignment(cards[1], byId).map(item => item.split(':')[0]), ['K', 'a1', 'a2']);
  byId.set('a2', { ...byId.get('a2'), researched: false });
  assert.deepEqual(tc.currentAlignment(cards[1], byId).map(item => item.split(':')[0]), ['K', 'a1'], 'a card that is not researched is not a basis yet');
});

test('nothing is marked right after the cards were aligned, and a card with no aligned-to is not judged', () => {
  const cards = aligned(make());
  assert.deepEqual(sorted(tc.changedCards(cards)), []);
  assert.deepEqual(sorted(tc.affectedCards(cards)), []);
  const old = make();
  assert.deepEqual(sorted(tc.changedCards(old)), []);
  assert.deepEqual(sorted(tc.affectedCards(old)), []);
});

test('an edited leaf is changed; the cards above it, along the tree and the relation lines, are affected; a side branch is not', () => {
  const cards = edit(aligned(make()), 'a1', { detail: 'Rent 13萬.' });
  assert.deepEqual(sorted(tc.changedCards(cards)), ['a1']);
  assert.deepEqual(sorted(tc.affectedCards(cards)), ['A', 'R']);
  const across = edit(aligned(make()), 'K', { detail: 'Seats 60.' });
  assert.deepEqual(sorted(tc.changedCards(across)), ['K']);
  assert.deepEqual(sorted(tc.affectedCards(across)), ['A', 'R'], 'across the trees');
});

test('points added under a summary are no change of the card; a later edit of a point is, once the cards were aligned with them', () => {
  const card = (id, parentId, basis) => ({ id, parentId, basisIds: basis, researched: true, summary: 'S', detail: 'D' });
  const full = cards => cards.map(item => ({ ...item, alignedTo: tc.fullAlignment(cards, item.id) }));
  const before = full([card('top', null, ['kid']), card('kid', 'top', [])]);
  const read = cards => tc.treeCardsOf(cards, [], new Map(cards.map(item => [item.id, item])));
  const points = text => read(edit(edit(before, 'kid', { summary: text }), 'top', { summary: text }));
  const summary = 'S\n\n- a\n- b\n- 12k';
  assert.equal(tc.changeWhys(points(summary)).size, 0);
  assert.deepEqual(sorted(tc.changedCards(edit(points(summary), 'kid', { detail: 'D2' }))), ['kid']);
  const again = full(points(summary));
  assert.equal(tc.changeWhys(again).size, 0);
  assert.deepEqual(sorted(tc.changedCards(edit(again, 'kid', { summary: summary.replace('12k', '13k') }))), ['kid']);
});

test('a card that is both changed and affected is only changed', () => {
  const cards = edit(edit(aligned(make()), 'a1', { detail: 'Rent 13萬.' }), 'A', { detail: 'Cost 13萬 and 36萬.' });
  assert.deepEqual(sorted(tc.changedCards(cards)), ['A', 'a1']);
  assert.deepEqual(sorted(tc.affectedCards(cards)), ['R']);
});

test('added, removed, undone and picture-only edits', () => {
  const base = aligned(make());
  const added = [...edit(base, 'A', { basisIds: ['a1', 'a2', 'K', 'a3'] }), { id: 'a3', parentId: 'A', basisIds: [], researched: true, summary: 'a3', detail: 'New.' }];
  assert.deepEqual(sorted(tc.changedCards(added)), ['a3']);
  assert.deepEqual(sorted(tc.affectedCards(added)), ['A', 'R']);
  const notResearched = added.map(card => (card.id === 'a3' ? { ...card, researched: false } : card));
  assert.deepEqual(sorted(tc.affectedCards(notResearched)), [], 'a card that is not researched is no basis');
  const removed = edit(base, 'A', { basisIds: ['a1', 'K'] }).filter(card => card.id !== 'a2');
  assert.deepEqual(sorted(tc.changedCards(removed)), []);
  assert.deepEqual(sorted(tc.affectedCards(removed)), ['A', 'R']);
  const undone = edit(edit(base, 'a1', { detail: 'Rent 13萬.' }), 'a1', { detail: 'Rent 12萬.' });
  assert.deepEqual(sorted(tc.affectedCards(undone)).concat(sorted(tc.changedCards(undone))), []);
  const picture = edit(base, 'a1', { detail: 'Rent 12萬.\n\n![[chart.png]]' });
  assert.deepEqual(sorted(tc.affectedCards(picture)).concat(sorted(tc.changedCards(picture))), []);
  const unresearchedRoot = edit(edit(base, 'a1', { detail: 'Rent 13萬.' }), 'A', { researched: false });
  assert.ok(!tc.affectedCards(unresearchedRoot).has('A'), 'a card that is not researched is never affected');
  assert.deepEqual(sorted(tc.changedCards(unresearchedRoot)), [], 'nobody researched is waiting for a1');
});

const writable = family => family.members.filter(member => !member.readonly).map(member => member.id);
const flat = waves => plain(waves.flat().map(family => family.head));
const noShared = waves => waves.forEach(wave => {
  const seen = new Set();
  for (const family of wave) for (const id of writable(family)) { assert.ok(!seen.has(id), `${id} is written by two families of one wave`); seen.add(id); }
});

test('families: a card with a basis and its basis cards; the basis first, a relation source is read only, no two of a wave write one card', () => {
  const waves = tc.families(make());
  assert.deepEqual(plain(waves.map(wave => wave.map(family => family.head))), [['A'], ['R']]);
  const a = waves[0][0];
  assert.deepEqual(plain(a.members), [{ id: 'A', readonly: false }, { id: 'a1', readonly: false }, { id: 'a2', readonly: false }, { id: 'K', readonly: true }]);
  noShared(waves);
  // another tree whose root has a basis too: it comes before the family that reads it
  const deep = [...edit(make(), 'K', { basisIds: ['k1'] }), { id: 'k1', parentId: 'K', basisIds: [], researched: true, summary: 'k', detail: 'x' }];
  assert.deepEqual(plain(tc.families(deep).map(wave => wave.map(family => family.head).sort())), [['K'], ['A'], ['R']]);
  // only the chosen heads, a basis outside the choice is no reason to wait
  assert.deepEqual(plain(tc.families(deep, new Set(['A', 'R'])).map(wave => wave.map(family => family.head))), [['A'], ['R']]);
  assert.deepEqual(plain(tc.families(deep, new Set(['A'])).map(wave => wave.map(family => family.head))), [['A']]);
  assert.deepEqual(plain(tc.families([])), []);
  const bare = make().map(card => (['a1', 'a2', 'K'].includes(card.id) ? { ...card, researched: false } : card));
  assert.deepEqual(plain(tc.families(bare)).map(wave => wave.map(family => family.head)), [['R']], 'a head with no researched basis has no family');
});

test('families: a cycle does not stop, every family comes out once, and a wave never writes one card twice', () => {
  const cycle = [
    { id: 'X', parentId: 'Y', basisIds: ['x1', 'Y'], researched: true, summary: '', detail: 'X' },
    { id: 'Y', parentId: null, basisIds: ['X'], researched: true, summary: '', detail: 'Y' },
    { id: 'x1', parentId: 'X', basisIds: [], researched: true, summary: '', detail: 'x1' }
  ];
  const waves = tc.families(cycle);
  assert.deepEqual(flat(waves).sort(), ['X', 'Y']);
  noShared(waves);
  assert.equal(waves.length, 2, 'the two heads write X, so they are not one wave');
  const loop = [
    { id: 'P', parentId: null, basisIds: ['Q'], researched: true, summary: '', detail: 'P' },
    { id: 'Q', parentId: null, basisIds: ['P'], researched: true, summary: '', detail: 'Q' }
  ];
  assert.deepEqual(flat(tc.families(loop)).sort(), ['P', 'Q']);
  assert.deepEqual(flat(tc.families(loop))[0], 'P', 'the first family goes on');
  assert.equal(tc.families(loop).length >= 1, true);
});

test('R2 M2: a parent whose children are all gone, moved away or no longer researched is not behind (no mark that cannot go away)', () => {
  const cards = aligned(make());
  const base = cards.filter(card => !['a1', 'a2', 'K'].includes(card.id));
  const gone = base.map(card => (card.id === 'A' ? { ...card, basisIds: [] } : card));
  assert.deepEqual(sorted(tc.affectedCards(gone)), [], 'the children were deleted or moved away');
  assert.deepEqual(sorted(tc.changedCards(gone)), []);
  const unresearched = cards.map(card => (['a1', 'a2', 'K'].includes(card.id) ? { ...card, researched: false } : card));
  assert.deepEqual(sorted(tc.affectedCards(unresearched)), [], 'the children are no longer researched');
});

test('why: a changed card names the cards that have not seen it; an affected card names what is below it and whether it can catch up', () => {
  const base = aligned(make());
  const cards = edit(base, 'a1', { detail: 'Rent 13萬.' });
  const why = tc.changeWhys(cards);
  assert.deepEqual(plain(why.get('a1')), { kind: 'changed', own: false, unseenBy: ['A'], below: [], viaChanged: false });
  assert.deepEqual(plain(why.get('A')), { kind: 'affected', own: false, unseenBy: [], below: ['a1'], viaChanged: true });
  assert.deepEqual(plain(why.get('R')), { kind: 'affected', own: false, unseenBy: [], below: ['A'], viaChanged: false });
  assert.equal(why.has('B'), false, 'a card nothing changed under has no reason');
  assert.deepEqual(sorted(new Set(why.keys())), sorted(new Set([...tc.changedCards(cards), ...tc.affectedCards(cards)])));
  const own = tc.changeWhys(edit(edit(base, 'R', { alignedTo: tc.fullAlignment(base, 'R') }), 'R', { detail: 'Total 50萬.' }));
  assert.deepEqual(plain(own.get('R')), { kind: 'changed', own: true, unseenBy: [], below: [], viaChanged: false });
});

test('the hash of a note text is made once, and again for any other text', () => {
  const { hashOf } = load('experiences/visual-map/tree-changes.ts');
  const first = hashOf({ summary: 'S', detail: 'Detail 1' });
  assert.equal(hashOf({ summary: 'S', detail: 'Detail 1' }), first);
  assert.notEqual(hashOf({ summary: 'T', detail: 'Detail 1' }), first, 'the same detail under another summary');
  assert.notEqual(hashOf({ summary: 'S', detail: 'Detail 2' }), first);
  assert.equal(hashOf({ summary: 'S', detail: 'Detail 1' }), first);
  const long = `${'長的內容 with words. '.repeat(20_000)}`;
  const ms = run => { const from = performance.now(); run(); return performance.now() - from; };
  const once = Math.min(...[1, 2, 3].map(i => ms(() => hashOf({ summary: String(i), detail: long + i }))));
  const again = Math.min(...[1, 2, 3].map(i => ms(() => hashOf({ summary: String(i), detail: long + i }))));
  assert.ok(again < once / 5, `${again} of ${once} ms`);
});

test("answering or skipping a card's question marks no card built on it; another change of its text still does", () => {
  const { settleQuestion } = load('core/open-questions.ts');
  const detail = 'Rent 12萬.\n\n### 待確認問題\n- [ ] 要你回答：預算上限是多少？\n- 可以接著研究：南部？';
  const cards = aligned(edit(make(), 'a1', { detail }));
  for (const answer of [null, '30 萬']) {
    const settled = edit(cards, 'a1', { detail: settleQuestion(detail, '預算上限是多少？', answer) });
    assert.deepEqual(sorted(tc.changedCards(settled)), []);
    assert.deepEqual(sorted(tc.affectedCards(settled)), []);
  }
  const other = edit(cards, 'a1', { detail: settleQuestion(detail, '預算上限是多少？', '30 萬').replace('12萬', '13萬') });
  assert.deepEqual(sorted(tc.changedCards(other)), ['a1']);
});
