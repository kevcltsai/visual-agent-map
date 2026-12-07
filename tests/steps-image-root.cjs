// Image root (A1): one ordinary topic stands for an annotated picture (`topicId`); its children are the parts.
// Data cleanup, ring membership, docking of the root card, layout with a root, conversion of older pictures, copy.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { load, fixture } = require('./support.cjs');
const ci = load('experiences/visual-map/canvas-items.ts');
const ir = load('experiences/visual-map/image-root.ts');
const ring = load('experiences/visual-map/image-ring.ts');
const mm = load('map-model.ts');
const layout = load('map-layout-text.ts');
const ac = load('experiences/visual-map/anchor-context.ts');
const graph = load('map-graph.ts');
const plain = value => JSON.parse(JSON.stringify(value));
const deepFreeze = value => { if (value && typeof value === 'object') { Object.values(value).forEach(deepFreeze); Object.freeze(value); } return value; };

const node = (id, parentId = null, extra = {}) => ({ id, path: `${id}.md`, parentId, x: 0, y: 0, collapsed: false, ...extra });
const anchor = (id, x = 0.5, y = 0.5) => ({ id, at: { kind: 'image-2d', x, y } });
const rel = (from, to, extra = {}) => ({ kind: 'related', from, to, ...extra });
const pic = (over = {}) => ({ id: 'g1', kind: 'annotated-image', path: 'a.png', x: 100, y: 300, w: 720, h: 512, anchors: [], ...over });
const mapText = doc => '```agent-map\n' + JSON.stringify(doc, null, 2) + '\n```';
const doc = (nodes, items) => ({ id: 'm', title: 't', version: 1, nodes, viewport: { x: 0, y: 0, zoom: 1 }, canvasItems: items });
const sanitize = raw => plain(ci.sanitizeCanvasItems(raw));
const quiet = fn => { const w = console.warn; console.warn = () => {}; try { return fn(); } finally { console.warn = w; } };

// A rooted picture: root `root`, three parts, two with an anchor and one without.
const rooted = () => ({
  nodes: [node('root'), node('p1', 'root'), node('p2', 'root'), node('p3', 'root'), node('other')],
  items: [pic({ topicId: 'root', anchors: [anchor('a1', 0.2, 0.3), anchor('a2', 0.8, 0.3)], relations: [rel('a1', 'p1'), rel('a2', 'p2', { ring: true })] })]
});

test('CE1: a malformed topicId is dropped on read, a good one is kept, key order and absence stay as before', () => {
  assert.equal(sanitize([pic({ topicId: 'root' })])[0].topicId, 'root');
  for (const bad of ['bad id', '', 7, null, {}, 'x'.repeat(65)]) assert.equal('topicId' in sanitize([pic({ topicId: bad })])[0], false, String(bad));
  const plainItems = [pic({ note: 'n', relations: [rel('a1', 't1')], anchors: [anchor('a1')] })];
  assert.equal(JSON.stringify(sanitize(plainItems)), JSON.stringify(plainItems), 'no topicId: same bytes');
});

test('CE1: two pictures naming the same topic: the first keeps it, the map still opens', () => {
  const items = sanitize([pic({ id: 'g1', topicId: 'root' }), pic({ id: 'g2', topicId: 'root' }), pic({ id: 'g3', topicId: 'other' })]);
  assert.deepEqual(items.map(i => i.topicId), ['root', undefined, 'other']);
  const opened = quiet(() => mm.parseMap(mapText(doc([node('root'), node('other')], [pic({ id: 'g1', topicId: 'root' }), pic({ id: 'g2', topicId: 'root' })])), () => {}));
  assert.deepEqual(plain(opened.canvasItems).map(i => i.topicId), ['root', undefined]);
});

test('CE1: a topicId that names no topic is cleared when the map is read; nothing else is lost', () => {
  const warns = [];
  const opened = mm.parseMap(mapText(doc([node('t1')], [pic({ topicId: 'ghost', anchors: [anchor('a1')], relations: [rel('a1', 't1')] })])), (l, m) => warns.push(m));
  const image = plain(opened.canvasItems[0]);
  assert.equal('topicId' in image, false);
  assert.deepEqual(image.relations, [rel('a1', 't1')]);
  assert.equal(warns.length, 1);
  const kept = mm.parseMap(mapText(doc([node('t1')], [pic({ topicId: 't1' })])), () => {});
  assert.equal(kept.canvasItems[0].topicId, 't1');
  assert.deepEqual(ci.pruneAnnotatedImages([pic({ topicId: 't1' })], new Set(['t1'])).dropped, 0);
});

test('a map without topicId serialises byte for byte as before and ring membership is the old rule', () => {
  const legacy = doc([node('t1'), node('t2'), node('t3', 't1')], [pic({ anchors: [anchor('a1'), anchor('a2')], relations: [rel('a1', 't1', { ring: true }), rel('a2', 't3', { ring: true })] })]);
  const text = mm.serializeMap(mm.parseMap(mapText(legacy), () => {}));
  assert.ok(!text.includes('topicId'));
  assert.equal(text, mm.serializeMap(mm.parseMap(text, () => {})));
  assert.deepEqual(plain(ring.ringMembers(legacy.canvasItems, legacy.nodes)).map(m => m.topicId), ['t1'], 'only a parentless topic');
  assert.equal(ir.imageRoots(legacy.canvasItems, legacy.nodes).size, 0);
  const nodes = deepFreeze(plain(legacy.nodes));
  assert.equal(ir.dockImageRoots(nodes, legacy.canvasItems), nodes, 'docking returns the same array');
  assert.deepEqual([...layout.ringTreeIds(legacy.nodes, legacy.canvasItems)].sort(), ['t1', 't3']);
});

