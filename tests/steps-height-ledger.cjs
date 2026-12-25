// The height ledger on its own: tables of heights in, answers out. No view, no DOM, no AI.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { load } = require('./support-replay.cjs');
const { HeightLedger } = load('experiences/visual-map/height-ledger.ts');

const { cardsOverlapAny } = load('map-layout.ts');
const GAP = 24;

const table = heights => new Map(Object.entries(heights));
/**
 * A ledger and the little world it asks about: one column of cards. `cards`: id -> [y, height, more]. `more` is what a drawn card can
 * also say (typing, pictured, waiting, bare: its height without the picture, long: a summary over the old limit).
 * Room is made as the map does it: what a grown card covers (or, for "usual", comes too close to) goes on to the usual space under it.
 */
const world = (cards = { a: [0, 100], b: [124, 100] }, { mapId = 'm', owner = {} } = {}) => {
  const w = { cards, asked: [], loaded: [], placing: false, dragging: false, selecting: false, step: null, texts: {}, work: {}, jobs: [] };
  const mapOf = (id, ids) => ({ id, nodes: ids.map(card => ({ id: card, parentId: null, collapsed: false, x: 0, get y() { return cards[card]?.[0] ?? 9999; }, set y(y) { cards[card][0] = y; } })) });
  w.map = mapOf(mapId, Object.keys(cards));
  const height = id => cards[id]?.[1] ?? 0;
  const room = how => (how === 'covered' ? 0 : GAP - 1);
  w.ledger = new HeightLedger({
    map: () => w.map,
    owner: () => owner,
    textOf: id => w.texts[id] ?? '',
    workOn: id => ({ writing: false, running: false, ...w.work[id] }),
    lastStep: () => w.step,
    selecting: () => w.selecting,
    placing: () => w.placing,
    dragging: () => w.dragging,
    inTheWay: (map, ids, how) => how === 'ring' ? !!w.ring : cardsOverlapAny(map.nodes, ids, height, () => 280, room(how)),
    placedUnder: (_map, id, bare, tall) => Object.values(cards).some(([y]) => Math.abs(y - cards[id][0] - bare - GAP) < 2 && y - cards[id][0] < tall),
    picturesOf: ids => new Map([...pictured()].filter(([id]) => ids.has(id))),
    loadPictures: ids => w.loaded.push(...ids),
    // The write waits until the test lets it run.
    enqueue: job => new Promise((resolve, reject) => w.jobs.push(() => job().then(resolve, reject))),
    makeRoom: async (ids, how, { waits, instead = [] }) => {
      w.asked.push({ ids: [...ids].sort(), room: how, waits, instead: instead.length });
      const places = () => ({ nodes: Object.entries(cards).map(([id, [y]]) => ({ id, x: 0, y })) });
      for (const move of [...instead].reverse()) for (const { id, y } of move.before.nodes) cards[id][0] = y;
      const before = places();
      const column = Object.values(cards).sort((one, two) => one[0] - two[0]);
      column.forEach((card, i) => { const above = column[i - 1]; if (above && card[0] < above[0] + above[1] + room(how)) card[0] = above[0] + above[1] + GAP; });
      return { before, after: places() };
    }
  });
  const pictured = () => new Map(Object.entries(cards).filter(([, card]) => card[2]?.pictured).map(([id, [, tall, more]]) => [id, { height: tall, bare: more.bare, waiting: !!more.waiting }]));
  w.look = (zoomed = false) => w.ledger.look({
    cards: new Map(Object.entries(cards).map(([id, [, tall, more]]) => [id, { height: tall, ...more }])), zoomed,
    long: () => new Set(Object.keys(cards).filter(id => cards[id][2]?.long)), pictured
  });
  w.pictured = pictured;
  /** Lets every waiting write run, and those that follow from it. */
  w.run = async () => { while (w.jobs.length) { await w.jobs.shift()(); await new Promise(resolve => setImmediate(resolve)); } };
  w.paint = async zoomed => { const load = w.look(zoomed); await w.run(); return load && [...load]; };
  w.ys = () => Object.values(cards).map(([y]) => y);
  w.open = (id, ids = Object.keys(cards)) => { w.map = id ? mapOf(id, ids) : null; };
  w.fold = (id, collapsed = true) => { w.map.nodes.find(node => node.id === id).collapsed = collapsed; };
  return w;
};

