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
const { flowColumns, flowLayout, leavesRoom, looseLayout, looseWidth, noWider, placeSmall, smallCards, topicSize, WIDEST } = replay.load(`${base}/flow-layout.ts`);
const { inColumn } = replay.load(`${base}/tree-column.ts`);
const { MapWords, readWords } = replay.load(`${base}/card-words.ts`);
const { trunkPath, levelWith } = replay.load(`${base}/trunk.ts`);
const { menuLayout } = replay.load(`${base}/menu-layout.ts`);
const { wholeLines } = replay.load(`${base}/level-lines.ts`);
const { LevelView } = replay.load(`${base}/level-view.ts`, { obsidian });
const { drawReadingFlow } = replay.loadLevels(`${base}/reading-flow.ts`, { obsidian });
const { ownOf } = replay.load(`${base}/level-cards.ts`, { obsidian });
const plain = value => JSON.parse(JSON.stringify(value));
const DIRECTIONS = ['right', 'left', 'balanced', 'down', 'up', 'radial', 'timeline', 'fishbone'];

test('laying a map out reads each card once, and a text is worked out again only when it changed', () => {
  const { LevelCards } = replay.load(`${base}/level-cards.ts`, { obsidian });
  let reads = 0;
  const note = { title: 'A', summary: 'So it is.', preview: 'So it is.', detail: '## Why\nBecause of this and that.' };
  const notes = { get: id => (reads++, id === 'a' ? note : undefined) };
  const plainTexts = { previewNote: (_, shown) => shown, lacksSummary: () => false };
  const host = { session: () => ({ map: { nodes: [{ id: 'a', path: 'x/A.md' }] }, notes }), plain: () => plainTexts, mapCanvas: () => ({ cardEls: new Map() }), suggested: () => ({ cards: { textWithout: (_, text) => text } }), refs: () => ({ linked: { cardOf: () => undefined, titleOf: () => undefined } }) };
  const cards = new LevelCards(host, () => ({ kids: () => [], parent: () => null }), () => true);
  cards.still(() => {
    const first = cards.of('a'), once = reads;
    for (let i = 0; i < 20; i++) assert.equal(cards.of('a'), first);
    assert.equal(reads, once);
  });
  assert.match(cards.of('a').body, /this and that/);
  const unread = new LevelCards({ ...host, session: () => ({ ...host.session(), notes: new Map() }), titleBefore: () => 'A real name' }, () => ({ kids: () => [], parent: () => null }), () => true);
  assert.equal(unread.titleOf('a'), 'A real name', 'a card whose note is not read yet has its title, not the name of its file');
  note.detail = '## Why\nFor another reason.';
  assert.match(cards.of('a').body, /another reason/, 'a new text is read');
  note.summary = 'For another reason.';
  assert.equal(cards.of('a').line, 'For another reason.');
});

test('the third level folded: the tree is laid out without it, and a card says how many it holds and the worst of what they show', () => {
  const at = (id, parentId, y) => ({ id, parentId, x: 0, y });
  const tree = new LevelTree('r', [at('r', null, 0), at('a', 'r', 0), at('b', 'r', 1), at('c', 'a', 0), at('d', 'c', 0)], [], 'right');
  const top = tree.top();
  assert.deepEqual([plain(top.ids()), plain(top.kids('r')), plain(top.kids('a')), top.depth('b')], [['r', 'a', 'b'], ['a', 'b'], [], 1]);
  assert.deepEqual(plain(tree.kids('a')), ['c'], 'the tree itself stays whole');

  const { LevelCards } = replay.load(`${base}/level-cards.ts`, { obsidian });
  let marks = {};
  const els = { get: id => ({ querySelector: selector => (marks[id] && selector.includes(marks[id]) ? {} : null) }) };
  const cards = new LevelCards({ mapCanvas: () => ({ cardEls: els }) }, () => tree, () => true);
  const shows = given => {
    marks = given;
    const face = dom.element('div'), more = face.createDiv('vam-level-more');
    face.querySelector = () => more;
    more.querySelector = () => null;
    let look;
    more.createSpan = () => ({ createSpan: cls => (look = cls) });
    cards.markFolded(face, 'a');
    return look;
  };
  assert.equal(shows({}), undefined);
  assert.equal(shows({ c: 'vam-change-tag' }), 'is-affected');
  assert.equal(shows({ c: 'vam-change-tag', d: 'vam-status-running' }), 'is-running', 'cards further down count too');
  assert.equal(shows({ c: 'vam-status-running', d: 'vam-status-error' }), 'is-failed');
});

