// 全部校對 and the mermaid charts of a card: a chart number follows a number the proofread replaced only when the match is certain.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { load } = require('./support.cjs');
const { syncCharts } = load('core/steps/tree-proof/chart-sync.ts');

const plain = value => JSON.parse(JSON.stringify(value));
const chart = (...lines) => ['```mermaid', ...lines, '```'].join('\n');
const note = (prose, ...charts) => ({ summary: 'staff', detail: [prose, ...charts].join('\n\n') });
const bar = (values, axis = '0 --> 250000') => chart('xychart-beta', '  title "每月人事成本（元）"', '  x-axis ["低", "中", "高"]', `  y-axis "元" ${axis}`, `  bar [${values}]`);
const total = (low, mid, high) => `| **每月人事成本** | **${low}** | **${mid}** | **${high}** |`;
const row = total('191,499', '209,989', '227,891');
const newRow = total('191,499', '224,722', '227,891');
const sync = (prose, charts, edits) => plain(syncCharts(note(prose, ...charts), edits));

test('the L5P case: the total in the table changed, the bar of the chart follows', () => {
  const out = sync(newRow, [bar('191499, 209989, 227891')], [{ old: row, new: newRow }]);
  assert.match(out.note.detail, /bar \[191499, 224722, 227891\]/);
  assert.equal(out.stale, false);
  assert.deepEqual(out.lines, [{ before: 'bar [191499, 209989, 227891]', after: 'bar [191499, 224722, 227891]' }]);
  assert.match(out.note.detail, /y-axis "元" 0 --> 250000/, 'the axis is not touched');
});

test('one number of an edit replaced; a line chart and a pie too', () => {
  const old = '| 正職薪資（2 人） | 34,000 × 2＝68,000 | 77,500 |';
  const next = '| 正職薪資（2 人） | 34,000 × 2＝68,000 | 90,500 |';
  const out = sync(next, [chart('xychart-beta', '  line [68000, 77500]'), chart('pie title 薪資', '  "店長" : 40000', '  "正職" : 77500')], [{ old, new: next }]);
  assert.match(out.note.detail, /line \[68000, 90500\]/);
  assert.match(out.note.detail, /"正職" : 90500/);
  assert.match(out.note.detail, /"店長" : 40000/);
  assert.equal(out.stale, false);
});

test('counterexample: an edit that changes two numbers, or reorders and changes them, pairs nothing', () => {
  const old = '| 正職薪資（2 人） | 38,750 × 2＝77,500 |';
  const next = '| 正職薪資（2 人） | 45,250 × 2＝90,500 |';
  const two = sync(next, [chart('xychart-beta', '  line [68000, 77500]')], [{ old, new: next }]);
  assert.match(two.note.detail, /line \[68000, 77500\]/);
  assert.equal(two.stale, true);
  const order = sync('營收 310,500、成本 125,500。', [bar('120500, 300500', '0 --> 400000')], [{ old: '成本 120,500、營收 300,500。', new: '營收 310,500、成本 125,500。' }]);
  assert.match(order.note.detail, /bar \[120500, 300500\]/, 'never 310500, 125500');
  assert.equal(order.stale, true);
  const pie = sync('B 210,500、A 105,500。', [chart('pie', '  "A" : 100500', '  "B" : 200500')], [{ old: 'A 100,500、B 200,500。', new: 'B 210,500、A 105,500。' }]);
  assert.match(pie.note.detail, /"A" : 100500\n  "B" : 200500/);
  assert.equal(pie.stale, true);
});

test('counterexample: two edits in a chain (A 100,500 → 200,500, then 200,500 → 300,500)', () => {
  const out = sync('A 300,500。', [bar('100500, 200500', '0 --> 400000')], [
    { old: 'A 100,500。', new: 'A 200,500。' },
    { old: 'A 200,500。', new: 'A 300,500。' }
  ]);
  assert.match(out.note.detail, /bar \[100500, 200500\]/);
  assert.equal(out.stale, true);
});

test('counterexample: round numbers (100, 120,000) are never taken as certain', () => {
  const small = sync('滿意 120 人。', [chart('pie', '  "A" : 100', '  "B" : 50')], [{ old: '滿意 100 人。', new: '滿意 120 人。' }]);
  assert.match(small.note.detail, /"A" : 100/);
  assert.equal(small.stale, true);
  const round = sync('成本 125,000 元。', [bar('120000, 300500', '0 --> 400000')], [{ old: '成本 120,000 元。', new: '成本 125,000 元。' }]);
  assert.match(round.note.detail, /bar \[120000, 300500\]/);
  assert.equal(round.stale, true);
});

test('counterexample: the chart is in another unit (萬, 億) or sign: not changed, but named', () => {
  const wan = sync('成本 22.5 萬元。', [bar('20.9, 30.1', '0 --> 40')], [{ old: '成本 20.9 萬元。', new: '成本 22.5 萬元。' }]);
  assert.match(wan.note.detail, /bar \[20.9, 30.1\]/);
  assert.equal(wan.stale, true);
  const yi = sync('營收 1.37 億。', [bar('1.25, 3.00', '0 --> 4')], [{ old: '營收 1.25 億。', new: '營收 1.37 億。' }]);
  assert.equal(yi.stale, true);
  const minus = sync('虧損 -120,500 元。', [bar('-100500, 30500', '-200000 --> 100000')], [{ old: '虧損 -100,500 元。', new: '虧損 -120,500 元。' }]);
  assert.match(minus.note.detail, /bar \[-100500, 30500\]/);
  assert.equal(minus.stale, true);
});

