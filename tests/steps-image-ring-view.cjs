// Image ring P2: the layout wiring in the view. "Auto layout" and new branches in all 8 arrangements never fold a ring into
// a tree, ring cards grow their branches away from the picture, a ring that lands on other cards moves off them, and a
// card that grew re-solves its ring only when it is really in the way. The ring algorithm itself is tested in steps-image-ring.cjs.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { obsidian } = require('./support.cjs');
const replay = require('./support-replay.cjs');

const { VisualAgentMapView } = replay.load('experiences/visual-map/view.ts', { obsidian: { ...obsidian, Component: class {}, MarkdownRenderChild: class {} } }, { window: { setTimeout, clearTimeout }, CSS: { escape: s => s } });
const ring = replay.load('experiences/visual-map/image-ring.ts');
const layout = replay.load('map-layout.ts');
const plain = value => JSON.parse(JSON.stringify(value));
const KINDS = ['right', 'left', 'down', 'up', 'balanced', 'radial', 'timeline', 'fishbone'];
const IMAGE = { x: 400, y: 300, w: 720, h: 512 };

const node = (id, parentId, x = 0, y = 0, extra = {}) => ({ id, path: `${id}.md`, parentId, x, y, collapsed: false, ...extra });
const picture = (relations, over = {}) => ({
  id: 'img', kind: 'annotated-image', path: 'a.png', ...IMAGE,
  anchors: relations.map(([anchor, , at]) => ({ id: anchor, at: { kind: 'image-2d', x: at[0], y: at[1] } })),
  relations: relations.map(([anchor, topic]) => ({ kind: 'related', from: anchor, to: topic, ring: true })),
  ...over
});
/** A view that only has what the layout methods read. */
function bare(map, heights = {}) {
  const view = Object.assign(Object.create(VisualAgentMapView.prototype), { map });
  view.mapLayout.cardHeightOf = id => heights[id] ?? 120;
  view.mapLayout.textWidthOf = () => undefined;
  return view;
}
const doc = (nodes, canvasItems, direction = 'right') => ({ id: 'm', title: 'M', version: 1, nodes, viewport: { x: 0, y: 0, zoom: 1 }, canvasItems, ...(direction === 'right' ? {} : { layout: { direction } }) });
const rect = (n, h = 120) => ({ x: n.x, y: n.y, w: n.width ?? 280, h });
const hit = (a, b) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
const imageOf = map => map.canvasItems.find(i => i.kind === 'annotated-image');
const ringStates = (map, ids, heights = {}) => ids.map(id => {
  const n = map.nodes.find(x => x.id === id);
  const rel = imageOf(map).relations.find(r => r.to === id);
  const at = imageOf(map).anchors.find(a => a.id === rel.from).at;
  return { id, ...rect(n, heights[id] ?? 120), anchorX: at.x, anchorY: at.y };
});
const RING = [['a1', 't1', [0.2, 0.2]], ['a2', 't2', [0.8, 0.2]], ['a3', 't3', [0.2, 0.8]], ['a4', 't4', [0.8, 0.8]], ['a5', 't5', [0.5, 0.5]]];
const ringIds = RING.map(r => r[1]);
const tree = () => [node('r', null, 80, 80), node('c1', 'r', 400, 80), node('c2', 'r', 400, 300), node('g1', 'c1', 720, 80)];
const withRing = (kind, extra = []) => doc([...tree(), ...extra, ...ringIds.map(id => node(id, null, 5000, 5000))], [picture(RING)], kind);
const withRingOf = (rows, kind, extra = []) => doc([...tree(), ...extra, ...rows.map(r => node(r[1], null, 5000, 5000))], [picture(rows)], kind);
const treeOnly = (map) => map.nodes.filter(n => !ringIds.includes(n.id));

test('arrange all: every arrangement keeps the ring out of the tree and the tree as it would be alone', () => {
  for (const kind of KINDS) {
    const map = withRing(kind);
    bare(map).mapLayout.arrangeAll(map);
    const alone = doc(tree(), undefined, kind);
    bare(alone).mapLayout.arrangeAll(alone);
    assert.deepEqual(plain(treeOnly(map)), plain(alone.nodes), `${kind}: the tree is laid out as if the ring was not there`);
    for (const id of ringIds) assert.equal(map.nodes.find(n => n.id === id).parentId, null, `${kind}: ${id} stays a top-level topic`);
    const others = treeOnly(map).map(n => rect(n));
    assert.deepEqual(plain(ring.ringViolations(imageOf(map), ringStates(map, ringIds), { memberCount: 5, others })), [], `${kind}: ring is clean`);
    assert.ok(!others.some(o => hit(o, imageOf(map))), `${kind}: the picture is clear of the tree`);
  }
});

test('arrange all: a ring that lands on the tree moves off it, picture and cards together; the tree does not move', () => {
  const map = doc(tree(), [picture(RING, { x: 80, y: 80 })]);
  map.nodes.push(...ringIds.map(id => node(id, null, 0, 0)));
  bare(map).mapLayout.arrangeAll(map);
  const alone = doc(tree());
  bare(alone).mapLayout.arrangeAll(alone);
  assert.deepEqual(plain(treeOnly(map)), plain(alone.nodes));
  const footprint = ring.ringBounds(imageOf(map), ringStates(map, ringIds));
  assert.ok(!treeOnly(map).some(n => hit(rect(n), footprint)), 'ring clear of every tree card');
  assert.ok(imageOf(map).x !== 80 || imageOf(map).y !== 80, 'the picture moved off');
});

test('arrange all: a map with only a ring (no root) does not throw and solves the ring', () => {
  for (const kind of KINDS) {
    const map = doc(ringIds.map(id => node(id, null, 7, 7)), [picture(RING)], kind);
    bare(map).mapLayout.arrangeAll(map);
    assert.deepEqual(plain(ring.ringViolations(imageOf(map), ringStates(map, ringIds), { memberCount: 5 })), [], kind);
  }
});

