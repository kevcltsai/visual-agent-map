// The points on the right of a card. PR 802 put the names of the sections there and nobody missed the points until the owner did, so what
// each depth of a card shows is checked here from the texts the AI really writes: a paragraph for a preview, never a ready-made list.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { obsidian } = require('./support.cjs');
const replay = require('./support-replay.cjs');
const dom = require('./support-dom.cjs');

const base = 'experiences/visual-map/levels';
// Loaded by the tests that need it, so that the others can be tried on the program as it was before this file.
const points = () => replay.load(`${base}/card-points.ts`, { obsidian });
const { LevelCards } = replay.load(`${base}/level-cards.ts`, { obsidian });
const { drawReadingFlow } = replay.loadLevels(`${base}/reading-flow.ts`, { obsidian });
const plain = value => JSON.parse(JSON.stringify(value));
const LINE = '能，效果和一般少吃差不多。';
const PROSE = '把熱量固定以後，體重差別不大：限時間的瘦 8.0 公斤，不限的瘦 6.3 公斤。這表示原因是少吃。\n\n真正的好處是規則簡單。試驗平均只做 12 週，長期還不清楚。';
const RESEARCH = `### 核心結論\n\n${LINE}[^1]\n\n### 為什麼會瘦\n\n時間變短，少掉一餐。熱量就變少。\n\n### 來源\n\n- [NEJM](https://example.com/a)\n- [BMJ](https://example.com/b)`;

// What stands on the right (the owner, 2026-12-29: 「現在右邊不應該都是 拿得走的概念嗎??」): what a reader can take along. The weights
// and weeks of a study are in the preview and the text of the same card, and never come here once the card has points.
const TAKE = `${LINE}\n\n- 挑一段你守得住的時間，每天一樣\n- **熱量赤字**：吃進去比用掉的少，才會瘦`;
test('a card with points of its own shows those alone, whatever numbers and doubts its preview and its text have', () => {
  const { pointsOf } = points();
  for (const [preview, detail] of [[PROSE, RESEARCH], [PROSE, ''], ['- 瘦 8.0 公斤\n- 只做 12 週', RESEARCH], ['', RESEARCH]])
    assert.deepEqual(plain(pointsOf(TAKE, preview, detail)), ['挑一段你守得住的時間，每天一樣', '熱量赤字\n吃進去比用掉的少，才會瘦']);
});
test('sentences out of a preview or a text are no points: such a card is offered new ones by 「補上每張卡的重點」, a card with points is not', () => {
  const { standingOf } = replay.load('experiences/visual-map/quick-points.ts', { obsidian });
  const { pointsFromMark } = replay.load('core/points-from.ts', { obsidian });
  const { summaryTextHash } = replay.load('core/detail-ai-hash.ts', { obsidian });
  const card = (summary, more) => ({ title: 'A', summary, preview: '', detail: RESEARCH, status: 'completed', summaryTextHash: summaryTextHash(summary), ...more });
  assert.equal(standingOf(card(LINE, { preview: PROSE, previewInitialized: true })), 'old');
  assert.equal(standingOf(card(TAKE, { preview: PROSE, pointsFrom: pointsFromMark(TAKE, RESEARCH) })), null);
});
// A card made before has no points yet. Until they are written, the words it has stay in sight; these are not what a point should be.
test('until its points are written, a card shows the words it has, whichever way they were written', () => {
  const { pointsOf } = points();
  const depths = { 'a short or a detailed summary': [`${LINE}\n\n- 只限制時間\n- 少一餐，熱量就變少\n- 不是人人適合`, '', ''], 'a paragraph for a preview': [LINE, PROSE, RESEARCH], 'a list for a preview': [LINE, '- 第一點\n- 第二點', RESEARCH], 'a text alone': [LINE, '', RESEARCH] };
  const said = Object.fromEntries(Object.entries(depths).map(([depth, texts]) => [depth, plain(pointsOf(...texts))]));
  assert.deepEqual(said, {
    'a short or a detailed summary': ['只限制時間', '少一餐，熱量就變少', '不是人人適合'],
    'a paragraph for a preview': ['把熱量固定以後，體重差別不大：限時間的瘦 8.0 公斤，不限的瘦 6.3 公斤', '這表示原因是少吃', '真正的好處是規則簡單', '試驗平均只做 12 週，長期還不清楚'],
    'a list for a preview': ['第一點', '第二點'],
    'a text alone': ['時間變短，少掉一餐', '熱量就變少']
  });
});

