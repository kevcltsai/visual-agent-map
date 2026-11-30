// AI Markdown intake: the write-stage chain per destination, pinned with fixed literal outputs (6f2e1aee behavior), called through ai/markdown-intake.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { loadSource } = require('./support-replay.cjs');

// Every destination goes through the intake module; the expected values below are fixed literals (the 6f2e1aee outputs).
const intake = loadSource(`export * from './ai/markdown-intake';`, { obsidian: {} });
const imageKeys = loadSource(`export * from './core/image-keys';`, { obsidian: {} });
const SYNC = new Set(['task-detail', 'chat-file-edit', 'argument-detail']);
async function run(kind, text, opts = {}) {
  if (SYNC.has(kind)) return intake.intakeAiMarkdown(text, { kind, ...opts });
  return intake.intakeAiMarkdownChecked(text, { kind }, opts.check);
}

const invalid = async code => (/BAD/.test(code) ? 'invalid' : 'valid');
const unavailable = async () => 'unavailable';
const valid = async () => 'valid';
const FENCE = '```mermaid\nflowchart TD\n  A[<sup>[s](<u>)</sup>]\n```\n<sup>[s](<u>)</sup>\n';
const FRONT = '---\ntitle: T\nlink: <sup>[a](<https://a>)</sup>\nimage: ![x](u)\n---\n![x](u)\n<sup>[a](<https://a>)</sup>\n';
const BADBLOCK = '```mermaid\nflowchart TD\n  A --> BAD\n```\n';
const REPLACE = '<sup>[s](<https://a.org/s>)</sup>\n![i](u)';
const EDIT = { at: 0, insertedLength: REPLACE.length, tail: '\n![i](u)\nEND'.length };

