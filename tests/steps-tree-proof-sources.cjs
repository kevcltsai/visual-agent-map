// 全部校對: a number the user put in a summary stays, an old quote of a card is no basis, and the preview keeps its table.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { load } = require('./support.cjs');
const run = load('experiences/visual-map/tree-proof-run.ts');
const tc = load('experiences/visual-map/tree-changes.ts');
const body = load('core/repository-note-body.ts');
const plain = value => JSON.parse(JSON.stringify(value));
const edit = (id, old, next, calc = []) => ({ id, old, new: next, why: 'w', calc, answerChanged: false });

/** rows: [id, parent, summary, detail, { was: the text the card above last saw, detailBy }]. `reply(head, request)` gives the edits. */
function world(rows, reply) {
  const notes = new Map(rows.map(([id, , summary, detail, extra = {}]) => [id, { summary, detail, researched: true, locked: false, ai: false, detailBy: extra.detailBy, summaryBy: extra.summaryBy }]));
  const below = id => rows.filter(row => row[1] === id).map(row => row[0]);
  const seen = id => { const row = rows.find(item => item[0] === id); return { id, summary: row[2], detail: row[3], ...(row[4]?.was ?? {}) }; };
  const cards = rows.map(([id, parentId, summary, detail]) => ({
    path: `Maps/咖啡廳/Notes/${id}.md`, id, parentId, title: id, kind: 'question', researched: true, summary, detail, basisIds: below(id),
    ...(below(id).length ? { alignedTo: [...tc.alignmentOf(below(id).map(seen)), ...(parentId ? [] : tc.alignmentOf([seen(id)]))] } : {})
  }));
  const asked = [];
  const wrote = [];
  const aligned = [];
  const ports = {
    read: async id => plain(notes.get(id)), isBusy: () => false, backup: async () => true,
    write: async (id, read, next, signal, edits) => { notes.set(id, { ...notes.get(id), ...next }); wrote.push({ id, edits: plain(edits ?? []) }); return 'written'; },
    ask: async request => { asked.push({ head: request.cards[0].id, cards: plain(request.cards) }); return { edits: reply(request.cards[0].id, request) ?? [], missing: [], lookup: [] }; },
    lookUp: async () => [], writeAligned: async (id, value) => { aligned.push(id); cards.find(card => card.id === id).alignedTo = plain(value); }, progress: () => {}
  };
  const go = async () => plain(await run.runTreeProofs(ports, { cards, scope: new Set(cards.map(card => card.id)) }, new AbortController().signal));
  return { notes, asked, wrote, aligned, go };
}

const RENT = '每坪1,600–3,100元，20坪約32,000–62,000元。';
const rent = (extra, summary = '月租約3.2–7.2萬元。', detail = RENT) => [
  ['成本', null, '每月成本約10萬元。', '月租見 [[租金]]。'],
  ['租金', '成本', summary, detail, { was: { summary: '月租約3.2–6.2萬元。' }, ...extra }]
];
const back = edit('租金', '月租約3.2–7.2萬元', '月租約3.2–6.2萬元');

test('a number the user put in the summary is not changed back to the older detail, also with a calculation, and the conflict is listed', async () => {
  for (const extra of [{ detailBy: 'ai' }, {}])
    for (const change of [back, { ...back, calc: ['3,100×20=62,000'] }, edit('租金', '月租約3.2–7.2萬元', '月租約3.2萬元起')]) {
      const w = world(rent(extra), () => [change]);
      const result = await w.go();
      assert.equal(w.notes.get('租金').summary, '月租約3.2–7.2萬元。');
      assert.deepEqual(result.notChanged, [{ card: '租金', reason: 'own' }]);
    }
});

test('the conflict is listed also when the reply leaves the card alone; the call is told whose number it is only when that is known', async () => {
  const w = world(rent({ detailBy: 'ai' }), () => []);
  assert.deepEqual((await w.go()).notChanged, [{ card: '租金', reason: 'own' }]);
  assert.equal(w.asked[0].cards.find(card => card.id === '租金').userSummary, true);
  const old = world(rent({}), () => []);
  await old.go();
  assert.equal('userSummary' in old.asked[0].cards.find(card => card.id === '租金'), false);
});

test('the detail may follow the summary, and then nothing is listed', async () => {
  const w = world(rent({ detailBy: 'ai' }), () => [edit('租金', '20坪約32,000–62,000元', '20坪約32,000–72,000元')]);
  const result = await w.go();
  assert.match(w.notes.get('租金').detail, /72,000元/);
  assert.deepEqual(result.notChanged, []);
});

test('the user changed the detail: the summary follows it, whatever the order of the edits', async () => {
  const rows = [
    ['成本', null, '每月成本。', '見 [[人事]]。'],
    ['人事', '成本', '人事每月約80,000元。', '店長45,000元，工讀40,000元，合計80,000元。', { was: { detail: '店長40,000元，工讀40,000元，合計80,000元。' }, detailBy: 'user' }]
  ];
  const edits = [edit('人事', '人事每月約80,000元', '人事每月約85,000元', ['45,000+40,000=85,000']), edit('人事', '合計80,000元', '合計85,000元', ['45,000+40,000=85,000'])];
  const w = world(rows, () => edits);
  assert.deepEqual((await w.go()).notChanged, []);
  assert.match(w.notes.get('人事').summary, /85,000/);
  // Not known who wrote the detail: the summary follows because the detail had the old total and no longer has it.
  const unknown = world(rows.map(row => [row[0], row[1], row[2], row[3], { ...row[4], detailBy: undefined }]), () => edits);
  unknown.notes.get('人事').summary = '人事每月約80,000元。';
  assert.deepEqual((await unknown.go()).notChanged, []);
});

