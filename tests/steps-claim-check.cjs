// The claim check of a full research: tagged statements are held against fetched page text; an estimate must come of verified
// source numbers; what neither holds is taken out of the note. Includes the re-enable gate (false flags < 30%, altered numbers caught >= 90%).
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { load } = require('./support.cjs');
const { checkClaims, cutFromSummary, removeClaims, parseClaims } = load('core/claim-check.ts');

const A = 'https://a.example.tw/ev';
const B = 'https://b.example.tw/ev';
const PAGES = {
  [A]: 'Gogoro 2026 年上半年掛牌 28,176 輛，全市場共 708,406 輛。大安區一樓店面平均月租為每坪 3,200 元，較上季微升 1.6%。巷弄店面租金約為主要幹道的六至七成。',
  [B]: '捷運全線日均運量 210.2 萬人次，營運里程 131.1 公里。月租 120,000 元，面積 26 坪。'
};
const pageOf = url => PAGES[url];
const src = (text, url) => ({ text, url, basis: 'source', from: [] });
const est = (text, from) => ({ text, url: '', basis: 'estimate', from });

test('source claims hold when the page has every number of the text, in any spelling', () => {
  const v = checkClaims([src('每坪 3,200 元', A), src('1.6%', A), src('210.2萬人次', B), src('七成', A), src('28176 輛', A)], pageOf);
  assert.deepEqual(v.map(x => x.ok), [true, true, true, true, true]);
});

test('a number the page does not hold, or an unread page, fails', () => {
  const v = checkClaims([src('每坪 3,300 元', A), src('占 3.98%', A), src('210.2萬人次', 'https://c.example.tw/x')], pageOf);
  assert.deepEqual(v.map(x => [x.ok, x.why]), [[false, 'absent'], [false, 'absent'], [false, 'unread']]);
});

test('an estimate is valid when its inputs are verified source numbers and it comes of them', () => {
  const ok = checkClaims([src('28,176 輛', A), src('708,406 輛', A), est('3.98%', ['28,176', '708,406'])], pageOf);
  assert.equal(ok[2].ok, true);
  const rent = checkClaims([src('120,000 元', B), src('26 坪', B), est('4,615 元', ['120,000', '26'])], pageOf);
  assert.equal(rent[2].ok, true);
  const wrong = checkClaims([src('28,176 輛', A), src('708,406 輛', A), est('5.5%', ['28,176', '708,406'])], pageOf);
  assert.equal(wrong[2].ok, true, 'the arithmetic of an estimate is shown, not judged');
  const ungrounded = checkClaims([est('3.98%', ['28,176', '708,406'])], pageOf);
  assert.equal(ungrounded[0].why, 'ungrounded');
});

test('removeClaims takes out the sentence, the table cell, and leaves headings and sources', () => {
  const note = ['## 租金 3,300', '大安區月租每坪 3,300 元[^1]。巷弄約七成[^1]。', '| 區 | 租金 |', '| --- | --- |', '| 大安 | 3,300 元 |', '- 空置率 9%[^1]。', '', '[^1]: 租金 3,300 元的來源 https://a.example.tw/ev'].join('\n');
  const out = removeClaims(note, [src('3,300 元', A), src('9%', A)]);
  assert.equal(out.removed, 2);
  assert.equal(out.text, ['## 租金 3,300', '巷弄約七成[^1]。', '| 區 | 租金 |', '| --- | --- |', '| 大安 | — |', '', '[^1]: 租金 3,300 元的來源 https://a.example.tw/ev'].join('\n'));
});

test('parseClaims keeps only well-formed tags', () => {
  const list = parseClaims([{ text: 'x 5', url: 'https://a.example.tw', basis: 'source', from: [] }, { text: 'y', url: 'http://no', basis: 'source', from: [] }, { text: 'z 3', url: '', basis: 'estimate', from: ['1', '2'] }, { text: 'bad', basis: 'guess' }]);
  assert.equal(list.length, 2);
});

test('gate: correct tags are never flagged (< 30% false flags) and altered numbers are caught (>= 90%)', () => {
  const truths = ['28,176', '708,406', '3,200', '1.6', '210.2', '131.1', '120,000', '26'];
  let flagged = 0;
  for (const n of truths) if (!checkClaims([src(`${n}`, n === '210.2' || n === '131.1' || n === '120,000' || n === '26' ? B : A)], pageOf)[0].ok) flagged++;
  assert.ok(flagged / truths.length < 0.3, `false flags ${flagged}/${truths.length}`);
  const altered = ['28,716', '708,046', '3,230', '1.9', '201.2', '131.7', '102,000', '28', '3.98', '4,100'];
  let caught = 0;
  for (const n of altered) if (!checkClaims([src(n, A)], pageOf)[0].ok && !checkClaims([src(n, B)], pageOf)[0].ok) caught++;
  assert.ok(caught / altered.length >= 0.9, `caught ${caught}/${altered.length}`);
});

