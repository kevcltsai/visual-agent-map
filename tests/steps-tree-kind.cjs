// Per-tree kind (analysis tree v3): the kind lives on a root's `treeKind`; old maps without it read as Top-down and save byte-identical.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const S = require('./support.cjs');

const { parseMap, serializeMap, treeKindOf } = S.load('map-model.ts', { obsidian: S.obsidian });

const node = (id, parentId, extra = {}) => ({ id, path: `Notes/${id}.md`, parentId, x: 0, y: 0, collapsed: false, ...extra });
const doc = nodes => ({ version: 1, id: 'm', title: 'T', nodes, viewport: { x: 40, y: 40, zoom: 1 } });

test('an old map without treeKind reads every tree as Top-down and serializes byte-identical', () => {
  const text = serializeMap(doc([node('r', null), node('c', 'r')]));
  const map = parseMap(text);
  assert.equal(treeKindOf(map.nodes, 'r'), 'topdown');
  assert.equal(treeKindOf(map.nodes, 'c'), 'topdown');
  assert.equal(serializeMap(map), text);
  assert.equal(text.includes('treeKind'), false);
});

test('an analysis root marks its whole tree; another root in the same map stays Top-down', () => {
  const map = parseMap(serializeMap(doc([
    node('a', null, { treeKind: 'analysis' }), node('a1', 'a'), node('a2', 'a1'),
    node('t', null), node('t1', 't')
  ])));
  for (const id of ['a', 'a1', 'a2']) assert.equal(treeKindOf(map.nodes, id), 'analysis');
  for (const id of ['t', 't1']) assert.equal(treeKindOf(map.nodes, id), 'topdown');
  assert.equal(treeKindOf(map.nodes, 'missing'), 'topdown');
});

test('a marker on a non-root card does nothing, an unknown string is kept but read as Top-down, a non-string is dropped', () => {
  const map = parseMap(serializeMap(doc([
    node('r', null), node('c', 'r', { treeKind: 'analysis' }),
    node('u', null, { treeKind: 'future-kind' }),
    node('n', null, { treeKind: 7 })
  ])));
  assert.equal(treeKindOf(map.nodes, 'c'), 'topdown');
  assert.equal(treeKindOf(map.nodes, 'u'), 'topdown');
  assert.equal(map.nodes.find(n => n.id === 'u').treeKind, 'future-kind');
  assert.equal('treeKind' in map.nodes.find(n => n.id === 'n'), false);
});

// Slice A: layout, edges, card roles.
const layout = S.load('map-layout.ts', { obsidian: S.obsidian });
const compose = S.load('layouts/compose.ts');
const edgeRules = S.load('experiences/visual-map/tree-edge-rules.ts');
const { analysisRoles } = S.load('map-model.ts', { obsidian: S.obsidian });
const lay = (id, parentId = null, extra = {}) => ({ id, path: `${id}.md`, parentId, x: 0, y: 0, collapsed: false, ...extra });
const at = (list, id) => list.find(item => item.id === id);
const plainTree = () => [lay('t'), lay('t1', 't'), lay('t2', 't')];
const analysisTree = () => [lay('a', null, { treeKind: 'analysis' }), lay('e1', 'a'), lay('e2', 'a'), lay('e3', 'a')];

test('A1 a map with no marked root arranges exactly as before: the same cards at the same points', () => {
  const nodes = [...plainTree(), lay('u'), lay('u1', 'u')];
  const arranged = layout.arrangeMap(nodes, undefined, () => 100, 'right');
  const marked = layout.arrangeMap(nodes.map(item => ({ ...item, treeKind: item.parentId ? undefined : 'future-kind' })), undefined, () => 100, 'right');
  assert.deepEqual(S.plain(marked.map(item => [item.id, item.x, item.y])), S.plain(arranged.map(item => [item.id, item.x, item.y])));
});

