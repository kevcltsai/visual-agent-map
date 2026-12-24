// What a reader sees of a note's sources (Kevin, 2026-12-24): one line each, and a page sentence only for a number, a date or
// words quoted as they are.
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

test('the numbers in the text stay, also when one source is cited sentence after sentence: the next research reads them', () => {
  const body = '甲是對的[^1]。乙也是[^1]。根據[^1]的調查，丙也是[^1]。';
  assert.equal(quiet(note(body, A)), note(body, A));
});

test('a date counts in any way of writing it', () => {
  for (const words of ['新店於 7 月 22 日正式開幕。', 'The shop opened on July 22 this year.', 'Opened 22nd July in Taipei.', '開幕日：2026-07-22，地點台北。'])
    assert.equal(quoteLines(quiet(withQuotes(note('店面在 7 月 22 日開幕[^1]。', B), { [B]: [passage(words)] }))).length, 1, words);
  assert.equal(quoteLines(quiet(withQuotes(note('店面在 7 月 22 日開幕[^1]。', B), { [B]: [passage('The shop opened on July 21 this year.')] }))).length, 0);
});

test('what stands beside another citation, or beside none, is not said on this source', () => {
  for (const body of ['店租每坪 3,200 元是我估的。這條街很熱鬧[^1]。', '甲區 3,200 元[^2]，乙區很熱鬧[^1]。'])
    assert.equal(quoteLines(quiet(withQuotes(note(body, A, B), { [A]: [passage('停車費每月 3,200 元起。')] }))).length, 0, body);
});

test('a passage of this run is judged by the sentences it was compared with, not by a number that happens to be the same', () => {
  const shown = quotes.shownPassages([
    { url: B, shown: ['會員享 5% 折扣優惠活動。'], sentence: { text: '這家店有會員制。' } },
    { url: B, shown: ['租金比去年成長 5%。'], sentence: { text: '租金成長 5%。' } }
  ]);
  const compared = new Map([...shown.values()].flat().map(item => [item.shown, item.said]));
  const out = quietSources(quotes.setSourceQuotes(note('租金成長 5%[^1]。這家店有會員制[^1]。', B), shown, 'zh-TW'), 'zh-TW', { compared });
  assert.match(quoteLines(out).join('|'), /^ {4}原文：「租金比去年成長 5%。」[^|]*$/);
});

test('a run that only adds to a note leaves the lines it had, and tidies the new source', () => {
  const before = withQuotes(note('甲很常見[^1]。', A), { [A]: [passage('One old sentence of the page.'), passage('Another old sentence of it.')] });
  const added = before.replace('甲很常見[^1]。', '甲很常見[^1]。\n\n每坪 3,200 元[^2]。').replace('\n\n### 更新紀錄', `\n\n[^2]: [新](${B})\n\n### 更新紀錄`);
  const full = withQuotes(added, { [B]: [passage('本季成交量持平。'), passage('每坪 3,200 元整。')] });
  const out = quietSources(full, 'zh-TW', { untouched: before });
  assert.equal(quoteLines(out).length, 3);
  for (const line of quoteLines(before)) assert.ok(out.includes(line));
  assert.ok(out.includes('每坪 3,200 元整。') && !out.includes('本季成交量持平'));
});

test('a sentence too long to show whole is never cut inside a number or a word', () => {
  const shown = words => quotes.shownPassages([{ url: B, shown: [words] }]).get(B)[0].shown;
  assert.equal(shown(`${'字'.repeat(157)}3,200元左右的租金一直往上`), `${'字'.repeat(157)}…`);
  assert.match(shown('safe to refreeze it '.repeat(9)), /(?:safe|to|refreeze|it)…$/);
  assert.equal(shown('x'.repeat(200)), `${'x'.repeat(160)}…`);
});

test('one arrow back per source wherever a note is drawn: the level view and the hover card have no .markdown-rendered around it', () => {
  const css = file => require('node:fs').readFileSync(require('node:path').join(__dirname, '..', file), 'utf8');
  assert.match(css('styles.css'), /^a\.vam-link-scope\.footnote-backref ~ a\.footnote-backref \{ display: none; \}$/m);
  assert.match(css('experiences/sharing/viewer/viewer.css'), /^:is\(\.vam-sample-detail, \.vam-hover-markdown\) a\.footnote-backref ~ a\.footnote-backref \{ display: none; \}$/m);
});
