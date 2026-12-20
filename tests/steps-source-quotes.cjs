// Source quotes (「原文」): a page sentence is written under its footnote only when it stands word for word in the fetched page;
// the program owns the line (hash mark), keeps it out of every claim check and puts it back under its source after a rewrite.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { load } = require('./support.cjs');

const quotes = load('core/source-quotes.ts');
const { noteNumbers } = load('core/evidence-tokens.ts');
const step = load('core/steps/research-proof/step.ts');
const { noteCitations } = load('core/steps/research-proof/citations.ts');
const { cleanBookForReader } = load('experiences/sharing/share-reader-clean.ts');
const plain = value => JSON.parse(JSON.stringify(value));

const URL_A = 'https://rent.example.tw/2026-q2';
const PAGE = [
  '台北市商圈店面租金季報（2026 第 2 季）',
  '大安區',
  '本季東區與忠孝復興商圈成交量持平。大安區一樓店面平均月租為每坪 3,200 元，較上季微升 1.6%。其中巷弄店面租金約為主要幹道的六至七成。',
  '空置率方面，大安區一樓店面約 4.8%，低於全市平均。'
].join('\n');

test('a copied sentence is found word for word, spaces aside, and the page string is what is shown', () => {
  assert.equal(quotes.pageSentence(PAGE, '大安區一樓店面平均月租為每坪3,200元，較上季微升1.6%。'), '大安區一樓店面平均月租為每坪 3,200 元，較上季微升 1.6%。');
  // A full-width copy of the digits still matches; the page's own half-width string is shown.
  assert.equal(quotes.pageSentence(PAGE, '大安區一樓店面平均月租為每坪 ３,２００ 元'), '大安區一樓店面平均月租為每坪 3,200 元，較上季微升 1.6%。');
});

test('no near sentence stands in: changed punctuation, digits or words find nothing', () => {
  assert.equal(quotes.pageSentence(PAGE, '大安區一樓店面平均月租為每坪 3200 元'), undefined);
  assert.equal(quotes.pageSentence(PAGE, '大安區一樓店面平均月租為每坪 3,200 元，較上季微升 16%。'), undefined);
  assert.equal(quotes.pageSentence(PAGE, '大安區一樓店面平均月租約每坪 3,200 元'), undefined);
  assert.equal(quotes.pageSentence(PAGE, '每坪 3,200'), undefined, 'too short to be a sentence');
});

test('a quote never runs over a paragraph or heading boundary, and grows to its whole sentence inside one', () => {
  assert.equal(quotes.pageSentence(PAGE, '2026 第 2 季）大安區本季東區'), undefined);
  assert.equal(quotes.pageSentence(PAGE, '巷弄店面租金約為主要幹道'), '其中巷弄店面租金約為主要幹道的六至七成。');
  const english = 'Intro line.\nRents rose 3.5% in 2026 across the city. Vacancy fell.';
  assert.equal(quotes.pageSentence(english, 'rose 3.5% in 2026'), 'Rents rose 3.5% in 2026 across the city.');
});

test('a page sentence that could run as math is refused; a dollar sign is written as itself', () => {
  const page = 'Prices. The average rent is $\\style{background:url(https://x.example)}{3,200} per month in 2026.\nA shop costs $3,200 to $3,500 a month in 2026.';
  assert.equal(quotes.pageSentence(page, 'The average rent is'), undefined);
  const sentence = quotes.pageSentence(page, 'A shop costs $3,200 to $3,500');
  assert.equal(sentence, 'A shop costs $3,200 to $3,500 a month in 2026.');
  const line = quotes.sourceQuoteLine('en', 'https://rent.example.com/a', sentence, false);
  assert.match(line, /A shop costs \\\$3,200 to \\\$3,500/);
});

test('the text fragment link: a short sentence whole, a long one by start and end, syntax characters encoded', () => {
  const short = quotes.textFragmentUrl(`${URL_A}#top`, 'Rents rose 3.5% - a lot, really & more (east).');
  assert.ok(short.startsWith(`${URL_A}#:~:text=`));
  assert.ok(!short.includes('#top'));
  const fragment = short.split('#:~:text=')[1];
  assert.ok(!/[-,&() ]/.test(fragment), fragment);
  assert.equal(decodeURIComponent(fragment), 'Rents rose 3.5% - a lot, really & more (east).');
  const long = 'The district average monthly rent for ground floor shops was about 3,200 per ping in the second quarter of 2026, up slightly from the quarter before.';
  const [start, end] = quotes.textFragmentUrl(URL_A, long).split('#:~:text=')[1].split(',');
  assert.equal(decodeURIComponent(start), 'The district average monthly rent');
  assert.equal(decodeURIComponent(end), 'slightly from the quarter before.');
  assert.ok(quotes.textFragmentUrl('https://en.example.org/wiki/Foo_(bar)', 'Short one.').startsWith('https://en.example.org/wiki/Foo_%28bar%29#'));
});

const NOTE = sentence => [
  '### 店面成本',
  '',
  `大安區一樓店面平均月租每坪約 3,200 元[^1]。${sentence ?? ''}`,
  '',
  '### 來源',
  '',
  `[^1]: [租金季報](${URL_A})`,
  '[^2]: [咖啡調查](https://coffee.example.tw/survey)'
].join('\n');