test('a point is plain words: no source, no folder of a linked note, no picture, and nothing the sentence beside it says', () => {
  const { pointsOf } = points();
  const text = `${LINE}\n\n**快**：見 [[Private/Maps/16-8 斷食]]（[NEJM](https://example.com/a)）[^1]。![[圖.png]]它很==簡單==！\n\n| 表 | 格 |\n| --- | --- |\n| 一 | 二 |\n\n%% 看不到的話。 %%`;
  assert.deepEqual(plain(pointsOf(LINE, text, '')), ['快：見 16-8 斷食', '它很簡單！', '一：二']);
  assert.deepEqual(plain(pointsOf('', '', '尚未形成結論')), []);
  assert.deepEqual(plain(pointsOf(LINE, '', '### 來源\n\n- https://example.com/a\n- https://example.com/b')), [], 'sources are no points');
});

test('a number, an abbreviation in the middle and a short end never make a point of their own', () => {
  const { sentencesOf } = points();
  assert.deepEqual(plain(sentencesOf('It costs 3.5 dollars at vam.md today. That is less than before. OK.')), ['It costs 3.5 dollars at vam.md today', 'That is less than before. OK']);
  assert.deepEqual(plain(sentencesOf('他說「可以。」然後就走了。真的？真的。')), ['他說「可以。」', '然後就走了。真的？真的']);
});