test('the heights of one map are never given for another; the first look of a map forgets the one before', () => {
  const w = world({ a: [0, 100], b: [500, 120] }), { ledger } = w;
  assert.equal(ledger.looked, false);
  w.look(); w.cards.b[1] = 130; w.look();
  assert.deepEqual([ledger.looked, ledger.seenHeight('b')], [true, 130]);
  w.open('other');
  assert.deepEqual([ledger.looked, ledger.seenHeight('b'), ledger.foldHeight('b')], [false, undefined, undefined]);
  delete w.cards.b; w.open('other', ['a']); w.look();
  assert.deepEqual([ledger.seenHeight('a'), ledger.foldHeight('b')], [100, undefined]);
  w.open(null);
  assert.equal(ledger.looked, false, 'no map is open');
});

test('a card keeps the height it had folded and the one it had open, also while it is folded away', () => {
  const w = world({ a: [0, 80], b: [500, 260] }), { ledger } = w;
  w.look();
  w.fold('a'); w.cards.a[1] = 104; delete w.cards.b; w.look();
  assert.deepEqual([ledger.foldHeight('a', false), ledger.foldHeight('a', true), ledger.foldHeight('a')], [80, 104, 104]);
  assert.equal(ledger.foldHeight('b'), 260, 'b is not drawn: its last height stays');
  w.cards.a[1] = 0; w.look();
  assert.equal(ledger.foldHeight('a'), 104, 'a card that is not laid out has no height to remember');
});

test('what a layout assumes holds for that layout only, also when it fails', () => {
  const { ledger } = world();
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
  const w = world({ a: [0, 100] }), { ledger } = w;
  assert.equal(ledger.recordOpened('a', 300), false, 'before the first look nothing is recorded');
  w.look();
  assert.equal(ledger.recordOpened('a', 300), true);
  assert.equal(ledger.seenHeight('a'), 300);
  ledger.layOutAgain();
  assert.equal(ledger.recordOpened('a', 400), false);
  assert.equal(ledger.seenHeight('a'), 300, 'then it is growth, still to be seen');
  w.open('other'); w.look();
  assert.equal(ledger.recordOpened('a', 200), true, 'another map begins anew');
});

test('opening moves nothing that already stood that way; then: no cover, no move; too close, a push; covered, a push', async () => {
  const w = world({ a: [0, 150], b: [124, 100] });
  await w.paint();
  assert.deepEqual([w.ys(), w.asked], [[0, 124], []], 'the user put a over b: opening is no reason');
  const roomy = world({ a: [0, 100], b: [400, 100] });
  await roomy.paint(); roomy.texts.a = 'longer'; roomy.cards.a[1] = 200; await roomy.paint();
  assert.deepEqual(roomy.asked, [], 'room enough');
  for (const tall of [110, 200]) {
    const grown = world();
    await grown.paint(); grown.texts.a = 'longer'; grown.cards.a[1] = tall; await grown.paint();
    assert.deepEqual(grown.asked, [{ ids: ['a'], room: 'usual', waits: false, instead: 0 }]);
    assert.deepEqual(grown.ys(), [0, tall + GAP]);
    await grown.paint();
    assert.equal(grown.asked.length, 1, 'seen now');
  }
});

test('a card drawn taller a moment after opening pushes only what it covers; once the user did something, the usual space counts', async () => {
  const late = async (tall, act = () => {}) => { const w = world(); await w.paint(); act(w); w.cards.a[1] = tall; await w.paint(); return w.asked.map(({ room }) => room); };
  assert.deepEqual(await late(110), [], 'closer than usual, but nothing is covered');
  assert.deepEqual(await late(200), ['covered']);
  for (const act of [w => { w.step = {}; }, w => { w.texts.a = 'new'; }, w => { w.work.a = { writing: true }; }, w => { w.work.a = { running: true }; }])
    assert.deepEqual(await late(110, act), ['usual'], String(act));
});

