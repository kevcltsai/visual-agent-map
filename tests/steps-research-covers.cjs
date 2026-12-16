// The covers of 全部研究深摘要: found on Wikimedia Commons by the program, saved in the vault and named in the note's frontmatter.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { load, obsidian } = require('./support.cjs');
const { ResearchCovers } = load('experiences/visual-map/research-covers.ts', { obsidian });
const { CommonsQueue } = load('core/book-pipeline/commons-search.ts', { obsidian });
const note = load('core/card-cover-note.ts', { obsidian });

const NOTE = '---\ntitle: Roaster\n---\n\n# Roaster\n';
const answer = JSON.stringify({ query: { pages: [{ index: 1, title: 'File:Coffee_roaster.jpg', imageinfo: [{
  url: 'https://upload.wikimedia.org/wikipedia/commons/a/ab/Coffee_roaster.jpg', thumburl: 'https://upload.wikimedia.org/wikipedia/commons/thumb/a/ab/Coffee_roaster.jpg/1280px-Coffee_roaster.jpg',
  mime: 'image/jpeg', thumbmime: 'image/jpeg', descriptionurl: 'https://commons.wikimedia.org/wiki/File:Coffee_roaster.jpg',
  extmetadata: { Artist: { value: 'Ann' }, LicenseShortName: { value: 'CC BY-SA 4.0' } } }] }] } });

function rig(over = {}) {
  const files = new Map([['M/a.md', NOTE], ['M/b.md', NOTE]]);
  const asked = [], saved = [], log = [];
  const repo = { updateNoteRawGuarded: async (path, change, options = {}) => {
    if (options.authorize && !options.authorize()) return 'discarded';
    files.set(path, change(files.get(path)));
    return 'written';
  } };
  const covers = new ResearchCovers({
    repository: () => repo, readRaw: async path => files.get(path), mutate: work => work(), wanted: () => true, busy: () => false, log: line => log.push(line),
    queue: new CommonsQueue(0),
    fetchCommons: async url => { asked.push(url); return { status: 200, text: answer }; },
    fetchCoverImage: async () => ({ ok: true, bytes: new Uint8Array(4), ext: 'jpg' }),
    saveCover: async (folder, title) => { saved.push(title); return { ok: true, path: `${folder}/${title}.jpg`, reused: false }; },
    ...over
  });
  return { files, asked, saved, log, repo, covers };
}
const job = (path, search = 'coffee roaster') => ({ path, title: path.slice(2, 3), search, folder: 'M/Covers' });

test('a found cover is saved and named in the note with its page and credit; undo takes it out, redo puts it back', async () => {
  const r = rig();
  const run = r.covers.start([job('M/a.md')]);
  await run.finished;
  const text = r.files.get('M/a.md');
  assert.match(text, /cover: .*\[\[M\/Covers\/a\.jpg\]\]/);
  assert.match(text, /cover-source: .*commons\.wikimedia\.org\/wiki\/File:Coffee_roaster\.jpg/);
  assert.match(text, /cover-credit: .*Ann · CC BY-SA 4\.0/);
  assert.ok(!text.includes('topic-cover'), 'never on the card');
  assert.deepEqual(r.log, ['research-covers asked=1 placed=1']);
  await run.take('M/a.md', r.repo);
  assert.ok(!r.files.get('M/a.md').includes('cover'));
  await run.put('M/a.md', r.repo);
  assert.match(r.files.get('M/a.md'), /cover-source/);
});

test('a note that has a cover keeps it and nothing is asked', async () => {
  const r = rig();
  r.files.set('M/a.md', '---\ntitle: A\ncover: "[[mine.png]]"\n---\n');
  await r.covers.start([job('M/a.md')]).finished;
  assert.equal(r.asked.length, 0);
  assert.match(r.files.get('M/a.md'), /mine\.png/);
});

test('a switch turned off, a busy card, an undo or the end of the plugin: no cover is written', async () => {
  const off = rig({ wanted: () => false });
  await off.covers.start([job('M/a.md')]).finished;
  assert.equal(off.asked.length, 0);
  const busy = rig({ busy: () => true });
  await busy.covers.start([job('M/a.md')]).finished;
  assert.equal(busy.files.get('M/a.md'), NOTE);
  const undone = rig();
  const run = undone.covers.start([job('M/a.md'), job('M/b.md')]);
  await run.take('M/a.md', undone.repo);
  await run.take('M/b.md', undone.repo);
  await run.finished;
  assert.ok([...undone.files.values()].every(text => text === NOTE));
  const ended = rig();
  ended.covers.dispose();
  await ended.covers.start([job('M/a.md')]).finished;
  assert.equal(ended.asked.length, 0);
});

test('no fitting picture, or one that cannot be saved, leaves the card as it is and the next card goes on', async () => {
  const r = rig({ saveCover: async (folder, title) => title === 'a' ? { ok: false, reason: 'path' } : { ok: true, path: `${folder}/${title}.jpg`, reused: false } });
  await r.covers.start([job('M/a.md'), job('M/b.md')]).finished;
  assert.equal(r.files.get('M/a.md'), NOTE);
  assert.match(r.files.get('M/b.md'), /cover:/);
  const none = rig();
  await none.covers.start([job('M/a.md', 'submarine volcano')]).finished;
  assert.equal(none.files.get('M/a.md'), NOTE);
  assert.equal(none.saved.length, 0);
});

test('only a Commons file page is read back as the source', () => {
  assert.equal(note.readCardCover({ cover: '[[x.jpg]]', 'cover-source': 'https://evil.example/wiki/File:X.jpg' }).source, undefined);
  assert.equal(note.readCardCover({}), undefined);
});
