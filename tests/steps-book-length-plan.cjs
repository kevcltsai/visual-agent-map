// The book's length plan: reading time to a total, ceilings per card, every card kept (the time shrinks words, never cards), points per card,
// the reading-time key in the root note, the saved run's length plan, and the card length setting as a ceiling.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const S = require('./support.cjs');
const lp = S.load('core/book-pipeline/length-plan.ts');
const model = S.load('core/book-pipeline/model.ts');
const settings = S.load('core/book-pipeline/settings.ts');
const machine = S.load('core/book-pipeline/machine.ts');

const plain = value => JSON.parse(JSON.stringify(value));
const node = (id, parentId, title = id) => ({ id, parentId, title });
/** A map of `chapters` chapters, each with `sections` sections; the root is `r`. */
function tree(chapters, sections = 0) {
  const nodes = [node('r', null)];
  for (let c = 1; c <= chapters; c++) {
    nodes.push(node(`c${c}`, 'r'));
    for (let s = 1; s <= sections; s++) nodes.push(node(`c${c}s${s}`, `c${c}`));
  }
  return nodes;
}
const sum = obj => Object.values(obj).reduce((a, b) => a + b, 0);

test('reading time: 30 min is 7,500 字, 1 h 15,000, 3 h 45,000; English 230 words a minute; the unit follows the language', () => {
  assert.equal(lp.lengthTotal(30, '字'), 7500);
  assert.equal(lp.lengthTotal(60, '字'), 15000);
  assert.equal(lp.lengthTotal(180, '字'), 45000);
  assert.equal(lp.lengthTotal(60, 'words'), 13800);
  assert.equal(lp.unitForLanguage('en'), 'words');
  assert.equal(lp.unitForLanguage('en-US'), 'words');
  assert.equal(lp.unitForLanguage('zh-TW'), '字');
  assert.equal(lp.unitForLanguage(undefined), '字');
  for (const id of ['zh-CN', 'ja', 'ko', 'same-as-input']) assert.equal(lp.unitForLanguage(id), '字', id);
  for (const id of ['es', 'fr', 'de', 'pt', 'ru', 'ar', 'th', 'vi']) assert.equal(lp.unitForLanguage(id), 'words', id);
  assert.equal(lp.minutesOf(7500, '字'), 30);
  assert.equal(lp.minutesOf(0, '字'), 0);
});

test('reading time: custom minutes are held to 10..600 and rounded', () => {
  assert.equal(lp.clampReadingMinutes(3), 10);
  assert.equal(lp.clampReadingMinutes(9999), 600);
  assert.equal(lp.clampReadingMinutes(42.6), 43);
});

test('ceilings: the preface takes at most 10% (and 1000 字), a chapter without sections its whole share, and the sum never exceeds the total', () => {
  const shape = lp.lengthShapeOf(tree(4), 'r');
  const c = lp.cardCeilings({ total: 7500, unit: '字' }, shape);
  assert.equal(c.r, 750);
  assert.equal(c.c1, Math.floor((7500 - 750) / 4));
  assert.ok(sum(c) <= 7500);
  const big = lp.cardCeilings({ total: 45000, unit: '字' }, shape);
  assert.equal(big.r, 1000, 'the preface is held to 1000 字');
  assert.equal(lp.cardCeilings({ total: 13800, unit: 'words' }, shape).r, 600, 'and to 600 words');
});