test('A1 a question tree is arranged in the direction of its map, exactly like a knowledge tree', () => {
  for (const direction of ['right', 'left', 'down', 'up', 'balanced']) {
    const unmarked = analysisTree().map(({ treeKind, ...item }) => item);
    const points = list => S.plain(layout.arrangeMap([...plainTree(), ...list], undefined, () => 100, direction).map(item => [item.id, item.x, item.y]));
    assert.deepEqual(points(analysisTree()), points(unmarked), direction);
  }
  const right = layout.arrangeMap(analysisTree(), undefined, () => 100, 'right');
  for (const id of ['e1', 'e2', 'e3']) assert.ok(at(right, id).x > at(right, 'a').x, `${id} stands to the right of the root`);
});

test('A1 the tinted areas of trees stacked under each other do not overlap after tidying', () => {
  const zones = S.load('experiences/visual-map/tree-zones.ts');
  for (const direction of ['right', 'left', 'balanced']) for (const spacing of ['compact', 'standard', 'spacious']) {
    const done = layout.arrangeMap([...analysisTree(), ...plainTree(), lay('lone')], undefined, () => 60, { direction, spacing }, { treeAreas: true });
    const box = id => { const item = at(done, id); return { x: item.x, y: item.y, w: 280, h: 60 }; };
    const [first, second] = zones.zoneRects(zones.zoneTrees(done), box).map(zone => zone.rect);
    assert.ok(first.y + first.h <= second.y, `${direction} ${spacing}: areas apart`);
    assert.ok(second.y + second.h <= box('lone').y, `${direction} ${spacing}: a lone card stands clear`);
  }
});

test('A1 a card added under a question tree grows in the direction of the map', () => {
  const placed = layout.arrangeNewBranch(layout.arrangeMap(analysisTree(), undefined, () => 100, 'right').concat(lay('n', 'e1')), 'e1', new Set(['n']), () => 100, undefined, 'right');
  assert.ok(at(placed, 'n').x > at(placed, 'e1').x);
});

test('A2 the edge direction of a question tree is the direction of the map', () => {
  const nodes = [...plainTree(), ...analysisTree()];
  for (const way of ['right', 'down', 'radial']) {
    const direction = edgeRules.branchDirectionResolver(nodes, way);
    for (const id of ['a', 'e1', 't', 't1']) assert.equal(direction(id), way);
  }
});

test('A3 analysisRoles: the marked root is the conclusion, everything under it evidence, other trees and old maps get nothing', () => {
  const roles = analysisRoles([...plainTree(), ...analysisTree(), lay('deep', 'e1')]);
  assert.deepEqual(S.plain([...roles]), S.plain([['a', 'root'], ['e1', 'member'], ['e2', 'member'], ['e3', 'member'], ['deep', 'member']]));
  assert.equal(analysisRoles(plainTree()).size, 0);
});

test('A1 a new analysis tree keeps more room above it than a new plain tree', () => {
  const base = layout.arrangeMap(plainTree(), undefined, () => 100, 'right');
  const plainNew = layout.arrangeNewTree([...base, lay('p'), lay('p1', 'p')], 'p', new Set(['p', 'p1']), () => 100, 'right');
  const analysisNew = layout.arrangeNewTree([...base, lay('p', null, { treeKind: 'analysis' }), lay('p1', 'p')], 'p', new Set(['p', 'p1']), () => 100, 'right');
  assert.equal(at(analysisNew, 'p').y - at(plainNew, 'p').y, 32);
});

// P1: the tinted area behind each tree, and the new names.
const zones = S.load('experiences/visual-map/tree-zones.ts');
const fs1 = require('node:fs'), path1 = require('node:path');
const readRoot = f => fs1.readFileSync(path1.join(__dirname, '..', f), 'utf8');
const zn = (id, parentId = null, extra = {}) => ({ id, parentId, ...extra });
const rects = table => id => table[id] ?? null;

