// H2 handwriting protection (ai/detail-ledger.ts): the pure functions, the edge cases of the kept section, and the ledger size.
// Neutral fixtures only. The write path (repository + view) is covered in steps-research-plan-wiring.cjs ("H2 a" ... "H2 i").
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { load } = require('./support.cjs');

const L = load('ai/detail-ledger.ts');
const { translate, NOTE_LANGUAGES } = load('i18n.ts');
const { canonicalDetail } = load('ai/result-utils.ts');
const TITLE = translate('en', 'note.kept_section_title');
const plain = value => JSON.parse(JSON.stringify(value));
const same = (actual, expected, message) => assert.deepEqual(plain(actual), plain(expected), message);
const keys = text => L.detailBlocks(text).map(block => L.blockKey(block.text));
const ledgerOf = text => new Set(keys(text));

test('detailBlocks: paragraphs, lists and a whole fence are blocks; headings and marker comments are not', () => {
  const blocks = L.detailBlocks('### A\n\nPara one\nsecond line\n\n- a\n- b\n\n```js\nx\n\n## not a heading\n```\n\n<!-- marker -->\n\n### B\n\nPara two');
  same(blocks.map(b => [b.heading, b.text]), [
    ['A', 'Para one\nsecond line'], ['A', '- a\n- b'], ['A', '```js\nx\n\n## not a heading\n```'], ['B', 'Para two']
  ]);
  same(L.detailBlocks('a\r\n\r\nb').map(b => b.text), ['a', 'b']);
  same(L.detailBlocks('before\n\n### H\n\nafter').map(b => b.heading), ['', 'H']);
});

test('blockKey: 10 hex characters, stable over trailing spaces, CRLF and NFC, different for other text', () => {
  assert.match(L.blockKey('Abc'), /^[0-9a-f]{10}$/);
  assert.equal(L.blockKey('line one  \r\nline two\t'), L.blockKey('line one\nline two'));
  assert.equal(L.blockKey('é'), L.blockKey('é'));
  assert.notEqual(L.blockKey('abc'), L.blockKey('abd'));
});

test('ledger text: read and format round-trip; anything else reads as no ledger', () => {
  same([...L.readDetailLedger(L.formatDetailLedger(['a', 'b']))], ['a', 'b']);
  assert.equal(L.formatDetailLedger([]), 'v1:');
  assert.equal(L.readDetailLedger('v1:').size, 0, 'an empty ledger is a ledger (everything old is the user\'s)');
  for (const value of [undefined, 3, '', 'v2:abc', 'abc']) assert.equal(L.readDetailLedger(value), undefined);
});

test('ledgerAfterWrite: no ledger counts every old block as the user\'s; new blocks are the app\'s', () => {
  const after = L.ledgerAfterWrite('Mine A\n\nMine B', undefined, 'Mine A\n\nNew AI text');
  same(after, [...keys('New AI text')], 'a survived old block is not in the ledger');
});

test('ledgerAfterWrite: a block in the old ledger stays the app\'s; blocks that are gone leave the ledger', () => {
  const old = 'AI one\n\nAI two\n\nMine';
  const ledger = new Set([...keys('AI one'), ...keys('AI two')]);
  same(L.ledgerAfterWrite(old, ledger, 'AI one\n\nMine\n\nAI three'), [...keys('AI one'), ...keys('AI three')]);
});

test('ledgerAfterWrite: the update log and placeholder lines are no blocks', () => {
  const filter = { skipHeading: heading => heading === 'Log', skipText: text => text === '(none)' };
  same(L.ledgerAfterWrite('', undefined, '### Body\n\nText\n\n(none)\n\n### Log\n\n- entry', filter), [...keys('Text')]);
});

test('a block the user wrote that survived one merge stays the user\'s on the next', () => {
  const first = L.ledgerAfterWrite('Mine', undefined, 'AI\n\nMine');
  assert.equal(first.includes(L.blockKey('Mine')), false);
  const next = L.droppedUserBlocks({ oldDetail: 'AI\n\nMine', newDetail: 'AI two', ledger: new Set(first), alreadyKept: '' });
  same(next.map(b => b.text), ['Mine']);
});

test('droppedUserBlocks: not the app\'s blocks, not blocks the new Detail holds verbatim, not what is kept already', () => {
  const ledger = ledgerOf('AI');
  const dropped = input => L.droppedUserBlocks({ ledger, alreadyKept: '', ...input }).map(b => b.text);
  same(dropped({ oldDetail: 'AI\n\nMine\n\nHeld', newDetail: 'Held\n\nOther' }), ['Mine']);
  same(dropped({ oldDetail: 'Mine\n\nMore', newDetail: 'x', alreadyKept: '#### H\n\nMine' }), ['More']);
  same(L.droppedUserBlocks({ oldDetail: 'Anything', newDetail: 'x', ledger: undefined, alreadyKept: '' }).map(b => b.text), ['Anything'], 'no ledger: keep');
});

test('droppedUserBlocks: the same paragraph twice is kept once; held once in the new Detail it is not dropped', () => {
  const dropped = newDetail => L.droppedUserBlocks({ oldDetail: 'Twice\n\nOther\n\nTwice', newDetail, ledger: undefined, alreadyKept: '' }).map(b => b.text);
  same(dropped('x'), ['Twice', 'Other']);
  same(dropped('Twice'), ['Other']);
});

test('droppedUserBlocks: a user paragraph the app also wrote word for word is not lost to the ledger', () => {
  // The app wrote P once (ledger), the user typed the same text again: one copy in the old Detail, indistinguishable.
  same(L.droppedUserBlocks({ oldDetail: 'P', newDetail: 'x', ledger: ledgerOf('P'), alreadyKept: '' }), []);
});