test('wordings are not enforced; 一五０ is 150; rounded and per-100 estimates hold', () => {
  const P = 'https://p.example.tw/law';
  const pages = { [P]: '營業面積一五０平方公尺以下。新車掛牌占比 5.5%，月租由 80 萬調高到 110 萬。' };
  const of = url => pages[url];
  const v = checkClaims([
    { text: '集中在永康街與東區', url: P, basis: 'source', from: [] },
    { text: '150 平方公尺以下', url: P, basis: 'source', from: [] },
    { text: '5.5%', url: P, basis: 'source', from: [] },
    { text: '80 萬', url: P, basis: 'source', from: [] },
    { text: '110 萬', url: P, basis: 'source', from: [] },
    { text: '每 100 輛約 5 到 6 輛', url: '', basis: 'estimate', from: ['5.5'] },
    { text: '漲幅約 37.5%', url: '', basis: 'estimate', from: ['80', '110'] }
  ], of);
  assert.deepEqual(v.map(x => x.ok), [true, true, true, true, true, true, true]);
});

test('a cut that would leave a lone ** is not made; an unread page is never removed', () => {
  const claim = { text: '3,300 元', url: A, basis: 'source', from: [] };
  const line = '**每坪 3,300 元。巷弄約七成。**';
  assert.equal(removeClaims(line, [claim]).removed, 0);
  const { removable } = load('core/claim-check.ts');
  assert.equal(removable({ claim, ok: false, why: 'unread' }), false);
  assert.equal(removable({ claim, ok: false, why: 'absent' }), true);
});

test('an input that is a range ("10–15%") counts as its two numbers', () => {
  const P = 'https://r.example.tw/rent';
  const of = () => '營業額約 2,786 萬元，租金占營收 10–15%。';
  const v = checkClaims([
    { text: '2,786', url: P, basis: 'source', from: [] },
    { text: '10–15%', url: P, basis: 'source', from: [] },
    { text: '約 18,573 元', url: '', basis: 'estimate', from: ['2,786', '10–15%'] }
  ], of);
  assert.equal(v[2].ok, true);
});

// Both statements were cut from a right note in the live check of 2026-12-22 (coffee market).
test('148.7十億 is a page\'s 148.7 billion, and an estimate may name 26.95 for a page\'s 26.95 million', () => {
  const C = 'https://c.example.tw/coffee';
  const page = 'The market is USD 148.7 billion in 2026. World consumption is 179.3 million bags, the US 26.95 million bags.';
  const v = checkClaims(
    [src('148.7十億美元', C), src('179.3百萬袋', C), src('26.95百萬袋', C), est('約占全球15%', ['26.95', '179.3']), src('184.7十億美元', C), est('9%', ['27.95', '179.3'])],
    () => page
  );
  assert.deepEqual(v.map(x => x.ok), [true, true, true, true, false, false]);
});

test('removeClaims: a failed number is a whole number: "8%" does not take out "18%", nor "15.0" "115.0" or "15.05"', () => {
  const line = '空置率 18%，月租 115.0 元，管理費 15.05 元。';
  assert.equal(removeClaims(line, [src('8%', A), src('15.0', A)]).text, line);
  assert.equal(removeClaims('空置率 18%。月租漲 8%。', [src('8%', A)]).text, '空置率 18%。');
});

