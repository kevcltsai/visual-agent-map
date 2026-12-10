// Outline parsing and prompt policy; no View or plugin shell.
const assert = require('node:assert/strict');
const { test, load, plain, obsidian } = require('../support.cjs');
const rawApi = load('experiences/visual-map/outline-import.ts', { obsidian });
const api = { ...rawApi, parseOutline: input => plain(rawApi.parseOutline(input)) };
const titles = parse => parse.nodes.map(node => `${'>'.repeat(node.level)}${node.title}@${node.parent ?? '-'}`);
const keys = issues => issues.map(issue => `${issue.key}:${issue.line}`);

test('outline: standard levels, parents by position, line numbers', () => {
  const parse = api.parseOutline('# Trip\n## Food\n### Breakfast\n## Food\n### Dinner\n');
  assert.deepEqual(titles(parse), ['>Trip@-', '>>Food@0', '>>>Breakfast@1', '>>Food@0', '>>>Dinner@3']);
  assert.deepEqual(parse.nodes.map(node => node.line), [1, 2, 3, 4, 5]);
  assert.deepEqual(keys(parse.errors), []);
  assert.deepEqual(keys(parse.warnings), ['ui.outline_warning_duplicate_title:4']);
});

test('outline: preprocessing — CRLF, CR, BOM and front matter', () => {
  assert.deepEqual(titles(api.parseOutline('﻿# A\r\n## B\r## C')), ['>A@-', '>>B@0', '>>C@0']);
  const fm = api.parseOutline('---\ntitle: x\n# comment\n---\n# Real');
  assert.deepEqual(titles(fm), ['>Real@-']);
});

test('outline: lines that are not headings', () => {
  const text = [
    '# Root',
    '```js', '# in fence', '```',
    '~~~', '## tilde fence', '~~~',
    '<!--', '# in comment', '-->',
    '%%', '# in obsidian comment', '%%',
    '$$', '# in math', '$$',
    '    # indented code',
    '> ## quote', '- # list', '1. # ordered',
    'Setext', '===',
    '#tag', '#x',
    '## Child'
  ].join('\n');
  const parse = api.parseOutline(text);
  assert.deepEqual(titles(parse), ['>Root@-', '>>Child@0']);
});

test('outline: a fence closes only with the same character, enough length and no info string', () => {
  assert.deepEqual(titles(api.parseOutline('# R\n```\n# a\n~~~\n# b\n```\n## C')), ['>R@-', '>>C@0']);
  assert.deepEqual(titles(api.parseOutline('# R\n```js\n# a\n```js\n# b\n```\n## C')), ['>R@-', '>>C@0']);
  assert.deepEqual(titles(api.parseOutline('# R\n```\n## never closed')), ['>R@-']);
});

test('outline: the whole outline wrapped in a ```markdown fence is unwrapped', () => {
  assert.deepEqual(titles(api.parseOutline('```markdown\n# R\n## A\n```')), ['>R@-', '>>A@0']);
  assert.deepEqual(titles(api.parseOutline('Here is the outline:\n\n```md\n# R\n## A\n```\nHope it helps.')), ['>R@-', '>>A@0']);
});

test('outline: heading text', () => {
  assert.deepEqual(api.parseOutline('#\tTabbed').nodes[0].title, 'Tabbed');
  assert.equal(api.parseOutline('# Title ##').nodes[0].title, 'Title');
  assert.equal(api.parseOutline('# C#').nodes[0].title, 'C#');
  assert.equal(api.parseOutline('# Foo \\#').nodes[0].title, 'Foo #');
  assert.equal(api.outlineTitle('**Bold** and `code` and [[Note|Alias]] and [[Plain]] and [text](https://x.y)'), 'Bold and code and Alias and Plain and text');
  assert.equal(api.outlineTitle('snake_case_name and *em* and _em_'), 'snake_case_name and em and em');
  assert.equal(api.outlineTitle('\\*literal\\*'), '*literal*');
  assert.deepEqual(keys(api.parseOutline('# ##').errors), ['ui.outline_error_empty_title:1']);
  assert.deepEqual(keys(api.parseOutline('# R\n#').errors), ['ui.outline_error_empty_title:2']);
  assert.deepEqual(keys(api.parseOutline(`# ${'x'.repeat(201)}`).errors), ['ui.outline_error_title_too_long:1']);
  assert.deepEqual(keys(api.parseOutline(`# ${'字'.repeat(200)}`).errors), []);
});

