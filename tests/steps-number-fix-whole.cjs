// "Take the new numbers" leaves no card half new: right answers go in, whatever way people round them or in whatever order they come, and a card
// that can not take all of its answer keeps its old text and is named. Made-up notes; each test is a cause found in the run of 2026-12-26.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { load } = require('./support.cjs');
const { verifyCalcs } = load('core/calc-check.ts');
const { applyTreeEdit } = load('core/steps/tree-proof/step.ts');
const { proofJudge } = load('core/steps/tree-proof/judge.ts');
const { proofreadPreview } = load('core/repository-note-body.ts');
const { runTreeProofs } = load('experiences/visual-map/tree-proof-run.ts');
const { oldQuotes, saidBefore } = load('core/old-numbers.ts');

const plain = value => JSON.parse(JSON.stringify(value));
const edit = (id, old, next, calc = []) => ({ id, old, new: next, why: 'w', calc, answerChanged: false });

/** What becomes of one edit of a card; `others`: the texts of the cards beside it. */
const apply = (detail, old, next, calc, { others = [], title = '' } = {}) => {
  const out = applyTreeEdit({ summary: 'S', detail, locked: false, readonly: false }, { old, new: next, calc }, { others: others.map(text => ({ summary: '', detail: text })), title });
  return out.note ? 'written' : out.reason;
};

/** A run of the fix over `rows` ([id, parent, detail, extra]); `was`: what the changed cards said before; `reply(head, nth)`: the edits. */
async function fix(rows, was, reply, { failsAt, onAsk, breaksAt } = {}) {
  const notes = new Map(rows.map(([id, , detail, extra = {}]) => [id, { summary: id, detail, researched: true, locked: false, ...extra }]));
  const cards = rows.map(([id, parentId, detail, extra = {}]) => ({
    id, parentId, title: id, kind: 'question', researched: true, summary: extra.summary ?? id, detail,
    basisIds: rows.filter(row => row[1] === id).map(row => row[0]), ...(extra.alignedTo ? { alignedTo: extra.alignedTo } : {})
  }));
  const first = new Map(), asked = [], controller = new AbortController();
  const before = new Map(Object.entries(was).map(([id, detail]) => [id, [{ summary: id, detail }]]));
  const ports = {
    read: async id => plain(notes.get(id)),
    isBusy: () => false,
    backup: async () => true,
    write: async (id, read, next) => { if (!first.has(id)) first.set(id, notes.get(id)); notes.set(id, { ...notes.get(id), ...next }); return 'written'; },
    restore: async id => { if (id === failsAt) return false; notes.set(id, first.get(id)); return true; },
    ask: async request => {
      const head = request.cards[0].id;
      asked.push(head);
      onAsk?.(head, controller);
      if (head === breaksAt) throw new Error('no answer');
      return { edits: reply(head, asked.filter(id => id === head).length) ?? [], missing: [], lookup: [] };
    },
    lookUp: async () => [],
    writeAligned: async () => {},
    progress: () => {}
  };
  const quoting = (now, written, only) => {
    const heads = new Map();
    const all = saidBefore(before, written);
    for (const quote of oldQuotes(cards.map(card => ({ ...card, ...now.get(card.id) })), all, only)) heads.set(quote.card, [...(heads.get(quote.card) ?? []), quote]);
    return [...heads].map(([head, quotes]) => ({ head, sources: [...new Set(quotes.map(item => item.source))], amounts: quotes.flatMap(item => item.amounts) }));
  };
  const result = plain(await runTreeProofs(ports, { cards, scope: new Set(), numbers: { sources: new Set(before.keys()), quoting } }, controller.signal));
  return { result, asked, text: id => notes.get(id).detail, summary: id => notes.get(id).summary, changed: result.changed.map(item => item.card) };
}

// Cause 1: a figure worked out and then written as a round one.
test('7,500 for 7,509 is right, and the next step may start from it; 7,600 and 7,400 are wrong', () => {
  assert.equal(apply('廣告是營收的 3%，約 9,000 元。', '約 9,000 元', '約 7,500 元', ['250,300×3÷100=7,509'], { others: ['營收 250,300 元。'] }), 'written');
  assert.ok(verifyCalcs(['250,300×3÷100=7,509', '7,500×60=450,000'], [250300, 3, 60]));
  assert.equal(verifyCalcs(['250,300×3÷100=7,500'], [250300, 3]), null, 'the calculation itself is exact');
  assert.equal(verifyCalcs(['3,020+4,530=7,500'], [3020, 4530]), null);
  assert.equal(verifyCalcs(['19×50=1,000', '1,000×30=30,000'], [19, 50, 30]), null);
  assert.equal(verifyCalcs(['1,040+10=1,050', '1,000×30=30,000'], [1040, 10, 30]), null, '5% off is no rounding');
  assert.equal(apply('月租 9,000 元，一年 108,000 元。', '月租 9,000 元，一年 108,000 元', '月租 7,500 元，一年 90,588 元', ['7,549×12=90,588'], { others: ['租金 7,549 元。'] }), 'refused', 'a number another card shows is not rounded');
  assert.equal(apply('租金 7,549 元。\n月租 9,000 元，一年 108,000 元。', '月租 9,000 元，一年 108,000 元', '月租 7,500 元，一年 90,588 元', ['7,549×12=90,588']), 'refused', 'nor one of its own');
  for (const wrong of ['7,600', '7,400', '7,550'])
    assert.notEqual(apply('廣告是營收的 3%，約 9,000 元。', '約 9,000 元', `約 ${wrong} 元`, ['250,300×3÷100=7,509'], { others: ['營收 250,300 元。'] }), 'written', wrong);
  assert.equal(verifyCalcs(['250,300×3÷100=7,509', '7,400×60=444,000'], [250300, 3, 60]), null);
  assert.equal(verifyCalcs(['7,500×60=450,000'], [7509, 60]), null, 'a number of a card is not rounded, only what was worked out');
});

