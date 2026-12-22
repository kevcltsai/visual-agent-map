// What no page backs in a full research: asked about once more, then confirmed, taken out, or kept and named open (core/unread-recheck.ts).
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { load } = require('./support.cjs');
const { unreadStatements, recheckScope, settleUnread, settleNote } = load('core/unread-recheck.ts');
const { checkClaims } = load('core/claim-check.ts');
const { markUnreadSources } = load('core/number-coverage.ts');

const SHUT = 'https://shut.example.com/a';
const OPEN = 'https://open.example.com/b';
const NEW = 'https://new.example.org/c';
const tag = (text, url = SHUT) => ({ text, url, basis: 'source', from: [] });

/** One full pass: `pages` the program read, `found` what the look-up brought (undefined: it failed). */
function pass({ summary = '', preview, detail, claims = [], pages = {}, doubted = [], checked = [], found, more = {} }) {
  const before = url => pages[url];
  const after = url => pages[url] ?? more[url];
  const verdicts = checkClaims(claims, before);
  const statements = unreadStatements(detail, verdicts, before, doubted);
  const { scope, asked } = recheckScope(detail, statements, 'zh-TW');
  const settled = settleUnread(statements, asked, found, after);
  const out = settleNote({ summary, detail, preview, verdicts, checked, settled, pageOf: after, language: 'zh-TW', date: '2026-12-22', mark: text => markUnreadSources(text, after, 'zh-TW', {}).text });
  return JSON.parse(JSON.stringify({ ...out, scope, settled, statements }));
}
const body = text => text.split('### ')[0];
// Two sourced sentences around the one a test is about.
const LONG = `咖啡店要先選地點。[乙](${OPEN})\n\n租金以外還有人事與原料。[乙](${OPEN})\n\n`;
const pages = { [OPEN]: '咖啡店要先選地點。租金以外還有人事與原料。' };

test('nothing unbacked: nothing is asked, the note stays byte for byte', () => {
  const out = pass({ detail: LONG, pages });
  assert.deepEqual(out.statements, []);
  assert.equal(out.detail, LONG);
  assert.deepEqual(out.open, []);
});

test('another page holds the number: the citation points there, nothing is open', () => {
  const out = pass({
    detail: `${LONG}平均客單價為 185 元。[甲](${SHUT})`, claims: [tag('185 元')], pages,
    found: { facts: [{ url: NEW, fact: '平均客單價為 185 元。', value: '185 元', quote: '客單價平均 185 元' }], notFound: [] },
    more: { [NEW]: '調查顯示客單價平均 185 元，較去年高。' }
  });
  assert.ok(out.detail.includes(`(<${NEW}>)`) && !out.detail.includes(SHUT), out.detail);
  assert.deepEqual(out.open, []);
  assert.equal(out.removed, 0);
});

test('looked for and not found: the number leaves note, summary and preview, and the log names it', () => {
  const out = pass({
    summary: '開店先選地點，也要算好人事與原料。平均客單價為 185 元。', preview: '開店先選地點，也要算好人事與原料。\n\n平均客單價為 185 元。',
    detail: `${LONG}平均客單價為 185 元。[甲](${SHUT})`, claims: [tag('185 元')], pages, checked: ['開店先選地點，也要算好人事與原料。'], found: { facts: [], notFound: ['平均客單價為 185 元'] }
  });
  assert.ok(!body(out.detail).includes('185') && !out.summary.includes('185') && !out.preview.includes('185'), out.detail);
  assert.ok(out.detail.includes('刪掉 1 個找不到來源的數字：185'), out.detail);
  assert.deepEqual(out.open, []);
});

test('a planted false fact with no number is taken out when no page is found, and is open when the look-up says nothing or fails', () => {
  const lie = '台灣所有咖啡店都必須加入公會才能營業。';
  const gone = pass({ detail: `${LONG}${lie}`, pages, doubted: [lie], found: { facts: [], notFound: [lie] } });
  assert.ok(!body(gone.detail).includes('公會') && gone.detail.includes('刪掉 1 句找不到來源的說法：「台灣所有咖啡店都必須加入公會才能營業」'), gone.detail);
  assert.deepEqual(gone.open, []);
  for (const found of [undefined, { facts: [], notFound: [] }]) {
    const kept = pass({ detail: `${LONG}${lie}`, pages, doubted: [lie], found });
    assert.ok(kept.detail.includes(lie));
    assert.deepEqual(kept.open, [lie]);
  }
});