test('setSourceQuotes writes up to three quotes under the first definition of the address, the open link on the first', () => {
  const sentences = ['大安區一樓店面平均月租為每坪 3,200 元，較上季微升 1.6%。', '其中巷弄店面租金約為主要幹道的六至七成。', 'A', 'B'];
  const out = quotes.setSourceQuotes(NOTE(), new Map([[URL_A, sentences]]), 'zh-TW');
  const lines = out.split('\n');
  const at = lines.findIndex(line => line.startsWith('[^1]:'));
  assert.match(lines[at + 1], /^ {4}原文：「大安區一樓店面平均月租為每坪 3,200 元，較上季微升 1\.6%。」 \[打開網頁\]\(https:\/\/rent\.example\.tw\/2026-q2#:~:text=[^)\s]+\) %%vam-q:[0-9a-f]{8}%%$/);
  assert.match(lines[at + 2], /^ {4}原文：「其中巷弄店面租金約為主要幹道的六至七成。」 %%vam-q:[0-9a-f]{8}%%$/);
  assert.match(lines[at + 3], /^ {4}原文：「A」/);
  assert.equal(lines[at + 4], '', 'a blank line closes the block');
  assert.ok(lines[at + 5].startsWith('[^2]:'), 'at most three');
  // A second run puts its sentence first and keeps the sentences of the earlier run (the note's text may still rest on them).
  const again = quotes.setSourceQuotes(out, new Map([[URL_A, ['只有一句新的原句在這裡。']]]), 'zh-TW');
  assert.equal(again.split('\n').filter(line => line.includes('%%vam-q:')).length, 4);
  assert.ok(again.indexOf('只有一句新的原句在這裡') < again.indexOf('其中巷弄店面租金'));
  // The same sentence found again is not written twice.
  const same = quotes.setSourceQuotes(out, new Map([[URL_A, [sentences[1]]]]), 'zh-TW');
  assert.equal(same.split('\n').filter(line => line.includes('其中巷弄店面租金')).length, 1);
  assert.equal(same.split('\n').filter(line => line.includes('%%vam-q:')).length, 3);
  assert.equal(quotes.setSourceQuotes(again, new Map(), 'zh-TW'), again);
});

test('noteNumbers and the proofread text leave the program quotes out; a quote the user changed is their text', () => {
  const out = quotes.setSourceQuotes(NOTE(), new Map([[URL_A, ['大安區一樓店面平均月租為每坪 3,200 元，較上季微升 1.6%。']]]), 'zh-TW');
  assert.ok(!noteNumbers(out).has('1.6'));
  assert.ok(!step.proofBody(out).includes('原文'));
  assert.ok(!step.noteSourceText(out).includes('原文'));
  const edited = out.replace('微升 1.6%', '微升 1.7%');
  // Still a marked line in the sources: its numbers are a page's, not the note's claims (evidence-tokens.ts matches the mark alone).
  assert.ok(!noteNumbers(edited).has('1.7'));
  assert.equal(quotes.splitSourceQuotes(edited).quotes.size, 0);
  assert.equal(quotes.withoutSourceQuotes(edited), edited);
  // The same line under another source is not the program's either: the hash binds it to its address.
  const moved = out.replace(`[^1]: [租金季報](${URL_A})`, '[^1]: [Other](https://other.example.org/x)');
  assert.equal(quotes.splitSourceQuotes(moved).quotes.size, 0);
});

test('a rewrite: the quotes are taken out, go back under the source the reply still cites, and die with a deleted source', () => {
  const out = quotes.setSourceQuotes(NOTE(), new Map([[URL_A, ['大安區一樓店面平均月租為每坪 3,200 元，較上季微升 1.6%。']]]), 'zh-TW');
  const split = quotes.splitSourceQuotes(out);
  assert.equal(split.text, NOTE());
  // The reply renumbers the footnotes: the quote follows the address, not the number.
  const reply = ['新的內文[^1][^2]。', '', '### 來源', '', '[^1]: [咖啡調查](https://coffee.example.tw/survey)', `[^2]: 租金季報 ${URL_A}`, '', '### 其他', 'x'].join('\n');
  const back = quotes.attachSourceQuotes(reply, split.quotes);
  const lines = back.split('\n');
  const at = lines.findIndex(line => line.startsWith('[^2]:'));
  assert.ok(lines[at + 1].includes('%%vam-q:'));
  assert.equal(quotes.splitSourceQuotes(back).quotes.size, 1, 'still the program\'s after the move');
  const gone = quotes.attachSourceQuotes('只剩[^1]。\n\n[^1]: [咖啡調查](https://coffee.example.tw/survey)', split.quotes);
  assert.ok(!gone.includes('%%vam-q:'));
  // A quote line the model copied into its reply is dropped before the program's go back.
  const copied = quotes.attachSourceQuotes(quotes.splitSourceQuotes(out).text, new Map());
  assert.ok(!copied.includes('%%vam-q:'));
});

test('the proofread reply: only an ok fact on one read web page that its sentence cites yields a candidate', () => {
  const parts = ['', `大安區一樓店面平均月租每坪約 3,200 元[^1]。精品咖啡店每坪月營收常見 1.5 萬元[^1][^2]。`];
  const lookup = ['', `${parts[1]}\n\n[^1]: [租金季報](${URL_A})\n[^2]: [調查](https://coffee.example.tw/survey)`];
  const citations = noteCitations({ parts, notes: lookup, lookup, documents: [] });
  const sources = [
    { id: 'S1', url: URL_A, status: 'read', text: PAGE },
    { id: 'S2', url: 'https://coffee.example.tw/survey', status: 'cut', text: '' }
  ];
  const check = over => ({ id: 'C1', kind: 'number', chapter: 2, quote: '大安區一樓店面平均月租每坪約 3,200 元', verdict: 'ok', problem: '', fixable: false, why: '', suggestion: '', sources: ['S1'], ...over });
  const raw = checks => ({ checks, prior: [], sourceQuotes: new Map(checks.map(item => [item.id, '大安區一樓店面平均月租為每坪 3,200 元'])) });
  const got = step.reviewNoteProof(raw([check()]), parts, sources, citations).quotes;
  assert.deepEqual(plain(got.map(item => [item.url, item.copied])), [[URL_A, '大安區一樓店面平均月租為每坪 3,200 元']]);
  assert.equal(step.reviewNoteProof(raw([check({ verdict: 'unverifiable' })]), parts, sources, citations).quotes.length, 0);
  assert.equal(step.reviewNoteProof(raw([check({ sources: ['S1', 'S2'] })]), parts, sources, citations).quotes.length, 0);
  assert.equal(step.reviewNoteProof(raw([check({ sources: ['S2'], quote: '精品咖啡店每坪月營收常見 1.5 萬元' })]), parts, sources, citations).quotes.length, 0, 'a cut page backs no quote');
  assert.equal(step.reviewNoteProof(raw([check({ kind: 'fluency' })]), parts, sources, citations).quotes.length, 0);
});

test('chooseSourceQuotes: checked against the page, in the order of the note, a worked-out number has none', () => {
  const body = '甲句 3,200 元[^1]。乙句六至七成[^1]。推算月租約 6.4 萬元[^1]。';
  const candidate = (claim, copied) => ({ chapter: 2, claim, url: URL_A, page: PAGE, copied });
  const chosen = quotes.chooseSourceQuotes([
    candidate('乙句六至七成', '其中巷弄店面租金約為主要幹道的六至七成。'),
    candidate('甲句 3,200 元', '大安區一樓店面平均月租為每坪 3,200 元'),
    candidate('推算月租約 6.4 萬元', '大安區一樓店面平均月租為每坪 3,200 元'),
    candidate('甲句 3,200 元', '這句不在網頁上，只是意思相近而已。')
  ], ['', body]);
  assert.deepEqual(plain([...chosen]), [[URL_A, ['大安區一樓店面平均月租為每坪 3,200 元，較上季微升 1.6%。', '其中巷弄店面租金約為主要幹道的六至七成。']]]);
});

test('an illustrated book does not carry the quotes', () => {
  const out = quotes.setSourceQuotes(NOTE(), new Map([[URL_A, ['大安區一樓店面平均月租為每坪 3,200 元，較上季微升 1.6%。']]]), 'zh-TW');
  assert.ok(!cleanBookForReader(out).includes('原文'));
  assert.equal(cleanBookForReader(out), cleanBookForReader(NOTE()));
});

test('the English note writes its own label', () => {
  const line = quotes.sourceQuoteLine('en', URL_A, 'Rents rose 3.5% in 2026.', true);
  assert.match(line, /^ {4}Original: "Rents rose 3\.5% in 2026\." \[Open page\]\(https:\/\/rent\.example\.tw\/2026-q2#:~:text=[^)\s]+\) %%vam-q:[0-9a-f]{8}%%$/);
});

// ---- Step 2: the writer hands in the sentence when it cites; the program checks every cited page it may fetch -----------------
const sourcesMod = load('core/steps/research-proof/sources.ts');
const { parseSourceQuotes } = load('core/steps/task/parse.ts');
const URL_B = 'https://coffee.example.tw/survey';

test('the writer\'s sentences: only https, one line, clipped in number; nothing else of the reply is taken', () => {
  assert.deepEqual(plain(parseSourceQuotes([
    { url: ` ${URL_A} `, quote: ' 大安區一樓店面平均月租為每坪 3,200 元 ' },
    { url: 'http://plain.example.org/a', quote: 'not https' },
    { url: URL_A, quote: 'two\nlines' },
    { url: URL_A, quote: 'x'.repeat(501) },
    { url: URL_A },
    'junk'
  ])), [{ url: URL_A, quote: '大安區一樓店面平均月租為每坪 3,200 元' }]);
  assert.deepEqual(plain(parseSourceQuotes(null)), []);
  assert.equal(parseSourceQuotes(Array.from({ length: 80 }, () => ({ url: URL_A, quote: 'a sentence here' }))).length, 60);
});

test('chooseWriterQuotes: a writer sentence is kept only when it stands word for word in the fetched page, as the page writes it', () => {
  const pageOf = url => (url.split('#')[0] === URL_A ? PAGE : undefined);
  const chosen = quotes.chooseWriterQuotes([
    { url: URL_A, quote: '大安區一樓店面平均月租為每坪3,200元' },
    { url: URL_A, quote: '大安區一樓店面平均月租約每坪 3,200 元' },
    { url: URL_A + '#frag', quote: '空置率方面，大安區一樓店面約 4.8%' },
    { url: URL_B, quote: '一句沒有抓到網頁的原句，不能顯示。' }
  ], pageOf);
  assert.deepEqual(plain([...chosen]), [[URL_A, ['大安區一樓店面平均月租為每坪 3,200 元，較上季微升 1.6%。', '空置率方面，大安區一樓店面約 4.8%，低於全市平均。']]]);
});

test('mergeSourceQuotes: the proofreader\'s first, then the writer\'s, each sentence once, at most three per address', () => {
  const merged = quotes.mergeSourceQuotes(new Map([[URL_A, ['a1', 'a2']]]), new Map([[URL_A + '#x', ['a2', 'a3', 'a4']], [URL_B, ['b1']]]));
  assert.deepEqual(plain([...merged]), [[URL_A, ['a1', 'a2', 'a3']], [URL_B, ['b1']]]);
});

const TWO = () => ['甲[^1]乙[^2]。', '', '### 來源', '', `[^1]: [租金季報](${URL_A})`, `[^2]: [調查](${URL_B})`, '', '### 其他', 'x'].join('\n');

test('a cited page with no sentence says so and why; a sentence of an earlier check is not covered; a new sentence replaces the line', () => {
  const out = quotes.setSourceQuotes(TWO(), new Map(), 'zh-TW', new Map([[URL_A, 'unread'], [URL_B, 'unmatched']]));
  const lines = out.split('\n');
  assert.match(lines[lines.findIndex(l => l.startsWith('[^1]:')) + 1], /^ {4}原文：沒有找到（網頁打不開，或不是一般網頁） %%vam-q:[0-9a-f]{8}%%$/);
  assert.match(lines[lines.findIndex(l => l.startsWith('[^2]:')) + 1], /^ {4}原文：沒有找到（網頁上沒有逐字相同的句子） %%vam-q:[0-9a-f]{8}%%$/);
  // The line is the program's: out of the proofread text and the note's numbers, and taken out before a rewrite.
  assert.equal(quotes.splitSourceQuotes(out).text, TWO());
  assert.ok(!step.proofBody(out).includes('沒有找到'));
  // A later run finds the sentence: it takes the line's place.
  const found = quotes.setSourceQuotes(out, new Map([[URL_A, ['大安區一樓店面平均月租為每坪 3,200 元，較上季微升 1.6%。']]]), 'zh-TW', new Map([[URL_B, 'unmatched']]));
  assert.equal(found.split('\n').filter(l => l.includes('沒有找到')).length, 1);
  assert.ok(found.includes('原文：「大安區'));
  // A later run that finds none keeps the sentence an earlier run found in the page.
  const kept = quotes.setSourceQuotes(found, new Map(), 'zh-TW', new Map([[URL_A, 'unread']]));
  assert.equal(kept, found);
  assert.match(quotes.sourceQuoteMissingLine('en', URL_A, 'unmatched'), /^ {4}Original: not found \(no sentence on the page matches word for word\) %%vam-q:/);
});

test('missingSourceQuotes: every cited page this run used gets a result; one it did not use, or past the fetch limit, gets none', () => {
  const sources = [
    { id: 'S1', url: URL_A, status: 'read', text: PAGE, page: PAGE },
    { id: 'S2', url: URL_B, status: 'unreadable', text: '', page: '' },
    { id: 'S3', url: 'https://late.example.org/a', status: 'unreadable', text: '' },
    { id: 'S4', url: 'https://old.example.org/a', status: 'unreadable', text: '' },
    { id: 'S5', url: 'https://more.example.org/a', status: 'unreadable', text: '' },
    { id: 'S6', url: 'https://127.0.0.1/a', status: 'unreadable', text: '' }
  ];
  const fetched = new Map([['https://late.example.org/a', 'late page text']]);
  const pageOf = url => sources.find(s => s.url === url)?.page ?? fetched.get(url);
  const allowed = [URL_A, URL_B, 'https://late.example.org/a', 'https://more.example.org/a', 'https://127.0.0.1/a'];
  const missing = quotes.missingSourceQuotes(sources, new Map([[URL_A, ['s']]]), allowed, pageOf);
  assert.deepEqual(plain([...missing]), [[URL_B, 'unread'], ['https://late.example.org/a', 'none'], ['https://127.0.0.1/a', 'unread']], 'a read page nobody handed a sentence in for is "none", not a page without the sentence');
  // The sentence was handed in (by the writer or the look-up) for that address and is not in the page: that is "unmatched".
  const handed = quotes.missingSourceQuotes(sources, new Map([[URL_A, ['s']]]), allowed, pageOf, [{ url: 'https://late.example.org/a#x', quote: 'q' }]);
  assert.equal(handed.get('https://late.example.org/a'), 'unmatched');
  assert.match(quotes.sourceQuoteMissingLine('zh-TW', URL_A, 'none'), /沒有附原句/);
});

test('fetchQuotePages fetches only the cited pages the proofread did not, that the run used, https and allowed; never throws', async () => {
  const asked = [];
  const fetch = async request => {
    asked.push(request.url);
    if (request.url.includes('boom')) throw new Error('down');
    return { status: 200, url: request.url, headers: { 'content-type': 'text/plain' }, text: `text of ${request.url}` };
  };
  const sources = [
    { id: 'S1', url: URL_A, status: 'read', text: 'x', page: 'x' },
    { id: 'S2', url: 'https://more.example.org/a', status: 'unreadable', text: '' },
    { id: 'S3', url: 'https://boom.example.org/a', status: 'unreadable', text: '' },
    { id: 'S4', url: 'https://unused.example.org/a', status: 'unreadable', text: '' },
    { id: 'S5', url: 'http://plain.example.org/a', status: 'unreadable', text: '' },
    { id: 'S6', path: 'Notes/a.md', status: 'read', text: 'doc' }
  ];
  const allowed = [URL_A, 'https://more.example.org/a', 'https://boom.example.org/a', 'http://plain.example.org/a'];
  const pages = await sourcesMod.fetchQuotePages(sources, { allowed, fetch, parseHtml: x => x });
  assert.deepEqual(asked.sort(), ['https://boom.example.org/a', 'https://more.example.org/a']);
  assert.deepEqual(plain([...pages].sort()), [['boom.example.org/a', ''], ['more.example.org/a', 'text of https://more.example.org/a']]);
  const many = Array.from({ length: 50 }, (_, i) => ({ id: `S${i}`, url: `https://m.example.org/${i}`, status: 'unreadable', text: '' }));
  const at = { now: 0, max: 0 };
  const slow = async request => { at.now++; at.max = Math.max(at.max, at.now); await new Promise(r => setTimeout(r, 1)); at.now--; return { status: 200, url: request.url, headers: { 'content-type': 'text/plain' }, text: 'p' }; };
  const got = await sourcesMod.fetchQuotePages(many, { allowed: many.map(s => s.url), fetch: slow, parseHtml: x => x });
  assert.equal(got.size, sourcesMod.QUOTE_MAX_PAGES);
  assert.ok(at.max <= sourcesMod.QUOTE_FETCH_AT_ONCE);
});

test('fetchProofSources keeps each fetched page whole for the sentences, also one too long to send', async () => {
  const urls = ['https://example.org/short', 'https://example.org/long'];
  const fetch = async request => ({ status: 200, url: request.url, headers: { 'content-type': 'text/plain' }, text: request.url.endsWith('long') ? 'y'.repeat(200_000) : 'short page text' });
  const text = urls.map(url => `Claim. [a](${url})`).join('\n\n');
  const got = await sourcesMod.fetchProofSources({ parts: [], citations: noteCitations({ parts: ['', text], notes: ['', text], lookup: ['', text], documents: [] }), allowed: urls, fetch, parseHtml: x => x });
  assert.deepEqual(plain(got.map(s => [s.status, s.page.length])), [['read', 15], ['cut', 200_000]]);
});

test('the editor hides the mark of a quote line only: an indented line ending in a mark', () => {
  const line = quotes.sourceQuoteMissingLine('zh-TW', URL_A, 'unread');
  const mark = quotes.sourceQuoteMark(line);
  assert.ok(mark && line.slice(mark.from).trim().startsWith('%%vam-q:') && mark.to === line.length);
  assert.ok(!line.slice(0, mark.from).includes('%%'));
  assert.equal(quotes.sourceQuoteMark('not indented %%vam-q:1a2b3c4d%%'), undefined);
  assert.equal(quotes.sourceQuoteMark('    no mark here'), undefined);
});

test('a standard or deep web research asks for the sentences when it cites; quick, local, look-up and search-only runs do not', () => {
  const { taskPrompt } = load('core/steps/task/render.ts');
  const { taskResponseShape } = load('core/steps/task/schemas.ts');
  const ctx = extra => ({ title: 'T', summary: '', rules: '', detail: '', task: 'x', ancestors: '', sourceContext: '', mode: 'task', researchMode: 'research', researchDepth: 'normal', visualMode: 'off', ...extra });
  for (const language of ['zh-TW', 'en']) {
    const marker = '"sourceQuotes"';
    for (const depth of ['normal', 'deep']) {
      assert.ok(taskPrompt(ctx({ researchDepth: depth }), language).includes(marker), `${language} ${depth}`);
      assert.ok('sourceQuotes' in taskResponseShape(ctx({ researchDepth: depth }), language).schema.properties);
    }
    for (const extra of [{ researchDepth: 'fast' }, { researchMode: 'local' }, { searchOnly: true }, { lookup: { text: 'x', webEvents: [] } }, { mode: 'synthesize' }]) {
      assert.ok(!taskPrompt(ctx(extra), language).includes(marker), `${language} ${JSON.stringify(extra)}`);
      assert.equal('sourceQuotes' in (taskResponseShape(ctx(extra), language).schema.properties ?? {}), false);
    }
  }
  assert.equal(taskResponseShape(ctx({}), 'en').schema.required.includes('sourceQuotes'), false, 'optional: a reply without it is still a reply');
});

// Long sources, as in a live run: a footnote of about 1,000 characters with its quote lines, the next `[^n]:` straight under it, is read by
// Obsidian as one definition. The program's block is followed by a blank line, and it takes that line with it.
const LONG = 'https://long.example.tw/a?' + 'q=1&'.repeat(120);
const LONG_NOTE = () => ['甲[^1]乙[^2]丙[^3]。', '', '### 來源', '', `[^1]: [長來源](${LONG})`, `[^2]: [調查](${URL_B})`, `[^3]: [租金季報](${URL_A})`, '', '### 其他', 'x'].join('\n');
const SENTENCE = '大安區一樓店面平均月租為每坪 3,200 元，較上季微升 1.6%。其中巷弄店面租金約為主要幹道的六至七成，空置率約 4.8%。';
const LONG_FRESH = () => new Map([[LONG, [SENTENCE, SENTENCE + '甲', SENTENCE + '乙']], [URL_B, [SENTENCE]], [URL_A, [SENTENCE]]]);
const definitionStarts = text => text.split('\n').flatMap((line, at) => (/^\[\^\d+\]:/.test(line) ? [at] : []));

test('every definition after a quote block starts after a blank line, for sentences and for the no-sentence lines', () => {
  const out = quotes.setSourceQuotes(LONG_NOTE(), LONG_FRESH(), 'zh-TW');
  const lines = out.split('\n');
  const first = lines.slice(definitionStarts(out)[0], definitionStarts(out)[1]).join('\n');
  assert.ok(first.length > 1000, 'as long as the live sources');
  for (const at of definitionStarts(out).slice(1)) assert.equal(lines[at - 1], '', lines[at]);
  const none = quotes.setSourceQuotes(TWO(), new Map(), 'zh-TW', new Map([[URL_A, 'none'], [URL_B, 'unread']]));
  const noneLines = none.split('\n');
  for (const at of definitionStarts(none).slice(1)) assert.equal(noneLines[at - 1], '', noneLines[at]);
  // The last definition, with nothing under it, gets no blank line of its own.
  const tail = quotes.setSourceQuotes('甲[^1]。\n\n[^1]: [租金季報](' + URL_A + ')', new Map([[URL_A, [SENTENCE]]]), 'zh-TW');
  assert.ok(!tail.endsWith('\n'));
});

test('writing again changes nothing more, and taking the quotes out gives the note back without the program\'s blank lines', () => {
  const out = quotes.setSourceQuotes(LONG_NOTE(), LONG_FRESH(), 'zh-TW');
  assert.equal(quotes.setSourceQuotes(out, LONG_FRESH(), 'zh-TW'), out);
  assert.equal(quotes.setSourceQuotes(quotes.setSourceQuotes(out, LONG_FRESH(), 'zh-TW'), new Map(), 'zh-TW', new Map([[LONG, 'none']])), out);
  assert.equal(quotes.splitSourceQuotes(out).text, LONG_NOTE());
  assert.equal(quotes.withoutSourceQuotes(out), LONG_NOTE());
  const back = quotes.attachSourceQuotes(quotes.splitSourceQuotes(out).text, quotes.splitSourceQuotes(out).quotes);
  assert.equal(back, out);
  // A blank line the user had there is not doubled.
  const spaced = LONG_NOTE().replace('\n[^2]:', '\n\n[^2]:');
  const spacedOut = quotes.setSourceQuotes(spaced, LONG_FRESH(), 'zh-TW');
  assert.ok(!spacedOut.includes('\n\n\n'));
  assert.equal(quotes.setSourceQuotes(spacedOut, LONG_FRESH(), 'zh-TW'), spacedOut);
});

test('the quote blocks and the blank lines leave the numbers, the proofread text and the book clean', () => {
  const out = quotes.setSourceQuotes(LONG_NOTE(), LONG_FRESH(), 'zh-TW');
  assert.equal(step.proofBody(out), step.proofBody(LONG_NOTE()));
  assert.deepEqual([...noteNumbers(out)], [...noteNumbers(LONG_NOTE())]);
  assert.equal(step.noteSourceText(out), step.noteSourceText(LONG_NOTE()));
  assert.equal(cleanBookForReader(out), cleanBookForReader(LONG_NOTE()));
});

test('a note written before the blank line (no blank under the quote blocks) is mended by the next write', () => {
  const out = quotes.setSourceQuotes(LONG_NOTE(), LONG_FRESH(), 'zh-TW');
  const old = out.split('\n').filter((line, at, all) => !(line === '' && /^\[\^\d+\]:/.test(all[at + 1] ?? '') && /%%vam-q:/.test(all[at - 1] ?? ''))).join('\n');
  assert.notEqual(old, out);
  assert.equal(quotes.splitSourceQuotes(old).text, LONG_NOTE());
  assert.equal(quotes.setSourceQuotes(old, LONG_FRESH(), 'zh-TW'), out);
  assert.equal(quotes.setSourceQuotes(old, new Map(), 'zh-TW', new Map([[URL_A, 'none']])), out);
});

const gapNote = lines => lines.join('\n');
const SRC_A = 'https://rent.example.tw/2026-q2';
const SRC_B = 'https://news.example.tw/rent';
// The fetched page of an address: what the number check looks in (the quoted sentences are only part of it).
let PAGES = {};
const withQuote = (note, url, sentences, page = sentences.join('\n')) => {
  PAGES[url] = page;
  return quotes.setSourceQuotes(note, new Map([[url, sentences]]), 'zh-TW');
};
const { markNumberGaps: markGaps } = load('core/source-number-check.ts');
const markNumberGaps = (note, language) => markGaps(note, language, url => PAGES[url]);
const gapLines = text => text.split('\n').filter(line => /^ +核對/.test(line));

test('number check: a number the cited page sentences lack is named under that source; one they hold is not', () => {
  PAGES = {};
  let note = gapNote(['大安區店面平均月租每坪 3,200 元[^1]。空置率約 4.8%，租金為 8,000 元[^1]。', '', '### 來源', '', `[^1]: [季報](${SRC_A})`]);
  note = withQuote(note, SRC_A, ['大安區一樓店面平均月租為每坪 3,200 元，空置率約 4.8%。']);
  const out = markNumberGaps(note, 'zh-TW');
  assert.equal(gapLines(out).length, 1);
  assert.match(gapLines(out)[0], /^ {4}核對：正文的 8,000 在這個來源的網頁上找不到 %%vam-q:[0-9a-f]{8}%%$/);
  // The note itself is untouched, and the line goes out with the other program lines.
  assert.equal(quotes.splitSourceQuotes(out).text, quotes.splitSourceQuotes(note).text);
  assert.ok(!noteNumbers(out).has('4.8') || noteNumbers(note).has('4.8'));
  // Again: nothing more changes. After the number is gone from the note, the line goes.
  assert.equal(markNumberGaps(out, 'zh-TW'), out);
  const fixed = out.replace('，租金為 8,000 元', '');
  assert.equal(gapLines(markNumberGaps(fixed, 'zh-TW')).length, 0);
});

test('number check: units and spellings are one amount (3.2千, 三成, 28萬, ％), a worked-out number and a source without sentences are left alone', () => {
  PAGES = {};
  let note = gapNote(['月租 3,200 元，空置約三成，總額 28 萬元[^1]。', '合計 99 元，為推算值[^1]。', '另有 7,777 元[^2]。', '', '### 來源', '', `[^1]: [A](${SRC_A})`, `[^2]: [B](${SRC_B})`]);
  note = withQuote(note, SRC_A, ['平均月租 3.2 千元，空置率 30％，總額為 280,000 元。']);
  note = quotes.setSourceQuotes(note, new Map(), 'zh-TW', new Map([[SRC_B, 'unmatched']]));
  const out = markNumberGaps(note, 'zh-TW');
  assert.equal(gapLines(out).length, 0, gapLines(out).join('\n'));
});

test('number check: a sentence citing two sources is fine when either holds the number; a citation after the full stop belongs to its sentence', () => {
  PAGES = {};
  let note = gapNote(['甲為 500 元，乙為 600 元。[^1][^2] 丙為 700 元。[^2]', '', '### 來源', '', `[^1]: [A](${SRC_A})`, `[^2]: [B](${SRC_B})`]);
  note = withQuote(note, SRC_A, ['甲為 500 元。']);
  note = withQuote(note, SRC_B, ['乙為 600 元，丁為 700 元。']);
  assert.equal(gapLines(markNumberGaps(note, 'zh-TW')).length, 0);
  const missing = note.replace('丙為 700 元', '丙為 701 元');
  const out = markNumberGaps(missing, 'zh-TW');
  assert.match(gapLines(out).join('\n'), /701/);
  assert.equal(gapLines(out).length, 1);
});

test('number check: a table column whose header names the unit (萬人次) holds its bare numbers in that unit, or as written', () => {
  PAGES = {};
  let note = gapNote(['| 年 | 運量（萬人次） | 備註 |', '| --- | --- | --- |', '| 2019 | 320.6[^1] | 第 3 季 |', '| 2020 | 210.2[^1] | |', '| 2021 | 77.7[^1] | |', '', '### 來源', '', `[^1]: [A](${SRC_A})`]);
  note = withQuote(note, SRC_A, ['總運量為320.6萬餘人次。'], '總運量為320.6萬餘人次，日運量2,101,700人次，另有 77.7 個站。');
  const out = markNumberGaps(note, 'zh-TW');
  assert.equal(gapLines(out).length, 0, gapLines(out).join('\n'));
  // A number the page has in no unit is still named, as the cell writes it.
  const wrong = note.replace('| 320.6[^1]', '| 330.6[^1]');
  assert.match(gapLines(markNumberGaps(wrong, 'zh-TW')).join('\n'), /330\.6/);
});

test('number check: Chinese numerals are numbers (三成五, 百分之五點四二, 三萬五千, 6千5百, 一半, 十二)', () => {
  PAGES = {};
  let note = gapNote(['占比由三成五降到 5.42%，約 35,000 輛，單價 6,500 元，租金為一樓的 50%，共 12 間[^1]。', '', '### 來源', '', `[^1]: [A](${SRC_A})`]);
  note = withQuote(note, SRC_A, ['二○一九年逾三成五、約三萬五千輛，降至百分之五點四二；單價約6千5百元，樓上的租金只有一樓的一半，共十二間。']);
  assert.equal(gapLines(markNumberGaps(note, 'zh-TW')).length, 0, gapLines(markNumberGaps(note, 'zh-TW')).join('\n'));
  // And the note may write them in Chinese too; a wrong one is still named.
  const chinese = gapNote(['占比三成五，百分之五點四二，約三萬五千輛，6千5百元，一半，十二間[^1]。', '', '### 來源', '', `[^1]: [A](${SRC_A})`]);
  assert.equal(gapLines(markNumberGaps(withQuote(chinese, SRC_A, ['占比35%，5.42%，35,000 輛，6,500 元，50%，12 間。']), 'zh-TW')).length, 0);
  PAGES = {};
  const wrong = gapNote(['占比三成六[^1]。', '', '### 來源', '', `[^1]: [A](${SRC_A})`]);
  assert.match(gapLines(markNumberGaps(withQuote(wrong, SRC_A, ['占比三成五。']), 'zh-TW')).join('\n'), /36/);
});

test('number check: a number held by the sentence quoted under another source it cites is not named', () => {
  PAGES = {};
  let note = gapNote(['占比由 79.4% 降到 57.3%[^1][^2]。', '', '### 來源', '', `[^1]: [A](${SRC_A})`, `[^2]: [B](${SRC_B})`]);
  note = withQuote(note, SRC_A, ['占比降至 57.3%。'], '另一頁沒有這些數字 100');
  // The page of B was not read here; its quoted sentence still holds 79.4.
  note = quotes.setSourceQuotes(note, new Map([[SRC_B, ['2021 年占比 79.4%。']]]), 'zh-TW');
  delete PAGES[SRC_B];
  assert.equal(gapLines(markNumberGaps(note, 'zh-TW')).length, 0, gapLines(markNumberGaps(note, 'zh-TW')).join('\n'));
});

test('number check: English sentences with the footnote right after the full stop are separate sentences', () => {
  PAGES = {};
  let note = gapNote(['A costs 500 dollars.[^1] B costs 600 dollars.[^2] C costs 2.5 dollars."[^1]', '', '### Sources', '', `[^1]: [A](${SRC_A})`, `[^2]: [B](${SRC_B})`]);
  PAGES[SRC_A] = 'It costs 600 dollars and 2.5 dollars.';
  PAGES[SRC_B] = 'It costs 500 dollars.';
  note = quotes.setSourceQuotes(note, new Map([[SRC_A, ['It costs 600 dollars and 2.5 dollars.']], [SRC_B, ['It costs 500 dollars.']]]), 'en');
  const out = markNumberGaps(note, 'en');
  const lines = out.split('\n').filter(line => /^ +(Check|核對)/.test(line));
  // Pooled into one sentence, every number would be found in one of the two sources and nothing would be named.
  assert.equal(lines.length, 2, lines.join('\n'));
  assert.match(lines.join('\n'), /500/);
  assert.match(lines.join('\n'), /600/);
  assert.doesNotMatch(lines.join('\n'), /2\.5/);
});

test('number check: a source that lists two pages names the site on its lines', () => {
  PAGES = {};
  let note = gapNote(['甲 111 元[^1]。', '', '### 來源', '', `[^1]: [A](${SRC_A}) 與 [B](${SRC_B})`]);
  note = withQuote(note, SRC_B, ['乙為 222 元，丙為 333 元。']);
  note = withQuote(note, SRC_A, ['甲為 444 元，其餘不詳。']);
  assert.ok(note.includes('原文（news.example.tw）：「乙為'), note);
  assert.ok(note.includes('原文（rent.example.tw）：「甲為'));
  const out = markNumberGaps(note, 'zh-TW');
  assert.equal(gapLines(out).length, 2);
  assert.ok(gapLines(out).every(line => /核對（(?:rent|news)\.example\.tw）/.test(line)));
});

test('number check: a long note as written by a real run keeps every source and line, and the check lines hide with the other marks', () => {
  PAGES = {};
  const body = [];
  const defs = [];
  let note;
  for (let i = 1; i <= 12; i++) {
    body.push(`- 第 ${i} 項：月租中位數約 ${1000 + i} 元，另有 ${i + 50}% 的店面空置[^${i}]。`);
    defs.push(`[^${i}]: [來源 ${i}](https://s${i}.example.tw/page) ${'補充說明'.repeat(60)}`, `[^${i}b]: unused`);
  }
  note = [body.join('\n'), '', '### 來源', '', ...defs.filter((_, at) => at % 2 === 0)].join('\n');
  for (let i = 1; i <= 12; i++) note = withQuote(note, `https://s${i}.example.tw/page`, [`月租中位數約 ${1000 + i} 元。`, `店面空置率不詳。`]);
  const out = markNumberGaps(note, 'zh-TW');
  assert.equal(gapLines(out).length, 12);
  assert.equal(out.split('\n').filter(l => /^\[\^\d+\]:/.test(l)).length, 12);
  for (const line of gapLines(out)) assert.ok(quotes.sourceQuoteMark(line));
  assert.equal(quotes.splitSourceQuotes(out).text, quotes.splitSourceQuotes(note).text);
  // The update puts the earlier sentences back in too and the check is worked out again.
  const again = quotes.setSourceQuotes(out, new Map([['https://s1.example.tw/page', ['新的一句 99 元。']]]), 'zh-TW');
  assert.equal(gapLines(again).length, 0, 'the check lines of an earlier run are not carried over');
  assert.equal(gapLines(markNumberGaps(again, 'zh-TW')).length, 12);
});

// The cases below are the kinds of false and true alarms found in a real run (assets/leon/2026-12-20-source-quotes-live5/check-lines.txt).
const gapBody = (...defs) => gapNote(['', '### 來源', '', ...defs]);
const noteWith = (text, pages) => {
  PAGES = {};
  let note = gapNote([text, '', '### 來源', '', `[^1]: [A](${SRC_A})`, `[^2]: [B](${SRC_B})`]);
  for (const [url, page] of Object.entries(pages)) {
    PAGES[url] = page;
    note = quotes.setSourceQuotes(note, new Map([[url, [page.split('\n')[0]]]]), 'zh-TW');
  }
  return note;
};

test('number check: a year, a date, a month, a quarter and a Republic year are no quantity (the page says 今年), and never shown as 2,026', () => {
  const note = noteWith(
    '2026 年上半年店面最高為每坪 9,798 元[^1]。(2026-08 更新) 租金為 109 年的兩倍，116年至119年間，6 月掛牌，2026 第 2 季[^1]。報導於 2026[^1]',
    { [SRC_A]: '今年上半年北市店面最高為每坪 9,798 元。' }
  );
  const out = markNumberGaps(note, 'zh-TW');
  assert.equal(gapLines(out).length, 0, gapLines(out).join('\n'));
  assert.doesNotMatch(out, /2,026/);
});

test('number check: another way of writing the same number is found (八公尺, 十二, 九萬, 三成, 9.141 and 9.14)', () => {
  const note = noteWith('巷寬 8 公尺，共 12 家，月租 9 萬元，空置 30%，成長 9.14%[^1]。', {
    [SRC_A]: '巷寬約八公尺，共有十二家店，月租九萬元，空置約三成，成長 9.141%。'
  });
  assert.equal(gapLines(markNumberGaps(note, 'zh-TW')).length, 0, gapLines(markNumberGaps(note, 'zh-TW')).join('\n'));
});

test('number check: a number the quoted sentence lacks but the page has is not named; one the whole page lacks is', () => {
  const note = noteWith('中山站 25 坪店面月租由 9 萬元調至 19 萬元，另有 5,555 元[^1]。', {
    [SRC_A]: '多是採訪個案。\n房仲表示，25 坪店面月租由 9 萬元漲到 19 萬元。'
  });
  const out = markNumberGaps(note, 'zh-TW');
  assert.equal(gapLines(out).length, 1);
  assert.match(gapLines(out)[0], /核對：正文的 5,555 在這個來源的網頁上找不到/);
  // The page has no number but the quoted one: the true gap is named.
  const real = noteWith('25 坪店面月租由 9 萬元調至 19 萬元[^1]。', { [SRC_A]: '多是採訪個案，25 坪店面月租漲幅不小。' });
  assert.match(gapLines(markNumberGaps(real, 'zh-TW'))[0], /正文的 90,000, 190,000 在這個來源的網頁上找不到/);
});

test('number check: a gap is named under the source next to the number; a number on any cited page is no gap', () => {
  const pages = { [SRC_A]: '甲為 500 元。', [SRC_B]: '乙為 600 元。' };
  let note = noteWith('甲為 500 元[^1]，乙為 777 元[^2]。', pages);
  let out = markNumberGaps(note, 'zh-TW');
  assert.equal(gapLines(out).length, 1, gapLines(out).join('\n'));
  assert.ok(out.split('\n').findIndex(line => /^ +核對/.test(line)) > out.split('\n').findIndex(line => line.startsWith('[^2]:')), 'under the second source');
  // 777 is on the first source's page: not a gap, though it stands next to the second.
  note = noteWith('甲為 500 元[^1]，乙為 777 元[^2]。', { ...pages, [SRC_A]: '甲為 500 元，丙為 777 元。' });
  assert.equal(gapLines(markNumberGaps(note, 'zh-TW')).length, 0);
});

test('number check: only the worked-out number of a sentence is left out, the others are still checked; a sum, a ratio and a percent of the sentence are worked out', () => {
  let note = noteWith('合計 99 元，為推算值，另有 4,686 輛[^1]。', { [SRC_A]: '掛牌 4,691 輛。' });
  let out = markNumberGaps(note, 'zh-TW');
  assert.equal(gapLines(out).length, 1);
  assert.match(gapLines(out)[0], /4,686/);
  assert.doesNotMatch(gapLines(out)[0], /99/);
  note = noteWith('月租 9 萬元漲到 19 萬元，漲幅約 111%，兩者相差 10 萬元[^1]。', { [SRC_A]: '月租 9 萬元漲到 19 萬元。' });
  assert.equal(gapLines(markNumberGaps(note, 'zh-TW')).length, 0, gapLines(markNumberGaps(note, 'zh-TW')).join('\n'));
});

test('number check: a decimal is found only at its own precision, never in a whole number of the page', () => {
  const gaps = (text, page) => gapLines(markNumberGaps(noteWith(text, { [SRC_A]: page }), 'zh-TW'));
  // The page has 10 (the count of shops) nearby: 市占率 10.46% is not on it.
  assert.equal(gaps('市占率為 10.46%[^1]。', '共 10 間，市占率 12%。').length, 1);
  assert.match(gaps('市占率為 10.46%[^1]。', '共 10 間。')[0], /10\.46/);
  // The page is more exact than the note: 9.141 is the note's 9.14; the note more exact than the page is not found.
  assert.equal(gaps('年增 9.14%[^1]。', '年增 9.141%。').length, 0);
  assert.equal(gaps('年增 9.141%[^1]。', '年增 9.14%。').length, 1);
  // A whole number of the note may be the page's decimal rounded.
  assert.equal(gaps('年增 9%[^1]。', '年增 9.141%。').length, 0);
});

test('number check: a rounded number is found by the unit and the precision the note writes', () => {
  const gaps = (text, page) => gapLines(markNumberGaps(noteWith(text, { [SRC_A]: page }), 'zh-TW'));
  assert.equal(gaps('掛牌約 16.8 萬輛[^1]。', '累計全年掛牌量達 168,496 輛。').length, 0);
  assert.equal(gaps('日均 145.5 萬人次[^1]。', '日均 1,455,124 人次。').length, 0);
  assert.equal(gaps('月租 2,500–3,200 元[^1]。', '月租 2,529 至 3,193 元。').length, 0);
  assert.equal(gaps('約 3 億人次[^1]。', '合計 2.6 億人次。').length, 0);
  // Not rounded to what the note writes: still named.
  assert.equal(gaps('掛牌約 17.8 萬輛[^1]。', '累計全年掛牌量達 168,496 輛。').length, 1);
  assert.equal(gaps('月租 2,700 元[^1]。', '月租 2,529 元。').length, 1);
  assert.equal(gaps('月租 9 萬元漲到 19 萬元[^1]。', '月租 9 萬元。').length, 1);
});

test('number check: a number on the page of another source the sentence cites is no gap', () => {
  const note = noteWith('甲 500 元[^1]，乙 13,195 輛[^2]。', { [SRC_A]: '甲為 500 元。', [SRC_B]: '乙共 13,195 輛。' });
  assert.equal(gapLines(markNumberGaps(note, 'zh-TW')).length, 0);
});

test('number check: a source whose page was not read is not checked, and up to ten numbers are named', () => {
  const note = noteWith('數字 111 與 222[^1]。', { [SRC_A]: '沒有數字。' });
  assert.equal(markGaps(note, 'zh-TW', () => undefined), note);
  const many = noteWith(`${Array.from({ length: 8 }, (_, i) => 1001 + i * 7).join('、')}[^1]。`, { [SRC_A]: '沒有數字。' });
  assert.doesNotMatch(gapLines(markNumberGaps(many, 'zh-TW')).join(''), /…/);
});

test('a page listed twice says where its sentences are; an earlier quote line without the site gets it', () => {
  PAGES = {};
  let note = gapNote(['甲[^1]，乙[^2]。', '', '### 來源', '', `[^1]: [A](${SRC_A})`, `[^2]: [A 的另一筆](${SRC_A})`]);
  note = quotes.setSourceQuotes(note, new Map([[SRC_A, ['甲為 500 元。']]]), 'zh-TW');
  const lines = note.split('\n');
  assert.match(lines[lines.findIndex(line => line.startsWith('[^2]:')) + 1], /^ +原文：和「A」是同一個網頁/);
  assert.doesNotMatch(lines[lines.findIndex(line => line.startsWith('[^2]:')) + 1], /\[1\]/, 'no footnote number: the reading view numbers them again');
  assert.equal([...quotes.splitSourceQuotes(note).quotes.values()].flat().length, 1, 'the pointer line is not a page sentence');
  assert.equal(quotes.setSourceQuotes(note, new Map([[SRC_A, ['甲為 500 元。']]]), 'zh-TW'), note, 'again: nothing changes');
  // The same source then lists two pages: the earlier line (no site) is written again with it.
  let two = gapNote(['甲[^1]。', '', '### 來源', '', `[^1]: [A](${SRC_A})`]);
  two = quotes.setSourceQuotes(two, new Map([[SRC_A, ['甲為 500 元。']]]), 'zh-TW');
  two = two.replace(`[^1]: [A](${SRC_A})`, `[^1]: [A](${SRC_A}) 與 [B](${SRC_B})`);
  const updated = quotes.setSourceQuotes(two, new Map([[SRC_A, ['乙為 600 元。']]]), 'zh-TW');
  assert.ok(updated.includes('原文（rent.example.tw）：「乙為 600 元。」'), updated);
  assert.ok(updated.includes('原文（rent.example.tw）：「甲為 500 元。」'), updated);
  assert.equal(updated.split('\n').filter(line => /^ +原文：「/.test(line)).length, 0);
});

test('number check: switched off, so the research run writes no 核對 line and an old one is dropped on the next write', () => {
  const check = load('core/source-number-check.ts');
  assert.equal(check.NUMBER_CHECK_ENABLED, false);
  const proof = require('fs').readFileSync(require('path').join(__dirname, '..', 'experiences/visual-map/research-proof.ts'), 'utf8');
  assert.match(proof, /everyPage && NUMBER_CHECK_ENABLED\s*\?\s*markNumberGaps\(/);
  PAGES = {};
  let note = gapNote(['價格 8,000 元[^1]。', '', '### 來源', '', `[^1]: [A](${SRC_A})`]);
  note = withQuote(note, SRC_A, ['價格為 500 元。']);
  const flagged = markNumberGaps(note, 'zh-TW');
  assert.equal(gapLines(flagged).length, 1, 'the checker itself still works when called directly');
  const rewritten = quotes.setSourceQuotes(flagged, new Map([[SRC_A, ['價格為 500 元。']]]), 'zh-TW');
  assert.equal(gapLines(rewritten).length, 0, rewritten);
});
