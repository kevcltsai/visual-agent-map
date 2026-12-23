// What a reader sees of a note's sources (Kevin, 2026-12-24): one line each, a page sentence only for a number, a year or words
// quoted as they are, and a source cited again and again in a paragraph numbered once.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { load } = require('./support.cjs');

const { quietSources } = load('core/quiet-sources.ts');
const quotes = load('core/source-quotes.ts');
const { hashText } = load('core/book-pipeline/text.ts');
const { webUrlKey } = load('core/web-sources.ts');

const A = 'https://logic.example.org/false-dilemma';
const B = 'https://rent.example.tw/2026-q2';
const note = (body, ...urls) => [...[body].flat(), '', '### 來源', '', ...urls.map((url, at) => `[^${at + 1}]: [來源 ${at + 1}](${url})`), '', '### 更新紀錄', '', '2026-12-24　新增'].join('\n');
const withQuotes = (text, pages, language = 'zh-TW') => quotes.setSourceQuotes(text, new Map(Object.entries(pages)), language);
const passage = words => ({ shown: words, find: words });
const quoteLines = text => text.split('\n').filter(line => line.includes('%%vam-q:'));
const quiet = (text, language = 'zh-TW') => {
  const out = quietSources(text, language);
  assert.equal(quietSources(out, language), out, 'again: nothing changes');
  return out;
};
/** A line an older version wrote under a source. */
const oldLine = (url, body, kind = '') => `    ${body} %%vam-q:${hashText(`${kind}${webUrlKey(url)}\n${body}`).slice(0, 8)}%%`;

test('an article-like note has one line per source: no page sentence, however many were compared', () => {
  const body = '假兩難是把許多可能說成只有兩種[^1]。它讓人看不到中間的做法。';
  const twelve = Array.from({ length: 12 }, (_, i) => passage(`As Dennett says, thinking number ${'abcdefghijkl'[i]} is a tool for the mind.`));
  const full = withQuotes(note(body, A), { [A]: twelve });
  assert.equal(quoteLines(full).length, 12);
  assert.equal(quiet(full), note(body, A));
});