// 客單價 is in another family; the beans card quotes its older figure.
const QUOTE = '月營收約31.2–39.5萬元（見 [[客單價]]）。';
const quoteRows = () => [
  ['根', null, '開店的成本與營收。', '見 [[每月成本]]與 [[營收]]。'],
  ['每月成本', '根', '每月成本約30萬元。', '同條件的月營收約30.2萬–39.0萬元（見 [[客單價]]）。\n目前的客單價約193–250元。\n占比約30%。'],
  ['咖啡豆', '每月成本', '豆錢。', QUOTE],
  ['營收', '根', '月營收約30.2萬–39.0萬元。', '由 [[客單價]] 算出。'],
  ['客單價', '營收', '客單價約193–250元，月營收約30.2萬–39.0萬元。', '每天60位。\n\n### 更新紀錄\n- 客單價約200–253元，月營收約31.2–39.5萬元。']
];

test('an upper card does not take the old figure a lower card quotes from a third card; the other numbers of that reply stay too', async () => {
  const w = world(quoteRows(), head => head === '每月成本' ? [
    edit('每月成本', '同條件的月營收約30.2萬–39.0萬元', '同條件的月營收約31.2萬–39.5萬元'),
    edit('每月成本', '目前的客單價約193–250元', '目前的客單價約200–253元', ['31.2萬÷60÷26=200', '39.5萬÷60÷26=253']),
    edit('每月成本', '占比約30%', '占比約29%', ['11.5萬÷39.5萬=29%'])
  ] : []);
  const detail = w.notes.get('每月成本').detail;
  const result = await w.go();
  assert.equal(w.notes.get('每月成本').detail, detail);
  assert.deepEqual([...new Set(result.notChanged.map(item => `${item.card}:${item.reason}`))], ['每月成本:cited']);
});

test('the call gets the summary of a cited card outside the family (no detail, no history), and the old quote below can be corrected from it', async () => {
  const w = world(quoteRows(), head => head === '每月成本' ? [edit('咖啡豆', '月營收約31.2–39.5萬元', '月營收約30.2–39.0萬元')] : []);
  const result = await w.go();
  const price = w.asked.find(item => item.head === '每月成本').cards.find(card => card.id === '客單價');
  assert.deepEqual([price.readonly, price.detail, price.summary.includes('193–250')], [true, '', true]);
  assert.match(w.notes.get('咖啡豆').detail, /30\.2–39\.0萬元/);
  assert.deepEqual(result.notChanged, []);
});

test('a card that is only cited is never written', async () => {
  const w = world(quoteRows(), head => head === '每月成本' ? [edit('客單價', '客單價約193–250元', '客單價約200–253元')] : []);
  await w.go();
  assert.deepEqual(w.wrote, []);
});

test('counterexamples: a number of a card the user changed goes up, and so does one its source gets in the same reply', async () => {
  const rows = [
    ['成本', null, '每月成本。', '月租約6.2萬元（見 [[租金]]），[[店面]]。'],
    ['租金', '成本', '月租約7.2萬元。', '每月7.2萬元。', { was: { summary: '月租約6.2萬元。', detail: '每月6.2萬元。' }, detailBy: 'user' }],
    ['店面', '成本', '月租約6.2萬元的店。', '在巷內。']
  ];
  const w = world(rows, () => [edit('成本', '月租約6.2萬元', '月租約7.2萬元')]);
  assert.deepEqual((await w.go()).notChanged, []);
  assert.match(w.notes.get('成本').detail, /7\.2萬元/);
  const total = world([
    ['成本', null, '每月成本。', '人事80,000元（見 [[人事]]）。'],
    ['人事', '成本', '人事費。', '店長45,000元，工讀40,000元，合計80,000元。']
  ], () => [edit('成本', '人事80,000元', '人事85,000元', ['45,000+40,000=85,000']), edit('人事', '合計80,000元', '合計85,000元', ['45,000+40,000=85,000'])]);
  assert.deepEqual((await total.go()).notChanged, []);
  assert.match(total.notes.get('成本').detail, /85,000/);
});

const auto = text => /** the hash an auto-written preview gets */ body.followedPreview('', text, '', false).hash;
const TABLE = '| 情境 | 客單價 | 位數 |\n|---|---:|---:|\n| 高 | 250元 | 約49–61位 |';

test('the preview keeps its table after a proofread: the summary in it follows, a passage that stands in it once takes the same change', () => {
  const old = '每天約需49–79位。';
  for (const lead of [old, '這家店的餘裕很小。']) {
    const current = `${lead}\n\n${TABLE}`;
    const out = body.proofreadPreview(current, auto(current), old, '每天約需48–76位。', [{ old: '約49–61位', new: '約48–60位' }, { old: '49–79位', new: '48–76位' }]);
    assert.equal(out.preview, `${lead === old ? '每天約需48–76位。' : lead}\n\n${TABLE.replace('約49–61位', '約48–60位')}`);
    assert.equal(out.hash, auto(out.preview), 'it stays an automatic preview');
  }
  // Only the summary (and a picture), one the user wrote, one the user changed: the usual rule.
  for (const [current, hash] of [[old, auto(old)], [`${old}\n\n![a](https://a.b/c.png)`, auto(`${old}\n\n![a](https://a.b/c.png)`)], [`我的\n\n${TABLE}`, 'manual'], [`我的\n\n${TABLE}`, auto('別的')]])
    assert.equal(body.proofreadPreview(current, hash, old, 'x', []), null);
  // Text the user added after the automatic part stays as it is; a passage that stands twice is left.
  const twice = `約5位。\n\n約5位，${TABLE}`;
  const kept = body.proofreadPreview(`${twice}\n\n我補的約49–61位`, auto(twice), old, 'x', [{ old: '約5位', new: '約6位' }]);
  assert.equal(kept.preview, `${twice}\n\n我補的約49–61位`);
});