test('arrange all: a map without ring relations is exactly what arrangeMap gives', () => {
  const plainPicture = picture(RING.map(r => r), {});
  plainPicture.relations = plainPicture.relations.map(r => ({ kind: r.kind, from: r.from, to: r.to }));
  for (const kind of KINDS) {
    const map = withRing(kind);
    map.canvasItems = [plainPicture];
    const expected = layout.arrangeMap(map.nodes, new Set(), bare(map).mapLayout.cardHeightOf, kind === 'right' ? 'right' : kind, { treeAreas: true });
    bare(map).mapLayout.arrangeAll(map);
    assert.deepEqual(plain(map.nodes), plain(expected), kind);
    assert.deepEqual(plain(map.canvasItems), plain([plainPicture]));
  }
});

test('arrange all: text blocks under a ring card and its branch follow them; a folded ring card takes its hidden branch along', () => {
  const nodes = [...ringIds.map(id => node(id, null, 0, 0)), node('k', 't2', 9000, 9000), node('hid', 't3', 9100, 9100)];
  nodes.find(n => n.id === 't3').collapsed = true;
  const items = [picture(RING), { id: 'tx1', kind: 'text', text: 'x', parentId: 't1', x: 9500, y: 9500 }, { id: 'tx2', kind: 'text', text: 'y', parentId: 'k', x: 9500, y: 9800 }, { id: 'tx3', kind: 'text', text: 'z', parentId: 'hid', x: 9500, y: 9900 }];
  const map = doc(nodes, items);
  bare(map).mapLayout.arrangeAll(map);
  const at = id => map.nodes.find(n => n.id === id);
  const text = id => map.canvasItems.find(i => i.id === id);
  assert.ok(Math.abs(text('tx1').x - at('t1').x) < 1000 && Math.abs(text('tx1').y - at('t1').y) < 400, 'text stays beside its card');
  assert.ok(Math.abs(at('k').x - at('t2').x) < 1200 && Math.abs(at('k').y - at('t2').y) < 600, 'child of an open card is laid out next to it');
  assert.equal(at('hid').x - at('t3').x, 9100, 'folded branch keeps its offset from the card');
  assert.equal(at('hid').y - at('t3').y, 9100);
  assert.equal(text('tx3').x - at('t3').x, 9500, 'text of the folded branch keeps its offset too');
  assert.equal(text('tx3').y - at('t3').y, 9900);
  assert.deepEqual(plain(ring.ringViolations(imageOf(map), ringStates(map, ringIds), { memberCount: 5 })), []);
});

test('new branch: no arrangement folds a ring into the tree, and the tree grows as it would alone', () => {
  for (const kind of KINDS) {
    const map = withRing(kind);
    bare(map).mapLayout.arrangeAll(map);
    const before = plain(map.nodes.filter(n => ringIds.includes(n.id)));
    const imageBefore = plain(imageOf(map));
    map.nodes.push(node('new', 'c2', 0, 0));
    bare(map).mapLayout.arrangeBranch(map, 'c2', new Set(['new']));
    assert.deepEqual(plain(map.nodes.filter(n => ringIds.includes(n.id))), before, `${kind}: ring cards did not move`);
    assert.deepEqual(plain(imageOf(map)), imageBefore, `${kind}: the picture did not move`);
    const alone = doc(tree(), undefined, kind);
    bare(alone).mapLayout.arrangeAll(alone);
    alone.nodes.push(node('new', 'c2', 0, 0));
    bare(alone).mapLayout.arrangeBranch(alone, 'c2', new Set(['new']));
    const mine = map.nodes.find(n => n.id === 'new');
    assert.ok(Number.isFinite(mine.x) && Number.isFinite(mine.y), kind);
    if (!['radial', 'timeline', 'fishbone'].includes(kind)) assert.equal(mine.parentId, 'c2');
    if (['radial', 'timeline', 'fishbone'].includes(kind)) assert.deepEqual(plain(treeOnly(map)), plain(alone.nodes), `${kind}: same as the tree alone`);
    else {
      assert.ok(!ringIds.some(id => hit(rect(map.nodes.find(n => n.id === id)), rect(mine))), `${kind}: the new card is clear of the ring cards`);
      assert.deepEqual(plain(treeOnly(map).filter(n => n.id !== 'new')), plain(alone.nodes.filter(n => n.id !== 'new')), `${kind}: the rest of the tree is untouched`);
    }
  }
});

test('new branch under a ring card grows away from the picture, in every arrangement, and not onto the picture', () => {
  for (const kind of ['right', 'left', 'down', 'up', 'balanced', 'radial', 'timeline', 'fishbone']) {
    const map = withRing(kind);
    bare(map).mapLayout.arrangeAll(map);
    const image = imageOf(map);
    for (const id of ringIds) {
      const card = map.nodes.find(n => n.id === id);
      const side = ring.ringSide(image, rect(card));
      const child = node(`${id}-k`, id, 0, 0);
      map.nodes.push(child);
      bare(map).mapLayout.arrangeBranch(map, id, new Set([child.id]));
      const kid = rect(map.nodes.find(n => n.id === child.id));
      const parent = rect(card);
      if (side === 'top') assert.ok(kid.y + kid.h <= parent.y + 1e-6, `${kind} ${id}: above its card`);
      if (side === 'bottom') assert.ok(kid.y >= parent.y + parent.h - 1e-6, `${kind} ${id}: below its card`);
      if (side === 'left') assert.ok(kid.x + kid.w <= parent.x + 1e-6, `${kind} ${id}: left of its card`);
      if (side === 'right') assert.ok(kid.x >= parent.x + parent.w - 1e-6, `${kind} ${id}: right of its card`);
      assert.ok(!hit(kid, image), `${kind} ${id}: not on the picture`);
      map.nodes = map.nodes.filter(n => n.id !== child.id);
    }
  }
});

