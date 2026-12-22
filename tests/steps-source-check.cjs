// A sentence with a source is held against the passage copied from the page (core/source-check.ts), found where it was written down (core/figure-records.ts).
const assert = require('node:assert/strict');
const { test } = require('node:test');
const { load } = require('./support.cjs');
const { figureProof, pageOfText } = load('core/figure-records.ts');
const check = load('core/source-check.ts');
const step = load('core/steps/research-proof/step.ts');
const quotes = load('core/source-quotes.ts');
const { unsourcedCount } = load('core/research-unsourced.ts');
const { allMatched } = load('core/card-trust.ts');
const { noteCitations } = load('core/steps/research-proof/citations.ts');
const plain = value => JSON.parse(JSON.stringify(value));
const recordText = (page, given) => figureProof(pageOfText(page), given)?.text;
const URL_A = 'https://tea.example/outlook';
const PAGE = [
  'Menu', 'Tea Outlook for March 2031: Kenya leads', 'World tea output is seen at 6.4 million tonnes in market year 2031/32, the agency said.',
  'World tea use is forecast to rise by 3.7% to a record 6.1 million tonnes.',
  'In 2031 the Mombasa auction sold 41,000 tonnes and the Colombo auction 38,500 tonnes; in 2030 Mombasa sold 40,200 tonnes.',
  'Top 10 Tea Growers (2030/2031 Forecast)', '(Data in 1,000s of 50kg bags)', 'Rank', 'Country', 'Output', '1', 'Kenya', '9,900', '2', 'Peru', '3,100',
  'Top 10 Tea Drinkers (2031/2032 Forecast)', '(Data in 1,000s of 60kg bags)', 'Rank', 'Country', 'Use', '1', 'European Union', '52,410', '2', 'Peru', '4,120',
  'Monthly brands', 'Rank', 'Brand', 'Sold', 'Share (%)', 'Sold Jan-Mar', '1', 'Leafy', '2,697', '54.6', '28,176', '2', 'Steep', '1,087', '22.0', '13,195', 'Total', '4,937', '100', '49,128',
  'Exports, 2031/32 Outlook', 'Country', '2029/30', '2030/31', '2031/32', 'Kenya', '610', '605', '633', 'Peru', '88', '90', '-'
].join('\n');
const record = given => ({ url: URL_A, pageTitle: 'Tea Outlook for March 2031: Kenya leads', value: '', subject: '', words: '', table: '', column: '', when: '', ...given });
const DRINK = 'Top 10 Tea Drinkers (2031/2032 Forecast)';
const row = given => recordText(PAGE, record({ table: DRINK, column: 'Use', subject: 'Peru', value: '4,120', when: '2031/2032', ...given }));

test('a table number is found under the title, column and row it was written down with, and not under another', () => {
  const text = row({});
  assert.ok(text.includes('2031/2032') && text.includes('60kg') && text.includes('Peru: 4,120 thousand'), text);
  for (const wrong of [
    { value: '4,210' }, { subject: 'European Union' }, { subject: 'Kenya' }, { table: 'Top 10 Tea Growers (2030/2031 Forecast)', column: 'Output' },
    { table: 'Top 10 Tea Drinkers (2030/2031 Forecast)' }, { column: 'Output' }, { value: '3,100' }, { subject: '' }
  ])
    assert.equal(row(wrong), undefined, JSON.stringify(wrong));
});

test('the year written with the number wins; else the page words handed in for it count when the page has them, and are kept to be shown', () => {
  const proof = given => plain(figureProof(pageOfText(PAGE), record(given)));
  assert.deepEqual(proof({ table: DRINK, column: 'Use', subject: 'Peru', value: '4,120', when: 'March 2031' }).years, ['2031', '2032']);
  const kenya = given => proof({ table: 'Exports, 2031/32 Outlook', subject: 'Kenya', column: '2029/30', value: '610', ...given });
  assert.deepEqual(kenya({}).years, ['2029', '2030']);
  assert.equal(kenya({}).yearFrom, undefined);
  const use = given => proof({ subject: 'World tea use', value: '6.1', words: 'World tea use is forecast to rise by 3.7% to a record 6.1 million tonnes', ...given });
  assert.deepEqual([use({}).years, use({}).yearFrom], [[], undefined]);
  assert.deepEqual([use({ when: 'Tea Outlook for March 2031' }).years, use({ when: 'Tea Outlook for March 2031' }).yearFrom], [['2031'], 'Tea Outlook for March 2031']);
  // Not on the page: not lent.
  assert.deepEqual(use({ when: 'Tea Outlook for 2030' }).years, []);
});