test('folding the third level never makes a map higher: it gives way to the screen as it does with three levels', () => {
  const { WholeMeasure } = replay.load(`${base}/whole-measure.ts`, { obsidian });
  const at = (id, parentId, y) => ({ id, parentId, x: 0, y });
  const full = new LevelTree('r', [at('r', null, 0), at('a', 'r', 0), at('b', 'r', 1), at('c', 'a', 0)], [], 'right');
  const viewport = { clientWidth: 1440, clientHeight: 700 };
  const measure = new WholeMeasure({ of: () => ({ below: [], bullets: [], parts: [] }) }, () => null, () => true);
  measure.namesOf = () => [120];
  const fold = heightOf => {
    measure.tallest = (_rows, _viewport, same) => heightOf(same);
    return measure.sameForAll([{ tree: full.top(), full, direction: 'right' }], viewport, 'short');
  };
  const low = fold(() => 100);
  assert.deepEqual([low.zoom, low.lines], [1, undefined], 'what fits stays as large as it is');
  const smaller = fold(({ zoom }) => 580 * zoom);
  assert.ok(smaller.zoom < 1 && smaller.lines === undefined, 'first a little smaller');
  assert.ok(Math.abs(smaller.topic * smaller.zoom - low.topic) < 0.01, 'the topic keeps its width on the screen, and so the button its place');
  assert.equal(fold(({ lines }) => (lines ? 100 : 9000)).lines, 2, 'then conclusions are cut');
  assert.equal(fold(() => 9000).zoom, 1, 'what never fits keeps its size and its words');
});

test('which maps show two levels is kept on this device, for each map', () => {
  const { TwoLevels } = replay.load(`${base}/level-switch.ts`, { obsidian });
  let kept = null;
  const app = { loadLocalStorage: () => kept, saveLocalStorage: (_, value) => (kept = plain(value)) };
  const two = new TwoLevels(() => ({ app }));
  two.set('m1', true);
  assert.deepEqual([new TwoLevels(() => ({ app })).on('m1'), two.on('m2')], [true, false]);
  two.set('m1', false);
  assert.deepEqual([two.on('m1'), kept], [false, []]);
  const nowhere = new TwoLevels(() => ({}));
  nowhere.set('m1', true);
  assert.equal(nowhere.on('m1'), true, 'without a device that keeps it: until the map closes');
});

test('the parts of a text: its own headings on the highest level; what every note has at its end is not a part', () => {
  const note = '## 核心結論\n一句。\n## 為什麼[^1]\n### 細節\n```\n## 不是標題\n```\n## **怎麼做**：[[A|步驟]]\n## 來源\n- [a](https://a.example)\n### 2026-12-01\n## 更新紀錄\n### 2026-12-02\n';
  assert.deepEqual(plain(outline.partsOf(note)), ['為什麼', '怎麼做：步驟']);
  assert.deepEqual(plain(outline.partsOf('## Core conclusions\nSo.\n### Why\n### How\n## Sources\n### Web')), ['Why', 'How'], 'one level down when the top has only what every note has');
  assert.deepEqual(plain(outline.partsOf('No heading at all.')), []);
  assert.deepEqual([outline.endPart('來源'), outline.endPart('Update log'), outline.endPart('來源怎麼分級')], ['sources', 'log', null]);
});