test('P1 two trees each get one area around their own cards, a question tree and a knowledge tree', () => {
  const nodes = [zn('q', null, { treeKind: 'analysis' }), zn('q1', 'q'), zn('k'), zn('k1', 'k'), zn('k2', 'k1')];
  const trees = zones.zoneTrees(nodes);
  assert.deepEqual(S.plain(trees.map(t => [t.rootId, t.kind, t.ids])), [['q', 'issue', ['q', 'q1']], ['k', 'knowledge', ['k', 'k1', 'k2']]]);
  const table = { q: { x: 100, y: 0, w: 50, h: 20 }, q1: { x: 0, y: 100, w: 50, h: 20 }, k: { x: 400, y: 0, w: 50, h: 20 }, k1: { x: 500, y: 0, w: 50, h: 20 }, k2: { x: 600, y: 80, w: 50, h: 20 } };
  const out = zones.zoneRects(trees, rects(table));
  assert.deepEqual(S.plain(out.map(z => z.rootId)), ['q', 'k']);
  assert.deepEqual(S.plain(out[0].rect), { x: -16, y: -16 - zones.ZONE_TITLE, w: 150 + 32, h: 120 + 32 + zones.ZONE_TITLE });
  assert.deepEqual(S.plain(out[1].rect), { x: 384, y: -16 - zones.ZONE_TITLE, w: 250 + 32, h: 100 + 32 + zones.ZONE_TITLE });
});

test('P1 moving a card changes its tree\'s area and leaves the other tree\'s alone', () => {
  const nodes = [zn('q', null, { treeKind: 'analysis' }), zn('q1', 'q'), zn('k'), zn('k1', 'k')];
  const trees = zones.zoneTrees(nodes);
  const table = { q: { x: 0, y: 0, w: 10, h: 10 }, q1: { x: 0, y: 50, w: 10, h: 10 }, k: { x: 300, y: 0, w: 10, h: 10 }, k1: { x: 300, y: 50, w: 10, h: 10 } };
  const before = zones.zoneRects(trees, rects(table));
  const after = zones.zoneRects(trees, rects({ ...table, q1: { x: 0, y: 500, w: 10, h: 10 } }));
  assert.ok(after[0].rect.h > before[0].rect.h);
  assert.deepEqual(S.plain(after[1].rect), S.plain(before[1].rect));
});

test('P1 a folded-away card has no rect, so the area wraps only the cards still drawn', () => {
  const nodes = [zn('k'), zn('k1', 'k'), zn('k2', 'k1')];
  const out = zones.zoneRects(zones.zoneTrees(nodes), rects({ k: { x: 0, y: 0, w: 100, h: 40 }, k1: { x: 200, y: 0, w: 100, h: 40 } }));
  assert.equal(out.length, 1);
  assert.equal(out[0].rect.w, 300 + 32);
});

test('P1 a lone unmarked root, a picture\'s topic and a tree with no drawn card get no area; a lone marked root does', () => {
  assert.deepEqual(S.plain(zones.zoneTrees([zn('a')])), []);
  assert.deepEqual(S.plain(zones.zoneTrees([zn('p'), zn('p1', 'p')], new Set(['p']))), []);
  assert.deepEqual(S.plain(zones.zoneTrees([zn('m', null, { treeKind: 'analysis' })]).map(t => t.kind)), ['issue']);
  assert.deepEqual(S.plain(zones.zoneRects(zones.zoneTrees([zn('k'), zn('k1', 'k')]), rects({}))), []);
  assert.deepEqual(S.plain(zones.zoneTrees([zn('u', null, { treeKind: 'future-kind' }), zn('u1', 'u')]).map(t => t.kind)), ['knowledge']);
});