// ---- A note's sentences against their page ---------------------------------------------------------------------------------------
const URL_B = 'https://rail.example/yearly_(2031)';
const RAIL = ['Northern rail', 'Oslo handled 31.2 million trips.', 'All figures are for 2031.', 'Three stations closed.', 'Fares rose because fuel became dearer.'].join('\n');
const sources = [
  { id: 'S1', url: URL_A, status: 'read', text: PAGE, page: PAGE },
  { id: 'S2', url: URL_B, status: 'read', text: RAIL, page: RAIL },
  { id: 'S3', url: 'https://dead.example/', status: 'unreadable', text: '', page: '' }
];
const listed = (detail, workedOut) => {
  const parts = ['摘要 4,120。', detail];
  return check.citedSentences(parts, noteCitations({ parts, notes: parts, lookup: parts, documents: [] }), sources, workedOut);
};
const A = `[a](${URL_A})`;
const B = `[b](${URL_B})`;

test('only what cites a page the program has is asked: no inference, worked-out number, limit, advice, heading or unread source', () => {
  const list = listed([
    '# 茶 2031', `秘魯用掉 4,120 千袋。${A}`, '每人約兩袋（推論）。', `平均是 12 袋（推算）。${A}`, '沒有查到挪威的資料。', '先看運費再決定。', `[c](https://dead.example/) 說有 9 站。`,
    `平均每站 3 百萬人次。${B}`, `2031/32 預測（千袋）：歐盟 52,410；秘魯 4,120 ${A}。`, '', '| 國家 | 消費量（千袋） |', '|---|---|', '| 秘魯 | 4,120 |', `資料來源：${A}`, '', '| 站 | 人次 |', '|---|---|', `| 奧斯陸 | 3,120 萬 ${B} |`, '| 卑爾根 | 970 萬 |'
  ].join('\n'), ['平均每站 3 百萬人次']);
  assert.deepEqual(plain(list.map(item => [item.text, item.sources.join()])), [
    ['秘魯用掉 4,120 千袋。', 'S1'],
    ['2031/32 預測（千袋）：歐盟 52,410；', 'S1'],
    ['2031/32 預測（千袋）：秘魯 4,120。', 'S1'],
    ['國家: 秘魯; 消費量（千袋）: 4,120', 'S1'],
    ['站: 奧斯陸; 人次: 3,120 萬', 'S2']
  ]);
});

const peru = record({ table: DRINK, column: 'Use', subject: 'Peru', value: '4,120', when: '' });
const oslo = { ...record({ subject: 'Oslo', value: '31.2', words: 'Oslo handled 31.2 million trips', when: 'All figures are for 2031' }), url: URL_B };
const passages = check.copiedPassages([peru, oslo, record({ table: DRINK, subject: 'Peru', value: '9' })], [{ url: URL_B, quote: 'Fares rose because fuel became dearer.' }, { url: URL_B, quote: 'Not there at all.' }], sources);
const same = (proofs, year = '') => ({ id: 'F1', verdict: 'same', proofs: proofs.map(item => (Array.isArray(item) ? { source: item[0], quote: item[1] } : { source: item, quote: '' })), year });
const backed = (sentence, answer) => check.backedBy(listed(sentence)[0], answer, passages, sources);

test('a copied passage that is not on its page is dropped', () => {
  assert.deepEqual(plain(passages.map(({ id, source }) => [id, source])), [['R1', 'S1'], ['R2', 'S2'], ['R3', 'S2']]);
});