// Cause 2: things that are needed are counted up.
test('26 cups for 25.25 is right where so many are needed; not 27, not an average, not money or years', () => {
  const others = ['固定成本 10.1萬，一杯賺 160 元，一個月開 25 天。'];
  const card = '固定成本 9 萬時，一天至少要賣 23 杯。';
  assert.equal(apply(card, '至少要賣 23 杯', '至少要賣 26 杯', ['10.1萬÷(160×25)=26'], { others }), 'written');
  assert.equal(apply(card, '至少要賣 23 杯', '至少要賣 26 杯', ['10.1萬÷(160×25)=25.25'], { others }), 'written');
  assert.equal(apply(card, '至少要賣 23 杯', '至少要賣 27 杯', ['10.1萬÷(160×25)=27'], { others }), 'calc');
  assert.equal(apply('平均一天賣 23 杯。', '平均一天賣 23 杯', '平均一天賣 26 杯', ['10.1萬÷(160×25)=26'], { others }), 'calc');
  assert.equal(apply('至少要 23 元。', '至少要 23 元', '至少要 26 元', ['10.1萬÷(160×25)=26'], { others }), 'calc');
  const title = '一天要賣幾杯才打平？';
  assert.equal(apply('平均一天賣 23 杯。', '平均一天賣 23 杯', '平均一天賣 26 杯', ['10.1萬÷(160×25)=26'], { others, title }), 'calc', 'an average under a title that asks what is needed');
  assert.equal(apply('一天 23 杯。', '一天 23 杯', '一天 26 杯', ['10.1萬÷(160×25)=26'], { others, title }), 'written');
  assert.equal(apply('淡季一天只賣 23 杯。', '只賣 23 杯', '只賣 26 杯', ['10.1萬÷(160×25)=26'], { others, title }), 'calc');
  const served = (was, is) => apply(was, was, is, ['10.1萬÷(160×25)=26'], { others, title });
  for (const text of ['每 100 位客人買 23 杯。', '每桌客人喝 23 杯。', '外帶的比例是 100 位客人 23 杯。'])
    assert.equal(served(text, text.replace('23', '26')), 'calc', `${text} says how much one has, whatever the title asks`);
  assert.equal(served('一杯賺 160 元，一天 23 杯。', '一杯賺 160 元，一天 26 杯。'), 'written', 'what one cup earns is no share');
  assert.equal(served('每桌至少要賣 23 杯。', '每桌至少要賣 26 杯。'), 'written', 'the sentence itself says it is needed');
  const table = '| 情境 | 每天杯數 | 月數 |\n|---|---|---|\n| 基準 | 23 | 23 |';
  const row = (cups, months) => apply(table, '| 基準 | 23 | 23 |', `| 基準 | ${cups} | ${months} |`, [`10.1萬÷(160×25)=${cups === 23 ? months : cups}`], { others, title: '一天要賣幾杯才打平？' });
  assert.equal(row(26, 23), 'written', 'the header says what is counted, the title that they are needed');
  assert.equal(row(23, 26), 'calc', 'months are not counted up');
});

/** One card judged as a whole. */
function judged(detail, edits, { others = [], summary = 'S', extra = {}, changedBefore = [], byAi = [], whole = () => false } = {}) {
  const rows = [['A', detail, summary], ...others];
  const map = rows.map(([id, text, sum = id]) => ({ id, parentId: null, title: id, kind: 'question', researched: true, summary: sum, detail: text }));
  const reads = new Map(map.map(({ id, summary: sum, detail: text }) => [id, { summary: sum, detail: text, locked: false, ...(id === 'A' ? extra : {}) }]));
  const now = new Map(map.map(card => [card.id, { summary: card.summary, detail: card.detail }]));
  const family = proofJudge(map, new Set(changedBefore), new Set(byAi)).family(
    map.map(({ id }, at) => ({ id, readonly: at > 0 })), reads, { now, changed: new Set(changedBefore), written: () => false, quote: true, ...(whole ? { whole } : {}) });
  const verdicts = family.verdicts('A', edits, []);
  const { refused, write } = verdicts.card('A', now);
  return { refused: plain(refused), text: write?.next.detail, ownStayed: plain(verdicts.ownStayed(now)) };
}

// Cause 3: the order of the edits decided.
test('an edit may start from a number that a later edit of the same answer puts in', () => {
  const detail = '回本要 5.0 年。\n每月賺 5.0萬。';
  const back = edit('A', '回本要 5.0 年。', '回本要 4.1 年。', ['300萬÷6.1萬÷12=4.1']);
  const profit = edit('A', '每月賺 5.0萬。', '每月賺 6.1萬。', ['20.1萬-14萬=6.1萬']);
  const others = [['B', '開辦要 300萬。'], ['C', '營收 20.1萬，成本 14萬。']];
  for (const edits of [[back, profit], [profit, back]]) assert.deepEqual(judged(detail, edits, { others }), { refused: [], text: '回本要 4.1 年。\n每月賺 6.1萬。', ownStayed: [] });
  assert.deepEqual(judged(detail, [back], { others }).refused, ['calc'], 'the number must really come in');
});