test('the conclusion is not read twice: a text that opens with it, and one that is nothing but it', () => {
  assert.equal(outline.opensWithConclusion('<!-- x -->\n## 核心結論\n…'), true);
  assert.equal(outline.opensWithConclusion('先說別的。\n## 核心結論\n…'), false);
  // A new card (「展開」, an imported outline) has the heading with nothing under it yet: its sentence is the only conclusion there is.
  const { NOTE_LANGUAGES, translate } = replay.load('i18n.ts');
  const { LOCAL_NOTHING_NEW } = replay.load('i18n/section-names.ts');
  const nothing = [...NOTE_LANGUAGES.map(language => translate(language, 'note.no_new_information')), ...LOCAL_NOTHING_NEW];
  for (const words of ['', ...nothing]) assert.equal(outline.opensWithConclusion(`\n### 核心結論\n\n${words}\n\n### 背景與機制\n\n有寫。\n`), false, words);
  assert.equal(outline.opensWithConclusion('### 核心結論\n\n本次無新增內容。\n\n#### 細看\n先分清楚。\n\n### 背景'), true, 'said under a heading of its own');
  assert.equal(outline.opensWithConclusion('### 核心結論\n\n本次無新增內容。\n\n先分清楚。'), true);
  assert.equal(outline.saysMore('## 核心結論\n**先分清楚**，再判斷。', '先分清楚，再判斷'), false);
  assert.equal(outline.saysMore('尚未形成結論', ''), false);
  assert.equal(outline.saysMore('先分清楚，再判斷。因為…', '先分清楚，再判斷'), true);
  assert.equal(outline.saysMore('先分清楚', '先分清楚，再判斷'), false, 'a part of it');
  assert.equal(outline.saysMore('尚未形成结论', ''), false);
  assert.equal(outline.saysMore('先分清楚\n\n| a | b |\n|---|---|\n| 1 | 2 |', '先分清楚'), true, 'a table is more');
  assert.equal(outline.withoutRepeat('<!-- x -->\n先分清楚，再判斷。\n\n因為…', '先分清楚，再判斷'), '因為…');
  assert.equal(outline.withoutRepeat('先分清楚，再判斷。\n![[a.png]]\n\n因為…', '先分清楚，再判斷'), '![[a.png]]\n\n因為…', 'the picture right below it stays');
  for (const text of ['## 為什麼\n先分清楚', '別的話。\n![[a.png]]', '別的話。\n\n先分清楚', '先分清楚，因為…']) assert.equal(outline.withoutRepeat(text, '先分清楚'), text);
  assert.equal(outline.saysMore('![[a.png]]\n先分清楚', '先分清楚'), true, 'a picture is more');
});

