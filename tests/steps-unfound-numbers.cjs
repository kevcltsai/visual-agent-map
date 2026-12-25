// The numbers of a full research that no page holds: which go, which stay and say so (core/unfound-numbers.ts).
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { load, obsidian } = require('./support.cjs');
const U = load('core/unfound-numbers.ts', { obsidian });
const check = load('core/source-check.ts', { obsidian });
const { noteCitations } = load('core/steps/research-proof/citations.ts', { obsidian });

const plain = value => JSON.parse(JSON.stringify(value));
const A = 'https://tea.example/outlook';
const B = 'https://shut.example/x';
const source = (id, url, text) => ({ id, url, status: text ? 'read' : 'unreadable', text });
const PAGE = '秘魯去年用掉 4,120 千袋茶葉，比前一年多。\n秘魯茶葉的平均價格是每公斤 35 元。';
const judge = (detail, { page = PAGE, sources = [source('S1', A, page)], verdict = 'absent', named } = {}) => {
  const parts = ['', detail];
  const { ask } = check.noteSentences(parts, noteCitations({ parts, notes: parts, lookup: parts, documents: [] }), sources);
  const open = ask.map(sentence => ({ sentence, answer: { id: sentence.id, verdict, proofs: [], year: '' } }));
  return U.unfoundNumbers({ open, sources, named });
};
const fates = (...args) => plain(judge(...args).map(item => [item.fate, item.numbers.map(number => number.amount)]));
const cut = (detail, options) => U.removeUnfound(detail, 2, judge(detail, options));

test('a number no page read has goes; one the page has beside the same subject stays, whatever the proofreader said', () => {
  assert.deepEqual(fates(`秘魯出口 9,870 千袋茶葉。[a](${A})`), [['gone', ['9870000']]]);
  assert.deepEqual(fates(`秘魯用掉 412 萬袋茶葉。[a](${A})`), [], 'written in another unit');
  assert.deepEqual(fates(`秘魯茶葉有 5% 出口。[a](${A})`), [['gone', ['5']]], 'a small per cent is a number too');
});

test('left alone: what is worked out or assumed, a sentence with no number, and one the proofreader found or was not asked about', () => {
  for (const said of ['推算 2030 年會用掉 9,870 千袋茶葉。', '假設每人喝 870 杯。', '秘魯的茶葉很香。', '分成 3 種。'])
    assert.deepEqual(fates(`${said}[a](${A})`), [], said);
  for (const verdict of ['same', 'found', 'nothing', null]) assert.deepEqual(fates('秘魯出口 9,870 千袋茶葉。', { verdict }), [], String(verdict));
});

test('a number that may stand on a page nobody read stays; one whose own page was read goes', () => {
  const sources = [source('S1', A, PAGE), source('S2', B, '')];
  assert.equal(fates('秘魯出口 9,870 千袋茶葉。', { sources })[0][0], 'unread', 'it names no source and one was not read');
  assert.equal(fates(`秘魯出口 9,870 千袋茶葉。[a](${A})`, { sources })[0][0], 'gone');
  assert.equal(fates(`秘魯出口 9,870 千袋茶葉。[a](${A})[b](${B})`, { sources })[0][0], 'unread');
  assert.equal(fates('秘魯出口 9,870 千袋茶葉。', { sources, named: () => sources[0] })[0][0], 'gone', 'the writer named the page');
});

test('a confirmed sentence still states a number that went, unless its passage or a page beside its subject has it', () => {
  const lost = [{ amount: '9870000', step: 1000 }, { amount: '4', step: 1 }];
  const still = (text, shown) => U.stillStating([{ sentence: { id: 'F1', chapter: 1, raw: text, text, sources: [] }, shown }], lost, [PAGE]).length;
  assert.equal(still('秘魯去年用掉 4,120 千袋茶葉，出口 9,870 千袋。', ['秘魯去年用掉 4,120 千袋茶葉']), 1);
  assert.equal(still('秘魯出口 9,870 千袋茶葉。', ['exports of 9.87 million bags']), 0, 'in another unit');
  assert.equal(still('年繳是每月 4 美元，月繳是 5 美元。', ['$4 USD per month, billed annually']), 0, 'the same number, rightly');
  assert.equal(still('推算出口 9,870 千袋茶葉。', []), 0);
});

test('a table that came with the names of its columns and no values was not read', () => {
  const heads = '年度\n除息日\n現金股利(元)\n殖利率(%)\n均價\n年殖利率(%)\n';
  const note = `年殖利率落在 1.58%。[a](${A})`;
  assert.deepEqual(plain(judge(note, { page: `${heads}年殖利率的算法是現金股利除以均價。` }).map(item => [item.fate, item.emptyPage])), [['unread', 'S1']]);
  assert.deepEqual(plain(judge(note, { page: `${heads}2021\n1.73%\n2022\n2.17%\n` }).map(item => item.fate)), ['gone']);
  assert.equal(U.emptyTableFor(heads, '捷運站的店租'), false, 'a table of something else');
});

