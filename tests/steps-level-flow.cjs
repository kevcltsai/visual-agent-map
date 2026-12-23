// 逐層看 as one page read from top to bottom, and the whole map with whole conclusions: what a text has inside, where everything
// stands, how the lines run, and the keys and presses that must not surprise.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { obsidian } = require('./support.cjs');
const replay = require('./support-replay.cjs');
const dom = require('./support-dom.cjs');

const base = 'experiences/visual-map/levels';
const outline = replay.load(`${base}/text-outline.ts`);
const { LevelTree } = replay.load(`${base}/level-tree.ts`);
const { saidLayout, textWidth } = replay.load(`${base}/whole-layout.ts`);
const { flowColumns, flowLayout, WIDEST } = replay.load(`${base}/flow-layout.ts`);
const { trunkPath, levelWith } = replay.load(`${base}/trunk.ts`);
const { menuLayout } = replay.load(`${base}/menu-layout.ts`);
const { wholeLines } = replay.load(`${base}/level-lines.ts`);
const { LevelView } = replay.load(`${base}/level-view.ts`, { obsidian });
const { drawReadingFlow } = replay.load(`${base}/reading-flow.ts`, { obsidian });
const plain = value => JSON.parse(JSON.stringify(value));
const DIRECTIONS = ['right', 'left', 'balanced', 'down', 'up', 'radial', 'timeline', 'fishbone'];

test('the parts of a text: its own headings on the highest level; what every note has at its end is not a part', () => {
  const note = '## 核心結論\n一句。\n## 為什麼[^1]\n### 細節\n```\n## 不是標題\n```\n## **怎麼做**：[[A|步驟]]\n## 來源\n- [a](https://a.example)\n### 2026-12-01\n## 更新紀錄\n### 2026-12-02\n';
  assert.deepEqual(plain(outline.partsOf(note)), ['為什麼', '怎麼做：步驟']);
  assert.deepEqual(plain(outline.partsOf('## Core conclusions\nSo.\n### Why\n### How\n## Sources\n### Web')), ['Why', 'How'], 'one level down when the top has only what every note has');
  assert.deepEqual(plain(outline.partsOf('No heading at all.')), []);
  assert.equal(outline.isDull('限制'), true);
  assert.equal(outline.isDull('為什麼現在更需要它'), false);
  assert.deepEqual([outline.endPart('來源'), outline.endPart('Update log'), outline.endPart('來源怎麼分級')], ['sources', 'log', null]);
});

test('the conclusion is not read twice: a text that opens with it, and one that is nothing but it', () => {
  assert.equal(outline.opensWithConclusion('<!-- x -->\n## 核心結論\n…'), true);
  assert.equal(outline.opensWithConclusion('先說別的。\n## 核心結論\n…'), false);
  assert.equal(outline.saysMore('## 核心結論\n**先分清楚**，再判斷。', '先分清楚，再判斷'), false);
  assert.equal(outline.saysMore('尚未形成結論', ''), false);
  assert.equal(outline.saysMore('先分清楚，再判斷。因為…', '先分清楚，再判斷'), true);
  assert.equal(outline.saysMore('![[a.png]]\n先分清楚', '先分清楚'), true, 'a picture is more');
});

test('a long name stands for itself by what comes before its colon; without one it stays whole', () => {
  assert.equal(outline.shortName('邊際報酬遞減：加人為什麼越來越沒用'), '邊際報酬遞減');
  assert.equal(outline.shortName('定義：有理由'), '定義：有理由');
  const long = '開一家小型文青咖啡廳要準備多少錢';
  assert.equal(outline.shortName(long), long);
});

// ---- Where everything stands -------------------------------------------------------------------------------------------------------

const card = (id, parentId, x, y) => ({ id, parentId, path: `${id}.md`, x, y });
function cards(wide, deep) {
  const nodes = [card('root', null, 0, 0)];
  for (let i = 0; i < wide; i++) {
    nodes.push(card(`a${i}`, 'root', i % 2 ? -400 : 400, i * 100));
    for (let k = 0; k < deep; k++) nodes.push(card(`a${i}-${k}`, `a${i}`, i % 2 ? -800 : 800, i * 100 + k * 10));
  }
  return nodes;
}
/** Heights that differ from card to card, as words do. */
const heights = { card: id => (id === 'root' ? 150 : 50 + (Number(id.slice(1)) % 3) * 22), names: id => (Number(id.slice(1)) % 4 === 3 ? 0 : 24 + (Number(id.slice(1)) % 2) * 22) };
function map(nodes, direction, width, height = 900) {
  const tree = new LevelTree('root', nodes, [], direction), byId = new Map(nodes.map(node => [node.id, node]));
  const columns = flowColumns(width, true);
  const layout = columns.stacked || direction === 'right' || direction === 'left'
    ? flowLayout({ tree, direction, height, columns, heights })
    : saidLayout({ tree, direction, width, height, at: id => byId.get(id) }, () => heights);
  return { tree, layout };
}
const covers = (a, b) => a.x < b.x + b.w - 0.5 && b.x < a.x + a.w - 0.5 && a.y < b.y + b.h - 0.5 && b.y < a.y + a.h - 0.5;