test('the words of a summary bracket belong to the tree\'s area, so the bookmarks beside it cover none of them', () => {
  const trees = zones.zoneTrees([zn('k'), zn('k1', 'k'), zn('q'), zn('q1', 'q')]);
  const table = { k: { x: 0, y: 0, w: 100, h: 40 }, k1: { x: 200, y: 0, w: 100, h: 40 }, q: { x: 0, y: 900, w: 100, h: 40 }, q1: { x: 200, y: 900, w: 100, h: 40 } };
  const words = { x: 340, y: -60, w: 180, h: 70 };
  const [k, q] = zones.zoneRects(trees, rects(table), () => [], ids => (ids.includes('k') ? [words] : []));
  assert.ok(k.rect.x + k.rect.w >= words.x + words.w && k.rect.y <= words.y);
  assert.equal(k.rect.x, -16, 'the other sides stay');
  assert.equal(q.rect.w, 300 + 32, 'the other tree stays');
});

test('P1 the padding stops short of another tree\'s card', () => {
  const trees = zones.zoneTrees([zn('k'), zn('k1', 'k')]);
  const own = { k: { x: 0, y: 0, w: 100, h: 40 }, k1: { x: 0, y: 100, w: 100, h: 40 } };
  const near = { x: 110, y: 0, w: 50, h: 50 };
  const [z] = zones.zoneRects(trees, rects(own), () => [near]);
  assert.equal(z.rect.x + z.rect.w, 105);
});

