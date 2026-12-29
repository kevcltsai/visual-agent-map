// The one rule for the program's own change of a chapter it has read (`putChapter`): one card in the real note store, no book is run.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const S = require('./support.cjs');
const { putChapter, underCover } = S.load('experiences/visual-map/chapter-put.ts');
const { stampDetail, keepDetail, bodyStateRaw } = S.load('core/book-pipeline/body-integrity.ts');
const { composeCoverBlock, trustedCoverBlock } = S.load('core/book-pipeline/cover-block.ts');
const { replaceDetailBlock } = S.load('core/book-pipeline/note-sections.ts');

const BODY = 'Rice needs water every day.\n\nThe field is dry in June.';
const NEXT = 'Rice needs water every day.\n\nThe field is wet in June.';

/** One card with the chapter `detail`; `typed` is done by the user between the read and the write. */
async function card({ detail = stampDetail(BODY), typed } = {}) {
  const { repo, contents } = S.fixture('en');
  const map = await repo.createMap('Book');
  const { path } = await repo.createNote('Rice', 'model-a', await repo.readMap(map), map, 'workspace', { summary: 'About rice' });
  await repo.updateNote(path, { detail });
  const note = await repo.readNote(path);
  const read = { path, raw: contents.get(path), detail: note.detail };
  if (typed) contents.set(path, typed(read.raw));
  const before = contents.get(path);
  return { read, before, raw: () => contents.get(path), detail: async () => (await repo.readNote(path)).detail,
    put: (put, check) => putChapter(repo, { read, next: { detail: NEXT }, adds: 'judged', current: () => true, ...put }, check) };
}

test('a change of the Detail and a change of the whole note follow the same rule: written once, and still the program\'s own text', async () => {
  for (const next of [() => ({ detail: NEXT }), read => ({ raw: replaceDetailBlock(read.raw, NEXT) })]) {
    const c = await card();
    assert.equal(await c.put({ next: next(c.read) }), 'written');
    assert.ok((await c.detail()).includes('wet in June')); assert.equal(bodyStateRaw(c.raw()), 'clean');
  }
});

test('nothing is written when the note, the lock, the step or the prose is no longer the program\'s to change', async () => {
  const typed = stampDetail(BODY).replace('every day', 'when I say so');
  const table = [
    ['the user typed since the read', { typed: raw => raw.replace('every day', 'now and then') }, {}, 'discarded'],
    ['locked since the read', { typed: raw => raw.replace(/^---\n/, '---\nai-locked: true\n') }, {}, 'discarded'],
    ['the step is over', {}, { current: () => false }, 'discarded'],
    ['the step is over, hand-edited text', { detail: typed }, { current: () => false, mayReplace: () => false }, 'discarded'],
    ['typed since the read, prose may not be replaced', { typed: raw => raw.replace('every day', 'now and then') }, { mayReplace: () => false }, 'discarded'],
    ['the prose is the reader\'s', { detail: typed }, { mayReplace: raw => bodyStateRaw(raw) === 'clean' }, 'hand_edited'],
    ['a tag', {}, { adds: { text: 'a <b>word</b>', pictures: [] } }, 'unsafe'],
    ['a tag behind a line that looks like frontmatter', {}, { adds: { text: '---\n<img src=x>\n---\n', pictures: [] } }, 'unsafe'],
    ['a picture nobody named', {}, { adds: { text: '![a](https://img.example/1.jpg)', pictures: ['https://img.example/2.jpg'] } }, 'unsafe'],
    ['the last look refuses', {}, { finalize: () => null }, 'discarded']
  ];
  for (const [name, made, put, answer] of table) for (const whole of [false, true]) {
    if (whole && put.finalize) continue;
    const c = await card(made);
    assert.equal(await c.put({ ...put, ...(whole ? { next: { raw: replaceDetailBlock(c.read.raw, NEXT) } } : {}) }), answer, name);
    assert.equal(c.raw(), c.before, name);
  }
});

test('a picture or a record goes into a text the reader changed, and the text stays marked as the reader\'s', async () => {
  const typed = await card({ detail: stampDetail(BODY).replace('every day', 'when I say so') });
  assert.equal(await typed.put({ adds: { text: '![a](https://img.example/1.jpg)', pictures: ['https://img.example/1.jpg'] },
    next: { detail: `${typed.read.detail}\n\n![a](https://img.example/1.jpg)` } }), 'written');
  assert.equal(bodyStateRaw(typed.raw()), 'edited'); assert.ok(typed.raw().includes('when I say so'));
  const kept = await card({ detail: keepDetail(stampDetail(BODY).replace('every day', 'when I say so')) });
  assert.equal(await kept.put({ mayReplace: () => true }), 'written', 'a permission for this text opens it');
});

test('the exit check can be another one, and is asked about what is new only', async () => {
  const asked = [], c = await card();
  assert.equal(await c.put({ adds: { text: 'new words', pictures: ['p'] } }, (text, pictures) => { asked.push(text.trim(), ...pictures); return true; }), 'unsafe');
  assert.deepEqual(asked, ['new words', 'p']); assert.equal(c.raw(), c.before);
});

test('the cover block under the title is out of reach of a change and comes back as it was; elsewhere it is text', () => {
  const cover = composeCoverBlock('chapter', 'en', { file: 'Covers/a.png', url: 'https://img.example/a.png', caption: 'A field', sourceUrl: 'https://commons.wikimedia.org/wiki/File:A.png' });
  const raw = `---\nx: 1\n---\n\n# Rice\n\n${cover}\n\nText of a field\n`;
  const seen = [];
  const out = underCover(raw, bare => { seen.push(bare); return bare.replaceAll('field', 'FIELD').replaceAll('<!--', '&lt;!--'); });
  assert.ok(!seen[0].includes('book-cover')); assert.equal(trustedCoverBlock(out), trustedCoverBlock(raw)); assert.ok(out.includes('Text of a FIELD'));
  assert.equal(underCover(raw, () => null), null, 'a refused change stays refused');
  const forged = `# Rice\n\nText\n\n${cover}\n`;
  underCover(forged, bare => { assert.equal(bare, forged); return bare; });
});
