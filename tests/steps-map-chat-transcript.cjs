// Map chat "save as a note" (B3-feat): the file name and the whitelist serialization of a conversation. Pure functions, no AI, no vault.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { load } = require('./support-replay.cjs');
const { basisSummary, parseChatBasis } = load('core/map-chat-basis.ts');
const { chatNoteName, chatFirstSentence, hasUnsavedChat, transcriptMarkdown, replyMarkdown, escapeText, localDate, localStamp } = load('core/map-chat-transcript.ts');

const FALLBACK = 'Chat';
const day = new Date(2026, 9, 26, 23, 59);
const name = message => chatNoteName(message, day, FALLBACK);

test('B3 file name: local date, first sentence up to 。！？.!? or a line break', () => {
  assert.equal(localDate(day), '2026-10-26');
  assert.equal(localStamp(day), '2026-10-26 23:59');
  assert.equal(name('Add three cards about tea. Then rate them.'), '2026-10-26 Add three cards about tea');
  assert.equal(name('幫我整理咖啡豆的產區。再補上圖'), '2026-10-26 幫我整理咖啡豆的產區');
  assert.equal(name('Really!? Do it'), '2026-10-26 Really');
  assert.equal(name('first line\nsecond line'), '2026-10-26 first line');
  assert.equal(name('  \n  Leading blank lines are skipped'), '2026-10-26 Leading blank lines are skipped');
});
test('B3 file name: characters a file or link name cannot hold become blanks; leading dots and blanks go', () => {
  assert.equal(name('a/b\\c:d*e"f<g>h|i#j^k[l]m'), '2026-10-26 a b c d e f g h i j k l m');
  assert.equal(name('/ #hidden file'), '2026-10-26 hidden file');
  assert.equal(name('..hidden file'), '2026-10-26 hidden file', 'D-267: a period inside a word run is not a sentence end');
  assert.equal(name('trailing dots...'), '2026-10-26 trailing dots');
  assert.equal(name('x \u0000 y'), '2026-10-26 x y');
});
test('B3 file name: a first sentence with nothing usable in it takes the fallback', () => {
  for (const message of ['???///', '。。。', '...', '   ', '\n\n', '#^[]', '']) assert.equal(name(message), `2026-10-26 ${FALLBACK}`, JSON.stringify(message));
});
test('B3 file name: at most 40 graphemes, cut without an ellipsis and never inside an emoji', () => {
  const forty = 'a'.repeat(40);
  assert.equal(chatFirstSentence(forty), forty);
  assert.equal(chatFirstSentence(forty + 'b'), forty, '41 characters are cut to 40');
  const family = '👨‍👩‍👧‍👦';
  assert.equal(chatFirstSentence(family.repeat(40)), family.repeat(40));
  assert.equal(chatFirstSentence(family.repeat(41)), family.repeat(40), 'a family emoji is one grapheme, so the cut is on its edge');
  const flags = '🇹🇼'.repeat(41);
  assert.equal([...chatFirstSentence(flags)].length, 80, 'flags are two code points each, 40 of them are kept');
  assert.equal(chatFirstSentence('漢'.repeat(41)), '漢'.repeat(40));
  assert.equal(chatFirstSentence('x'.repeat(40) + '…more'), 'x'.repeat(40), 'no ellipsis is added');
});
test('B3 file name: the first sentence ends at the cut before illegal characters are cleaned', () => {
  // 38 letters, then "/" and "?": the "?" ends the sentence, the "/" is a blank, and the trailing blank goes.
  assert.equal(chatFirstSentence('a'.repeat(38) + '/?tail'), 'a'.repeat(38));
});

// ---- serialization ----------------------------------------------------------------------------------------------------
const labels = {
  title: 'Map chat', map: 'Map', saved: 'Saved', you: 'You', steer: 'Added while answering', ai: 'AI', references: 'References', results: 'Results',
  planPending: 'Plan: waiting for a decision', planApplied: 'Plan: applied', planCancelled: 'Plan: cancelled',
  images: 'Picture candidates for {0}', imagesSearching: 'Searching: {0}', imagesNone: 'No loadable picture was found', imagesFailed: 'Search failed: {0}', imagesStopped: 'Search stopped',
  inserted: '(inserted into {0})'
};
const turn = (extra = {}) => ({ question: 'What is tea?', refs: [], answer: 'Tea is a drink.', lines: [], images: [], ...extra });
const render = (turns, extra = {}) => transcriptMarkdown({ mapTitle: 'Tea', mapPath: 'Maps/Tea/Map.md', savedAt: day, labels, turns, ...extra });

