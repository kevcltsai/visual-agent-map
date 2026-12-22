// The coverage pass of a full research: a number nothing holds (no tag, no read page, no sum of the sentence's own numbers) is taken
// out with its sentence; numbers that need no source, assumptions, unread pages and the user's own text are left alone.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { load } = require('./support.cjs');
const { dropUncovered } = load('core/number-coverage.ts');

const A = 'https://a.example.tw/ev';
const U = 'https://u.example.tw/unread';
const PAGES = { [A]: 'Gogoro 上半年掛牌 28,176 輛，全市場共 708,406 輛。月租每坪 3,200 元。' };
const pageOf = url => PAGES[url];
const src = (text, url) => ({ text, url, basis: 'source', from: [] });
const note = lines => [...lines, '', `[^1]: a ${A}`, `[^2]: u ${U}`].join('\n');

test('an untagged number a read page holds stays; one nothing holds is taken out with its sentence', () => {
  const out = dropUncovered(note(['Gogoro 掛牌 28,176 輛[^1]。大安區空置率達 9.7%[^1]。']), [], pageOf);
  assert.equal(out.removed, 1);
  assert.match(out.text, /^Gogoro 掛牌 28,176 輛\[\^1\]。$/m);
  assert.doesNotMatch(out.text, /9\.7%/);
});

test('a tagged claim, a sum of the sentence\'s own numbers and a written assumption stay', () => {
  const lines = ['新店租金 5,400 元[^1]。', '兩店合計 31,376 輛，是 28,176 加 3,200 的結果。', '假設成長率為 12.5%，三年後約 80 萬。'];
  const out = dropUncovered(note(lines), [src('5,400 元', A)], pageOf);
  assert.equal(out.removed, 0);
  assert.equal(out.text, note(lines));
});

test('numbers that need no source are never looked at: years, steps, ordinals, counts, small whole numbers', () => {
  const lines = ['2026 年 6 月起，步驟 3 要先做第二輪，兩個方法與 3 種做法都可以，共 7 家。', '- 第 4 點：2027-08 前完成。'];
  const out = dropUncovered(note(lines), [], pageOf);
  assert.equal(out.removed, 0);
  assert.equal(out.text, note(lines));
});

test('a sentence that cites a page the program could not read is left as it is', () => {
  const lines = ['空置率達 9.7%[^2]。'];
  assert.equal(dropUncovered(note(lines), [], pageOf).removed, 0);
});

test('a table cell nothing holds becomes a dash and the row stays; headings, code and footnotes are untouched', () => {
  const lines = ['## 空置率 9.7%', '| 區 | 租金 |', '| --- | --- |', '| 大安 | 8,888 元 |', '| 信義 | 3,200 元 |', '```', '9.7%', '```'];
  const out = dropUncovered(note(lines), [], pageOf);
  assert.equal(out.removed, 1);
  assert.match(out.text, /\| 大安 \| — \|/);
  assert.match(out.text, /\| 信義 \| 3,200 元 \|/);
  assert.match(out.text, /## 空置率 9\.7%/);
  assert.match(out.text, /```\n9\.7%\n```/);
});

test('only the run\'s own text is looked at when `only` is given: the user\'s sentences stay', () => {
  const mine = '我自己記的月租 12,345 元。';
  const run = '空置率達 9.7%[^1]。';
  const out = dropUncovered(note([mine, run]), [], pageOf, { only: run });
  assert.equal(out.removed, 1);
  assert.match(out.text, /我自己記的月租 12,345 元。/);
  assert.doesNotMatch(out.text, /9\.7%/);
});

const { markUnreadSources } = load('core/number-coverage.ts');

test('a sentence that cites an unread page gets the mark once; read pages, tables, headings and the user\'s text stay', () => {
  const lines = ['空置率達 9.7%[^2]。月租 3,200 元[^1]。', '| 區 | 租金 |', '## 標題[^2]', '我自己寫的一句[^2]。'];
  const first = markUnreadSources(note(lines), pageOf, 'zh-TW', { only: lines[0] });
  assert.equal(first.marked, 1);
  assert.match(first.text, /空置率達 9\.7%\[\^2\]。（這個來源沒讀到）月租 3,200 元\[\^1\]。/);
  assert.match(first.text, /我自己寫的一句\[\^2\]。\n/);
  assert.equal(markUnreadSources(first.text, pageOf, 'zh-TW', { only: lines[0] }).marked, 0);
  assert.equal(markUnreadSources(note(['月租 3,200 元[^1]。']), pageOf, 'zh-TW').marked, 0);
});

test('a picture or an address with a query is no sentence of the note: its digits are never counted', () => {
  const lines = ['![圖](https://img.example.tw/a.webp?w=600&output=webp)', '詳見 https://x.example.tw/p?id=9731&page=4。'];
  const out = dropUncovered(note(lines), [], pageOf);
  assert.equal(out.removed, 0);
  assert.equal(out.text, note(lines));
});