test('ceilings: weights split the share (a heavy chapter gets more); a chapter with sections keeps a page of 15% held to 300-1000 and the rest goes to the sections by weight', () => {
  const shape = lp.lengthShapeOf(tree(2, 2), 'r');
  const c = lp.cardCeilings({ total: 20000, unit: '字', weights: { c1: 3, c2: 1, c1s1: 3, c1s2: 1 } }, shape);
  assert.ok(c.c1 > c.c2 || c.c1s1 > c.c2s1);
  const share1 = c.c1 + c.c1s1 + c.c1s2;
  const share2 = c.c2 + c.c2s1 + c.c2s2;
  assert.ok(share1 > share2 * 2, 'weight 3 against 1');
  assert.ok(c.c1 >= 300 && c.c1 <= 1000, 'page held to 300-1000');
  assert.ok(c.c1s1 > c.c1s2, 'section weights');
  assert.ok(sum(c) <= 20000);
  const small = lp.cardCeilings({ total: 2000, unit: '字' }, shape);
  assert.ok(small.c1 <= (2000 - 200) / 2 / 2 + 1, 'a small share never gives the page more than half');
  assert.ok(sum(small) <= 2000);
});

test('ceilings: a missing weight reads as 2 and one outside 1..3 is held', () => {
  const shape = lp.lengthShapeOf(tree(2), 'r');
  const a = lp.cardCeilings({ total: 10000, unit: '字' }, shape);
  const b = lp.cardCeilings({ total: 10000, unit: '字', weights: { c1: 2, c2: 2 } }, shape);
  assert.deepEqual(plain(a), plain(b));
  const c = lp.cardCeilings({ total: 10000, unit: '字', weights: { c1: 99, c2: -5 } }, shape);
  const d = lp.cardCeilings({ total: 10000, unit: '字', weights: { c1: 3, c2: 1 } }, shape);
  assert.deepEqual(plain(c), plain(d));
});

test('ceilings: a book without the root has no preface ceiling', () => {
  const shape = lp.lengthShapeOf(tree(2).slice(1), 'r');
  assert.equal(shape.preface, undefined);
  assert.equal(lp.cardCeilings({ total: 4000, unit: '字' }, shape).c1, 2000);
});

test('shape: the root is the preface, its children chapters, deeper cards sections of their chapter (flat)', () => {
  const nodes = [node('r', null), node('a', 'r'), node('a1', 'a'), node('a2', 'a1'), node('b', 'r')];
  assert.deepEqual(plain(lp.lengthShapeOf(nodes, 'r')), { preface: 'r', chapters: [{ id: 'a', sections: ['a1', 'a2'] }, { id: 'b', sections: [] }] });
  assert.deepEqual(plain(lp.leafCards(lp.lengthShapeOf(nodes, 'r'))), ['a1', 'a2', 'b']);
});

test('owner 2026-12-09: the length never leaves a card out; a 34-card outline at 15 minutes keeps all 34, each leaf at the floor, the total rises', () => {
  assert.equal(lp.fitToLength, undefined, 'no program that leaves cards out to fit the time');
  assert.equal(lp.plannedCards, undefined, 'no count of cards that fit');
  const nodes = tree(6, 4).concat([node('c7', 'r'), node('c8', 'r'), node('c9', 'r')]); // preface + 6 x (page + 4) + 3 = 34
  assert.equal(nodes.length, 34);
  const shape = lp.lengthShapeOf(nodes, 'r');
  const total = lp.lengthTotal(15, '字');
  const eff = lp.effectiveCeilings({ total, unit: '字' }, shape);
  assert.equal(Object.keys(eff).length, 34, 'every card of the outline has a ceiling');
  for (const id of lp.leafCards(shape)) assert.ok(eff[id] >= lp.cardFloor('字'), id);
  assert.ok(lp.expectedMinutes(eff, Object.keys(eff), '字') > 15, 'the book takes longer than asked instead of dropping cards');
  const long = lp.effectiveCeilings({ total: lp.lengthTotal(600, '字'), unit: '字' }, shape);
  assert.ok(long.c1s1 > eff.c1s1, 'a longer time gives each card more words');
});