// Cause 4: the card's own number taken for one it quotes.
test('"this page\'s own estimate" is the card\'s number, whatever cards the sentence links to; a quoted one stays guarded', () => {
  const others = [['Rent', '租金 64萬。'], ['Pay', '人事 41.2萬。']];
  const own = '這一格是本頁估計的 64萬（見 [[Rent]]）。', quoted = '租金是 64萬（見 [[Rent]]）。';
  assert.deepEqual(judged(own, [edit('A', '本頁估計的 64萬', '本頁估計的 41.2萬')], { others }).refused, []);
  assert.deepEqual(judged(quoted, [edit('A', '租金是 64萬', '租金是 41.2萬')], { others }).refused, ['cited']);
});

test('"the rent this page uses" is a quoted number', () => {
  const others = [['Rent', '租金 64萬。'], ['Pay', '人事 41.2萬。']];
  assert.deepEqual(judged('本頁用的租金 64萬（見 [[Rent]]）。', [edit('A', '本頁用的租金 64萬', '本頁用的租金 41.2萬')], { others }).refused, ['cited']);
});

test('a worked-out number that happens to stand in an old quote is no old quote; a calculation that starts from one is', () => {
  const others = [['Rent', '租金 5.2萬。'], ['Beans', '租金 4.8萬（見 [[Rent]]），豆子另計。'], ['Base', '人事 9.6萬，兩人平分；店面 4.1萬。']];
  const worked = judged('一個人是 5.2萬。', [edit('A', '5.2萬', '4.8萬', ['9.6萬÷2=4.8萬'])], { others: [...others, ['Two', '有 2 個人。']] });
  assert.deepEqual(worked.refused, []);
  const stale = judged('加上店面是 5.2萬。', [edit('A', '5.2萬', '8.9萬', ['4.8萬+4.1萬=8.9萬'])], { others });
  assert.deepEqual(stale.refused, ['cited']);
});

// Cause 5: a card took what passed and left the rest.
test('one refused edit: the card is not written at all; without the rule for whole cards the others go in, as before', () => {
  const detail = '成本 30萬。\n一天賣 60 杯。', others = [['B', '成本 33萬。']];
  const edits = [edit('A', '成本 30萬。', '成本 33萬。'), edit('A', '一天賣 60 杯。', '一天賣 99 杯。', ['33萬÷5=99'])];
  assert.deepEqual(judged(detail, edits, { others }), { refused: ['calc'], text: undefined, ownStayed: [] });
  assert.equal(judged(detail, edits, { others, whole: null }).text, '成本 33萬。\n一天賣 60 杯。');
});

test('an edit that would leave the card it quotes holds the others back too, and the card is named', () => {
  const others = [['Rent', '租金 30萬。'], ['Pay', '人事 41.2萬。']];
  const out = judged('租金是 30萬（見 [[Rent]]）。\n人事 40.1萬。', [edit('A', '租金是 30萬', '租金是 41.2萬'), edit('A', '人事 40.1萬。', '人事 30萬。')], { others: [...others, ['X', '另一個 30萬。']] });
  assert.equal(out.text, undefined);
  assert.ok(out.refused.length && !out.refused.includes('cited'));
});

test('an answer that says a passage twice, changes nothing in one, or only adds a sentence does not stop the card; the added sentence stays out', () => {
  const detail = '成本 30萬。\n租金照舊。', others = [['B', '成本 33萬。']];
  const change = edit('A', '成本 30萬。', '成本 33萬。');
  const edits = [change, change, edit('A', '租金照舊。', '租金照舊。'), edit('A', '租金照舊。', '租金照舊。這裡偏樂觀。')];
  assert.deepEqual(judged(detail, edits, { others }), { refused: [], text: '成本 33萬。\n租金照舊。', ownStayed: [] });
  assert.equal(judged('回本 1.2', [edit('A', '回本 1.2', '回本 1.25')], { others: [['B', '回本 1.25']] }).text, '回本 1.25', 'a longer number is a change');
});

// Cause 6: a card an AI run changed was taken for the user's own words.
test('the summary of a card that AI changed is not called the user\'s', () => {
  const card = { summary: '成本 50萬。', extra: { detailBy: 'ai' }, changedBefore: ['A'], others: [['B', '成本 33萬。']] };
  assert.deepEqual(judged('成本 30萬。', [], { ...card }).ownStayed, ['A']);
  assert.deepEqual(judged('成本 30萬。', [], { ...card, byAi: ['A'] }).ownStayed, []);
  assert.deepEqual(judged('成本 30萬。', [], { ...card, byAi: ['A'], extra: { detailBy: 'ai', summaryBy: 'user' } }).ownStayed, ['A']);
});