test('counterexample: two equal numbers in the chart, the one that changed is not known', () => {
  const out = sync(newRow, [bar('209989, 209989, 227891')], [{ old: row, new: newRow }]);
  assert.match(out.note.detail, /bar \[209989, 209989, 227891\]/, 'left as it is');
  assert.equal(out.stale, true);
  assert.deepEqual(out.lines, []);
});

test('counterexample: the chart shows the number rounded', () => {
  const out = sync(newRow, [bar('191500, 210000, 227900')], [{ old: row, new: newRow }]);
  assert.match(out.note.detail, /bar \[191500, 210000, 227900\]/, 'a rounded number is not replaced');
  assert.equal(out.stale, true, 'but the chart is named');
});

test('counterexample: the new number is beyond the y axis', () => {
  const old = total('191,499', '209,989', '227,891');
  const next = total('191,499', '260,000', '227,891');
  const out = sync(next, [bar('191499, 209989, 227891')], [{ old, new: next }]);
  assert.match(out.note.detail, /bar \[191499, 209989, 227891\]/);
  assert.equal(out.stale, true);
  const inside = sync(newRow, [bar('191499, 209989, 227891', '0 --> 300000')], [{ old: row, new: newRow }]);
  assert.match(inside.note.detail, /bar \[191499, 224722, 227891\]/);
});

test('counterexample: the axis limit equal to the old number is never the one replaced', () => {
  const old = total('191,499', '245,500', '227,891');
  const next = total('191,499', '238,700', '227,891');
  const out = sync(next, [bar('191499, 245500, 227891', '0 --> 245500')], [{ old, new: next }]);
  assert.match(out.note.detail, /y-axis "元" 0 --> 245500/);
  assert.match(out.note.detail, /bar \[191499, 238700, 227891\]/);
});

test('counterexample: the old number still stands elsewhere in the text, so the chart may mean that one', () => {
  const out = sync(`${newRow}\n\n中標約 209,989 元。`, [bar('191499, 209989, 227891')], [{ old: row, new: newRow }]);
  assert.match(out.note.detail, /bar \[191499, 209989, 227891\]/);
  assert.equal(out.stale, true);
});

test('counterexample: a short number (2 people) is never taken as certain', () => {
  const out = sync('店長 1 人、正職 3 人。', [chart('pie title 人數', '  "店長" : 1', '  "正職" : 2')], [{ old: '店長 1 人、正職 2 人。', new: '店長 1 人、正職 3 人。' }]);
  assert.match(out.note.detail, /"正職" : 2/);
  assert.equal(out.stale, true);
});

test('counterexample: numbers that only change places, or an edit with more numbers after, are no replacement', () => {
  const moved = sync('B 250、A 100。', [chart('pie', '  "A" : 100', '  "B" : 200')], [{ old: 'A 100、B 200。', new: 'B 250、A 100。' }]);
  assert.match(moved.note.detail, /"B" : 200/, '200 is not taken as 100');
  assert.equal(moved.stale, true);
  const grown = sync('約 224,722 元（中標 224,722）。', [bar('191499, 209989, 227891')], [{ old: '約 209,989 元。', new: '約 224,722 元（中標 224,722）。' }]);
  assert.match(grown.note.detail, /209989/);
  assert.equal(grown.stale, true);
});

test('counterexample: one old number that two edits change to different values', () => {
  const out = sync('A 224,722。B 230,000。', [bar('191499, 209989, 227891')], [
    { old: 'A 209,989。', new: 'A 224,722。' },
    { old: 'B 209,989。', new: 'B 230,000。' }
  ]);
  assert.match(out.note.detail, /209989/);
  assert.equal(out.stale, true);
});

test('counterexample: a number that moved to the place of another is not taken as its new value', () => {
  const old = '| 合計 | 191,499 | 209,989 |';
  const next = '| 合計 | 209,989 | 224,722 |';
  const out = sync(next, [bar('191499, 209989')], [{ old, new: next }]);
  assert.match(out.note.detail, /bar \[191499, 209989\]/, '209,989 is still in the text; 191,499 has no certain new value');
  assert.equal(out.stale, true);
});

test('nothing to do: no chart, a chart without the number, a number edit outside any chart, a non-data diagram', () => {
  assert.equal(sync(newRow, [], [{ old: row, new: newRow }]).stale, false);
  const other = sync(newRow, [bar('1, 2, 3')], [{ old: row, new: newRow }]);
  assert.match(other.note.detail, /bar \[1, 2, 3\]/);
  assert.equal(other.stale, false);
  const flow = sync(newRow, [chart('flowchart LR', '  A["209,989 元"] --> B')], [{ old: row, new: newRow }]);
  assert.match(flow.note.detail, /209,989 元/, 'a flowchart label is never edited');
  assert.equal(flow.stale, true, 'but it is named');
  const words = sync('改成新的說法。', [bar('191499, 209989, 227891')], [{ old: '舊的說法。', new: '改成新的說法。' }]);
  assert.equal(words.stale, false);
  assert.deepEqual(words.lines, []);
});

test('a chart in a code fence that never closes is not touched', () => {
  const detail = `${newRow}\n\n\`\`\`mermaid\nxychart-beta\n  bar [191499, 209989]`;
  const out = plain(syncCharts({ summary: '', detail }, [{ old: row, new: newRow }]));
  assert.equal(out.note.detail, detail);
});

test('a chart line whose new text starts with the old one shows as before and after in the result panel data', () => {
  const out = sync('租金 120,500。', [chart('pie', '  "租金" : 12050', '  "人事" : 30500')], [{ old: '租金 12,050。', new: '租金 120,500。' }]);
  assert.deepEqual(out.lines, [{ before: '"租金" : 12050', after: '"租金" : 120500' }]);
});
