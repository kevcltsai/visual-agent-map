// H2 handwriting protection (ai/detail-ledger.ts): the pure functions, the edge cases of the kept part, and the ledger size.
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
const keys = text => L.detailBlocks(text).flatMap(block => [...block.keys]);
const ledgerOf = text => new Set(keys(text));
const write = (oldDetail, newDetail, options = {}) => L.detailAfterAiWrite({ oldDetail, newDetail, ledger: undefined, keepDropped: true, title: TITLE, ...options });
const ledgerAfter = (oldDetail, ledger, newDetail) => write(oldDetail, newDetail, { ledger, keepDropped: false }).ledger;
/** What the write added behind the new Detail, without the title. */
const keptOf = (oldDetail, newDetail, options) => {
  const { detail } = write(oldDetail, newDetail, options);
  const range = L.keptRange(detail);
  return range ? detail.slice(range.start, range.end).split('\n').slice(1).join('\n').trim() : '';
};

test('detailBlocks: headings, paragraphs, lists, footnote definitions and a whole fence are blocks; an app marker has no key', () => {
  const blocks = L.detailBlocks('### A\n\nPara one\nsecond line\n\n- a\n- b\n\n```js\nx\n\n## not a heading\n```\n\n<!-- book-slots:v1 x -->\n\n### B\nPara two\n[^1]: one\n[^2]: two\n   more');
  same(blocks.map(b => [b.heading, b.text, b.keys.length]), [
    ['### A', '### A', 1], ['### A', 'Para one\nsecond line', 2], ['### A', '- a\n- b', 2], ['### A', '```js\nx\n\n## not a heading\n```', 4],
    ['### A', '<!-- book-slots:v1 x -->', 0], ['### B', '### B', 1], ['### B', 'Para two', 1], ['### B', '[^1]: one', 1], ['### B', '[^2]: two\n   more', 2]
  ]);
  same(L.detailBlocks('a\r\n\r\nb').map(b => b.text), ['a', 'b']);
  same(L.detailBlocks('before\n\n### H\n\n    after').map(b => [b.heading, b.text]), [['', 'before'], ['### H', '### H'], ['### H', '    after']]);
});

test('lineKey: 10 hex characters, stable over trailing spaces, NFC and a heading level; raw in a fence; none for a line without content', () => {
  assert.match(L.lineKey('Abc'), /^[0-9a-f]{10}$/);
  assert.equal(L.lineKey('line  \t'), L.lineKey('line'));
  assert.equal(L.lineKey('\u00e9'), L.lineKey('e\u0301'));
  assert.notEqual(L.lineKey('abc'), L.lineKey('abd'));
  assert.notEqual(L.lineKey('  abc'), L.lineKey('abc'), 'indentation counts');
  assert.equal(L.lineKey('### Title'), L.lineKey('##### Title'));
  assert.notEqual(L.lineKey('### Title'), L.lineKey('Title'));
  assert.notEqual(L.lineKey('x  ', true), L.lineKey('x', true));
  for (const line of ['', '  ', `### ${TITLE}`, translate('en', 'detail.no_conclusion_yet'), translate('zh-TW', 'note.no_new_information'), '<!-- visual-agent-map:x -->']) assert.equal(L.lineKey(line), '', line);
  for (const line of ['<!-- my own remark -->', '<!-- vam-a --> mine <!-- b -->']) assert.notEqual(L.lineKey(line), '', line);
});

test('ledger text: read and format round-trip; anything else reads as no ledger', () => {
  same([...L.readDetailLedger(L.formatDetailLedger(['a', 'b']))], ['a', 'b']);
  assert.equal(L.formatDetailLedger([]), 'v1:');
  assert.equal(L.readDetailLedger('v1:').size, 0, 'an empty ledger is a ledger (everything old is the user\'s)');
  for (const value of [undefined, 3, '', 'v2:abc', 'abc']) assert.equal(L.readDetailLedger(value), undefined);
});

test('ledger: without one every old line is the user\'s; new lines are the app\'s', () => {
  same(ledgerAfter('Mine A\n\nMine B', undefined, 'Mine A\n\nNew AI text'), keys('New AI text'), 'a survived old line is not in the ledger');
});

test('ledger: a line in the old ledger stays the app\'s; lines that are gone leave the ledger', () => {
  same(ledgerAfter('AI one\n\nAI two\n\nMine', ledgerOf('AI one\n\nAI two'), 'AI one\n\nMine\n\nAI three'), keys('AI one\n\nAI three'));
});

