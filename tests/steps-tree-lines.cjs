// The description of the tree lines (experiences/visual-map/tree-lines.ts), which the map and the exported page both draw from.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { load } = require('./support-replay.cjs');
const { treeLines } = load('experiences/visual-map/tree-lines.ts');
const geometry = load('experiences/visual-map/relation-geometry.ts');

const plain = value => JSON.parse(JSON.stringify(value));
const node = (id, parentId, x, y, extra = {}) => ({ id, path: id, parentId, x, y, collapsed: false, ...extra });
const boxAt = ({ x, y }) => ({ x, y, width: 280, height: 100 });
/** Every topic, text block and reference is drawn at its own place; `hidden` ones are not. */
function describe(nodes, { hidden = [], texts = [], refs = [], related = [], ...extra } = {}) {
  const places = new Map([...nodes, ...texts, ...refs].filter(each => !hidden.includes(each.id)).map(each => [each.id, boxAt(each)]));
  const box = id => places.get(id);
  return plain(treeLines({
    nodes, shown: nodes, direction: 'right', parentsOf: each => (each.parentId ? [each.parentId] : []),
    related: (a, b) => related.some(pair => pair.includes(a) && pair.includes(b)),
    items: [], anchorLines: true, rings: new Map(), thick: () => false, lightParentLines: true,
    texts: texts.filter(each => !hidden.includes(each.id)).map(each => ({ parentId: null, links: [], ...each })), refs,
    cardBox: box, textBox: box, refBox: box, ...extra
  }));
}
const ends = lines => lines.map(line => `${line.kind} ${line.from}>${line.to}`);
const ROOT = node('root', null, 0, 0);
const KID = node('kid', 'root', 400, 200);

test('one line from a parent to its topic: path, class and the lighter colour of a parent line', () => {
  const [line, ...rest] = describe([ROOT, KID]);
  assert.deepEqual(rest, []);
  assert.deepEqual(line, {
    kind: 'tree', from: 'root', to: 'kid', parentId: 'root', own: true,
    d: geometry.edgePathData(280, 50, 400, 250), classes: ['vam-edge'], marks: ['data-parent-line']
  });
  assert.deepEqual(describe([ROOT, KID], { lightParentLines: false })[0].marks, []);
  assert.deepEqual(describe([ROOT, KID], { thick: each => each.id === 'kid' })[0].marks, ['data-line-thick', 'data-parent-line']);
});

test('no line to a topic that is not drawn, nor for a pair whose relation is drawn', () => {
  assert.deepEqual(describe([ROOT, KID], { hidden: ['kid'] }), []);
  assert.deepEqual(describe([ROOT, KID], { hidden: ['root'] }), []);
  assert.deepEqual(describe([ROOT, KID], { related: [['kid', 'root']] }), []);
});

test('a further parent gets a line of its own, not marked as the parent line', () => {
  const other = node('other', null, 0, 500);
  const lines = describe([ROOT, other, KID], { parentsOf: each => (each.id === 'kid' ? ['root', 'other'] : []) });
  assert.deepEqual(lines.map(line => [line.from, line.own, line.marks]), [['root', true, ['data-parent-line']], ['other', false, []]]);
});

test('a topic after a text block hangs from the block, or from its parent when the block is not drawn', () => {
  const after = { ...KID, afterTextId: 'note' };
  const texts = [{ id: 'note', parentId: 'root', x: 200, y: 200 }];
  assert.deepEqual(ends(describe([ROOT, after], { texts })), ['tree note>kid', 'text root>note']);
  assert.deepEqual(ends(describe([ROOT, after], { texts, hidden: ['note'] })), ['tree root>kid']);
});

test('the evidence of an issue tree gets the arrow at its start; a line from a text block does not', () => {
  const issue = { ...ROOT, treeKind: 'analysis' };
  const [line] = describe([issue, KID]);
  assert.deepEqual([line.classes, line.startArrow], [['vam-edge', 'vam-edge-analysis'], true]);
  const texts = [{ id: 'note', parentId: 'root', x: 200, y: 200 }];
  const [fromText] = describe([issue, { ...KID, afterTextId: 'note' }], { texts });
  assert.deepEqual([fromText.classes, fromText.startArrow], [['vam-edge'], undefined]);
});