/** Texts as people and the AI write them, and the points that must come out of each. */
const WRITTEN = [
  ['smaller and larger than', '血糖 <70 或 >180 要就醫。p<0.05，n>30。3*4 等於 12。', ['血糖 <70 或 >180 要就醫', 'p<0.05，n>30', '3*4 等於 12']],
  ['short points', '- 水\n- 黑咖啡\n- 茶', ['水', '黑咖啡', '茶']],
  ['a point the sentence names too', '- 孕婦\n- 吃降血糖藥的人\n- 兒童', ['孕婦', '吃降血糖藥的人', '兒童'], '孕婦和吃降血糖藥的人先別做。'],
  ['plus and minus', '- A 組：+8%\n- A 組：-8%', ['A 組：+8%', 'A 組：-8%']],
  ['a list in a list', '- 不適合的人：\n  - 孕婦\n  - 兒童\n- **快**：\n  只看時鐘', ['不適合的人：孕婦、兒童', '快：只看時鐘']],
  ['a table', '| 做法 | 時間 | 難度 |\n| --- | --- | --- |\n| 16/8 | 每天 8 小時 | 低 |\n| 5:2 | 每週 2 天 | |', ['16/8：時間 每天 8 小時；難度 低', '5:2：時間 每週 2 天']],
  ['a warning beside a list', '效果差不多。但孕婦不能做。\n\n好處有兩個：\n\n- 省時間\n- 規則簡單', ['效果差不多', '但孕婦不能做', '好處有兩個：省時間、規則簡單']],
  ['a line that leads to a list', '先問醫生的人：\n\n- 孕婦\n- 吃降血糖藥的人\n\n做法：\n- 16/8：一天只在 8 小時內吃\n- 5:2：一週兩天少吃', ['先問醫生的人：孕婦、吃降血糖藥的人', '做法：', '16/8：一天只在 8 小時內吃', '5:2：一週兩天少吃']],
  ['where it comes from', '體重少 8%。[NEJM](https://a.b/c)\n\n它有效（來源：[NEJM](https://a.b/c)）。也有人反對（[BMJ](https://a.b/d)，2022）。\n\n- [NEJM](https://a.b/c)\n\n[^1]: [NEJM](https://a.b/c)', ['體重少 8%', '它有效', '也有人反對']],
  ['a page as a word of the sentence', '[NEJM 的試驗](https://a.b/c)說少 8%。', ['NEJM 的試驗說少 8%']],
  ['a condition beside its page', '瘦 8%（僅限男性，[NEJM](https://a.b/c)）。可以做（孕婦除外，見 [BMJ](https://a.b/c)，2022）。\n\n來源：[NEJM](https://a.b/c)', ['瘦 8%（僅限男性）', '可以做（孕婦除外）']],
  ['a page whose title is a question', '它有效（[Does fasting work? A review](https://a.b/c)）。也快（[斷食有效嗎？一篇回顧](https://a.b/c)）。真的。', ['它有效', '也快。真的']],
  ['a number with a comma beside its page', '共 1,000 人（n=1,000, [NEJM](https://a.b/c)）', ['共 1,000 人（n=1,000）']],
  ['a line that leads to pages alone', '很多 app 可以用。\n\n推薦的 app：\n- [Zero](https://a.b/c)', ['很多 app 可以用']],
  ['links that are the answer', '- [Zero](https://a.b/c)\n- [Fastic](https://a.b/d)', ['Zero', 'Fastic']],
  ['pages under their name', '說明。\n\n來源：\n- [Zero](https://a.b/c)', ['說明']],
  ['lines further in by tab', '- 不適合的人：\n\t- 孕婦。\n\t- 兒童', ['不適合的人：孕婦、兒童']],
  ['a number that is no mark of a list', '1、2 型糖尿病的人要小心', ['1、2 型糖尿病的人要小心']],
  ['crossed out', '要早睡。~~要晚睡~~', ['要早睡']],
  ['English dots', 'Studied by Dr. Smith in 2022. See Fig. 2 for it. It is 500 vs. 700 kcal. Adults in the U.S. Army did it.', ['Studied by Dr. Smith in 2022', 'See Fig. 2 for it', 'It is 500 vs. 700 kcal', 'Adults in the U.S. Army did it']],
  ['numbers in a line', '做法有三個 1. 少吃 2. 早睡', ['做法有三個 1. 少吃 2. 早睡']],
  ['by hand', '• 第一點\n・第二點\n1、第三點\n①第四點', ['第一點', '第二點', '第三點', '第四點']],
  ['a line to a thought', '早上不吃\n中午才吃\n晚上八點停', ['早上不吃', '中午才吃', '晚上八點停']],
  ['a callout', '> [!note] 注意\n> 孕婦不能做。', ['孕婦不能做']],
  ['a named line and a bold one', '**可直接貼的指令**\n\n先寫出限制。\n\n**什麼時候不要用**：任務很小。直接做。', ['先寫出限制', '什麼時候不要用：任務很小。直接做']]
];
test('points come out as they were written: nothing changed, nothing lost, no source among them', () => {
  const { pointsOf } = points();
  const said = Object.fromEntries(WRITTEN.map(([name, text, , line]) => [name, plain(pointsOf(line ?? 'X', text, ''))]));
  assert.deepEqual(said, Object.fromEntries(WRITTEN.map(([name, , want]) => [name, want])));
});
// The first chapter of the owner's own book (「右邊在看圖文書的重點 太瑣碎了吧」, 2026-12-28), shortened: each part begins with a story.
const CHAPTER = `你在購車網站上比較兩款車。一款出事時會先保護行人。另一款會先保護你。

![[車.png]]

## 按下購買之前

下面是一個綠色按鈕。你的手停在上面。

> 問卷裡，多數人支持救多數人。

## 市場替我們選了

每一筆訂單都是一票。沒有人投票，結果卻出來了。

## 誰沒有出現在訂單上

行人沒有參加買賣。

## 來源

- https://a.b/c`;
test('a chapter is not cut into sentences for the place on the right: without points of its own it shows the names of its parts', () => {
  const { pointsOf } = points();
  assert.deepEqual(plain(pointsOf('市場替我們選出保護車主的車。', '', CHAPTER)), []);
  const kid = cardOf({ summary: '市場替我們選出保護車主的車。', detail: CHAPTER });
  const [place] = all(page(cardOf({ summary: 'Top.' }), { kids: [kid] }), 'vam-read-inside');
  assert.deepEqual(all(place, 'vam-point-list')[0].children.map(words), ['按下購買之前', '市場替我們選了', '誰沒有出現在訂單上']);
  const written = cardOf({ summary: '市場替我們選出保護車主的車。\n\n- 出事前就寫好先保護誰\n- 後果由行人承擔\n- 立法強制，買的人可能更少', detail: CHAPTER });
  assert.deepEqual(plain(written.bullets), ['出事前就寫好先保護誰', '後果由行人承擔', '立法強制，買的人可能更少'], 'points of its own come first');
});
test('a researched text is told by its conclusion, never by its sources and limits, and not by what the sentence beside it says', () => {
  const { pointsOf } = points();
  const text = `### 關鍵知識\n\n很多背景。還有一段。再一段。又一段。\n\n### 核心結論\n\n- ${LINE}\n- 規則簡單，比較容易做到[^1]\n- 孕婦和吃降血糖藥的人先問醫生\n- 長期還不清楚（[NEJM](https://a.b/c)）\n\n#### 差在哪\n\n- 差在有沒有少吃\n\n### 證據與來源\n\n現有資料不足。`;
  assert.deepEqual(plain(pointsOf(LINE, '', text)), ['規則簡單，比較容易做到', '孕婦和吃降血糖藥的人先問醫生', '長期還不清楚', '差在有沒有少吃']);
  const [list] = all(page(cardOf({ summary: 'Top.' }), { kids: [cardOf({ summary: LINE, detail: text })] }), 'vam-point-list');
  assert.equal(list.children.length, 4, 'all four');
  assert.match(words(list.children[3]), /差在有沒有少吃/);
});
test('a text that names its points in bold is told by those, not by the sentences between them', () => {
  const { pointsOf } = points();
  const text = '**可直接貼的指令**\n\n動手前先寫三行。再提出做法。\n\n**什麼時候該用**：只有一句話的要求。\n\n**什麼時候不要用**：任務很小。';
  assert.deepEqual(plain(pointsOf('X', '', text)), ['什麼時候該用：只有一句話的要求', '什麼時候不要用：任務很小']);
});
test('what someone wrote as a list, or in a line or two, stands there as it is', () => {
  const { pointsOf } = points();
  assert.deepEqual(plain(pointsOf('X', '', '- 水\n- 黑咖啡\n- 茶\n- 咖啡\n- 湯')), ['水', '黑咖啡', '茶', '咖啡', '湯']);
  assert.deepEqual(plain(pointsOf('X', '', '我想先試兩週。中午才吃。')), ['我想先試兩週', '中午才吃']);
  assert.deepEqual(plain(pointsOf('X', '', '## 背景\n\n人少吃一餐。\n\n## 效果\n\n瘦 8 公斤。')), ['背景：人少吃一餐', '效果：瘦 8 公斤']);
});