test('ledger: log lines the app wrote are in it, a line the user typed below them is not; placeholder lines have no key', () => {
  const none = translate('en', 'note.no_new_information');
  const first = `### Body\n\nText\n\n${none}\n\n### Log\n\n- entry`;
  const ledger = ledgerAfter('', undefined, first);
  same(ledger, keys('### Body\n\nText\n\n### Log\n\n- entry'));
  same(ledgerAfter(`${first}\n- mine`, new Set(ledger), `${first}\n- mine\n- entry two`), [...ledger, ...keys('- entry two')]);
});

test('a line the user wrote that survived one merge stays the user\'s on the next', () => {
  const first = ledgerAfter('Mine', undefined, 'AI\n\nMine');
  assert.equal(first.includes(L.lineKey('Mine')), false);
  assert.equal(keptOf('AI\n\nMine', 'AI two', { ledger: new Set(first) }), 'Mine');
});

test('kept blocks: not the app\'s, not what the new Detail holds, not what is kept already', () => {
  const ledger = ledgerOf('AI');
  assert.equal(keptOf('AI\n\nMine\n\nHeld', 'Held\n\nOther', { ledger }), 'Mine');
  assert.equal(keptOf(`Mine\n\nMore\n\n### ${TITLE}\n\n#### H\n\nMine`, 'x', { ledger }), '#### H\n\nMine\n\nMore');
  assert.equal(keptOf('Anything', 'x'), 'Anything', 'no ledger: keep');
  assert.equal(write('AI', 'x', { ledger }).detail, 'x', 'nothing to keep: no section');
  assert.equal(write('Mine', 'x', { keepDropped: false }).detail, 'x', 'only a planned merge adds blocks');
});

test('kept blocks: the same paragraph twice is kept once; held once in the new Detail it is not dropped', () => {
  assert.equal(keptOf('Twice\n\nOther\n\nTwice', 'x'), 'Twice\n\nOther');
  assert.equal(keptOf('Twice\n\nOther\n\nTwice', 'Twice'), 'Other');
});

test('kept blocks: a list or table with one line of the user is kept whole', () => {
  assert.equal(keptOf('- AI a\n- mine\n- AI b', 'x', { ledger: ledgerOf('- AI a\n- AI b') }), '- AI a\n- mine\n- AI b');
});

test('kept blocks: a user paragraph the app also wrote word for word cannot be told apart', () => {
  // The app wrote P once (ledger), the user typed the same text again: one copy in the old Detail, indistinguishable.
  assert.equal(keptOf('P', 'x', { ledger: ledgerOf('P') }), '');
});

test('kept blocks: a run of blocks under one heading comes under one heading line of level 4 or deeper, also over two runs', () => {
  assert.equal(keptOf('c\n\n### H1\n\na\n\nb\n\n##### H2\n\nd', 'x'), 'c\n\n#### H1\n\na\n\nb\n\n##### H2\n\nd');
  const ledger = ledgerOf('### H1\n\n### H2');
  const first = write('### H1\n\na', 'x', { ledger }).detail;
  assert.equal(keptOf(first.replace('x', '### H1\n\nb\n\n### H2\n\nc'), 'y', { ledger }), '#### H1\n\na\n\nb\n\n#### H2\n\nc');
});

test('kept part: carried by every app write, byte for byte where it already is, in front of a section the user added below it', () => {
  const part = `### ${TITLE}\n\n- K1\n  - K2\n\n    K3`;
  assert.equal(write(`old\r\n\r\nMine\r\n\r\n### ${TITLE}\r\n\r\nK1\r\n`, 'new', { ledger: ledgerOf('old') }).detail, `new\n\n### ${TITLE}\r\n\r\nK1\n\nMine`, 'a CRLF note');
  for (const keepDropped of [true, false]) assert.equal(write(`old\n\n${part}`, 'new', { keepDropped, ledger: ledgerOf('old') }).detail, `new\n\n${part}`);
  const moved = `new\n\n\n${part}\n\n\n### Mine below\n\ntext`;
  assert.equal(write(`old\n\n${part}\n\n### Mine below\n\ntext`, moved, { ledger: ledgerOf('old') }).detail, moved);
  assert.equal(write(`old\n\n${part}\n\n### Mine below\n\ntext`, 'new', { ledger: ledgerOf('old') }).detail, `new\n\n${part}\n\n#### Mine below\n\ntext`);
  same(write(`old\n\n${part}`, 'new\n\n- K1').ledger, keys('new'), 'a kept line the app writes again stays the user\'s');
});