test('A7: expanded cards on all four sides have their branch outside the card, the direction helper agrees', () => {
  const four = [['a1', 't1', [0.5, 0.02]], ['a2', 't2', [0.5, 0.98]], ['a3', 't3', [0.02, 0.5]], ['a4', 't4', [0.98, 0.5]]];
  const map = doc([...tree(), ...four.map(r => node(r[1], null, 5000, 5000))], [picture(four)]);
  bare(map).mapLayout.arrangeAll(map);
  const image = imageOf(map);
  const view = bare(map);
  const seen = new Set();
  for (const id of four.map(r => r[1])) {
    const side = ring.ringSide(image, rect(map.nodes.find(n => n.id === id)));
    const expected = { top: 'up', bottom: 'down', left: 'left', right: 'right' }[side];
    seen.add(side);
    assert.equal(view.mapLayout.directionOf(map, id), expected, `${id} ${side}`);
    map.nodes.push(node(`${id}-k`, id, 0, 0), node(`${id}-g`, `${id}-k`, 0, 0));
    assert.equal(view.mapLayout.directionOf(map, `${id}-g`), expected, `grandchild of ${id}`);
  }
  assert.equal(seen.size, 4, 'the four-card ring uses all four sides');
  assert.equal(view.mapLayout.directionOf(map, 'c1'), 'right', 'a tree card keeps the map direction');
});

test('radial map: adding a branch to the tree leaves the ring and picture exactly where they were', () => {
  const map = withRing('radial');
  bare(map).mapLayout.arrangeAll(map);
  const before = plain({ ring: map.nodes.filter(n => ringIds.includes(n.id)), image: imageOf(map) });
  map.nodes.push(node('n1', 'r', 0, 0));
  bare(map).mapLayout.arrangeBranch(map, 'r', new Set(['n1']));
  assert.deepEqual(plain({ ring: map.nodes.filter(n => ringIds.includes(n.id)), image: imageOf(map) }), before);
});

test('dropped card: a ring card is never "among siblings" (the drop only moves it), a tree root still can be', () => {
  const map = withRing('right', [node('r2', null, 90, 400)]);
  bare(map).mapLayout.arrangeAll(map);
  const view = bare(map);
  for (const id of ringIds) assert.equal(view.topicMove.droppedAmongSiblings(map, map.nodes.find(n => n.id === id)), false, id);
});

test('P1.10a: canvasNodes shows the map in its own order, with every ring card and branch at its stored coordinates', () => {
  const map = withRing('right');
  bare(map).mapLayout.arrangeAll(map);
  map.nodes.push(node('t1-k', 't1', 123, 456));
  const view = bare(map);
  view.notes = new Map();
  const shown = view.keyboardNav.canvasNodes();
  assert.deepEqual(shown.map(n => n.id), map.nodes.map(n => n.id), 'map order, no re-sorting');
  for (const id of [...ringIds, 't1-k']) {
    const real = map.nodes.find(n => n.id === id);
    const got = shown.find(n => n.id === id);
    assert.deepEqual([got.x, got.y], [real.x, real.y], id);
  }
});

test('tidy after resize: a hand-dragged ring card that grows is left alone; a card that really gets in the way re-solves its ring', () => {
  const map = doc([node('t1', null, 0, 0), node('t2', null, 0, 0)], [picture([['a1', 't1', [0.5, 0.1]], ['a2', 't2', [0.5, 0.9]]])]);
  bare(map).mapLayout.arrangeAll(map);
  const image = imageOf(map);
  const centreX = image.x + image.w / 2;
  // Swap the two cards onto the far sides, in line with their anchors: only the "pairing" check says it is not the tidiest.
  const t1 = map.nodes.find(n => n.id === 't1');
  const t2 = map.nodes.find(n => n.id === 't2');
  t1.x = centreX - 140; t1.y = image.y + image.h + 64;
  t2.x = centreX - 140; t2.y = image.y - 64 - 120;
  const states = () => ringStates(map, ['t1', 't2'], { t1: 300, t2: 120 });
  assert.deepEqual(plain(ring.ringViolations(image, ringStates(map, ['t1', 't2']))).map(v => v.code), ['pairing'], 'setup: only pairing');
  const heights = { t1: 300 };
  const view = bare(map, heights);
  const moved = plain(map.nodes);
  assert.equal(view.mapLayout.ringTidyNeeded(new Set(['t1'])), false);
  assert.equal(view.mapLayout.tidyAfterResize(map, new Set(['t1'])), false, 't1 grew downward, away from the picture: nothing to fix');
  assert.deepEqual(plain(map.nodes), moved, 'the dragged cards stay where the user put them');
  assert.ok(states().length);
  // t2 sits above the picture: growing makes it cover the picture.
  heights.t2 = 400;
  assert.equal(view.mapLayout.ringTidyNeeded(new Set(['t2'])), true);
  assert.equal(view.mapLayout.tidyAfterResize(map, new Set(['t2'])), true);
  const after = ringStates(map, ['t1', 't2'], heights);
  assert.deepEqual(plain(ring.ringViolations(imageOf(map), after, { memberCount: 2 })), [], 'solved against the new heights');
});

test('tidy after resize: without rings it is the old rule (overlap only), with a plain overlap it arranges the whole map', () => {
  const map = doc([node('r', null, 80, 80), node('a', 'r', 400, 80), node('b', 'r', 400, 200)], undefined);
  const view = bare(map, { a: 300 });
  assert.equal(view.mapLayout.tidyAfterResize(map, new Set(['a'])), true);
  const calm = doc([node('r', null, 80, 80), node('a', 'r', 400, 80), node('b', 'r', 400, 600)], undefined);
  assert.equal(bare(calm, {}).mapLayout.tidyAfterResize(calm, new Set(['a'])), false);
});

// ---- P3: arrow keys around a picture ---------------------------------------------------------------------------------------
const keyView = map => {
  const view = bare(map);
  return view;
};
const MANY = Array.from({ length: 12 }, (_, i) => [`a${i}`, `m${i}`, [0.1 + 0.07 * i, 0.15 + 0.06 * ((i * 5) % 12)]]);
const FORWARD = { top: 'ArrowRight', right: 'ArrowDown', bottom: 'ArrowLeft', left: 'ArrowUp' };
const BACK = { ArrowRight: 'ArrowLeft', ArrowLeft: 'ArrowRight', ArrowDown: 'ArrowUp', ArrowUp: 'ArrowDown' };