const rows = [
  // 1 guard before dedupe
  ['1 task-detail: guard then dedupe', 'task-detail', '<sup>![a](<https://x.org/a b.png>)</sup>\n\n![a](https://x.org/a%20b.png)\n', {}, '<sup>![a](https://x.org/a%20b.png)</sup>\n'],
  ['1 chat-topic-detail: guard then dedupe', 'chat-topic-detail', '<sup>![a](<https://x.org/a b.png>)</sup>\n\n![a](https://x.org/a%20b.png)\n', {}, '<sup>![a](https://x.org/a%20b.png)</sup>\n'],
  ['1 chat-new-file: guard then dedupe', 'chat-new-file', '<sup>![a](<https://x.org/a b.png>)</sup>\n\n![a](https://x.org/a%20b.png)\n', {}, '<sup>![a](https://x.org/a%20b.png)</sup>\n'],
  // 2 chat-file-edit range end is length - tail
  ['2 chat-file-edit: inserted duplicate image dropped', 'chat-file-edit', REPLACE + '\n![i](u)\nEND', EDIT, '<sup><a href="https://a.org/s">s</a></sup>\n![i](u)\nEND'],
  // 3 selection-insert without mermaid keeps text as is
  ['3 selection-insert: no mermaid word keeps CRLF', 'selection-insert', 'a\r\nb', {}, 'a\r\nb'],
  // 4 CRLF
  ['4 chat-topic-detail: CRLF becomes LF', 'chat-topic-detail', 'a\r\nb', {}, 'a\nb'],
  ['4 task-detail: CRLF kept', 'task-detail', 'a\r\nb', {}, 'a\r\nb'],
  ['4 selection-insert: CRLF mermaid block becomes LF text', 'selection-insert', '```mermaid\r\nflowchart TD\r\n  click A "x"\r\n```\r\n', {}, '```text\nflowchart TD\n  click A "x"\n```\n'],
  // 5 fence content untouched
  ['5 task-detail: fence untouched', 'task-detail', FENCE, {}, '```mermaid\nflowchart TD\n  A[<sup>[s](<u>)</sup>]\n```\n<sup>[s](u)</sup>\n'],
  ['5 chat-topic-detail: fence untouched (block demoted by allow-list)', 'chat-topic-detail', FENCE, {}, '```text\nflowchart TD\n  A[<sup>[s](<u>)</sup>]\n```\n<sup>[s](u)</sup>\n'],
  ['5 chat-new-file: fence untouched', 'chat-new-file', FENCE, {}, '```text\nflowchart TD\n  A[<sup>[s](<u>)</sup>]\n```\n<sup>[s](u)</sup>\n'],
  // 6 frontmatter
  ['6 chat-new-file: frontmatter untouched, image: not seen', 'chat-new-file', FRONT, {}, '---\ntitle: T\nlink: <sup>[a](<https://a>)</sup>\nimage: ![x](u)\n---\n![x](u)\n<sup><a href="https://a">a</a></sup>\n'],
  ['6 chat-topic-detail: same text processed as body', 'chat-topic-detail', FRONT, {}, '---\ntitle: T\nlink: <sup><a href="https://a">a</a></sup>\nimage: ![x](u)\n---\n<sup><a href="https://a">a</a></sup>\n'],
  // 7 compose boundary
  ['7 task-detail: compose output not guarded, repeated image deduped', 'task-detail', '![i](u)\nt\n', { compose: g => g + '\n<sup>[s](<https://a.org/s>)</sup>\n![i](u)\n' }, '![i](u)\nt\n\n<sup>[s](<https://a.org/s>)</sup>\n'],
  // 8 seenImages with compose
  ['8 task-detail: seen image dropped, text kept, with compose', 'task-detail', '![i](u)\ntext line\n![j](v)\n', { seenImages: ['u'], compose: g => g + 'more\n' }, 'text line\n![j](v)\nmore\n'],
  ['8 task-detail: seenImages only', 'task-detail', '![i](u)\ntext line\n![j](v)\n', { seenImages: ['u'] }, 'text line\n![j](v)\n'],
  // 9 check branches
  ['9 chat-topic-detail: no check keeps mermaid', 'chat-topic-detail', BADBLOCK, {}, BADBLOCK],
  ['9 chat-topic-detail: invalid becomes text', 'chat-topic-detail', BADBLOCK, { check: invalid }, '```text\nflowchart TD\n  A --> BAD\n```\n'],
  ['9 chat-new-file: unavailable keeps the whole text', 'chat-new-file', BADBLOCK, { check: unavailable }, BADBLOCK],
  ['9 selection-insert: valid keeps mermaid', 'selection-insert', BADBLOCK, { check: valid }, BADBLOCK],
  ['9 selection-insert: invalid becomes text', 'selection-insert', BADBLOCK, { check: invalid }, '```text\nflowchart TD\n  A --> BAD\n```\n'],
  // 10 neutralize allow-list
  ['10 argument-detail: click directive demotes block', 'argument-detail', '```mermaid\nflowchart TD\n  A --> B\n  click A "x"\n```\n', {}, '```text\nflowchart TD\n  A --> B\n  click A "x"\n```\n'],
  ['10 argument-detail: br becomes space', 'argument-detail', '```mermaid\nflowchart TD\n  A[a<br>b] --> B\n```\n', {}, '```mermaid\nflowchart TD\n  A[a b] --> B\n```\n'],
  ['10 chat-topic-detail: callout mermaid handled', 'chat-topic-detail', '> ```mermaid\n> flowchart TD\n>   click A "x"\n> ```\n', {}, '> ```text\n> flowchart TD\n>   click A "x"\n> ```\n'],
  // 12 callout fence: guard rewrites a label inside a callout fence (current behavior locked, Finding F5)
  ['12 chat-topic-detail: guard rewrites callout mermaid label (block then demoted)', 'chat-topic-detail', '> ```mermaid\n> flowchart TD\n>   A[<sup>[s](<u>)</sup>]\n> ```\n', {}, '> ```text\n> flowchart TD\n>   A[<sup>[s](u)</sup>]\n> ```\n'],
  // no change cases
  ['plain text is unchanged (task-detail)', 'task-detail', 'plain\ntext\n', {}, 'plain\ntext\n'],
  ['argument-detail: CRLF becomes LF (neutralize)', 'argument-detail', 'a\r\nb', {}, 'a\nb']
];

for (const [name, kind, text, opts, expected] of rows) {
  test(`intake: ${name}`, async () => {
    assert.equal(await run(kind, text, opts), expected);
  });
}

test('intake: chat-file-edit range end must subtract the tail, not use insertedLength', async () => {
  // source `X\n![i](u)\nEND`, find `X`, replace REPLACE: the edited text holds the image twice
  const text = REPLACE + '\n![i](u)\nEND';
  const next = await run('chat-file-edit', text, EDIT);
  assert.equal(next, '<sup><a href="https://a.org/s">s</a></sup>\n![i](u)\nEND');
  assert.equal((next.match(/!\[i\]\(u\)/g) || []).length, 1);
});

test('intake: chat-file-edit keeps a different inserted image next to the surviving one', async () => {
  // the inserted image differs from the one the surviving tail has: both stay
  const raw = REPLACE.split('\n')[0] + '\n![k](w)\n![i](u)\nEND';
  const tail = '\n![i](u)\nEND'.length;
  const next = await run('chat-file-edit', raw, { at: 0, insertedLength: raw.length - tail, tail });
  assert.equal(next, '<sup><a href="https://a.org/s">s</a></sup>\n![k](w)\n![i](u)\nEND');
});

