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
const citationsOf = parts => noteCitations({ parts, notes: parts, lookup: parts, documents: [] });
const sentences = (parts, from = sources) => check.noteSentences(parts, citationsOf(parts), from);
const listed = detail => sentences(['', detail]).ask;
const A = `[a](${URL_A})`;
const B = `[b](${URL_B})`;

test('every sentence and table row is asked, with the sources it cites or none; headings and lines that only name a source are not', () => {
  const { ask, unread } = sentences(['茶的用量在 2031 年創新高。', [
    '# 茶 2031', `秘魯用掉 4,120 千袋。${A}`, '每人約兩袋（推論）。', `[c](https://dead.example/) 說有 9 站。`,
    `2031/32 預測（千袋）：歐盟 52,410；秘魯 4,120 ${A}。`, '', '| 國家 | 消費量（千袋） |', '|---|---|', '| 秘魯 | 4,120 |', '', `以上數字來自 ${A}。`, '', '| 站 | 人次 |', '|---|---|', `| 奧斯陸 | 3,120 萬 ${B} |`, '| 卑爾根 | 970 萬 |',
    '', `來源指出 2031 年用量創新高。${A}`, '', '沒有查到挪威的用量。', '', `[^1]: ${A}`
  ].join('\n')]);
  assert.deepEqual(plain(ask.map(item => [item.chapter, item.text, item.sources.join()])), [
    [1, '茶的用量在 2031 年創新高。', ''],
    [2, '秘魯用掉 4,120 千袋。', 'S1'],
    [2, '每人約兩袋（推論）。', ''],
    [2, '2031/32 預測（千袋）：歐盟 52,410；', 'S1'],
    [2, '2031/32 預測（千袋）：秘魯 4,120。', 'S1'],
    [2, '國家: 秘魯; 消費量（千袋）: 4,120', 'S1'],
    [2, '站: 奧斯陸; 人次: 3,120 萬', 'S2'],
    [2, '站: 卑爾根; 人次: 970 萬', ''],
    [2, '來源指出 2031 年用量創新高。', 'S1'],
    [2, '沒有查到挪威的用量。', '']
  ]);
  assert.deepEqual(plain(ask.map(item => item.id)).slice(0, 2), ['F1', 'F2']);
  assert.deepEqual(plain(unread.map(item => [item.text, item.sources.join()])), [['c 說有 9 站。'.replace('c ', ''), 'S3']]);
});

test('a sentence that says something was not found needs no passage when no page has it', () => {
  const [lost] = listed('沒有查到挪威的用量。');
  const answer = verdict => ({ id: 'F1', verdict, proofs: [], year: '' });
  assert.deepEqual(plain(check.backedBy(lost, answer('nothing'), sources).shown), []);
  for (const verdict of ['found', 'same', 'own', 'absent']) assert.equal(check.backedBy(lost, answer(verdict), sources), undefined, verdict);
});

test('a sentence with no source beside it may stand on any page read, and gets the way to it', () => {
  const detail = `奧斯陸有 3,120 萬人次。\n\n| 國家 | 用量 |\n|---|---|\n| 秘魯 | 4,120 |\n| 歐盟 | 52,410 |\n\n資料來源：${A}\n\n三站關閉。海邊的站。${B}`;
  const list = listed(detail);
  const found = [
    check.backedBy(list[0], same([OSLO]), sources),
    check.backedBy(list[1], same([PERU]), sources),
    check.backedBy(list.find(item => item.text === '三站關閉。'), same([['S2', 'Three stations closed.']]), sources)
  ];
  const out = check.linkPassages(detail, found, 'zh-TW').split('\n');
  assert.equal(out[0], '奧斯陸有 3,120 萬人次。[rail.example](https://rail.example/yearly_%282031%29#:~:text=Oslo%20handled%2031.2%20million%20trips.)');
  assert.equal(out[4], '| 秘魯 | 4,120 |', 'the source line of its table has the page');
  assert.equal(out.at(-1), `三站關閉。海邊的站。${B}`, 'its line has the page');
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
  // A piece too short to find by is left out; the rest still has to stand there.
  assert.deepEqual(plain(backed(note, same([PERU, ['S1', '用量']])).shown), ['Peru\n4,120']);
  for (const [why, answer] of [
    ['no answer', undefined], ['another verdict', { ...same([PERU]), verdict: 'different' }], ['no passage', same([])], ['words that are not there', same([PERU, ['S1', 'Peru\n4,121']])],
    ['a source the sentence does not cite', same([OSLO])], ['a page that was not read', same([['S3', 'Peru\n4,120']])], ['too few words', same([['S1', 'Peru']])]
  ])
    assert.equal(backed(note, answer), undefined, why);
  const cut = [{ ...sources[0], status: 'cut', text: '' }, ...sources.slice(1)];
  assert.equal(sentences(['', note], cut).ask.length, 0, 'a page too long to send was not read');
});