test('number, unit and year of the sentence are held against the passage; units may be converted, tables count', () => {
  const right = sentence => !!backed(`${sentence} ${A}`, same(['R1']));
  for (const good of ['2031/32 年度秘魯的消費量是 4,120 千袋。', '秘魯用掉 412 萬袋（每袋 60 公斤）。', '秘魯用掉約 4.1 百萬袋。'])
    assert.equal(right(good), true, good);
  for (const bad of ['秘魯用掉 4,210 千袋。', '秘魯用掉 4,120 萬袋。', '2030/31 年度秘魯用掉 4,120 千袋。', '秘魯用掉 4,120 千袋，成長 3%。', '2031 年 5 月秘魯用掉 4,120 千袋。'])
    assert.equal(right(bad), false, bad);
  // The row copied by the proofreader itself, with the lines that give the unit and the year.
  const row = [['S1', 'Peru\n4,120'], ['S1', DRINK], ['S1', '(Data in 1,000s of 60kg bags)']];
  assert.ok(backed(`2031/32 年度秘魯的消費量是 412 萬袋。${A}`, same(row)));
  assert.equal(backed(`2031/32 年度秘魯的消費量是 412 萬袋。${A}`, same([['S1', 'Peru\n4,121']])), undefined);
});

test('an answer that is not "same", has no passage, or rests on another source than the sentence cites confirms nothing', () => {
  const note = `秘魯用掉 4,120 千袋。${A}`;
  assert.equal(backed(note, undefined), undefined);
  assert.equal(backed(note, { ...same(['R1']), verdict: 'different' }), undefined);
  assert.equal(backed(note, same([])), undefined);
  assert.equal(backed(`車票漲價是因為燃料變貴。${A}`, same(['R3'])), undefined);
  assert.ok(backed(`車票漲價是因為燃料變貴。${B}`, same(['R3'])));
  assert.ok(backed(`有 3 個車站關閉。${B}`, same([['S2', 'Three stations closed.']])));
});

test('a year from elsewhere on the page is taken only as copied from there, and said; a page without a year is said too', () => {
  const note = `2031 年奧斯陸有 3,120 萬人次。${B}`;
  assert.equal(backed(note, same(['R2'])).yearFrom, 'All figures are for 2031');
  const own = [['S2', 'Oslo handled 31.2 million trips.']];
  assert.equal(backed(note, same(own)), undefined, 'the page has a year nobody pointed at');
  assert.equal(backed(note, same(own, 'All figures are for 2031.')).yearFrom, 'All figures are for 2031.');
  assert.equal(backed(note, same(own, 'All figures are for 2030.')), undefined);
  assert.equal(backed(`2030 年奧斯陸有 3,120 萬人次。${B}`, same(own, 'All figures are for 2031.')), undefined);
  const page = 'Oslo handled 31.2 million trips.\n© 2034 Northern rail';
  const only = [{ id: 'S2', url: URL_B, status: 'read', text: page, page }];
  assert.equal(check.backedBy(listed(note)[0], same(own), [], only).undated, true);
});

test('the source beside a sentence opens the page at the passage; where the year comes from is said after it', () => {
  const detail = `2031 年奧斯陸有 3,120 萬人次。${B}\n\n| 國家 | 消費量（千袋） |\n|---|---|\n| 秘魯 | 4,120 ${A} |`;
  const list = listed(detail);
  const found = [check.backedBy(list[0], same(['R2']), passages, sources), check.backedBy(list[1], same(['R1']), passages, sources)];
  const out = check.linkPassages(detail, found, 'zh-TW').split('\n');
  assert.equal(out[0], '2031 年奧斯陸有 3,120 萬人次。[b](https://rail.example/yearly_%282031%29#:~:text=Oslo%20handled%2031.2%20million%20trips&text=All%20figures%20are%20for%202031)（年份寫在同一頁：「All figures are for 2031」）');
  assert.equal(out[4], `| 秘魯 | 4,120 [a](${URL_A}#:~:text=Peru,4%2C120) |`);
  assert.equal(quotes.withoutFragments(out[4]), detail.split('\n')[4]);
  const undated = check.linkPassages(detail, [{ ...found[0], yearFrom: undefined, undated: true }], 'zh-TW');
  assert.ok(undated.split('\n')[0].endsWith('（來源沒寫年份）'));
});