const cardsOf = (note, { top = false, older = () => false } = {}) => {
  const notes = { get: id => (id === 'a' ? { title: 'A', detail: '', preview: '', ...note } : undefined) };
  const host = { session: () => ({ map: { nodes: [{ id: 'a', path: 'x/A.md' }] }, notes }), plain: () => ({ previewNote: (_, shown) => shown, lacksSummary: () => false }), mapCanvas: () => ({ cardEls: new Map() }), suggested: () => ({ cards: { textWithout: (_, text) => text } }), refs: () => ({ linked: { cardOf: () => undefined, titleOf: () => undefined } }) };
  return new LevelCards(host, () => ({ kids: () => [], parent: () => (top ? null : 'up') }), () => !older());
};
const cardOf = (note, { older = false, ...at } = {}) => cardsOf(note, { ...at, older: () => older }).of('a');
const all = (root, name) => [...(root.classList?.contains(name) ? [root] : []), ...(root.children ?? []).flatMap(child => all(child, name))];
const words = el => [el.textContent ?? el.text ?? '', ...(el.children ?? []).map(words)].join('');
const page = (card, more = {}) => {
  const root = dom.element('div');
  const actions = new Proxy({}, { get: (_, name) => (name === 'naming' ? () => false : name === 'markdown' ? (text, into) => into.createDiv({ text }) : () => undefined) });
  drawReadingFlow(root, { card, path: [], kids: [], show: 'kids', beside: 'kids', suggested: [], related: false, planned: 0, parts: [], next: [], cameFrom: null, back: null, unfolded: new Set(), asked: new Set(), below: () => [], ...more }, actions);
  return root;
};

test('a researched card in a group shows its points as a list on the right, all of them, and of a very long list how many more there are', () => {
  const kid = cardOf({ summary: `${LINE}\n\n- 挑一段守得住的時間\n- 每天一樣\n- 晚餐提早，不是不吃\n- 吃藥的人先問醫生`, preview: PROSE, detail: RESEARCH });
  const [list] = all(page(cardOf({ summary: 'Top.' }), { kids: [kid] }), 'vam-read-inside');
  assert.ok(list, 'the place on the right is there');
  const rows = all(list, 'vam-point-list')[0].children;
  assert.deepEqual(rows.map(row => row.tag), ['li', 'li', 'li', 'li']);
  assert.doesNotMatch(words(list), /公斤|週/, 'the numbers of a study stay in the preview');
  assert.match(words(rows[3]), /./, 'the fourth itself');
  const many = { ...kid, bullets: Array.from({ length: 9 }, (_, i) => `Point ${i + 1}`) };
  const shown = all(page(cardOf({ summary: 'Top.' }), { kids: [many] }), 'vam-point-list')[0].children;
  assert.equal(shown.length, 7);
  assert.match(words(shown[6]), /3/, 'three more: never left out without a word');
  for (const [has, rows] of [[1, 1], [6, 6], [7, 7]])
    assert.equal(all(page(cardOf({ summary: 'Top.' }), { kids: [{ ...kid, bullets: many.bullets.slice(0, has) }] }), 'vam-point-list')[0].children.length, rows);
});

