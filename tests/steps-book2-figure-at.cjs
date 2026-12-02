// figureUrlAt (core/book/figure-at.ts, moved from the old engine's refind-slot): which picture the editor cursor is on.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const S = require('./support.cjs');
const { figureUrlAt } = S.load('core/book/figure-at.ts');

const URL1 = 'https://upload.wikimedia.org/a.jpg';
const raw = (body) => `---\ntitle: T\n---\n\n## Detail\n\n<!-- visual-agent-map:detail:start -->\n${body}\n<!-- visual-agent-map:detail:end -->\n`;
const BODY = `Intro text.\n\n![Work 1](${URL1})\n*Work 1, 1503*\nSource: [Commons](https://commons.wikimedia.org/x)\n\nAfter.`;

test('figureUrlAt: the image line, its caption and its source line name the picture; other lines do not', () => {
  const text = raw(BODY);
  const at = text.split('\n').findIndex(l => l.startsWith('![Work 1]'));
  for (const k of [0, 1, 2]) assert.equal(figureUrlAt(text, at + k), URL1);
  assert.equal(figureUrlAt(text, at - 2), undefined);
  assert.equal(figureUrlAt(text, at + 3), undefined);
});

test('figureUrlAt: a picture in a code fence or a quote, and a note without a Detail block, name nothing', () => {
  const fenced = raw(BODY.replace(`![Work 1](${URL1})`, m => '```\n' + m + '\n```'));
  const at = fenced.split('\n').findIndex(l => l.startsWith('![Work 1]'));
  assert.equal(figureUrlAt(fenced, at), undefined);
  assert.equal(figureUrlAt(`# T\n\n![Work 1](${URL1})\n`, 2), undefined);
});