test('the source beside a sentence opens the page at the passage; a year the page does not give is said after it', () => {
  const detail = `2031 年奧斯陸有 3,120 萬人次。${B}\n\n| 國家 | 消費量（千袋） |\n|---|---|\n| 秘魯 | 4,120 ${A} |`;
  const list = listed(detail);
  const found = [check.backedBy(list[0], same([OSLO], 'All figures are for 2031.'), sources), check.backedBy(list[1], same([PERU]), sources)];
  const out = check.linkPassages(detail, found, 'zh-TW').split('\n');
  assert.equal(out[0], '2031 年奧斯陸有 3,120 萬人次。[b](https://rail.example/yearly_%282031%29#:~:text=Oslo%20handled%2031.2%20million%20trips.&text=All%20figures%20are%20for%202031.)');
  assert.equal(out[4], `| 秘魯 | 4,120 [a](${URL_A}#:~:text=Peru,4%2C120) |`);
  assert.equal(quotes.withoutFragments(out[4]), detail.split('\n')[4]);
  const html = `秘魯用掉 4,120 千袋（<a href="${URL_A}">茶</a>）。`;
  assert.equal(check.linkPassages(html, [check.backedBy(listed(html)[0], same([PERU]), sources)], 'zh-TW'), `秘魯用掉 4,120 千袋（<a href="${URL_A}#:~:text=Peru,4%2C120">茶</a>）。`);
  assert.equal(quotes.withoutFragments(check.linkPassages(html, [check.backedBy(listed(html)[0], same([PERU]), sources)], 'zh-TW')), html);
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
  const outcome = { fixed: 0, unverified: 4, unreadable: 0, unchanged: 0, noSources: false, compared: 9, uncovered: 0, claimsChecked: 0 };
  assert.equal(unsourcedCount(outcome), undefined);
  assert.equal(unsourcedCount({ ...outcome, open: ['x', 'y', 'z'], openNumbers: 3 }), undefined, 'what stays is marked beside its sentence');
  assert.equal(allMatched({ ...outcome, unchanged: 1, skipped: { phase: 'fix', reason: 'refused' } }), true, 'a remark on wording that was not taken up');
  assert.equal(allMatched({ ...outcome, skipped: { phase: 'proof', reason: 'timeout' } }), false);
  assert.equal(allMatched({ ...outcome, open: ['x'], openNumbers: 1 }), false);
  assert.equal(allMatched({ ...outcome, open: ['x'], openNumbers: 0 }), true, 'a sentence without a number');
  // A picture's address that did not open rests under no sentence.
  assert.equal(allMatched({ ...outcome, unverified: 0, unreadable: 2 }), true);
  assert.equal(allMatched({ ...outcome, compared: 0 }), false);
  const views = step.compareCited(base, cited, [same([PERU]), { id: 'F2', verdict: 'own', proofs: [], year: '' }], sources);
  assert.deepEqual([views.compared.own, views.unverified], [1, 0]);
});

test('a line the program wrote under a source is never asked about, and its mark behind a sentence is no sentence', () => {
  const line = quotes.sourceQuoteLine('zh-TW', URL_A, '全球用量創新高。', true, false);
  assert.deepEqual(plain(listed(`秘魯用掉 4,120 千袋。 %%vam-q:57105d58%%\n${line}\n    原文：「改過的字。」 [打開網頁](${URL_A}) %%vam-q:57105d58%%`).map(item => item.text)), ['秘魯用掉 4,120 千袋。']);
});

