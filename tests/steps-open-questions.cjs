// A card's open questions are read from the questions its note already lists; nothing is guessed.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { load } = require('./support.cjs');
const { openQuestionsOf, openQuestionsFor } = load('core/open-questions.ts');

const same = (a, b) => assert.equal(JSON.stringify(a), JSON.stringify(b));
const fixture = name => fs.readFileSync(path.join(__dirname, 'fixtures', name), 'utf8');

test('a note lists its questions under the heading, in its own order', () => {
  same(openQuestionsOf(fixture('p27c-old-format-note.md')), [
    '主體 A 與主體 B 分別是什麼？',
    'Plan Host 的 A、B 與陶藝燒成紀錄是否有實際關聯？',
    'cone 6 曲線的冷卻速率與適用釉料為何？'
  ]);
});

test('the older heading 待確認事項 and the English one count too', () => {
  same(openQuestionsOf(fixture('note-style-0.29.0/standard.md')), []);
  same(openQuestionsOf('### 待確認事項\n\n- 舊問題\n'), ['舊問題']);
  same(openQuestionsOf('## Open questions\n1. Which rent basis?\n2) What about taxes?\n'), [
    'Which rent basis?',
    'What about taxes?'
  ]);
});

test('no section, filler, checked items and other sections give nothing', () => {
  same(openQuestionsOf('### 核心結論\n\n- 結論\n\n### 來源\n\n- [^1] x'), []);
  same(openQuestionsOf('### 待確認問題\n\n本次無新增內容\n'), []);
  same(openQuestionsOf('### 待確認問題\n\n- 本次無新增內容\n'), []);
  same(openQuestionsOf('### 待確認問題\n\n- [x] 已查清\n- [ ] 還沒查\n'), ['還沒查']);
  same(openQuestionsOf('### 待確認問題\n\n- 問題一\n\n### 來源\n\n- 不是問題\n'), ['問題一']);
});

test('footnote marks and emphasis do not reach the card; code blocks are skipped', () => {
  same(openQuestionsOf('### 待確認問題\n- **租金口徑**是什麼？[^2]\n- 看 [[Notes/a|甲]]？\n'), [
    '租金口徑是什麼？',
    '看 甲？'
  ]);
  same(openQuestionsOf('```\n### 待確認問題\n- 不算\n```\n'), []);
});

test('a note without Detail text gives nothing', () => {
  same(openQuestionsOf(undefined), []);
  same(openQuestionsFor('c2', undefined), []);
});

test('the cached read follows the text', () => {
  same(openQuestionsFor('c1', '### 待確認問題\n- 甲\n'), ['甲']);
  same(openQuestionsFor('c1', '### 待確認問題\n- 乙\n'), ['乙']);
});
