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

const RAIL = ['Northern rail in 2031', 'Oslo handled 31.2 million trips in 2031.', 'Bergen handled 9.7 million trips in 2031.', 'Trips rose from 410 million in 2030 to 455 million in 2031.', 'Tickets brought in 5.7 billion euros in 2031.', 'Staff numbered 23,400 in March 2031.', 'Staff numbered 24,100 in June 2031.', '東港站每月租金 1,522 元，高於西港站的 1,427 元。', '2031年茶葉出口量為6,420公噸。', '2031年茶葉進口量為31,500公噸。', '2031年總產量為13,800公噸。', '2031年產量為8,950公噸，減少4.6%。', 'A year on, use was 700 tonnes of 60 kg bags.',
  'Stations 2031', 'Rank', 'Station', 'Trips', 'Change (%)', '1', 'Oslo S', '31,200', '4.2', '2', 'Bergen', '9,700', '-1.8',
  '2031年茶行', '排名', '品牌', '銷售量 (包)', '市佔率(%)', '上月比(%)', '1', '綠葉', '2,697', '54.63', '128.86'].join('\n');
test('each number keeps its own subject, column, month and direction; what the page does not say of it is not backed', () => {
  const { backs } = load('core/figure-backing.ts');
  const page = pageOfText(RAIL);
  const text = (subject, value, words) => record({ pageTitle: 'Northern rail in 2031', subject, value, words });
  const cell = (table, subject, column, value) => record({ pageTitle: 'Northern rail in 2031', table, subject, column, value });
  const ok = (sentence, ...given) => {
    const proofs = given.map(item => (typeof item === 'string' ? undefined : figureProof(page, item)));
    given.forEach((item, at) => assert.ok(proofs[at] || typeof item === 'string', JSON.stringify(item)));
    return backs(sentence, given.filter(item => typeof item === 'string'), proofs.filter(Boolean));
  };
  const [oslo, bergen] = [text('Oslo', '31.2', RAIL.split('\n')[1].slice(0, -1)), text('Bergen', '9.7', RAIL.split('\n')[2].slice(0, -1))];
  const [trips, moved] = [cell('Stations 2031', 'Bergen', 'Trips', '9,700'), cell('Stations 2031', 'Oslo S', 'Change (%)', '4.2')];
  const [march, june] = [text('Staff', '23,400', 'Staff numbered 23,400 in March 2031'), text('Staff', '24,100', 'Staff numbered 24,100 in June 2031')];
  const [out, into] = [text('茶葉出口量', '6,420', '2031年茶葉出口量為6,420公噸'), text('茶葉進口量', '31,500', '2031年茶葉進口量為31,500公噸')];
  const leaf = (column, value) => cell('2031年茶行', '綠葉', column, value);
  const both = RAIL.split('\n')[3];
  const euros = text('Tickets', '5.7', 'Tickets brought in 5.7 billion euros in 2031');
  for (const [sentence, ...given] of [
    ['Oslo handled 31.2 million trips in 2031.', oslo], ['Oslo had 31.2 million trips and Bergen 9.7 million in 2031.', oslo, bergen],
    ['2031 年茶葉出口 6,420 公噸、進口 31,500 公噸。', out, into], ['2031 年 3 月員工 23,400 人，6 月員工 24,100 人。', march, june],
    ['2030 年有 4.1 億人次，2031 年有 4.55 億人次。', both], ['Oslo S 站 2031 年人次成長 4.2%。', moved], ['2031 年綠葉市占率 54.63%。', leaf('市佔率(%)', '54.63')],
    ['2031 年票務收入 57 億歐元。', euros], ['2031 年 Bergen 站 9,700 人次。', trips]
  ])
    assert.ok(ok(sentence, ...given), sentence);
  for (const [sentence, ...given] of [
    ['Bergen handled 31.2 million trips in 2031.', oslo], ['Oslo had 9.7 million trips and Bergen 31.2 million in 2031.', oslo, bergen],
    ['2031 年茶葉出口 31,500 公噸、進口 6,420 公噸。', out, into], ['2031 年咖啡出口量 6,420 公噸。', out], ['2031 年南山縣產量是 13,800 公噸。', text('總產量', '13,800', '2031年總產量為13,800公噸')],
    ['2031 年 3 月員工 24,100 人，6 月員工 23,400 人。', march, june], ['員工人數從 24,100 人減到 23,400 人。', march, june],
    ['2030 年有 4.55 億人次，2031 年有 4.1 億人次。', both], ['2031 年有 4.1 億人次。', both], ['Oslo S 站 2031 年人次減少 4.2%。', moved],
    ['2031 年綠葉市占率 128.86%。', leaf('上月比(%)', '128.86')], ['2031 年綠葉銷量比上月成長 54.63%。', leaf('市佔率(%)', '54.63')], ['2031 年綠葉累計賣出 2,697 包。', leaf('銷售量 (包)', '2,697')],
    ['2031 年票務收入 57 億元。', euros], ['2031 年票務收入 57 億克朗。', euros], ['2031 年 Bergen 站每天 9,700 人次。', trips], ['2031 年 Bergen 站 9,700 人次，創新高。', trips], ['因為停駛，2031 年 Bergen 站只有 9,700 人次。', trips],
    ['今年 Bergen 站 9,700 人次。', trips]
  ])
    assert.ok(!ok(sentence, ...given), sentence);
  // The passage runs past a neighbour's number of the same kind.
  assert.equal(figureProof(page, text('東港站', '1,427', '東港站每月租金 1,522 元，高於西港站的 1,427')), undefined);
  assert.equal(figureProof(page, text('Bergen', '9,700', 'Bergen 9,700')), undefined);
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
  // A copied sentence is held to its year too.
  const quoted = (said, quote) => {
    const one = { ...claim, text: said };
    return settleUnread([one], [one], { facts: [{ url: URL_A, fact: said, value: '', quote, records: [] }], notFound: [] }, () => PAGE).confirmed.length;
  };
  const line = PAGE.split('\n')[4];
  assert.equal(quoted('2031 年蒙巴薩賣出 40,200 噸。', line), 0);
  assert.equal(quoted('2031/32 年度全球茶產量是 640 萬噸。', PAGE.split('\n')[2]), 1);
  assert.equal(quoted('2030/31 年度全球茶產量是 640 萬噸。', PAGE.split('\n')[2]), 0);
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

const { backs } = load('core/figure-backing.ts');
test('a number is backed only when the words beside it say the same thing: part of the year, base, direction, by or to, measure, place, watts', () => {
  // [what the page says, a sentence it backs, sentences with the same number that it does not]
  const cases = [
    ['Mombasa port handled 412,000 containers in the third quarter of 2031.', 'Mombasa port handled 412,000 containers in Q3 2031.', ['Mombasa port handled 412,000 containers in Q2 2031.', 'Mombasa port handled 412,000 containers in 2031.', 'Mombasa port handled 412,000 containers in the first half of 2031.']],
    ['2031 年肯亞茶葉出口量年增 8.4%。', '2031 年肯亞茶葉出口量年增 8.4%。', ['2031 年肯亞茶葉出口量季增 8.4%。', '2031 年肯亞茶葉出口量年減 8.4%。']],
    ['Kenya tea exports fell by 12% in 2031.', 'Kenya tea exports dropped by 12% in 2031.', ['Kenya tea exports fell to 12% in 2031.', 'Kenya tea exports rose by 12% in 2031.', 'Kenya tea imports fell by 12% in 2031.']],
    ['Leafy reported revenue of $41 million in 2031.', 'Leafy reported revenue of $41 million in 2031.', ['Leafy reported profit of $41 million in 2031.']],
    ['The Olkaria plant has a capacity of 830 megawatts.', 'The Olkaria plant has a capacity of 830 megawatts.', ['The Olkaria plant has a capacity of 830 gigawatts.', 'The Olkaria plant has a capacity of 830 kilowatts.', 'The Olkaria plant has a capacity of 830 megawatt-hours.']],
    ['湖口電池可以存 220 兆瓦時。', '湖口電池可以存 220 兆瓦時。', ['湖口電池可以存 220 兆瓦。']],
    ['Leafy sold 52,000 boxes in Japan in 2031.', 'Leafy sold 52,000 boxes in Japan in 2031.', ['Leafy sold 52,000 boxes in France in 2031.', 'Leafy sold 52,000 boxes worldwide in 2031.']]
  ];
  for (const [page, right, wrong] of cases) {
    assert.equal(backs(right, [page]), true, right);
    for (const sentence of wrong) assert.equal(backs(sentence, [page]), false, sentence);
  }
});

test('a unit written beside the name of the row is the number\'s', () => {
  const page = pageOfText(['2031 年綠葉茶業季報', '2031年各季營運概況', '項目', '第一季', '第二季', '毛利（億元）', '56.7', '59.5', '毛利率（%）', '31.2', '32.8'].join('\n'));
  const row = given => figureProof(page, record({ pageTitle: '2031 年綠葉茶業季報', table: '2031年各季營運概況', column: '第二季', when: '2031年', ...given }));
  const gross = row({ subject: '毛利（億元）', value: '59.5' });
  assert.equal(backs('2031 年第二季毛利為 59.5 億元。', [], [gross]), true);
  for (const wrong of ['2031 年第二季毛利為 59.5 元。', '2031 年第二季毛利為 59.5 萬元。', '2031 年第一季毛利為 59.5 億元。']) assert.equal(backs(wrong, [], [gross]), false, wrong);
});

test('numbers told in one breath keep their own subjects, and a table row its own columns', () => {
  const page = ['Kenya and Peru sold 41,000 and 38,500 tonnes respectively in 2031.'];
  assert.equal(backs('Kenya and Peru sold 38,500 and 41,000 tonnes respectively in 2031.', page), false);
  const quote = ['In 2031 Kenya sold 41,000 tonnes and used 9,900 tonnes.'];
  const header = '| Country | Sold in 2031 (tonnes) | Used in 2031 (tonnes) |';
  assert.equal(backs('| Kenya | 9,900 | 41,000 |', quote, [], { header }), false);
});

test('a very long sentence or quote is refused, not compared: the work grows with the square of its length', () => {
  const long = `Kenya sold ${Array.from({ length: 900 }, (_, i) => `${i + 1},000`).join(' and ')} tonnes in 2031.`;
  assert.equal(backs(long, [long]), false);
});

test('a news paragraph: the year may stand at the start of the sentence, or in another copied one; months, comparisons and the champion are read as they are meant', () => {
  const NEWS = ['在需求轉弱的 2031 年，茶市場擴張受限。茶葉級距全年度售出 61,240 噸，整體較 2030 年衰退達 21.4%，單月高峰落在 9 月份，賣出 7,310 噸。',
    '綠葉在 2031 年面臨改組，在門市擴張下，全年度交出 33,870 噸，成長幅度達 12.6%，市占率為 55.3%。',
    '相較2029年市占僅4.2%，白茶2031年市占攀升至9.8%，是唯一成長「超過2倍」的品牌。',
    '品牌排行來看，綠葉去年賣 28,450 噸奪冠，市占 47.5%。', '公司 2019 年成立。目前售出 5,120 噸。'];
  const page = pageOfText(NEWS.join('\n'));
  const figure = (subject, value, words) => figureProof(page, record({ pageTitle: '茶市場', subject, value, words }));
  const all = figure('茶葉級距', '61,240', '茶葉級距全年度售出 61,240 噸');
  const leafy = figure('綠葉', '33,870', '綠葉在 2031 年面臨改組，在門市擴張下，全年度交出 33,870 噸');
  // The program lends no year: one that stands elsewhere in the sentence or paragraph may be another event's. A quote that has it is for the proofread to choose.
  assert.deepEqual([all, leafy].map(item => plain(item.periods)), [[], ['2031']]);
  const says = (text, ...given) => backs(text, [], given);
  assert.equal(says('2031 年茶葉賣出 61,240 噸。', all), false);
  assert.equal(says('綠葉 2031 年賣出 33,870 噸。', leafy), true);
  for (const wrong of ['綠葉 2030 年賣出 33,870 噸。', '綠葉 2031 年 9 月賣出 33,870 噸。', '白茶 2031 年賣出 33,870 噸。']) assert.equal(says(wrong, leafy), false, wrong);
  const [first, growth, share, sold, founded] = [NEWS[0].split('。').slice(1, 2).map(text => `${text}。`).concat('2031年'), [NEWS[1]], [NEWS[2]], [NEWS[3]], [NEWS[4]]];
  for (const [quotes, right, wrong] of [
    [first, '2031 年茶葉賣出 61,240 噸，較 2030 年衰退 21.4%。', ['2030 年茶葉賣出 61,240 噸。', '2031 年 9 月茶葉賣出 61,240 噸。', '2031 年茶葉賣出 7,310 噸。', '2031 年茶葉賣出 61,240 噸，較 2029 年衰退 21.4%。']],
    [first, '2031 年 9 月茶葉賣出 7,310 噸。', ['2031 年 8 月茶葉賣出 7,310 噸。']],
    [growth, '綠葉 2031 年成長 12.6%。', ['綠葉 2031 年成長到 12.6%。', '綠葉 2031 年衰退 12.6%。', '綠葉 2030 年成長 12.6%。', '綠葉 2031 年成長 55.3%。']],
    [share, '白茶 2029 年市占 4.2%。', ['白茶 2031 年市占 4.2%。', '白茶 2029 年市占 9.8%。']],
    [share, '白茶 2031 年市占 9.8%。', ['白茶 2030 年市占 9.8%。']],
    [sold, '綠葉排名第一，市占 47.5%。', ['綠葉排名第二，市占 47.5%。']]
  ]) {
    assert.equal(backs(right, quotes), true, right);
    for (const sentence of wrong) assert.equal(backs(sentence, quotes), false, sentence);
  }
  assert.equal(backs('2019 年售出 5,120 噸。', founded[0].split(/(?<=。)/).slice(1)), false);
  for (const [page, right, wrong] of [
    ['2031 年單月最高賣出 7,480 箱，出現在 9 月，全年累計 61,900 箱。', ['2031 年累計賣出 61,900 箱。', '2031 年 9 月賣出 7,480 箱。'], ['2031 年賣出 7,480 箱。', '2031 年 9 月賣出 61,900 箱。']],
    ['Leafy shipped 9,300 boxes in 2031, its best September on record, and 73,500 boxes over the full year.', [], ['Leafy shipped 9,300 boxes in 2031.']],
    ['綠葉 2030 年換了執行長，隔年賣出 41,300 箱。', ['綠葉 2030 年換了執行長，隔年賣出 41,300 箱。'], ['2030 年綠葉賣出 41,300 箱。']],
    ['Founded in 1998, Leafy now employs 4,200 people.', [], ['In 1998 Leafy employed 4,200 people.']],
    ['綠葉市占 47.2%，是 2030 年的成績，隨後升到 55.8%，2031 年再到 58.1%。', [], ['2030 年綠葉市占升到 55.8%。']],
    ['綠葉 2031 年賣出 61,900 箱，較 2030 年衰退 21.7%，較 2029 年衰退 30.4%。', ['綠葉較 2029 年衰退 30.4%。'], ['綠葉較 2029 年衰退 21.7%。']],
    ['2031 年綠葉丟掉冠軍寶座，市占只剩 24.3%。', [], ['2031 年綠葉市占 24.3%，排名第一。']],
    ['2031 年綠葉外銷 860 噸，僅次於最大的白茶。', ['2031 年綠葉外銷 860 噸。'], ['2031 年綠葉外銷 860 噸，排名第一。']],
    ['2031 年綠葉拿下品牌冠軍，賣出 28,900 箱。', ['2031 年綠葉賣出 28,900 箱，排名第一。'], ['2031 年綠葉賣出 28,900 箱，排名第二。']],
    ['2031 年茶葉全年售出 78,120 噸，較 2030 年的 79,340 噸微幅下滑 1.5%。', ['2031 年茶葉售出 78,120 噸，較 2030 年下滑 1.5%。', '2030 年茶葉售出 79,340 噸。'], ['2031 年茶葉售出 79,340 噸。', '2030 年茶葉售出 78,120 噸。', '2030 年茶葉下滑 1.5%。']],
    ['2031 年港口載運 57,200 個貨櫃。', ['2031 年港口載運 57,200 個貨櫃。'], ['2031 年港口載運 57,300 個貨櫃。']]
  ]) {
    for (const sentence of right) assert.equal(backs(sentence, [page]), true, sentence);
    for (const sentence of wrong) assert.equal(backs(sentence, [page]), false, sentence);
  }
  assert.equal(backs('| 2031 | 38,700（55.8%） |', ['2031 年綠葉賣出 38,700 箱，市占 55.8%。'], [], { header: '| 年度 | 綠葉（千箱，市占率） |' }), false);
  // The head's brackets speak of the number in brackets.
  const header = '| 年度 | 綠葉（市占） |';
  assert.equal(backs('| 2031 | 33,870 噸（55.3%） |', growth, [], { header }), true);
  for (const wrong of ['| 2031 | 33,870 噸（12.6%） |', '| 2030 | 33,870 噸（55.3%） |']) assert.equal(backs(wrong, growth, [], { header }), false, wrong);
});

test('"from A to B" without years takes two records in the order of their years only', () => {
  const page = pageOfText('綠葉 2030 年市占 47.5%。\n綠葉 2031 年市占 55.3%。');
  const [old, late] = [['47.5', '綠葉 2030 年市占 47.5%'], ['55.3', '綠葉 2031 年市占 55.3%']].map(([value, words]) => figureProof(page, record({ pageTitle: '茶', subject: '綠葉', value, words })));
  assert.equal(backs('綠葉市占從 47.5% 升到 55.3%。', [], [old, late]), true);
  assert.equal(backs('綠葉市占從 55.3% 降到 47.5%。', [], [old, late]), false);
  for (const wrong of ['綠葉市占是 55.3% 和 47.5%。', '綠葉市占一年內從 47.5% 升到 55.3%。', '綠葉市占從 47.5% 降到 55.3%。']) assert.equal(backs(wrong, [], [old, late]), false, wrong);
});