test('ring membership with a root: parts join, with their anchor or the virtual one; the root is no member', () => {
  const { nodes, items } = rooted();
  const members = plain(ring.ringMembers(items, nodes));
  assert.deepEqual(members.map(m => m.topicId), ['p1', 'p2', 'p3']);
  assert.deepEqual(members[0], { imageId: 'g1', topicId: 'p1', anchorId: 'a1', x: 0.2, y: 0.3 }, 'an anchor relation without ring still anchors a part');
  assert.equal(members[1].anchorId, 'a2');
  assert.deepEqual(members[2], { imageId: 'g1', topicId: 'p3', x: 0.5, y: 1 }, 'no anchor: the middle of the lower edge');
  assert.equal(ring.ringMembers(items, nodes).some(m => m.topicId === 'root'), false);
  const noRoot = items.map(i => { const { topicId, ...rest } = i; return rest; });
  assert.deepEqual(plain(ring.ringMembers(noRoot, nodes).map(m => m.topicId)), [], 'without topicId a child with a ring relation is not a member');
});

test('CE2: a part dragged out from under the root leaves the ring, its anchor line stays in the data', () => {
  const { nodes, items } = rooted();
  const dragged = nodes.map(n => (n.id === 'p1' ? { ...n, parentId: null } : n));
  assert.deepEqual(plain(ring.ringMembers(items, dragged).map(m => m.topicId)), ['p2', 'p3'], 'p1 is parentless without a ring flag: a plain topic');
  const moved = nodes.map(n => (n.id === 'p2' ? { ...n, parentId: 'other' } : n));
  assert.deepEqual(plain(ring.ringMembers(items, moved).map(m => m.topicId)), ['p1', 'p3']);
  assert.deepEqual(plain(items[0].relations.map(r => r.to)), ['p1', 'p2'], 'the anchor relations are untouched');
  assert.equal(layout.ringTreeIds(moved, items).has('p2'), false);
});

test('CE2: a part dragged out with a ring flag and no parent is a ring member of the old kind', () => {
  const { nodes, items } = rooted();
  const dragged = nodes.map(n => (n.id === 'p2' ? { ...n, parentId: null } : n));
  assert.deepEqual(plain(ring.ringMembers(items, dragged).map(m => m.topicId)), ['p1', 'p2', 'p3'], 'p2 is parentless with ring:true: a member of the old kind');
});

test('CE4: deleting a topic: the root loses only the link, the picture stays; a deleted part keeps the root', () => {
  const { nodes, items } = rooted();
  const map = plain({ ...doc(nodes, items) });
  assert.deepEqual(plain(mm.removeRelationsForTopics(map, ['root'])), { droppedAnchorRelations: 0 });
  assert.equal('topicId' in map.canvasItems[0], false);
  assert.equal(map.canvasItems[0].relations.length, 2, 'the relations to the parts stay');
  const second = plain(doc(nodes, items));
  mm.removeRelationsForTopics(second, ['p1']);
  assert.equal(second.canvasItems[0].topicId, 'root');
  assert.deepEqual(second.canvasItems[0].relations.map(r => r.to), ['p2']);
  const removed = ci.removeAnchorRelationsForTopics(items, new Set(['root']));
  assert.equal(removed.unlinked, 1);
});

test('CE4: merging the root into another topic points the picture at the keeper; two pictures cannot end up on one', () => {
  const { nodes, items } = rooted();
  const map = plain(doc(nodes, items));
  mm.retargetRelationsToTopic(map, ['root'], 'other');
  assert.equal(map.canvasItems[0].topicId, 'other');
  const two = plain(doc(nodes, [pic({ id: 'g1', topicId: 'root' }), pic({ id: 'g2', topicId: 'other' })]));
  mm.retargetRelationsToTopic(two, ['root'], 'other');
  assert.deepEqual(two.canvasItems.map(i => i.topicId), ['other', undefined], 'the first picture keeps it');
  const untouched = plain(doc(nodes, items));
  mm.retargetRelationsToTopic(untouched, ['p3'], 'p1');
  assert.deepEqual(untouched.canvasItems, plain(items));
});

test('CE4: duplicating a map points topicId at the copied topic and the picture keeps its anchors', async () => {
  const { repo } = fixture('en');
  const mapPath = await repo.createMap('Root');
  const map = await repo.readMap(mapPath);
  const r = await repo.createNote('R', 'm', map, mapPath, 'workspace'), a = await repo.createNote('A', 'm', map, mapPath, 'workspace');
  r.parentId = null; a.parentId = r.id; map.nodes.push(r, a);
  map.canvasItems = [pic({ topicId: r.id, anchors: [anchor('p1')], relations: [rel('p1', a.id, { ring: true })] })];
  await repo.saveMap(mapPath, map);
  const copy = await repo.readMap(await repo.duplicateMap(mapPath, 'Root copy'));
  const [cr, ca] = ['R', 'A'].map(t => copy.nodes.find(n => n.path.includes(`/${t}`)));
  assert.ok(cr && ca && cr.id !== r.id);
  assert.equal(copy.canvasItems[0].topicId, cr.id);
  assert.equal(copy.canvasItems[0].relations[0].to, ca.id);
  assert.equal((await repo.readMap(mapPath)).canvasItems[0].topicId, r.id, 'the source is not changed');
});

