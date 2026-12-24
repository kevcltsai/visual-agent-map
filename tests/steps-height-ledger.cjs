// The height ledger on its own: tables of heights in, answers out. No view, no DOM, no AI.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { load } = require('./support-replay.cjs');
const { HeightLedger } = load('experiences/visual-map/height-ledger.ts');

const table = heights => new Map(Object.entries(heights));
/** A ledger on an open map with these cards. `open` changes the map it is asked about. */
const ledgerOn = (ids = ['a', 'b']) => {
  const mapOf = (id, cards) => ({ id, nodes: cards.map(card => ({ id: card, collapsed: false })) });
  let map = mapOf('m', ids);
  return { ledger: new HeightLedger({ map: () => map }), open: (id, cards = ids) => { map = id ? mapOf(id, cards) : null; }, fold: (id, collapsed = true) => { map.nodes.find(node => node.id === id).collapsed = collapsed; } };
};

test('the heights of one map are never given for another; the first look of a map forgets the one before', () => {
  const { ledger, open } = ledgerOn();
  assert.equal(ledger.looked, false);
  assert.equal(ledger.look('m', table({ a: 100, b: 120 })), true, 'a first look');
  assert.equal(ledger.look('m', table({ a: 100, b: 130 })), false);
  assert.equal(ledger.seenHeight('b'), 130);
  open('other');
  assert.deepEqual([ledger.looked, ledger.seenHeight('b'), ledger.foldHeight('b')], [false, undefined, undefined]);
  assert.equal(ledger.look('other', table({ a: 90 })), true);
  assert.deepEqual([ledger.seenHeight('a'), ledger.foldHeight('b')], [90, undefined]);
  open(null);
  assert.equal(ledger.looked, false, 'no map is open');
});

test('a card keeps the height it had folded and the one it had open, also while it is folded away', () => {
  const { ledger, fold } = ledgerOn();
  ledger.look('m', table({ a: 80, b: 260 }));
  fold('a');
  ledger.look('m', table({ a: 104 }));
  assert.deepEqual([ledger.foldHeight('a', false), ledger.foldHeight('a', true), ledger.foldHeight('a')], [80, 104, 104]);
  assert.equal(ledger.foldHeight('b'), 260, 'b is not drawn: its last height stays');
  ledger.look('m', table({ a: 0 }));
  assert.equal(ledger.foldHeight('a'), 104, 'a card that is not laid out has no height to remember');
});

test('what a layout assumes holds for that layout only, also when it fails', () => {
  const { ledger } = ledgerOn();
  const during = [];
  const read = () => during.push([ledger.assumedHeight('a'), ledger.assumedHeight('b')]);
  ledger.assume(table({ a: 300, b: 310 }), () => { read(); ledger.pin('a', 90, read); ledger.pin('a', undefined, read); });
  assert.deepEqual(during, [[300, 310], [90, 310], [300, 310]], 'the card being folded comes before the texts of a tab');
  assert.throws(() => ledger.pin('a', 90, () => { throw new Error('layout'); }), /layout/);
  assert.throws(() => ledger.assume(table({ a: 300 }), () => { throw new Error('layout'); }), /layout/);
  assert.equal(ledger.assumedHeight('a'), undefined);
  assert.equal(ledger.assume(table({}), () => 7), 7);
});

test('a picture on its way at the first look is part of opening until the user lays the map out again', () => {
  const { ledger, open } = ledgerOn();
  assert.equal(ledger.recordOpened('a', 300), false, 'before the first look nothing is recorded');
  ledger.look('m', table({ a: 100 }));
  assert.equal(ledger.recordOpened('a', 300), true);
  assert.equal(ledger.seenHeight('a'), 300);
  ledger.layOutAgain();
  assert.equal(ledger.recordOpened('a', 400), false);
  assert.equal(ledger.seenHeight('a'), 300, 'then it is growth, still to be seen');
  open('other'); ledger.look('other', table({ a: 100 }));
  assert.equal(ledger.recordOpened('a', 200), true, 'another map begins anew');
});

test('in a zoom tier only cards seen before count as grown, after a new layout every card does', () => {
  const { ledger } = ledgerOn();
  ledger.look('m', table({ a: 119 }));
  assert.deepEqual([ledger.expects('a'), ledger.expects('b')], [true, false]);
  ledger.layOutAgain();
  assert.equal(ledger.expects('b'), true);
});

test('cards measured again alone leave the others as seen; going back keeps the growth for the next look', () => {
  const { ledger } = ledgerOn();
  ledger.look('m', table({ a: 100, b: 120 }));
  const before = ledger.last;
  ledger.lookAgain(table({ a: 260 }));
  assert.deepEqual([ledger.seenHeight('a'), ledger.seenHeight('b'), ledger.foldHeight('a')], [260, 120, 260]);
  assert.equal(before.get('a'), 100, 'the earlier look is not changed by it');
  ledger.goBackTo(before);
  assert.equal(ledger.seenHeight('a'), 100);
});