test('outline: structure errors and warnings', () => {
  assert.deepEqual(keys(api.parseOutline('just text').errors), ['ui.outline_error_no_headings:0']);
  assert.deepEqual(keys(api.parseOutline('# A\n# B').errors), ['ui.outline_error_multiple_roots:2']);
  assert.deepEqual(keys(api.parseOutline('## A\n# B').errors), ['ui.outline_error_multiple_roots:2']);
  assert.deepEqual(titles(api.parseOutline('## A\n### B')), ['>>A@-', '>>>B@0']);
  const skipped = api.parseOutline('# A\n## B\n#### D');
  assert.deepEqual(titles(skipped), ['>A@-', '>>B@0', '>>>>D@1']);
  assert.deepEqual(keys(skipped.warnings), ['ui.outline_warning_skipped_level:3']);
  assert.deepEqual(keys(api.parseOutline('# R\n## A/B\n## A:B').warnings), ['ui.outline_warning_filename_collision:3']);
  assert.deepEqual(keys(api.parseOutline('<!-- visual-agent-map:detail:start -->\n# R').errors), ['ui.outline_error_vam_note:1']);
});

test('outline: same-name headings keep their own children', () => {
  const parse = api.parseOutline('# R\n## Food\n### A\n## Food\n### B');
  assert.deepEqual(parse.nodes.map(node => [node.title, node.parent]), [['R', null], ['Food', 0], ['A', 1], ['Food', 0], ['B', 3]]);
});

test('outline: node limit includes the root', () => {
  const lines = n => ['# R', ...Array.from({ length: n - 1 }, (_, i) => `## T${i}`)].join('\n');
  assert.deepEqual(keys(api.parseOutline(lines(100)).errors), []);
  assert.deepEqual(keys(api.parseOutline(lines(101)).errors), ['ui.outline_error_too_many_nodes:0']);
});

test('outline: every line is accounted for exactly once; text around headings is counted, not lost', () => {
  const text = 'Intro sentence\n\n# R\nSome text\n\n## A\n```\ncode\n```\n- item';
  const parse = api.parseOutline(text);
  assert.equal(parse.headingLines + parse.ignoredLines + parse.blankLines + parse.skippedLines, parse.totalLines);
  assert.equal(parse.ignoredLines, 3);
  assert.deepEqual(keys(parse.warnings), ['ui.outline_warning_ignored_lines:0']);
});

test('outline: a 5,000-line note parses in time linear in its size', () => {
  const note = lines => ['# R', ...Array.from({ length: lines - 1 }, (_, i) => (i % 50 === 0 ? `## H${i}` : `text ${i}`))].join('\n');
  const big = note(5000); const small = note(500);
  // No absolute limit: a slow machine moves both sides. The 5,000-line parse (REPEATS times) is compared with ten times as many parses of a note a tenth the size, measured here, in the same process.
  // Linear work gives a ratio near 1; quadratic work gives about 10. Both totals are tens of ms, so timer noise does not matter and no floor is used.
  const REPEATS = 20; const LIMIT = 4;
  const block = (text, times) => { let min = Infinity; for (let k = 0; k < 3; k++) { const t = process.hrtime.bigint(); for (let i = 0; i < times; i++) api.parseOutline(text); min = Math.min(min, Number(process.hrtime.bigint() - t) / 1e6); } return min; };
  // Big and small are measured in alternation, five rounds each (best of each), so a pause that hits one side (GC, another process) cannot decide the ratio.
  let bigMs = Infinity; let smallMs = Infinity;
  for (let round = 0; round < 5; round++) { bigMs = Math.min(bigMs, block(big, REPEATS)); smallMs = Math.min(smallMs, block(small, REPEATS * 10)); }
  const ratio = bigMs / smallMs;
  process.stdout.write(`outline timing: ${bigMs.toFixed(1)} ms for ${REPEATS} large parses, ${smallMs.toFixed(1)} ms for ${REPEATS * 10} small ones, ratio ${ratio.toFixed(2)}\n`);
  assert.ok(ratio <= LIMIT, `${bigMs.toFixed(0)} ms is ${ratio.toFixed(1)} times ten parses of a tenth-size note (${smallMs.toFixed(0)} ms)`);
  assert.equal(api.parseOutline(big).nodes.length, 101);
});


test('outline: only a markdown/md fence or a leading bare fence is unwrapped; other fenced blocks stay code', () => {
  const bash = api.parseOutline('```\n# just a bash comment\necho hi\n```');
  assert.equal(bash.nodes.length, 0);
  assert.deepEqual(keys(bash.errors), ['ui.outline_error_no_headings:0']);
  assert.equal(api.parseOutline('Intro\n```bash\n# comment\n```').nodes.length, 0);
  assert.equal(api.parseOutline('Intro\n```\n# comment\n```').nodes.length, 0);
  assert.deepEqual(titles(api.parseOutline('```js\ncode\n```\n```md\n# R\n## A\n```')), ['>R@-', '>>A@0']);
  assert.deepEqual(titles(api.parseOutline('\n```\n# R\n## A\n```')), ['>R@-', '>>A@0']);
  assert.deepEqual(api.parseOutline('Intro\n```md\n# R\n## A\n```').nodes.map(node => node.line), [3, 4]);
});