test('a look-up that claims to have found a planted fact is not believed: its passage must stand on the page the program read', () => {
  const lie = '台灣所有咖啡店都必須加入公會才能營業。';
  const facts = [{ url: NEW, fact: lie, value: '必須加入公會', quote: '所有咖啡店都必須加入公會才能營業' }];
  for (const more of [{}, { [NEW]: '咖啡店可以自由選擇是否加入公會。' }]) {
    const out = pass({ detail: `${LONG}${lie}`, pages, doubted: [lie], found: { facts, notFound: [] }, more });
    assert.deepEqual(out.open, [lie]);
  }
  const number = pass({ detail: `${LONG}平均客單價為 185 元。[甲](${SHUT})`, claims: [tag('185 元')], pages, found: { facts: [{ url: NEW, fact: '平均客單價為 185 元。', value: '185 元', quote: '客單價 185 元' }], notFound: [] }, more: { [NEW]: '客單價平均 210 元。' } });
  assert.equal(number.open.length, 1);
});

test('the same page again, a lone small number and a figure in another unit prove nothing: kept and open', () => {
  const again = pass({ detail: `${LONG}平均客單價為 185 元。[甲](${SHUT})`, claims: [tag('185 元')], pages, found: { facts: [{ url: SHUT, fact: '', value: '185 元', quote: '185 元' }], notFound: [] } });
  assert.equal(again.open.length, 1);
  const unit = pass({ detail: `${LONG}市場規模為 148.7 十億美元。[甲](${SHUT})`, claims: [tag('148.7')], pages, found: { facts: [{ url: NEW, fact: '', value: '1,487 億美元', quote: '' }], notFound: ['市場規模為 148.7 十億美元'] }, more: { [NEW]: '規模達 1,487 億美元。' } });
  assert.equal(unit.removed, 0);
  assert.ok(unit.detail.includes('148.7'));
});

test('a table with a number nobody read says which, a wholly unread one says so, and either keeps the card open', () => {
  const table = `| 年度 | 甲店 | 乙店 |\n|---|---|---|\n| 去年 | 185 元 | 342 元 |`;
  const part = pass({ detail: `${LONG}${table}`, claims: [tag('185 元'), tag('342 元', OPEN)], pages: { [OPEN]: `${pages[OPEN]} 乙店 342 元。` } });
  assert.ok(part.detail.includes(`來源沒讀到：185。用之前先打開 [shut.example.com](<${SHUT}>) 核對。`), part.detail);
  assert.deepEqual(part.open, ['去年 185 元 342 元']);
  const whole = pass({ detail: `${LONG}${table}`, claims: [tag('185 元'), tag('342 元')], pages });
  assert.ok(whole.detail.includes('這張表的數字，來源沒讀到。'), whole.detail);
  assert.ok(whole.open.length > 0);
});

test('taking everything out would empty the note: it is kept, marked and open; so is a number an estimate is worked out from', () => {
  const short = pass({ detail: `平均客單價為 185 元。[甲](${SHUT})`, claims: [tag('185 元')], found: { facts: [], notFound: ['平均客單價為 185 元'] } });
  assert.ok(short.detail.includes('185') && short.detail.includes('（這個來源沒讀到）'), short.detail);
  assert.equal(short.open.length, 1);
  const claims = [tag('185 元'), { text: '每月 5,550 元', url: '', basis: 'estimate', from: ['185 元', '30'] }];
  const lean = pass({ detail: `${LONG}平均客單價為 185 元。[甲](${SHUT})\n\n估算每月 5,550 元（由 185 元乘 30 算出）。`, claims, pages, found: { facts: [], notFound: ['平均客單價為 185 元'] } });
  assert.ok(lean.detail.includes('平均客單價為 185 元'));
  assert.ok(lean.open.length > 0);
});

test('in a summary of one line the mark stands before the semicolon, and the mark itself is never listed as an open sentence', () => {
  const out = pass({ summary: '平均客單價為 185 元；其餘資料不足。', detail: `平均客單價為 185 元。[甲](${SHUT})`, claims: [tag('185 元')] });
  assert.equal(out.summary, '平均客單價為 185 元（這個來源沒讀到）；其餘資料不足。');
  assert.ok(out.open.length > 0 && !out.open.some(text => text.includes('沒讀到')), JSON.stringify(out.open));
});