const besides = (texts, title = '一張卡') => { const notes = texts.map(readWords); return plain(new MapWords(notes).beside(notes[0], title)).map(({ text }) => text); };
test('beside a card: its sections, else its smaller headings, else how its points start, else the first column of a table', () => {
  assert.deepEqual(besides(['## 核心結論\n一句。\n## 為什麼現在更需要它\n## 1. 怎麼開始\n## 還有爭議的地方\n## 來源\n### 某網站']), ['為什麼現在更需要它', '怎麼開始']);
  assert.deepEqual(besides(['## 關鍵知識\n### 選穩定的行為\n### 寫成小步驟\n## 證據與來源\n### 某研究']), ['選穩定的行為', '寫成小步驟']);
  assert.deepEqual(besides(['## 關鍵知識\n- **受詞**：…\n- ==感官動詞== 是…\n- 被動語態：補 to\n- 這是一整句話，沒有重點。\n## 限制\n- **樣本**：小']), ['受詞', '感官動詞', '被動語態']);
  assert.deepEqual(besides(['| 部位 | 熱量 |\n|---|---|\n| **菲力** | 200 |\n| 肋眼 | 300 |']), ['菲力', '肋眼']);
  assert.deepEqual(besides(['一整篇散文，沒有標題也沒有重點。']), []);
  assert.deepEqual(besides(['```\n## 不是標題\n## 也不是\n```\n- 2024：一\n- 30%：二\n- 一張卡：三\n- 甲乙：四']), [], 'code, years, numbers and the name of the card itself are no names; one alone says too little');
});
test('a name that three cards of a map have says nothing about one of them; before a colon, it leaves what comes after', () => {
  const note = who => `## 時代背景：從${who}到維也納\n## 欣賞方法\n## ${who}的失聰\n`;
  assert.deepEqual(besides([note('波昂')]), ['時代背景：從波昂到維也納', '欣賞方法', '波昂的失聰']);
  assert.deepEqual(besides([note('波昂'), note('薩爾斯堡'), note('羅勞')]), ['從波昂到維也納', '波昂的失聰']);
  const [part] = new MapWords([]).beside(readWords('## 1. 先看 **租金**\n## 再看人流'), '');
  assert.deepEqual(plain(part), { text: '先看 租金', at: '1. 先看 租金' }, 'a press leads to the heading as it stands in the text');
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
  assert.deepEqual([[], ['字'.repeat(100)], ['短', '字'.repeat(101)], ['字'.repeat(401)]].map(topicSize), ['short', 'short', 'long', 'above']);
  assert.ok(flowColumns(1000, true, 'long').topic > flowColumns(1000, true).topic, 'a long conclusion of the topic gets a wider column');
  const above = flowColumns(1000, true, 'above');
  assert.equal(above.topic, 1000 - 48, 'a very long one the whole width');
  assert.equal(flowColumns(1700, false).names, 0, 'no names on the whole map: no empty column');
});

