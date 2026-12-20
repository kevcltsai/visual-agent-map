// The kind of a book (插圖書 / 圖解書 / 圖集): the root key, the run's copy, the profile numbers and the estimate. No kind = today's numbers.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const S = require('./support.cjs');
const kind = S.load('core/book-pipeline/book-kind.ts');
const model = S.load('core/book-pipeline/model.ts');
const machine = S.load('core/book-pipeline/machine.ts');
const est = S.load('core/book-pipeline/estimate.ts');
const fmLib = S.load('core/repository-frontmatter.ts', { obsidian: S.obsidian });

const plain = value => JSON.parse(JSON.stringify(value));
const NOW = '2026-12-08T00:00:00.000Z';

test('root key: figures and atlas read back; absent or any unknown value reads as illustrated', () => {
  assert.equal(kind.readBookKind({ 'book-kind': 'figures' }), 'figures');
  assert.equal(kind.readBookKind({ 'book-kind': 'atlas' }), 'atlas');
  for (const raw of [{}, { 'book-kind': 'illustrated' }, { 'book-kind': 'comic' }, { 'book-kind': 3 }, { 'book-kind': null }, { 'book-kind': ['atlas'] }, { 'book-kind': 'Atlas' }])
    assert.equal(kind.readBookKind(raw), 'illustrated', JSON.stringify(raw));
});

test('checkBookKind: an unknown value reads as illustrated but is flagged; absent, null and illustrated are not', () => {
  for (const v of [undefined, null, 'illustrated']) assert.deepEqual(plain(kind.checkBookKind(v)), { kind: 'illustrated', unreadable: false }, String(v));
  for (const v of ['comic', 3, ['atlas'], 'Atlas', '']) assert.deepEqual(plain(kind.checkBookKind(v)), { kind: 'illustrated', unreadable: true }, JSON.stringify(v));
  assert.deepEqual(plain(kind.checkBookKind('atlas')), { kind: 'atlas', unreadable: false });
});

test('root key write: figures and atlas set it, illustrated removes it, nothing else in the note changes', () => {
  assert.deepEqual(plain(kind.bookKindFrontmatter('atlas')), { 'book-kind': 'atlas' });
  assert.deepEqual(plain(kind.bookKindFrontmatter('figures')), { 'book-kind': 'figures' });
  assert.deepEqual(plain(kind.bookKindFrontmatter('illustrated')), { 'book-kind': null });
  const note = '---\ntitle: Book\nbook-reading-minutes: 60\n---\nbody\n';
  const set = fmLib.setFrontmatterKeys(note, kind.bookKindFrontmatter('atlas'));
  assert.equal(kind.readBookKind(fmLib.frontmatter(set)), 'atlas');
  assert.equal(fmLib.frontmatter(set)['book-reading-minutes'], 60);
  assert.equal(fmLib.setFrontmatterKeys(set, kind.bookKindFrontmatter('illustrated')), note, 'picking 插圖書 again leaves the note as it was');
});

test('saved run: kind is copied at start; no kind or illustrated writes no field; an unknown saved value still opens and reads as illustrated', () => {
  const atlas = machine.newBookPipeline({ runId: 'r', order: ['a'], now: NOW, kind: 'atlas' });
  assert.equal(atlas.kind, 'atlas');
  assert.equal(model.readBookPipeline({ bookPipeline: atlas }).kind, 'usable');
  for (const input of [undefined, 'illustrated']) {
    const data = machine.newBookPipeline({ runId: 'r', order: ['a'], now: NOW, ...(input ? { kind: input } : {}) });
    assert.equal('kind' in data, false);
  }
  const unknown = { ...atlas, kind: 'comic' };
  const read = model.readBookPipeline({ bookPipeline: unknown });
  assert.equal(read.kind, 'usable', 'an unknown value never makes the run unusable');
  assert.equal(kind.bookKindOf(read.data.kind), 'illustrated');
  const old = machine.newBookPipeline({ runId: 'r', order: ['a'], now: NOW });
  assert.equal(kind.bookKindOf(model.readBookPipeline({ bookPipeline: old }).data.kind), 'illustrated');
});

