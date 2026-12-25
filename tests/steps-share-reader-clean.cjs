// Book P0-04: a shared book carries no trace of how it was made. The cleaner removes only the fixed Open questions section and the
// fixed diagram-caption suffix; ordinary sentences that use the same words stay.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const support = require('./support.cjs');
const { load } = support;
const clean = load('experiences/sharing/share-reader-clean.ts');

test('the Open questions section goes, in any note language, up to the next heading of its level', () => {
  const note = ['第一章正文。', '', '### 待確認事項', '- 這點要查', '', '### 來源', '- [A](https://a.example)', '', '## 待确认问题', '- x', '', '## Open questions', '- y', '## 下一節', '內容'].join('\n');
  const out = clean.cleanBookForReader(note);
  assert.ok(!/待確認|待确认|Open questions|這點要查/.test(out));
  assert.ok(out.includes('### 來源') && out.includes('https://a.example') && out.includes('## 下一節'));
});

test('a sentence or heading that merely mentions the words stays; fenced code stays', () => {
  const note = ['本文討論「待確認事項」這個詞。', '## 待確認事項的寫法', '正文', '```', '### 待確認事項', '```'].join('\n');
  assert.equal(clean.cleanBookForReader(note), note);
});

test('a diagram caption loses its production note, in zh-TW, zh-CN and en; a plain sentence with the same words stays', () => {
  assert.equal(clean.cleanBookForReader('示意圖｜磨豆流程（依本章內文整理，非史料原圖）'), '示意圖｜磨豆流程');
  assert.equal(clean.cleanBookForReader('示意图｜磨豆流程（依本章内文整理，非史料原图）'), '示意图｜磨豆流程');
  assert.equal(
    clean.cleanBookForReader("Diagram | Grind flow (drawn from this chapter's text, not a source image)"),
    'Diagram | Grind flow'
  );
  const prose = "He said it was (drawn from this chapter's text, not a source image) once.";
  assert.equal(clean.cleanBookForReader(prose), prose);
});

test('the input string is returned unchanged for a note with nothing to clean', () => {
  const note = '# 標題\n\n正文\n';
  assert.equal(clean.cleanBookForReader(note), note);
});

test('a question put to the author goes, wherever it stands; what was not found stays, and so does a sentence that only names the label', () => {
  const note = ['### 限制', '只看台北。', '- 要你回答：你的預算是多少？', 'Your answer needed: your budget?', '查無：2023 年的店數', '讀者看不懂「要你回答：」是什麼意思。'].join('\n');
  assert.equal(clean.cleanBookForReader(note), ['### 限制', '只看台北。', '查無：2023 年的店數', '讀者看不懂「要你回答：」是什麼意思。'].join('\n'));
});