test('a topic that says very much stands over its cards; none covers another, and each card has its branch', () => {
  const nodes = cards(6, 2), tree = new LevelTree('root', nodes, [], 'left');
  const layout = flowLayout({ tree, direction: 'left', height: 900, columns: flowColumns(1200, true, 'above'), heights });
  const all = [...layout.boxes.values(), ...layout.inside.values()];
  all.forEach((a, i) => all.slice(i + 1).forEach(b => assert.equal(covers(a, b), false)));
  const root = layout.boxes.get('root');
  for (const id of tree.kids('root')) assert.ok(layout.boxes.get(id).y >= root.y + root.h);
  const groups = [...layout.inside.values()].filter(({ h }) => h > 38).length;
  assert.equal(wholeLines(tree, 'left', layout).length, layout.inside.size + groups + 1 + 6, 'a list of several rows has a line as tall as itself');
});
test('one tree fills the screen; with others it is as tall as its words, its topic at the top', () => {
  const nodes = cards(3, 2), tree = new LevelTree('root', nodes, [], 'right'), columns = flowColumns(1700, true);
  const of = alone => flowLayout({ tree, direction: 'right', height: 1000, columns, heights, alone });
  assert.ok(of(true).height > of(false).height);
  assert.ok(of(false).boxes.get('root').y < 24, 'level with a card that is nearly there');
  const long = new LevelTree('root', cards(20, 2), [], 'right');
  assert.equal(flowLayout({ tree: long, direction: 'right', height: 700, columns, heights }).boxes.get('root').y < 24, true, 'more than a screen: the topic is on the first one');
});
test('three levels on one screen: small cards for the third, whole names in columns, each group apart from the next', () => {
  const below = [5, 6, 4, 5, 6, 5, 5, 5, 6, 7, 3, 4, 4];
  const nodes = [card('root', null, 0, 0), ...below.map((_, i) => card(`a${i}`, 'root', 400, i * 100))], tree = new LevelTree('root', nodes, [], 'right');
  const small = { across: 3, each: 230 }, columns = flowColumns(2500, true, 'short', small);
  assert.ok(leavesRoom(columns, small) && columns.names >= 3 * 230, 'three columns of whole names, and room for the conclusions');
  assert.equal(leavesRoom(flowColumns(1000, true, 'short', small), small), false, 'on 1000 three columns leave the conclusions no room');
  const rows = { card: id => (id === 'root' ? 180 : 57), names: id => placeSmall(Array(below[Number(id.slice(1))]).fill(200), small).height };
  assert.deepEqual([1, 3, 4, 7].map(n => placeSmall(Array(n).fill(200), small).height), [24, 24, 52, 80]);
  const { boxes, inside, height } = flowLayout({ tree, direction: 'right', height: 1173, columns, heights: rows, alone: false });
  assert.ok(height <= 1173, `13 cards with 65 below them fit (${height})`);
  const groups = tree.kids('root').map(id => inside.get(id)), firsts = tree.kids('root').map(id => boxes.get(id));
  groups.slice(1).forEach((box, i) => assert.ok(box.y - groups[i].y - groups[i].h >= 12, 'groups are further apart than the cards in them'));
  firsts.slice(1).forEach((box, i) => assert.ok(box.y - firsts[i].y - firsts[i].h >= 5));
  assert.equal(new Set(groups.map(({ x, w }) => `${x} ${w}`)).size, 1, 'the columns of all groups are aligned');
});
test('a long name is read whole: it takes two small columns, or two lines where there is one column; it does not widen all the others', () => {
  const names = [100, 120, 130, 140, 150, 160, 400], [longest, most, half] = plain(smallCards(names));
  assert.deepEqual([longest, most, half], [{ each: 400 }, { each: 150 }, { each: 240, fold: true }]);
  assert.deepEqual(plain(placeSmall([400, 100, 400], { across: 2, ...half })), { places: [2, 1, 2].map(lines => ({ span: 1, lines })), height: 41 + 4 + 41 });
  assert.deepEqual(plain(smallCards([200, 201, 205])), [{ each: 205 }], 'names of about one length stand in even columns');
  const { places, height } = placeSmall(names, { across: 3, each: 150 });
  assert.deepEqual(plain(places), [1, 1, 1, 1, 1, 2, 3].map(span => ({ span, lines: 1 })));
  assert.equal(height, 4 * 24 + 3 * 4, 'three, two, one of two columns, one of three');
  assert.deepEqual(plain(placeSmall([400, 100], { across: 1, each: 284 })), { places: [{ span: 1, lines: 2 }, { span: 1, lines: 1 }], height: 41 + 4 + 24 });
  assert.equal(leavesRoom(flowColumns(1100, true, 'short', { across: 1, each: 400 }), { across: 1, each: 400 }), false, 'a wide column needs a wide window');
});
test('the trees of a map follow each other in one column; topics without cards are rows close together; what is not a tree stays free', () => {
  const tree = (x, y, loose) => ({ at: { x, y }, layout: { width: 800, height: 400, loose } });
  const trees = [tree(50, 100), tree(2000, 120), tree(0, 9000, true), tree(0, 9100, true)];
  inColumn(trees, []);
  assert.deepEqual(trees.map(({ at }) => at.x), [0, 0, 0, 0]);
  const gaps = trees.slice(1).map(({ at }, i) => at.y - trees[i].at.y - 400);
  assert.ok(gaps[0] < 110 && gaps[1] < gaps[0] && gaps[2] < gaps[1], String(gaps));
  const picture = { x: 100, y: 700, w: 300, h: 300 };
  inColumn(trees, [picture]);
  for (const { at } of trees) assert.equal(covers({ ...at, w: 800, h: 400 }, picture), false);
  assert.deepEqual(trees.slice(1).map(({ at }, i) => at.y - trees[i].at.y - 400), gaps, 'a picture makes no hole in the column');
  const columns = flowColumns(1200, true), row = looseLayout('a1', columns, heights);
  assert.equal(row.boxes.get('a1').w, looseWidth(columns));
  assert.equal(covers(row.boxes.get('a1'), row.inside.get('a1')), false);
  const { boxes, inside } = looseLayout('a1', noWider(columns, 900), heights), names = inside.get('a1');
  assert.ok(Math.abs(names.x + names.w - 900) < 1 && !covers(boxes.get('a1'), names), 'a card alone is no wider than the trees around it');
  assert.equal(noWider(columns, 5000), columns);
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

test('of the ways that fit, small cards of one width go before a lower tree; only among equals the lowest wins', () => {
  const { better, isEven } = replay.load(`${base}/flow-layout.ts`);
  const names = [[100, 260], [120]];
  assert.equal(isEven(names, { across: 2, each: 260 }), true);
  assert.equal(isEven(names, { across: 3, each: 150 }), false, 'a name over two columns');
  assert.equal(isEven(names, { across: 3, each: 150, fold: true }), false, 'a name on two lines');
  const even = { tall: 700, even: true }, low = { tall: 500, even: false };
  assert.deepEqual([better(even, low, 40), better(low, even, 40), better(low, null, 40)], [true, false, true]);
  assert.deepEqual([better({ tall: 650, even: true }, even, 40), better({ tall: 670, even: true }, even, 40)], [true, false]);
});

test('folding keeps the tree at its left edge and at its top, or the card that stood first on the screen', () => {
  const column = replay.load(`${base}/tree-column.ts`), own = value => JSON.parse(JSON.stringify(value));
  const hold = (...args) => own(column.hold(...args)), putBack = (...args) => own(column.putBack(...args));
  const first = { at: { x: 40, y: 1000 } };
  // From the start of the map: the corner stays, also when the other layout is drawn at another size.
  const start = hold(first, { x: 300, y: -900, zoom: 1 }, [{ id: 'a', y: 120 }]);
  assert.deepEqual(putBack(start, first, { x: 0, y: 0, zoom: 0.9 }, () => 0), { x: 340 - 36, y: 100 - 900, zoom: 0.9 });
  // Its start has left the screen: the first card in sight keeps its height, not one above it.
  const middle = hold(first, { x: 300, y: -1500, zoom: 1 }, [{ id: 'b', y: 400 }, { id: 'a', y: 60 }, { id: 'c', y: -80 }]);
  assert.deepEqual(middle.card, { id: 'a', y: 60 });
  assert.deepEqual(putBack(middle, first, { x: 0, y: -1400, zoom: 1 }, id => (id === 'a' ? 90 : 0)), { x: 300, y: -1430, zoom: 1 });
  assert.equal(putBack(middle, first, { x: 0, y: -1400, zoom: 1 }, () => undefined).y, -1400);
});

test('in a low window the menu moves its rows together instead of cutting its last card', () => {
  const { tree } = map(cards(5, 2), 'right', 1700);
  const rows = { a0: 100, a1: 160, a2: 220, a3: 280, a4: 340 };
  const at = floor => [...menuLayout({ tree, at: 'a1', direction: 'right', height: 440, rowOf: id => rows[id], thin: true, floor }).boxes.values()];
  assert.ok(Math.max(...at(340).map(box => box.y + box.h)) <= 340);
  assert.deepEqual(at(360).map(box => box.y + box.h / 2), Object.values(rows));
  // No room even close together: the list scrolls, names do not lie on each other.
  assert.deepEqual(at(200).map(box => box.y + box.h / 2), Object.values(rows));
});

test('in a low window no name of the menu lies on another, also where a short card stands among tall ones', () => {
  const { tree } = map(cards(5, 2), 'right', 1700);
  for (const tall of [[100, 400, 460, 800, 860], [100, 160, 220, 280, 860], [100, 700, 760, 820, 880]]) {
    const rows = Object.fromEntries(tall.map((y, i) => [`a${i}`, y]));
    const boxes = [...menuLayout({ tree, at: 'a1', direction: 'right', height: 900, rowOf: id => rows[id], thin: true, floor: 420 }).boxes.values()];
    boxes.forEach((box, i) => assert.ok(!i || box.y >= boxes[i - 1].y + boxes[i - 1].h, `${tall}: ${boxes.map(each => each.y)}`));
    assert.ok(Math.max(...boxes.map(box => box.y + box.h)) <= 420 && boxes[0].y === 80, `${tall}: ${boxes.map(each => each.y)}`);
  }
});

// ---- Presses and keys --------------------------------------------------------------------------------------------------------------

function view(picks = { on: false, ids: new Set(), selected: null }) {
  const keys = [], levels = new LevelView({ cards: () => ({}), picks: () => picks, keysAreLoose: () => false, cardKey: event => keys.push(event.key), pick() {}, plugin: () => ({ settings: {} }) });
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

const blank = { points: '', body: '', why: '', kind: '', tag: null, change: '', status: '', failed: '', below: [], bullets: [], parts: [], note: undefined, color: undefined, look: {}, text: false };
function page(more, said = []) {
  const into = dom.element('div');
  const card = { ...blank, id: 'a', title: 'A', line: 'So it is.', ...more.card };
  Object.assign(card, ownOf(card.points, card.body));
  const actions = { naming: () => false, marks() {}, tools: () => said.push('tools'), more() {}, markdown: text => said.push(['text', text]), relatedBack() {}, open: (_event, id) => said.push(['open', id]), press: (_event, id, on) => said.push(['press', id, on]), read: (_event, id, part) => said.push(['read', id, part]), back: () => said.push('back'), menu() {}, goOn: ({ id }) => said.push(['on', id]), up: () => said.push('up'), whole: () => said.push('whole'), show: what => said.push(['show', what]), toText: part => said.push(['to text', part]), relatedList() {}, report: () => undefined };
  const show = more.kids?.length ? 'kids' : 'text';
  drawReadingFlow(into, { path: [{ id: 'r', title: 'Root' }], kids: [], show, beside: show, suggested: [], related: true, next: [], cameFrom: null, back: 'Root', unfolded: new Set(), asked: new Set(), below: () => [], parts: [], ...more, card }, actions);
  const buttons = () => dom.findAll(into, el => el.tag === 'button');
  return { said, into, words: dom.texts(into).join('|'), has: name => !!into.querySelector(`.${name}`), card: id => dom.findAll(into, el => el.hasClass?.('vam-read-card') && el.dataset.levelId === id)[0], press: text => buttons().find(el => dom.texts(el).join('').includes(text)).click() };
}
const kid = (id, more) => ({ ...blank, id, title: id.toUpperCase(), line: `${id} in a line.`, ...more, ...ownOf('', more?.body ?? '') });
test('a group: its conclusion, the cards below and the way to its own text, which is not on this page', () => {
  const k = kid('k', { body: 'Its text.', parts: [{ text: 'Why', at: 'Why' }] });
  const group = page({ card: { body: '## Core conclusions\nSo it is.' }, kids: [k], next: [{ id: 'k', title: 'K', kind: 'below' }, { id: 'n', title: 'N', kind: 'block' }] });
  assert.equal(group.has('vam-read-line'), true, 'the text that says it too stands elsewhere');
  assert.equal(group.has('vam-read-paper'), false);
  group.press('Read text');
  group.press('Why');
  group.press('K →');
  group.press('N →');
  group.press('↑ Whole map');
  group.card('k').fire('click', { target: { closest: () => null } });
  assert.deepEqual(plain(group.said), [['read', 'a', null], ['read', 'k', 'Why'], ['on', 'k'], ['on', 'n'], 'whole', ['press', 'k', null]]);
  assert.doesNotMatch(page({ kids: [k] }).words, /Read text/, 'without a text of its own there is nothing to go to');
});
test('▸ stands on every card that has cards below, and on no other; unfolded they stand under it, to any depth', () => {
  const g = kid('g', { body: 'Its text.' }), m = kid('m', { below: [{ id: 'g', title: 'G' }] }), k = kid('k', { body: 'Its text.', below: [{ id: 'm', title: 'M' }] }), below = id => ({ k: [m], m: [g] })[id];
  const draw = (...unfolded) => page({ kids: [k, kid('l', {})], below, unfolded: new Set(unfolded) });
  const folded = draw('m');
  assert.deepEqual([folded.card('k').attrs['aria-expanded'], folded.card('l').attrs['aria-expanded'], folded.card('m')], ['false', undefined, undefined]);
  assert.equal(folded.into.querySelectorAll('.vam-read-fold-mark').length, 1);
  folded.press('M');
  assert.deepEqual(plain(folded.said), [['press', 'k', 'm']], 'its names unfold it too; ticked is the one pressed');
  const open = draw('k', 'm');
  assert.equal(open.card('k').attrs['aria-expanded'], 'true');
  assert.ok(open.card('m') && open.card('g'));
  assert.equal(open.card('k').parent.children.indexOf(open.card('k')) + 1, open.card('k').parent.children.findIndex(el => el.hasClass('vam-read-under')), 'right below it');
  assert.equal(open.words.match(/Read text/g).length, 1, 'K has a text; G opens it with a press on the card');
  assert.match(open.words, /No text yet/, 'M has none');
});
test('a card without a text says so where it stands, beside what makes one; a failure tells its reason there', () => {
  const none = kid('k', {});
  assert.doesNotMatch(page({ kids: [none] }).words, /Nothing written/);
  const asked = page({ kids: [none], asked: new Set(['k']) });
  assert.match(asked.words, /Nothing written yet/);
  assert.deepEqual(asked.said, ['tools']);
  assert.match(page({ kids: [{ ...none, failed: 'No connection.' }], asked: new Set(['k']) }).words, /No connection/);
});
test('the text of a card stands alone: the way back, its conclusion once, and what lies beside it only at the end', () => {
  assert.equal(page({ card: { body: '## Core conclusions\nSo it is.' } }).has('vam-read-line'), false, 'the text says it in its first lines');
  const text = page({ card: { body: 'Its text.' } });
  assert.equal(text.has('vam-read-line'), true);
  assert.match(text.words, /^←\|Back to “Root”\|↑ Whole map\|.*Back to “Root”\|Related cards$/);
  assert.equal(text.has('vam-read-onward'), false, 'no next card');
  text.press('Root');
  text.press('Related');
  assert.deepEqual(plain(text.said.slice(1)), ['back', ['show', 'related']]);
  const alone = page({ card: { body: 'Its text.' }, path: [], back: null, next: [{ id: 'n', title: 'N', kind: 'next' }] });
  alone.press('N →');
  assert.deepEqual(plain(alone.said.at(-1)), ['on', 'n'], 'topics without cards are read one after the other');
});
test('a card with only a preview shows it as its text; one with neither offers what makes one', () => {
  assert.deepEqual(plain(page({ card: { points: 'The preview.' } }).said), [['text', 'The preview.']]);
  assert.deepEqual(plain(page({ card: { points: 'The preview.', body: '## Core conclusions\nLong.' } }).said), [['text', '## Core conclusions\nLong.']]);
  assert.deepEqual(plain(page({}).said), ['tools']);
});
test('from a link in a text the way back leads to that text first, also from a group', () => {
  const linked = page({ cameFrom: 'B', kids: [kid('k', {})] });
  linked.press('B');
  assert.equal(linked.said.at(-1), 'back');
});
test('a list (related cards) has the way to the text and its parts, and the end offers no next card there', () => {
  const next = [{ id: 'n', title: 'N', kind: 'block' }], card = { body: '## Why\nBecause.' }, parts = [{ text: 'Why', at: 'Why' }], kids = [kid('k', {})];
  assert.equal(page({ card, parts, next, kids }).has('is-next'), true);
  const list = page({ card, parts, next, kids, show: 'related' });
  assert.equal(list.has('is-next'), false);
  list.press('Why');
  assert.deepEqual(plain(list.said.at(-1)), ['to text', 'Why']);
});