test('docking: the root card is exactly the picture wide and sits on its top edge; no width is stored (the rule changed in A2a: A1 clamped it to 560 and stored a width)', () => {
  const image = pic({ x: 100, y: 300, w: 720 });
  assert.deepEqual(plain(ir.imageRootBar(image)), { x: 100, y: 300 - ir.IMAGE_ROOT_BAR_HEIGHT, width: 720, height: 44 });
  assert.equal(ir.IMAGE_ROOT_BAR_HEIGHT, 44);
  assert.ok(ir.IMAGE_ROOT_BAR_HEIGHT < ring.RING_MARGIN, 'the bar stays inside the ring margin, so no slot moves');
  assert.deepEqual(plain(ir.imageRootBar(pic({ x: 10, y: 5.5, w: 400 }))), { x: 10, y: 5.5 - 44, width: 400, height: 44 });
  assert.deepEqual(plain(ir.imageRootBar(pic({ x: 10, w: 200 }))), { x: 10, y: 256, width: 200, height: 44 }, 'a narrow picture gets a narrow bar, not the card minimum');
  const { nodes, items } = rooted();
  const docked = ir.dockImageRoots(deepFreeze(plain(nodes)), items);
  const root = docked.find(n => n.id === 'root');
  assert.deepEqual([root.x, root.y], [100, 256]);
  assert.equal('width' in root, false, 'no width is stored on an image root');
  assert.deepEqual(plain(docked.filter(n => n.id !== 'root')), plain(nodes.filter(n => n.id !== 'root')), 'other cards are untouched');
  const stored = ir.dockImageRoots([node('root', null, { x: 100, y: 256, width: 560 })], [pic({ topicId: 'root' })]);
  assert.equal('width' in stored[0], false, 'a width that an older docking stored is dropped');
  const again = ir.dockImageRoots(docked, items);
  assert.equal(again, docked, 'docking an already docked root changes nothing');
});
function CARD_STD() { return graph.CARD_WIDTH; }

test('layout: solving the rings docks the root, puts the parts around the picture and keeps the tree out of the way', () => {
  const nodes = [node('top'), node('root', 'top', { x: 5000, y: 5000 }), node('p1', 'root', { x: 5000, y: 5000 }), node('p2', 'root', { x: 5000, y: 5000 }), node('p3', 'root', { x: 5000, y: 5000 }), node('c1', 'top', { x: 400, y: 80 })];
  const items = [pic({ topicId: 'root', x: 100, y: 600, anchors: [anchor('a1', 0.2, 0.3), anchor('a2', 0.8, 0.3)], relations: [rel('a1', 'p1', { ring: true }), rel('a2', 'p2', { ring: true })] })];
  assert.deepEqual([...layout.ringTreeIds(nodes, items)].sort(), ['p1', 'p2', 'p3', 'root']);
  const out = layout.solveRings(nodes, items, () => 120, undefined, 'right', {});
  const image = out.items[0];
  const bar = ir.imageRootBar(image);
  const root = out.nodes.find(n => n.id === 'root');
  assert.deepEqual([root.x, root.y], [bar.x, bar.y], 'the root card follows the picture, wherever the picture ended up');
  const cards = ['p1', 'p2', 'p3'].map(id => out.nodes.find(n => n.id === id));
  const state = (n, id, at) => ({ id, x: n.x, y: n.y, w: 280, h: 120, anchorX: at[0], anchorY: at[1] });
  const violations = ring.ringViolations(image, [state(cards[0], 'p1', [0.2, 0.3]), state(cards[1], 'p2', [0.8, 0.3]), state(cards[2], 'p3', [0.5, 1])], { memberCount: 3 });
  assert.deepEqual(plain(violations).filter(v => v.code !== 'pairing'), []);
  const barRect = { x: root.x, y: root.y, w: image.w, h: ir.IMAGE_ROOT_BAR_HEIGHT };
  for (const c of cards) assert.ok(!(c.x < barRect.x + barRect.w && barRect.x < c.x + 280 && c.y < barRect.y + barRect.h && barRect.y < c.y + 120), `${c.id} is clear of the bar`);
  assert.deepEqual(plain(out.nodes.filter(n => ['top', 'c1'].includes(n.id))), plain(nodes.filter(n => ['top', 'c1'].includes(n.id))), 'the tree stays put');
});

test('layout: a picture with a root and no parts yet is still docked', () => {
  const nodes = [node('top'), node('root', 'top', { x: 9, y: 9 })];
  const items = [pic({ topicId: 'root', x: 100, y: 600 })];
  assert.equal(layout.ringTreeIds(nodes, items).has('root'), true);
  const out = layout.arrangeMapWithRings(nodes, items, undefined, () => 120, 'right', {});
  const bar = ir.imageRootBar(out.items[0]);
  const root = out.nodes.find(n => n.id === 'root');
  assert.deepEqual([root.x, root.y], [bar.x, bar.y]);
});