test('a number another read page holds is not taken out with the unread one', () => {
  const out = pass({ detail: `${LONG}北區客單價 185 元。[甲](${SHUT})\n\n南區客單價 185 元。[乙](${OPEN})`, claims: [tag('185 元')], pages: { [OPEN]: `${pages[OPEN]}南區客單價 185 元。` }, found: { facts: [], notFound: ['北區客單價 185 元'] } });
  assert.ok(out.detail.includes('南區客單價 185 元'), out.detail);
});

test('inferences and research limits are neither asked about nor open; a doubted part of a longer sentence is kept', () => {
  const own = '（推論）小店較適合巷弄。';
  const none = pass({ detail: `${LONG}${own}`, pages, doubted: [own], found: { facts: [], notFound: [own] } });
  assert.deepEqual([none.statements.length, none.open.length], [0, 0]);
  const line = '開店要準備資金、人力與設備，而且所有店都必須加入公會。';
  const out = pass({ detail: `${LONG}${line}`, pages, doubted: ['所有店都必須加入公會'], found: { facts: [], notFound: ['所有店都必須加入公會'] } });
  assert.ok(out.detail.includes(line));
  assert.deepEqual(out.open, [line]);
});

test('a right number does not vouch for the words around it, and a summary sentence the proofread passes over is open too', () => {
  // The first two are of a set written by another model that had not seen the rules; right figures, false words.
  for (const lie of ['西門站周邊每坪月租約4,500元，在近一年北捷前十貴店租中排名第三。', '龍山寺站住宅每坪月租1,427元，低於大坪林站的1,372元。'])
    assert.deepEqual(pass({ detail: `${LONG}${lie}`, pages: { [OPEN]: `${pages[OPEN]}西門站店租每坪月租約4,500元。龍山寺站每坪月租1,427元，大坪林站每坪月租1,372元。` } }).open, [lie]);
  assert.deepEqual(pass({ summary: '台灣咖啡店全數獲利。', detail: LONG, pages }).open, ['台灣咖啡店全數獲利。']);
});

test('a fact nobody looked at (no source, no number, the proofread silent) is named open and stays; one the proofread found right, a view and the program\'s own lines are not', () => {
  for (const lie of ['發明人是一位十九世紀的義大利修士。', '專家一致認為這是唯一正確的做法。', 'The inventor was a 19th century monk from Italy.', '收操佔最久。', 'uptogo 頁面 403 打不開，但該站是教育部認證的打鼓教材平台。', '鑑於營業用租約的租金所得免稅，房東開價時會考量下列因素：', '換算下來，每坪約一萬二千元。', '這個假設已經被研究證實。', '來源都認為咖啡有害健康，而且沒有例外，也不需要再查證其他資料。']) {
    const out = pass({ detail: `${LONG}${lie}`, pages });
    assert.deepEqual(out.open, [lie]);
    assert.ok(out.detail.includes(lie));
    assert.deepEqual(pass({ detail: `${LONG}${lie}`, pages, checked: [lie] }).open, []);
  }
  for (const fine of ['（推論）小店較適合巷弄。', 'No new information in this task.', '開店前要準備的有：', '> [!summary] 摘要', '也沒有查到繁體中文來源。', '以上數字來自主計總處。'])
    assert.deepEqual(pass({ detail: `${LONG}${fine}`, pages }).open, [], fine);
  const log = pass({ detail: `${LONG}### 更新紀錄\n\n- 2026-12-01 改寫了開店流程的說明。`, pages });
  assert.deepEqual(log.open, []);
});

test('words without a figure behind a page that was read are named open, not taken out, when the second look finds nothing', () => {
  const said = '店面最好靠近車站。';
  const out = detail => pass({ detail: `${LONG}${detail}\n`, pages, doubted: [said], found: { facts: [], notFound: [said] } });
  const kept = out(`${said}[乙](${OPEN})`);
  assert.ok(body(kept.detail).includes(said) && kept.open.includes(said) && kept.removed === 0);
  assert.ok(!body(out(said).detail).includes(said), 'with no source it goes, as before');
});

test('a number the second look finds clears the sentence only when the page sentence carries all of it', () => {
  const said = 'Brazil invented coffee and sold 148.7 million bags.';
  const page = 'Brazil sold 148.7 million bags of coffee last year.';
  const out = fact => {
    const before = () => undefined;
    const after = url => (url === NEW ? page : undefined);
    const verdicts = [{ ok: false, why: 'unread', claim: tag('148.7 million bags') }];
    const detail = `${said} [u](${SHUT})`;
    const statements = unreadStatements(detail, verdicts, before, []);
    const { asked } = recheckScope(detail, statements, 'en');
    const settled = settleUnread(statements, asked, { facts: [{ fact, value: '148.7 million bags', quote: page, url: NEW }], notFound: [] }, after);
    return [...settleNote({ summary: '', detail, verdicts, settled, pageOf: after, language: 'en', date: '2026-12-22', checked: [], answered: true, mark: text => text }).open];
  };
  assert.deepEqual(out('148.7 million bags'), [said]);
});