test('first look: a summary over the old limit pushes what it covers; a card grown since another view drew the map does too', async () => {
  const w = world({ a: [0, 180, { long: true }], b: [124, 100] });
  await w.paint();
  assert.deepEqual([w.asked[0].room, w.ys()], ['covered', [0, 204]]);
  const owner = {};
  await world({ a: [0, 100], b: [124, 100] }, { owner }).paint();
  const again = world({ a: [0, 200], b: [124, 100] }, { owner });
  await again.paint();
  assert.deepEqual(again.ys(), [0, 224]);
  await world({ a: [0, 200], b: [124, 100] }, { owner, mapId: 'other' }).paint();
  const stranger = world({ a: [0, 200], b: [124, 100] });
  await stranger.paint();
  assert.deepEqual(stranger.asked, [], 'nobody drew it since the start: as it was left');
});

test('a card without its picture is remembered with the height it had, so a second opening moves nothing', async () => {
  const owner = {};
  await world({ a: [0, 300, { pictured: true, bare: 100 }], b: [250, 100] }, { owner }).paint();
  await world({ a: [0, 100, { pictured: true, bare: 100, waiting: true }], b: [250, 100] }, { owner }).paint();
  const third = world({ a: [0, 300, { pictured: true, bare: 90 }], b: [250, 100] }, { owner });
  await third.paint();
  assert.deepEqual(third.asked, []);
});

test('a card placed for the one above without its picture: the picture is loaded now and makes room; a card put there by hand stays', async () => {
  const w = world({ a: [0, 196, { pictured: true, bare: 196, waiting: true }], b: [220, 100] });
  assert.deepEqual(await w.paint(), ['a'], 'a needs its picture now');
  assert.deepEqual(w.asked, []);
  Object.assign(w.cards.a, [0, 400, { pictured: true, bare: 196 }]);
  assert.equal(w.ledger.uncover(w.pictured(), true).length, 0);
  await w.run();
  assert.deepEqual([w.asked, w.ys()], [[{ ids: ['a'], room: 'covered', waits: false, instead: 0 }], [0, 424]]);
  // A long summary: not on the exact spot, yet the room its picture takes is made when it comes.
  const long = world({ a: [0, 356, { pictured: true, bare: 356, waiting: true, long: true }], b: [500, 100] });
  assert.deepEqual(await long.paint(), ['a']);
  long.cards.a = [0, 560, { pictured: true, bare: 356, long: true }]; long.ledger.uncover(long.pictured(), true); await long.run();
  assert.deepEqual(long.ys(), [0, 584]);
  const byHand = world({ a: [0, 400, { pictured: true, bare: 196 }], b: [231, 100] });
  assert.deepEqual(await byHand.paint(), []);
  assert.deepEqual(byHand.asked, []);
});

