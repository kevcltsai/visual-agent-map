// A card's open questions are read from the questions its note already lists; nothing is guessed.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { load } = require('./support.cjs');
const { openQuestionsOf, openQuestionsFor, questionForUser, withAnswerBoxes, settleQuestion, keepSettledQuestions } = load('core/open-questions.ts');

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
  same(questionForUser('c2', undefined), null);
});

test('only a marked question asks the user, at most one a card; follow-ups and older notes ask nothing', () => {
  const note = '### 待確認問題\n- 可以接著研究：南部的行情如何？\n- [ ] 要你回答：預算上限是多少？\n- [ ] 要你回答：第二題？\n';
  same(questionForUser('c1', note), '預算上限是多少？');
  same(questionForUser('c3', '### Open questions to check\n- Could research next: Taxes?\n- [ ] **Your answer needed:** Which budget?\n'), 'Which budget?');
  same(questionForUser('c4', fixture('p27c-old-format-note.md')), null);
  same(questionForUser('c5', '### 核心結論\n- 要你回答：不在這一段\n'), null);
});

test('a card counts its marked question alone; the unmarked ones of an older note keep their place, follow-ups are never counted', () => {
  same(openQuestionsFor('o1', '### 待確認問題\n- 甲？\n- 可以接著研究：南部？\n- [ ] 要你回答：乙？\n'), ['乙？']);
  same(openQuestionsFor('o2', '### 待確認問題\n- 甲？\n- [x] 丙？\n- 乙？\n'), ['甲？', '乙？']);
  same(openQuestionsFor('o3', '### 待确认问题\n- 可以接着研究：南部？\n'), []);
  same(openQuestionsFor('o4', '### Open questions to check\n- **Could research next:** Taxes?\n'), []);
  same(openQuestionsFor('o2', '### 待確認問題\n- 丁？\n'), ['丁？']);
});

test('a ticked question is gone, and the cached read follows the text', () => {
  same(questionForUser('c1', '### 待確認問題\n- [ ] 要你回答：甲？\n'), '甲？');
  same(questionForUser('c1', '### 待確認問題\n- [x] 要你回答：甲？\n'), null);
});

test('every note prompt asks for the words the card reads, in each language', () => {
  const root = path.join(__dirname, '..');
  const files = ['zh-TW', 'zh-CN', 'en'].flatMap(lang => ['standard', 'textbook'].map(name => `core/blocks/template/${name}.${lang}.md`));
  for (const file of [...files, 'core/steps/task/ai-decided-sections.zh.md', 'core/steps/task/ai-decided-sections.en.md']) {
    const mark = /「- (要你回答：)…」|"- (Your answer needed: )…"/.exec(fs.readFileSync(path.join(root, file), 'utf8'));
    assert.ok(mark, file);
    same(questionForUser(file, `### 待確認問題\n- ${mark[1] ?? mark[2]}甲？\n`), '甲？');
  }
});

test('the program adds the box that skips a question; everything else in the note stays as written', () => {
  const note = '### 核心結論\n- 要你回答：不在這一段\n\n### 待確認問題\n- 可以接著研究：甲？\n- 要你回答：乙？\n- [x] 要你回答：丙？\n';
  const boxed = note.replace('- 要你回答：乙', '- [ ] 要你回答：乙');
  same(withAnswerBoxes(note), boxed);
  same(withAnswerBoxes(boxed), boxed);
});

test('an answer or a skip ticks the question, and a rewrite of the note keeps it as it stood', () => {
  const note = '### 核心結論\n- 甲\n\n### 待確認問題\n- [ ] 要你回答：預算上限是多少？\n- 可以接著研究：南部？\n\n### 來源\n- s';
  const answered = settleQuestion(note, '預算上限是多少？', ' 30 萬\n以內 ');
  assert.ok(answered.includes('- [x] 要你回答：預算上限是多少？（我的回答：30 萬 以內）\n- 可以接著研究'));
  assert.ok(settleQuestion(note, '預算上限是多少？', null).includes('- [x] 要你回答：預算上限是多少？\n'));
  same(settleQuestion(note, '別的問題？', null), note);
  same(questionForUser('s1', answered), null);
  // The AI asks again, drops the item, or drops the whole section: the answer is there once either way.
  same(keepSettledQuestions(note, answered), answered);
  same(keepSettledQuestions(answered, answered), answered);
  const bare = keepSettledQuestions('### 核心結論\n- 乙\n\n### 來源\n- s', answered);
  same(bare, '### 核心結論\n- 乙\n\n### 待確認問題\n\n- [x] 要你回答：預算上限是多少？（我的回答：30 萬 以內）\n\n### 來源\n- s');
  same(keepSettledQuestions('文字', note), '文字');
});