test('the preview takes plain words only: a picture, its address, a link, a tag or a line mark is never made or changed', () => {
  const current = `約250元。\n\n![圖 180](https://a.b/x-190.png)\n說明文字170\n\n${TABLE}`;
  const take = edits => body.proofreadPreview(current, auto(current), '別的摘要', '新的摘要', edits).preview;
  for (const change of [
    { old: '190', new: '191' }, { old: '圖 180', new: '圖 181' }, { old: '說明文字170', new: '![x](https://evil.test/p.png)' },
    { old: '說明文字170', new: '[x](https://evil.test)' }, { old: '說明文字170', new: '<img src=x>' }, { old: '說明文字170', new: '[[私人]]' },
    { old: '說明文字170', new: '# 標題' }, { old: '說明文字170', new: 'https://evil.test' }, { old: '說明文字170', new: 'a\n\n> [!info] 預覽' }, { old: '', new: 'x' }
  ]) assert.equal(take([change]), current, change.new);
  assert.equal(take([{ old: '說明文字170', new: '說明文字171' }]), current.replace('說明文字170', '說明文字171'));
});

test('review: the number stays in the next runs too, and the card above stays marked while the conflict is open', async () => {
  const replies = [[], [{ ...back, calc: ['3,100×20=62,000'] }]];
  const w = world(rent({ detailBy: 'ai' }), () => replies.shift());
  const first = await w.go();
  assert.deepEqual([first.notChanged, w.aligned], [[{ card: '租金', reason: 'own' }], []]);
  await w.go();
  assert.equal(w.notes.get('租金').summary, '月租約3.2–7.2萬元。');
});

test('review: a detail the user once touched does not take the protection of the summary away, with and without its hash', async () => {
  for (const summaryBy of ['user', undefined])
    for (const calc of [[], ['3,100×20=62,000']]) {
      const w = world(rent({ detailBy: 'user', summaryBy }), () => [{ ...back, calc }]);
      assert.deepEqual((await w.go()).notChanged, [{ card: '租金', reason: 'own' }]);
      assert.equal(w.notes.get('租金').summary, '月租約3.2–7.2萬元。');
    }
});

test('review: the user number is kept also when its digits stand in the detail for something else (the hash says whose it is)', async () => {
  const w = world([
    ['成本', null, '每月成本。', '見 [[來客]]。'],
    ['來客', '成本', '每天約50位客人。', '每天約60位客人，外帶占50%。', { was: { summary: '每天約60位客人。' }, detailBy: 'ai', summaryBy: 'user' }]
  ], () => [edit('來客', '每天約50位客人', '每天約60位客人')]);
  await w.go();
  assert.equal(w.notes.get('來客').summary, '每天約50位客人。');
});

test('review: a summary the AI wrote is corrected from its detail and is no conflict', async () => {
  const rows = reply => world([
    ['成本', null, '每月成本。', '見 [[人事]]。'],
    ['人事', '成本', '人事約90,000元。', '店長45,000元，工讀40,000元，合計85,000元。', { was: { detail: '舊。' }, detailBy: 'ai', summaryBy: 'ai' }]
  ], () => reply);
  const w = rows([edit('人事', '人事約90,000元', '人事約85,000元', ['45,000+40,000=85,000'])]);
  assert.deepEqual((await w.go()).notChanged, []);
  assert.match(w.notes.get('人事').summary, /85,000/);
  const none = rows([]);
  assert.deepEqual((await none.go()).notChanged, []);
  assert.equal('userSummary' in none.asked[0].cards[1], false);
});

test('review: an older note whose total stands only in the summary gets it worked out again', async () => {
  const w = world([
    ['成本', null, '每月成本。', '見 [[人事]]。'],
    ['人事', '成本', '人事約80,000元。', '店長45,000元，工讀40,000元。', { was: { detail: '店長40,000元，工讀40,000元。' } }]
  ], () => [edit('人事', '人事約80,000元', '人事約85,000元', ['45,000+40,000=85,000'])]);
  await w.go();
  assert.match(w.notes.get('人事').summary, /85,000/);
});

test('review: an old quote is no basis either when the card that quotes it was changed elsewhere, or its source says how it worked the number out', async () => {
  const stale = edit('每月成本', '同條件的月營收約30.2萬–39.0萬元', '同條件的月營收約31.2萬–39.5萬元');
  const rows = quoteRows();
  rows[2] = ['咖啡豆', '每月成本', '豆錢2萬元。', QUOTE, { was: { summary: '豆錢1萬元。' }, detailBy: 'ai' }];
  const w = world(rows, head => (head === '每月成本' ? [stale] : []));
  assert.equal((await w.go()).notChanged.some(item => item.card === '每月成本' && item.reason === 'cited'), true);
  const source = quoteRows();
  source[4] = ['客單價', '營收', '客單價的估計。', '月營收約30.2萬–39.0萬元，由 [[營收]] 算出。'];
  const x = world(source, head => (head === '每月成本' ? [stale] : []));
  assert.deepEqual((await x.go()).notChanged, [{ card: '每月成本', reason: 'cited' }]);
});

