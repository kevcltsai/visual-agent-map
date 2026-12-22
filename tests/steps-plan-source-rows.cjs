// The plan review lists, for each chapter, the research cards its plan was made from: the saved `### 章節根據` lines read back as rows.
const test = require('node:test');
const assert = require('node:assert/strict');
const { load } = require('./support.cjs');
const { parseBookPlanSourceLines, parseBookPlanSourceRows, composeBookPlan } = load('core/book-pipeline/plan-text.ts');

const same = (a, b) => assert.equal(JSON.stringify(a), JSON.stringify(b));

test('a saved sources part reads back as one row per chapter with its notes and its remark', () => {
  const markdown = composeBookPlan(
    {
      thread: 'T',
      decisions: {},
      materials: [],
      sources: [
        { card: '第一章', notes: [{ path: 'Maps/A/Notes/甲.md', title: '甲' }, { path: 'Maps/A/Notes/乙.md', title: '乙' }], more: 2 },
        { card: '第二章', notes: [{ path: 'Maps/A/Notes/丙.md', title: '丙' }] }
      ]
    },
    'zh-TW'
  );
  const rows = parseBookPlanSourceRows(parseBookPlanSourceLines(markdown));
  same(rows, [
    { card: '第一章', notes: [{ path: 'Maps/A/Notes/甲', title: '甲' }, { path: 'Maps/A/Notes/乙', title: '乙' }], rest: '（另有 2 張沒讀到）' },
    { card: '第二章', notes: [{ path: 'Maps/A/Notes/丙', title: '丙' }], rest: '' }
  ]);
});

test('a plan without a sources part, or a line that is no row, gives no rows', () => {
  same(parseBookPlanSourceRows(parseBookPlanSourceLines('## 全書企劃\n\n### 全書主線\nT\n')), []);
  same(parseBookPlanSourceRows(['just text', '']), []);
});

test('a chapter title with a colon of its own is not cut at that colon (both colon widths, with and without links)', () => {
  same(parseBookPlanSourceRows(['- Sleep Book：書：[[Maps/A/Notes/甲|甲]]', '- Sleep Book: Part 2: [[Maps/A/Notes/乙|乙]] （另有 1 張沒讀到）']), [
    { card: 'Sleep Book：書', notes: [{ path: 'Maps/A/Notes/甲', title: '甲' }], rest: '' },
    { card: 'Sleep Book: Part 2', notes: [{ path: 'Maps/A/Notes/乙', title: '乙' }], rest: '（另有 1 張沒讀到）' }
  ]);
  same(parseBookPlanSourceRows(['- 書：卷一：（另有 3 張沒讀到）']), [{ card: '書：卷一', notes: [], rest: '（另有 3 張沒讀到）' }]);
});