test('P1 the names are Issue tree / Knowledge tree in all three languages, and no old name is left in a value', () => {
  const want = { 'en.ts': ['Knowledge tree', 'Issue tree'], 'zh-TW.ts': ['知識樹', '問題樹'], 'zh-CN.ts': ['知识树', '问题树'] };
  for (const [file, [knowledge, issue]] of Object.entries(want)) {
    const text = readRoot(`i18n/${file}`);
    assert.match(text, new RegExp(`"ui.tree_kind_topdown": "${knowledge}"`), file);
    assert.match(text, new RegExp(`"ui.tree_kind_analysis": "${issue}"`), file);
    for (const key of ['ui.tree_role_conclusion', 'ui.tree_role_evidence', 'ui.tree_evidence_count_0']) assert.equal(text.includes(`"${key}"`), false, `${file} ${key}`);
    const values = text.split('\n').filter(line => /^\s*(".*":|")/.test(line)).join('\n');
    assert.doesNotMatch(values, /Bottom-up analysis|Bottom-up 分析|Top-down mind map|Top-down 心智|分析樹|分析树|analysis tree/i, file);
  }
  assert.match(readRoot('i18n/en.ts'), /"ui.command_build_analysis_tree": "Build issue tree"/);
  assert.match(readRoot('i18n/zh-TW.ts'), /"ui.command_build_analysis_tree": "建立問題樹"/);
  assert.match(readRoot('i18n/zh-CN.ts'), /"ui.command_build_analysis_tree": "新建问题树"/);
});

test('P1 the cards lose the conclusion / evidence tags, the evidence count, the kind label and the purple root frame; the area layer is drawn', () => {
  const view = readRoot('experiences/visual-map/view.ts'), css = readRoot('styles.css');
  for (const gone of ['vam-tree-kind-label', 'vam-tree-tag', 'vam-tree-count', 'tree_evidence_count', 'treeRole']) assert.equal(view.includes(gone), false, `view ${gone}`);
  const edgeLayer = readRoot('experiences/visual-map/edge-layer.ts');
  assert.ok(edgeLayer.includes('vam-tree-zones'));
  assert.ok(css.includes('.vam-tree-zones'));
  assert.ok(/zonesEl/.test(edgeLayer) && /zoneRects\(/.test(edgeLayer));
});

test('P1 the root card\'s accessible name carries the tree kind, and the area follows both kinds of drag', () => {
  const view = readRoot('experiences/visual-map/card-body.ts');
  assert.match(view, /ui\.tree_kind_analysis[\s\S]{0,400}labelCard|labelCard[\s\S]{0,400}ui\.tree_kind_analysis/);
  const lines = readRoot('experiences/visual-map/card-drag-lines.ts');
  const group = lines.slice(lines.indexOf('\n  groupDragEdges('), lines.indexOf('\n  groupDragEdges(') + 9000);
  const one = lines.slice(lines.indexOf('\n  dragEdges('), lines.indexOf('\n  dragEdges(') + 9000);
  assert.match(group, /dragZones|zoneRects/);
  assert.match(one, /dragZones|zoneRects/);
});

test('a question tree an older version laid out downwards in a sideways map keeps its downward lines until it is arranged', () => {
  const tree = (kids, kind = 'analysis') => [node('r', null, { x: 100, y: 300, ...(kind ? { treeKind: kind } : {}) }), ...kids.map(([x, y], i) => node(`c${i}`, 'r', { x, y }))];
  const line = (nodes, direction = 'right') => edgeRules.lineKind(nodes, 'r', 'c0', direction);
  const below = [[-200, 500], [100, 500], [400, 500]];
  assert.equal(line(tree(below)), 'down');
  assert.equal(line(tree(below), 'left'), 'down');
  assert.equal(line(tree([[100, 500]])), 'down', 'one card below');
  assert.equal(line(tree(below, null)), 'right', 'only a question tree is judged by where its cards are');
  assert.equal(line(tree([[460, 120], [460, 300], [460, 480]])), 'right', 'laid out to the right');
  assert.equal(line(tree([[460, 400], [460, 500]])), 'right', 'beside and lower is still beside');
  assert.equal(line(tree([[-260, 120], [-260, 480]]), 'left'), 'left');
  assert.equal(line(tree(below), 'fishbone'), 'fishbone');
});

test('tree lines drawn with the roles of one paint are the same lines, and no line reads the whole map for its tree kind', () => {
  const { analysisRoles } = S.load('map-model.ts', { obsidian: S.obsidian });
  const nodes = [node('a', null, { x: 0, y: 0, treeKind: 'analysis' }), node('a1', 'a', { x: 0, y: 200 }), node('a2', 'a1', { x: 300, y: 200 }),
    node('t', null, { x: 0, y: 900 }), node('t1', 't', { x: 0, y: 1200 }), node('loose', 'gone', { x: 0, y: 0 })];
  const roles = analysisRoles(nodes);
  for (const child of nodes.filter(each => each.parentId)) for (const direction of ['right', 'left', 'down', 'radial'])
    assert.equal(edgeRules.lineKind(nodes, child.parentId, child.id, direction, roles), edgeRules.lineKind(nodes, child.parentId, child.id, direction), `${child.id} ${direction}`);
  let reads = 0;
  const counted = new Proxy(nodes, { get: (target, key) => { if (/^\d+$/.test(String(key))) reads++; return Reflect.get(target, key); } });
  edgeRules.lineKind(counted, 't', 't1', 'right', roles);
  assert.equal(reads, 0);
  // A map with no question tree builds no index to say so.
  const plainTree = nodes.filter(each => !each.treeKind);
  let mapped = 0;
  const watched = new Proxy(plainTree, { get: (target, key) => { if (key === 'map') mapped++; return Reflect.get(target, key); } });
  assert.equal(treeKindOf(watched, 't1'), 'topdown');
  assert.equal(mapped, 0);
});

test('the tree zones are painted under the boundary frames, which are under the canvas images', () => {
  const css = readRoot('styles.css');
  const z = re => Number((css.match(re) || [])[1]);
  const zones = z(/\.vam-tree-zones \{[^}]*z-index:\s*(-?\d+)/);
  const boundary = z(/\.vam-boundary::before \{[^}]*z-index:\s*(-?\d+)/);
  const images = z(/\.vam-canvas-items \{[^}]*z-index:\s*(-?\d+)/);
  assert.ok(zones < boundary && boundary < images, `zones ${zones}, boundary ${boundary}, images ${images}`);
});