test('review: a total worked out again is not held back by a card that only repeats the old one', async () => {
  const w = world([
    ['根', null, '開店。', '見 [[成本]]與 [[損益]]。'],
    ['成本', '根', '每月成本。', '租金10萬元，人事20萬元，合計30萬元。和 [[損益]] 對照。'],
    ['租金', '成本', '月租12萬元。', '每月12萬元。', { was: { summary: '月租10萬元。', detail: '每月10萬元。' }, detailBy: 'user' }],
    ['損益', '根', '損益。', '每月成本30萬元時打平。']
  ], head => (head === '成本' ? [edit('成本', '租金10萬元，人事20萬元，合計30萬元', '租金12萬元，人事20萬元，合計32萬元', ['12萬+20萬=32萬'])] : []));
  assert.deepEqual((await w.go()).notChanged, []);
  assert.match(w.notes.get('成本').detail, /合計32萬元/);
});

test('review: the preview: an added sentence stands once, and a number is not changed inside a longer one', () => {
  const old = '每月成本約30萬元。';
  const next = `${old}其中人事占20萬元。`;
  const current = `${old}\n\n${TABLE}`;
  assert.equal(body.proofreadPreview(current, auto(current), old, next, [{ old, new: next }]).preview, `${next}\n\n${TABLE}`);
  const longer = `說明。\n\n一杯1,200元`;
  assert.equal(body.proofreadPreview(longer, auto(longer), old, old, [{ old: '200元', new: '250元' }]).preview, longer);
});

const visitors = (extra, detail, summary, was) => [
  ['成本', null, '每月成本。', '見 [[來客]]。'],
  ['來客', '成本', summary, detail, { was: { summary: was }, ...extra }]
];
test('review 2: an older note without the summary hash keeps the user number too, while its detail is as the AI wrote it', async () => {
  for (const [detail, summary, was, change] of [
    ['每天約60位客人，外帶占50%。', '每天約50位客人。', '每天約60位客人。', edit('來客', '每天約50位客人', '每天約60位客人')],
    ['每坪3,100元，共20坪。', '月租約7.2萬元。', '月租約6.2萬元。', edit('來客', '月租約7.2萬元', '月租約6.2萬元', ['3,100×20=62,000'])]
  ]) {
    const w = world(visitors({ detailBy: 'ai' }, detail, summary, was), () => [change]);
    assert.deepEqual((await w.go()).notChanged, [{ card: '來客', reason: 'own' }]);
    assert.equal(w.notes.get('來客').summary, summary);
  }
});

test('review 2: the old quote is refused wherever the upper card links to the source, also when only a number worked out from it goes in', async () => {
  for (const line of ['月營收約30.2萬–39.0萬元。（見 [[客單價]]）', '下面的數字見 [[客單價]]。月營收約30.2萬–39.0萬元。', '月營收約30.2萬–39.0萬元。']) {
    const rows = quoteRows();
    rows[1] = ['每月成本', '根', '每月成本約30萬元。', `${line}\n平均每人193元。`];
    const keep = rows[1][3];
    for (const change of [edit('每月成本', '月營收約30.2萬–39.0萬元', '月營收約31.2萬–39.5萬元'), edit('每月成本', '平均每人193元', '平均每人200元', ['31.2萬÷1,560=200'])]) {
      const w = world(rows, head => (head === '每月成本' ? [change] : []));
      assert.deepEqual((await w.go()).notChanged.map(item => item.reason), ['cited'], line + change.new);
      assert.equal(w.notes.get('每月成本').detail, keep);
    }
  }
});

test('review 2: a comparison with a card in the same sentence does not hold a new total back, and a lower card may cite a card beside its own number', async () => {
  const w = world([
    ['根', null, '開店。', '見 [[成本]]與 [[損益]]。'],
    ['成本', '根', '每月成本。', '租金10萬元，人事20萬元，合計30萬元（和 [[損益]] 對照）。豆錢1.2萬元。'],
    ['租金', '成本', '月租12萬元。', '每月12萬元。', { was: { summary: '月租10萬元。', detail: '每月10萬元。' }, detailBy: 'user' }],
    ['豆', '成本', '豆錢。', '豆錢1.5萬元，約占營收的5%（見 [[損益]]）。'],
    ['損益', '根', '損益。', '每月成本30萬元時打平。']
  ], head => (head === '成本' ? [edit('成本', '租金10萬元，人事20萬元，合計30萬元', '租金12萬元，人事20萬元，合計32萬元', ['12萬+20萬=32萬']), edit('成本', '豆錢1.2萬元', '豆錢1.5萬元')] : []));
  assert.deepEqual((await w.go()).notChanged, []);
  assert.match(w.notes.get('成本').detail, /合計32萬元.*豆錢1\.5萬元/);
});

