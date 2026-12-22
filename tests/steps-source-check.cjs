// A sentence with a source is compared with its page by the proofread; the program finds the copied words on the page (core/source-check.ts).
const assert = require('node:assert/strict');
const { test } = require('node:test');
const { load } = require('./support.cjs');
const check = load('core/source-check.ts');
const step = load('core/steps/research-proof/step.ts');
const quotes = load('core/source-quotes.ts');
const { unsourcedCount } = load('core/research-unsourced.ts');
const { allMatched } = load('core/card-trust.ts');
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
// ---- A note's sentences against their page ---------------------------------------------------------------------------------------
const DRINK = 'Top 10 Tea Drinkers (2031/2032 Forecast)';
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

test('only what cites a page the program has is asked: no inference, worked-out number, advice, heading or unread source', () => {
  const list = listed([
    '# 茶 2031', `秘魯用掉 4,120 千袋。${A}`, '每人約兩袋（推論）。', `平均是 12 袋（推算）。${A}`, '先看運費再決定。', `[c](https://dead.example/) 說有 9 站。`,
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

test('a sentence that says something was not found is asked against every page read, with a source or without; a labelled view is not', () => {
  const list = listed(`沒有查到挪威的用量。\n\n影響用量的原因，現有資料並未說明。${A}\n\nNo data on Norway was found.\n\n資料沒有說明原因，可能是運費（推論）。`);
  assert.deepEqual(plain(list.map(item => [item.text, item.sources.join(), item.missing])), [['沒有查到挪威的用量。', 'S1,S2', true], ['影響用量的原因，現有資料並未說明。', 'S1,S2', true], ['No data on Norway was found.', 'S1,S2', true]]);
  assert.deepEqual(plain(check.backedBy(list[0], { id: 'F1', verdict: 'same', proofs: [], year: '' }, sources).shown), []);
  const mixed = listed(`秘魯用掉 4,120 千袋，挪威的用量沒有查到。${A}`)[0];
  assert.equal(check.backedBy(mixed, { id: 'F1', verdict: 'same', proofs: [], year: '' }, sources), undefined, 'its number has to be shown');
  assert.equal(check.backedBy(list[0], { id: 'F1', verdict: 'different', proofs: [{ source: 'S1', quote: 'x' }], year: '' }, sources), undefined);
});

const same = (proofs, year = '') => ({ id: 'F1', verdict: 'same', proofs: proofs.map(([source, quote]) => ({ source, quote })), year });
const backed = (sentence, answer) => check.backedBy(listed(sentence)[0], answer, sources);
const PERU = ['S1', 'Peru\n4,120'];
const OSLO = ['S2', 'Oslo handled 31.2 million trips.'];

test('an answer counts only when it says the same, and every passage it copied stands on a page the sentence cites', () => {
  const note = `秘魯用掉 412 萬袋。${A}`;
  assert.ok(backed(note, same([PERU, ['S1', DRINK]])));
  // Written over two lines, with other quote marks or spaces: the same words.
  assert.ok(backed(note, same([['S1', 'Peru 4,120']])));
  for (const [why, answer] of [
    ['no answer', undefined], ['another verdict', { ...same([PERU]), verdict: 'different' }], ['no passage', same([])], ['words that are not there', same([PERU, ['S1', 'Peru\n4,121']])],
    ['a source the sentence does not cite', same([OSLO])], ['a page that was not read', same([['S3', 'Peru\n4,120']])], ['too few words', same([['S1', 'Peru']])]
  ])
    assert.equal(backed(note, answer), undefined, why);
  const cut = [{ ...sources[0], status: 'cut', text: '' }, ...sources.slice(1)];
  assert.equal(check.citedSentences(['', note], noteCitations({ parts: ['', note], notes: ['', note], lookup: ['', note], documents: [] }), cut).length, 0, 'a page too long to send was not read');
});

test('the source beside a sentence opens the page at the passage; where the year comes from, or that there is none, is said after it', () => {
  const detail = `2031 年奧斯陸有 3,120 萬人次。${B}\n\n| 國家 | 消費量（千袋） |\n|---|---|\n| 秘魯 | 4,120 ${A} |`;
  const list = listed(detail);
  const found = [check.backedBy(list[0], same([OSLO], 'All figures are for 2031.'), sources), check.backedBy(list[1], same([PERU]), sources)];
  const out = check.linkPassages(detail, found, 'zh-TW').split('\n');
  assert.equal(out[0], '2031 年奧斯陸有 3,120 萬人次。[b](https://rail.example/yearly_%282031%29#:~:text=Oslo%20handled%2031.2%20million%20trips.&text=All%20figures%20are%20for%202031.)（年份寫在同一頁：「All figures are for 2031.」）');
  assert.equal(out[4], `| 秘魯 | 4,120 [a](${URL_A}#:~:text=Peru,4%2C120) |`);
  assert.equal(quotes.withoutFragments(out[4]), detail.split('\n')[4]);
  const undated = check.linkPassages(detail, [check.backedBy(list[0], same([OSLO], 'none'), sources)], 'zh-TW');
  assert.ok(undated.split('\n')[0].endsWith('（來源沒寫年份）'));
  // Words for the year that are not on the page are not shown.
  assert.equal(check.backedBy(list[0], same([OSLO], 'All figures are for 2030.'), sources).yearFrom, undefined);
});

test('under a footnote every compared passage is shown with its own way to the page', () => {
  const detail = `秘魯用掉 4,120 千袋。[^1]\n\n[^1]: [Tea](${URL_A})`;
  const found = check.backedBy(listed(detail)[0], same([PERU, ['S1', DRINK]]), sources);
  const out = quotes.setSourceQuotes(detail, quotes.shownPassages([found]), 'zh-TW');
  assert.match(out, /原文：「Peru 4,120」 \[打開網頁\]\(https:\/\/tea\.example\/outlook#:~:text=Peru,4%2C120\)/);
  assert.match(out, /原文：「Top 10 Tea Drinkers \(2031\/2032 Forecast\)」 \[打開網頁\]/);
  assert.equal(quotes.withoutSourceQuotes(out).trim(), detail);
});

test('the prompt has the whole pages, the sentences and one way to hand in the answer', () => {
  const parts = ['', `秘魯用掉 4,120 千袋。${A}`];
  const citations = noteCitations({ parts, notes: parts, lookup: parts, documents: [] });
  const request = { parts, sources, citations, cited: listed(parts[1]), language: 'zh-TW', model: 'm', reasoning: 'low' };
  const prompt = step.noteFactsProofStep.render(request);
  assert.ok(prompt.includes('Three stations closed') && prompt.includes('秘魯用掉 4,120 千袋。') && !/\{\{\w+\}\}/.test(prompt));
  assert.ok(prompt.includes('只回傳 JSON') && !prompt.includes('StructuredOutput'));
  const claude = step.noteFactsProofStep.render({ ...request, model: 'claude:sonnet' });
  assert.ok(claude.includes('StructuredOutput') && !claude.includes('只回傳 JSON'));
});

test('of a compared note only the sentences not confirmed count; they are never "no source", and keep the card from the top level', () => {
  const detail = `秘魯用掉 4,120 千袋。${A}\n\n奧斯陸有 9 條路線。${B}`;
  const cited = listed(detail);
  const parts = ['', detail];
  const raw = { checks: [{ id: 'C1', kind: 'fact', quote: '也許會漲。', verdict: 'unverifiable', sources: [] }], prior: [] };
  const base = step.reviewNoteProof(raw, parts, sources, noteCitations({ parts, notes: parts, lookup: parts, documents: [] }));
  const proof = step.compareCited(base, cited, [same([PERU])], sources);
  assert.deepEqual([proof.compared.backed.length, proof.unverified], [1, 1]);
  const outcome = { fixed: 0, unverified: 4, unreadable: 0, unchanged: 0, noSources: false, compared: 9, uncovered: 0, claimsChecked: 3 };
  assert.equal(unsourcedCount(outcome), undefined);
  assert.equal(unsourcedCount({ ...outcome, uncovered: 3 }), 3);
  assert.equal(allMatched({ ...outcome, open: ['x'] }), false);
  assert.equal(allMatched({ ...outcome, unverified: 0 }), true);
});
