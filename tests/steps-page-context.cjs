const assert = require('node:assert/strict');
const { test } = require('node:test');
const { load } = require('./support.cjs');
const { isRow, pageAround, withoutAround } = load('core/page-context.ts');
const { carriesFigures } = load('core/sentence-proof.ts');
const { settleUnread, settleNote, unreadStatements, recheckScope } = load('core/unread-recheck.ts');
const { checkClaims } = load('core/claim-check.ts');

// The layout of the pages of the live run of 2026-12-23, with other words and figures.
const NEWS = [
  'Tea Outlook',
  'World tea output is seen at a record 6.4 million tonnes in market year 2031/32, the agency said.',
  'A replanting plan launched in 2024 supports the harvest.',
  'World tea use is forecast to rise by 3.7% to a record 6.1 million tonnes, the agency said.',
  'Last season, use in Kenya fell by 2.1% to 41,000 tonnes, it added.',
  'The estimate for 2030/31 imports was lowered.'
].join('\n');
const TABLE = [
  'Top 10 Tea Growers (2030/2031 Forecast)', '(Data in 1,000s of 50kg bags)', 'Rank', 'Country', 'Output', '1', 'Kenya', '9,900', '2', 'Peru', '3,100',
  'Top 10 Tea Drinkers (2031/2032 Forecast)', '(Data in 1,000s of 60kg bags)', 'Rank', 'Country', 'Use', '1', 'European Union', '52,410', '2', 'Peru', '4,120'
].join('\n');
const holds = (page, line, quote) => {
  const rest = withoutAround(line, pageAround(page, quote));
  return rest !== undefined && carriesFigures(rest, [quote]);
};

test('the year a page named before the sentence, and only the nearest', () => {
  const use = 'World tea use is forecast to rise by 3.7% to a record 6.1 million tonnes, the agency said.';
  assert.equal(carriesFigures('2031/32 年全球茶葉消費量成長 3.7%。', [use]), false);
  assert.equal(holds(NEWS, '2031/32 年全球茶葉消費量成長 3.7%。', use), true);
  assert.equal(holds(NEWS, '2030/31 年全球茶葉消費量成長 3.7%。', use), false);
  assert.equal(holds(NEWS, '2031/32 年全球茶葉消費量成長 3.9%。', use), false);
  // "Last season" is another year than the one before it.
  assert.equal(holds(NEWS, '2031/32 年肯亞消費量下降 2.1%。', 'Last season, use in Kenya fell by 2.1% to 41,000 tonnes, it added.'), false);
});

test('a table row: its name and number, the year and the unit from the title of its own table', () => {
  assert.equal(isRow(TABLE, 'European Union 52,410'), true);
  for (const not of ['European Union 4,120', '52,410 2 Peru', 'Peru', '52,410', 'Peru 3,100 4,120']) assert.equal(isRow(TABLE, not), false, not);
  assert.equal(holds(TABLE, '2031/32 年（千袋，60公斤/袋）：歐盟 52,410', 'European Union 52,410'), true);
  assert.equal(holds(TABLE, '2030/31 年（千袋，60公斤/袋）：歐盟 52,410', 'European Union 52,410'), false);
  assert.equal(holds(TABLE, '2031/32 年秘魯 3,100 千袋', 'Peru 3,100'), false);
});

const settle = (said, url, quote, page, before) => {
  const claims = unreadStatements(said, [], () => undefined, [said]);
  const { asked } = recheckScope(said, claims, 'zh-TW');
  return settleUnread(claims, asked, { facts: [{ fact: said, value: '', url, quote }], notFound: [] }, () => page, [], () => before);
};
test('a judgement without a figure is not confirmed by a page the proofread read, nor by a sentence that does not name whom it names', () => {
  const page = 'The tea market stands at USD 31.2 billion in 2031, at retail prices.';
  const said = 'Alba 的口徑較窄，與 BTR 差距大。';
  assert.equal(settle(said, 'https://a.example/x', page, page, false).confirmed.length, 0);
  const other = 'Alba counts less than BTR does, and the gap between them is wide.';
  assert.equal(settle(said, 'https://a.example/x', other, other, true).confirmed.length, 0);
  assert.equal(settle(said, 'https://a.example/x', other, other, false).confirmed.length, 1);
});

test('a sentence the summary keeps is not logged as taken out', () => {
  const said = '各機構的口徑差距很大。';
  const settledFor = () => ( { confirmed: [], missing: [{ text: said, url: '', basis: 'source', from: [], sentence: true }], unsure: [] });
  const out = settleNote({ summary: said, detail: '茶園要先選地點，也要看氣候。\n\n採收之後要立刻殺青與乾燥。', verdicts: checkClaims([], () => ''), settled: settledFor(), pageOf: () => undefined, language: 'zh-TW', date: '2026-12-23', mark: text => text });
  assert.ok(out.summary.includes(said));
  assert.equal(out.removed, 0);
  assert.ok(!out.detail.includes('刪掉'));
  assert.ok(out.open.includes(said));
  // Taken out of the note, kept in the summary: that is logged.
  const both = settleNote({ summary: said, detail: `茶園要先選地點，也要看氣候。\n\n${said}\n\n採收之後要立刻殺青與乾燥。`, verdicts: checkClaims([], () => ''), settled: settledFor(), pageOf: () => undefined, language: 'zh-TW', date: '2026-12-23', mark: text => text });
  assert.equal(both.removed, 1);
  assert.ok(both.detail.includes('刪掉'));
});

test('a borrowed year vouches for that year alone, and only when the page has named one', () => {
  const quote = 'World tea use is forecast to rise by 3.7% to a record 6.1 million tonnes, the agency said.';
  for (const line of ['全球 32 國茶葉消費量成長 3.7%。', '2024 年全球茶葉消費量成長 3.7%。', '2031 年全球茶葉消費量成長 3.7%。']) assert.equal(holds(NEWS, line, quote), false, line);
  assert.equal(holds(`In 2029/30 it was flat.\n${NEWS}`, '2031/32 年全球茶葉消費量成長 3.7%。', quote), false, 'two market years');
  assert.equal(holds('The firm was founded in 1971.\nExports were 2 million units.', '1971 年出口 200 萬件。', 'Exports were 2 million units.'), false);
  assert.equal(holds('Results for 2025 were good.\nExports were 2 million units.', '2025 年出口 200 萬件。', 'Exports were 2 million units.'), true);
  assert.equal(holds(TABLE, '2031/32 年歐盟 10 國（千袋，60公斤/袋）：52,410', 'European Union 52,410'), false, 'Top 10');
  assert.equal(holds(TABLE, '2031/32 年歐盟消費 52,410 袋', 'European Union 52,410'), false, 'the table counts in thousands');
  // A second table without a title has no year.
  assert.equal(holds(`${TABLE}\nCountry\nImports\nItaly\n20`, '2031/32 年義大利進口 20', 'Italy 20'), false);
  assert.equal(carriesFigures('合約為期 3-5 年。', ['The contract runs for 3-5 months.']), false);
});