test('profile: text shares, picture plans and the fewest usable pictures (starting values)', () => {
  const p = kind.BOOK_KIND_PROFILE;
  assert.equal(p.illustrated.textShare, 1); assert.equal(p.figures.textShare, 0.5); assert.equal(p.atlas.textShare, 0.3);
  assert.equal(p.illustrated.pictures, 'role'); assert.equal(p.figures.pictures, 'point');
  assert.deepEqual(plain(p.atlas.pictures), { plan: 6, keepMin: 1, keepMax: 1 });
  assert.deepEqual([p.illustrated.fewestUsable, p.figures.fewestUsable, p.atlas.fewestUsable], [0, 1, 1]);
  assert.equal(kind.kindTextCeiling('illustrated', 1234), 1234);
  assert.equal(kind.kindTextCeiling('figures', 1501), 750);
  assert.equal(kind.kindTextCeiling('atlas', 1500), 450);
});

test('estimate: no kind or illustrated = today\'s numbers; atlas adds 3 calls a chapter, figures 5', () => {
  assert.equal(JSON.stringify(est.bookChapterCalls()), JSON.stringify({ plan: 1, write: 2, images: 2, look: 3, diagram: 1, proof: 2, aiProof: 5 }));
  assert.equal(JSON.stringify(est.bookChapterCalls('illustrated')), JSON.stringify(est.bookChapterCalls()));
  assert.equal(est.bookChapterCalls('atlas').kind, 3);
  assert.equal(est.bookChapterCalls('figures').kind, 5);
  for (const n of [1, 2, 10]) {
    assert.equal(est.bookBaseCalls(n, 'illustrated'), est.bookBaseCalls(n));
    assert.equal(est.bookBaseCalls(n, 'atlas'), est.bookBaseCalls(n) + 3 * n);
    assert.equal(est.bookBaseCalls(n, 'figures'), est.bookBaseCalls(n) + 5 * n);
    assert.equal(est.bookEstimatedCalls(n, 'atlas'), Math.ceil(est.bookBaseCalls(n, 'atlas') * 1.2));
  }
  assert.equal(est.bookCallCap(10, 300, 'atlas'), Math.max(300, Math.ceil(1.5 * est.bookEstimatedCalls(10, 'atlas'))));
  assert.equal(est.bookEstimatedTokens(20, 'atlas'), est.bookEstimatedCalls(20, 'atlas') * 35_000);
});

test('atlas reader: in a translation the Sources heading, a credit line and a question without a question mark are found by their place in the original', () => {
  const { markSources, isQuestion, isCreditLine } = S.load('experiences/sharing/ebook/book.ts');
  const el = (tagName, textContent) => { const marks = new Set(); return { tagName, textContent, hasAttribute: name => marks.has(name), setAttribute: name => marks.add(name) }; };
  const original = { children: [el('P', '正文'), el('P', '來源：農業部'), el('BLOCKQUOTE', '你會簽名嗎？'), el('H3', '來源')] };
  const translated = { children: [el('P', '本文'), el('P', '出典：農業省'), el('BLOCKQUOTE', 'あなたは署名しますか。'), el('H3', '出典')] };
  assert.equal(isQuestion(translated.children[2]), false, 'its own words do not show that it is a question');
  markSources(translated, original);
  assert.deepEqual(translated.children.map(isQuestion), [false, false, true, false]);
  assert.deepEqual([isCreditLine(translated.children[0]), isCreditLine(translated.children[1])], [false, true]);
  assert.equal(translated.children[3].hasAttribute('data-eb-sources'), true);
  assert.equal(isQuestion(el('BLOCKQUOTE', '一句引文。')), false, 'a quotation stays in the text');
});