test('layout: a card added directly under the root is one more part and the ring is solved again; deeper cards climb to their part', () => {
  const { nodes, items } = rooted();
  const placed = layout.arrangeMapWithRings(nodes, items, undefined, () => 120, 'right', {});
  const withNew = [...placed.nodes, node('p4', 'root', { x: 7777, y: 7777 })];
  const out = layout.arrangeNewBranchWithRings(withNew, placed.items, 'root', new Set(['p4']), () => 120, undefined, 'right');
  const added = out.nodes.find(n => n.id === 'p4');
  assert.notDeepEqual([added.x, added.y], [7777, 7777], 'the new part was placed around the picture');
  const image = out.items[0];
  const cards = ring.ringMembers(out.items, out.nodes);
  assert.equal(cards.length, 4);
  const deeper = [...placed.nodes, node('s1', 'p1', { x: 1, y: 1 })];
  const sub = layout.arrangeNewBranchWithRings(deeper, placed.items, 'p1', new Set(['s1']), () => 120, undefined, 'right');
  assert.ok(sub.nodes.find(n => n.id === 's1') && image);
  assert.deepEqual(plain(sub.nodes.filter(n => n.id !== 's1')), plain(deeper.filter(n => n.id !== 's1')), 'nothing else moves');
});

test('CE5 (pure): converting several ring roots plans a new root over them and the inputs are never changed', () => {
  const nodes = deepFreeze([node('t1'), node('t2'), node('t3'), node('free'), node('t4')]);
  const items = deepFreeze([pic({ anchors: [anchor('a1'), anchor('a2'), anchor('a3'), anchor('a4')], relations: [rel('a1', 't1', { ring: true }), rel('a2', 't2', { ring: true }), rel('a3', 't3', { ring: true })] })]);
  const before = JSON.stringify([nodes, items]);
  const plan = ir.planImageRootConversion(items, nodes, 'g1');
  assert.deepEqual(plain(plan), { kind: 'create', imageId: 'g1', children: ['t1', 't2', 't3'] });
  const made = [...nodes, node('newroot')];
  const done = ir.applyImageRootConversion(items, made, plan, 'newroot');
  assert.equal(done.items[0].topicId, 'newroot');
  assert.deepEqual(plain(done.nodes.filter(n => n.parentId === 'newroot').map(n => n.id)), ['t1', 't2', 't3']);
  assert.equal(done.nodes.find(n => n.id === 'free').parentId, null, 'an unlinked root stays where it was');
  assert.equal(JSON.stringify([nodes, items]), before, 'nothing is changed in place: undo is the old values');
  assert.deepEqual(plain(ring.ringMembers(done.items, done.nodes).map(m => m.topicId)), ['t1', 't2', 't3']);
  const missing = ir.applyImageRootConversion(items, nodes, plan, 'not-there');
  assert.deepEqual(plain(missing), { items: plain(items), nodes: plain(nodes) }, 'a root that was not written means no half conversion');
});

test('CE5 (pure): parts already under one parent: that parent becomes the root and the relations become ring relations', () => {
  const nodes = deepFreeze([node('cow'), node('rib', 'cow'), node('loin', 'cow'), node('x')]);
  const items = deepFreeze([pic({ anchors: [anchor('a1'), anchor('a2')], relations: [rel('a1', 'rib'), rel('a2', 'loin')] })]);
  const plan = ir.planImageRootConversion(items, nodes, 'g1');
  assert.deepEqual(plain(plan), { kind: 'adopt', imageId: 'g1', rootId: 'cow' });
  const done = ir.applyImageRootConversion(items, nodes, plan);
  assert.equal(done.items[0].topicId, 'cow');
  assert.ok(done.items[0].relations.every(r => r.ring === true));
  assert.deepEqual(plain(done.nodes), plain(nodes), 'no topic is moved');
  assert.deepEqual(plain(ring.ringMembers(done.items, done.nodes).map(m => m.topicId)), ['rib', 'loin']);
  const twoRoots = ir.planImageRootConversion([pic({ id: 'g0', topicId: 'cow' }), ...items], nodes, 'g1');
  assert.deepEqual(plain(twoRoots), { kind: 'none', reason: 'taken' });
});

