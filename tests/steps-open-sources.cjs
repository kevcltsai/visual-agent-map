// Where an open sentence has its source: its own link, the one its series, table or footnote shares, or none (core/open-sources.ts).
const assert = require('node:assert/strict');
const { test } = require('node:test');
const { load } = require('./support.cjs');
const { openSources } = load('core/open-sources.ts');

const A = 'https://a.example/tea';
const B = 'https://b.example/tea';
const DETAIL = [
  `- 2031/32 預測（千袋）：肯亞9,900；秘魯4,120（[來源](${A})）。`, '- 全球消費量是 610 萬噸[^1]。', '- 出口量是 88 萬噸（同上來源）。', '- 茶館的租金約 5,300 元。', '',
  '| 國家 | 產量 |', '| --- | --- |', '| 印度 | 1,350 |', '', `資料來源：[乙](${B})`, '', `[^1]: [乙](${B})`
].join('\n');
const from = texts => JSON.parse(JSON.stringify(openSources(texts, { summary: '', detail: DETAIL }, url => (url === A ? 'page' : undefined))));

test('a sentence of a series has the link at its end and the words the series starts with', () => {
  assert.deepEqual(from(['2031/32 預測（千袋）：肯亞9,900；', '秘魯4,120（來源）。']), [
    { text: '2031/32 預測（千袋）：肯亞9,900；', url: A, read: true },
    { text: '秘魯4,120（來源）。', url: A, read: true, lead: '2031/32 預測（千袋）：' }
  ]);
});

test('footnotes, "same source" and the line under a table are sources; a sentence with nothing beside it has none', () => {
  assert.deepEqual(from(['全球消費量是 610 萬噸。', '出口量是 88 萬噸（同上來源）。', '印度：1,350', '茶館的租金約 5,300 元。']), [
    { text: '全球消費量是 610 萬噸。', url: B, read: false },
    { text: '出口量是 88 萬噸（同上來源）。', url: B, read: false },
    { text: '印度：1,350', url: B, read: false },
    { text: '茶館的租金約 5,300 元。' }
  ]);
});

test('a summary sentence whose numbers a cited line of the detail has is told apart from one with new numbers', () => {
  assert.deepEqual(from(['全球一年喝掉 610 萬噸茶。', '全球一年喝掉 700 萬噸茶。']), [{ text: '全球一年喝掉 610 萬噸茶。', repeats: true }, { text: '全球一年喝掉 700 萬噸茶。' }]);
});