test('review 2: a summary the user changed earlier is worked out again when a card below changes; other words are no change of the user', async () => {
  const w = world([
    ['根', null, '開店。', '見 [[成本]]。'],
    ['成本', '根', '每月大約要花30萬元。', '見 [[租金]]與 [[人事]]。', { summaryBy: 'user', detailBy: 'ai' }],
    ['租金', '成本', '月租12萬元。', '每月12萬元。', { was: { summary: '月租10萬元。', detail: '每月10萬元。' }, detailBy: 'user' }],
    ['人事', '成本', '人事20萬元。', '每月20萬元。']
  ], head => (head === '成本' ? [edit('成本', '每月大約要花30萬元', '每月大約要花32萬元', ['12萬+20萬=32萬'])] : []));
  assert.deepEqual((await w.go()).notChanged, []);
  assert.match(w.notes.get('成本').summary, /32萬元/);
  const { summaryAiHash } = load('core/detail-ai-hash.ts');
  assert.equal(summaryAiHash('每月約30萬元。'), summaryAiHash('每月大約要花30萬元！'));
  assert.notEqual(summaryAiHash('每月約30萬元。'), summaryAiHash('每月約32萬元。'));
});

test('review 2: an older card with an average or a count in its summary only becomes aligned once everything else agrees', async () => {
  const w = world(visitors({ detailBy: 'user' }, '店長45,000元，工讀40,000元，合計85,000元。', '人事約85,000元，平均每人42,500元，共3種班。', '舊。'), () => []);
  assert.deepEqual((await w.go()).notChanged, []);
  assert.deepEqual(w.aligned, ['成本']);
});

test('review 2: no cell is added to a table of the preview', () => {
  const current = `說明。\n\n${TABLE}`;
  assert.equal(body.proofreadPreview(current, auto(current), 'x', 'x', [{ old: '250元', new: '250元 | 300' }]).preview, current);
});

test('review 3: with the hash the user number stays after the card above is aligned, also when its digits stand in the detail', async () => {
  const back60 = edit('來客', '每天約50位客人', '每天約60位客人');
  const rows = was => visitors({ detailBy: 'ai', summaryBy: 'user' }, '每天約60位客人，外帶占50%。', '每天約50位客人。', was);
  const replies = [[], [back60]];
  const twice = world(rows('每天約60位客人。'), () => replies.shift());
  await twice.go();
  assert.deepEqual(twice.aligned, ['成本']);
  for (const w of [twice, world(rows('每天約50位客人。'), () => [back60])]) {
    assert.deepEqual((await w.go()).notChanged, [{ card: '來客', reason: 'own' }]);
    assert.equal(w.notes.get('來客').summary, '每天約50位客人。');
  }
});

test('review 3: "according to [[a card]]" cites it too', async () => {
  const rows = quoteRows();
  rows[1] = ['每月成本', '根', '每月成本約30萬元。', '依 [[客單價]]，月營收約30.2萬–39.0萬元。'];
  rows[2] = ['咖啡豆', '每月成本', '月營收約31.2–39.5萬元。', '豆錢。'];
  const w = world(rows, head => (head === '每月成本' ? [edit('每月成本', '月營收約30.2萬–39.0萬元', '月營收約31.2萬–39.5萬元')] : []));
  assert.deepEqual((await w.go()).notChanged, [{ card: '每月成本', reason: 'cited' }]);
});

// A footnote that only points at a card of the map is that card, not an outside source.
const NOTES = '\n\n### 來源\n\n[^1]: [[Maps/咖啡廳/Notes/租金.md|租金]]%%vam-src:a1:b2%%\n[^2]: [[租金]]，另見 https://example.com/a\n[^3]: [[沒有這張卡]]\n[^4]: [[租金]]\n  https://example.com/b\n[^5]: [[Maps/台中店/Notes/租金.md|租金]]%%vam-src:zz9:b2%%\n[^6]: [[References/租金.md|租金]]%%vam-src:-:b2%%\n[^7]: [[租金]]\nhttps://example.com/c\n[^8]: [[Maps/舊圖/Notes/舊名.md|舊名]]%%vam-src:租金:b2%%';
const footnoted = detail => [
  ['成本', null, '每月成本。', `${detail}${NOTES}`],
  ['租金', '成本', '月租約3.2–7.4萬元。', '每月32,000–74,000元。', { was: { summary: '月租約3.2–6.4萬元。', detail: '每月32,000–64,000元。' }, detailBy: 'user' }]
];

test('a passage whose footnote points at a card follows that card, and the call is told which card it is', async () => {
  for (const [old, next, calc] of [
    ['| 租金 [^1] | 32,000–64,000 |', '| 租金 [^1] | 32,000–74,000 |', []],
    ['月租約3.2–6.4萬元', '月租約3.2–7.4萬元', []],
    ['高低差32,000元 [^1]', '高低差42,000元 [^1]', ['74,000-32,000=42,000']]
  ]) {
    const w = world(footnoted(`${old}${old.includes('[^') ? '' : ' [^1]。'}`), () => [edit('成本', old, next, calc)]);
    assert.deepEqual((await w.go()).notChanged, []);
    assert.ok(w.notes.get('成本').detail.includes(next));
    assert.deepEqual(w.asked[0].cards[0].cardNotes, { '^1': '租金', '^8': '租金' });
  }
});