test('keys around a picture: from any card the forward key reaches every ring card exactly once and returns; the opposite key walks it back', () => {
  for (const kind of ['right', 'down']) {
    const ids = MANY.map(r => r[1]);
    const map = withRingOf(MANY, kind, [node('r2', null, 90, 900)]);
    bare(map).mapLayout.arrangeAll(map);
    const view = keyView(map);
    const image = imageOf(map);
    const sideOf = id => ring.ringSide(image, rect(map.nodes.find(n => n.id === id)));
    for (const start of ids) {
      const seen = [start];
      let at = start;
      for (let step = 1; step < ids.length; step++) {
        const here = map.nodes.find(n => n.id === at);
        const next = view.keyboardNav.displayedNeighbor(here, FORWARD[sideOf(at)]);
        assert.ok(next, `${kind} ${start}: a next card after ${at}`);
        assert.ok(ids.includes(next.id), `${kind}: stays on the ring`);
        seen.push(next.id);
        at = next.id;
      }
      assert.equal(new Set(seen).size, ids.length, `${kind} from ${start}: every card exactly once`);
      const last = view.keyboardNav.displayedNeighbor(map.nodes.find(n => n.id === at), FORWARD[sideOf(at)]);
      assert.equal(last.id, start, `${kind} from ${start}: the walk closes`);
      // And back again with the opposite key.
      let back = at;
      for (let step = 1; step < ids.length; step++) {
        back = view.keyboardNav.displayedNeighbor(map.nodes.find(n => n.id === back), BACK[FORWARD[sideOf(back)]]).id;
        assert.equal(back, seen[ids.length - 1 - step], `${kind}: back is the same walk reversed`);
      }
    }
  }
});

test('keys around a picture: the arrow points the way it moves on the screen (right on the top row, left on the bottom row, down on the right column, up on the left column)', () => {
  const map = withRingOf(MANY, 'right');
  bare(map).mapLayout.arrangeAll(map);
  const view = keyView(map);
  const image = imageOf(map);
  const at = id => map.nodes.find(n => n.id === id);
  for (const id of MANY.map(r => r[1])) {
    const side = ring.ringSide(image, rect(at(id)));
    const here = at(id);
    const next = view.keyboardNav.displayedNeighbor(here, FORWARD[side]);
    const nextSide = ring.ringSide(image, rect(next));
    if (nextSide !== side) continue;
    if (side === 'top') assert.ok(next.x > here.x, 'top row: to the right');
    if (side === 'bottom') assert.ok(next.x < here.x, 'bottom row: to the left');
    if (side === 'right') assert.ok(next.y > here.y, 'right column: down');
    if (side === 'left') assert.ok(next.y < here.y, 'left column: up');
  }
});

test('keys: a ring card goes to its child with the outward arrow; other top-level topics do not walk into the ring; without a picture nothing changes', () => {
  const map = withRing('right', [node('r2', null, 90, 400)]);
  bare(map).mapLayout.arrangeAll(map);
  const view = keyView(map);
  const image = imageOf(map);
  const outward = { top: 'ArrowUp', bottom: 'ArrowDown', left: 'ArrowLeft', right: 'ArrowRight' };
  for (const id of ringIds) {
    const card = map.nodes.find(n => n.id === id);
    map.nodes.push(node(`${id}-k`, id, 0, 0));
    bare(map).mapLayout.arrangeBranch(map, id, new Set([`${id}-k`]));
    const side = ring.ringSide(image, rect(card));
    assert.equal(view.keyboardNav.displayedNeighbor(card, outward[side])?.id, `${id}-k`, `${id} ${side}`);
    assert.equal(view.keyboardNav.displayedNeighbor(map.nodes.find(n => n.id === `${id}-k`), BACK[outward[side]])?.id, id, 'and back to the card');
  }
  const r = map.nodes.find(n => n.id === 'r');
  assert.equal(view.keyboardNav.displayedNeighbor(r, 'ArrowDown')?.id, 'r2', 'r to r2: the ring cards are not among its siblings');
  assert.equal(view.keyboardNav.displayedNeighbor(map.nodes.find(n => n.id === 'r2'), 'ArrowUp')?.id, 'r');
  const plainMap = doc([node('r', null, 80, 80), node('r2', null, 90, 400), node('r3', null, 90, 700)], undefined);
  const plainView = keyView(plainMap);
  assert.equal(plainView.keyboardNav.displayedNeighbor(plainMap.nodes[0], 'ArrowDown')?.id, 'r2');
  assert.equal(plainView.keyboardNav.displayedNeighbor(plainMap.nodes[1], 'ArrowDown')?.id, 'r3');
  assert.equal(plainView.keyboardNav.displayedNeighbor(plainMap.nodes[2], 'ArrowUp')?.id, 'r2');
});


// Geometry written here on purpose (not ring.ringViolations): the check must not share code with what it checks.
const segHitsRect = (s, r) => {
  let t0 = 0, t1 = 1;
  const dx = s.x2 - s.x1, dy = s.y2 - s.y1;
  for (const [p, q] of [[-dx, s.x1 - r.x], [dx, r.x + r.w - s.x1], [-dy, s.y1 - r.y], [dy, r.y + r.h - s.y1]]) {
    if (p === 0) { if (q < 0) return false; continue; }
    const t = q / p;
    if (p < 0) { if (t > t1) return false; if (t > t0) t0 = t; } else { if (t < t0) return false; if (t < t1) t1 = t; }
  }
  return t0 <= t1;
};
const side = (a, b, c) => (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x);
const segCross = (s, u) => {
  const a = { x: s.x1, y: s.y1 }, b = { x: s.x2, y: s.y2 }, c = { x: u.x1, y: u.y1 }, d = { x: u.x2, y: u.y2 };
  return side(a, b, c) * side(a, b, d) < -1e-6 && side(c, d, a) * side(c, d, b) < -1e-6;
};
/** Ring cards (with anchors) against fixed lines: cards a line passes through, and ring lines that cross a fixed line. */
const againstFixed = (image, cards, fixed) => {
  const out = [];
  for (const c of cards) {
    const line = ring.ringLine(image, c.anchorX, c.anchorY, c);
    for (const f of fixed) {
      if (segHitsRect(f, c)) out.push(`${c.id} on a fixed line`);
      if (segCross(line, f)) out.push(`${c.id} crosses a fixed line`);
    }
  }
  return out;
};