test('intake: task-detail compose receives the guarded text, not the raw text', async () => {
  let seen = null;
  const out = intake.intakeAiMarkdown('<sup>[s](<https://a.org/s>)</sup>', { kind: 'task-detail', compose: g => ((seen = g), g) });
  assert.equal(seen, '<sup><a href="https://a.org/s">s</a></sup>');
  assert.equal(out, seen);
});

test('intake: chat-file-edit frontmatter is not guarded', async () => {
  const raw = '---\nk: <sup>[a](<https://a>)</sup>\n---\nbody';
  assert.equal(await run('chat-file-edit', raw, { at: 0, insertedLength: raw.length, tail: 0 }), raw);
});

// 11 idempotency: every kind, a second pass changes nothing
const idem = [
  ['task-detail', '<sup>![a](<https://x.org/a b.png>)</sup>\n\n![a](https://x.org/a%20b.png)\n![b](v)\n![b](v)\n', {}],
  ['chat-topic-detail', FENCE + '![a](u)\n![a](u)\n', {}],
  ['chat-topic-detail', BADBLOCK, { check: invalid }],
  ['chat-new-file', FRONT + '![x](u)\n', {}],
  ['selection-insert', '```mermaid\nflowchart TD\n  click A "x"\n```\n', {}],
  ['argument-detail', '```mermaid\nflowchart TD\n  A[a<br>b]\n  click A "x"\n```\n', {}]
];
for (const [kind, text, opts] of idem)
  test(`intake: idempotent ${kind}${opts.check ? ' with check' : ''}`, async () => {
    const once = await run(kind, text, opts);
    assert.equal(await run(kind, once, opts), once);
  });

test('intake: idempotent chat-file-edit', async () => {
  const raw = '<sup>[s](<https://a.org/s>)</sup>\n![i](u)\n![i](u)\nEND';
  const o = { at: 0, insertedLength: '<sup>[s](<https://a.org/s>)</sup>\n![i](u)\n![i](u)'.length, tail: 4 };
  const once = await run('chat-file-edit', raw, o);
  assert.equal(await run('chat-file-edit', once, { ...o, insertedLength: once.length - 4 }), once);
});

// Topic cards: AI detail can carry prompt-injected web text, so the same rules as an AI card apply (ported from
// tests/suites/living-node-provider.cjs), except that web images and plain `<a href>` links stay (research embeds them)
// and a disarmed `<` gets a zero-width space after it (it reads the same inside code) instead of becoming `&lt;`.
const TOPIC_KINDS = ['task-detail', 'chat-topic-detail'];
const disarmed = [
  ['```dataviewjs\napp.vault.delete()\n```', '```text\napp.vault.delete()\n```'],
  ['~~~ js-engine\nx\n~~~', '~~~text\nx\n~~~'],
  ['```meta-bind-button\nx\n```', '```text\nx\n```'],
  ['```templater\nx\n```', '```text\nx\n```'],
  ['> [!note]\n> ~~~{dataviewjs}\n> x\n> ~~~', '> [!note]\n> ~~~text\n> x\n> ~~~'],
  ['- item\n  ```dataview\n  LIST\n  ```', '- item\n  ```text\n  LIST\n  ```'],
  ['```\u00a0dataviewjs\nx\n```', '```text\nx\n```'],
  ['```\u2028dataviewjs\nx\n```', '```\ndataviewjs\nx\n```'],
  ['see `$= dv.pages()` and `= this.file`', 'see `\u200b$= dv.pages()` and `\u200b= this.file`'],
  ['see `\n$= dv.pages()`', 'see `\n\u200b$= dv.pages()`'],
  ['<iframe src="https://evil.example"></iframe>', '<\u200biframe src="https://evil.example"><\u200b/iframe>'],
  ['<IMG src=x onerror=a()>', '<\u200bIMG src=x onerror=a()>'],
  ['<div style="background-image:url(https://x/?d=secret)">a</div>', '<\u200bdiv style="background-image:url(https://x/?d=secret)">a<\u200b/div>'],
  ['<td background="https://x/?d=1">', '<\u200btd background="https://x/?d=1">'],
  ['<span style="position:fixed;inset:0">Click</span>', '<\u200bspan style="position:fixed;inset:0">Click</span>'],
  ['a ](<style>)*{background:url(https://a.example/x)}](</style>) b', 'a ](<\u200bstyle>)*{background:url(https://a.example/x)}](<\u200b/style>) b'],
  ['<code>$= app.vault.delete()</code> <CODE>= this.file</CODE>', '<\u200bcode>$= app.vault.delete()<\u200b/code> <\u200bCODE>= this.file<\u200b/CODE>'],
  ['<% tp.system.prompt() %>', '<\u200b% tp.system.prompt() %>'],
  ['<a href="javascript:alert(1)">x</a>', '<\u200ba href="javascript:alert(1)">x</a>'],
  ['<a href="https://x" style="position:fixed">x</a>', '<\u200ba href="https://x" style="position:fixed">x</a>'],
  ['<a style="position:fixed" href="https://x">x</a>', '<\u200ba style="position:fixed" href="https://x">x</a>'],
  ['![[https://x/a.png]]', '[https://x/a.png](https://x/a.png)'],
  ['![[//x/a.png|200]]', '[200](//x/a.png)']
];

