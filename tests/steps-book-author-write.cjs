// The author's one write of a chapter (`AuthorWrite`): one card in the real note store and a fake author, no book is run.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const S = require('./support.cjs');
const { AuthorWrite, authorStop } = S.load('experiences/visual-map/author-write.ts');
const { stampDetail, bodyStateRaw, mayRewriteRaw } = S.load('core/book-pipeline/body-integrity.ts');
const { chapterBody } = S.load('core/book-pipeline/note-sections.ts');
const { unsafeBody } = S.load('core/book-pipeline/body-safety.ts');

const same = (a, b, message) => assert.deepEqual(JSON.parse(JSON.stringify(a ?? null)), b, message);
const LONG = 'The field is dry in June and the farmers wait for the rain, which comes late in most of the years that anyone here can remember.';
const PICTURE = '![a](https://img.example/a.png)';
const OLD = `Rice needs water every day.\n\n${LONG}\n\n${PICTURE}`;
const FIX = { requirements: 'Say it shorter.', scope: {}, unit: 'words', leafKind: undefined };
const replace = (from, to) => `@@replace\n${from}\n@@with\n${to}`;

/** The chapter `before`; the author answers `answer`, `meanwhile` is what the user did to the note while it worked. */
async function write(answer, { before = stampDetail(OLD), fix, meanwhile, current = () => true, overwrite = raw => mayRewriteRaw(raw), exitCheck } = {}) {
  const { repo, contents } = S.fixture('en');
  const map = await repo.createMap('Book');
  const { path } = await repo.createNote('Rice', 'model-a', await repo.readMap(map), map, 'workspace', { summary: 'About rice' });
  await repo.updateNote(path, { detail: before, aiDetail: 'rewrite' });
  const capped = [];
  const text = new AuthorWrite({ raw: contents.get(path), detail: (await repo.readNote(path)).detail }, 'en', { current, overwrite }, fix, n => capped.push(n), exitCheck);
  if (meanwhile) contents.set(path, meanwhile(contents.get(path)));
  const was = contents.get(path);
  const outcome = await repo.updateNoteGuarded(path, { detail: answer, aiDetail: 'rewrite' }, { authorize: text.authorize, finalize: text.finalize, rejectAiCard: true });
  return { text, outcome, was, raw: contents.get(path), detail: (await repo.readNote(path)).detail };
}

test('a first text is cleaned, stamped and written; nothing is refused', async () => {
  const w = await write(`New text <b>bold</b>.\n\n${PICTURE}\n\n![b](http://img.example/b.png)\n\n<img src="http://evil.example/i.png">`, { before: '' });
  assert.equal(w.outcome, 'written'); assert.equal(w.text.refused, undefined); assert.equal(w.text.refusal(), '');
  assert.equal(bodyStateRaw(w.raw), 'clean');
  assert.ok(w.detail.includes(PICTURE) && w.detail.includes('網址不安全') && !w.detail.includes('](http:'), w.detail);
  assert.ok(!unsafeBody(chapterBody(w.detail), new Set(['https://img.example/a.png'])), w.detail);
});

test('every refusal has one name, writes nothing and tells the exchange log its rule', async () => {
  const noted = raw => raw.replace('Rice needs water', '==Rice==%%備註#1：why?%% needs water');
  const open = () => true;
  const table = [
    ['the user typed meanwhile', 'New.', { meanwhile: raw => raw.replace('every day', 'now and then') }, { kind: 'hand_edited' }, ''],
    ['a reader\'s note came meanwhile, though the text may be replaced', 'New.', { meanwhile: noted, overwrite: open }, { kind: 'hand_edited' }, ''],
    ['the step is over: not the reader\'s doing', 'New.', { current: () => false, meanwhile: noted }, null, ''],
    ['only sources', '### Sources\n\n- [S](https://s.example/a)', {}, { kind: 'no_body' }, 'no_body'],
    ['the exit check refuses the cleaned text', 'New.', { exitCheck: () => true }, { kind: 'unsafe', rule: 'exit_check' }, 'exit_check'],
    ['a correction without a block', 'Just some prose.', { fix: FIX }, { kind: 'no_edits' }, 'no_edits'],
    ['a correction with a picture that is not https', replace('Rice needs water every day.', '![x](http://e.example/x.png)'), { fix: FIX }, { kind: 'unsafe', rule: 'answer_body' }, 'answer_body'],
    ['a correction with a tag', replace('Rice needs water every day.', 'Rice <b>needs</b> water.'), { fix: FIX }, { kind: 'unsafe', rule: 'answer_body' }, 'answer_body'],
    ['a correction that drops the picture', replace(PICTURE, ''), { fix: FIX }, { kind: 'lost_text' }, 'lost_text'],
    ['a correction that drops most of the text', replace(LONG, 'Dry.'), { fix: FIX }, { kind: 'lost_text' }, 'lost_text']
  ];
  for (const [name, answer, options, refused, rule] of table) {
    const w = await write(answer, options);
    same(w.text.refused, refused, name); assert.equal(w.text.refusal(), rule, name);
    assert.equal(w.outcome, 'discarded', name); assert.equal(w.raw, w.was, name);
  }
});