test('CE5 (pure): no linked parts, a picture that already has a root, scattered parts and an unknown picture: no conversion', () => {
  const nodes = [node('t1'), node('t2', 'x1'), node('x1'), node('t3', 'x2'), node('x2')];
  const bare = [pic({ anchors: [anchor('a1')] })];
  assert.deepEqual(plain(ir.planImageRootConversion(bare, nodes, 'g1')), { kind: 'none', reason: 'no-parts' });
  assert.deepEqual(plain(ir.planImageRootConversion([pic()], nodes, 'g1')), { kind: 'none', reason: 'no-parts' });
  const dangling = [pic({ anchors: [anchor('a1')], relations: [rel('a1', 'ghost')] })];
  assert.deepEqual(plain(ir.planImageRootConversion(dangling, nodes, 'g1')), { kind: 'none', reason: 'no-parts' });
  const scattered = [pic({ anchors: [anchor('a1'), anchor('a2')], relations: [rel('a1', 't2'), rel('a2', 't3')] })];
  assert.deepEqual(plain(ir.planImageRootConversion(scattered, nodes, 'g1')), { kind: 'none', reason: 'scattered' });
  const has = [pic({ topicId: 't1', anchors: [anchor('a1')], relations: [rel('a1', 't2')] })];
  assert.deepEqual(plain(ir.planImageRootConversion(has, nodes, 'g1')), { kind: 'none', reason: 'already' });
  assert.deepEqual(plain(ir.planImageRootConversion(bare, nodes, 'zz')), { kind: 'none', reason: 'missing' });
  const none = ir.applyImageRootConversion(bare, nodes, { kind: 'none', reason: 'no-parts' });
  assert.deepEqual(plain(none), { items: plain(bare), nodes: plain(nodes) });
});

test('CE5 (pure): the real shapes. Two pictures in one map convert separately; 12 ring roots in a big map; 11 parts under one parent', () => {
  // 背部伸展: 17 parentless topics, two pictures with 12 and 5 ring anchors.
  const topics = Array.from({ length: 17 }, (_, i) => node(`t${i}`));
  const first = pic({ id: 'g1', anchors: Array.from({ length: 12 }, (_, i) => anchor(`a${i}`)), relations: Array.from({ length: 12 }, (_, i) => rel(`a${i}`, `t${i}`, { ring: true })) });
  const second = pic({ id: 'g2', anchors: Array.from({ length: 5 }, (_, i) => anchor(`b${i}`)), relations: Array.from({ length: 5 }, (_, i) => rel(`b${i}`, `t${12 + i}`, { ring: true })) });
  const back = [first, second];
  assert.equal(ir.planImageRootConversion(back, topics, 'g1').children.length, 12);
  assert.equal(ir.planImageRootConversion(back, topics, 'g2').children.length, 5);
  const afterFirst = ir.applyImageRootConversion(back, [...topics, node('r1')], ir.planImageRootConversion(back, topics, 'g1'), 'r1');
  assert.equal(ir.planImageRootConversion(afterFirst.items, afterFirst.nodes, 'g2').children.length, 5, 'the second picture is unaffected');
  // 牛肉各部位熱量: 60 topics, 12 roots, 13 anchors (12 ring, one not linked).
  const big = [...Array.from({ length: 12 }, (_, i) => node(`r${i}`)), ...Array.from({ length: 48 }, (_, i) => node(`c${i}`, `r${i % 12}`))];
  const beef = [pic({ anchors: Array.from({ length: 13 }, (_, i) => anchor(`a${i}`)), relations: Array.from({ length: 12 }, (_, i) => rel(`a${i}`, `r${i}`, { ring: true })) })];
  const plan = ir.planImageRootConversion(beef, big, 'g1');
  assert.equal(plan.kind, 'create');
  assert.equal(plan.children.length, 12);
  // 牛肉部位: 11 parts already under one parent, 11 relations, no ring flags.
  const cow = [node('cow'), ...Array.from({ length: 11 }, (_, i) => node(`p${i}`, 'cow'))];
  const parts = [pic({ anchors: Array.from({ length: 11 }, (_, i) => anchor(`a${i}`)), relations: Array.from({ length: 11 }, (_, i) => rel(`a${i}`, `p${i}`)) })];
  assert.deepEqual(plain(ir.planImageRootConversion(parts, cow, 'g1')), { kind: 'adopt', imageId: 'g1', rootId: 'cow' });
  // 牛的部位: no topics, no anchors.
  assert.deepEqual(plain(ir.planImageRootConversion([pic()], [], 'g1')), { kind: 'none', reason: 'no-parts' });
});

test('L2: one linked child of a parent with many other children is not offered as a root; half or more is', () => {
  const kids = Array.from({ length: 10 }, (_, i) => node(`k${i}`, 'centre'));
  const nodes = [node('centre'), ...kids];
  const linkedOf = n => [pic({ anchors: Array.from({ length: n }, (_, i) => anchor(`a${i}`)), relations: Array.from({ length: n }, (_, i) => rel(`a${i}`, `k${i}`)) })];
  assert.deepEqual(plain(ir.planImageRootConversion(linkedOf(1), nodes, 'g1')), { kind: 'none', reason: 'scattered' });
  assert.deepEqual(plain(ir.planImageRootConversion(linkedOf(4), nodes, 'g1')), { kind: 'none', reason: 'scattered' });
  assert.deepEqual(plain(ir.planImageRootConversion(linkedOf(5), nodes, 'g1')), { kind: 'adopt', imageId: 'g1', rootId: 'centre' });
  assert.equal(ir.planImageRootConversion(linkedOf(10), nodes, 'g1').kind, 'adopt');
});