for (const direction of DIRECTIONS)
  test(`whole map with whole conclusions, ${direction}: every card and every list of names has its place, none covers another`, () => {
    for (const wide of [1, 4, 9, 14])
      for (const width of [560, 1100, 1700, 2540]) {
        const { tree, layout } = map(cards(wide, 3), direction, width), name = `${wide} cards on ${width}`;
        assert.equal(layout.boxes.size, wide + 1, name);
        const all = [...[...layout.boxes].map(([id, box]) => [id, box]), ...[...layout.inside].map(([id, box]) => [`${id} names`, box])];
        for (const [a, one] of all) {
          assert.ok(one.x >= -0.5 && one.y >= -0.5 && one.x + one.w <= layout.width + 0.5 && one.y + one.h <= layout.height + 0.5, `${name}: ${a} is inside`);
          for (const [b, two] of all) if (a < b) assert.equal(covers(one, two), false, `${name}: ${a} covers ${b}`);
        }
        for (const id of tree.kids('root')) assert.equal(layout.inside.has(id), heights.names(id) > 0, `${name}: names of ${id}`);
        assert.ok(layout.zoom >= 0.85, `${name}: the conclusions can be read (${layout.zoom})`);
      }
  });

test('the screen alone decides the columns: they stay together on a very wide one, and stand under each other on a narrow one', () => {
  const total = ({ topic, card, names, gaps }) => topic + card + names + gaps[0] + gaps[1];
  for (const width of [800, 1100, 1700]) assert.ok(total(flowColumns(width, true)) <= width);
  assert.ok(Math.abs(total(flowColumns(2540, true)) - WIDEST) < 1);
  assert.equal(flowColumns(600, true).stacked, true);
  assert.ok(flowColumns(1700, true, true).topic > flowColumns(1700, true).topic, 'a very long conclusion of the topic gets a wider column');
  assert.equal(flowColumns(1700, false).names, 0, 'no names on the whole map: no empty column');
});

// ---- The lines ---------------------------------------------------------------------------------------------------------------------

const numbers = d => d.match(/-?[\d.]+/g).map(Number);
test('one trunk: it starts at the card above, reaches every card, and is drawn once', () => {
  const ends = [{ x: 60, y: 0 }, { x: 60, y: 90 }, { x: 60, y: 200 }], d = trunkPath({ x: 30, y: 90 }, ends, 'x');
  assert.ok(d.startsWith('M 30 90 L 45 90'));
  for (const { x, y } of ends) assert.ok(d.includes(`L ${x} ${y}`), `${y}: ${d}`);
  assert.equal(d.match(/L 45 /g).length, 2, 'the way out, and the trunk itself');
  assert.equal(trunkPath({ x: 30, y: 90 }, [], 'x'), '');
  assert.ok(trunkPath({ x: 90, y: 30 }, [{ x: 0, y: 60 }], 'y').endsWith('L 0 60'), 'turned for cards below');
  // Two cards only a few px off the level: no corner larger than the room for it.
  assert.ok(numbers(trunkPath({ x: 0, y: 50 }, [{ x: 30, y: 46 }], 'x')).every(Number.isFinite));
  assert.equal(levelWith(100, [40, 118, 200]), 118);
  assert.equal(levelWith(100, [40, 160]), 100);
});

test('on the whole map every card has its line, also one that stands lower than the topic; none is marked', () => {
  for (const direction of ['right', 'left', 'balanced', 'down', 'up']) {
    const { tree, layout } = map(cards(9, 3), direction, 1700), lines = wholeLines(tree, direction, layout), d = lines.map(line => line.d).join(' ');
    for (const id of tree.kids('root')) {
      const box = layout.boxes.get(id), names = layout.inside.get(id);
      const root = layout.boxes.get('root');
      const side = box.x > root.x ? box.x : box.x + box.w;
      const [x, y] = direction === 'down' ? [box.x + box.w / 2, box.y] : direction === 'up' ? [box.x + box.w / 2, names ? names.y + names.h : box.y + box.h] : [side, box.y + box.h / 2];
      assert.ok(d.includes(`L ${x} ${y}`), `${direction}: ${id} at ${x} ${y}: ${d}`);
    }
    assert.ok(lines.every(line => !('on' in line)));
  }
});

test('the card above stands level with the card nearest to it: a straight line instead of a small kink', () => {
  const { tree } = map(cards(5, 2), 'right', 1700);
  // The middle of the five lies 10 px off the middle of the first and the last.
  const rows = { a0: 100, a1: 200, a2: 310, a3: 420, a4: 500 };
  const menu = menuLayout({ tree, at: 'a1', direction: 'right', height: 900, rowOf: id => rows[id], thin: false });
  const root = menu.boxes.get('root');
  assert.equal(root.y + root.h / 2, 310);
  assert.equal(menu.lines.length, 1);
});

// ---- Presses and keys --------------------------------------------------------------------------------------------------------------