test('a picture that is a topic: its lines meet the box of bar and picture, a part with a point has none, one without is dashed', () => {
  const nodes = [ROOT, node('pic', 'root', 400, 66), node('dot', 'pic', 1200, 100), node('loose', 'pic', 500, 900)];
  const items = [{
    id: 'image', kind: 'annotated-image', path: 'p', x: 400, y: 100, w: 600, h: 400, topicId: 'pic',
    anchors: [{ id: 'a', at: { kind: 'image-2d', x: 0.9, y: 0.5 } }], relations: [{ kind: 'related', from: 'a', to: 'dot', ring: true }]
  }];
  const lines = describe(nodes, { items });
  assert.deepEqual(ends(lines), ['tree root>pic', 'part pic>loose']);
  const { imageRootBar } = load('experiences/visual-map/image-root.ts');
  const bar = imageRootBar(items[0]);
  assert.equal(lines[0].d, geometry.edgePathData(280, 50, 400, bar.y + (bar.height + 400) / 2));
  assert.deepEqual([lines[1].classes, lines[1].marks, lines[1].picture.id], [['vam-edge', 'vam-image-part-line'], [], 'image']);
  assert.match(lines[1].d, /^M 700 500 /, 'from the middle of the lower edge');
  assert.deepEqual(ends(describe(nodes, { items, anchorLines: false })), ['tree root>pic', 'tree pic>dot', 'part pic>loose'], 'without anchor lines the part keeps a tree line');
});

test('links of free text and references are dashed lines; the order is topics, texts, links, references', () => {
  const texts = [{ id: 'free', x: 0, y: 700, links: ['kid', 'gone'] }, { id: 'hung', parentId: 'root', x: 400, y: 500 }];
  const lines = describe([ROOT, KID], { texts, refs: [{ id: 'ref', parentId: 'kid', x: 800, y: 200 }, { id: 'orphan', parentId: 'gone', x: 0, y: 0 }] });
  assert.deepEqual(ends(lines), ['tree root>kid', 'text root>hung', 'link free>kid', 'ref kid>ref']);
  assert.deepEqual(lines.map(line => line.classes.join(' ')), ['vam-edge', 'vam-edge vam-text-edge', 'vam-text-link', 'vam-edge vam-ref-connector']);
  assert.deepEqual(lines.map(line => line.marks.length), [1, 1, 0, 1]);
});

test('a fishbone draws a spine for each head with a topic on screen, last', () => {
  const lines = describe([node('root', null, 1000, 400), node('kid', 'root', 500, 0), node('alone', null, 1000, 2000)], { direction: 'fishbone' });
  assert.deepEqual(ends(lines), ['tree root>kid', 'spine root>root']);
  assert.deepEqual(lines[1].marks, ['data-spine', 'data-parent-line']);
});

test('a head with an empty id (only a damaged export file has one) takes no other head for its topic', () => {
  assert.deepEqual(describe([node('', null, 1000, 400), node('b', null, 500, 0)], { direction: 'fishbone' }), []);
});

test('the exported page finds each line again by the cards it joins, and forgets the lines of the last drawing', () => {
  const { treeLineShapes } = load('experiences/sharing/viewer/map-lines.ts');
  const doc = { createElementNS: (_, tag) => { const set = {}; return { tag, set, setAttribute: (key, value) => { set[key] = value; } }; } };
  const drawn = { edges: new Map([['gone\0kid', {}]]), parts: new Map([['gone', {}]]), spines: new Map([['gone', {}]]), refs: new Map([['gone', {}]]), zones: new Map([['tree', {}]]) };
  const line = (kind, from, to, extra = {}) => ({ kind, from, to, d: 'M 0 0 C 1 1, 2 2, 3 3', classes: [`${kind}-line`], marks: [], ...extra });
  const shapes = treeLineShapes(doc, [
    line('tree', 'note', 'kid', { parentId: 'root', own: true, startArrow: true }), line('part', 'pic', 'loose'), line('text', 'root', 'note'),
    line('link', 'free', 'kid'), line('ref', 'root', 'book'), line('spine', 'root', 'root')
  ], drawn);
  assert.deepEqual(shapes.map(shape => shape.tag), ['polygon', 'path', 'path', 'path', 'path', 'path', 'path']);
  const known = map => [...map].map(([key, shape]) => [key.replace('\0', '>'), shape.tag, shape.set.class]);
  assert.deepEqual(known(drawn.edges), [['note>kid', 'path', 'tree-line'], ['root>note', 'path', 'text-line']]);
  assert.deepEqual(known(drawn.parts), [['loose', 'path', 'part-line']]);
  assert.deepEqual(known(drawn.refs), [['book', 'path', 'ref-line']]);
  assert.deepEqual(known(drawn.spines), [['root', 'path', 'spine-line']]);
  assert.deepEqual([...drawn.zones.keys()], ['tree']);
});