test('a number keeps the one sentence that holds most of what the text says on that source', () => {
  const body = '大安區每坪 3,200 元，空置率 4.8%[^1]。';
  const out = quiet(withQuotes(note(body, B), { [B]: [passage('本季成交量持平。'), passage('空置率約 4.8%。'), passage('每坪 3,200 元，空置率約 4.8%。'), passage('每坪 9,999 元。')] }));
  assert.equal(quoteLines(out).length, 1);
  assert.match(quoteLines(out)[0], /原文：「每坪 3,200 元，空置率約 4\.8%。」 \[打開網頁\]\(/);
});

test('a sentence with other numbers, or a number that stands on another source, keeps nothing', () => {
  const none = quiet(withQuotes(note('大安區每坪 3,200 元[^1]。', B), { [B]: [passage('信義區每坪 9,999 元。')] }));
  assert.equal(quoteLines(none).length, 0);
  // 3,200 is said on the authority of B: A's sentence is not needed for it.
  const other = quiet(withQuotes(note('假兩難很常見[^1]。每坪 3,200 元[^2]。', A, B), { [A]: [passage('A page that happens to say 3,200 as well.')] }));
  assert.equal(quoteLines(other).length, 0);
});

test('a year counts, a count of what the sentence lists does not', () => {
  assert.equal(quoteLines(quiet(withQuotes(note('這個說法 1974 年首次出現[^1]。', A), { [A]: [passage('The term was coined in 1974 by a logician.')] }))).length, 1);
  assert.equal(quoteLines(quiet(withQuotes(note('假兩難有 2 種常見的樣子[^1]。', A), { [A]: [passage('There are 2 common forms of it.')] }))).length, 0);
});

test('words quoted as they are keep their sentence, before one with a year; a term in quotation marks does not', () => {
  const said = 'the two options are not exhaustive';
  const out = quiet(withQuotes(note(`1974 年的原話是「${said}」[^1]。`, A), { [A]: [passage('It was printed in 1974 for the first time.'), passage(`He wrote that ${said}, and left it there.`)] }));
  assert.equal(quoteLines(out).length, 1);
  assert.ok(quoteLines(out)[0].includes(said));
  assert.equal(quoteLines(quiet(withQuotes(note('這叫「假兩難」[^1]。', A), { [A]: [passage('這叫「假兩難」，是一種謬誤。')] }))).length, 0);
});

test('a table is read by its rows, also when the source stands in the line under it', () => {
  const rows = ['| 區 | 月租 |', '| --- | --- |', '| 大安 | 3,200 元 |', ''];
  for (const table of [[...rows, '資料來源：[^1]'], rows.slice(0, 2).concat('| 大安 | 3,200 元[^1] |')])
    assert.equal(quoteLines(quiet(withQuotes(note(table, B), { [B]: [passage('大安每坪 3,200 元。')] }))).length, 1, table.join('\n'));
});

test('one footnote with two pages has one sentence; a page listed twice is judged by both', () => {
  const two = `每坪 3,200 元，空置率 4.8%[^1]。\n\n### 來源\n\n[^1]: [A](${A}) 與 [B](${B})`;
  assert.equal(quoteLines(quiet(withQuotes(two, { [A]: [passage('空置率 4.8%。')], [B]: [passage('每坪 3,200 元，空置率 4.8%。')] }))).length, 1);
  const twice = note('假兩難很常見[^1]。每坪 3,200 元[^2]。', B, B);
  const out = quiet(withQuotes(twice, { [B]: [passage('每坪 3,200 元整。')] }));
  assert.equal(quoteLines(out).length, 1);
});

test('lines of older versions go: "not found", "the same page as"; a second line that is kept gets its way to the page', () => {
  const list = [
    '每坪 3,200 元[^1][^2]。', '', '### 來源', '',
    `[^1]: [來源](${B})`, oldLine(B, '原文：「本季成交量持平。」 [打開網頁](https://rent.example.tw/2026-q2#:~:text=x)'), oldLine(B, '原文：「每坪 3,200 元整。」'), '',
    `[^2]: [來源](${A})`, oldLine(A, '原文：沒有找到（網頁打不開，或不是一般網頁）'), '',
    `[^3]: [來源](${B})`, oldLine(B, '原文：和「來源」是同一個網頁，原句見該來源底下', 'same\n')
  ].join('\n');
  assert.equal(quoteLines(list).length, 4);
  const out = quiet(list);
  assert.equal(quoteLines(out).length, 1, out);
  assert.match(quoteLines(out)[0], /「每坪 3,200 元整。」 \[打開網頁\]\(https:\/\/rent\.example\.tw\/2026-q2#:~:text=/);
  assert.equal(quotes.splitSourceQuotes(out).quotes.size, 1, 'still the line of the program');
});

test('a line the user changed, and one they wrote, stay', () => {
  const full = withQuotes(note('假兩難很常見[^1]。', A), { [A]: [passage('False dilemmas are everywhere you look.')] });
  const edited = full.replace('everywhere', 'nowhere').replace(`(${A})\n`, `(${A})\n    我的筆記：第三章\n`);
  assert.equal(quiet(edited), edited);
});

test('an English note keeps its own words', () => {
  const out = quiet(withQuotes(note('Rents rose 3.5%[^1].', B), { [B]: [passage('Vacancy fell.'), passage('Rents rose 3.5% in 2026.')] }, 'en'), 'en');
  assert.match(quoteLines(out)[0], /Original: "Rents rose 3\.5% in 2026\." \[Open page\]/);
});

test('a passage too long to show whole is offered sentence by sentence, so the number is not cut off', () => {
  const long = `${'前面說了很多背景的一句話，和數字沒有關係，只是為了讓這一段變長。'.repeat(6)}大安區每坪 3,200 元。`;
  const shown = quotes.shownPassages([{ url: B, shown: [long] }]);
  const out = quiet(quotes.setSourceQuotes(note('大安區每坪 3,200 元[^1]。', B), shown, 'zh-TW'));
  assert.match(quoteLines(out)[0], /原文：「大安區每坪 3,200 元。」/);
});

test('a source cited again and again in one paragraph is numbered once, after the last sentence', () => {
  for (const [before, after] of [
    ['甲是對的[^1]。乙也是[^1]。丙也是[^1]。', '甲是對的。乙也是。丙也是[^1]。'],
    ['甲是對的。[^1]乙也是。[^1]', '甲是對的。乙也是。[^1]'],
    ['甲[^1]，乙[^1]。', '甲，乙[^1]。'],
    ['- 甲[^1][^2]。乙[^2][^1]。', '- 甲。乙[^2][^1]。'],
    ['A holds.[^1] B holds.[^1]', 'A holds. B holds.[^1]']
  ])
    assert.equal(quiet(note(before, A, B)), note(after, A, B), before);
});

test('the number stays where another source, a sentence without one or a mark stands between, in other lines, tables and code', () => {
  for (const kept of [
    '甲[^1]。乙[^2]。丙[^1]。',
    '甲[^1]。這是推論。丙[^1]。',
    '甲[^1]。乙[^1][^2]。',
    '甲[^1]（這個來源沒讀到）。乙[^1]。',
    '- 甲[^1]。\n- 乙[^1]。',
    '甲[^1]。\n\n乙[^1]。',
    '| 甲[^1] | 乙[^1] |',
    '`甲[^1]`，乙[^1]。',
    '```\n甲[^1]。乙[^1]。\n```'
  ])
    assert.equal(quiet(note(kept, A, B)), note(kept, A, B), kept);
});

test('a number keeps its sentence when its citation now stands at the end of the paragraph', () => {
  const out = quiet(withQuotes(note('大安區每坪 3,200 元[^1]。店面多在一樓[^1]。', B), { [B]: [passage('每坪 3,200 元整。')] }));
  assert.ok(out.startsWith('大安區每坪 3,200 元。店面多在一樓[^1]。'));
  assert.equal(quoteLines(out).length, 1);
});