// --- review findings: moving a root, a picture below another picture's part, bars in the layout checks -----------------------
const place = (nodes, items) => layout.arrangeMapWithRings(nodes, items, undefined, () => 120, 'right', {});
const at = (nodes, id) => { const n = nodes.find(each => each.id === id); return [n.x, n.y]; };
const rootedGroup = () => {
  const nodes = [node('top', null, { x: 0, y: 0 }), node('A', 'top', { x: 400, y: 0 }), node('x', 'A', { x: 800, y: 0 }), node('R', 'top', { x: 9, y: 9 }), node('p1', 'R', { x: 9, y: 9 }), node('p2', 'R', { x: 9, y: 9 }), node('s1', 'p1', { x: 9, y: 9 })];
  const items = [pic({ topicId: 'R', x: 1500, y: 2500, w: 600, h: 400, anchors: [anchor('a1', 0.2, 0.3), anchor('a2', 0.8, 0.3)], relations: [rel('a1', 'p1', { ring: true }), rel('a2', 'p2', { ring: true })] })];
  const placed = place(nodes, items);
  return { nodes: placed.nodes, items: placed.items };
};
const same = (before, after, ids) => ids.forEach(id => assert.deepEqual(at(after, id), at(before, id), `${id} stays where it is`));

test('M1: a root moved under an ordinary topic keeps its picture, bar and parts together; the other moved cards are still arranged', () => {
  const { nodes, items } = rootedGroup();
  const moved = nodes.map(n => (n.id === 'R' ? { ...n, parentId: 'A' } : n.id === 'x' ? { ...n, x: 7777, y: 7777 } : n));
  const out = layout.arrangeNewBranchWithRings(moved, items, 'A', new Set(['R', 'p1', 'p2', 's1', 'x']), () => 120, undefined, 'right');
  same(moved, out.nodes, ['R', 'p1', 'p2', 's1']);
  assert.deepEqual(plain(out.items), plain(items), 'the picture does not move');
  assert.notDeepEqual(at(out.nodes, 'x'), [7777, 7777], 'an ordinary moved card is placed under its parent');
  const alone = layout.arrangeNewBranchWithRings(moved, items, 'A', new Set(['R', 'p1', 'p2', 's1']), () => 120, undefined, 'right');
  assert.deepEqual(plain(alone), { nodes: plain(moved), items: plain(items) }, 'only the root group moved: nothing changes');
});

test('M1: an AI reorder of the children of A (every descendant of A is arranged again) leaves a root below A and its group where they are', () => {
  const { nodes, items } = rootedGroup();
  const moved = nodes.map(n => (n.id === 'R' ? { ...n, parentId: 'A' } : n));
  const ids = new Set(['x', 'R', 'p1', 'p2', 's1']);
  const out = layout.arrangeNewBranchWithRings(moved, items, 'A', ids, () => 120, undefined, 'right');
  same(moved, out.nodes, ['R', 'p1', 'p2', 's1']);
  assert.deepEqual(plain(out.items), plain(items));
});

test('M1: a root that becomes a top-level tree keeps its group; the ordinary cards of the branch are laid out below the rest', () => {
  const { nodes, items } = rootedGroup();
  const moved = nodes.map(n => (n.id === 'R' ? { ...n, parentId: null } : n));
  const out = layout.arrangeNewTreeWithRings(moved, items, 'R', new Set(['R', 'p1', 'p2', 's1']), () => 120, 'right');
  same(moved, out.nodes, ['R', 'p1', 'p2', 's1']);
  const via = moved.map(n => (n.id === 'x' ? { ...n, parentId: null, x: 5555, y: 5555 } : n));
  const mixed = layout.arrangeNewTreeWithRings(via, items, 'x', new Set(['x']), () => 120, 'right');
  assert.notDeepEqual(at(mixed.nodes, 'x'), [5555, 5555], 'an ordinary tree is still laid out');
  same(via, mixed.nodes, ['R', 'p1', 'p2', 's1']);
});

test('M1 (pin): without topicId the branch functions give what arrangeNewBranchWithText and arrangeNewTreeWithText give', () => {
  const nodes = [node('top', null, { x: 0, y: 0 }), node('A', 'top', { x: 400, y: 0 }), node('x', 'A', { x: 7, y: 7 }), node('y', 'A', { x: 9, y: 9 })];
  const items = [pic({ anchors: [anchor('a1')], relations: [rel('a1', 'x')] })];
  const a = layout.arrangeNewBranchWithRings(nodes, items, 'A', new Set(['x', 'y']), () => 120, undefined, 'right');
  assert.deepEqual(plain(a), plain(layout.arrangeNewBranchWithText(nodes, items, 'A', new Set(['x', 'y']), () => 120, undefined, 'right')));
  const t = layout.arrangeNewTreeWithRings(nodes.map(n => (n.id === 'A' ? { ...n, parentId: null } : n)), items, 'A', new Set(['A', 'x', 'y']), () => 120, 'right');
  assert.deepEqual(plain(t), plain(layout.arrangeNewTreeWithText(nodes.map(n => (n.id === 'A' ? { ...n, parentId: null } : n)), items, 'A', new Set(['A', 'x', 'y']), () => 120, 'right')));
});

