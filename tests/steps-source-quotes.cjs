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
  assert.ok(lines[at + 4].startsWith('[^2]:'), 'at most three');
  // A second run replaces the program's lines of that address and leaves the others.
  const again = quotes.setSourceQuotes(out, new Map([[URL_A, ['只有一句新的原句在這裡。']]]), 'zh-TW');
  assert.equal(again.split('\n').filter(line => line.includes('%%vam-q:')).length, 1);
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
