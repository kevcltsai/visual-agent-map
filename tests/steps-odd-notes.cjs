// Lines with many marks in a row (`*  *  *`, `-  > -  >`, `[1] [2] [3]`) are read as fast as ordinary ones, and as before.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { load } = require('./support.cjs');
const { writeTags } = load('core/note-tags.ts');
const { neutralizeAiMarkdown } = load('ai/markdown-neutralize.ts');
const { namedAs } = load('core/source-check.ts');
const { asksForCheck } = load('core/quick-research.ts');
const { resolveSummaryReferences } = load('ai/reference-materials.ts');
const { numberSources } = load('core/numbered-sources.ts');
const { standardTemplate } = load('ai/detail-templates.ts');

const ORDINARY = 'An ordinary line about bread, with a few words more #bread. [1](https://a.example)\n'.repeat(300);
/** The best of three, so that a pause of the machine does not count. */
const best = run => Math.min(...[0, 1, 2].map(() => { const from = process.hrtime.bigint(); run(); return Number(process.hrtime.bigint() - from); }));

test('a line of many marks takes no longer than three hundred ordinary lines', () => {
  // With 25 of them each of these took seconds; every one more doubled it.
  for (const [name, read, odd] of [
    ['tags', text => writeTags(text, 'ai'), `${'*  '.repeat(25)}#x y`],
    ['quotes', text => writeTags(text, 'ai'), `${'-  > '.repeat(25)}#x y`],
    ['AI text', text => neutralizeAiMarkdown(text), `${'*  '.repeat(25)}x`],
    ['links at the end', namedAs, `${'<a>1</a> '.repeat(25)}x`],
    ['markers', text => resolveSummaryReferences(text, []), `（${'[S1] '.repeat(25)}x`],
    ['numbered links', text => numberSources(text, { language: 'zh-TW', template: standardTemplate('zh-TW') }), `（${'[1](https://a.example) '.repeat(25)}x`],
    ['polite words', asksForCheck, `${'我想'.repeat(25)}x`]
  ]) {
    const usual = best(() => read(ORDINARY)), marks = best(() => read(odd));
    assert.ok(marks <= usual, `${name}: ${marks} ns, ordinary lines ${usual} ns`);
  }
});

test('words before the order to check may name what it is about three times', () => {
  assert.equal(asksForCheck(`${'把這張表的數字都'.repeat(3)}核對`), true);
  assert.equal(asksForCheck(`${'把這張表的數字都'.repeat(4)}核對`), false);
  assert.equal(asksForCheck('麻煩你幫我查完之後好好核對'), true);
});