// Cause 7: the preview has the words without the bold, and took only the rows that were the same to the letter.
test('the preview takes a passage whose bold it does not have', () => {
  const { contentHash } = load('core/content-hash.ts');
  const text = '費用如下。\n\n| 項目 | 金額 |\n|---|---|\n| 合計 | 約 900 元 |';
  const out = proofreadPreview(text, `v1:${contentHash(text)}`, '另一句。', '另一句。', [{ old: '| 合計 | **約 900 元** |', new: '| 合計 | **約 700 元** |' }]);
  assert.match(out.preview, /\| 合計 \| 約 700 元 \|/);
});

test('the AI leaves one old number in a card: the card keeps its old text and is named', async () => {
  const rows = [['T', null, '開店。'], ['Rent', 'T', '租金 5.2萬。'], ['Even', 'T', '租金 4.8萬（見 [[Rent]]）時要賣 60 杯。\n租金 4.8萬（見 [[Rent]]）是旺區。']];
  const out = await fix(rows, { Rent: '租金 4.8萬。' }, head => (head === 'Even' ? [edit('Even', '租金 4.8萬（見 [[Rent]]）時', '租金 5.2萬（見 [[Rent]]）時')] : []));
  assert.equal(out.text('Even'), rows[2][2]);
  assert.deepEqual([out.changed, out.result.notChanged], [[], [{ card: 'Even', reason: 'old' }]]);
});

test('a card is read after the ones it quotes: once, with what they say in the end', async () => {
  const rows = [['T', null, '開店。'], ['Rent', 'T', '租金 5.2萬。'],
    ['Back', 'T', '成本 14.8萬（見 [[Cost]]），其中租金 4.8萬（見 [[Rent]]）。'], ['Cost', 'T', '租金 4.8萬（見 [[Rent]]）加 10萬，共 14.8萬。']];
  const out = await fix(rows, { Rent: '租金 4.8萬。' }, head => head === 'Cost'
    ? [edit('Cost', rows[3][2], '租金 5.2萬（見 [[Rent]]）加 10萬，共 15.2萬。', ['5.2萬+10萬=15.2萬'])]
    : head === 'Back' ? [edit('Back', rows[2][2], '成本 15.2萬（見 [[Cost]]），其中租金 5.2萬（見 [[Rent]]）。')] : []);
  assert.deepEqual(out.asked.filter(id => id !== 'T'), ['Cost', 'Back']);
  assert.match(out.text('Back'), /15\.2萬.*5\.2萬/);
  assert.deepEqual(out.result.notChanged, []);
});

/** Rent changed; Cost quotes it and so does Even, which also quotes Cost. */
const chain = [['T', null, '開店。', { alignedTo: ['Rent:old'] }], ['Rent', 'T', '租金 5.2萬。'], ['Cost', 'T', '租金 4.8萬（見 [[Rent]]）加 10萬，共 14.8萬。'], ['Even', 'T', '成本 14.8萬（見 [[Cost]]）。']];
const goodCost = edit('Cost', chain[2][2], '租金 5.2萬（見 [[Rent]]）加 10萬，共 15.2萬。', ['5.2萬+10萬=15.2萬']);
const goodEven = edit('Even', chain[3][2], '成本 15.2萬（見 [[Cost]]）。');

test('a wrong idea about a card that is right already does not undo it, nor the one that quotes it', async () => {
  // The card above asks for one more change of Cost, and that one is wrong.
  const out = await fix(chain, { Rent: '租金 4.8萬。' }, head => head === 'Cost' ? [goodCost] : head === 'Even' ? [goodEven] : [edit('Cost', '共 15.2萬', '共 19.9萬', ['5.2萬+10萬=19.9萬'])]);
  assert.match(out.text('Cost'), /共 15\.2萬/);
  assert.equal(out.text('Even'), goodEven.new);
  assert.deepEqual(out.changed, ['Cost', 'Even']);
  assert.deepEqual(out.result.notChanged, [{ card: 'Cost', reason: 'calc' }]);
});

/** Cost changes once more after Even has quoted it, and Even does not follow; Sum quotes Even. */
const later = [['T', null, '開店。'], ['Rent', 'T', '租金 5.2萬。'], ['Cost', 'T', chain[2][2], { alignedTo: ['Tax:old'] }], ['Tax', 'Cost', '稅 0.1萬，租金 4.8萬（見 [[Rent]]）。'],
  ['Even', 'T', '成本 14.8萬（見 [[Cost]]），20% 是 2.96萬。'], ['Sum', 'T', '20% 是 2.96萬（見 [[Even]]）。']];
const laterReply = () => {
  let nth = 0;
  return (head, times) => head === 'Tax' ? [edit('Tax', '租金 4.8萬', '租金 5.2萬')]
    : head === 'Cost' ? (nth++ ? [edit('Cost', '共 15.2萬', '共 15.3萬', ['5.2萬+10萬+0.1萬=15.3萬'])] : [goodCost])
    : head === 'Even' && times === 1 ? [edit('Even', later[4][2], '成本 15.2萬（見 [[Cost]]），20% 是 3.04萬。', ['15.2萬×20÷100=3.04萬'])]
    : head === 'Sum' && times === 1 ? [edit('Sum', '2.96萬', '3.04萬')] : [];
};

test('a card that surely shows an old number in the end goes back, and so does the one that quotes what it had written', async () => {
  const out = await fix(later, { Rent: '租金 4.8萬。' }, laterReply());
  assert.match(out.text('Cost'), /15\.3萬/);
  assert.deepEqual([out.text('Even'), out.text('Sum')], [later[4][2], later[5][2]]);
  assert.deepEqual(out.result.notChanged.map(item => [item.card, item.reason]).sort(), [['Even', 'old'], ['Sum', 'back']]);
});