// Review round 1, R1: topics that already stood on the map and are joined to anchors of the picture keep their place, so
// their lines are fixed; the ring is placed around them. The lines are checked as the view draws them (straight, to the facing edge).
test('R1 (L2 shape): existing cards above the picture with lines to it: no ring card on those lines, no crossing, nothing covered', () => {
  const rows = [['a1', 't1', [0.3, 0.12]], ['a2', 't2', [0.55, 0.2]], ['a3', 't3', [0.7, 0.15]], ['a4', 't4', [0.5, 0.6]], ['a5', 't5', [0.2, 0.8]]];
  const fixedRows = [['f1', 'e1', [0.4, 0.3]], ['f2', 'e2', [0.6, 0.3]]];
  const pic = picture(rows);
  for (const [anchor, topic, at] of fixedRows) {
    pic.anchors.push({ id: anchor, at: { kind: 'image-2d', x: at[0], y: at[1] } });
    pic.relations.push({ kind: 'supports', from: anchor, to: topic });
  }
  const map = doc([node('e1', null, 420, 40), node('e2', null, 760, 40), ...rows.map(r => node(r[1], null, 5000, 5000))], [pic]);
  // The way a reply with a new ring does it: only the ring is solved, the cards that were there stay.
  bare(map).mapLayout.solveRingsIn(map, { enlarge: true });
  const at = id => map.nodes.find(n => n.id === id);
  const image = imageOf(map);
  const fixed = fixedRows.map(([, topic, a]) => ring.ringLine(image, a[0], a[1], rect(at(topic))));
  const others = [rect(at('e1')), rect(at('e2'))];
  const bad = ring.ringViolations(image, ringStates(map, rows.map(r => r[1])), { memberCount: 5, fixedLines: fixed, others }).filter(v => v.code !== 'pairing');
  assert.deepEqual(plain(bad), []);
  assert.deepEqual(againstFixed(image, ringStates(map, rows.map(r => r[1])), fixed), [], 'independent check of the same lines');
  assert.deepEqual([at('e1').x, at('e1').y, at('e2').x, at('e2').y], [420, 40, 760, 40], 'existing cards do not move');
});

// Review round 1, M2: neighbouring ring cards with branches (the branches of one card used to land on the next card's).
test('M2: ring cards that each have 2 or 3 sub-topics (4 or 12 cards) overlap nothing, and no card sits on the picture', () => {
  for (const [members, children] of [[12, 1], [12, 2], [12, 3], [4, 2]]) {
    const rows = Array.from({ length: members }, (_, i) => [`a${i}`, `r${i}`, [0.2 + (0.6 * (i % 4)) / 3, 0.2 + (0.6 * Math.floor(i / 4)) / 2]]);
    const nodes = rows.map(r => node(r[1], null, 0, 0));
    for (const r of rows) for (let c = 0; c < children; c++) nodes.push(node(`${r[1]}_${c}`, r[1], 0, 0));
    const map = doc(nodes, [picture(rows, { x: 400, y: 300, w: 720, h: 533 })]);
    bare(map).mapLayout.arrangeAll(map);
    const rects = map.nodes.map(n => ({ id: n.id, ...rect(n) }));
    const pairs = [];
    for (let i = 0; i < rects.length; i++) for (let j = i + 1; j < rects.length; j++) if (hit(rects[i], rects[j])) pairs.push(`${rects[i].id}|${rects[j].id}`);
    assert.deepEqual(pairs, [], `${members} cards x ${children} children`);
    assert.deepEqual(rects.filter(r => hit(r, imageOf(map))).map(r => r.id), [], 'none on the picture');
  }
});

test('branch order: on each side of the picture the sub-topics of the cards follow the cards\' own order along that side, and nothing overlaps', () => {
  for (const [members, children] of [[12, 2], [4, 2]]) {
    const rows = Array.from({ length: members }, (_, i) => [`a${i}`, `r${i}`, [0.2 + (0.6 * (i % 4)) / 3, 0.2 + (0.6 * Math.floor(i / 4)) / 2]]);
    const nodes = rows.map(r => node(r[1], null, 0, 0));
    for (const r of rows) for (let c = 0; c < children; c++) nodes.push(node(`${r[1]}_${c}`, r[1], 0, 0));
    const map = doc(nodes, [picture(rows, { x: 400, y: 300, w: 720, h: 533 })]);
    bare(map).mapLayout.arrangeAll(map);
    const rects = map.nodes.map(n => ({ id: n.id, ...rect(n) }));
    for (let i = 0; i < rects.length; i++) for (let j = i + 1; j < rects.length; j++) assert.equal(hit(rects[i], rects[j]), false, `${rects[i].id}|${rects[j].id}`);
    const img = imageOf(map), mid = r => ({ x: r.x + r.w / 2, y: r.y + r.h / 2 });
    const bySide = { top: [], bottom: [], left: [], right: [] };
    for (const r of rows) {
      const c = mid(rects.find(x => x.id === r[1]));
      const dx = (c.x - (img.x + img.w / 2)) / img.w, dy = (c.y - (img.y + img.h / 2)) / img.h;
      bySide[Math.abs(dy) > Math.abs(dx) ? (dy < 0 ? 'top' : 'bottom') : (dx < 0 ? 'left' : 'right')].push(r[1]);
    }
    for (const [side, ids] of Object.entries(bySide)) {
      const axis = side === 'top' || side === 'bottom' ? 'x' : 'y';
      const at = id => mid(rects.find(x => x.id === id))[axis];
      const along = ids.map(id => ({ id, card: at(id), kids: Array.from({ length: children }, (_, c) => at(`${id}_${c}`)).reduce((a, b) => a + b, 0) / children })).sort((a, b) => a.card - b.card);
      for (let k = 1; k < along.length; k++) assert.ok(along[k - 1].kids < along[k].kids, `${members} cards, ${side}: ${along[k - 1].id} before ${along[k].id}`);
    }
  }
});