test('a card the opening moved is looked at again with its own picture: loaded at once, and then the next card gets its room; one with its picture there is looked at right away', async () => {
  // a covers b. Without its picture b (100) ends above c, with it (300) it covers c.
  const column = (a, waiting) => world({ a, b: [150, 100, { pictured: true, bare: 100, waiting }], c: [500, 100], far: [3000, 100, { pictured: true, bare: 100, waiting: true }] });
  const arrives = async w => { w.cards.b = [w.cards.b[0], 300, { pictured: true, bare: 100 }]; w.ledger.uncover(new Map([['b', w.pictured().get('b')]]), true); await w.run(); };
  const long = column([0, 200, { long: true }], true);
  await long.paint();
  assert.deepEqual([[...long.loaded], long.ys()], [['b'], [0, 224, 500, 3000]], 'pushed by a long summary; a card that stayed is not loaded for it');
  await arrives(long);
  assert.deepEqual(long.ys(), [0, 224, 548, 3000]);
  assert.deepEqual(long.asked.map(({ room }) => room), ['covered', 'covered']);
  const pushed = column([0, 200, { long: true, pictured: true, bare: 90, waiting: true }], true);
  pushed.cards.a[1] = 100; await pushed.paint(); pushed.loaded.length = 0;
  pushed.cards.a = [0, 200, { long: true, pictured: true, bare: 90 }]; pushed.ledger.uncover(new Map([['a', pushed.pictured().get('a')]]), true); await pushed.run();
  assert.deepEqual([[...pushed.loaded], pushed.ys()], [['b'], [0, 224, 500, 3000]], 'pushed by a picture that came');
  await arrives(pushed);
  assert.deepEqual(pushed.ys(), [0, 224, 548, 3000]);
});
test('zoomed in or out a taller card moves nothing unless its picture came; at normal zoom it is looked at', async () => {
  const w = world();
  await w.paint();
  w.texts.a = 'longer'; w.cards.a[1] = 200;
  await w.paint(true);
  assert.deepEqual([w.asked, w.ledger.seenHeight('a')], [[], 100]);
  await w.paint();
  assert.deepEqual(w.ys(), [0, 224]);
  const picture = world();
  await picture.paint();
  picture.cards.a = [0, 260, { pictured: true, bare: 100 }]; await picture.paint(true);
  assert.deepEqual([picture.ys(), picture.ledger.foldHeight('a')], [[0, 284], 260]);
  await picture.paint();
  assert.equal(picture.asked.length, 1, 'back at normal zoom it is no news');
});

test('a card unfolded while zoomed has no seen height: its picture counts only after a new layout; the first look is taken in a tier too', async () => {
  const w = world({ a: [0, 100] });
  await w.paint();
  Object.assign(w.cards, { a: [0, 100], c: [50, 300, { pictured: true, bare: 100 }] }); w.open('m');
  await w.paint(true);
  assert.deepEqual(w.asked, []);
  w.ledger.layOutAgain(); await w.paint(true);
  assert.deepEqual(w.asked.map(({ ids }) => ids), [['c']]);
  const out = world({ a: [0, 180, { long: true }], b: [124, 100] });
  await out.paint(true);
  assert.deepEqual(out.ys(), [0, 204]);
});

test('an open summary field, selection mode, a drag and a reply that places its cards move nothing, and nothing is lost after them', async () => {
  const w = world();
  await w.paint(); w.step = {};
  w.cards.a = [0, 200, { typing: true }]; await w.paint();
  assert.deepEqual([w.asked, w.ledger.seenHeight('a')], [[], 100]);
  w.cards.a = [0, 100]; w.selecting = true; for (const card of Object.values(w.cards)) card[1] += 19;
  await w.paint();
  assert.deepEqual(w.asked, [], 'every card is a row taller');
  w.selecting = false; for (const card of Object.values(w.cards)) card[1] -= 19;
  await w.paint();
  assert.deepEqual(w.asked, []);
  for (const busy of ['dragging', 'placing']) {
    const held = world();
    await held.paint(); held.step = {}; held[busy] = true; held.cards.a[1] = 200; await held.paint();
    assert.deepEqual(held.asked, [], busy);
    held[busy] = false; await held.paint();
    assert.deepEqual(held.ys(), [0, 224], `after ${busy}`);
  }
});

test('while a write waits: a reply that begins gives the growth back for the next look; a card moved clear needs no write; a closed map is left alone', async () => {
  const waiting = async change => { const w = world(); await w.paint(); w.step = {}; w.cards.a[1] = 200; w.look(); assert.equal(w.jobs.length, 1); change(w); await w.run(); return w; };
  const reply = await waiting(w => { w.placing = true; });
  assert.deepEqual([reply.asked, reply.ledger.seenHeight('a')], [[], 100]);
  reply.placing = false; await reply.paint();
  assert.deepEqual(reply.ys(), [0, 224]);
  assert.deepEqual((await waiting(w => { w.cards.b[0] = 700; })).asked, []);
  assert.deepEqual((await waiting(w => { w.open('other'); })).asked, []);
});