test('R1 B4 M2 effective ceilings: a leaf never counts below the floor, the owner\'s own maximum (the same unit) is the smaller one, pages and the preface follow it too', () => {
  const nodes = tree(8, 3);
  const raw = lp.cardCeilings({ total: 3000, unit: '字' }, lp.lengthShapeOf(nodes, 'r'));
  const shape = lp.lengthShapeOf(nodes, 'r');
  const eff = lp.effectiveCeilings({ total: 3000, unit: '字' }, shape);
  assert.ok(lp.leafCards(shape).some(id => raw[id] < 700), 'the raw split is below the floor');
  assert.ok(lp.leafCards(shape).every(id => eff[id] === Math.max(raw[id], 700)), 'every leaf is held at the floor');
  assert.ok(Object.keys(raw).filter(id => !lp.leafCards(shape).includes(id)).every(id => eff[id] === raw[id]), 'a page and the preface are as split');
  const capped = lp.effectiveCeilings({ total: 45000, unit: '字', ownerLength: '最多 800 字' }, lp.lengthShapeOf(tree(2), 'r'));
  assert.deepEqual(plain(capped), { r: 800, c1: 800, c2: 800 });
  const range = lp.effectiveCeilings({ total: 45000, unit: '字', ownerLength: '5000–8000 字' }, lp.lengthShapeOf(tree(2), 'r'));
  assert.equal(range.c1, 8000);
  const other = lp.effectiveCeilings({ total: 45000, unit: '字', ownerLength: 'at most 800 words' }, lp.lengthShapeOf(tree(2), 'r'));
  assert.equal(other.c1, lp.cardCeilings({ total: 45000, unit: '字' }, lp.lengthShapeOf(tree(2), 'r')).c1, 'another unit is not compared');
  const tiny = lp.effectiveCeilings({ total: 45000, unit: '字', ownerLength: '最多 300 字' }, lp.lengthShapeOf(tree(2), 'r'));
  assert.equal(tiny.c1, 300, 'the owner\'s maximum wins over the floor');
  assert.equal(lp.effectiveCeilings({ total: 45000, unit: '字', ownerLength: '不明' }, lp.lengthShapeOf(tree(2), 'r')).c1, raw2());
  function raw2() { return lp.cardCeilings({ total: 45000, unit: '字' }, lp.lengthShapeOf(tree(2), 'r')).c1; }
});

test('points: the range follows the ceiling (1-2 up to 800 .. 5-6 above 5000), scaled by 0.6 for words; a page or no ceiling keeps 3-6', () => {
  assert.deepEqual(plain(lp.pointsRange(800, '字')), { min: 1, max: 2 });
  assert.deepEqual(plain(lp.pointsRange(801, '字')), { min: 2, max: 3 });
  assert.deepEqual(plain(lp.pointsRange(1500, '字')), { min: 2, max: 3 });
  assert.deepEqual(plain(lp.pointsRange(1501, '字')), { min: 4, max: 5 });
  assert.deepEqual(plain(lp.pointsRange(2500, '字')), { min: 4, max: 5 });
  assert.deepEqual(plain(lp.pointsRange(2501, '字')), { min: 5, max: 6 });
  assert.deepEqual(plain(lp.pointsRange(480, 'words')), { min: 1, max: 2 });
  assert.deepEqual(plain(lp.pointsRange(481, 'words')), { min: 2, max: 3 });
  assert.deepEqual(plain(lp.pointsRange(undefined, '字')), { min: 3, max: 6 });
  assert.deepEqual(plain(lp.pointsRange(500, '字', true)), { min: 3, max: 6 });
});

test('expectedMinutes: the kept cards\' ceilings in minutes', () => {
  assert.equal(lp.expectedMinutes({ a: 2500, b: 2500, c: 9999 }, ['a', 'b'], '字'), 20);
  assert.equal(lp.expectedMinutes({}, ['a'], '字'), 0);
});

