// The one way a change to a chapter's text gets into its note (`RunWrites.rewriteChapter`), on one card, a fake map and a note store: no book is run.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const S = require('./support.cjs');
const { RunWrites } = S.load('experiences/visual-map/run-writes.ts');
const { stampDetail, keepDetail, bodyStateRaw } = S.load('core/book-pipeline/body-integrity.ts');
const { detailBlockOf, chapterBody } = S.load('core/book-pipeline/note-sections.ts');
const { aiProofBody } = S.load('core/book-pipeline/ai-proof.ts');

const same = (a, b, message) => assert.deepEqual(JSON.parse(JSON.stringify(a)), b, message);
const START = '<!-- visual-agent-map:detail:start -->', END = '<!-- visual-agent-map:detail:end -->';
const BODY = 'Rice needs water every day.\n\nThe field is dry in June. Farmers wait for the rain to come.';
const FIGURE = `${BODY}\n\n\`\`\`mermaid\nflowchart LR\nA --> B\n\`\`\`\n\n示意圖｜Water comes first`;
const ATLAS = `${BODY}\n\n![one](https://img.example/1.jpg)\n\nWhat the picture shows.`;
const note = detail => `---\ntitle: A\n---\n\nSummary line\n\n${START}\n${detail}\n${END}\n\nafter the block\n`;
const stamped = body => note(stampDetail(body));

/** A run of a book `kind` with the chapter `a` and its note `raw`; `during` runs at a named moment of the write. */
function world({ raw = stamped(BODY), kind, short = false, during = {}, backupOk = true } = {}) {
  const notes = new Map([['a.md', raw]]), log = [];
  const map = new Set(['root', 'a']);
  const drive = {
    mapPath: 'Map.md', rootId: 'root', controller: new AbortController(), backedUp: new Set(), config: { language: 'en' },
    parents: new Map([['root', null], ['a', 'root']]), pictures: { isShort: () => short },
    store: { state: { kind, order: ['root', 'a'] } }
  };
  const w = { notes, log, map, drive, dead: false, locked: false, live: true };
  const card = path => ({ path, raw: notes.get(path), detail: detailBlockOf(notes.get(path)) });
  w.writes = new RunWrites({
    dead: () => w.dead,
    stillOnMap: async (_, id) => { log.push('map'); await during.map?.(w); return map.has(id) ? `${id}.md` : undefined; },
    readCard: async path => { log.push('read'); return card(path); },
    backupNote: async (path, content) => { log.push('backup'); w.backup = content; await during.backup?.(w); return backupOk ? { ok: true, path: 'bak' } : { ok: false }; },
    // The rules of `Repository.updateNoteRawGuarded`: the text expected, the run's own say, the lock.
    updateNoteRawGuarded: async (path, transform, options) => {
      log.push('write');
      assert.equal(options.rejectAiCard, true);
      if (notes.get(path) !== options.expectedContent || !options.authorize() || w.locked) return 'discarded';
      notes.set(path, transform(notes.get(path)));
      return 'written';
    }
  });
  w.read = { id: 'a', raw, text: aiProofBody(chapterBody(detailBlockOf(raw))) };
  w.change = (change, read = w.read) => w.writes.rewriteChapter(drive, read, change, () => w.live);
  return w;
}
const DRY = 'The field is dry in June.', WET = 'The field is wet in June.';
const fix = (quote = DRY, replacement = WET, id = 'P1') => ({ targets: [{ id }], edits: [{ id, quote, replacement }] });

test('a change is written once: map, backup of the text as it was, stamped write, and the new text is what a check reads', async () => {
  const w = world();
  const done = await w.change(fix());
  same(done, { kind: 'applied', appliedIds: ['P1'], refused: {}, text: BODY.replace(DRY, WET) });
  same(w.log, ['map', 'backup', 'write', 'read']);
  assert.equal(w.backup, w.read.raw);
  const now = w.notes.get('a.md');
  assert.equal(bodyStateRaw(now), 'clean', 'the program\'s own write does not look like a hand edit');
  assert.ok(now.startsWith('---\ntitle: A\n---\n\nSummary line\n') && now.endsWith(`${END}\n\nafter the block\n`), 'nothing outside the chapter changes');
  await w.change(fix('Rice needs water every day.', 'Rice needs water each day.'), { ...w.read, raw: now, text: done.text });
  assert.equal(w.log.filter(x => x === 'backup').length, 1, 'one backup a run');
});

test('a whole new text goes the same way; no text is nothing to write', async () => {
  const w = world();
  const done = await w.change({ detail: detailBlockOf(w.read.raw).replace(DRY, WET) });
  assert.equal(done.kind, 'applied'); assert.ok(done.text.includes(WET)); assert.equal(bodyStateRaw(w.notes.get('a.md')), 'clean');
  const none = world();
  same(await none.change({ detail: undefined }), { kind: 'refused', appliedIds: [], refused: {} });
  same(none.log, []);
});