test('B3 transcript: a fixture conversation is written exactly as expected', () => {
  const out = render([
    turn({
      question: 'Add a card about green tea.\nThen find pictures',
      refs: [
        { kind: 'topic', path: 'Maps/Tea/Notes/Green.md', title: 'Green tea' },
        { kind: 'file', path: 'Notes/Reading.md', title: '' },
        { kind: 'snippet', path: 'Notes/Reading.md', title: '', text: 'Leaves are *steamed*' }
      ],
      answer: '## Plan\n\nI will add **one** card and show [Wikipedia](https://en.wikipedia.org/wiki/Tea) and [[Green tea|the card]].\n\n- first\n- second',
      lines: ['Done: Add a card "Green tea"', 'Skipped: Find pictures (one card only)'],
      plan: 'applied',
      images: [{ nodeTitle: 'Green tea', query: 'green tea leaves', state: 'ready', items: [{ title: 'Leaves', source: 'https://example.org/leaves', inserted: 'Green tea' }, { title: 'Cup', source: 'https://example.org/cup' }] }]
    })
  ]);
  assert.equal(out, [
    '# Map chat',
    '',
    'Map: [[Maps/Tea/Map|Tea]]\\',
    'Saved: 2026-10-26 23:59',
    '',
    '---',
    '',
    '## 1. You',
    '',
    'Add a card about green tea\\.\\',
    'Then find pictures',
    '',
    'References: [[Maps/Tea/Notes/Green|Green tea]], [[Notes/Reading]], [[Notes/Reading]] Leaves are \\*steamed\\*',
    '',
    '### AI',
    '',
    '## Plan',
    '',
    'I will add **one** card and show [Wikipedia](<https://en.wikipedia.org/wiki/Tea>) and [[Green tea|the card]]\\.',
    '',
    '- first',
    '- second',
    '',
    '**Results**',
    '',
    '- Done\\: Add a card \\"Green tea\\"',
    '- Skipped\\: Find pictures \\(one card only\\)',
    '',
    'Plan\\: applied',
    '',
    '**Picture candidates for Green tea**',
    '',
    '- [Leaves](<https://example.org/leaves>) \\(inserted into Green tea\\)',
    '- [Cup](<https://example.org/cup>)',
    ''
  ].join('\n'));
});
test('B3 transcript: no front matter and none of the keys the plugin reads', () => {
  const out = render([turn({ question: 'agent-map-node node-id topic-id', answer: 'Use `node-id` and `topic-id` and agent-map-node.\n\n```\nagent-map-node: x\n```' })]);
  assert.ok(out.startsWith('# '), 'the note starts with a heading, not a front matter fence');
  assert.doesNotMatch(out, /agent-map-node|node-id|topic-id/);
  assert.doesNotMatch(out.split('\n')[0], /^---/);
});
test('B3 transcript whitelist: an image, an embed, HTML, a code-block processor, a comment, math and a script link all stay text', () => {
  const hostile = [
    '![](https://x/a.png)',
    '![[secret]]',
    '<img src=x onerror=alert(1)>',
    '%%comment%%',
    '$$x$$',
    '[x](javascript:alert(1))',
    '<iframe src="https://x"></iframe>',
    '![alt](<https://x/b.png>)',
    '```dataviewjs\ndv.view("x")\n```',
    '~~~query\nfile\n~~~',
    '    indented code',
    '| a | b |\n|---|---|\n| 1 | 2 |',
    '> [!note] Callout',
    '[[javascript:alert(1)]]',
    '[[folder/..\\secret|x]]'
  ].join('\n\n');
  const out = render([turn({ question: hostile, answer: hostile, lines: [hostile.replace(/\n/g, ' ')] })]);
  assert.ok(!out.includes('!['), 'not one image opener anywhere');
  assert.doesNotMatch(out.replace(/\]\(<https?:\/\/[^\s<>]+>\)/g, ''), /(^|[^\\])</, 'no HTML tag is written raw: every "<" has its backslash');
  assert.doesNotMatch(out, /(^|[^\\])%%/, 'no comment');
  assert.doesNotMatch(out, /(^|[^\\])\$\$/, 'no math block');
  assert.doesNotMatch(out, /\]\(javascript:/i);
  assert.doesNotMatch(out, /\[\[secret\]\]/, 'the embed target is not a link either');
  assert.doesNotMatch(out, /\[\[javascript:/i);
  assert.ok(!/```[a-z]/i.test(out) && !/~~~/.test(out), 'no fence carries a language, and no tilde fence is written');
  assert.ok(out.includes('dv.view'), 'the code stays visible as code');
  assert.ok(out.includes('<img'.replace('<', '\\<')), 'the HTML is visible as escaped text');
});
test('B3 transcript whitelist: the reply is written again from the chat window\'s own parse', () => {
  const reply = '# Heading\n\nText with **bold**, *italic*, ~~strike~~, `code`, [[Note]] and [site](https://example.org).\n\n1. one\n2. two\n\n> quoted\n\n---\n\n```js\nlet a = 1;\n```';
  assert.equal(replyMarkdown(reply), [
    '# Heading',
    '',
    'Text with **bold**\\, *italic*\\, ~~strike~~\\, `code`\\, [[Note]] and [site](<https://example.org>)\\.',
    '',
    '1. one',
    '2. two',
    '',
    '> quoted',
    '',
    '---',
    '',
    '```',
    'let a = 1;',
    '```'
  ].join('\n'));
});
test('B3 transcript whitelist: a table is written again as a table, with the pipes inside its cells escaped', () => {
  assert.equal(replyMarkdown('| a | b |\n|---|---|\n| [[N\\|L]] | x \\| <b> |'), '| a | b |\n| --- | --- |\n| [[N\\|L]] | x \\| \\<b\\> |');
  // However many backslashes a code span puts before a pipe, an odd run is written: the pipe cannot end the cell and set the rest free.
  for (let n = 1; n <= 5; n++) {
    const row = replyMarkdown(`| a |\n|---|\n| \`x${'\\'.repeat(n)}| <img src=x>\` |`).split('\n')[2];
    for (const [, run] of row.slice(1, -1).matchAll(/(\\*)\|/g)) assert.equal(run.length % 2, 1, row);
  }
});
test('B3 transcript whitelist: a code fence is longer than any backtick run inside, and has no language', () => {
  const out = replyMarkdown('````\n```inner```\n````');
  assert.equal(out, '````\n```inner```\n````');
  assert.equal(replyMarkdown('``a ` b``'), '``a ` b``'.replace('``a ` b``', '``a ` b``'));
});
test('B3 transcript whitelist: an image written in a reply is text, and a code span or fence cannot hold an image opener either', () => {
  const out = replyMarkdown('Wow![link](https://example.org) and wow![[Note]] and `![a](b)`\n\n```\n![c](d)\n```');
  assert.ok(!out.includes('!['));
  assert.ok(out.includes('\\!\\[link\\]'));
  assert.ok(out.includes('![a](b)'.replace('!', '!\u200b')), 'in code a zero-width space splits the opener');
});
test('B3 transcript whitelist: line starts that would open a block are escaped', () => {
  for (const line of ['# not a heading', '- not a list', '+ not a list', '1. not a list', '> not a quote', '=== not setext', '--- not a rule', '* not a list', '~~~ not a fence']) {
    const out = render([turn({ question: `${line}\n${line}` })]);
    const body = out.split('\n').slice(8, 12).join('\n');
    assert.doesNotMatch(body, /^(#|-|\+|\d+\.|>|=|\*|~)/m, line);
  }
  assert.equal(escapeText('a.b!c'), 'a\\.b\\!c');
});
test('B3 transcript: the wikilink of a reference and of a reply never carries "!", "|" or brackets of their own', () => {
  const out = render([turn({ refs: [{ kind: 'topic', path: 'A/B|C!.md', title: 'T]|[x' }], answer: '[[Note|a]] [[A![[b]]|c]]' })]);
  assert.match(out, /\[\[A\/B C\|T x\]\]/);
  assert.doesNotMatch(out, /!\[\[/);
});
test('B3 transcript: candidates are links only, and a picture inserted into a card says which', () => {
  const out = render([turn({ images: [
    { nodeTitle: 'Card', query: 'q', state: 'ready', items: [{ title: 'A [x] ![y](z)', source: 'https://example.org/a', inserted: 'Card' }, { title: 'No page', source: 'javascript:alert(1)' }] },
    { nodeTitle: 'Card', query: 'cups', state: 'searching', items: [] },
    { nodeTitle: 'Card', query: 'q', state: 'empty', items: [] },
    { nodeTitle: 'Card', query: 'q', state: 'failed', reason: 'timeout <b>', items: [] },
    { nodeTitle: 'Card', query: 'q', state: 'stopped', items: [] }
  ] })]);
  assert.ok(!out.includes('!['));
  assert.match(out, /- \[A \\\[x\\\] \\!\\\[y\\\]\\\(z\\\)\]\(<https:\/\/example\.org\/a>\) \\\(inserted into Card\\\)/);
  assert.doesNotMatch(out, /javascript:alert\(1\)\)/);
  assert.match(out, /No loadable picture was found/);
  assert.match(out, /Search failed\\: timeout \\<b\\>/);
  assert.match(out, /Search stopped/);
  assert.match(out, /Searching\\: cups/);
});
test('B3 transcript: the three plan states are written in words', () => {
  for (const [plan, text] of [['pending', /waiting for a decision/], ['applied', /applied/], ['cancelled', /cancelled/]]) assert.match(render([turn({ plan })]), text);
  assert.doesNotMatch(render([turn()]), /Plan/);
});
test('B3 transcript: control and bidirectional override characters are dropped', () => {
  const rlo = String.fromCharCode(0x202e), lri = String.fromCharCode(0x2066), lre = String.fromCharCode(0x202a);
  const out = render([turn({ question: `a\u0000b${rlo}c${lri}d`, answer: `x\u0007y${lre}z` })]);
  assert.doesNotMatch(out, new RegExp(`[${rlo}${lri}${lre}\\u0000\\u0007]`));
});

test('B3-fix first sentence (D-2026-10-267): "." ends a sentence only before a blank or the end', () => {
  assert.equal(name('v1.5 release'), '2026-10-26 v1.5 release');
  assert.equal(name('Hi. there'), '2026-10-26 Hi');
  assert.equal(name('end.'), '2026-10-26 end');
  assert.equal(name('3.14 is pi? yes'), '2026-10-26 3.14 is pi');
});
test('B3-fix inline code that Dataview would run stays plain code', () => {
  const zw = String.fromCharCode(0x200b);
  for (const code of ['=this.file.name', '$=dv.el("b","x")', ' = x', '  $= 1']) {
    const out = replyMarkdown('see `' + code + '` now');
    const span = out.match(/`+([^`]*)`+/)[1];
    assert.ok(!/^\s*[=$]/.test(span), `${JSON.stringify(code)} -> ${JSON.stringify(span)}`);
    assert.ok(span.startsWith(zw) || span.startsWith(' ' + zw) || /^\s+\u200b/.test(span) || span.includes(zw), 'a zero-width space is in front');
  }
  assert.equal(replyMarkdown('`plain code`'), '`plain code`', 'ordinary code is unchanged');
  assert.equal(replyMarkdown('`a = b`'), '`a = b`');
});
test('B3-fix the key splitter leaves wikilink targets alone', () => {
  const out = render([turn({ refs: [{ kind: 'topic', path: 'Maps/node-id/Notes/A.md', title: 'node-id card' }], answer: 'See [[topic-id notes]] and node-id here' })]);
  assert.ok(out.includes('[[Maps/node-id/Notes/A|node-id card'.replace('node-id card', 'node-id card')) || out.includes('[[Maps/node-id/Notes/A|'), 'the target path is intact');
  assert.ok(out.includes('[[topic-id notes]]'));
  assert.doesNotMatch(out.replace(/\[\[[^\]]*\]\]/g, ''), /agent-map-node|node-id|topic-id/, 'outside links the keys are split');
});

// ---- persona ticket 16: the conversation lives in memory only, so closing the view with unsaved turns must warn ----------
test('B3 steer: delivered follow-ups sit under the question, labelled and escaped; none means no label', () => {
  const out = render([turn({ steers: ['and **green**', '![[secret]] <b>x</b>'] })]);
  assert.match(out, /## 1\. You\n\nWhat is tea\\\?\n\n\*\*Added while answering\*\*\n\nand \\\*\\\*green\\\*\\\*\n\n/);
  assert.ok(out.includes('\\!\\[\\[secret\\]\\] \\<b\\>x\\<\\/b\\>'), 'embed and html are plain text');
  assert.ok(!out.includes('![['), 'no embed'); assert.ok(!/<b>/.test(out), 'no html tag');
  assert.ok(!render([turn()]).includes('Added while answering'), 'no steers, no label');
  assert.ok(!render([turn({ steers: ['  '] })]).includes('Added while answering'), 'blank steer ignored');
});

test('persona-16: closing warns only when finished turns exist that were not saved as a note', () => {
  assert.equal(hasUnsavedChat(0, 0), false, 'an empty chat has nothing to lose');
  assert.equal(hasUnsavedChat(2, 0), true, 'never saved');
  assert.equal(hasUnsavedChat(2, 2), false, 'saved after the last turn');
  assert.equal(hasUnsavedChat(3, 2), true, 'a turn finished after the save');
});

// ---- automatic continuation (P3): the round is named, its basis is one escaped line ------------------------------------------
test('P3 transcript: an automatic round is headed as one and does not repeat the user\'s question; the heading falls back to You without the label', () => {
  const out = render([turn(), turn({ question: 'What is tea?', auto: true })], { labels: { ...labels, auto: 'Automatic continuation' } });
  assert.match(out, /## 2\. Automatic continuation\n\n### AI/);
  assert.equal(out.split('What is tea').length - 1, 1, 'the question appears once');
  assert.match(render([turn({ auto: true })]), /## 1\. You\n/, 'no label, no new heading');
});
test('P3 transcript: the basis is one escaped line each under the results, even when the titles carry markup, links or line breaks', () => {
  const research = basisSummary({ kind: 'research', sources: [{ id: 'a', title: '**Bold** [[Secret]]\n![x](y)' }, { id: 'b', title: 'Two' }] }, { research: 'Basis: research read: {0}', note: 'Basis: notes read: {0}', outline: 'Basis: titles only' });
  const out = render([turn({ lines: ['Done: card'], basis: [research, 'Basis: titles only'] })]);
  const basisLines = out.split('\n').filter(line => line.startsWith('- Basis'));
  assert.equal(basisLines.length, 2); assert.ok(out.indexOf('Done') < out.indexOf('- Basis'), 'after the result lines');
  assert.ok(basisLines[0].includes('\\*\\*Bold\\*\\* \\[\\[Secret\\]\\] \\!\\[x\\]\\(y\\)\\, Two'), basisLines[0]);
  assert.ok(!out.includes('![x]') && !out.includes('[[Secret]]'), 'no embed and no live link');
  assert.ok(render([turn({ basis: ['Basis: titles only'] })]).includes('**Results**'), 'a basis alone still makes the results block');
});
test('P3 basis: a long list is cut, a note read is not called checked, and a basis read back from a file keeps only its known shape', () => {
  const labelsBasis = { research: 'R {0}', note: 'N {0}', outline: 'O' };
  const many = { kind: 'note', sources: Array.from({ length: 8 }, (_, i) => ({ id: `${i}`, title: `T${i}` })) };
  assert.equal(basisSummary(many, labelsBasis), 'N T0, T1, T2, T3, T4, …');
  assert.equal(basisSummary({ kind: 'outline_only', alsoRead: [{ path: 'x.md', title: 'x' }] }, labelsBasis), 'O');
  const same = (value, expected) => assert.deepEqual(JSON.parse(JSON.stringify(value)), expected);
  same(parseChatBasis({ kind: 'note', sources: [{ id: 1, title: 'bad' }, { id: 'a', title: 'ok' }], existingChildren: 2, extra: 1 }), { kind: 'note', sources: [{ id: 'a', title: 'ok' }], existingChildren: 2 });
  same(parseChatBasis({ kind: 'outline_only', alsoRead: 'no', existingChildren: -1 }), { kind: 'outline_only', alsoRead: [] });
  for (const bad of [null, 'research', [], { kind: 'checked' }, { kind: 'research' }]) assert.equal(parseChatBasis(bad), undefined, JSON.stringify(bad));
});