test('root key: book-reading-minutes reads a number or numeric string, clamps, ignores anything else, and writes null for absent', () => {
  assert.equal(model.readBookReadingMinutes({ 'book-reading-minutes': 30 }), 30);
  assert.equal(model.readBookReadingMinutes({ 'book-reading-minutes': ' 45 ' }), 45);
  assert.equal(model.readBookReadingMinutes({ 'book-reading-minutes': 2 }), 10);
  assert.equal(model.readBookReadingMinutes({ 'book-reading-minutes': 5000 }), 600);
  assert.equal(model.readBookReadingMinutes({ 'book-reading-minutes': 'an hour' }), undefined);
  assert.equal(model.readBookReadingMinutes({}), undefined);
  assert.deepEqual(plain(model.bookReadingMinutesFrontmatter(undefined)), { 'book-reading-minutes': null });
  assert.deepEqual(plain(model.bookReadingMinutesFrontmatter(60)), { 'book-reading-minutes': 60 });
});

const NOW = '2026-12-07T00:00:00.000Z';
const lengthPlan = { minutes: 30, unit: '字', total: 7500, weights: {}, round: 0 };

test('saved run: a length plan and left-out cards read back; an older run without them is unchanged', () => {
  const data = machine.newBookPipeline({ runId: 'r1', order: ['a', 'b'], now: NOW, lengthPlan });
  assert.deepEqual(plain(data.lengthPlan), lengthPlan);
  const read = model.readBookPipeline({ bookPipeline: { ...data, leftOut: { x: {}, y: { into: 'a' } } } });
  assert.equal(read.kind, 'usable');
  assert.deepEqual(plain(read.data.leftOut), { x: {}, y: { into: 'a' } });
  const old = machine.newBookPipeline({ runId: 'r1', order: ['a', 'b'], now: NOW });
  assert.equal('lengthPlan' in old, false);
  assert.equal(model.readBookPipeline({ bookPipeline: old }).kind, 'usable');
});

test('saved run: a malformed length plan or left-out list makes the run unusable (kept as saved), never half-read', () => {
  const data = machine.newBookPipeline({ runId: 'r1', order: ['a'], now: NOW, lengthPlan });
  for (const bad of [{ ...lengthPlan, unit: 'cm' }, { ...lengthPlan, minutes: 0 }, { ...lengthPlan, weights: { a: 'x' } }, 'text'])
    assert.equal(model.readBookPipeline({ bookPipeline: { ...data, lengthPlan: bad } }).kind, 'unusable');
  assert.equal(model.readBookPipeline({ bookPipeline: { ...data, leftOut: { x: { into: 3 } } } }).kind, 'unusable');
  assert.equal(model.readBookPipeline({ bookPipeline: { ...data, leftOut: ['x'] } }).kind, 'unusable');
});

test('card length setting: with a ceiling it is "不超過 N 字" / "at most N words" and parses as a maximum only; the owner\'s smaller maximum in the same unit wins', () => {
  const zh = settings.cardLengthSetting(undefined, false, 'zh-TW', { n: 1200, unit: '字' });
  assert.equal(zh, '不超過 1200 字');
  assert.deepEqual(plain(settings.lengthRange(zh)), { min: 1, max: 1200, unit: '字' });
  const en = settings.cardLengthSetting(undefined, false, 'en', { n: 700, unit: 'words' });
  assert.equal(en, 'at most 700 words');
  assert.deepEqual(plain(settings.lengthRange(en)), { min: 1, max: 700, unit: 'words' });
  assert.equal(settings.cardLengthSetting('500–1000 字', false, 'zh-TW', { n: 1500, unit: '字' }), '不超過 1000 字');
  assert.equal(settings.cardLengthSetting('3000–5000 字', false, 'zh-TW', { n: 1500, unit: '字' }), '不超過 1500 字', 'the ceiling is smaller');
  assert.equal(settings.cardLengthSetting('300–400 words', false, 'zh-TW', { n: 1500, unit: '字' }), '不超過 1500 字', 'another unit is not compared');
});

test('card length setting: without a ceiling nothing changes (the owner\'s text, the page range)', () => {
  assert.equal(settings.cardLengthSetting('1000–2000 字', false), '1000–2000 字');
  assert.equal(settings.cardLengthSetting(undefined, true, 'zh-TW'), '600–1000 字');
  assert.equal(settings.cardLengthSetting('3000–5000 字', true), '600–1000 字');
});