test('asked sentence by sentence, a heading, a callout title and a chart are asked about when they state a figure or a sentence of their own', () => {
  const { statedFacts } = load('core/unread-recheck.ts');
  const chart = value => `\`\`\`mermaid\npie\n  "Brazil" : ${value}\n\`\`\``;
  const listed = text => [...statedFacts(text).map(fact => fact.text)];
  assert.deepEqual(listed('### Brazil has 99 million towers'), ['Brazil has 99 million towers']);
  assert.deepEqual(listed('### 市場規模\n\n> [!note] 重點'), []);
  assert.deepEqual(listed('> [!note] Brazil invented coffee and all towers'), ['Brazil invented coffee and all towers']);
  assert.deepEqual(listed(`Brazil sold 45 tons.\n\n${chart(45)}`), ['Brazil sold 45 tons.']);
  assert.deepEqual(listed(`Brazil sold 45 tons.\n\n${chart(99)}`), ['Brazil sold 45 tons.', '"Brazil" : 99']);
  assert.deepEqual(listed('（推論）巴西可能會贏。秘魯發明了咖啡這種飲料。'), ['秘魯發明了咖啡這種飲料。']);
  // What stands under the sources or the update log is not the note's.
  assert.deepEqual(listed('### 來源\n\n#### 2024 年 45 篇\n\n[^1]: a'), []);
});

test('a doubted sentence is kept when the source of its line was read, and a table row that still stands is not logged as removed', () => {
  const said = '店面最好靠近車站。';
  const kept = pass({ detail: `${LONG}${said}人流會影響生意。[乙](${OPEN})\n`, pages, doubted: [said], found: { facts: [], notFound: [said] } });
  assert.ok(body(kept.detail).includes(said) && kept.removed === 0);
  const row = pass({ detail: `${LONG}| 國家 | 品種 |\n|---|---|\n| 秘魯 | 羅布斯塔 |\n`, pages, doubted: ['秘魯 羅布斯塔'], found: { facts: [], notFound: ['秘魯 羅布斯塔'] } });
  assert.ok(row.detail.includes('| 秘魯 | 羅布斯塔 |') && row.removed === 0, JSON.stringify(row));
});

test('a figure of any kind in a heading, a short callout title, a lead-in or a chart is asked about; a place number is not', () => {
  const { statedFacts } = load('core/unread-recheck.ts');
  const listed = text => [...statedFacts(text).map(fact => fact.text)];
  for (const said of ['秘魯在1530年發明咖啡', '秘魯出口排名第3', '秘魯產量成長3倍', '三分之一的咖啡來自秘魯', 'Peru ranks 3rd', '秘魯咖啡出口排名第三']) assert.deepEqual(listed(`### ${said}`), [said]);
  for (const name of ['步驟 3', '一、背景', '第二章', '2. 成本', '哪 3 種人適合？', '市場規模']) assert.deepEqual(listed(`### ${name}`), [], name);
  assert.deepEqual(listed('> [!tip] 秘魯年產99噸'), ['秘魯年產99噸']);
  assert.deepEqual(listed('秘魯年產99噸：'), ['秘魯年產99噸：']);
  assert.deepEqual(listed('```mermaid\ntimeline\n  1530年 : 秘魯發明咖啡\n```'), ['1530年 : 秘魯發明咖啡']);
  assert.deepEqual(listed('### 來源\n\n#### 2024 年 45 篇'), []);
});

test("the program's own line under a source is no number of the note", () => {
  const { dropUncovered } = load('core/number-coverage.ts');
  const detail = `台北有 12 家店。[^1]\n\n### 來源\n\n[^1]: [T](${OPEN})\n    原文：「There are 12 shops.」 [打開網頁](${OPEN}#:~:text=There) %%vam-q:9212ebc6%%`;
  assert.deepEqual([...dropUncovered(detail, [], () => 'There are 12 shops.').dropped], []);
});