test('what is refused touches nothing: not the map, not the backup, not the note', async () => {
  const typed = stamped(BODY).replace('every day', 'when I say so');
  const kept = note(keepDetail(stampDetail(BODY)));
  const long = 'The field is dry in June, and it stays dry for a long time.';
  const table = [
    ['edited by hand', { raw: typed }, fix(), { P1: 'hand_edited' }],
    ['edited by hand, a whole text', { raw: typed }, { detail: BODY }, {}],
    ['kept by the reader', { raw: kept }, fix(), { P1: 'hand_edited' }],
    ['edited by hand, no edit came', { raw: typed }, { targets: [{ id: 'P1' }], edits: [] }, { P1: 'hand_edited' }],
    ['a sentence of the user\'s', { theirs: passage => passage.includes('dry') }, fix(), { P1: 'hand_edited' }],
    ['a quote that is not there', {}, fix('No such words.'), { P1: 'fix_quote_missing' }],
    ['most of the chapter gone', {}, { ...fix('The field is dry in June. Farmers wait for the rain to come.', ''), cutOnly: true }, { P1: 'fix_refused_length' }],
    ['cut only, longer', {}, { ...fix(DRY, long), cutOnly: true }, { P1: 'fix_refused_length' }],
    ['a figure\'s caption', { raw: stamped(FIGURE), kind: 'figures' }, fix('示意圖｜Water comes first', '示意圖｜Water comes last'), { P1: 'fix_refused_picture' }],
    ['a figure\'s inside', { raw: stamped(FIGURE), kind: 'figures' }, fix('flowchart LR', 'flowchart TD'), { P1: 'fix_refused_picture' }],
    ['the text of an atlas picture', { raw: stamped(ATLAS), kind: 'atlas' }, { ...fix('What the picture shows.', ''), cutOnly: true }, { P1: 'fix_refused_picture' }],
    ['no edit at all', {}, { targets: [{ id: 'P1' }], edits: [] }, {}]
  ];
  for (const [name, { theirs, ...options }, change, refused] of table) {
    const w = world(options);
    same(await w.change(change, { ...w.read, ...(theirs ? { theirs } : {}) }), { kind: 'refused', appliedIds: [], refused }, name);
    same(w.log, [], name); assert.equal(w.notes.get('a.md'), w.read.raw, name);
  }
});

test('the same words are open where the rule is not for them: a longer sentence in a fix, a caption in a plain book, a cut picture text in an atlas that lost its pictures', async () => {
  for (const [name, options, change] of [
    ['a fix may add', {}, fix(DRY, 'The field is dry in June, and it stays dry for a long time.')],
    ['a cut', {}, { ...fix(DRY, ''), cutOnly: true }],
    ['a caption, plain book', { raw: stamped(FIGURE) }, fix('示意圖｜Water comes first', '示意圖｜Water comes last')],
    ['prose beside a figure', { raw: stamped(FIGURE), kind: 'figures' }, fix()],
    ['prose in an atlas', { raw: stamped(ATLAS), kind: 'atlas' }, fix('What the picture shows.', 'What this picture shows.')],
    ['an atlas chapter written as a plain one', { raw: stamped(ATLAS), kind: 'atlas', short: true }, { ...fix('What the picture shows.', ''), cutOnly: true }]
  ]) assert.equal((await world(options).change(change)).kind, 'applied', name);
});

test('one edit refused beside one applied: the applied one is written, the other is named', async () => {
  const w = world();
  const done = await w.change({ targets: [{ id: 'P1' }, { id: 'P2' }], edits: [...fix().edits, { id: 'P2', quote: 'No such words.', replacement: 'x' }] });
  same([done.kind, done.appliedIds, done.refused], ['applied', ['P1'], { P2: 'fix_quote_missing' }]);
});

test('what changed while the write was on its way is stale: the note stays as it is, the refused edits are still named', async () => {
  const mine = raw => raw.replace('Summary line', 'My own summary');
  const gone = w => { w.map.delete('a'); w.drive.members = new Set(['root']); };
  for (const [name, backup] of [
    ['the note was changed', w => w.notes.set('a.md', mine(w.notes.get('a.md')))],
    ['locked', w => { w.locked = true; }],
    ['the card left the map', gone],
    ['the run stopped', w => w.drive.controller.abort()],
    ['the run is dead', w => { w.dead = true; }],
    ['the step is no longer the live one', w => { w.live = false; }]
  ]) {
    const w = world({ during: { backup } });
    const done = await w.change({ targets: [{ id: 'P1' }, { id: 'P2' }], edits: [...fix().edits, { id: 'P2', quote: 'No such words.', replacement: 'x' }] });
    same(done, { kind: 'stale', appliedIds: [], refused: { P2: 'fix_quote_missing' } }, name);
    assert.equal(w.notes.get('a.md'), name === 'the note was changed' ? mine(w.read.raw) : w.read.raw, name);
  }
});

test('a card list older than the map just read does not hold a card back (its step would be asked again without end)', async () => {
  const w = world();
  w.drive.members = new Set(['root']);
  assert.equal((await w.change(fix())).kind, 'applied');
});

test('a card off the map and a backup that fails stop the step before anything is written', async () => {
  const off = world(); off.map.delete('a');
  await assert.rejects(off.change(fix()), /card_removed/); same(off.log, ['map']);
  const w = world({ backupOk: false });
  await assert.rejects(w.change(fix()), /backup_failed/); same(w.log, ['map', 'backup']);
  assert.equal(w.notes.get('a.md'), w.read.raw);
});

test('a note that cannot be read back after the write: the text written is the answer', async () => {
  const w = world();
  const read = w.writes.host.readCard;
  w.writes.host.readCard = async () => { throw new Error('unreadable'); };
  const done = await w.change(fix());
  w.writes.host.readCard = read;
  same([done.kind, done.text], ['applied', BODY.replace(DRY, WET)]);
});
