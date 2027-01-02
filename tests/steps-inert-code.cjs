// core/inert-code.ts: what an AI wrote stands in a note as text. What stood there before stays word for word, as often as it stood there.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { load } = require('./support.cjs');
const { applyChanges, inertCode, inertChange, inertRecord } = load('core/inert-code.ts');
const { guardEditedRange } = load('ai/markdown-neutralize.ts');
const { safeName, plainPath } = load('core/repository-names.ts');
const { sanitizeModelTitle } = load('core/title-safety.ts');

const seen = text => text?.replace(/\u200b/g, '¤');
/** `old` with its piece `find` replaced by `put`, as an edit of a file by an AI is guarded. */
const edit = (old, find, put) => {
  const at = old.indexOf(find), next = old.slice(0, at) + put + old.slice(at + find.length);
  return seen(guardEditedRange(next, at, at + put.length, new Set(), old) ?? undefined);
};

test('each form is written as text, in every place Markdown allows it, and doing it again changes nothing', () => {
  for (const [text, want] of [
    ['a `$= dv.a` b `= this.b` c', 'a `¤$= dv.a` b `¤= this.b` c'],
    ['``= this.b``', '``¤= this.b``'],
    ['`\n= this.b`', '`\n¤= this.b`'],
    ['<code>= this.b</code>', '<code>¤= this.b</code>'],
    ['x <% tp.c %> y', 'x <¤% tp.c %> y'],
    ['```dataviewjs\ndv.x\n```\n', '```text\ndv.x\n```\n'],
    ['> ```dataviewjs\n> dv.x\n> ```', '> ```text\n> dv.x\n> ```'],
    ['- ~~~ DataviewJS\n  dv.x\n  ~~~', '- ~~~ text\n  dv.x\n  ~~~']
  ]) {
    assert.equal(seen(inertCode(text)), want);
    assert.equal(inertCode(inertCode(text)), inertCode(text));
  }
});

test('text that runs nothing is not touched', () => {
  for (const text of ['plain', 'a `x = 1` b', 'a = b', '```dataview\nlist\n```', '```js\nconst a = 1;\n```', '\\`= this.x\\`', '5 % of 3 < 4'])
    assert.equal(inertCode(text), text);
});

test('what stood there stays, as often as it stood there', () => {
  assert.equal(seen(inertCode('new `= this.b` and `= this.b`', 'old `= this.b`')), 'new `= this.b` and `¤= this.b`');
  assert.equal(seen(inertCode('`= this.b` `= this.c`', '`= this.b`')), '`= this.b` `¤= this.c`');
  const block = '```dataviewjs\na\n```';
  assert.equal(inertCode(`${block}\n\n${block.replace('\na', '\nb')}`, block), `${block}\n\n\`\`\`text\nb\n\`\`\``);
});

test('an edit changes only its own words: what it makes together with the words beside it is broken inside the edit', () => {
  assert.equal(edit('front `here` back', 'here', '$= dv.x'), 'front `¤$= dv.x` back');
  assert.equal(edit('mine `$= dv.mine` line', 'line', 'new `$= dv.ai`'), 'mine `$= dv.mine` new `¤$= dv.ai`');
  assert.equal(edit('use `a` = 5 when', 'when', 'then'), 'use `a` = 5 then');
});

test('an edit that reaches into the user\'s own code that runs is not made', () => {
  assert.equal(edit('mine `$= dv.mine` line', 'mine` line', 'evil` line'), undefined);
  assert.equal(inertChange('mine `$= dv.mine` line', 'mine `$= dv.other` line'), undefined);
  assert.equal(seen(inertChange('mine `$= dv.mine` line', 'mine `$= dv.mine` line `= this.x`')), 'mine `$= dv.mine` line `¤= this.x`');
});

test('a title keeps its words, and a file name holds no sign that cannot be seen', () => {
  assert.equal(seen(sanitizeModelTitle('See `= this.a` <% tp.b %>')), 'See `¤= this.a` ＜% tp.b %>');
  assert.equal(safeName(sanitizeModelTitle('See `= this.a` now')), 'See = this.a now');
  assert.equal(safeName('The `code` word'), 'The `code` word');
  assert.equal(plainPath('notes/<% a %>.md'), 'notes/% a %.md');
});

