// Book kinds, P4: 圖解書 order. The compose-figures step: parsing, the program's checks of every block, sections and assembly.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const S = require('./support.cjs');

const compose = S.load('core/steps/book-pipeline/compose-figures.ts');
const plain = value => JSON.parse(JSON.stringify(value));

const DRAFT = [
  '### 轉盤實驗',
  '受試者先看到轉盤停在 10 時，估計約 25%；停在 65 時，估計約 45%[^1]。數字本身沒有意義，卻拉動了判斷。',
  '',
  '### 為什麼有效',
  '人會把眼前的數字當作起點，再從那裡調整，通常調得不夠。',
  '',
  '[^1]: https://example.org/anchor'
].join('\n');
const sections = compose.splitDraft(DRAFT);
const BAR = { type: 'bar', unit: '%', groups: [{ label: '轉盤 10', values: [{ value: '25' }] }, { label: '轉盤 65', values: [{ value: '45' }] }] };
const ctx = (over = {}) => ({ sections, draft: DRAFT, slots: [1, 2], caps: compose.sectionCaps(sections, 400, '字'), unit: '字', ...over });
const block = (over = {}) => ({ from: '轉盤實驗', slot: 1, title: '錨定', text: '先看到的數字像一個錨，後面的估計都繞著它。', figure: BAR, ...over });
const check = (blocks, over) => plain(compose.checkComposedBlocks(blocks, ctx(over)));
const codes = (blocks, over) => check(blocks, over).rejected.map(r => r.code);

test('splitDraft: two or more ### headings make sections; fewer than two make one section for the whole draft', () => {
  assert.deepEqual(plain(sections.map(s => s.heading)), ['轉盤實驗', '為什麼有效']);
  const one = compose.splitDraft('只有一段話，沒有小標題。\n〔圖位 1〕\n還有第二段。');
  assert.equal(one.length, 1);
  assert.equal(one[0].heading, '');
  assert.ok(!one[0].text.includes('〔'), 'markers are not shown to the model');
  assert.equal(compose.splitDraft('前言\n\n### 唯一的小標題\n內文').length, 1, 'one ### heading is still one block');
  const lead = compose.splitDraft('前言有字\n### A\na\n### B\nb');
  assert.deepEqual(plain(lead.map(s => s.heading)), ['', 'A', 'B']);
  const fenced = compose.splitDraft('### A\n```\n### not a heading\n```\n### B\nb');
  assert.deepEqual(plain(fenced.map(s => s.heading)), ['A', 'B']);
});

test('check: a good block is accepted with the canonical figure and its slot', () => {
  const out = check([block()]);
  assert.deepEqual(out.rejected, []);
  assert.equal(out.accepted.length, 1);
  assert.equal(out.accepted[0].section, 0);
  assert.equal(out.accepted[0].slot, 1);
  assert.equal(out.accepted[0].fence, 'vam-figure');
});

test('check: a number in the figure that the draft does not have is refused', () => {
  const bad = { ...BAR, groups: [{ label: 'A', values: [{ value: '25' }] }, { label: 'B', values: [{ value: '77' }] }] };
  assert.deepEqual(codes([block({ figure: bad })]), ['number_not_in_text']);
});

test('check: a number in the short text that the draft does not have is refused (also a number in a footnote-free link text)', () => {
  assert.deepEqual(codes([block({ text: '影響大約有 88% 的人。' })]), ['number_not_in_draft']);
  assert.deepEqual(check([block({ text: '轉盤停在 10 的人，估計比停在 65 的低。' })]).rejected, []);
});

test('check: a link or footnote the draft does not have is refused; one it has is allowed', () => {
  assert.deepEqual(codes([block({ text: '見 [來源](https://evil.example/x)。' })]), ['link_not_in_draft']);
  assert.deepEqual(codes([block({ text: '這點見[^9]。' })]), ['link_not_in_draft']);
  assert.deepEqual(check([block({ text: '這點見 [來源](https://example.org/anchor)。' })]).rejected, []);
  assert.deepEqual(check([block({ text: '這點見[^1]。' })]).rejected, []);
});

test('check: an unknown heading is refused', () => {
  assert.deepEqual(codes([block({ from: '不存在的標題' })]), ['unknown_heading']);
});

test('check: text with a fence, image, HTML, marker, comment, heading, list or quote is refused', () => {
  for (const text of ['```js\nx\n```', '看 ![a](https://e.com/a.png)', '<b>粗</b>', '〔圖位 3〕', '<!-- x -->', '# 標題', '- 項目', '> 引用', '%%x%%', '1. 一', '| a | b |'])
    assert.deepEqual(codes([block({ text })]), ['unsafe_text'], text);
});

test('check: an unsafe chart title or body is refused by the shared chart and figure checks', () => {
  assert.deepEqual(codes([block({ title: '<b>x</b>' })]), ['unsafe_text']);
  assert.deepEqual(codes([block({ figure: undefined, mermaid: 'flowchart TD\n A["a"] --> B["<b>"]' })]), ['angle']);
  assert.deepEqual(codes([block({ figure: undefined, mermaid: 'flowchart TD\n click A callback' })]).length, 1);
  assert.deepEqual(codes([block({ figure: undefined, mermaid: 'timeline\n 10 : 轉盤\n 99 : 無' })]), ['number_not_in_text']);
});

