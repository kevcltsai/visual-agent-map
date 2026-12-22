// The numbers the look-up writes down while it reads a page: they back a sentence only when the page has number, subject and year together (core/figure-records.ts).
const assert = require('node:assert/strict');
const { test } = require('node:test');
const { load } = require('./support.cjs');
const { figureProof, pageOfText, gapPassage } = load('core/figure-records.ts');
const recordText = (page, given) => figureProof(pageOfText(page), given)?.text;
const step = load('core/steps/research-proof/step.ts');
const lookup = load('core/steps/research-lookup/step.ts');
const { noteCitations } = load('core/steps/research-proof/citations.ts');
const plain = value => JSON.parse(JSON.stringify(value));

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

test('a table number counts with the title, column and row it was written down with, and not with another', () => {
  const text = row({});
  assert.ok(text.includes('2031/32') && text.includes('60kg') && text.includes('Peru: 4,120'), text);
  for (const wrong of [
    { value: '4,210' }, { subject: 'European Union' }, { subject: 'Kenya' }, { table: 'Top 10 Tea Growers (2030/2031 Forecast)', column: 'Output' },
    { table: 'Top 10 Tea Drinkers (2030/2031 Forecast)' }, { column: 'Output' }, { value: '3,100' }, { subject: '' }
  ])
    assert.equal(row(wrong), undefined, JSON.stringify(wrong));
  // The year is the page's, not what was written down for it.
  assert.ok(!row({ when: '2030/2031' }).includes('2030'));
});

test('a table with several columns takes the named one; a column of a year takes that year, not the title\'s', () => {
  const brand = given => recordText(PAGE, record({ table: 'Monthly brands', subject: 'Leafy', column: 'Sold Jan-Mar', value: '28,176', when: 'March 2031', ...given }));
  // The headline's year is lent to the table, never its month; a month's headline says nothing of a column that names no months.
  assert.ok(brand({}).includes('2031') && !brand({}).includes('3月'));
  assert.ok(!brand({ column: 'Sold', value: '2,697' }).includes('2031'));
  assert.ok(recordText(PAGE, record({ table: 'Monthly brands', subject: 'Total', column: 'Sold Jan-Mar', value: '49,128' })));
  for (const wrong of [{ column: 'Sold' }, { column: '' }, { value: '13,195' }, { column: 'Share (%)' }]) assert.equal(brand(wrong), undefined, JSON.stringify(wrong));
  const year = given => recordText(PAGE, record({ table: 'Exports, 2031/32 Outlook', subject: 'Kenya', column: '2029/30', value: '610', ...given }));
  assert.ok(year({}).includes('2029/30') && !year({}).includes('2031'));
  assert.equal(year({ column: '2031/32' }), undefined);
});

test('a passage must run from its subject to the number; its year counts only when it stands in it', () => {
  const said = given => recordText(PAGE, record({ subject: 'World tea use', value: '6.1', words: 'World tea use is forecast to rise by 3.7% to a record 6.1 million tonnes', ...given }));
  assert.ok(said({}) && !said({ when: 'in market year 2031/32' }).includes('2031'));
  assert.ok(!said({ when: 'March 2031' }).includes('2031'));
  assert.equal(said({ subject: 'World tea output' }), undefined);
  assert.equal(said({ value: '6.4' }), undefined);
  assert.equal(said({ words: 'World tea use rose to 6.1 million tonnes' }), undefined);
  const sold = recordText(PAGE, record({ subject: 'Colombo', value: '38,500', words: 'the Colombo auction 38,500 tonnes', when: 'in 2030' }));
  assert.equal(sold, 'the Colombo auction 38,500 tonnes');
  assert.equal(recordText(PAGE, record({ subject: 'Mombasa', value: '1,000', words: 'the Mombasa auction sold 41,000 tonnes' })), undefined);
});

const sources = [{ id: 'S1', url: URL_A, status: 'read', text: PAGE, page: PAGE }];
const answer = (id, from, verdict = 'ok', terms = []) => ({ id, verdict, proofs: from.map(source => ({ source, quote: '' })), terms });
const review = (note, records, reply) => {
  const parts = ['', note];
  const facts = step.noteFacts(parts);
  return plain(step.reviewNoteProof({ checks: [], prior: [], answers: facts.map(({ id }) => reply(id)) }, parts, sources, noteCitations({ parts, notes: parts, lookup: parts, documents: [] }), facts, records));
};