test('a correction changes its passage only and says how much the chapter grew', async () => {
  const w = await write(replace('Rice needs water every day.', 'Rice needs clean water every day.'), { fix: FIX });
  assert.equal(w.outcome, 'written'); assert.equal(w.text.refused, undefined);
  assert.equal(chapterBody(w.detail).trim(), OLD.replace('needs water', 'needs clean water'));
  assert.ok(w.text.merged.net >= 'clean '.length && w.text.merged.net < 10); assert.equal(w.text.merged.stats.applied, 1); assert.equal(bodyStateRaw(w.raw), 'clean');
});

test('a failed picture becomes one plain line; the text around it, the cover block and a stored proof stay as they are, also the second time', () => {
  const { composeCoverBlock } = S.load('core/book-pipeline/cover-block.ts');
  const cover = composeCoverBlock('chapter', 'en', { file: 'Covers/a.png', url: 'https://img.example/c.png', caption: 'A field', sourceUrl: 'https://commons.wikimedia.org/wiki/File:A.png' });
  const proof = '> <!-- book-proof:v1 {"key":"k"} -->';
  const raw = `---\na: 1\n---\n\n# Rice\n\n${cover}\n\n<!-- visual-agent-map:detail:start -->\n${OLD}\n\nAfter it.\n\n${proof}\n<!-- visual-agent-map:detail:end -->\n`;
  const text = new AuthorWrite({ raw, detail: OLD }, 'en', { current: () => true, overwrite: () => true });
  const gone = new Map([['https://img.example/a.png', 'No picture: timed out']]);
  const out = text.withoutPictures(raw, gone);
  assert.equal(out, raw.replace(PICTURE, 'No picture: timed out')); assert.equal(text.withoutPictures(out, gone), out);
});

test('how the step ends: the reader\'s hand first, then what was unsafe or empty, a stop before a text that was only not good enough', () => {
  const noBody = () => 'rewrite_no_body', look = reason => ({ kind: 'failed', reason, forceReview: true });
  const refusals = { hand_edited: look('hand_edited'), unsafe: look('unsafe_body'), no_edits: look('fix_no_edits') };
  const outcomes = [{ outcome: 'written' }, { outcome: 'budget-exhausted' }, { outcome: 'cancelled' }, { outcome: 'failed', reason: 'author_failed' }, { outcome: 'discarded' }];
  for (const [kind, end] of Object.entries(refusals)) for (const done of outcomes) same(authorStop({ kind }, done, noBody), end, `${kind}, ${done.outcome}`);
  for (const [kind, end] of [['lost_text', look('fix_lost_text')], ['no_body', { kind: 'failed', reason: 'rewrite_no_body' }]])
    same(outcomes.map(done => authorStop({ kind }, done, noBody)), [end, { kind: 'budget' }, { kind: 'cancelled' }, end, end], kind);
  same(outcomes.map(done => authorStop(undefined, done, noBody) ?? null), [null, { kind: 'budget' }, { kind: 'cancelled' }, { kind: 'failed', reason: 'author_failed' }, { kind: 'failed', reason: 'discarded' }]);
});

test('two writes in one call: the refusal that counts most is the one told', () => {
  const text = new AuthorWrite({ raw: '', detail: '' }, 'en', { current: () => true, overwrite: () => false }, undefined, undefined, () => true);
  const note = body => `---\na: 1\n---\n\n<!-- visual-agent-map:detail:start -->\n${body}\n<!-- visual-agent-map:detail:end -->\n`;
  text.finalize(note('Text')); assert.equal(text.refused.kind, 'unsafe');
  text.authorize('typed'); assert.equal(text.refused.kind, 'hand_edited');
  text.finalize(note('Text')); assert.equal(text.refused.kind, 'hand_edited');
});
