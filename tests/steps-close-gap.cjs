// Taking a branch off the map closes the place it took (layouts/close-gap.ts). Before, a map that lost more than half of its cards
// stayed as tall as it was, a third of it empty.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { load } = require('./support-replay.cjs');
const { closeGap: close, reopenGap } = load('layouts/close-gap.ts');
const closeGap = (...args) => close(...args).nodes;
const { arrangeMap, resolveLayout, LAYOUT_GAP } = load('map-layout.ts');

const WIDTH = 288;
const rand = seed => () => (seed = (seed * 16807) % 2147483647) / 2147483647;
/** A tree of about `count` cards, arranged as "Auto layout" does, with cards of different heights. */
function tree(count, direction, seed) {
  const next = rand(seed);
  const nodes = [{ id: 'n0', parentId: null, path: 'n0.md', x: 0, y: 0 }];
  const heights = new Map([['n0', 150]]);
  for (let at = 0; nodes.length < count; at++)
    for (let k = 0, kids = at ? Math.floor(next() * 7) : 9; k < kids || (at === nodes.length - 1 && k < 2); k++) {
      const id = `n${nodes.length}`;
      nodes.push({ id, parentId: nodes[at].id, path: `${id}.md`, x: 0, y: 0 });
      heights.set(id, 90 + Math.round(next() * 120));
    }
  return { nodes: arrangeMap(nodes, undefined, id => heights.get(id), direction), heights };
}
const options = (heights, direction, extra = {}) => ({
  direction, gap: resolveLayout(direction).gap ?? LAYOUT_GAP,
  boxOf: node => ({ l: node.x, t: node.y, r: node.x + (node.width ?? WIDTH), b: node.y + heights.get(node.id) }), ...extra
});
const size = (nodes, heights, across) => Math.max(...nodes.map(n => (across ? n.x + WIDTH : n.y + heights.get(n.id)))) - Math.min(...nodes.map(n => (across ? n.x : n.y)));
const covered = (nodes, heights) => {
  const out = [];
  const byTop = [...nodes].sort((a, b) => a.y - b.y);
  byTop.forEach((a, i) => {
    for (let j = i + 1; j < byTop.length && byTop[j].y < a.y + heights.get(a.id); j++) if (Math.abs(byTop[j].x - a.x) < WIDTH) out.push([a.id, byTop[j].id]);
  });
  return out;
};
const below = (nodes, id) => { const out = new Set([id]); for (let was = -1; was !== out.size;) { was = out.size; for (const n of nodes) if (out.has(n.parentId)) out.add(n.id); } return out; };

for (const direction of ['right', 'left', 'balanced', 'down', 'up'])
  test(`${direction}: 850 cards lose more than half of them, one branch after the other: the map is about as small as a newly arranged one, and nothing overlaps`, () => {
    const across = direction === 'down' || direction === 'up';
    const { nodes, heights } = tree(850, direction, 7);
    const next = rand(11);
    let left = nodes;
    while (left.length > 380) {
      const card = left[1 + Math.floor(next() * (left.length - 1))];
      if (below(left, card.id).size > 60) continue;
      const root = left[0];
      left = closeGap(left, card.id, options(heights, direction));
      assert.deepEqual([left[0].x, left[0].y], [root.x, root.y], 'the root never moves');
    }
    const fresh = size(arrangeMap(left, undefined, id => heights.get(id), direction), heights, across);
    const removedOnly = size(nodes.filter(n => left.some(l => l.id === n.id)), heights, across);
    const closed = size(left, heights, across);
    assert.ok(removedOnly > fresh * 1.3, `the holes are real: ${removedOnly} against ${fresh}`);
    assert.ok(closed < fresh * 1.1, `closed ${closed}, newly arranged ${fresh}`);
    assert.deepEqual(covered(left, heights), []);
  });

