// Which cards still quote a number another card no longer has (core/old-numbers.ts), on the texts of a real case: a café's costs were
// researched again, and the cards that quote them kept the old numbers. No AI call.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { load } = require('./support.cjs');
const { oldQuotes, numberChanges, reasonFor, goneNumbers } = load('core/old-numbers.ts');

const plain = value => JSON.parse(JSON.stringify(value));
const card = (id, title, detail, summary = '', extra = {}) => ({ id, title, file: title, path: `Notes/${title}.md`, researched: true, summary, detail, ...extra });
const PRICE_WAS = { summary: '中位客單價約170–215元，月營收約31.2–39.5萬元。', detail: '每天70位客人時，月營收約31.2–39.5萬元。' };
const price = card('price', '客單價', '每天70位客人時，月營收約28.4–35.7萬元。', '中位客單價約155–195元，月營收約28.4–35.7萬元。');
const rent = card('rent', '租金', '合理月租約3.2–6.4萬元。');
const RENT_WAS = { summary: '', detail: '合理月租約4.7–6.4萬元。' };
const shown = (...args) => plain(numberChanges(...args));
const quotes = (cards, before) => plain(oldQuotes(cards, new Map(before.map(([id, was]) => [id, [was]])))).map(item => [item.card, item.source, item.sentence]);

test('a sentence that links to the card and still has the number that went is behind; the others are not', () => {
  const cards = [price, rent,
    card('beans', '咖啡豆', '依月營收31.2–39.5萬元（見 [[客單價]]），豆子約占8%。\n另一句沒有數字。'),
    card('followed', '杯材', '依月營收28.4–35.7萬元（見 [[客單價]]）。'),
    card('chance', '裝潢', '木作報價31.2–39.5萬元。'),
    card('no link here', '設備', '月營收31.2–39.5萬元。\n見 [[客單價]] 的說明。')];
  assert.deepEqual(quotes(cards, [['price', PRICE_WAS]]), [['beans', 'price', '依月營收31.2–39.5萬元（見 [[客單價]]），豆子約占8%。']]);
});

test('a number that stays in the card (6.4萬) is not behind, and a whole number below 100 is no sign of it', () => {
  assert.deepEqual(plain(goneNumbers(RENT_WAS, rent)), [47000]);
  const cards = [rent, card('a', '打平', '租金4.7–6.4萬元（見 [[租金]]）。'), card('b', '人流', '最高6.4萬元，見 [[租金]]。')];
  assert.deepEqual(quotes(cards, [['rent', RENT_WAS]]).map(item => item[0]), ['a']);
  const guests = card('g', '客人', '每天60位。');
  assert.deepEqual(quotes([guests, card('q', '座位', '每天70位（見 [[客人]]）。')], [['g', { summary: '', detail: '每天70位。' }]]), []);
});

test('one sentence can quote several cards; a footnote that is a card, a table row and an alias count as links', () => {
  const cards = [price, rent,
    card('both', '一天要賣幾杯才打平', '月營收31.2–39.5萬元（見 [[客單價]]）、租金4.7–6.4萬元（見 [[租金|房租]]）。'),
    card('note', '行銷', '月營收31.2–39.5萬元[^1]。\n\n[^1]: [[客單價]]'),
    card('row', '損益', '| 項目 | 數字 |\n|---|---|\n| 租金（見 [[租金]]） | 4.7–6.4萬元 |')];
  assert.deepEqual(quotes(cards, [['price', PRICE_WAS], ['rent', RENT_WAS]]).map(item => item.slice(0, 2)), [['both', 'price'], ['both', 'rent'], ['note', 'price'], ['row', 'rent']]);
});

test('the update log may keep the old number, and a card that is not researched is not asked', () => {
  const cards = [price,
    card('log', '咖啡豆', '月營收28.4–35.7萬元（見 [[客單價]]）。\n\n### 更新紀錄\n2026-12-07　原本寫31.2–39.5萬元，見 [[客單價]]'),
    card('idea', '點子', '月營收31.2–39.5萬元（見 [[客單價]]）。', '', { researched: false })];
  assert.deepEqual(quotes(cards, [['price', PRICE_WAS]]), []);
});