test('R1: one more ring member (placed alone, the others stay) is not put on or across the lines to the cards that stay', () => {
  const rows = [['a1', 't1', [0.3, 0.12]], ['a2', 't2', [0.7, 0.15]], ['a3', 't3', [0.5, 0.6]]];
  const fixedRows = [['f1', 'e1', [0.4, 0.3]], ['f2', 'e2', [0.6, 0.3]]];
  const pic = picture(rows);
  for (const [anchor, topic, at] of fixedRows) {
    pic.anchors.push({ id: anchor, at: { kind: 'image-2d', x: at[0], y: at[1] } });
    pic.relations.push({ kind: 'supports', from: anchor, to: topic });
  }
  const map = doc([node('e1', null, 420, 40), node('e2', null, 760, 40), ...rows.map(r => node(r[1], null, 5000, 5000))], [pic]);
  const view = bare(map);
  view.mapLayout.solveRingsIn(map, { enlarge: true });
  // The new member's anchor lies between the two lines, where its best slots are on them.
  map.nodes.push(node('t9', null, 5000, 5000));
  imageOf(map).anchors.push({ id: 'a9', at: { kind: 'image-2d', x: 0.5, y: 0.1 } });
  imageOf(map).relations.push({ kind: 'related', from: 'a9', to: 't9', ring: true });
  view.mapLayout.placeRingMember(map, 'img', 't9');
  const at = id => map.nodes.find(n => n.id === id);
  const image = imageOf(map);
  const fixed = fixedRows.map(([, topic, a]) => ring.ringLine(image, a[0], a[1], rect(at(topic))));
  const cards = [...rows.map(r => r[1]), 't9'].map(id => {
    const rel = image.relations.find(r => r.to === id);
    const a = image.anchors.find(x => x.id === rel.from).at;
    return { id, ...rect(at(id)), anchorX: a.x, anchorY: a.y };
  });
  assert.deepEqual(againstFixed(image, cards, fixed), []);
});

// B1 (review round 2): the ring is placed again after it moved off other cards, up to three times (map-layout-text.ts, solveRings).
// With two existing topics linked to the picture, the first position of a big ring lies on them and the next on them again.
const LV2 = [[0.37, 0.44], [0.45, 0.48], [0.52, 0.44], [0.51, 0.51], [0.61, 0.46], [0.32, 0.53], [0.39, 0.53], [0.6, 0.52], [0.585, 0.6], [0.33, 0.73], [0.32, 0.65], [0.47, 0.58]];
test('B1: with two existing topics linked to the picture, solving the ring again after it moved leaves no ring card on them and none on another', () => {
  const [i, j] = [0, 8];
  const rows = LV2.map((at, k) => [`a${k}`, `t${k}`, at]);
  const ringRows = rows.filter((_, k) => k !== i && k !== j);
  const pic = picture(ringRows, { x: -260, y: 429.6, w: 720, h: 532.8 });
  for (const [k, topic] of [[i, 'e1'], [j, 'e2']]) {
    pic.anchors.push({ id: rows[k][0], at: { kind: 'image-2d', x: rows[k][2][0], y: rows[k][2][1] } });
    pic.relations.push({ kind: 'related', from: rows[k][0], to: topic });
  }
  const map = doc([node('e1', null, 0, 0), node('e2', null, 360, 0), ...ringRows.map(r => node(r[1], null, 5000, 5000))], [pic]);
  bare(map).mapLayout.solveRingsIn(map, { enlarge: false });
  const rects = map.nodes.map(n => ({ id: n.id, ...rect(n) }));
  for (let a = 0; a < rects.length; a++) for (let b = a + 1; b < rects.length; b++) assert.equal(hit(rects[a], rects[b]), false, `${rects[a].id}|${rects[b].id}`);
  for (const r of rects) assert.equal(hit(r, imageOf(map)), false, `${r.id} is clear of the picture`);
});

// ---- Image root (A2a): the root card is the picture's 44 px bar; layout and obstacles see it as that box --------------------
test('image root: a root topic is the bar of its picture for every box taken (720 and 200 wide), other cards keep their stored box', () => {
  for (const w of [720, 200]) {
    const map = doc([node('r', null, 0, 0), node('root', 'r', 9, 9, { width: 560 }), node('p1', 'root', 900, 40)], [picture([['a1', 'p1', [0.5, 0.5]]], { topicId: 'root', x: 400, y: 300, w })]);
    const view = bare(map, { root: 999, p1: 120 });
    assert.deepEqual(plain(view.mapLayout.topicBox(map.nodes[1])), { x: 400, y: 256, w, h: 44 }, `${w}: stored position, width and measured height do not count`);
    assert.deepEqual(plain(view.mapLayout.topicBox(map.nodes[2])), { x: 900, y: 40, w: 280, h: 120 });
    assert.equal(view.mapLayout.imageRootBox('p1'), undefined);
  }
});

test('image root: a map without topicId gives every card its stored box, as before', () => {
  const map = doc(tree(), [picture(RING)]);
  const view = bare(map);
  for (const n of map.nodes) assert.deepEqual(plain(view.mapLayout.topicBox(n)), { x: n.x, y: n.y, w: 280, h: 120 });
});