test('the proofread backs a sentence with a record; its year, unit and number are still compared', () => {
  const records = step.proofRecords([record({ table: DRINK, column: 'Use', subject: 'Peru', value: '4,120', when: '2031/2032' }), record({ table: DRINK, subject: 'Peru', value: '9' }), { ...record({ subject: 'x', value: '1', words: 'x 1' }), url: 'https://other.example' }], sources);
  assert.deepEqual(plain(records.map(({ id, source }) => [id, source])), [['R1', 'S1']]);
  const right = note => review(`${note} [a](${URL_A})`, records, id => answer(id, ['R1'])).rightQuotes.length;
  assert.equal(right('2031/32 年度秘魯的消費量是 4,120 千袋。'), 1);
  assert.equal(right('秘魯的消費量是 4,120 千袋（每袋 60 公斤）。'), 1);
  assert.equal(right('2030/31 年度秘魯的消費量是 4,120 千袋。'), 0);
  assert.equal(right('秘魯的消費量是 412 萬袋。'), 1);
  // The unit is left out: thousands or single bags?
  assert.equal(right('秘魯 4,120。'), 0);
  assert.equal(right('每年消費量（千袋）：秘魯 4,120。'), 1);
  assert.equal(right('秘魯每人每年喝掉 60 公斤。'), 0);
  assert.equal(right('秘魯的消費量年年增加。'), 0);
  assert.equal(right('2031/32 年度，4,120 千袋是秘魯的消費量。'), 1);
  assert.equal(right('秘魯的消費量是 4,120 袋。'), 0);
  assert.equal(right('秘魯的消費量是 4,120 萬袋。'), 0);
  assert.equal(right('秘魯的消費量是 4,210 千袋。'), 0);
  assert.deepEqual(review(`秘魯的消費量是 4,120 千袋。 [a](${URL_A})`, records, id => answer(id, ['R2'])).rightQuotes, []);
});

const AUCTION = 'Mombasa sold 41,000 tonnes in 2031';
const YEARS = ['Leaf report, December 2031', 'In December 2031 the port shipped 5,300 tonnes.', AUCTION + '.', 'Mombasa sold 40,200 tonnes in 2030.', 'Trade was 6 million tonnes in 2031, an estimated 7 million in 2032.', '2031年總部賣出 880 噸，北部賣出 310 噸。', 'Colombo sold 38,500 tonnes.',
  '2031年12月銷售排行', 'Rank', '品牌', '銷售量 (輛)', '1~12月累計銷量 (輛)', '1', '綠葉', '2,697', '28,176', '2', '白茶', '1,087', '13,195'].join('\n');
test('year, month and subject are the number\'s own: none is borrowed from another record, the headline or a passage with two years', () => {
  const at = [{ id: 'S1', url: URL_A, status: 'read', text: YEARS, page: YEARS }];
  const text = (subject, value, words) => record({ pageTitle: 'Leaf report, December 2031', subject, value, words, when: '2031' });
  const cell = (subject, column, value) => record({ subject, column, value, table: '2031年12月銷售排行', when: '2031年12月' });
  const right = (note, ...given) => {
    const parts = ['', `${note} [a](${URL_A})`];
    const facts = step.noteFacts(parts);
    const records = step.proofRecords(given, at);
    assert.equal(records.length, given.length);
    return step.reviewNoteProof({ checks: [], prior: [], answers: facts.map(({ id }) => answer(id, records.map(item => item.id))) }, parts, at, noteCitations({ parts, notes: parts, lookup: parts, documents: [] }), facts, records).rightQuotes.length;
  };
  const [m31, m30] = [text('Mombasa', '41,000', AUCTION), text('Mombasa', '40,200', 'Mombasa sold 40,200 tonnes in 2030')];
  assert.equal(right('Mombasa sold 41,000 tonnes in 2031.', m31), 1);
  assert.equal(right('蒙巴薩 2031 年賣出 41,000 噸，2030 年賣出 40,200 噸。', m31, m30), 1);
  assert.equal(right('蒙巴薩 2030 年賣出 41,000 噸，2031 年賣出 40,200 噸。', m31, m30), 0);
  assert.equal(right('可倫坡 2031 年賣出 38,500 噸。', text('Colombo', '38,500', 'Colombo sold 38,500 tonnes')), 0);
  assert.equal(right('可倫坡 2031 年賣出 38,500 噸。', text('Colombo', '38,500', 'Colombo sold 38,500 tonnes'), m31), 0);
  assert.equal(right('貿易量在 2032 年是 600 萬噸。', text('Trade', '6', 'Trade was 6 million tonnes in 2031, an estimated 7 million in 2032')), 0);
  // December's number is not the year's; what the column adds up is.
  assert.equal(right('2031 年綠葉賣出 2,697 輛。', cell('綠葉', '銷售量 (輛)', '2,697')), 0);
  assert.equal(right('2031 年 12 月綠葉賣出 2,697 輛。', cell('綠葉', '銷售量 (輛)', '2,697')), 1);
  assert.equal(right('2031 年綠葉累計賣出 28,176 輛。', cell('綠葉', '1~12月累計銷量 (輛)', '28,176')), 1);
  assert.equal(right('2031 年 12 月綠葉賣出 28,176 輛。', cell('綠葉', '1~12月累計銷量 (輛)', '28,176')), 0);
  // Another subject in the same language.
  assert.equal(right('2031 年白茶累計賣出 28,176 輛。', cell('綠葉', '1~12月累計銷量 (輛)', '28,176')), 0);
});