function view(picks = { on: false, ids: new Set(), selected: null }) {
  const keys = [], levels = new LevelView({ picks: () => picks, keysAreLoose: () => false, cardKey: event => keys.push(event.key), pick() {}, plugin: () => ({ settings: {} }) });
  levels.map = { nodes: [{ id: 'a' }] };
  return { levels, keys };
}
test('a double-click opens one level, not two: its second press lands on the page that just opened', () => {
  const { levels } = view(), opened = [];
  const press = (id, detail) => levels.press({ detail }, id, () => { opened.push(id); levels.openedAt = Date.now(); });
  press('a', 1);
  press('b', 2);
  assert.deepEqual(opened, ['a']);
  levels.openedAt = Date.now() - 2000;
  press('b', 2);
  assert.deepEqual(opened, ['a', 'b'], 'a quick second press later on a page that stands is a press');
});
test('Backspace and Delete take nothing off the map while reading; ticked cards were chosen for it', () => {
  const event = key => ({ key, target: dom.element('div'), stopped: 0, preventDefault() { this.stopped++; }, stopPropagation() { this.stopped++; } });
  const reading = view();
  reading.levels.cardOf = () => 'a';
  for (const key of ['Backspace', 'Delete']) { const e = event(key); assert.equal(reading.levels.passKey(e), true); assert.equal(e.stopped, 2, key); }
  assert.deepEqual(reading.keys, []);
  const picking = view({ on: true, ids: new Set(['a']), selected: 'a' });
  picking.levels.cardOf = () => 'a';
  picking.levels.passKey(event('Delete'));
  assert.deepEqual(picking.keys, ['Delete']);
});

// ---- The page ----------------------------------------------------------------------------------------------------------------------

const blank = { points: '', body: '', why: '', kind: '', tag: null, change: '', status: '', failed: '', below: [], parts: [], note: undefined, color: undefined, look: {}, text: false };
function page(more, said = []) {
  const into = dom.element('div');
  const card = { ...blank, id: 'a', title: 'A', line: 'So it is.', ...more.card };
  const actions = { naming: () => false, marks() {}, tools: () => said.push('tools'), more() {}, markdown: text => said.push(['text', text]), relatedBack() {}, open: (_event, id, part) => said.push(['open', id, part]), press: (_event, id) => said.push(['press', id]), menu() {}, goOn: id => said.push(['on', id]), up: () => said.push('up'), whole: () => said.push('whole'), show: what => said.push(['show', what]), backToText: () => said.push('text again'), toText: part => said.push(['to text', part]), relatedList() {} };
  drawReadingFlow(into, { card, path: [{ id: 'r', title: 'Root' }], kids: [], show: 'text', beside: 'text', suggested: [], related: true, next: null, cameFrom: null, ...more, card }, actions);
  const buttons = dom.findAll(into, el => el.tag === 'button');
  return { said, has: name => !!into.querySelector(`.${name}`), press: text => buttons.find(el => dom.texts(el).join('').includes(text)).click() };
}
test('the page: the conclusion once, the cards below before the text, and a way on at the end', () => {
  assert.equal(page({ card: { body: '## Core conclusions\nSo it is.' } }).has('vam-read-line'), false, 'the text says it in its first lines');
  assert.equal(page({ card: { body: 'Its text.' } }).has('vam-read-line'), true);
  const kid = { ...blank, id: 'k', title: 'K', line: 'A part.', below: [{ id: 'g', title: 'Grandchild' }] };
  const group = page({ card: { body: '## Core conclusions\nSo it is.' }, kids: [kid], next: { id: 'k', title: 'K', kind: 'below' } });
  assert.equal(group.has('vam-read-line'), true, 'the cards stand between it and the text');
  group.press('Grandchild');
  group.press('K →');
  group.press('↑ Whole map');
  assert.deepEqual(plain(group.said.filter(each => each[0] !== 'text')).flat(), ['open', 'g', null, 'on', 'k', 'whole']);
});
test('a card with only a preview shows it as its text; one with neither offers what makes one', () => {
  assert.deepEqual(plain(page({ card: { points: 'The preview.' } }).said), [['text', 'The preview.']]);
  assert.deepEqual(plain(page({ card: { points: 'The preview.', body: '## Core conclusions\nLong.' } }).said), [['text', '## Core conclusions\nLong.']]);
  assert.deepEqual(plain(page({}).said), ['tools']);
});
test('from a link in a text the way back leads to that text first', () => {
  const linked = page({ cameFrom: 'B' });
  linked.press('B');
  assert.equal(linked.said.at(-1), 'text again');
});
test('beside the text (related cards) the line with 「text」 stays and leads back; the end offers no next card there', () => {
  const next = { id: 'n', title: 'N', kind: 'next' }, card = { body: '## Why\nBecause.' };
  assert.equal(page({ card, next }).has('is-next'), true);
  const list = page({ card, next, show: 'related' });
  assert.equal(list.has('is-next'), false);
  list.press('Why');
  assert.deepEqual(plain(list.said.at(-1)), ['to text', 'Why']);
});