test('image root: a pass over every card looks the roots up once, not once per card', () => {
  const nodes = [node('r', null, 0, 0), node('root', 'r', 0, 0)];
  for (let i = 0; i < 40; i++) nodes.push(node(`n${i}`, 'r', 900 + i, 40));
  const map = doc(nodes, [picture([['a1', 'n0', [0.5, 0.5]]], { topicId: 'root' })]);
  const view = bare(map);
  let lookups = 0;
  const rootsOf = view.mapLayout.rootsOf.bind(view.mapLayout);
  view.mapLayout.rootsOf = (...args) => { lookups++; return rootsOf(...args); };
  const obstacles = view.mapLayout.ringObstacles(map, 'img', new Set());
  assert.equal(obstacles.length, 42);
  assert.ok(obstacles.some(o => o.h === 44 && o.w === 720), 'the bar is an obstacle at its own size');
  assert.equal(lookups, 1);
});

test('image root keys: the parts (every child of the root, with or without an anchor) walk the ring by membership; the bar is their parent: a part goes to the bar and the bar goes back to a part', () => {
  const rows = MANY.slice(0, 8), anchored = rows.map(r => r[1]), ids = [...anchored, 'loose'];
  // 'loose' is a child of the root with no anchor of its own (a part on the picture's virtual anchor); 'm0-k' hangs under a part, so it is no part.
  const map = doc([node('r', null, 80, 80), node('root', 'r', 400, 80), node('loose', 'root', 5000, 5000), ...anchored.map(id => node(id, 'root', 5000, 5000)), node('m0-k', 'm0', 5000, 5000)],
    [picture(rows, { topicId: 'root' })]);
  bare(map).mapLayout.arrangeAll(map);
  const view = keyView(map);
  const image = imageOf(map);
  const at = id => map.nodes.find(n => n.id === id);
  const sideOf = id => ring.ringSide(image, rect(at(id)));
  const OUT = { top: 'ArrowUp', bottom: 'ArrowDown', left: 'ArrowLeft', right: 'ArrowRight' };
  for (const start of ids) {
    const seen = [start];
    let here = start;
    for (let step = 1; step < ids.length; step++) {
      const next = view.keyboardNav.displayedNeighbor(at(here), FORWARD[sideOf(here)]);
      assert.ok(next && ids.includes(next.id), `${start}: step ${step} stays on the ring (got ${next?.id})`);
      seen.push(next.id); here = next.id;
    }
    assert.equal(new Set(seen).size, ids.length, `${start}: every part exactly once, neither the bar nor a part's child`);
    assert.equal(view.keyboardNav.displayedNeighbor(at(here), FORWARD[sideOf(here)]).id, start, `${start}: the walk closes`);
  }
  for (const id of ids) {
    assert.equal(view.keyboardNav.displayedNeighbor(at(id), BACK[OUT[sideOf(id)]])?.id, 'root', `${id}: the way back along its outward arrow is the bar`);
  }
  assert.ok(ids.includes(view.keyboardNav.displayedNeighbor(at('root'), 'ArrowRight')?.id), 'from the bar a child key reaches a part');
  const kid = at('m0-k'), outward = OUT[sideOf('m0')];
  assert.equal(view.keyboardNav.displayedNeighbor(at('m0'), outward)?.id, 'm0-k', 'a part still goes to its own child with the outward arrow');
  assert.equal(view.keyboardNav.displayedNeighbor(kid, BACK[outward])?.id, 'm0', 'and back');
});

test('image root keys (finding 5): from the bar each arrow goes to the part on that side of the picture, nearest the middle of that side; the usual walk leaves the ring only when no part lies there', () => {
  const map = doc([node('r', null, 80, 80), node('root', 'r', 400, 80), node('r2', null, 90, 900), ...MANY.map(row => node(row[1], 'root', 5000, 5000))],
    [picture(MANY, { topicId: 'root' })]);
  bare(map).mapLayout.arrangeAll(map);
  map.nodes.push(node('other-bar', null, 0, 0));
  const view = keyView(map);
  const image = imageOf(map);
  const parts = map.nodes.filter(n => n.parentId === 'root');
  const centre = n => ({ x: n.x + 140, y: n.y + 60 });
  const SIDE = { ArrowLeft: 'left', ArrowRight: 'right', ArrowUp: 'top', ArrowDown: 'bottom' };
  const mid = { x: image.x + image.w / 2, y: image.y + image.h / 2 };
  for (const [key, side] of Object.entries(SIDE)) {
    const there = parts.filter(n => ring.ringSide(image, rect(n)) === side);
    const gap = n => (side === 'left' || side === 'right' ? Math.abs(centre(n).y - mid.y) : Math.abs(centre(n).x - mid.x));
    const want = there.sort((a, b) => gap(a) - gap(b))[0];
    assert.ok(want, `${key}: the ring has a part on that side of the picture`);
    assert.equal(view.keyboardNav.displayedNeighbor(map.nodes.find(n => n.id === 'root'), key)?.id, want.id, `${key}: the part nearest the middle of that side`);
  }
  // Every part is left of and below the bar's middle: Left finds one; Up has none that way, so the usual walk applies (the bar has no sibling above).
  const left = doc([node('r', null, 80, 80), node('root', 'r', 400, 80), node('r2', null, 90, 900), node('p1', 'root', 0, 400), node('p2', 'root', 0, 700)], [picture([['a1', 'p1', [0.1, 0.5]], ['a2', 'p2', [0.1, 0.6]]], { topicId: 'root' })]);
  const leftView = keyView(left);
  const root = left.nodes.find(n => n.id === 'root');
  assert.ok(['p1', 'p2'].includes(leftView.keyboardNav.displayedNeighbor(root, 'ArrowLeft')?.id), 'Left: a part');
  assert.equal(leftView.keyboardNav.displayedNeighbor(root, 'ArrowUp'), undefined, 'Up with no part above: the usual walk');
});