test('a card that can not go back, because the user changed it, is named too', async () => {
  const out = await fix(later, { Rent: '租金 4.8萬。' }, laterReply(), { failsAt: 'Even' });
  assert.deepEqual(out.result.notChanged.filter(item => item.card === 'Even').map(item => item.reason), ['half']);
});

test('Stop between two cards leaves none half new', async () => {
  const out = await fix(chain, { Rent: '租金 4.8萬。' }, head => (head === 'Cost' ? [goodCost] : [goodEven]), { onAsk: (head, controller) => head === 'Even' && controller.abort() });
  assert.equal(out.result.stopped, true);
  assert.equal(out.text('Cost'), '租金 5.2萬（見 [[Rent]]）加 10萬，共 15.2萬。', 'this one is all new');
  assert.equal(out.text('Even'), chain[3][2], 'this one all old');
});

test('two cards that quote each other end', async () => {
  const rows = [['T', null, '開店。'], ['Rent', 'T', '租金 5.2萬。'], ['A', 'T', '租金 4.8萬（見 [[Rent]]），見 [[B]]。'], ['B', 'T', '租金 4.8萬（見 [[Rent]]），見 [[A]]。']];
  const out = await fix(rows, { Rent: '租金 4.8萬。' }, head => 'AB'.includes(head) ? [edit(head, '租金 4.8萬', '租金 5.2萬')] : []);
  assert.deepEqual(out.changed.sort(), ['A', 'B']);
});

// What the first replay and the checker found: a card is also half new where the old number has no link, another unit or another way there.
const rent = [['T', null, '開店。'], ['Rent', 'T', '租金 5.2萬。']];
const takes = (id, old) => edit(id, old, old.replace('4.8萬', '5.2萬'));

test('an old number left in a sentence without a link: the card is written, and that sentence is named', async () => {
  const text = '租金 4.8萬（見 [[Rent]]）。\n4.8萬 已經偏高。';
  const run = edits => fix([...rent, ['Even', 'T', text]], { Rent: '租金 4.8萬。' }, head => (head === 'Even' ? edits : []));
  const first = takes('Even', '租金 4.8萬（見 [[Rent]]）。');
  const told = await run([first]);
  assert.deepEqual([told.changed, told.result.notChanged], [['Even'], [{ card: 'Even', reason: 'unsure' }]]);
  assert.deepEqual(told.result.unsure, [{ card: 'Even', sentences: ['4.8萬 已經偏高。'] }]);
  const whole = await run([first, edit('Even', '4.8萬', '5.2萬')]);
  assert.equal(whole.text('Even'), text.replaceAll('4.8萬', '5.2萬'), 'the second edit is not taken for one that is done');
  assert.deepEqual(whole.result.notChanged, []);
});

test('an old result left in the summary, in another unit: the card is read once more as it would be; what AI leaves again is named', async () => {
  const detail = '提撥是營收的 2%：每月 1,320–2,380 元（見 [[Income]]，營收 119,000 元）。', summary = '每月約 0.13–0.24 萬元。';
  const rows = [['T', null, '開店。'], ['Income', 'T', '營收 141,000 元。'], ['Fund', 'T', detail, { summary }]];
  const change = edit('Fund', detail, '提撥是營收的 2%：每月 1,320–2,820 元（見 [[Income]]，營收 141,000 元）。', ['141,000×2÷100=2,820']);
  const run = again => fix(rows, { Income: '營收 119,000 元。' }, (head, nth) => (head === 'Fund' ? (nth === 1 ? [change] : again) : []));
  const told = await run([]);
  assert.deepEqual([told.text('Fund'), told.result.unsure], [change.new, [{ card: 'Fund', sentences: [summary] }]]);
  assert.equal(told.asked.filter(id => id === 'Fund').length, 2);
  const right = await run([edit('Fund', '0.13–0.24 萬元', '0.13–0.28 萬元')]);
  assert.deepEqual([right.result.notChanged, right.summary('Fund')], [[], '每月約 0.13–0.28 萬元。']);
  const wrong = await run([edit('Fund', '0.13–0.24 萬元', '0.13–0.99 萬元')]);
  assert.deepEqual([wrong.text('Fund'), wrong.result.unsure.length], [change.new, 1], 'a wrong second answer does not cost the first');
});

test('the same number for something else does not stop the card: another card that has it now, or another unit', async () => {
  const text = '租金 4.8萬（見 [[Rent]]）。\n押金 4.8萬（見 [[Deposit]]）。\n一年 48,000 杯。';
  const out = await fix([...rent, ['Deposit', 'T', '押金 4.8萬。'], ['Even', 'T', text]], { Rent: '租金 4.8萬。' }, head => (head === 'Even' ? [takes('Even', '租金 4.8萬（見 [[Rent]]）。')] : []));
  assert.equal(out.text('Even'), text.replace('4.8萬', '5.2萬'));
});