test('counterexamples: a footnote with an address, to a note that is no card, or to a namesake elsewhere, or beside an outside one keeps its sentence', async () => {
  for (const mark of ['[^2]', '[^3]', '[^4]', '[^5]', '[^6]', '[^7]', '[^1][^2]', '[^9]', '[^1]、[^2]', '[^1], [^2]', '[^1]；[^2]', '（[^1]、[^2]）', '[^1]。 [^2]', '（[^1]）[^2]', '（見 [^1]）。[^2]', '[^1]·[^2]', '（[^1]，來源：[^2]）', '[^1]、https://example.com/d', '[^1]、[網頁](https://example.com/d)']) {
    const w = world(footnoted(`月租約3.2–6.4萬元 ${mark}。`), () => [edit('成本', '月租約3.2–6.4萬元', '月租約3.2–7.4萬元')]);
    assert.deepEqual((await w.go()).notChanged, [{ card: '成本', reason: 'source' }], mark);
  }
  // A link that belongs to the next clause is not the source of this one.
  const clause = world(footnoted('月租約3.2–6.4萬元，[591](https://example.com/e) 則較低。'), () => [edit('成本', '月租約3.2–6.4萬元', '月租約3.2–7.4萬元')]);
  assert.deepEqual((await clause.go()).notChanged, []);
  // The AI copied the whole line: a link in a sentence it leaves as it is is not the source of the one it changes.
  const law = '超過20萬元[要用發票](https://example.com/f)。', rent = '月租約3.2–6.4萬元（見 [[租金]]）。', more = rent.replace('6.4', '7.4');
  for (const [old, next] of [[law + rent, law + more], [rent + law, more + law], [law + rent + law, law + more + law]]) {
    const whole = world(footnoted(old), () => [edit('成本', old, next)]);
    assert.deepEqual((await whole.go()).notChanged, [], old);
    assert.ok(whole.notes.get('成本').detail.includes(next));
  }
  // Counterexamples: the linked sentence itself takes the new number, or the link behind the unchanged end belongs to it.
  for (const [old, next] of [[law + rent, law.replace('20', '7.4') + rent], ['月租約3.2–6.4萬元。[591](https://example.com/e)。', '月租約3.2–7.4萬元。[591](https://example.com/e)。']]) {
    const bad = world(footnoted(old), () => [edit('成本', old, next)]);
    assert.deepEqual((await bad.go()).notChanged, [{ card: '成本', reason: 'source' }], old);
  }
  // The card footnote is in the passage, the outside one right behind it.
  const split = world(footnoted('月租約3.2–6.4萬元 [^1]、[^2]。'), () => [edit('成本', '月租約3.2–6.4萬元 [^1]', '月租約3.2–7.4萬元 [^1]')]);
  assert.deepEqual((await split.go()).notChanged, [{ card: '成本', reason: 'source' }]);
});

test('a number with a card footnote does not leave what that card says now, and an old quote by footnote is no basis', async () => {
  const price = '\n\n[^1]: [[客單價]]%%vam-src:a1:b2%%';
  const rows = quoteRows().map(row => row[0] === '每月成本' ? [row[0], row[1], row[2], `每月收入約30.2萬–39.0萬元 [^1]。${price}`]
    : row[0] === '咖啡豆' ? [row[0], row[1], row[2], `每月收入約31.2–39.5萬元 [^1]。${price}`] : row);
  const change = edit('每月成本', '每月收入約30.2萬–39.0萬元', '每月收入約31.2萬–39.5萬元');
  const w = world(rows, head => head === '每月成本' ? [change] : []);
  assert.deepEqual((await w.go()).notChanged, [{ card: '每月成本', reason: 'cited' }]);
  // Nor when it is worked out from the old figure.
  const worked = world(rows, head => head === '每月成本' ? [{ ...change, calc: ['31.2萬×1=31.2萬', '39.5萬×1=39.5萬'] }] : []);
  assert.deepEqual((await worked.go()).notChanged, [{ card: '每月成本', reason: 'cited' }]);
  // The upper sentence has no mark of its own: the old figure still stands only where the footnote names 客單價.
  const bare = world(rows.map(row => row[0] === '每月成本' ? [row[0], row[1], row[2], '每月收入約30.2萬–39.0萬元。'] : row), head => head === '每月成本' ? [change] : []);
  assert.deepEqual((await bare.go()).notChanged, [{ card: '每月成本', reason: 'cited' }]);
});

test('an edit that is not written is no new figure of the cited card: a card that is only cited, a locked one, a refused one', async () => {
  const up = edit('每月成本', '月營收約30.2萬元', '月營收約31.2萬元');
  const rows = [
    ['根', null, '開店。', '見 [[每月成本]]與 [[客單價]]。'],
    ['每月成本', '根', '每月成本。', '月營收約30.2萬元（見 [[客單價]]）。'],
    ['咖啡豆', '每月成本', '豆錢。', '月營收約31.2萬元。'],
    ['客單價', '根', '月營收約30.2萬元。', '每天60位。']
  ];
  const w = world(rows, head => head === '每月成本' ? [up, edit('客單價', '月營收約30.2萬元', '月營收約31.2萬元')] : []);
  assert.deepEqual((await w.go()).notChanged, [{ card: '每月成本', reason: 'cited' }]);
  const inside = rows.map(row => row[0] === '客單價' ? [row[0], '每月成本', row[2], row[3]] : row);
  const locked = world(inside, head => head === '每月成本' ? [up, edit('客單價', '月營收約30.2萬元', '月營收約31.2萬元')] : []);
  locked.notes.get('客單價').locked = true;
  assert.ok((await locked.go()).notChanged.some(item => item.card === '每月成本' && item.reason === 'cited'));
  // The wrong calculation is refused, whichever edit the reply names first.
  const refused = world(inside, head => head === '每月成本' ? [up, { ...edit('客單價', '月營收約30.2萬元', '月營收約31.2萬元'), calc: ['60×1=31.2萬'] }] : []);
  assert.deepEqual((await refused.go()).notChanged.map(item => `${item.card}:${item.reason}`), ['客單價:calc', '每月成本:cited']);
  assert.equal(refused.notes.get('每月成本').detail, '月營收約30.2萬元（見 [[客單價]]）。');
});