test('outline: code spans keep their text; __x__ needs word boundaries; placeholders cannot collide', () => {
  assert.equal(api.outlineTitle('`__init__` method'), '__init__ method');
  assert.equal(api.outlineTitle('`a*b*c` usage'), 'a*b*c usage');
  assert.equal(api.outlineTitle('Use `[x](y)` syntax'), 'Use [x](y) syntax');
  assert.equal(api.outlineTitle('`[[Note|Alias]]` link'), '[[Note|Alias]] link');
  assert.equal(api.outlineTitle('init__main__x'), 'init__main__x');
  assert.equal(api.outlineTitle('__bold__ word'), 'bold word');
  assert.equal(api.outlineTitle('\uE0000\uE000'), '\uE0000\uE000');
  assert.equal(api.outlineTitle('\\* \uE0000\uE000 `x`'), '* \uE0000\uE000 x');
  assert.equal(api.outlineTitle('\\`a` b'), '`a` b');
});

test('outline: a note with VAM front matter keys is refused', async () => {
  const { core } = require('../support.cjs');
  const mapText = core.serializeMap({ id: 'm1', title: 'Some map', nodes: [] }, 'en');
  assert.deepEqual(keys(api.parseOutline(mapText).errors), ['ui.outline_error_vam_note:1']);
  const note = '---\nagent-map-node: true\nnode-id: n1\n---\n# Heading\n## Child';
  assert.deepEqual(keys(api.parseOutline(note).errors), ['ui.outline_error_vam_note:1']);
  assert.deepEqual(keys(api.parseOutline('---\ntitle: x\n---\n# Heading').errors), []);
});

test('outline: a <!-- inside a code span does not open a comment or drop later headings', () => {
  const parse = api.parseOutline('# R\n## Escape `<!--` in HTML\n## Next\n## Last');
  assert.deepEqual(titles(parse), ['>R@-', '>>Escape <!-- in HTML@0', '>>Next@0', '>>Last@0']);
  assert.deepEqual(keys(parse.errors), []);
});


test('the outline prompt asks for a split by content after the preset only when byContent is given, in both languages', () => {
  const { buildOutlineGeneratePrompt } = load('core/outline-generation-service.ts', { obsidian });
  const base = { topic: 'Sleep', presetText: 'Preset {research topic}', model: 'gpt-test', reasoning: 'low' };
  const zh = buildOutlineGeneratePrompt({ ...base, language: 'zh-TW', byContent: true });
  assert.match(zh, /拆多細看內容，不看標題數量或層數/); assert.match(zh, /一次最多 100 個標題/);
  assert.ok(zh.indexOf('Preset') < zh.indexOf('拆多細看內容'), 'the text follows the preset, so it overrides it');
  assert.doesNotMatch(zh, /15|展開 2 層/);
  const en = buildOutlineGeneratePrompt({ ...base, language: 'en', byContent: true });
  assert.match(en, /the content decides how far to split, not a number of headings or levels/); assert.match(en, /at most 100 headings in one run/);
  assert.match(en, /merely related/); assert.match(en, /before and after, and its two sides/);
  assert.doesNotMatch(buildOutlineGeneratePrompt({ ...base, language: 'en' }), /the content decides how far to split/);
  assert.doesNotMatch(buildOutlineGeneratePrompt({ ...base, language: 'zh-TW' }), /拆多細看內容，不看標題數量/);
});


test('outline: a backtick run inside a title is a code span only when the opening and closing runs have the same length (#09)', () => {
  assert.equal(api.outlineTitle('`code`'), 'code');
  assert.equal(api.outlineTitle('``a`b``'), 'a`b');
  assert.equal(api.outlineTitle('a```b'), 'a```b');
  assert.equal(api.outlineTitle('[[Note|Alias]]'), 'Alias');
  const parsed = api.parseOutline('# R\n## 也壞 a```b');
  assert.deepEqual(keys(parsed.errors), ['ui.outline_error_title_fence:2']);
  assert.equal(parsed.nodes[1].title, '也壞 a```b');
  assert.deepEqual(keys(api.parseOutline('# R\n## [[Note|Alias]]').errors), []);
});


test('outline import refuses Living Node execution metadata and ownership markers', () => {
  for (const input of [
    '---\n"ai-card": true\n---\n# R',
    '---\n{living-node-refs: []}\n---\n# R',
    '<!-- vam-living-node:begin v1 -->\n# R'
  ]) assert.ok(api.parseOutline(input).errors.some(issue => issue.key === 'ui.outline_error_vam_note'), input);
});
