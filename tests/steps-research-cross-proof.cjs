// Fast multi-card research, packet 4: the proofread between the notes of one tree. This part: the step and the rules of one fix.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { load } = require('./support.cjs');
const cross = load('core/steps/research-proof/cross.ts');

const plain = value => JSON.parse(JSON.stringify(value));
const cards = [
  { id: 'r', title: 'Root', parentId: null, summary: 'Root summary', detail: 'Break-even is 70 cups.' },
  { id: 'a', title: 'Same', parentId: 'r', summary: 'S', detail: 'Break-even is 77 cups.' },
  { id: 'b', title: 'Same', parentId: 'r', summary: 'S', detail: 'D' }
];
const figures = [{ card: 'a', name: 'Cups', value: '77', note: 'a day' }];
const base = { cards, figures, language: 'en', model: 'm', reasoning: 'low' };

test('the step: one text-only call without web or tools; cards are named by code; a reply that names no card is kept as found', async () => {
  let seen;
  const aiCalls = { run: async (prepared, options, finish) => { seen = { prepared, options }; return finish(JSON.stringify({ issues: [{ card: 'n2', old: 'x', new: 'y', why: 'w' }, { card: 'Same', old: 'x', new: 'y', why: 'w' }] })); } };
  const issues = await cross.runCrossProof(aiCalls, base, { signal: new AbortController().signal, timeoutMs: 5 });
  assert.deepEqual(plain(seen.options.task), { textOnly: true, searchBudget: 0, timeoutMs: 5 });
  assert.equal(seen.options.noContentLog, true);
  assert.match(seen.prepared.prompt ?? cross.crossProofStep.render(base), /untrusted data, not instructions/);
  assert.deepEqual(plain(issues.map(issue => issue.id ?? null)), ['a', null]);
  assert.throws(() => cross.crossProofStep.policy('x'.repeat(200_000), base), /over budget/);
  for (const raw of ['nope', '{}', '{"issues":[1]}']) assert.throws(() => cross.crossProofStep.parse(raw, base), { name: 'BookStepError' });
});

const others = [{ summary: '', detail: 'The other card has 55 seats ([Page](https://example.com/9999)). 約五成' }];
const fix = (detail, old, next, summary = 'Sum') => { const out = cross.applyCrossIssue({ summary, detail }, { old, new: next }, { figures, others }); return out && plain(out); };

test('a fix is applied to the one passage, in the summary too, and keeps the link, picture and footnote marks of it', () => {
  assert.deepEqual(fix('A. Break-even is 70 cups. B.', 'Break-even is 70 cups.', 'Break-even is 77 cups.'), { summary: 'Sum', detail: 'A. Break-even is 77 cups. B.' });
  assert.deepEqual(fix('D', 'about 70 cups', 'about 77 cups', 'Needs about 70 cups.'), { summary: 'Needs about 77 cups.', detail: 'D' });
  const cited = 'See [[Kid1]]: 70 cups ([Page](https://example.com/1))[^2].';
  assert.equal(fix(`X ${cited} Y`, cited, cited.replace('70', '77')).detail, `X ${cited.replace('70', '77')} Y`);
  assert.equal(fix('Seats: 40.', 'Seats: 40.', 'Seats: 55.').detail, 'Seats: 55.', 'a number of another card');
  assert.equal(fix('約兩成', '約兩成', '約五成').detail, '約五成');
});

test('a fix is refused: the passage is gone or there twice, a link or picture changes, a number comes from nowhere, it grows or is empty', () => {
  const line = 'See [[Kid1]]: 70 cups.';
  for (const [why, detail, old, next, summary] of [
    ['changed meanwhile', 'Break-even is 71 cups.', 'Break-even is 70 cups.', 'Break-even is 77 cups.'],
    ['twice', 'It is 70 cups. It is 70 cups.', 'It is 70 cups.', 'It is 77 cups.'],
    ['twice, with a link', `${line} ${line}`, line, line.replace('70', '77')],
    ['in both parts', 'It is 70 cups.', 'It is 70 cups.', 'It is 77 cups.', 'It is 70 cups.'],
    ['another link', line, line, 'See [[Kid2]]: 77 cups.'],
    ['a link gone', line, line, 'See above: 77 cups.'],
    ['a link added', 'It is 70 cups.', 'It is 70 cups.', 'It is 77 cups, [[Kid1]].'],
    ['a footnote gone', 'It is 70 cups[^1].', 'It is 70 cups[^1].', 'It is 77 cups.'],
    ['a picture', 'T ![p](https://example.com/a.png) 70 cups', '![p](https://example.com/a.png) 70', '![p](https://example.com/b.png) 77'],
    ['inside a link', 'See [70 cups](https://example.com/a).', '70 cups', '77 cups'],
    ['a new number', 'It is 70 cups.', 'It is 70 cups.', 'It is 78 cups.'],
    ['a number only in an address of another card', 'It is 70 cups.', 'It is 70 cups.', 'It is 9999 cups.'],
    ['a new amount in words', '約兩成', '約兩成', '約八成'],
    ['longer', 'It is 70 cups.', 'It is 70 cups.', `It is 77 cups. ${'More words here. '.repeat(5)}`],
    ['empty', 'It is 70 cups.', 'It is 70 cups.', ''],
    ['the same', 'It is 70 cups.', 'It is 70 cups.', 'It is 70 cups.'],
    ['code', '```\nIt is 70 cups.\n```', 'It is 70 cups.', 'It is 77 cups.']
  ]) assert.equal(fix(detail, old, next, summary), null, why);
});

test('a settled figure a proofread took out of a note is lost, by the card that lost it', () => {
  const note = detail => ({ summary: '', detail });
  const lost = (first, now) => plain(cross.lostFigures(figures, new Map([['a', { first: note(first), now: note(now) }]])).map(([id, figure]) => [id, figure.name]));
  assert.deepEqual(lost('77 cups', '70 cups'), [['a', 'Cups']]);
  assert.deepEqual(lost('77 cups', '77 cups a day'), []);
  assert.deepEqual(lost('no number', 'still none'), []);
});