test('addKeptBlocks: a new run of blocks under one heading comes under one #### line', () => {
  const blocks = [{ text: 'a', heading: 'H1' }, { text: 'b', heading: 'H1' }, { text: 'c', heading: '' }, { text: 'd', heading: 'H2' }];
  assert.equal(L.addKeptBlocks('', blocks), '#### H1\n\na\n\nb\n\nc\n\n#### H2\n\nd');
  assert.equal(L.addKeptBlocks('#### H1\n\na', [{ text: 'z', heading: 'H3' }]), '#### H1\n\na\n\n#### H3\n\nz');
});

const note = (detail, tail = '') => `## Summary\n\nS\n\n## Detail\n\n<!-- visual-agent-map:detail:start -->\n${detail}\n<!-- visual-agent-map:detail:end -->\n${tail}`;

test('kept section: with and without it, set and removed, at the end, once', () => {
  const body = note('D', '\n## Sources\n\nsrc\n');
  same(L.splitKeptSection(body), { rest: body, kept: '' });
  const withKept = L.withKeptSection(body, 'K1', TITLE);
  assert.equal(L.splitKeptSection(withKept).kept, 'K1');
  assert.ok(withKept.trimEnd().endsWith(`## ${TITLE}\n\nK1`));
  const again = L.withKeptSection(withKept, 'K2', TITLE);
  assert.equal(again.split(`## ${TITLE}`).length - 1, 1);
  assert.equal(L.splitKeptSection(again).kept, 'K2');
  assert.equal(L.withKeptSection(again, '', TITLE).includes(TITLE), false, 'empty removes it');
});

test('kept section: a note in another language is still one section when the title language changes', () => {
  const titles = NOTE_LANGUAGES.map(language => translate(language, 'note.kept_section_title'));
  assert.ok(new Set(titles).size > 1);
  for (const [from, to] of [[titles[0], titles[1]], [titles[1], titles[0]]]) {
    const first = L.withKeptSection(note('D'), 'K1', from);
    const second = L.withKeptSection(first, L.addKeptBlocks(L.splitKeptSection(first).kept, [{ text: 'K2', heading: '' }]), to);
    assert.equal(second.includes(`## ${from}`) && from !== to, false, 'the old title is gone');
    assert.equal(titles.reduce((n, title) => n + second.split(`## ${title}`).length - 1, 0), 1);
    assert.equal(L.splitKeptSection(second).kept, 'K1\n\nK2');
  }
});

test('kept section: a fenced block with a "## " line inside a kept block neither splits nor loses text', () => {
  const fence = '```md\n## not a heading\n\n## still inside\n```';
  const kept = L.addKeptBlocks('', [{ text: fence, heading: 'H' }, { text: 'after the fence', heading: 'H' }]);
  const body = L.withKeptSection(note('D'), kept, TITLE);
  assert.equal(L.splitKeptSection(body).kept, kept);
  assert.equal(L.splitKeptSection(L.withKeptSection(body, `${kept}\n\nmore`, TITLE)).kept, `${kept}\n\nmore`);
  same(L.splitKeptSection(body).rest, note('D').trimEnd());
});

test('kept section: a Detail heading or a fenced line with the section title in the Detail is not the kept section', () => {
  const inDetail = `### ${TITLE}\n\nuser text under a same-named heading\n\n\`\`\`md\n## ${TITLE}\n\nfenced\n\`\`\``;
  const body = note(inDetail, '\n## Sources\n\nsrc\n');
  same(L.splitKeptSection(body), { rest: body, kept: '' });
  const withKept = L.withKeptSection(body, 'K', TITLE);
  assert.equal(L.splitKeptSection(withKept).kept, 'K');
  assert.ok(withKept.includes(inDetail), 'the Detail is untouched');
  assert.equal(L.splitKeptSection(L.withKeptSection(withKept, '', TITLE)).kept, '');
  assert.ok(L.withKeptSection(withKept, '', TITLE).includes(inDetail));
  // a handwritten block under such a heading is a block like any other
  same(L.detailBlocks(inDetail).map(b => b.heading).slice(0, 1), [TITLE]);
});

test('canonicalDetail on a Detail that holds user blocks does not turn them into app blocks (the chart write re-formats the whole Detail)', () => {
  const user = ['Mine  with   odd\tspacing   ', '  indented first line\nsecond line  ', '- a\n-   b', 'Para with a note.[^1]\n[^1]: ' + translate('en', 'note.external_source_0', 'https://example.test/a')];
  const old = `${user[0]}\n\n\n${user[1]}\n\n${user[2]}\n\n${user[3]}\n\nApp block`;
  const ledger = ledgerOf('App block');
  const reformatted = canonicalDetail(old, 'en');
  const after = L.ledgerAfterWrite(old, ledger, reformatted);
  for (const text of user) for (const key of keys(text)) assert.equal(after.includes(key), false, `user block not in ledger: ${JSON.stringify(text)}`);
  assert.equal(reformatted.includes(user[3]), false, 'the format step moved the footnote definition away from its paragraph');
  // and nothing is dropped as "user's" that was only reformatted
  same(L.droppedUserBlocks({ oldDetail: old, newDetail: reformatted, ledger, alreadyKept: '' }), []);
});

test('ledger size: about 100 blocks cost 3 + 100 x 10 + 99 characters in the frontmatter', () => {
  const detail = Array.from({ length: 100 }, (_, i) => `Paragraph number ${i} with some words in it.`).join('\n\n');
  const ledger = L.formatDetailLedger(L.ledgerAfterWrite('', undefined, detail));
  assert.equal(L.detailBlocks(detail).length, 100);
  assert.equal(ledger.length, 3 + 100 * 10 + 99);
  console.log(`ledger of 100 blocks: ${ledger.length} characters`);
});