// A picture whose root is below part `p1` of another picture: I2 with root R2 (parts q1, q2).
const nestedMap = order => {
  const nodes = [node('top', null, { x: 0, y: 0 }), node('R1', 'top', { x: 3, y: 3 }), node('p1', 'R1', { x: 3, y: 3 }), node('p2', 'R1', { x: 3, y: 3 }), node('R2', 'p1', { x: 3, y: 3 }), node('q1', 'R2', { x: 3, y: 3 }), node('q2', 'R2', { x: 3, y: 3 })];
  const outer = pic({ id: 'I1', topicId: 'R1', x: 100, y: 600, w: 600, h: 400, anchors: [anchor('a1', 0.2, 0.3), anchor('a2', 0.8, 0.3)], relations: [rel('a1', 'p1', { ring: true }), rel('a2', 'p2', { ring: true })] });
  const inner = pic({ id: 'I2', topicId: 'R2', x: 4000, y: 4000, w: 400, h: 300, anchors: [anchor('b1', 0.2, 0.3), anchor('b2', 0.8, 0.3)], relations: [rel('b1', 'q1', { ring: true }), rel('b2', 'q2', { ring: true })] });
  return { nodes, items: order === 'inner-first' ? [inner, outer] : [outer, inner] };
};
const byId = list => [...list].sort((a, b) => (a.id < b.id ? -1 : 1));

test('M2 (solver): a picture below another picture\'s part is carried with it, and the result does not depend on the item order', () => {
  const one = nestedMap('outer-first'), two = nestedMap('inner-first');
  const a = place(one.nodes, one.items), b = place(two.nodes, two.items);
  assert.deepEqual(plain(byId(a.nodes)), plain(byId(b.nodes)), 'nodes do not depend on item order');
  assert.deepEqual(plain(byId(a.items)), plain(byId(b.items)), 'items do not depend on item order');
  // Moving the outer picture and solving it again: the inner picture, its bar and parts follow part p1 as one block.
  const moved = { nodes: a.nodes, items: a.items.map(i => (i.id === 'I1' ? { ...i, x: i.x + 700, y: i.y + 300 } : i)) };
  const again = layout.solveRings(moved.nodes, moved.items, () => 120, undefined, 'right', { imageIds: new Set(['I1']) });
  const d = id => { const [x0, y0] = at(a.nodes, id), [x1, y1] = at(again.nodes, id); return [x1 - x0, y1 - y0]; };
  const dp = d('p1');
  assert.notDeepEqual(dp, [0, 0], 'the part moved with its picture');
  for (const id of ['R2', 'q1', 'q2']) assert.deepEqual(d(id), dp, `${id} follows p1`);
  const i2 = (list) => list.find(i => i.id === 'I2');
  assert.deepEqual([i2(again.items).x - i2(a.items).x, i2(again.items).y - i2(a.items).y], dp, 'the inner picture follows p1');
  const bar = ir.imageRootBar(i2(again.items)), r2 = again.nodes.find(n => n.id === 'R2');
  assert.deepEqual([r2.x, r2.y], [bar.x, bar.y], 'the inner bar is still on its picture');
});

test('L1 (layout): the 44 px bar of another picture is an obstacle for a ring card (the picture itself is not touched)', () => {
  const { nodes, items } = rootedGroup();
  const other = pic({ id: 'I3', topicId: 'R3', x: 300, y: 5000, w: 600, h: 400 });
  const withOther = [...nodes, node('R3', null, { x: 300, y: 4956 })];
  const inTheWay = (y) => layout.ringImagesInTheWay(withOther.map(n => (n.id === 'p1' ? { ...n, x: 400, y } : n)), [...items, other], () => 120, undefined, { cards: new Set(['p1']) });
  assert.equal(inTheWay(4856).has('g1'), true, 'the card covers the bar (4956 to 5000) and no part of the picture');
  assert.equal(inTheWay(4700).has('g1'), false, 'a card above the bar is not in the way of it');
});

test('L1 (layout): cardsOverlapAny takes an image root for its bar width when asked; without a width function it is the stored or card width', () => {
  const nodes = [node('r', null, { x: 0, y: 0 }), node('c', null, { x: 400, y: 0 })];
  const h = () => 44;
  const mapLayout = load('map-layout.ts');
  assert.equal(mapLayout.cardsOverlapAny(nodes, new Set(['r']), h), false, 'taken for 280 wide the bar stops before the card at 400');
  assert.equal(mapLayout.cardsOverlapAny(nodes, new Set(['r']), h, id => (id === 'r' ? 720 : undefined)), true, 'a 720 wide bar covers the card at 400');
});

test('anchor context: an image with a root is captioned by the root title; without a root or with an empty title by its note', () => {
  const titles = { root: '背部肌肉', t1: '斜方肌' };
  const titleOf = id => titles[id] ?? '';
  const base = { note: '網路圖片：back muscles', anchors: [anchor('a1')], relations: [rel('a1', 't1')] };
  const withRoot = ac.anchorContextFor([pic({ ...base, topicId: 'root' })], 't1', titleOf, 'zh-TW');
  assert.match(withRoot, /"背部肌肉"/);
  assert.doesNotMatch(withRoot, /網路圖片/);
  const without = ac.anchorContextFor([pic(base)], 't1', titleOf, 'zh-TW');
  assert.match(without, /網路圖片：back muscles/);
  const blank = ac.anchorContextFor([pic({ ...base, topicId: 'gone' })], 't1', titleOf, 'zh-TW');
  assert.match(blank, /網路圖片：back muscles/, 'an unknown or untitled root falls back to the note');
});