test('image root edge entry (finding b): it keeps its size at every zoom, so it covers no part at 100%, 63% and the lowest zoom', () => {
  const css = require('node:fs').readFileSync(require('node:path').join(__dirname, '..', 'styles.css'), 'utf8').split('\n');
  const rootRule = css.find(line => line.startsWith('.vam-view .vam-node.is-image-root > .vam-card-edge.is-edge-up'));
  const own = rootRule.match(/[{; ]scale: ([\d.]+);/);
  // An ordinary entry grows by 1/zoom (styles.css: scale: max(1, calc(1 / var(--vam-zoom)))); the root's own rule decides when it sets a scale.
  const scaleAt = zoom => (own ? Number(own[1]) : Math.max(1, 1 / zoom));
  for (const w of [720, 200]) {
    const map = doc([node('r', null, 80, 80), node('root', 'r', 400, 80), ...MANY.map(r => node(r[1], 'root', 5000, 5000))], [picture(MANY, { topicId: 'root', w })]);
    bare(map).mapLayout.arrangeAll(map);
    const bar = bare(map).mapLayout.imageRootBox('root');
    for (const zoom of [1, 0.63, 0.25]) {
      const k = scaleAt(zoom);
      // Centred on the bar, bottom 2 px into its top border; the scale grows it right and up from its bottom-left corner.
      const pill = { x: bar.x + bar.w / 2 - 70, y: bar.y + 2 - 22 * k, w: 140 * k, h: 22 * k };
      for (const n of map.nodes.filter(item => item.parentId === 'root')) assert.equal(hit(pill, rect(n)), false, `${w} at ${zoom * 100}%: the entry covers ${n.id}`);
    }
  }
});

// ---- Image root: the "+ Topic card" entry (finding 3) -------------------------------------------------------------------------
test('image root edge entry: it sits above the bar (the ring margin), so it covers no part of the ring; wide and narrow pictures, 12 parts; an ordinary card keeps its side', () => {
  const PILL = { w: 140, up: 20, down: 2 };
  for (const w of [720, 200]) {
    const map = doc([node('r', null, 80, 80), node('root', 'r', 400, 80), ...MANY.map(r => node(r[1], 'root', 5000, 5000))], [picture(MANY, { topicId: 'root', w })]);
    bare(map).mapLayout.arrangeAll(map);
    const view = bare(map);
    assert.equal(view.edgeSideOf(map.nodes[1]), 'up', `${w}: the root's entry is above the bar`);
    const bar = view.mapLayout.imageRootBox('root');
    // The entry is centred on the bar and reaches 20 px above it (the 64 px ring margin less the 44 px bar) and 2 px into its top border.
    const pill = { x: bar.x + bar.w / 2 - PILL.w / 2, y: bar.y - PILL.up, w: PILL.w, h: PILL.up + PILL.down };
    for (const n of map.nodes.filter(item => item.parentId === 'root')) assert.equal(hit(pill, rect(n)), false, `${w}: the entry covers ${n.id}`);
    assert.equal(hit(pill, imageOf(map)), false, `${w}: the entry is off the picture and its anchors`);
  }
  const plainMap = doc([node('r', null, 80, 80), node('c', 'r', 400, 80)], []);
  assert.equal(bare(plainMap).edgeSideOf(plainMap.nodes[1]), 'right', 'an ordinary card keeps the side its branches grow to');
});

// Real shape (smoke B1): the 背部伸展 picture, 720x459, 12 parts of 200 px cards placed by the ring solver itself.
const REAL = [
  ['a0', 'q0', [0.08, 0.2]], ['a1', 'q1', [0.06, 0.5]], ['a2', 'q2', [0.1, 0.8]],
  ['a3', 'q3', [0.92, 0.2]], ['a4', 'q4', [0.94, 0.5]], ['a5', 'q5', [0.9, 0.8]],
  ['a6', 'q6', [0.3, 0.06]], ['a7', 'q7', [0.7, 0.08]],
  ['a8', 'q8', [0.2, 0.94]], ['a9', 'q9', [0.4, 0.92]], ['a10', 'q10', [0.6, 0.94]], ['a11', 'q11', [0.8, 0.92]]
];
test('image root keys (smoke B1): on a 720x459 picture with 12 parts on all four sides, each arrow from the bar goes to the middle part of that side of the picture, and the opposite key comes back', () => {
  const map = doc([node('r', null, 80, 80), node('root', 'r', 400, 80), ...REAL.map(row => node(row[1], 'root', 5000, 5000, { width: 200 }))],
    [picture(REAL, { topicId: 'root', h: 459 })]);
  const heights = Object.fromEntries(REAL.map(r => [r[1], 96]));
  bare(map, heights).mapLayout.arrangeAll(map);
  const view = keyView(map);
  Object.assign(view.mapLayout, { cardHeightOf: id => heights[id] ?? 120 });
  const image = imageOf(map);
  const at = id => map.nodes.find(n => n.id === id);
  const sideOf = id => ring.ringSide(image, rect(at(id), 96));
  const count = side => REAL.filter(r => sideOf(r[1]) === side).length;
  assert.deepEqual(['left', 'right', 'top', 'bottom'].map(count), [3, 3, 2, 4], 'the fixture is the real shape: 3 left, 3 right, 2 above, 4 below');
  const KEY = { ArrowLeft: 'left', ArrowRight: 'right', ArrowUp: 'top', ArrowDown: 'bottom' };
  for (const [key, side] of Object.entries(KEY)) {
    const along = id => side === 'left' || side === 'right' ? at(id).y + 48 : at(id).x + 100;
    const onSide = REAL.map(r => r[1]).filter(id => sideOf(id) === side);
    const mid = side === 'left' || side === 'right' ? image.y + image.h / 2 : image.x + image.w / 2;
    const want = onSide.sort((a, b) => Math.abs(along(a) - mid) - Math.abs(along(b) - mid))[0];
    const got = view.keyboardNav.displayedNeighbor(at('root'), key);
    assert.equal(got?.id, want, `${key}: the part nearest the middle of the ${side} side`);
    assert.equal(view.keyboardNav.displayedNeighbor(at(got.id), BACK[key])?.id, 'root', `${key}: the opposite key from ${got.id} comes back to the bar`);
  }
});