test('a card with cards below it keeps their names, and its points have the place on the right', () => {
  const kid = { ...cardOf({ summary: LINE, preview: PROSE }), below: [{ id: 'k', title: 'Below' }] };
  const root = page(cardOf({ summary: 'Top.' }), { kids: [kid] });
  assert.match(words(all(root, 'vam-read-below')[0]), /Below/);
  assert.equal(all(root, 'vam-point-list').length, 1);
});

test('the page of a text begins with the text: the points that stood on the right of its card are not said again over it, in both looks', () => {
  const { drawReadingPage } = replay.loadLevels(`${base}/reading-page.ts`, { obsidian });
  const listed = `${LINE}\n\n- 只限制時間\n- 不是人人適合`;
  const all4 = { 'a detailed summary': { summary: listed, detail: RESEARCH }, 'a detailed summary over a short text': { summary: listed, detail: '我想先試。' }, 'with a preview too': { summary: listed, preview: PROSE, detail: RESEARCH }, 'a preview': { summary: LINE, preview: PROSE, detail: RESEARCH } };
  for (const [name, note] of Object.entries(all4)) {
    const card = cardOf(note);
    assert.ok(card.bullets.length > 1, `${name}: the right of the card keeps them`);
    const flow = page(card, { show: 'text', beside: 'text', path: [cardOf({ summary: 'The sentence above.' })] });
    assert.equal(all(flow, 'vam-point-list').length, 0, name);
    assert.doesNotMatch(card.own, /只限制時間/, name);
    assert.match(card.own, /我想先試|為什麼會瘦/, name);
    const asked = [];
    drawReadingPage(dom.element('div'), { card, path: [], kids: [], show: 'text', beside: 'text', suggested: [], related: false, planned: 0 }, new Proxy({ markdown: text => asked.push(text), naming: () => false, report: () => undefined }, { get: (known, key) => known[key] ?? (() => {}) }));
    assert.doesNotMatch(asked.join('\n'), /只限制時間/, `${name}, the older look`);
  }
  assert.match(cardOf({ summary: listed }).own, /只限制時間/, 'a card without a text has nothing else to read');
});

test('points without any other place stay over the text: those beyond what a card shows, and those of the top card; a preview that is a list is points', () => {
  const list = n => `${LINE}\n\n${Array.from({ length: n }, (_, i) => `- 第${'一二三四五六七八九'[i]}件事`).join('\n')}`;
  const over = (note, at) => plain(cardOf({ detail: RESEARCH, ...note }, at).over ?? []);
  assert.deepEqual(over({ summary: list(7) }), [], 'seven stand on the card');
  assert.deepEqual(over({ summary: list(9) }), ['第七件事', '第八件事', '第九件事']);
  assert.deepEqual(over({ summary: list(9), detail: `${RESEARCH}\n\n第八件事` }), ['第七件事', '第九件事'], 'what the text has is not said over it');
  assert.deepEqual(over({ summary: list(2) }, { top: true }), ['第一件事', '第二件事']);
  const flow = page(cardOf({ summary: list(9), detail: RESEARCH }), { show: 'text', beside: 'text' });
  assert.equal(all(all(flow, 'vam-read-points')[0], 'vam-point-list')[0].children.length, 3);
  const outline = cardOf({ summary: LINE, preview: '- 只限制時間而且每天都要一樣\n- 不是人人適合，先問醫生', detail: '我想先試。' });
  assert.deepEqual([outline.own.trim(), outline.bullets.length], ['我想先試。', 2]);
});