test('topic card detail: plugin code blocks, inline queries, active HTML, Templater tags and web wiki embeds cannot run or load', async () => {
  for (const kind of TOPIC_KINDS) {
    for (const [input, output] of disarmed) {
      const once = await run(kind, input, { check: valid });
      assert.equal(once, output, `${kind}: ${JSON.stringify(input)}`);
      assert.equal(await run(kind, once, { check: valid }), once, `${kind} idempotent: ${JSON.stringify(input)}`);
    }
  }
  // task-detail keeps CRLF line ends; a CRLF fence line is still read whole.
  assert.equal(await run('task-detail', '```dataviewjs\r\nx\r\n```'), '```text\r\nx\r\n```');
});

test('topic card detail: dropping a repeated image line cannot join a backtick to an inline query', async () => {
  const query = /`\s*\$?=/;
  const repeat = "![a](https://e.com/p.png)\n\nSee `\n![a](https://e.com/p.png)\n$= dv.el('b','x')`";
  for (const kind of TOPIC_KINDS) assert.doesNotMatch(await run(kind, repeat, { check: valid }), query, kind);
  const seen = await run('task-detail', "x `\n![a](https://e.com/p.png)\n= this.file.name`", { seenImages: imageKeys.imageKeysIn('![a](https://e.com/p.png)') });
  assert.equal(seen.includes('p.png'), false, 'the seen image was dropped');
  // The mermaid cleanup turns `<br>` into a space, also past an unclosed fence in a container.
  for (const text of ["> ```mermaid\n> flowchart TD\n\nx `<br>$= dv.el('b','x')`", "- ```mermaid\n  flowchart TD\n\nx `<br>= this.file.name`"])
    assert.doesNotMatch(await run('chat-topic-detail', text, { check: valid }), query, text);
  // A mermaid line hidden behind a Unicode line separator is seen by the mermaid safety check too.
  for (const sep of ['\u2028', '\u2029', '\u0085', '\r']) {
    const out = await run('chat-topic-detail', '```mermaid\nflowchart TD\n  A' + sep + 'style A fill:#f00\n```', { check: valid });
    assert.doesNotMatch(out, /```mermaid[^`]*\n\s*style\b/, JSON.stringify(sep));
  }
  assert.doesNotMatch(seen, query);
});

test('topic card detail: figures, web images, videos, mermaid, tables, callouts, links and formatting stay as they are', async () => {
  const text = [
    '## 核心結論', '', '> [!summary] 重點', '> A < B & C, x <= y', '', '| a | b |', '| --- | --- |', '| `x` | 2<br>3 |', '',
    '![Eiffel Tower at night](https://upload.wikimedia.org/a/b/Tower.jpg)', '*圖：Eiffel Tower（[Wikimedia](https://commons.wikimedia.org/wiki/File:Tower.jpg)）*', '',
    '![](https://www.youtube.com/watch?v=dQw4w9WgXcQ)', '', '![[diagram.png|300]] ![[Folder/note#Heading]]', '',
    '```mermaid', 'flowchart TD', '  A["x"] --> B["y"]', '```', '', '```python', 'print(1)', '```', '',
    'Fact.<sup>[1](https://example.com/s)</sup> <a href="https://example.com/a">a</a> <a href="mailto:a@b.c">m</a> <kbd>K</kbd>',
    '[a link](https://example.com) [[note|alias]] [^1]', '', '[^1]: [Source](https://example.com/s)', ''
  ].join('\n');
  for (const kind of TOPIC_KINDS) {
    const out = await run(kind, text, { check: valid });
    assert.equal(out, text, kind);
  }
});

test('topic card detail: an inline link the guard rewrote to <a href> stays a link through a later rewrite', async () => {
  const once = await run('task-detail', '<sup>[s](<https://a.org/s>)</sup>\n');
  assert.equal(once, '<sup><a href="https://a.org/s">s</a></sup>\n');
  assert.equal(await run('task-detail', once), once);
  assert.equal(await run('chat-topic-detail', once, { check: valid }), once);
});