test('an open sentence says why it is open and which page to look at', () => {
  const detail = `2031 年用量：秘魯 4,120 千袋；奧斯陸 9 千袋。${A}\n\n沒有查到奧斯陸的運量。\n\n海邊有三座塔。\n\n鐵塔高 80 公尺。[c](https://closed.example/x)`;
  const closed = [...sources, { id: 'S9', url: 'https://closed.example/x', status: 'unreadable', text: '' }];
  const { ask, unread } = sentences(['', detail], closed);
  assert.deepEqual(plain(unread.map(item => item.raw)), ['鐵塔高 80 公尺。[c](https://closed.example/x)']);
  const lost = ask.find(item => item.text.includes('沒有查到'));
  const wrong = ask.find(item => item.text.includes('奧斯陸 9'));
  const compared = [
    { sentence: lost, answer: { id: lost.id, verdict: 'found', proofs: [{ source: 'S2', quote: OSLO[1] }], year: '' } },
    { sentence: wrong, answer: { id: wrong.id, verdict: 'absent', proofs: [], year: '' } }
  ];
  const open = ['沒有查到奧斯陸的運量。', '奧斯陸 9 千袋。', '海邊有三座塔。', '鐵塔高 80 公尺。'];
  const out = check.openReasons(open, closed, [...ask, ...unread], compared);
  assert.deepEqual(plain(out.map(item => item.group)), ['found_after_all', 'unconfirmed', 'no_source', 'unconfirmed']);
  assert.match(out[0].url, /^https:\/\/rail\.example.*#:~:text=/);
  assert.equal(out[1].url, URL_A);
  assert.match(out[1].text, /^2031 年用量：/);
  assert.equal(out[2].url, undefined);
  assert.deepEqual([out[1].read, out[3].read], [true, false]);
});

test('an open sentence with a link nothing was read of counts as one with a source, with that link', () => {
  const link = 'https://other.example/z';
  // The footnote is defined twice, so nobody can say which source is meant; the link stands beside the sentence all the same.
  const parts = ['', `港口有 7 座燈塔。[z](${link}) [^9]\n\n橋長 90 公尺。\n\n[^9]: 甲\n[^9]: 乙`];
  const { ask, unread } = sentences(parts);
  const out = check.openReasons(['港口有 7 座燈塔。', '橋長 90 公尺。'], sources, [...ask, ...unread], []);
  assert.deepEqual(plain(out), [{ said: '港口有 7 座燈塔。', group: 'unconfirmed', url: link, read: false }, { said: '橋長 90 公尺。', group: 'no_source' }]);
});

test('a table row that says nothing was found is put right whole, or left alone without a link', () => {
  const row = '| 奧斯陸 | 無已核對來源 | 資料不足 |';
  const parts = ['', ['| 站 | 人次 | 確定度 |', '|---|---|---|', row].join('\n')];
  const cited = listed(parts[1]);
  const answers = [{ id: 'F1', verdict: 'found', proofs: [{ source: 'S2', quote: 'Oslo handled 31.2 million trips.' }], year: '' }];
  const raw = { checks: [{ id: 'C1', kind: 'fact', quote: '奧斯陸', verdict: 'problem', problem: 'S2 有寫人次。', fixable: false, why: 'source_unreachable', suggestion: '', sources: ['S2'], chapter: 2 }], prior: [] };
  const proof = step.reviewNoteProof(raw, parts, sources, citationsOf(parts), { cited, answers });
  assert.deepEqual(plain(proof.targets.map(target => [target.quote, target.row])), [[row, true]]);
  const fix = (replacement, quote = row) => step.applyNoteProof({ summary: '', detail: parts[1] }, parts, proof, [{ id: 'C1', chapter: 2, quote, replacement }]);
  const right = '| 奧斯陸 | 3,120 萬人次 | 一個來源 |'.replace('3,120 萬', '31.2 million ');
  assert.equal(fix(right).detail, parts[1].replace(row, right));
  // The name of the row alone (what the onion note of 2026-12-23 got), a cell that still says there is none, a lost cell.
  for (const [replacement, quote] of [['奧斯陸（31.2 million）', '奧斯陸'], ['| 奧斯陸 | 無已核對來源 | 31.2 million |'], ['| 奧斯陸 | 31.2 million |'], ['| 奧斯陸站 | 31.2 million | 一個來源 |']])
    assert.equal(fix(replacement, quote).fixed, 0, replacement);
  const again = check.reworded(cited[0], answers[0], [{ quote: row, replacement: right }], sources);
  assert.equal(again.sentence.text, '站: 奧斯陸; 人次: 31.2 million 人次; 確定度: 一個來源');
});

test('another column of the row may go on saying that nothing was found, but not that there is no source', () => {
  for (const [before, after, right] of [
    ['| 護目鏡 | 沒有查到 | 沒有查到 |', '| 護目鏡 | 可減輕刺激 | 沒有查到 |', true],
    ['| 護目鏡 | 無已核對來源 | — |', '| 護目鏡 | 可減輕刺激 | — |', true],
    ['| 護目鏡 | 無已核對來源 | 資料不足 |', '| 護目鏡 | 可減輕刺激 | 未經同行審查的數據 |', true],
    ['| Goggles | no source | unknown |', '| Goggles | an option | unknown |', true],
    ['| 護目鏡 | 無已核對來源 | — |', '| 護目鏡 | 無已核對來源 | 可減輕刺激 |', false],
    ['| 護目鏡 | 沒有查到 | 低 |', '| 護目鏡 | 沒有查到 | 高 |', false],
    ['| 護目鏡 | 沒有查到 | 低 |', '| 護目鏡 | 沒查到 | 低 |', false]
  ]) assert.equal(check.rowPutRight(before, after), right, after);
});
