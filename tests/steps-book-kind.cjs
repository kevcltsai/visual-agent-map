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
  assert.equal(p.illustrated.textShare, 1); assert.equal(p.figures.textShare, 0.5); assert.equal(p.atlas.textShare, 0.2);
  assert.equal(p.illustrated.pictures, 'role'); assert.equal(p.figures.pictures, 'point');
  assert.deepEqual(plain(p.atlas.pictures), { plan: 12, keepMin: 5, keepMax: 10 });
  assert.deepEqual([p.illustrated.fewestUsable, p.figures.fewestUsable, p.atlas.fewestUsable], [0, 1, 3]);
  assert.equal(kind.kindTextCeiling('illustrated', 1234), 1234);
  assert.equal(kind.kindTextCeiling('figures', 1501), 750);
  assert.equal(kind.kindTextCeiling('atlas', 1500), 300);
});

test('estimate: no kind or illustrated = today\'s numbers; atlas adds 3 calls a chapter, figures 4', () => {
  assert.equal(JSON.stringify(est.bookChapterCalls()), JSON.stringify({ plan: 1, write: 2, images: 4, look: 3, diagram: 1, proof: 2, aiProof: 5 }));
  assert.equal(JSON.stringify(est.bookChapterCalls('illustrated')), JSON.stringify(est.bookChapterCalls()));
  assert.equal(est.bookChapterCalls('atlas').kind, 3);
  assert.equal(est.bookChapterCalls('figures').kind, 4);
  for (const n of [1, 2, 10]) {
    assert.equal(est.bookBaseCalls(n, 'illustrated'), est.bookBaseCalls(n));
    assert.equal(est.bookBaseCalls(n, 'atlas'), est.bookBaseCalls(n) + 3 * n);
    assert.equal(est.bookBaseCalls(n, 'figures'), est.bookBaseCalls(n) + 4 * n);
    assert.equal(est.bookEstimatedCalls(n, 'atlas'), Math.ceil(est.bookBaseCalls(n, 'atlas') * 1.2));
  }
  assert.equal(est.bookCallCap(10, 300, 'atlas'), Math.max(300, Math.ceil(1.5 * est.bookEstimatedCalls(10, 'atlas'))));
  assert.ok(est.bookFinishTokens(3, true, 'atlas') > est.bookFinishTokens(3, true));
  assert.equal(est.bookFinishTokens(3, true, 'illustrated'), est.bookFinishTokens(3, true));
  assert.equal(est.bookEstimatedTokens(20, 'atlas'), est.bookEstimatedCalls(20, 'atlas') * 35_000);
});