test('two lists on one card, a long preview and the older look: no point is said twice on a page, and none is lost', () => {
  const list = names => names.map(name => `- ${name}`).join('\n');
  const [mine, other] = [`${LINE}\n\n${list(['只限制時間而且每天都要一樣', '不是人人適合'])}`, list(['先問醫生再開始', '不是人人適合', '孕婦不要試'])];
  const over = (note, at) => plain(cardOf(note, at).over ?? []);
  // The card shows the list under its sentence; the one of the preview has no other place.
  assert.deepEqual(over({ summary: mine, preview: other, detail: '試。' }), ['先問醫生再開始', '孕婦不要試']);
  assert.deepEqual(over({ summary: mine, preview: other, detail: '試。' }, { top: true, older: true }), ['只限制時間而且每天都要一樣', '不是人人適合', '先問醫生再開始', '孕婦不要試']);
  assert.deepEqual(over({ summary: mine, preview: other, detail: '試。' }, { older: true }), [], 'the older look draws both lists on the card');
  // A paragraph over a longer text, on the top card of the older look: the page says it once.
  const long = cardOf({ summary: LINE, preview: PROSE, detail: `${RESEARCH}\n\n${'還有很多別的話。'.repeat(30)}` }, { top: true, older: true });
  assert.deepEqual([long.over, long.before], [undefined, PROSE]);
  // The look changes in the settings while the map is open: nothing kept from the other one.
  let older = true;
  const same = cardsOf({ summary: other.replace(/^/, `${LINE}\n\n`), preview: list(Array.from({ length: 9 }, (_, i) => `第${'一二三四五六七八九'[i]}件不同的事`)), detail: '我想先做。' }, { older: () => older });
  assert.equal(same.of('a').over, undefined);
  older = false;
  assert.equal(same.of('a').over.length, 9);
});

test('over a text stands the sentence of the card above, in the way back', () => {
  const root = page(cardOf({ summary: LINE, detail: RESEARCH }), { show: 'text', beside: 'text', path: [cardOf({ summary: 'The sentence above.' })] });
  assert.match(words(all(root, 'vam-read-above')[0]), /The sentence above/);
});

test('a point with a name: the name in bold over its sentence, beside a card and on the whole map; a list the user made bold reads the same', () => {
  const { drawPoints } = replay.loadLevels(`${base}/point-list.ts`, { obsidian });
  const card = cardOf({ summary: `${LINE}\n\n- **用錢投票**：市場只看誰付錢\n- 沒有名稱的一句\n- **Voting**: It looks at who pays` });
  assert.deepEqual(plain(card.bullets), ['用錢投票\n市場只看誰付錢', '沒有名稱的一句', 'Voting\nIt looks at who pays']);
  const rows = all(page(cardOf({ summary: 'Top.' }), { kids: [card] }), 'vam-point-list')[0].children;
  assert.deepEqual(rows.map(row => all(row, 'vam-point-name').map(words)), [['用錢投票'], [], ['Voting']]);
  assert.deepEqual(rows.map(words), ['用錢投票 市場只看誰付錢', '沒有名稱的一句', 'Voting It looks at who pays']);
  const pressed = [];
  const list = dom.element('div');
  drawPoints(list, card.bullets, 6, (_event, point) => pressed.push(point));
  assert.equal(all(list, 'vam-point-name').length, 2);
  // A preview or a text that names its points keeps the look it had.
  assert.deepEqual(plain(cardOf({ summary: LINE, preview: '- **快**：只看時鐘\n- **慢**：看月份' }).bullets), ['快：只看時鐘', '慢：看月份']);
});

test('the sentence of the card above goes away where the name of this card takes its place', () => {
  const css = require('node:fs').readFileSync(require('node:path').join(__dirname, '../styles.css'), 'utf8');
  assert.match(css, /\.is-flow\.is-down \.vam-read-here \{ display: block; \}/);
  assert.match(css, /\.is-flow\.is-down \.vam-read-above \{ display: none; \}/);
});
test('names of sections: one more than fits stands there itself, since "1 more" would take the same line; two more are counted', () => {
  const { drawPartList, FEW_NAMES } = replay.loadLevels(`${base}/point-list.ts`, { obsidian });
  const lines = names => drawPartList(dom.element('div'), names.map(text => ({ text, at: text })), FEW_NAMES, () => {}).children.map(words);
  assert.deepEqual(lines(['a', 'b', 'c', 'd']), ['a', 'b', 'c', 'd']);
  const [three, more] = [lines(['a', 'b', 'c', 'd', 'e']).slice(0, 3), lines(['a', 'b', 'c', 'd', 'e'])[3]];
  assert.deepEqual(three, ['a', 'b', 'c']);
  assert.match(more, /2/);
});