test('a result worked out with a number the cited card does not have is not its figure, however small the number', async () => {
  const w = world([
    ['成本', null, '成本。', '月營收約30.2萬元（見 [[客單價]]）。'],
    ['客單價', '成本', '月營收約30.2萬元。', '客單價193.6元，每天60位，26天，每月302,016元。'],
    ['咖啡豆', '成本', '豆錢。', '每天62位。']
  ], () => [edit('成本', '月營收約30.2萬元', '月營收約31.2萬元', ['193.6×62×26=312,083'])]);
  assert.deepEqual((await w.go()).notChanged, [{ card: '成本', reason: 'cited' }]);
});

test('a table row with a card footnote follows that card, with the middle in the unit of its column', async () => {
  const row = (rent, middle, gap, share) => `| 3 | 租金 [^1] | ${rent} | ${middle} | ${gap} | ${share} |`;
  const was = row('32,000–64,000', '4.8', '32,000', '約8%–21%');
  const go = async (next, calc, unit = '（萬元）') => {
    const rows = footnoted(`| 排序 | 項目 | 金額（元） | 中點${unit} | 高低差（元） | 占營收 |\n|---|---|---|---|---|---|\n| 1 | 人事 | 80,000 | 8.0 | 0 | 約30% |\n| 2 | 原物料 | 60,000 | 6.0 | 0 | 約20% |\n${was}`);
    // The card still names the old figure, as what the median gives.
    rows[1][3] = '每月32,000–74,000元。中位數換算約6.4萬元。';
    const w = world(rows, () => [edit('成本', was, next, calc)]);
    const refused = (await w.go()).notChanged;
    assert.equal(w.notes.get('成本').detail.includes(next), !refused.length);
    return refused.map(item => item.reason);
  };
  const calc = ['(3.2萬+7.4萬)÷2=5.3萬', '74,000-32,000=42,000'];
  const good = row('32,000–74,000', '5.3', '42,000', '約8%–21%');
  assert.deepEqual(await go(good, calc), []);
  // Counterexamples: a column without that unit, a middle the calculation does not give, and a rent the card does not have.
  assert.deepEqual(await go(good, calc, '（元）'), ['refused']);
  assert.deepEqual(await go(row('32,000–74,000', '5.3', '42,000', '約5.3%–21%'), calc), ['refused']);
  assert.deepEqual(await go(row('32,000–74,000', '5.3', '5.3', '約8%–21%'), calc), ['refused']);
  assert.deepEqual(await go(row('32,000–74,000', '5.9', '42,000', '約8%–21%'), calc), ['refused']);
  assert.deepEqual(await go(row('32,000–74,000', '**53**', '42,000', '約8%–21%'), calc), ['refused']);
  assert.deepEqual(await go(row('32,000–80,000', '5.6', '48,000', '約8%–21%'), ['(3.2萬+80,000)÷2=5.6萬', '80,000-32,000=48,000']), ['cited']);
});

test('an old figure does not get in when the sentence is turned round', async () => {
  for (const [old, next] of [
    ['月營收30.2萬元，人事12.5萬元', '人事12.5萬元，月營收31.2萬元'],
    ['月營收30.2萬元，每天60位', '每天60位，月營收31.2萬元'],
    ['月營收30.2萬元，上限39.0萬元', '月營收上限39.0萬元，平時31.2萬元'],
    ['月營收30.2萬元，人事12.5萬元', '上限39.0萬元，月營收31.2萬元']
  ]) {
    const w = world([
      ['成本', null, '成本。', `${old}（見 [[客單價]]）。`],
      ['客單價', '成本', '月營收30.2萬元，上限39.0萬元。', '每天60位。'],
      ['咖啡豆', '成本', '豆錢。', '月營收31.2萬元，人事12.5萬元。']
    ], () => [edit('成本', old, next)]);
    assert.deepEqual((await w.go()).notChanged, [{ card: '成本', reason: 'cited' }], next);
  }
});

test('a total that is the sum of its rows as they are now goes in, also when the calculation of the reply is not exact', async () => {
  const table = (rent, fee, total, middle) => `| 項目 | 金額（元） | 中點（萬元） |\n|---|---:|---:|\n| 租金 [^1] | 32,000–${rent} | 4.8 |\n| 折舊 | 約33,000 | 3.3 |\n| 抽成 | ${fee} | 1.8 |\n| **全成本合計** | **${total}** | **${middle}** |`;
  const row = (total, middle, name = '全成本合計') => `| **${name}** | **${total}** | **${middle}** |`;
  // 13,605 written as 13,600: the calculation is refused, the sum is right.
  const calc = ['30.2萬×(10%×32%+30%×1.85%+30%×2.5%)=13,600', '32,000+33,000+13,600=78,600', '74,000+33,000+21,500=128,500'];
  const go = async (next, text = table('74,000', '13,600–21,500', '79,100–118,800', '9.9'), old = row('79,100–118,800', '9.9')) => {
    const w = world(footnoted(text), () => [edit('成本', old, next, calc)]);
    const reasons = (await w.go()).notChanged.map(item => item.reason);
    assert.equal(w.notes.get('成本').detail.includes(next), !reasons.length);
    return reasons;
  };
  assert.deepEqual(await go(row('78,600–128,500', '9.9')), []);
  // Counterexamples: an end or a middle that is not the sum, a row that is no total, a total that is not the last row, rows that were not corrected.
  assert.deepEqual(await go(row('78,600–128,600', '9.9')), ['calc']);
  assert.deepEqual(await go(row('78,600–128,500', '10.3')), ['calc']);
  const other = table('74,000', '13,600–21,500', '79,100–118,800', '9.9');
  assert.deepEqual(await go(row('78,600–128,500', '9.9', '人事'), other.replace('全成本合計', '人事'), row('79,100–118,800', '9.9', '人事')), ['calc']);
  assert.deepEqual(await go(row('78,600–128,500', '9.9'), `${other}\n| 其他 | 1 | 0 |`), ['calc']);
  assert.deepEqual(await go(row('78,600–128,500', '9.9'), table('64,000', '13,600–21,500', '79,100–118,800', '9.9')), ['calc']);
});

