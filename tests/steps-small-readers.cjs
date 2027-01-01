// Small readers written out instead of a text pattern: the citations at the end of a sentence, code in a line, cuts of the shared page.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { load } = require('./support.cjs');
const { lastCitation } = load('core/last-citation.ts');
const { codeSpans, lineCodeSpans, withoutLineCode } = load('core/code-spans.ts');
const plain = load('core/plain-trim.ts');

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

test('a picture, a table or a list among the points is drawn whole', () => {
  const { drawnWhole } = load('experiences/visual-map/levels/point-list.ts');
  for (const text of ['- a', 'a\n\n  * b', 'a\r\n1. b', 'a\n1)\nb', '| a |', 'x\n![p](u)']) assert.equal(drawnWhole(text), true, text);
  for (const text of ['', 'a - b', 'a\n\nb', '1.5 cups', '2026\na', '!a']) assert.equal(drawnWhole(text), false, text);
});