test('a page nobody could read may have what was not found, and a claim inside a gap is none', () => {
  const open = (note, more) => {
    const parts = ['', note];
    const at = [...sources, ...more];
    const facts = step.noteFacts(parts);
    return step.reviewNoteProof({ checks: [], prior: [], answers: facts.map(({ id }) => answer(id, [], 'gap', ['Chile use', 'Chilean demand'])) }, parts, at, noteCitations({ parts, notes: parts, lookup: parts, documents: [] }), facts, []).rightQuotes.length;
  };
  const other = given => [{ id: 'S2', url: 'https://other.example/x', text: '', ...given }];
  assert.equal(open('沒有查到智利消費量的資料。', []), 1);
  assert.equal(open('沒有查到智利消費量的資料。', other({ status: 'unreadable' })), 0);
  assert.equal(open('沒有查到智利消費量的資料。', other({ status: 'cut', page: 'Chile use is 900 tonnes.' })), 0);
  assert.equal(open('沒有查到智利消費量已跌破 5,000 噸的資料。', []), 0);
  assert.equal(open('沒有查到智利超越秘魯的資料。', []), 0);
});

test('what was not found is looked for on every page read; a page that has the words keeps the sentence open', () => {
  assert.equal(gapPassage([PAGE], ['Chile use', 'Chilean demand']), undefined);
  assert.ok(gapPassage([PAGE], ['Colombo auction', 'Chile use']).includes('38,500'));
  for (const terms of [[], ['Chile'], ['智利 消費', '智利 需求']]) assert.equal(gapPassage([PAGE], terms), 'unsearched');
  const note = '沒有查到可倫坡拍賣量的資料。';
  assert.equal(review(note, [], id => answer(id, [], 'gap', ['Chile use', 'Chilean demand'])).rightQuotes.length, 1);
  assert.equal(review(note, [], id => answer(id, [], 'gap', ['Colombo auction', 'Colombo sold'])).rightQuotes.length, 0);
  assert.equal(review(note, [], id => answer(id, [], 'gap')).rightQuotes.length, 0);
});

test('the look-up hands on the records of the pages it opened only', () => {
  const figure = { value: '4,120', subject: 'Peru', words: '', table: DRINK, column: 'Use', when: '2031/2032' };
  const fact = (url, figures) => ({ fact: 'f', value: 'v', date: '', url, title: 'T', opened: true, quote: '', figures });
  const reply = lookup.parseLookupReply(JSON.stringify({ facts: [fact(URL_A, [figure]), fact('https://shut.example/x', [figure]), { ...fact(URL_A), figures: 'no' }], media: [], notFound: [] }));
  const got = plain(lookup.lookupRecords(reply, [{ method: 'item/completed', params: { item: { type: 'webSearch', action: { type: 'openPage', url: URL_A } } } }]));
  assert.deepEqual(got, [{ ...figure, url: URL_A, pageTitle: 'T' }]);
});

test('the second look takes a table number too, when the page it opened has it where it was written down', () => {
  const { settleUnread } = load('core/unread-recheck.ts');
  const text = '2031/32 年度秘魯的消費量是 4,120 千袋。';
  const claim = { text, url: '', basis: 'source', from: [], sentence: true };
  const settled = value => settleUnread([claim], [claim], { facts: [{ url: URL_A, fact: text, value: '4,120', quote: '', records: [record({ table: DRINK, column: 'Use', subject: 'Peru', value, when: '2031/2032' })] }], notFound: [] }, () => PAGE).confirmed.length;
  assert.equal(settled('4,120'), 1);
  assert.equal(settled('3,100'), 0);
});

test('what a page tool and a page parser do to words: quotes, bold marks, a colon, a sentence broken over lines', () => {
  assert.ok(row({ table: `**${DRINK}:**`, column: 'Use:' }));
  const broken = ['Prices rose.', 'Trade reached a record of', '173.9 million bags', 'in 2031, the board’s report says.', 'Else.'].join('\n');
  const passage = given => recordText(broken, record({ subject: 'Trade', value: '173.9', ...given }));
  assert.ok(passage({ words: "Trade reached a record of 173.9 million bags in 2031, the board's report" }).includes('2031'));
  assert.equal(passage({ words: 'Trade reached a record of 173.9 million bags in 2032' }), undefined);
});

test('a gap is looked for in table rows too, with the title above them; a longer named gap is still only a gap', () => {
  assert.ok(gapPassage([PAGE], ['Peru drinkers', 'Peruvian demand']).includes('4,120'));
  assert.equal(gapPassage([PAGE], ['Chile drinkers', 'Chilean demand']), undefined);
  const gap = (note, terms = ['Chile use', 'Chilean demand']) => review(note, [], id => answer(id, [], 'gap', terms)).rightQuotes.length;
  assert.equal(gap('沒有查到台北市中山區與大安區 2025 年一樓店面租金的資料。'), 1);
  assert.equal(gap('No data on the Chilean use of tea was found.'), 1);
  assert.equal(gap('沒有查到智利在 2031 年的消費量居冠的資料。'), 0);
  assert.equal(gap('秘魯居冠，沒有查到智利消費量的資料。'), 0);
});
