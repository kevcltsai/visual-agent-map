// The sources the cards of a map cite (core/cited-sources.ts): read out of the notes' text, one row per page. No view, no vault, no AI.
const { test } = require('node:test');
const strict = require('node:assert/strict');
const plain = value => JSON.parse(JSON.stringify(value));
const assert = Object.assign(Object.create(strict), { deepEqual: (a, b, m) => strict.deepEqual(plain(a), plain(b), m) });
const { load } = require('./support-replay.cjs');
const { noteSources, citedSources, matchingSources } = load('core/cited-sources.ts');

const NOTE = [
  '一間店要準備三個月的現金。[^1] 房租不要超過營收的一成五。[^2][^3]',
  '',
  '### 來源',
  '',
  '[^1]: [開店資金怎麼估](https://www.example.com/money/)',
  '    原文：「三個月」 [打開網頁](https://www.example.com/money/#:~:text=abc)',
  '[^2]: [rent.example.org](https://rent.example.org/a/b/9279300)（來源未驗證）',
  '[^3]: [[Vault/租約.md|租約]]%%vam-src:n9:e13f2c5d%%'
].join('\n');
const keys = text => noteSources(text).map(item => item.key);
const card = (id, detail, extra = {}) => ({ id, title: `卡 ${id}`, detail, ...extra });

test('a note: each footnote is one source, with its title, its mark and the sentence that cites it', () => {
  const [money, rent, file, ...rest] = noteSources(NOTE);
  assert.deepEqual(rest, []);
  assert.deepEqual([money.kind, money.title, money.url, money.mark], ['web', '開店資金怎麼估', 'https://www.example.com/money/', undefined]);
  assert.equal(money.quote, '一間店要準備三個月的現金。');
  assert.deepEqual([rent.title, rent.mark, rent.quote], ['', 'unverified', '房租不要超過營收的一成五。']);
  assert.deepEqual([file.kind, file.title, file.path, file.nodeId], ['note', '租約', 'Vault/租約.md', 'n9']);
});

test('what counts: links in the text and in a sources list; what does not: pictures, their credit, code, a video in the text', () => {
  assert.deepEqual(keys('看 [Notion](https://notion.so/x) 的做法。\n\n- [官網](https://a.tw/1)'), ['notion.so/x', 'a.tw/1']);
  assert.deepEqual(keys('![圖](https://a.tw/p.jpg)\n[圖](<https://a.tw/page>)\n\n![圖](https://a.tw/q.jpg)\n來源：[Drumeo](https://drumeo.com/x)'), []);
  assert.deepEqual(keys('```\nhttps://a.tw/1\n```\n`https://a.tw/2`'), []);
  assert.deepEqual(keys('[教學](https://www.youtube.com/watch?v=abc)'), []);
  assert.deepEqual(keys('### 來源\n\n- [教學](https://www.youtube.com/watch?v=abc)'), ['www.youtube.com/watch?v=abc']);
  assert.deepEqual(keys(''), []);
});

test('the words to look for are the sentence as it is shown, also around a link, after a quotation and in a table', () => {
  const quote = text => noteSources(text)[0].quote;
  assert.equal(quote('前一句。店家在[官網](https://a.tw/?q=1)寫了價錢。'), '店家在官網');
  assert.equal(quote('前一句。他說「先等。」[^1]\n\n[^1]: [A](https://a.tw/1)'), '他說「先等。」');
  assert.equal(quote('| 房租 | 一成五。[^1] |\n\n[^1]: [A](https://a.tw/1)'), '一成五。');
  assert.equal(quote('- 前一句（2008）。下一句 3.5 倍。[來源](https://a.tw/x_(1).html) 再一句。'), '下一句 3.5 倍。');
  assert.equal(quote('One. It costs 3.5 dollars. [Source](<https://a.tw/1>)'), 'It costs 3.5 dollars.');
  assert.equal(quote('- 第一點[^1]\n\n[^1]: [A](https://a.tw/1)'), '第一點');
});

test('a source with no page of its own is kept: an outside file, and one the AI could not name', () => {
  const found = noteSources('甲。[^1] 乙 來源待確認：[S4]。丙。\n\n### 來源\n\n[^1]: 外部來源：研究/報告 一.md');
  assert.deepEqual(found.map(item => [item.kind, item.title]).sort(), [['outside', '報告 一'], ['unknown', '來源待確認：[S4]']].sort());
  assert.deepEqual(noteSources('External source: lab/a.md').map(item => item.kind), ['outside'], 'in every note language');
});