test('a sentence goes with its bullet; the lead and the citation of a series stay with the rest', () => {
  const at = `[a](${A})`;
  assert.equal(cut(`前言很長。\n\n- 秘魯出口 9,870 千袋茶葉。${at}\n- 秘魯的茶葉很香。`).text, '前言很長。\n\n- 秘魯的茶葉很香。');
  assert.equal(cut(`- 秘魯茶葉用量：去年 9,870 千袋；去年用掉茶葉 4,120 千袋。${at}`).text, `- 秘魯茶葉用量：去年用掉茶葉 4,120 千袋。${at}`);
  assert.equal(cut(`- 秘魯去年用掉茶葉 4,120 千袋；出口 9,870 千袋茶葉。${at}`).text, `- 秘魯去年用掉茶葉 4,120 千袋${at}。`);
});

test('a table cell becomes a dash, a row with nothing left goes, and a table with no row goes with its heading', () => {
  const table = rows => `前言很長。\n\n### 用量\n\n| 國家 | 用量（千袋） | 價格（元） |\n|---|---|---|\n${rows}\n\n資料來源：[a](${A})`;
  const one = cut(table('| 秘魯 | 4,120 | 987 |'));
  assert.ok(one.text.includes('| 秘魯 | 4,120 | — |'), one.text);
  assert.deepEqual(plain(one.removed), [{ text: '秘魯 價格（元） 987', cell: true }]);
  assert.equal(cut(table('| 秘魯 | 9,870 | 987 |')).text.trim(), '前言很長。');
});

test('the log names what is gone, in the section the note has or a new one; the mark stands once', () => {
  const gone = [{ text: '秘魯 價格（元） 987', cell: true }, { text: '出口 9,870 千袋。' }];
  const made = U.logRemoved('內文。', gone, 'zh-TW', '2026-12-23');
  assert.equal(made, '內文。\n\n### 更新紀錄\n\n- 2026-12-23 刪掉 1 個找不到來源的數字：秘魯 價格（元） 987\n- 2026-12-23 刪掉 1 句找不到來源的說法：「出口 9,870 千袋」');
  assert.equal(U.logRemoved(made, [], 'zh-TW', '2026-12-23'), made);
  const [{ sentence }] = judge('秘魯出口 9,870 千袋茶葉。');
  const once = U.markSentences('秘魯出口 9,870 千袋茶葉。', 2, [sentence], '（這個來源沒讀到）');
  assert.equal(once, '秘魯出口 9,870 千袋茶葉。（這個來源沒讀到）');
  assert.equal(U.markSentences(once, 2, [sentence], '（這個來源沒讀到）'), once);
});

test('a table row says it at its own end, or in the source line under the table when that page was not read', () => {
  const table = `| 國家 | 用量（千袋） |\n|---|---|\n| 秘魯 | 9,870 |\n\n資料來源：[a](${A})`;
  const rows = judge(table).map(item => item.sentence);
  assert.ok(U.markSentences(table, 2, rows, '（請對照來源）', ['（請對照來源）'], true).includes('| 秘魯 | 9,870（請對照來源） |'));
  assert.ok(U.markSentences(table, 2, rows, '（這個來源沒讀到）').endsWith('（這個來源沒讀到）'));
});

test('a chart that draws a number the note lost goes; a note of headings, sources and a log says nothing', () => {
  const chart = '```mermaid\nxychart-beta\n  bar [9870, 4120]\n```';
  assert.equal(U.withoutStaleCharts(`內文 4,120。\n\n${chart}`, [{ amount: '9870', step: 1 }]).trim(), '內文 4,120。');
  assert.ok(U.withoutStaleCharts(`內文 9,870。\n\n${chart}`, [{ amount: '9870', step: 1 }]).includes('mermaid'));
  assert.equal(U.saysNothing(`### 重點\n\n### 來源\n\n- [a](${A})\n\n### 更新紀錄\n\n2026-12-23 寫入`), true);
  assert.equal(U.saysNothing('### 重點\n\n茶葉很香。'), false);
});

test('a time and a count over ten are facts that a page must hold; only a short list the sentence itself counts is not', () => {
  for (const said of ['電池平均在第 19 個月開始明顯變慢。', '可以冷凍 6 個月。', '約 8 個小時。', '2 個半月後失效。', '第 3 年開始虧損。', '第 10 天。', '全台有 45 個據點。', '約 12 種口味。'])
    assert.equal(U.owesSource(said), true, said);
  for (const said of ['分成 3 類。', '第 2 步是冷卻。', '有 3 個做法。', '一年有 4 個季節。', '第 10 章。'])
    assert.equal(U.owesSource(said), false, said);
});

test('the number of what was not found or of what only the user can answer is no claim: it stays; the sentence after it does not', () => {
  for (const said of ['查無：秘魯出口 9,870 千袋茶葉的明細。', '- 查無：秘魯出口 9,870 千袋茶葉的明細。', '要你回答：要買 9,870 千袋茶葉嗎？', 'Not found: the 9,870 bags by region.'])
    assert.deepEqual(fates(said), [], said);
  assert.deepEqual(fates('查無：秘魯各區的茶葉。秘魯出口 9,870 千袋茶葉。'), [['gone', ['9870000']]]);
});
