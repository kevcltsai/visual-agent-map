// What the clipboard may say about brackets, frames and text blocks (branch-marks.ts): it is text anyone can write.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { load, obsidian } = require('./support.cjs');
const clip = load('experiences/visual-map/clipboard.ts', { obsidian });
const marks = load('experiences/visual-map/branch-marks.ts', { obsidian });
const plain = value => JSON.parse(JSON.stringify(value));

const node = (id, parent = null) => ({ id, parent, title: id, kind: 'topic', body: '' });
const read = list => plain(clip.parseClipboard(JSON.stringify({ format: 'vam-branch', version: 1, clipId: 'clip-0001', nodes: [node('n1'), node('n2', 'n1')], relations: [], marks: list })));
const bracket = (extra = {}) => ({ item: { id: 'sum-1', kind: 'summary', parentId: 'n1', members: ['n2'], text: 'Why', ...extra } });

test('a clipboard without marks, or with none that can be used, reads as before', () => {
  assert.equal('marks' in read(undefined).payload, false);
  for (const bad of ['x', {}, [null], [{}], [{ item: { id: 'g', kind: 'image', path: 'a.png', x: 0, y: 0, w: 1, h: 1 } }], [{ item: { kind: 'made-up' } }], [bracket({ parentId: 'elsewhere' })], [bracket({ members: ['n2', 'elsewhere'] })], [bracket({ text: ' ' })], [{ item: { id: 't', kind: 'text', text: 'No card', x: 0, y: 0 } }]]) {
    const parsed = read(bad);
    assert.equal(parsed.ok, true);
    assert.equal('marks' in parsed.payload, false, JSON.stringify(bad));
  }
});

test('good marks are kept, unknown fields and unknown cards are not', () => {
  const [kept, text] = read([bracket({ evil: 1 }), { item: { id: 't', kind: 'text', text: 'Hi', x: 1, y: 2, parentId: 'n2', links: ['n1', 'elsewhere'] }, at: 'n2', followers: ['n2', 7, 'elsewhere'], evil: 1 }]).payload.marks;
  assert.deepEqual(kept, bracket());
  assert.deepEqual(text, { item: { id: 't', kind: 'text', text: 'Hi', x: 1, y: 2, parentId: 'n2', links: ['n1'] }, at: 'n2', followers: ['n2'] });
});

test('what belongs to the branch: all of its living cards go, never an empty frame', () => {
  const card = (id, parentId = null) => ({ id, path: `${id}.md`, parentId, x: 0, y: 0, collapsed: false });
  const map = { nodes: [card('a'), card('b', 'a'), card('c', 'a')], canvasItems: [
    { id: 'gone', kind: 'boundary', members: ['dead'] }, { id: 'none', kind: 'boundary', members: [] },
    { id: 'half', kind: 'boundary', members: ['b', 'c'] }, { id: 'mine', kind: 'boundary', members: ['b', 'dead'] },
    { id: 'orphan', kind: 'text', text: 'x', x: 0, y: 0, parentId: 'dead' }, { id: 'both', kind: 'text', text: 'x', x: 0, y: 0, links: ['b', 'c'] },
    { id: 'pic', kind: 'image', path: 'a.png', x: 0, y: 0, w: 1, h: 1 }
  ] };
  assert.deepEqual(plain(marks.marksOfBranch(map, new Set(['b']))), [{ item: { id: 'mine', kind: 'boundary', members: ['b'] } }]);
});

test('a free text lands beside its card, and beside whatever already stands there', () => {
  const card = { id: 'new', path: 'new.md', parentId: null, x: 100, y: 100, collapsed: false };
  const mark = { item: { id: 't', kind: 'text', text: 'Hi', x: 0, y: -60, links: ['old'] }, at: 'old' };
  const settled = boxes => {
    const placed = marks.placeMarks([mark], new Map([['old', 'new']]), [card], null);
    const map = { nodes: [{ ...card, x: 500 }], canvasItems: [...placed.items] };
    placed.settle(map, () => boxes, () => ({ w: 80, h: 28 }));
    return map.canvasItems[0];
  };
  assert.deepEqual([settled([]).x, settled([]).y], [500, 40]);
  const moved = settled([{ x: 400, y: 0, w: 280, h: 70 }]);
  assert.ok(moved.y + 28 <= 0 || moved.y >= 70 || moved.x >= 680 || moved.x + 80 <= 400, JSON.stringify(moved));
});