test('A2a: imageRootIndex gives root id -> picture once; a map without topicId gives an empty index', () => {
  const { nodes, items } = rooted();
  assert.deepEqual([...ir.imageRootIndex(items, nodes)].map(([k, v]) => [k, v.id]), [['root', 'g1']]);
  assert.equal(ir.imageRootIndex([pic()], nodes).size, 0);
  assert.equal(ir.imageRootIndex([pic({ topicId: 'gone' })], nodes).size, 0, 'a topic that does not exist is no root');
});

test('A2b: imageRootTitle: the note is the title; no note, a blank note or a web-search note gives the map name', () => {
  assert.equal(ir.imageRootTitle('  髖部肌肉 ', 'Map'), '髖部肌肉');
  assert.equal(ir.imageRootTitle(undefined, ' Map '), 'Map');
  assert.equal(ir.imageRootTitle('   ', 'Map'), 'Map');
  assert.equal(ir.imageRootTitle('', 'Map'), 'Map');
  for (const prefix of ir.WEB_PICTURE_NOTE_PREFIXES) assert.equal(ir.imageRootTitle(`${prefix}back muscles`, 'Map'), 'Map', prefix);
  assert.equal(ir.imageRootTitle('Web picture is a phrase', 'Map'), 'Web picture is a phrase', 'only the real prefix counts');
});

test('A2b: the web-note prefixes are exactly the start of ui.canvas_image_web_note_0 in the three languages', () => {
  const dictionaries = [load('i18n/en.ts').en, load('i18n/zh-CN.ts').zhCN, load('i18n/zh-TW.ts').zhTW];
  const prefixes = dictionaries.map(d => d['ui.canvas_image_web_note_0'].replace('{0}', ''));
  for (const text of dictionaries.map(d => d['ui.canvas_image_web_note_0'])) assert.ok(text.endsWith('{0}'), 'the placeholder is last, so the prefix is everything before it');
  assert.deepEqual([...ir.WEB_PICTURE_NOTE_PREFIXES].sort(), prefixes.sort());
});

// ---- imageRootFollowers: what moves together (one rule for the map's picture drag, bar drag, picked group and the viewer) ----------------
test('imageRootFollowers: a picture takes its root, its branches and an inner picture whose root hangs below a part, at any depth, each once', () => {
  const kids = { top: ['r1'], r1: ['p1', 'p2'], p1: ['r2', 'k'], r2: ['q1'], q1: ['r3'], r3: ['s1'] };
  const below = id => { const out = []; const walk = x => { for (const c of kids[x] ?? []) { out.push(c); walk(c); } }; walk(id); return out; };
  const pictures = [{ id: 'g1', root: 'r1' }, { id: 'g2', root: 'r2' }, { id: 'g3', root: 'r3' }, { id: 'far', root: 'x1' }];
  const viaPicture = ir.imageRootFollowers(pictures, below, { images: ['g1'] });
  assert.deepEqual([...viaPicture.topics].sort(), ['k', 'p1', 'p2', 'q1', 'r1', 'r2', 'r3', 's1']);
  assert.deepEqual([...viaPicture.images].sort(), ['g1', 'g2', 'g3']);
  const viaBar = ir.imageRootFollowers(pictures, below, { topics: ['r1'] });
  assert.deepEqual([[...viaBar.topics].sort(), [...viaBar.images].sort()], [[...viaPicture.topics].sort(), [...viaPicture.images].sort()], 'a bar is its picture');
  const inner = ir.imageRootFollowers(pictures, below, { topics: ['r2'] });
  assert.deepEqual([[...inner.topics].sort(), [...inner.images].sort()], [['q1', 'r2', 'r3', 's1'], ['g2', 'g3']]);
  const picked = ir.imageRootFollowers(pictures, below, { topics: ['r1', 'p1', 'r2', 'top'], images: ['g1'] });
  assert.deepEqual([...picked.topics].sort(), ['k', 'p1', 'p2', 'q1', 'r1', 'r2', 'r3', 's1', 'top'], 'a thing reached twice is named once');
  assert.deepEqual([...picked.images].sort(), ['g1', 'g2', 'g3']);
});

test('imageRootFollowers: a plain card moves alone; no root and no ring brings nothing; ring members and their branches follow a picture', () => {
  const below = id => ({ top: ['a', 'b'], a: ['c'] })[id] ?? [];
  const none = ir.imageRootFollowers([{ id: 'g1' }], below, { topics: ['top', 'a'] });
  assert.deepEqual([[...none.topics].sort(), [...none.images]], [['a', 'top'], []], 'a card moves without its branch');
  const lone = ir.imageRootFollowers([{ id: 'g1' }], below, { images: ['g1'] });
  assert.deepEqual([[...lone.topics], [...lone.images]], [[], ['g1']]);
  const ring = ir.imageRootFollowers([{ id: 'g1', members: ['a'] }], below, { images: ['g1'] });
  assert.deepEqual([[...ring.topics].sort(), [...ring.images]], [['a', 'c'], ['g1']]);
  assert.deepEqual(plain(ir.imageRootFollowers([], below, {})), { topics: {}, images: {} });
});