test('each number is shown with what stands there now: the summary first, one entry for a range, nothing invented', () => {
  assert.deepEqual(shown(PRICE_WAS, price, [312000, 395000]), [{ was: '31.2–39.5萬元', now: '28.4–35.7萬元' }]);
  assert.deepEqual(shown(RENT_WAS, rent, [47000]), [{ was: '4.7–6.4萬元', now: '3.2–6.4萬元' }]);
  // The new text has a number of the same kind, but about something else.
  assert.deepEqual(shown(RENT_WAS, { summary: '', detail: '押金通常抓2.5–3.5萬元，看屋況。' }, [47000]), [{ was: '4.7–6.4萬元' }]);
  assert.deepEqual(shown({ summary: '', detail: 'Rent is $47,000 a month.' }, { summary: '', detail: 'Rent is $32,000 a month.' }, [47000]), [{ was: '47,000', now: '32,000' }]);
});

test('the successor of a total is the new total, not the number whose words happen to match; a doubtful one is not shown', () => {
  const was = { summary: '2026 年每月約編 4.0 萬–5.2 萬元：行銷 5,000–15,000 元、維修 1,400–3,700 元。', detail: '行銷、設備維修與折舊三項，2026 年每月合計約編 4.0 萬–5.2 萬元，其中約 33,333 元是折舊。' };
  const now = { summary: '行銷每月約0.9–2.4萬元、保養維修約1,200–4,600元、折舊約3.3萬元。', detail: '三項合計每月約 4.4–6.2 萬元，其中當月要付現的只有行銷與保養維修。' };
  assert.deepEqual(shown(was, now, [40000, 52000]), [{ was: '4.0 萬–5.2 萬元', now: '4.4–6.2 萬元' }]);
  assert.deepEqual(shown(was, { ...now, detail: '' }, [40000, 52000]), [{ was: '4.0 萬–5.2 萬元' }]);
  // The new range is made of numbers the old text had elsewhere.
  const rent = '一般商圈，月租約4.7–6.4萬元。文山區約3.2萬元。';
  assert.deepEqual(shown({ summary: rent, detail: '' }, { summary: '一般商圈，月租約3.2–6.4萬元。', detail: '' }, [47000]), [{ was: '4.7–6.4萬元', now: '3.2–6.4萬元' }]);
});

test('the reason is the one the AI wrote in the update log since; without one there is none', () => {
  const log = line => ({ summary: '', detail: `內文\n\n### 更新紀錄\n2026-12-01　結論原本寫「月租約4.7–6.4萬元」，改成「更早」：舊的原因\n${line}` });
  const before = { summary: '', detail: '內文\n\n### 更新紀錄\n2026-12-01　結論原本寫「月租約4.7–6.4萬元」，改成「更早」：舊的原因' };
  assert.equal(reasonFor(before, log('2026-12-24　新的結論；結論拿掉「每天60位」：沒有依據；結論原本寫「月租約4.7–6.4萬元」，改成「月租約3.2–6.4萬元」：查到今年的行情；結論拿掉「其他」：重複'), [47000]), '查到今年的行情');
  assert.equal(reasonFor(before, log('2026-12-24　結論原本寫「月租約4.7–6.4萬元」，這次沒有留下，AI 沒有說明原因'), [47000]), undefined);
  assert.equal(reasonFor(before, before, [47000]), undefined);
  assert.equal(reasonFor({ summary: '', detail: '' }, { summary: '', detail: '2026-12-24　New; the conclusion said "Rent is 47,000", now "Rent is 32,000": a newer listing; taken out of the conclusion: "x": y' }, [47000]), 'a newer listing');
});

test('on a big map the sentences of a card that never names the changed one are not read', () => {
  const map = other => {
    const filler = `這是一段很長的內文，月營收約12.3–45.6萬元，見 [[${other}]]。\n`.repeat(250);
    return [price, card('beans', '咖啡豆', '月營收31.2–39.5萬元（見 [[客單價]]）。'), ...Array.from({ length: 300 }, (_, i) => card(`c${i}`, `卡片${i}`, filler))];
  };
  const took = cards => {
    const from = performance.now();
    assert.equal(oldQuotes(cards, new Map([['price', [PRICE_WAS]]])).length, 1);
    return performance.now() - from;
  };
  took(map('別張').slice(0, 20));
  const without = took(map('別張')), every = took(map('客單價'));
  assert.ok(without * 3 < every, `${without} of ${every}`);
});