test('a page that writes 7 萬 8,930 with spaces holds 78,930, and a right sentence stays', () => {
  const { pageAmountsOf } = load('core/source-number-check.ts');
  const page = '去年台灣電動機車銷售 4 萬 9,228 輛，相較 2024 年銷售 7 萬 8,930 輛，下滑 37.64%。資本額 1 億 2,000 萬元。';
  const claims = [src('49,228 輛', A), src('78,930 輛', A), src('1.2 億元', A), src('7 萬 8,930 輛', A)];
  assert.deepEqual(checkClaims(claims, () => page).map(item => item.ok), [true, true, true, true]);
  assert.equal(checkClaims([src('7 萬 8,930 輛', A)], () => '共 78,930 輛')[0].ok, true);
  assert.equal(checkClaims([src('78,390 輛', A)], () => page)[0].ok, false);
  // Two numbers that may only stand side by side are both kept, and never make a third.
  const amounts = text => [...pageAmountsOf(text)];
  for (const [text, has, not] of [
    ['約 3 萬 5 人一組', ['30000'], '30005'], ['售出 2 萬 2025 年', ['20000'], '22025'], ['花 5 萬 300 人參加', ['50000', '300'], '50300'],
    ['補助 3 萬 500 人參加', ['30000', '500'], '30500'], ['總價 1,280 萬 320 坪', ['12800000', '320'], '12800320'], ['3 萬 8000元', ['30000', '8000'], '38000'],
    ['80 萬 25 萬', ['800000', '250000'], '1050000'], ['營收 80 萬 120 萬 150 萬', ['800000', '1200000', '1500000'], '2000000'], ['3 萬 2024', ['30000', '2024'], '32024'],
    ['7 萬 8,930 輛', ['70000', '8930', '78930'], '']
  ]) {
    for (const amount of has) assert.ok(amounts(text).includes(amount), `${text}: ${amount} in ${amounts(text)}`);
    assert.ok(!amounts(text).includes(not), `${text}: no ${not}`);
  }
  assert.equal(checkClaims([src('500 人', A)], () => '補助 3 萬 500 人參加')[0].ok, true, 'a right sentence stays');
  assert.equal(checkClaims([src('30,500', A)], () => '補助 3 萬 500 人參加')[0].ok, false);
});

test('a worked-out number taken out of a cell takes its label with it', () => {
  const row = '| 2024 | 78,757 輛 | 約 10.46%（推算） | 17,763 輛（約 22.6%，推算） |';
  const cells = text => text.split('|').slice(1, -1).map(cell => cell.trim());
  assert.deepEqual(cells(removeClaims(row, [est('約 10.46%', [])]).text).slice(0, 3), ['2024', '78,757 輛', '—']);
  assert.deepEqual(cells(removeClaims(row, [est('22.6%', [])]).text)[3], '17,763 輛');
  assert.match(removeClaims(row, [est('約 10.46%', [])]).text, /22\.6%/);
  // A bracket that says something with a number of its own stays.
  assert.match(removeClaims('| a | 5%（推算，2024 年） |', [est('5%', [])]).text, /推算,2024 年/);
});

const MARK = '（查不到來源）';
const cutLost = (text, lost, body = '') => JSON.parse(JSON.stringify(cutFromSummary(text, [].concat(lost).map(item => est(item, ['1'])), body, MARK)));

test('the summary and preview do not go on stating what the body lost', () => {
  const summary = '電動機車掛牌數由2022年87,447輛降至2025年49,128輛，為近四年最低。占機車市場約12%降至6.9%。Gogoro份額下滑，光陽電動上升。';
  const shown = cutLost(summary, '約 6.9%');
  assert.equal(shown.text, '電動機車掛牌數由2022年87,447輛降至2025年49,128輛，為近四年最低。Gogoro份額下滑，光陽電動上升。');
  assert.deepEqual([shown.removed, shown.left.length], [1, 0]);
  const table = cutLost('掛牌數降到 49,128 輛。Gogoro 第一。\n\n| 年度 | 占比 |\n|---|---|\n| 2025 | 6.9%（推算） |\n| 2022 | 12% |', '約 6.9%').text;
  assert.doesNotMatch(table, /6\.9|推算/);
  assert.match(table, /12%/);
  // A text that would lose more than half stays, says so where it stands, and is reported; so is a heading.
  const whole = cutLost('占比 6.9%。', '約 6.9%');
  assert.deepEqual([whole.text, whole.left.length], ['占比 6.9%。（查不到來源）', 1]);
  const heading = cutLost('## 占比 6.9%\n\nGogoro 仍是第一，光陽第二。', '約 6.9%');
  assert.deepEqual([heading.text.split('\n')[0], heading.left.length], ['## 占比 6.9%（查不到來源）', 1]);
});

test('a cut leaves no half sentence behind', () => {
  const rest = 'Gogoro 仍是第一，光陽第二，兩家都在縮小，其他品牌的差距也越來越小。';
  for (const line of ['根據公路局統計，占比只有 6.9%。', '不只銷量下滑，占比也只剩 6.9%。', '雖然銷量增加，但占比只有 6.9%。']) assert.equal(cutLost(line + rest, '約 6.9%').text, rest);
  assert.equal(cutLost('In 2025, the share is 6.9%. Gogoro is still the first brand of the country.', 'about 6.9%').text.trim(), 'Gogoro is still the first brand of the country.');
});