test('a card that is right and then got no answer beside the cards below it stays, and that is told', async () => {
  const rows = [['T', null, '開店。'], ['Rent', 'T', '租金 5.2萬。'], ['Sum', 'T', '租金 4.8萬（見 [[Rent]]），水電照舊。', { alignedTo: ['Water:old'] }], ['Water', 'Sum', '水電 1.1萬（見 [[Rent]]，租金 4.8萬）。']];
  let sums = 0;
  const out = await fix(rows, { Rent: '租金 4.8萬。' }, head => {
    if (head === 'Water') return [takes('Water', '租金 4.8萬')];
    if (head === 'Sum' && sums++) throw new Error('no answer');
    return head === 'Sum' ? [takes('Sum', '租金 4.8萬')] : [];
  });
  assert.equal(sums, 2);
  assert.match(out.text('Sum'), /5\.2萬/);
  assert.deepEqual(out.result.notProofread, [{ card: 'Sum', reason: 'failed' }]);
});

test('of cards that quote each other in a circle the one that quotes the most is asked last, once', async () => {
  const quote = (...ids) => `租金 4.8萬（見 [[Rent]]）。${ids.map(id => `參考 [[${id}]]。`).join('')}`;
  const rows = [...rent, ['Big', 'T', quote('A', 'B', 'C')], ['A', 'T', quote('B')], ['B', 'T', quote('C')], ['C', 'T', quote('Big')]];
  const out = await fix(rows, { Rent: '租金 4.8萬。' }, head => (head === 'T' ? [] : [takes(head, '租金 4.8萬')]));
  assert.deepEqual(out.asked.filter(id => id !== 'T').sort(), ['A', 'B', 'Big', 'C']);
  assert.equal(out.asked.filter(id => id !== 'T').pop(), 'Big');
});

test('a chart that shows none of the changed numbers is not called old; one that does is', () => {
  const { syncCharts } = load('core/steps/tree-proof/chart-sync.ts');
  const stale = (chart, old, next) => syncCharts({ summary: 'S', detail: `內文 ${next}。\n\n\`\`\`mermaid\n${chart}\n\`\`\`` }, [{ old: `內文 ${old}。`, new: `內文 ${next}。` }]).stale;
  assert.equal(stale('xychart-beta\nbar [1, 2, 5]', '9,800 元', '8,700 元'), false);
  assert.equal(stale('flowchart LR\nA[第 12 步] --> B', '12 元', '14 元'), false);
  assert.equal(stale('xychart-beta\nbar [1.2, 2.4]', '23,800 元', '28,200 元'), true, '2.4 is 23,800 rounded');
});

test('a preview in its own words follows the numbers where it is certain', () => {
  const { previewNumberEdits } = load('core/old-numbers.ts');
  const edits = [{ old: '| 合計 | **約 1,320–2,380 元** |', new: '| 合計 | **約 1,320–2,820 元** |' }, { old: '租金 4.8萬。', new: '租金漲到 5.2萬。' }];
  const now = detail => ({ summary: '', detail });
  assert.deepEqual(plain(previewNumberEdits('每月共 1,320–2,380 元。', edits, now('約 1,320–2,820 元'))), [{ old: '每月共 1,320–2,380 元。', new: '每月共 1,320–2,820 元。' }]);
  assert.deepEqual(plain(previewNumberEdits('每月共 1,320–2,380 元。\n租金 4.8萬。', edits, now('約 1,320–2,820 元'))), [], 'one line that is not certain: all of it stays');
  const share = [{ old: '月營收 354,000 元，租金佔 20%。', new: '月營收 283,200 元，租金佔 25%。' }];
  const both = '月營收約 354,000 元\n| 租金占比 | 20% |\n| 外送抽成 | 20% |';
  assert.deepEqual(plain(previewNumberEdits(both, share, now('月營收 283,200 元，租金佔 25%。\n外送平台抽成 20%。'))), [], 'the same number of another thing still stands in the text');
  assert.deepEqual(plain(previewNumberEdits('共 2,380 元。', [{ old: 'A 2,380 元', new: 'A 2,820 元' }, { old: 'B 2,380 元', new: 'B 2,900 元' }], now(''))), [], 'two new numbers for one old: not certain');
});


test('a card that is both changed and written by the run is looked for with all it has said', () => {
  const [first, then] = ['營收 354,000 元。', '營收 301,000 元。'].map(detail => ({ summary: '', detail }));
  const before = saidBefore(new Map([['Income', [first]]]), new Map([['Income', [then]], ['Cost', [first]]]));
  assert.deepEqual(plain([...before]), [['Income', [first, then]], ['Cost', [first]]]);
});

// What the second look of the checker found.
test('an edit of a card that is only there to be read does not undo that card', async () => {
  const out = await fix(chain, { Rent: '租金 4.8萬。' }, head => head === 'Cost' ? [goodCost] : head === 'Even' ? [goodEven, edit('Cost', '共 15.2萬', '共 16.2萬')] : []);
  assert.match(out.text('Cost'), /15\.2萬/);
  assert.match(out.text('Even'), /15\.2萬/);
  assert.deepEqual(out.changed.sort(), ['Cost', 'Even']);
});