test('check: no figure, both figures, no slot, an unplanned slot and a used slot are refused', () => {
  assert.deepEqual(codes([block({ figure: undefined })]), ['no_figure']);
  assert.deepEqual(codes([block({ mermaid: 'timeline\n 10 : 轉盤' })]), ['both_figures']);
  assert.deepEqual(codes([block({ slot: undefined })]), ['no_slot']);
  assert.deepEqual(codes([block({ slot: 7 })]), ['no_slot']);
  const two = check([block(), block({ from: '為什麼有效', figure: { ...BAR } })]);
  assert.deepEqual(two.rejected.map(r => r.code), ['slot_used']);
  assert.equal(two.accepted.length, 1);
});

test('check: a text over 1.2x of its share of the ceiling is refused; the ceiling is shared by the sections', () => {
  const caps = compose.sectionCaps(sections, 100, '字');
  assert.ok(caps.every(n => n >= 1));
  assert.ok(caps.reduce((a, b) => a + b, 0) <= 120 + sections.length, 'together at most 1.2x of the ceiling (plus rounding)');
  assert.deepEqual(codes([block({ text: '字'.repeat(500) })]), ['too_long']);
});

test('check: a text that repeats most of its figure numbers is refused; saying why is not', () => {
  assert.deepEqual(codes([block({ text: '轉盤停在 10 時是 25%，停在 65 時是 45%。' })]), ['figure_retold']);
  assert.deepEqual(codes([block({ text: '轉盤停在 10 時的估計是 25%，差距說明起點會拉動判斷。' })]), []);
  assert.deepEqual(codes([block({ text: '先看到的數字像一個錨，後面的估計都繞著它。' })]), []);
});

test('check: the first block for a section decides; a second is ignored; a second ask only fills the open sections', () => {
  const out = check([block(), block({ slot: 2, title: '另一張' })]);
  assert.equal(out.accepted.length, 1);
  const again = check([block({ from: '轉盤實驗' }), block({ from: '為什麼有效', slot: 2, text: '調整不足讓偏差留了下來。' })], { open: new Set([1]), taken: new Set([1]) });
  assert.deepEqual(again.accepted.map(b => b.section), [1]);
});

test('parse: malformed items are dropped alone; a reply that is not JSON throws', () => {
  const out = compose.parseComposeFigures(JSON.stringify({ blocks: [null, 'x', { text: '', title: 't' }, { from: 'A', text: 't', title: 't', slot: 1, figure: BAR }, { from: 'B', text: 't', title: 't', figure: [] }] }));
  assert.deepEqual(plain(out.map(b => b.from)), ['A', 'B']);
  assert.throws(() => compose.parseComposeFigures('nope'));
  assert.throws(() => compose.parseComposeFigures('{"blocks":"x"}'));
});

test('assemble: heading, marker, text in the draft order; a section with no block keeps its draft; markers of taken slots do not come back', () => {
  const marked = compose.splitDraft('### A\n〔圖位 1〕\n甲內文\n### B\n〔圖位 2〕\n乙內文');
  const acc = [{ section: 0, text: '甲的簡短說明', slot: 2, title: 't', body: 'x', fence: 'vam-figure' }];
  const out = compose.assembleComposed(marked, acc);
  assert.equal(out, '### A\n\n〔圖位 2〕\n\n甲的簡短說明\n\n### B\n\n乙內文');
  const kept = compose.assembleComposed(marked, [{ section: 1, text: '乙的簡短說明', slot: 2, title: 't', body: 'x' }]);
  assert.equal(kept, '### A\n〔圖位 1〕\n甲內文\n\n### B\n\n〔圖位 2〕\n\n乙的簡短說明');
});

test('render: the prompt carries the draft, the points and the rule that the text must say what the figure cannot', () => {
  const prompt = compose.composeFiguresStep.render({ language: 'zh-TW', model: 'm', reasoning: 'low', chapter: '錨定效應', sections, points: ['轉盤'], slots: [{ index: 1, kind: 'diagram', explains: '估計' }], ceiling: 400, unit: '字' });
  assert.match(prompt, /轉盤實驗/); assert.match(prompt, /what the figure cannot show/); assert.match(prompt, /about 400 字/);
  const again = compose.composeFiguresStep.render({ language: 'zh-TW', model: 'm', reasoning: 'low', chapter: 'c', sections, points: [], slots: [], ceiling: 400, unit: '字', again: { from: ['為什麼有效'], problems: [{ from: '為什麼有效', code: 'too_long' }] } });
  assert.match(again, /second try/); assert.ok(!again.includes('轉盤實驗'), 'only the asked sections are shown'); assert.match(again, /too_long/);
});

test('check: text or title that the shared markdown guard would change is refused (inline queries, Templater, address-loading math)', () => {
  const bad = ['`= this.file.name` 之後', '`$= dv.pages()` 之後', '<% tp.file.title %> 之後', '公式 $\\style{background:url(https://e.com/x)}{x}$ 之後', '公式 $\\mmlToken{mi}{x}$ 之後'];
  for (const text of bad) {
    assert.deepEqual(codes([block({ text })]), ['unsafe_text'], 'text: ' + text);
    assert.deepEqual(codes([block({ title: text })]), ['unsafe_text'], 'title: ' + text);
  }
});

test('check: ordinary prose with inline code, a link, a footnote and a plain formula still passes; CRLF is not a change', () => {
  const text = '呼叫 `anchor()` 後，見 [來源](https://example.org/anchor)[^1]，式子 $a+b=c$ 說明起點。\r\n第二段。';
  assert.deepEqual(check([block({ text })]).rejected, []);
});