test('a rounded number the body lost takes out no other number', () => {
  const more = '另外還有一段說明，寫的是別的事情。';
  for (const [lost, text] of [
    ['約 3 萬', '月租 3 萬 5,000 元。'], ['約 3 萬', '月租約 3 萬 5,000 元。'], ['約 1 億', '資本額 1 億 2,000 萬元。'], ['約 5', '有 5 家公司。'],
    ['約 8%', '漲幅 5%～8%。'], ['約 8%', '漲幅 8%-12%。'], ['約', '約有三家。'], ['about', 'It grew about a half.']
  ]) assert.deepEqual(cutLost(text + more, lost), { text: text + more, removed: 0, left: [] }, `${lost}: ${text}`);
  // The body still has that number for something else: only the wording that failed goes.
  const taipei = 'It grew 5% in Taipei. The rest of the country stayed where it was all year.';
  assert.equal(cutLost(taipei, 'about 5%', 'Sales grew 5% in Taipei [a](https://a.example.tw/ev).').text, taipei);
  assert.doesNotMatch(cutLost('占比降至 8%。' + more, '約 8%').text, /8%/, '降至 is no range');
});

test('a claim and its page may write the same number apart or together, with or without the comma', () => {
  const holdsOn = (text, page) => checkClaims([src(text)], () => page)[0].ok;
  for (const [text, page] of [
    ['月租 3 萬 5,000 元', '月租 3 萬 5000 元'], ['月薪 7 萬 8,930 元', '平均月薪 7 萬 8930 元'], ['3 萬 5 千元', '租金 3 萬 5000元'],
    ['預算 3 萬 1,200 人參加', '預算 3 萬，共 1,200 人參加'], ['1,280 萬 3,200 坪', '總價 1,280 萬，3,200 坪'], ['月薪 78,930 元', '平均月薪 7 萬 8,930 元']
  ]) assert.equal(holdsOn(text, page), true, `${text} on ${page}`);
  assert.equal(holdsOn('月薪 7 萬 8,930 元', '平均月薪 7 萬 9,930 元'), false);
  assert.equal(holdsOn('30,500 人', '補助 3 萬 500 人參加'), false);
});

test('the mark never stands inside a link, and a cell keeps its words, links and pictures', () => {
  for (const text of ['占比 6.9% [來源](https://a.example/c?id=1)。', 'Share is 6.9% ([IEA](https://iea.example/r?id=9)).', '占比 6.9%，見 https://a.example/c?id=1 。']) {
    const shown = cutLost(text, '6.9%').text;
    for (const url of text.match(/https:[^\s)]+/g)) assert.ok(shown.includes(url), shown);
    assert.match(shown, /查不到來源/);
  }
  const cell = (value, lost) => removeClaims(`| 項目 | ${value} |`, [est(lost, ['1'])]).text.split('|')[2].trim();
  assert.equal(cell('合約 6.9%', '6.9%'), '合約 —');
  assert.equal(cell('接近 3 萬', '3 萬'), '接近 —');
  assert.equal(cell('約 6.9%（推算）', '6.9%'), '—');
  assert.equal(cell('占比 6.9% [IEA](https://iea.example/estimated-sales)', '6.9%'), '占比 — [IEA](https://iea.example/estimated-sales)');
  assert.equal(cell('6.9% ![x](estimate.png)', '6.9%'), '— ![x](estimate.png)');
  assert.equal(cell('6.9% `f(estimate)`', '6.9%'), '— `f(estimate)`');
});

test('a rounded number is no part of a longer number, a range in words, or another unit', () => {
  const more = '另外還有一段說明，寫的是別的事情，而且寫得比較長一點。';
  for (const [lost, text] of [
    ['約 3 萬', '月租 3 萬五千元。'], ['約 3 萬', '參加的有 3 萬多人。'], ['約 3 千', '來了 3 千 5 百人。'], ['約 200 萬', '資本額 5 億 200 萬元。'],
    ['約 100', '有 100 萬人。'], ['about 500', 'It sold 500 million units. '], ['about 8%', 'Growth is 5% to 8%. '], ['about 8%', 'It grew between 5% and 8%. '], ['約 8%', '漲幅 5%\u22128%。']
  ]) assert.equal(cutLost(text + more, lost).text, text + more, `${lost}: ${text}`);
});
