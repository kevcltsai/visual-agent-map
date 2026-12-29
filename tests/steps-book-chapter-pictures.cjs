// The chapter pictures module by its own interface: a drive's claims (one picture, one work, once in a book) and a chapter's fill.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const S = require('./support.cjs');
const { ChapterPictures } = S.load('experiences/visual-map/book-chapter-pictures.ts');
const { PictureClaims } = S.load('core/book-pipeline/picture-claims.ts');
const { imageKey } = S.load('core/book-pipeline/image-dedupe.ts');

const URL_1 = 'https://upload.wikimedia.org/wikipedia/commons/thumb/a/ab/W1.jpg/1280px-W1.jpg';
const found = { bySlot: new Map([[1, [{ title: 'Work 1', caption: 'Caption 1', url: URL_1, source: 'https://commons.wikimedia.org/wiki/File:W1.jpg' }]]]), found: 1, offTopic: 0 };
const SLOTS = [{ index: 1, kind: 'painting', explains: 'a harbour', anchor: 'after paragraph 1' }];
const STEP = { runId: 'run-1', attempt: 1 };

/** Two chapters of one book, fake ports, and the pictures of their drive. */
function book(over = {}) {
  const notes = new Map(['A.md', 'B.md'].map(path => [path, { path, title: path, summary: '', prompt: '', detail: 'text\n\n〔圖位 1：a harbour〕\n', raw: `# ${path}\n\n〔圖位 1：a harbour〕\n`, settings: {}, fields: {} }]));
  const ports = {
    readCard: async path => ({ ...notes.get(path) }),
    findImages: async () => found,
    probeImage: async () => ({ ok: true }),
    updateNoteGuarded: async (path, patch) => { notes.get(path).detail = patch.detail; return 'written'; },
    now: () => '2026-11-17T00:00:00.000Z',
    log: () => {},
    ...over.ports
  };
  const run = { mapPath: 'Book.canvas', controller: new AbortController(), admission: {}, config: { language: 'zh-TW', imageModel: 'm', authorModel: 'm', proofModel: 'm', reasoning: 'low' }, rootId: 'root', cards: new Map([['a', { path: 'A.md' }], ['b', { path: 'B.md' }]]) };
  const pictures = new ChapterPictures(ports, run, over.exitCheck ?? (() => false), over.stillOnMap ?? (async id => run.cards.get(id)?.path));
  return { notes, pictures, fill: id => pictures.fill(STEP, id, run.cards.get(id).path, SLOTS, () => true, false) };
}

test('two chapters offered the same picture: the first places and claims it, the second does not show it again', async () => {
  const b = book();
  assert.equal(await b.fill('a'), undefined);
  assert.equal(await b.fill('b'), undefined);
  assert.match(b.notes.get('A.md').detail, /!\[Work 1\]/);
  assert.doesNotMatch(b.notes.get('B.md').detail, /!\[|〔圖位/);
  assert.deepEqual([...b.pictures.claims.images], [imageKey(URL_1)]);
});

test('a fill whose write is discarded, or whose card left the map, keeps no claim: the next chapter may take the picture', async () => {
  for (const over of [{ ports: { updateNoteGuarded: async () => 'discarded' } }, { stillOnMap: async () => undefined }]) {
    const b = book(over);
    const outcome = await b.fill('a');
    assert.equal(outcome.kind, 'failed');
    assert.equal(outcome.reason, over.ports ? 'discarded' : 'card_removed');
    assert.equal(b.pictures.claims.images.size, 0);
    assert.equal(b.pictures.claims.works.size, 0);
  }
});

test('a fill the exit check refuses writes nothing and keeps no claim: the next chapter places the picture, also as another file of the same work', async () => {
  const name = path => path === 'A.md' ? 'Sir_Winston_Churchill_-_19086236948.jpg' : 'Sir_Winston_Churchill_(cropped).jpg';
  const file = n => ({ title: 'Work 1', caption: 'Caption 1', author: 'Yousuf Karsh', url: `https://upload.wikimedia.org/wikipedia/commons/thumb/a/ab/${n}/1280px-${n}`, source: `https://commons.wikimedia.org/wiki/File:${n}` });
  for (const same of [true, false]) {
    let blocked = 0;
    const b = book({
      exitCheck: text => /!\[/.test(text) && !blocked++,
      ports: same ? {} : { findImages: async request => ({ bySlot: new Map([[1, [file(name(request.chapter))]]]), found: 1, offTopic: 0 }) }
    });
    const before = b.notes.get('A.md').detail;
    const outcome = await b.fill('a');
    assert.deepEqual([outcome.kind, outcome.reason], ['failed', 'slots_unsafe']);
    assert.equal(b.notes.get('A.md').detail, before, 'nothing is written');
    assert.equal(b.pictures.claims.images.size + b.pictures.claims.works.size, 0);
    assert.equal(await b.fill('b'), undefined);
    assert.match(b.notes.get('B.md').detail, /!\[Work 1\]/, same ? 'the same file' : 'another file of the work');
  }
});

test('claims: a reservation is given back only by the card that holds it; a settled one keeps what it claimed', () => {
  const claims = new PictureClaims();
  claims.reserve('a', { keys: ['k1'], works: ['w1'] });
  assert.ok(claims.holds('a'));
  assert.ok(claims.taken('k1', 'b', new Set()) && claims.taken('w1', 'b', new Set()));
  assert.ok(!claims.taken('w1', 'a', new Set()), 'a card may take its own work again');
  claims.releaseReservation('b');
  assert.equal(claims.images.size, 1);
  claims.releaseReservation('a');
  assert.ok(!claims.taken('k1', 'b', new Set()) && !claims.taken('w1', 'b', new Set()));
  claims.reserve('a', { keys: ['k2'], works: ['w2'] });
  claims.settleReservation('a');
  claims.returnImages('a', ['k2']);
  assert.ok(claims.taken('k2', 'b', new Set()) && claims.taken('w2', 'b', new Set()), 'what the chapter placed stays claimed');
  assert.equal(claims.reservation('a'), undefined);
});
