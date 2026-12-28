// The description of a summary bracket (experiences/visual-map/summary-brackets.ts), which the map and the exported page both draw from.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { load } = require('./support-replay.cjs');
const { summaryBracket } = load('experiences/visual-map/summary-brackets.ts');
const { bracketShape, freeBracketShape, avoidBracketObstacles } = load('experiences/visual-map/summary-bracket-geometry.ts');

const plain = value => JSON.parse(JSON.stringify(value));
const card = (x, y) => ({ x, y, w: 280, h: 100 });
const CARDS = { root: card(0, 0), a: card(400, 0), b: card(400, 200), a1: card(800, 0), far: card(1500, 0) };
const KIDS = new Map([['root', [{ id: 'a' }, { id: 'b' }]], ['a', [{ id: 'a1' }]]]);
/** The bracket on the right of `range`, and the run it was shaped from. */
function describe(range, text = 'Both', cards = CARDS, kids = KIDS) {
  let run = null;
  const out = summaryBracket(range, text, kids, Object.keys(cards), id => cards[id] ?? null, each => {
    run = each;
    return { ok: true, ...bracketShape('right', each.all) };
  });
  return { out: plain(out), run };
}

test('the brace goes around the run and every drawn card under it', () => {
  const { out, run } = describe(['a', 'b']);
  assert.equal(out.path, bracketShape('right', [CARDS.a, CARDS.b, CARDS.a1]).path);
  assert.deepEqual(plain([run.own, run.all.length]), [[CARDS.a, CARDS.b], 3]);
  assert.deepEqual(out.label, plain(bracketShape('right', [CARDS.a, CARDS.b, CARDS.a1]).label), 'no card in the way');
});

test('the text steps out past a card that is not part of the run, never past its own', () => {
  const cards = { ...CARDS, far: card(1130, 100) };
  const shape = bracketShape('right', [CARDS.a, CARDS.b, CARDS.a1]);
  assert.deepEqual(describe(['a', 'b'], 'Both', cards).out.label, plain(avoidBracketObstacles('right', shape.label, { w: 200, h: 22 }, [cards.root, cards.far])));
  assert.ok(describe(['a', 'b'], 'Both', cards).out.label.x > shape.label.x);
  const kids = new Map([...KIDS, ['b', [{ id: 'far' }]]]);
  assert.equal(describe(['a', 'b'], 'Both', cards, kids).out.label.x, bracketShape('right', [cards.a, cards.far]).label.x);
});

test('lines to scattered cards start where the words stand in the end, also once a card pushed them out, and run behind no other card', () => {
  // A row above and a row below, as in a fishbone; a and c above and b below are meant.
  const cards = { a: card(0, 0), x: card(150, 400), b: card(450, 400), c: card(700, 0), y: card(800, 400) };
  const draw = more => {
    const all = { ...cards, ...more };
    return plain(summaryBracket(['a', 'b', 'c'], 'Both', new Map(), Object.keys(all), id => all[id] ?? null, (run, others) => ({ ok: true, ...freeBracketShape(run.all, others, run.own) })));
  };
  const free = draw({});
  assert.notEqual(free.side, 'down', 'from below the lines to the upper cards would run behind the lower one');
  const pushed = draw({ up: card(420, -130), down: card(420, 520), left: card(-330, 200), right: card(1010, 200) });
  assert.notDeepEqual(pushed.label, draw({}).label);
  for (const { side, label, path } of [free, pushed]) {
    const starts = [...path.matchAll(/M ([-\d.]+) ([-\d.]+)/g)].map(([, x, y]) => [Number(x), Number(y)]);
    assert.equal(starts.length, 3);
    for (const [x, y] of starts) assert.ok(Math.hypot(x - label.x, y - label.y) <= 4, `${side}: ${x},${y} beside ${JSON.stringify(label)}`);
  }
});

test('a folded card of the run is left out; a run with no card drawn has no bracket', () => {
  const { b, ...folded } = CARDS;
  assert.equal(describe(['a', 'b'], 'Both', folded).out.path, bracketShape('right', [CARDS.a, CARDS.a1]).path);
  assert.equal(describe(['b'], 'Both', folded).out, null);
});

test('a refused brace is handed on, and without a text only the brace is asked for', () => {
  const refused = { ok: false, reason: 'unsupported' };
  assert.deepEqual(plain(summaryBracket(['a'], 'Both', KIDS, Object.keys(CARDS), id => CARDS[id] ?? null, () => refused)), refused);
  const near = { ...CARDS, far: card(1130, 0) };
  assert.deepEqual(plain(summaryBracket(['a'], undefined, KIDS, Object.keys(near), id => near[id] ?? null, run => ({ ok: true, ...bracketShape('right', run.all) })).label), plain(bracketShape('right', [CARDS.a, CARDS.a1]).label));
});

test('a damaged tree that runs in a circle ends', () => {
  const kids = new Map([['a', [{ id: 'b' }]], ['b', [{ id: 'a' }]]]);
  assert.equal(describe(['a'], 'Both', CARDS, kids).run.all.length, 2);
});

test('a member without a card still counts what is drawn under it (only a damaged export file has that)', () => {
  const { a, ...cards } = CARDS;
  assert.equal(describe(['a'], 'Both', cards).out.path, bracketShape('right', [CARDS.a1]).path);
});
