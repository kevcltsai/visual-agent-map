// The writer is told to label its own judgement; the examples it copies are the forms core/own-view.ts passes.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { load } = require('./support.cjs');

const { sentenceKind } = load('core/own-view.ts');
const read = language => fs.readFileSync(path.join(__dirname, `../core/steps/task/own-words.${language}.md`), 'utf8');

test('every example of the own-words prompt is read as the writer\'s own view, so a note that follows it is not called unsourced', () => {
  const examples = { zh: [...read('zh').matchAll(/「([^」]*。)」/g)], en: [...read('en').matchAll(/"([^"]*\.)"/g)] };
  for (const [language, found] of Object.entries(examples)) {
    assert.ok(found.length >= 2, language);
    for (const [, sentence] of found) assert.equal(sentenceKind(sentence, sentence), 'own', sentence);
  }
  assert.equal(sentenceKind('租金是最大的支出，排名全球第三（推論）。', '租金是最大的支出，排名全球第三（推論）。'), 'mixed');
});