test('a card that grows while a write waits joins it; one that grows while it runs gets the next', async () => {
  const w = world({ a: [0, 100], b: [124, 100], c: [600, 100], d: [724, 100] });
  await w.paint(); w.step = {};
  w.cards.a[1] = 200; w.look(); w.cards.c[1] = 250; w.look();
  assert.equal(w.jobs.length, 1);
  await w.run();
  assert.deepEqual(w.asked.map(({ ids }) => ids), [['a', 'c']]);
  w.cards.a[1] = 300; w.look();
  const running = w.jobs.shift()();
  w.cards.c[1] = 350; w.look();
  await running; await new Promise(resolve => setImmediate(resolve)); await w.run();
  assert.deepEqual(w.asked.slice(1).map(({ ids }) => ids), [['a'], ['c']]);
  assert.equal(cardsOverlapAny(w.map.nodes, new Set(['a', 'b', 'c', 'd']), id => w.cards[id][1], () => 280, 0), false);
});

test('room made for a running card is given back when no run goes on, and its text gets the usual space', async () => {
  const w = world({ a: [0, 100], b: [124, 100], c: [248, 100] });
  await w.paint();
  w.work = { a: { running: true, writing: true }, b: { running: true } };
  w.cards.a[1] = 184; w.cards.b[1] = 184; await w.paint();
  assert.deepEqual([w.ys(), w.asked[0].waits], [[0, 208, 416], true]);
  w.work.a = {}; w.texts.a = 'found'; w.cards.a[1] = 120; await w.paint();
  assert.equal(w.asked.length, 1, 'b still runs');
  w.work.b = {}; w.cards.b[1] = 100; await w.paint();
  assert.deepEqual(w.asked[1], { ids: ['a', 'b'], room: 'usual', waits: false, instead: 1 });
  assert.deepEqual(w.ys(), [0, 144, 268]);
  await w.paint();
  assert.equal(w.asked.length, 2);
});

test('after an undo only a card that kept its longer text gets its room again', async () => {
  const w = world();
  await w.paint(); w.step = {}; w.cards.a[1] = 200; await w.paint();
  const before = w.ledger.last;
  w.cards.b[0] = 124; w.look();
  w.ledger.settleAgain(new Set(['a']), before); await w.run();
  assert.deepEqual(w.ys(), [0, 224]);
  w.cards.b[0] = 60; w.cards.a[1] = 100; const tall = w.ledger.last; w.look();
  w.ledger.settleAgain(new Set(['a']), tall); await w.run();
  assert.deepEqual(w.ys(), [0, 60], 'back at its old text it stands as the user had it');
});

test('what the user resized, dropped or only shows goes with its own change; a reply and a new ring card write only for a real cover', () => {
  const near = world({ a: [0, 110], b: [124, 100] }), over = world({ a: [0, 200], b: [124, 100] });
  const ask = (w, reason, ids = ['a']) => w.ledger.roomFor(w.map, new Set(ids), reason);
  for (const reason of ['resized', 'dropped', 'shown']) assert.deepEqual([ask(near, reason), ask(near, reason, [])], ['usual', 'none'], reason);
  assert.deepEqual([ask(near, 'reply'), ask(over, 'reply')], ['none', 'usual']);
  assert.deepEqual([ask(over, 'placed')], ['none'], 'a card placed on a ring is judged by its ring');
  over.ring = true; near.ring = true;
  assert.deepEqual([ask(over, 'placed'), ask(near, 'reply')], ['usual', 'usual']);
});

test('a failed write leaves the ledger working', async () => {
  const w = world();
  await w.paint(); w.step = {};
  w.cards.a[1] = 200; w.look();
  w.jobs[0] = (job => () => { w.open('m'); const { nodes } = w.map; w.map = { id: 'm', get nodes() { throw new Error('gone'); } }; return job().finally(() => { w.map = { id: 'm', nodes }; }); })(w.jobs[0]);
  await w.run();
  assert.deepEqual(w.asked, []);
  w.cards.a[1] = 260; await w.paint();
  assert.deepEqual(w.ys(), [0, 284]);
});
