const assert = require('node:assert/strict');
const { test } = require('node:test');
const { load } = require('./support.cjs');
const { isRow, pageAround } = load('core/page-context.ts');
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
const holds = (page, line, quote) => carriesFigures(line, [quote, ...pageAround(page, quote)]);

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
  const settled = { confirmed: [], missing: [{ text: said, url: '', basis: 'source', from: [], sentence: true }], unsure: [] };
  const out = settleNote({ summary: said, detail: '茶園要先選地點，也要看氣候。\n\n採收之後要立刻殺青與乾燥。', verdicts: checkClaims([], () => ''), settled, pageOf: () => undefined, language: 'zh-TW', date: '2026-12-23', mark: text => text });
  assert.ok(out.summary.includes(said));
  assert.equal(out.removed, 0);
  assert.ok(!out.detail.includes('刪掉'));
  assert.ok(out.open.includes(said));
});