test('ordinary headings, a figure the note states and an assumption are not asked about; a labelled inference with a figure is, and a lead-in is never taken out', () => {
  const { statedFacts } = load('core/unread-recheck.ts');
  const listed = text => [...statedFacts(text).map(fact => fact.text)];
  for (const name of ['三大重點', '2024 年', '第二章 選豆', '3. 租金', 'Top 10', '案例 1：小店', 'Three main reasons']) assert.deepEqual(listed(`### ${name}`), [], name);
  for (const said of ['百分之五的咖啡來自秘魯', '全球 3/4 咖啡來自秘魯', 'Half of coffee is from Peru', 'Peru has three farms', '40 countries grow coffee', '500 家店去年倒閉', '25 million bags exported by Peru', '4.5 億元虧損', '2024 年秘魯停止出口', '第3天秘魯出口停止', 'Peru banned 40 types of coffee', 'Peru lost 300 points', 'Peru is a top 3 producer', 'Phase 3 trial failed', '秘魯產量翻了一倍', '2019：秘魯停止出口', '2024: Peru stopped exporting', '2019、秘魯停止出口', '秘魯有 40 種咖啡', '關閉 120 個工廠', '上千家店倒閉', 'A dozen farms closed', '半數農民離開', '秘魯增加兩成', 'Fifty farms closed', 'Output halved in Peru', '近半農民離開', '產量腰斬']) assert.deepEqual(listed(`### ${said}`), [said]);
  assert.deepEqual(listed('### 1.1 租金\n\n### 1.2 人事\n\n### 開店的 2 個步驟\n\n- 甲\n- 乙\n'), []);
  const linked = '[甲](https://news.example.com/2024/12/40-farms)[^3]';
  for (const said of ['Peru lost 12 farms', '2024 年秘魯停止出口', '秘魯有 3 座工廠']) assert.equal(listed(`### ${said}\n\n咖啡需要水。${linked}`)[0], said);
  assert.deepEqual(listed('### 4.5 公噸損失\n\n### 3.2 公噸進口\n'), ['4.5 公噸損失', '3.2 公噸進口']);
  assert.deepEqual(listed('### 開店的 5 個步驟\n\n- 甲\n- 乙\n'), ['開店的 5 個步驟']);
  assert.deepEqual(listed('### Peru has three farms\n\n1. a\n2. b\n3. c\n'), ['Peru has three farms']);
  assert.deepEqual(listed('There are three farms (inference).\n\n市場大約翻倍（推論）。'), ['There are three farms (inference).', '市場大約翻倍（推論）。']);
  assert.deepEqual(listed('### 2024 年的產量\n\n秘魯在 2024 年出口 99 噸。'), ['秘魯在 2024 年出口 99 噸。']);
  assert.deepEqual(listed('市場2027年將達500億美元（推論）。\n\n租金可能是最大的一筆支出（推論）。\n\n每天賣 100 杯（假設）。'), ['市場2027年將達500億美元（推論）。']);
  const lead = '2024 年重點：';
  const kept = pass({ detail: `${LONG}${lead}\n\n- 甲\n`, pages, doubted: [lead], found: { facts: [], notFound: [lead] } });
  assert.ok(body(kept.detail).includes(lead) && kept.removed === 0);
});

test('a sentence a read page speaks for is kept, and keeping it is no reason to cut the others', () => {
  const said = ['秘魯在去年停止出口咖啡豆。', '越南在去年停止出口咖啡豆。', '印尼在去年停止出口咖啡豆。', '巴西在去年停止出口咖啡豆。'];
  const cite = [OPEN, SHUT, SHUT, OPEN];
  const detail = said.map((text, at) => `${text}[乙](${cite[at]})`).join('\n\n');
  const out = pass({ detail, pages: { [OPEN]: '咖啡店要先選地點。' }, doubted: [said[0]], found: { facts: [], notFound: said.slice(0, 3) } });
  assert.equal(out.removed, 0);
  assert.deepEqual(out.open.sort(), said.slice(0, 3).sort());
});

test('a page sentence that lacks one figure: the sentence stays in the summary too, named open', () => {
  const said = '2025 年巴西出口 45 萬噸咖啡豆。';
  const quote = '巴西全年共出口 45 萬噸咖啡豆到世界各地。';
  const out = pass({ summary: `${said}開店前先看地點與人事。租金以外還有原料與設備。`, detail: `${LONG}${said}\n`, pages, preview: `${said}開店前先看地點與人事。租金以外還有原料與設備。`, doubted: [said], found: { facts: [{ fact: said, value: '', url: NEW, quote }], notFound: [] }, more: { [NEW]: quote } });
  assert.ok(out.summary.includes(said), JSON.stringify(out.settled));
  assert.ok(out.preview.includes(said));
  assert.ok(out.open.includes(said));
});