test('under a footnote every compared passage is shown with its own way to the page', () => {
  const detail = `秘魯用掉 4,120 千袋。[^1]\n\n[^1]: [Tea](${URL_A})`;
  const found = check.backedBy(listed(detail)[0], same(['R1']), passages, sources);
  const out = quotes.setSourceQuotes(detail, quotes.shownPassages([found]), 'zh-TW');
  assert.match(out, /原文：「Top 10 Tea Drinkers \(2031\/2032 Forecast\) → Use → Peru: 4,120」 \[打開網頁\]\(https:\/\/tea\.example\/outlook#:~:text=Peru,4%2C120\)/);
  assert.equal(quotes.withoutSourceQuotes(out).trim(), detail);
});

test('a unit in the table title is every column\'s that names no other', () => {
  const page = 'Tea drinkers aged 65 and over (%, 2030/31 season)\nCountry\nShare\nChange (points)\nPeru\n61.4\n-2.0\nKenya\n70.1\n1.3';
  const cell = given => recordText(page, record({ table: 'Tea drinkers aged 65 and over (%, 2030/31 season)', subject: 'Peru', ...given }));
  assert.ok(cell({ column: 'Share', value: '61.4' }).includes('61.4%'));
  assert.ok(!cell({ column: 'Change (points)', value: '-2.0' }).includes('2.0%'));
});

test('of a page only what the sentences need is sent: nothing, the lines around a number nobody copied, or a short page whole for a sentence without a number', () => {
  const parts = ['', `秘魯用掉 4,120 千袋。${A}\n\n奧斯陸有 9 條路線。${B}`];
  const citations = noteCitations({ parts, notes: parts, lookup: parts, documents: [] });
  const request = { parts, sources, citations, cited: listed(parts[1]), passages, language: 'zh-TW', model: 'm', reasoning: 'low' };
  const prompt = step.noteFactsProofStep.render(request);
  assert.ok(prompt.includes('"status":"copied","text":""') && !prompt.includes('Colombo') && prompt.includes('Peru: 4,120 thousand') && !/\{\{\w+\}\}/.test(prompt));
  assert.ok(prompt.includes('Return only JSON') || prompt.includes('只回傳 JSON'));
  assert.ok(step.noteFactsProofStep.render({ ...request, model: 'claude:sonnet' }).includes('StructuredOutput'));
  const shares = (note, from = sources, copied = passages) => plain(check.pageShares(from, listed(note), copied));
  const [part] = shares(`2030 年蒙巴薩賣出 40,200 噸。${A}`);
  assert.equal(part.status, 'part');
  assert.ok(part.text.includes('in 2030 Mombasa sold 40,200 tonnes') && !part.text.includes('Exports'), part.text);
  assert.deepEqual(shares(`車票漲價。${B}`)[1], { status: 'read', text: RAIL });
  const text = `${RAIL}\n${'x'.repeat(check.WHOLE_PAGES_MAX)}`;
  const long = [sources[0], { ...sources[1], text, page: text }];
  assert.equal(shares(`車票漲價。${B}`, long)[1].status, 'copied');
  assert.equal(shares(`車票漲價。${B}`, long, [])[1].status, 'read', 'nothing was copied: the page is all there is');
});

test('of a compared note only the sentences not confirmed count; they are never "no source", and keep the card from the top level', () => {
  const detail = `秘魯用掉 4,120 千袋。${A}\n\n奧斯陸有 9 條路線。${B}`;
  const cited = listed(detail);
  const parts = ['', detail];
  const raw = { checks: [{ id: 'C1', kind: 'fact', quote: '也許會漲。', verdict: 'unverifiable', sources: [] }], prior: [] };
  const base = step.reviewNoteProof(raw, parts, sources, noteCitations({ parts, notes: parts, lookup: parts, documents: [] }));
  const proof = step.compareCited(base, cited, [same(['R1'])], passages, sources);
  assert.deepEqual([proof.compared.backed.length, proof.unverified], [1, 1]);
  const outcome = { fixed: 0, unverified: 4, unreadable: 0, unchanged: 0, noSources: false, compared: 9, uncovered: 0, claimsChecked: 3 };
  assert.equal(unsourcedCount(outcome), undefined);
  assert.equal(unsourcedCount({ ...outcome, uncovered: 3 }), 3);
  assert.equal(allMatched({ ...outcome, open: ['x'] }), false);
  assert.equal(allMatched({ ...outcome, unverified: 0 }), true);
});