const at = (nodes, id) => { const n = nodes.find(item => item.id === id); return [n.x, n.y]; };
const card = (id, parentId, x, y, extra = {}) => ({ id, parentId, path: `${id}.md`, x, y, ...extra });
/** Three branches of three cards each, 100 high with 24 between them. */
const three = () => {
  const nodes = [card('r', null, 0, 496)];
  ['a', 'b', 'c'].forEach((b, i) => {
    nodes.push(card(b, 'r', 400, i * 372 + 124));
    for (let j = 0; j < 3; j++) nodes.push(card(`${b}${j}`, b, 800, i * 372 + j * 124));
  });
  return { nodes, heights: new Map(nodes.map(n => [n.id, 100])) };
};
test('the cards from the removed one up to the root stay where they are; the rest come together around them', () => {
  const { nodes, heights } = three();
  const left = closeGap(nodes, 'b1', options(heights, 'right'));
  for (const id of ['b', 'r']) assert.deepEqual(at(left, id), at(nodes, id), id);
  assert.deepEqual(at(left, 'b0'), [800, 372 + 62]); assert.deepEqual(at(left, 'b2'), [800, 372 + 186]);
  assert.deepEqual(at(left, 'a1'), [800, 124 + 62], 'the branch before comes down'); assert.deepEqual(at(left, 'c1'), [800, 868 - 62], 'the branch after comes up');
});
test('space somebody left by hand stays', () => {
  const { nodes, heights } = three();
  for (const n of nodes) if (n.id === 'c' || n.parentId === 'c') n.y += 500;
  const left = closeGap(nodes, 'a', options(heights, 'right'));
  assert.equal(at(left, 'c0')[1] - at(left, 'b2')[1], 124 + 500);
});
test('a card somebody dragged into the way is never covered: the hole stays instead', () => {
  const { nodes, heights } = three();
  nodes.push(card('own', null, 800, 372 + 124 + 62)); heights.set('own', 20);
  const left = closeGap(nodes, 'b1', options(heights, 'right'));
  assert.deepEqual(covered(left, heights).filter(pair => pair.includes('own')), covered(nodes.filter(n => n.id !== 'b1'), heights).filter(pair => pair.includes('own')));
});
test('nothing moves for a whole-map arrangement, a folded branch, another tree or the cards around a picture', () => {
  const same = (nodes, heights, id, extra, direction = 'right') => {
    const left = closeGap(nodes, id, options(heights, direction, extra));
    for (const n of left) assert.deepEqual([n.x, n.y], at(nodes, n.id), n.id);
  };
  const { nodes, heights } = three();
  for (const direction of ['radial', 'timeline', 'fishbone']) same(nodes, heights, 'b1', {}, direction);
  same(nodes.map(n => (n.id === 'b' ? { ...n, collapsed: true } : n)), heights, 'b1');
  same(nodes, heights, 'r');
  same(nodes, heights, 'b', { fixed: new Set(['a0', 'c2']) });
});

test('a branch that comes back finds the map as it was, also when others left and came back meanwhile', () => {
  for (const direction of ['right', 'balanced', 'down']) {
    const { nodes, heights } = tree(300, direction, 5);
    const next = rand(3), gone = [];
    let left = nodes;
    while (gone.length < 25) {
      const top = left[1 + Math.floor(next() * (left.length - 1))];
      const branch = left.filter(n => below(left, top.id).has(n.id));
      const kids = left.filter(n => n.parentId === top.parentId).map(n => n.id);
      const out = close(left, top.id, options(heights, direction));
      gone.push({ top, branch, closed: out.closed, before: kids.slice(0, kids.indexOf(top.id)), after: kids.slice(kids.indexOf(top.id) + 1) });
      left = out.nodes;
    }
    for (const { top, branch, closed, before, after } of gone.reverse())
      left = reopenGap([...left, ...branch], top.id, closed, options(heights, direction), id => (before.includes(id) ? true : after.includes(id) ? false : undefined));
    const places = list => new Map(list.map(n => [n.id, `${n.x},${n.y}`]));
    const was = places(nodes), is = places(left);
    assert.deepEqual([...was].filter(([id, place]) => is.get(id) !== place), [], direction);
  }
});
