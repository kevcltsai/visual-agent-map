// Lines with many marks in a row (`* * * *`, `> > >`, `[1] [2] [3]`) are read as fast as ordinary ones, and as before.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { load } = require('./support.cjs');
const { writeTags } = load('core/note-tags.ts');
const { neutralizeAiMarkdown } = load('ai/markdown-neutralize.ts');
const { lastCitation } = load('core/last-citation.ts');
const { namedAs } = load('core/source-check.ts');
const { codeSpans, lineCodeSpans, withoutLineCode } = load('core/code-spans.ts');
const plain = load('core/plain-trim.ts');
const { asksForCheck } = load('core/quick-research.ts');
const { resolveSummaryReferences } = load('ai/reference-materials.ts');

const ORDINARY = 'An ordinary line about bread, with a few words more #bread. [1](https://a.example)\n'.repeat(300);
/** The best of three, so that a pause of the machine does not count. */
const best = run => Math.min(...[0, 1, 2].map(() => { const from = process.hrtime.bigint(); run(); return Number(process.hrtime.bigint() - from); }));

test('a line of many marks takes no longer than three hundred ordinary lines', () => {
  // With 25 of them each of these took seconds; every one more doubled it.
  for (const [name, read, odd] of [
    ['tags', text => writeTags(text, 'ai'), `${'* '.repeat(25)}x`],
    ['quotes', text => writeTags(text, 'ai'), `${' > '.repeat(25)}#x y`],
    ['AI text', text => neutralizeAiMarkdown(text), `${'* '.repeat(25)}x`],
    ['links at the end', namedAs, `${'<a>1</a> '.repeat(25)}x`],
    ['markers', text => resolveSummaryReferences(text, []), `（${'[S1] '.repeat(25)}x`],
    ['polite words', asksForCheck, `${'我想'.repeat(25)}x`]
  ]) {
    const usual = best(() => read(ORDINARY)), marks = best(() => read(odd));
    assert.ok(marks <= usual, `${name}: ${marks} ns, ordinary lines ${usual} ns`);
  }
});

test('the citations at the end of a sentence', () => {
  for (const [text, want] of [
    ['麵包 [a](https://a.example/b(c)) [^1]。 ', [2, '。']],
    ['x <a href="u">1</a>, <a>2</a>', [1, '']],
    ['x <a>1</a>\n<a>2</a>!', [1, '!']],
    ['x [^1](u)', [1, '']],
    ['[a](b) x', null], ['x [a](b) 。', null], ['x <ab>1</a>', null], ['', null], ['。', null]
  ]) {
    const found = lastCitation(text);
    assert.deepEqual(found && [found.index, found.mark], want, text);
  }
});

test('code in a line, and the small cuts of the shared page', () => {
  const inside = (spans, text) => spans.map(([from, to]) => text.slice(from, to));
  const text = 'a `b` ``c ` d`` `e\nf`';
  assert.equal(inside(codeSpans(text), text).length, 3);
  assert.equal(inside(lineCodeSpans(text), text).length, 2);
  assert.equal(withoutLineCode('a `b` c'), 'a  c');
  assert.equal(plain.withoutOpenBracket('word  (', '!'), 'word!');
  assert.equal(plain.withoutUnverified('a  (source not verified) b'), 'a b');
  assert.equal(plain.linkWords('see  [x](y) and [z]'), 'see x and [z]');
  assert.equal(plain.statusWords(' · done  '), 'done');
  assert.equal(plain.withCommas('1234567'), '1,234,567');
});