test('pages quick research only searched for are never shown as checked', () => {
  const text = '一句話。\n\n### 來源\n\n#### 搜尋到的網頁\n\n快速研究沒有拿這些網頁核對內文，所以分不出哪句話出自哪一頁。要逐項核對，請做「完整研究」。\n\n- [甲](https://a.tw/1)\n- [乙](https://a.tw/2)';
  assert.deepEqual(noteSources(text).map(item => [item.title, item.mark]), [['甲', 'searched'], ['乙', 'searched']]);
});

test('a page the note says could not be read is marked, and only the ones of that sentence', () => {
  const text = '甲漲了 8%（[A](https://a.tw/1)）。（這個來源沒讀到）乙沒有變。[^1] 丙少一半。[^2]（這個來源沒讀到）\n\n[^1]: [B](https://b.tw/1)\n[^2]: [C](https://c.tw/1)';
  assert.deepEqual(noteSources(text).map(item => [item.title, item.mark ?? null]), [['A', 'unread'], ['B', null], ['C', 'unread']]);
});

test('a page the reader is told to compare with is marked, in the words of the note', () => {
  assert.deepEqual(noteSources('變慢。[Apple](https://a.tw/1)（請對照來源）乙（[B](https://b.tw/1)）。（查不到來源）').map(item => item.mark), ['compare', 'unsourced']);
});

test('a doubt about a note, an outside file or an unnamed source is kept too', () => {
  const text = '甲。[^1]（請對照來源）乙。[^2]（這個來源沒讀到）丙，來源待確認：王小明。（查不到來源）\n\n[^1]: [[N/報告]]\n[^2]: 外部來源：研究/一.md';
  assert.deepEqual(noteSources(text).map(item => [item.kind, item.mark]).sort(), [['note', 'compare'], ['outside', 'unread'], ['unknown', 'unsourced']]);
});

test('a short name on a card of another map is looked up from that card', () => {
  const own = { ids: new Set(), paths: new Set(['M/租金.md']), pathOf: (link, from) => (from.startsWith('Other/') ? `Other/${link}.md` : `M/${link}.md`) };
  assert.equal(citedSources([card('a', '[^1]: [[租金]]', { path: 'M/a.md' }), card('r', '[^1]: [[租金]]', { path: 'Other/r.md' })], own).rows.length, 1);
});

test('one note linked in two ways on a card is one source with the doubt of either', () => {
  const own = { ids: new Set(), paths: new Set(), pathOf: () => 'N/報告.md' };
  const { rows } = citedSources([card('a', '甲。[^1]乙。[^2]（請對照來源）\n\n[^1]: [[N/報告]]\n[^2]: [[報告]]')], own);
  assert.deepEqual(rows.map(row => row.cards.map(item => item.mark)), [['compare']]);
});

test('two pages of a site that carry only its name can be told apart', () => {
  const site = text => citedSources([card('a', text)]).rows.map(row => row.site);
  assert.deepEqual(site('[Wikipedia](https://en.wikipedia.org/wiki/Sleep)'), ['en.wikipedia.org/wiki/Sleep']);
  assert.deepEqual(site('[鉅亨](https://news.cnyes.com/1) [鉅亨](https://news.cnyes.com/2)'), ['news.cnyes.com/1', 'news.cnyes.com/2']);
  assert.deepEqual(site('[睡眠要多久](https://a.tw/1)'), ['a.tw']);
});

test('a number the AI gave in one run is a source of that card only', () => {
  assert.equal(citedSources([card('a', '來源待確認：[S4]'), card('b', '來源待確認：[S4]')]).rows.length, 2);
  assert.equal(citedSources([card('a', '來源待確認：王小明'), card('b', '來源待確認：王小明')]).rows.length, 1);
});

test('every note a footnote names counts, also beside words; a short name is the note it leads to', () => {
  assert.deepEqual(noteSources('甲[^1]\n\n[^1]: [[N/一]]，另見 [[N/二|貳]]').map(item => item.title), ['一', '貳']);
  const own = { ids: new Set(), paths: new Set(['Notes/租金.md']), pathOf: path => (path === '租金' ? 'Notes/租金.md' : path === '一' ? 'N/一.md' : path) };
  assert.deepEqual(citedSources([card('a', '[^1]: [[租金]]\n[^2]: [[N/一]]\n[^3]: [[一]]')], own).rows.map(row => row.title), ['一']);
});