test('a preview that still shows a number the note no longer has is listed once; one that does not is not', async () => {
  const go = async preview => {
    const w = world([
      ['成本', null, '每月成本約36.5萬元。', '月租約3.2–6.4萬元（見 [[租金]]），合計365,216元，每天60位。'],
      ['租金', '成本', '月租約3.2–7.4萬元。', '每月32,000–74,000元。', { was: { summary: '月租約3.2–6.4萬元。' }, detailBy: 'user' }]
    ], () => [edit('成本', '月租約3.2–6.4萬元', '月租約3.2–7.4萬元'), edit('成本', '合計365,216元', '合計375,216元', ['365,216-64,000+74,000=375,216'])]);
    w.notes.get('成本').preview = preview;
    w.notes.get('租金').preview = '月租3.2萬–6.4萬元';
    return (await w.go()).notChanged.filter(item => item.reason === 'preview');
  };
  assert.deepEqual(await go('| 租金 | 3.2萬–6.4萬元 |\n| 人數 | 60 |'), [{ card: '成本', reason: 'preview' }]);
  assert.deepEqual(await go('| 租金 | 3.2萬–7.4萬元 |\n| 人數 | 60 |'), []);
  assert.deepEqual(await go(''), []);
});

test('a total row that was the sum of its rows follows them when the reply leaves it alone', async () => {
  const table = (rent, total, middle, gap = '42') => `| 項目 | 金額（元） | 中點（萬元） | 差 |\n|---|---:|---:|---|\n| 租金 [^1] | ${rent} | 4.8 | ${gap} |\n| 折舊 | 約33,000 | 3.3 | 0 |\n| **全成本合計** | **${total}** | **${middle}** | |`;
  const go = async (text, next = '32,000–74,000') => {
    const w = world(footnoted(text), () => [edit('成本', '| 租金 [^1] | 32,000–64,000 |', `| 租金 [^1] | ${next} |`)]);
    const result = await w.go();
    return [w.notes.get('成本').detail.split('\n').find(line => line.includes('合計')), result.changed.find(item => item.card === '成本').edits.length];
  };
  assert.deepEqual(await go(table('32,000–64,000', '65,000–97,000', '8.1')), ['| **全成本合計** | **65,000–107,000** | **8.1** | |', 2]);
  // Counterexamples: it was not the sum before (the user's own, or something left out), it has a source, or it is not the last row.
  assert.deepEqual(await go(table('32,000–64,000', '65,000–99,000', '8.1')), ['| **全成本合計** | **65,000–99,000** | **8.1** | |', 1]);
  assert.deepEqual(await go(table('32,000–64,000', '65,000–97,000', '8.1').replace('合計**', '合計** [^2]')), ['| **全成本合計** [^2] | **65,000–97,000** | **8.1** | |', 1]);
  assert.deepEqual(await go(`${table('32,000–64,000', '65,000–97,000', '8.1')}\n| 其他 | 1 | 0 | |`), ['| **全成本合計** | **65,000–97,000** | **8.1** | |', 1]);
});

test('a share, a rate or an average is never added up', async () => {
  const table = (head, rows, total) => `| 項目 | ${head} |\n|---|---:|\n${rows.map((row, at) => `| 項${'甲乙丙'[at]} | ${row} |`).join('\n')}\n| 合計 | ${total} |`;
  const go = async (head, rows, next, total, more = []) => {
    const w = world(footnoted(`${table(head, rows, total)}\n\n改為${next.join('、')}。`), () => [...rows.flatMap((row, at) => row === next[at] ? [] : [edit('成本', `| 項${'甲乙丙'[at]} | ${row} |`, `| 項${'甲乙丙'[at]} | ${next[at]} |`)]), ...more]);
    // The new figures stand in a lower card.
    w.notes.get('租金').detail = `每月${next.join('、')}。`;
    await w.go();
    const detail = w.notes.get('成本').detail;
    next.forEach((row, at) => assert.ok(detail.includes(`| 項${'甲乙丙'[at]} | ${row} |`), `${head} ${row}`));
    return detail.split('\n').find(line => line.includes('| 合計 |'));
  };
  assert.equal(await go('占比（%）', [33, 34, 33], [32, 35, 34], 100), '| 合計 | 100 |');
  assert.equal(await go('比重', [40, 60], [45, 60], 100), '| 合計 | 100 |');
  assert.equal(await go('平均單價（元）', [250, 0], [250, 180], 250), '| 合計 | 250 |');
  assert.equal(await go('占比（%）', [33, 34, 33], [32, 35, 34], 100, [edit('成本', '| 合計 | 100 |', '| 合計 | 101 |')]), '| 合計 | 100 |');
  // An amount does add up.
  assert.equal(await go('金額（元）', [250, 300], [250, 180], 550), '| 合計 | 430 |');
});