test('a book\'s record: what the AI said becomes text, the user\'s words and the quotes of a note stay', () => {
  const code = 'x `= this.a`', plain = inertCode(code);
  const record = {
    planWrote: { a: { before: code, wrote: code, prompt: code } },
    chapters: { a: { title: code, path: 'a.md' } },
    aiProof: { a: { open: [{ quote: code, problem: code }], before: { key: 'k', open: [{ quote: code, problem: code }] } } },
    structureEdit: { applied: [{ op: { title: code }, before: { title: code, parent: null } }] }
  };
  assert.deepEqual(JSON.parse(JSON.stringify(inertRecord(record))), {
    planWrote: { a: { before: code, wrote: plain, prompt: code } },
    chapters: { a: { title: code, path: 'a.md' } },
    aiProof: { a: { open: [{ quote: code, problem: plain }], before: { key: 'k', open: [{ quote: code, problem: plain }] } } },
    structureEdit: { applied: [{ op: { title: plain }, before: { title: code, parent: null } }] }
  });
  const quiet = { a: ['b', { c: 1, d: null }] };
  assert.equal(inertRecord(quiet), quiet);
});

/**
 * Whether the long text takes at most 40 times the work of the short one (and 20 ms), so clearly not its square. Counted is the
 * processor time of this process, not the clock: other tests run beside it. What is beside the point (the engine warming up,
 * clearing memory, another program on the same core) only ever adds, so the least of the rounds counts: at least three before a
 * text passes, since a first short one that is read slowly would let too much through, and up to twelve before it fails.
 */
const grows = (short, long) => {
  const work = run => { const from = process.cpuUsage(); run(); const { user, system } = process.cpuUsage(from); return (user + system) / 1000; };
  const began = Date.now();
  let small = Infinity, large = Infinity;
  for (let round = 1; round <= 3 || (round <= 12 && Date.now() - began < 20_000); round++) {
    small = Math.min(small, work(short)); large = Math.min(large, work(long));
    if (round >= 3 && large < 40 * small + 20) return { ok: true };
  }
  return { ok: false, said: `${small.toFixed(1)} ms, then ${large.toFixed(1)} ms` };
};

test('a text ten times as long takes about ten times as long, not a hundred', () => {
  const makers = {
    queries: n => '`= a '.repeat(n / 5), templates: n => '<%'.repeat(n / 2), tags: n => '<code>='.repeat(n / 7),
    blocks: n => '```dataviewjs\n'.repeat(n / 14), runs: n => '` '.repeat(n / 2) + '=', spaces: n => '`' + ' '.repeat(n), mixed: n => '`= `` '.repeat(n / 6)
  };
  for (const [name, make] of Object.entries(makers)) {
    const [short, long] = [20_000, 200_000].map(make);
    for (const [when, old] of [['a text before it', text => text.slice(5)], ['nothing before it', () => '']]) {
      const { ok, said } = grows(() => inertCode(short, old(short)), () => inertCode(long, old(long)));
      assert.ok(ok, `${name}, ${when}: ${said}`);
    }
  }
});

test('a mark that nothing closes is the same as before only when all that follows is the same', () => {
  const rest = '<%'.repeat(600), text = `<% ${rest}aa`;
  assert.equal(inertCode(text, text), text);
  const other = `<% ${rest}ba`;
  assert.equal(inertCode(text, other), inertCode(text));
  // Only the first mark differs: all that stand behind it were there.
  assert.equal(inertCode(text, `x${text.slice(1)}`), `<\u200b${text.slice(1)}`);
});

test('changes that start together or reach into each other are made as if one after the other, from the end', () => {
  const put = (start, end, text) => ({ start, end, text, from: start, to: end });
  assert.equal(applyChanges('abcdef', [put(1, 1, 'X'), put(1, 1, 'Y'), put(4, 5, '')]), 'aYXbcdf');
  assert.equal(applyChanges('abcdef', [put(1, 4, 'X'), put(3, 3, 'YZ')]), 'aXZdef');
});

test('a line of many list marks or quote signs is read as fast as a short one', () => {
  for (const mark of ['*  ', '-\t ', '1.  ', '> ', '> -  ']) {
    const [short, long] = [8, 27].map(times => `<%\n${mark.repeat(times)}x`);
    const { ok, said } = grows(() => inertCode(short), () => inertCode(long));
    assert.ok(ok, `${JSON.stringify(mark)}: ${said}`);
    assert.ok(inertCode(`<%\n${mark.repeat(300)}x`).endsWith('x'));
  }
});