test('a card written twice in a run: the one that quotes what it said in between is asked again', async () => {
  const rows = [['T', null, '開店。'], ['Rent', 'T', '租金 5.2萬。'], ['Cost', 'T', chain[2][2], { alignedTo: ['Tax:old'] }], ['Tax', 'Cost', '稅 0.1萬，租金 4.8萬（見 [[Rent]]）。'], ['Even', 'T', chain[3][2]]];
  let nth = 0;
  const out = await fix(rows, { Rent: '租金 4.8萬。' }, (head, times) => {
    if (head === 'Tax') return [takes('Tax', '租金 4.8萬')];
    if (head === 'Cost') return nth++ ? [edit('Cost', '共 15.2萬', '共 15.3萬', ['5.2萬+10萬+0.1萬=15.3萬'])] : [goodCost];
    return head === 'Even' ? [times === 1 ? goodEven : edit('Even', '15.2萬', '15.3萬')] : [];
  });
  assert.match(out.text('Cost'), /15\.3萬/);
  assert.equal(out.text('Even'), '成本 15.3萬（見 [[Cost]]）。');
  assert.deepEqual([...new Set(out.changed)].sort(), ['Cost', 'Even', 'Tax']);
});

test('a small number with what it counts, left in the summary, is named', async () => {
  const detail = '租金 4.8萬（見 [[Rent]]），一天至少要賣 23 杯。';
  const change = edit('Even', detail, '租金 5.2萬（見 [[Rent]]），一天至少要賣 26 杯。', ['5.2萬÷2,000=26']);
  const rows = summary => [['T', null, '開店。'], ['Rent', 'T', '租金 5.2萬，2,000 元一份。'], ['Even', 'T', detail, { summary }]];
  const run = summary => fix(rows(summary), { Rent: '租金 4.8萬，2,000 元一份。' }, head => (head === 'Even' ? [change] : []));
  assert.deepEqual((await run('一天要賣 23 杯。')).result.unsure, [{ card: 'Even', sentences: ['一天要賣 23 杯。'] }]);
  assert.deepEqual((await run('一個月開 23 天。')).result.unsure, [], 'days are no cups');
});

// What the second replay found: right answers held back because another number was near or the same.
test('a number near the one that changed, or the same one of another plan, never holds a right answer back', async () => {
  const gym = (old, next, other) => fix([['T', null, '開健身房。'], ['Hall', 'T', `場地 ${next}。`], ['Plan', 'T', `場地 ${old}（見 [[Hall]]）。\n${other}`]],
    { Hall: `場地 ${old}。` }, head => (head === 'Plan' ? [edit('Plan', `場地 ${old}`, `場地 ${next}`)] : []));
  const right = async (out, sentences) => {
    assert.deepEqual([out.changed, out.asked.filter(id => id === 'Plan').length], [['Plan'], 1]);
    assert.deepEqual(out.result.unsure.flatMap(item => item.sentences), sentences);
  };
  await right(await gym('3.4 萬元', '3.9 萬元', '器材保險一年 33,800 元。'), []);
  await right(await gym('50.3 萬元', '58.1 萬元', '假如搬到郊區，場地約 50 萬元。'), []);
  const plan = '另一個方案：35.2 萬加 26.6 萬，共 61.8 萬元。';
  await right(await gym('61.8 萬元', '66.4 萬元', plan), [plan]);
});

test('one linked number left behind: the card is read once more as it would be, and the right answers are not lost', async () => {
  const text = '租金 4.8萬（見 [[Rent]]）時要賣 60 杯。\n旺區租金 4.8萬（見 [[Rent]]）。';
  const rows = [...rent, ['Even', 'T', text]];
  const first = edit('Even', '租金 4.8萬（見 [[Rent]]）時', '租金 5.2萬（見 [[Rent]]）時');
  const out = await fix(rows, { Rent: '租金 4.8萬。' }, (head, nth) => head !== 'Even' ? [] : nth === 1 ? [first] : [edit('Even', '旺區租金 4.8萬', '旺區租金 5.2萬')]);
  assert.equal(out.text('Even'), text.replaceAll('4.8萬', '5.2萬'));
  assert.deepEqual(out.result.notChanged, []);
});

// What the third look of the checker found.
test('two cards with the same number in one sentence: the one that did not change is no old quote', async () => {
  const text = '店租 4.8萬（見 [[Rent]]），倉庫 4.8萬（見 [[Store]]）。';
  const rows = [...rent, ['Store', 'T', '倉庫 4.8萬。'], ['Even', 'T', text]];
  const run = next => fix(rows, { Rent: '租金 4.8萬。' }, head => (head === 'Even' ? next : []));
  const out = await run([edit('Even', '店租 4.8萬', '店租 5.2萬')]);
  assert.equal(out.text('Even'), '店租 5.2萬（見 [[Rent]]），倉庫 4.8萬（見 [[Store]]）。');
  assert.deepEqual([out.asked.filter(id => id === 'Even').length, out.result.notChanged], [1, []]);
  const quoted = [['T', null, '開店。'], ['Rent', 'T', '租金 5.2萬。'], ['Store', 'T', '租金 4.8萬（見 [[Rent]]）。'], ['Even', 'T', '租金 4.8萬（見 [[Rent]]、[[Store]]）。']];
  const behind = await fix(quoted, { Rent: '租金 4.8萬。' }, () => []);
  assert.ok(behind.asked.includes('Even'), 'one that only quotes the changed card does not vouch for the number');
  const chance = [['T', null, '開店。'], ['Rent', 'T', '租金 5.2萬。'], ['Store', 'T', '倉庫 1.1萬。\n搬家要 4.8萬。'], ['Even', 'T', '租金 4.8萬（見 [[Rent]]），倉庫 1.1萬（見 [[Store]]）。']];
  assert.ok((await fix(chance, { Rent: '租金 4.8萬。' }, () => [])).asked.includes('Even'), 'nor does one that has it by chance and is named beside another number');
});