test('text after a picture is no credit only because it starts like one', () => {
  assert.deepEqual(keys('![p](https://a.tw/p.jpg)\n\n圖書館統計有三成（[A](https://a.tw/1)）。'), ['a.tw/1']);
});

test('the name in a list of sources wins over longer words in a sentence of another card', () => {
  const { rows } = citedSources([card('a', '看[這一頁很長很長很長的說明文字](https://a.tw/1)'), card('b', '[^1]: [正式標題](https://a.tw/1)')]);
  assert.equal(rows[0].title, '正式標題');
});

test('one row per page: http, a last slash and a passage make no new page; another query does', () => {
  const { rows } = citedSources([
    card('a', 'x [來源](http://e.tw/p) y [E](https://e.tw/p/#:~:text=q)'),
    card('b', '### 來源\n- [真正的標題](https://e.tw/p)\n- [另一頁](https://e.tw/p?id=2)')
  ]);
  assert.deepEqual(rows.map(row => [row.title, row.cards.map(item => item.id)]), [['真正的標題', ['a', 'b']], ['另一頁', ['b']]]);
});

test('the mark belongs to the card that has it, not to the page', () => {
  const { rows } = citedSources([card('a', '[P](https://e.tw/p)（來源未驗證）'), card('b', '[P](https://e.tw/p)')]);
  assert.deepEqual(rows[0].cards.map(item => item.mark ?? null), ['unverified', null]);
});

test('a page known by its site alone shows where on the site it is', () => {
  const { rows } = citedSources([card('a', NOTE)]);
  assert.deepEqual([rows[1].title, rows[1].site], ['rent.example.org/a/b/9279300', 'rent.example.org']);
  assert.equal(rows[0].site, 'example.com');
});

test('a card of this map is no source, also when it was renamed since', () => {
  const cards = [card('c1', '見。[^1][^2]\n\n[^1]: [[Notes/舊名.md|舊名]]%%vam-src:c2:e13f2c5d%%\n[^2]: [[Notes/丙]]'), card('c2', '')];
  const own = { ids: new Set(['c1', 'c2', 'c3']), paths: new Set(['Notes/丙.md']) };
  assert.deepEqual(citedSources(cards, own).rows, []);
  assert.equal(citedSources(cards).rows.length, 2);
});

test('search: title, site or card, traditional and simplified alike', () => {
  const { rows } = citedSources([card('a', NOTE, { title: '開店資金' }), card('b', '[Bean](https://coffee.tw/1)', { title: '豆子' })]);
  const found = query => matchingSources(rows, query).map(row => row.title);
  assert.deepEqual(found('开店资金怎么估'), ['開店資金怎麼估']);
  assert.deepEqual(found('coffee'), ['Bean']);
  assert.deepEqual(found('豆子'), ['Bean']);
  assert.equal(found('').length, rows.length);
  assert.deepEqual(found('沒有這個'), []);
});

test('the line under the pages of a quick research is known by every name that research ever had, so it is taken out of old notes too', () => {
  const { takeSearchedPages } = load('core/steps/task/searched-pages.ts');
  const now = ['淺研究沒有拿這些網頁核對內文，所以分不出哪句話出自哪一頁。要逐句核對，選卡片，按「AI」→「核對」。', '浅研究没有拿这些网页核对内文，所以分不出哪句话出自哪一页。要逐句核对，选卡片，按“AI”→“核对”。', 'Quick research did not check the text against these pages, so it cannot tell which sentence comes from which page. To check it sentence by sentence, select the card and press “AI” → “Check against the web”.', ''];
  const before = ['快速研究沒有拿這些網頁核對內文，所以分不出哪句話出自哪一頁。要逐項核對，請做「完整研究」。', '快速研究没有拿这些网页核对内文，所以分不出哪句话出自哪一页。要逐项核对，请做“完整研究”。'];
  for (const line of [...now, ...before]) assert.equal(takeSearchedPages(`甲。\n\n#### 搜尋到的網頁\n\n${line}\n\n- [乙](https://a.tw/1)`).detail.trim(), '甲。', line);
});