test('kept part: a title in any note language or level is the same part, and keeps its heading when the language changes', () => {
  const titles = NOTE_LANGUAGES.map(language => translate(language, 'note.kept_section_title'));
  assert.ok(new Set(titles).size > 1);
  for (const [from, to] of [[titles[0], titles[1]], [titles[1], titles[0]]]) for (const level of ['#', '##', '####']) {
    const { detail } = write(`K2\n\n${level} ${from}\n\nK1`, 'x', { title: to });
    assert.equal(detail, `x\n\n${level} ${from}\n\nK1\n\nK2`);
  }
});

test('kept part: a fenced block with "## " lines neither splits it nor loses text; a fenced title is no kept part', () => {
  const fence = '```md\n## not a heading\n\n## still inside\n```';
  assert.equal(keptOf(`### H\n\n${fence}\n\nafter the fence`, 'x'), `#### H\n\n${fence}\n\nafter the fence`);
  const second = write(write(fence, 'x').detail, 'y', { ledger: ledgerOf('x') }).detail;
  assert.equal(second, `y\n\n### ${TITLE}\n\n${fence}`);
  assert.equal(L.keptRange(`a\n\n\`\`\`md\n### ${TITLE}\n\nfenced\n\`\`\`\n\nb`), undefined);
});

test('kept part: a fence that was never closed, in the new text or the user\'s, does not swallow it', () => {
  assert.equal(write('Mine', 'new\n\n~~~~js\nx').detail, `new\n\n~~~~js\nx\n~~~~\n\n### ${TITLE}\n\nMine`);
  assert.equal(keptOf('```\nmine', 'new'), '```\nmine\n```');
  const open = `AI\n\n\`\`\`\nmine\n\n### ${TITLE}\n\nK1`;
  for (const keepDropped of [true, false]) assert.ok(write(open, 'new', { keepDropped }).detail.startsWith(`new\n\n### ${TITLE}\n\nK1`));
  assert.equal(L.detailWithoutKept(open), 'AI\n\n```\nmine');
});

test('detailWithoutKept and mapDetailMain: the rest and the open-items marker stay; a Detail without the part is returned as it is', () => {
  const marker = '<!-- aim-open-items ["a"] -->', part = `### ${TITLE}\n\nK1`;
  assert.equal(L.detailWithoutKept(`main\n\n${part}\n\n### Below\n\ntext\n\n${marker}`), `main\n\n### Below\n\ntext\n\n${marker}`);
  assert.equal(L.detailWithoutKept(`main\n\n${part}\n\n${marker}`), `main\n\n${marker}`);
  assert.equal(L.detailWithoutKept(part), '');
  for (const text of ['', '  main \n', `main\n\n\n${marker}`]) assert.equal(L.detailWithoutKept(text), text);
  assert.equal(L.mapDetailMain(`main\n\n${part}`, main => `${main}!`), `main!\n\n${part}`);
});

test('canonicalDetail on a Detail that holds user lines does not turn them into app lines (the chart write re-formats the whole Detail)', () => {
  const user = ['Mine  with   odd\tspacing   ', '  indented first line\nsecond line  ', '- a\n-   b', 'Para with a note.[^1]\n[^1]: ' + translate('en', 'note.external_source_0', 'https://example.test/a')];
  const old = `${user[0]}\n\n\n${user[1]}\n\n${user[2]}\n\n${user[3]}\n\nApp block`;
  const ledger = ledgerOf('App block');
  const reformatted = canonicalDetail(old, 'en');
  const after = write(old, reformatted, { ledger, keepDropped: false, beforeFormat: old });
  same(after.ledger, keys('App block'));
  assert.equal(after.detail, reformatted, 'nothing is added');
  assert.equal(reformatted.includes(user[3]), false, 'the format step moved the footnote definition away from its paragraph');
});

test('beforeFormat: a line the format step changed is not the app\'s, so a later planned run keeps it', () => {
  const after = write('Mine, raw', 'Mine, formatted\n\nChart', { keepDropped: false, beforeFormat: 'Mine, raw\n\nChart' });
  same(after.ledger, keys('Chart'));
  assert.equal(keptOf('Mine, formatted\n\nChart', 'x', { ledger: new Set(after.ledger) }), 'Mine, formatted');
});

test('ledger size: 100 lines cost 3 + 100 x 10 + 99 characters in the frontmatter', () => {
  const detail = Array.from({ length: 100 }, (_, i) => `Line number ${i} with some words in it.`).join('\n');
  assert.equal(L.formatDetailLedger(ledgerAfter('', undefined, detail)).length, 3 + 100 * 10 + 99);
});