test('the second answer is held to the same rules: it may not turn a right quote into the number of another card', async () => {
  const text = '每月營業額 4.8萬（見 [[Rent]]）。\n另一處 4.8萬（見 [[Rent]]）。\n倉庫 7.7萬（見 [[Store]]）。';
  const rows = [...rent, ['Store', 'T', '倉庫 7.7萬。'], ['Even', 'T', text]];
  const out = await fix(rows, { Rent: '租金 4.8萬。' }, (head, nth) => head !== 'Even' ? []
    : nth === 1 ? [edit('Even', '每月營業額 4.8萬', '每月營業額 5.2萬')]
    : [edit('Even', '另一處 4.8萬', '另一處 5.2萬'), edit('Even', '每月營業額 5.2萬', '每月營業額 7.7萬')]);
  assert.doesNotMatch(out.text('Even'), /營業額 7\.7萬/);
  assert.equal(out.result.notChanged[0].card, 'Even');
});

test('an old number that also stands in a new sentence is still looked for in the summary', async () => {
  const rows = [['T', null, '開店。'], ['Income', 'T', '營收 312,000 元。'], ['Even', 'T', '營收 354,000 元（見 [[Income]]）。\n354,000 元夠付租金。', { summary: '每月 354,000 元。' }]];
  const out = await fix(rows, { Income: '營收 354,000 元。' }, head => head !== 'Even' ? []
    : [edit('Even', '營收 354,000 元', '營收 312,000 元'), edit('Even', '354,000 元夠付租金。', '有 354,000 元才夠付租金。')]);
  assert.deepEqual([out.result.notChanged, out.result.unsure], [[{ card: 'Even', reason: 'unsure' }], [{ card: 'Even', sentences: ['每月 354,000 元。'] }]]);
});

// What the fourth look of the checker found.
test('a chart that is left behind is still told after another edit of the card, written or refused', async () => {
  const chart = '\n\n```mermaid\nxychart-beta\nbar [4.8, 12.6]\n```';
  const rows = [['T', null, '開店。'], ['Rent', 'T', '租金 5.2萬。'], ['Cost', 'T', `租金 48,000 元（見 [[Rent]]）。\n押金兩個月。${chart}`, { alignedTo: ['Tax:old'] }], ['Tax', 'Cost', '稅 0.1萬，租金 48,000 元（見 [[Rent]]）。']];
  for (const next of [edit('Cost', '押金兩個月。', '押金要兩個月。'), edit('Cost', '押金兩個月。', '押金 99,999 元。', ['1+1=99,999'])]) {
    let costs = 0;
    const out = await fix(rows, { Rent: '租金 48,000 元。' }, head => head === 'Tax' ? [edit('Tax', '48,000 元', '52,000 元')]
      : head === 'Cost' ? (costs++ ? [next] : [edit('Cost', '48,000 元', '52,000 元')]) : []);
    assert.equal(costs, 2);
    assert.match(out.text('Cost'), /52,000[^]*bar \[4\.8/);
    assert.ok(out.result.notChanged.some(item => item.card === 'Cost' && item.reason === 'chart'), JSON.stringify(out.result.notChanged));
  }
});

test('a figure is counted up only where so many are needed: not percentage points, nor because the title asks for money', () => {
  assert.notEqual(apply('毛利至少要提高 2 個百分點。', '2 個百分點', '3 個百分點', ['28-25.6=3'], { others: ['毛利 28%，現況 25.6%。'] }), 'written');
  assert.notEqual(apply('一天來客 20 人。', '20 人', '26 人', ['760÷30=26'], { others: ['一個月 760 人，30 天。'], title: '開咖啡廳需要多少錢' }), 'written');
});

// What the third replay found. Reopening cost of a hotel: its own assumption, and a number of the same height elsewhere.
test('a calculation may start from what the card itself assumes, though another card has the number as an old quote', async () => {
  const hotel = mine => [['T', null, '開旅館。'], ['Rate', 'T', '月營收 52 萬元。\n貸款照工程 820 萬元算（見 [[Build]]）。'], ['Build', 'T', '工程 640 萬元，家具 151 件。'],
    ['Back', 'T', `月營收 48 萬元（見 [[Rate]]）。\n${mine}\n要 151 個月才賺得回來。`]];
  const answer = [edit('Back', '月營收 48 萬元', '月營收 52 萬元'), edit('Back', '要 151 個月', '要 164 個月', ['820萬÷5萬=164'])];
  const run = mine => fix(hotel(mine), { Rate: '月營收 48 萬元。' }, (head, nth) => (head === 'Back' && nth === 1 ? answer : []));
  const right = await run('假設要花 820 萬元，每月賺 5 萬元。');
  assert.match(right.text('Back'), /52 萬元[^]*要 164 個月/);
  assert.deepEqual(right.result.notChanged, []);
  const old = await run('工程 820 萬元（見 [[Build]]），每月賺 5 萬元。');
  assert.match(old.text('Back'), /要 151 個月/, 'an old quote of that card is still no base');
});
