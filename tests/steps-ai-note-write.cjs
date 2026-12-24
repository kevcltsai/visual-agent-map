// The one way an AI result goes into a card's note (experiences/visual-map/ai-note-write.ts), over the real repository and with no view:
// every answer it gives, and that an answer other than "written" leaves the file byte for byte as it was.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { load, fixture, topicNote, obsidian } = require('./support.cjs');
const { AiNoteWriter, aiWriteRefusal } = load('experiences/visual-map/ai-note-write.ts', { obsidian });

async function setup(over = {}) {
  const { repo, app, contents } = fixture('en');
  const { path: note } = await topicNote(repo, 'Cost');
  await repo.updateNote(note, { summary: 'The cost.', detail: 'Rent is 12.' });
  const s = { repo, app, contents, note, order: [], changes: [], cleared: [], stopped: false, busy: false };
  s.raw = () => contents.get(note);
  s.read = await repo.readNote(note);
  s.writer = new AiNoteWriter({
    repository: () => repo,
    mutate: () => async work => { s.order.push('queue'); await work(); s.order.push('done'); },
    clearOtherHistory: origin => { s.order.push('clear'); s.cleared.push(origin); },
    ...over
  });
  s.job = (extra = {}) => ({
    path: note, origin: 'view', read: s.read,
    version: item => JSON.stringify([item.title, item.summary, item.detail, item.status]),
    stopped: () => s.stopped, busy: () => s.busy,
    content: () => ({ patch: { detail: 'Rent is 15.', aiDetail: 'follow-up' } }),
    written: change => { s.order.push('step'); s.changes.push(change); },
    ...extra
  });
  /** Nothing went into the file, no undo step was made and no other window lost its history. */
  s.untouched = async (extra, answer) => {
    const before = s.raw();
    const out = await s.writer.write(s.job(extra));
    assert.equal(out.answer, answer);
    assert.equal(s.raw(), before);
    assert.deepEqual([s.changes.length, s.cleared.length], [0, 0]);
    return out;
  };
  return s;
}

test('written: in the queue, then the undo step gets the note before and after, then the other windows forget their history', async () => {
  const s = await setup();
  const out = await s.writer.write(s.job());
  assert.equal(out.answer, 'written');
  assert.deepEqual([out.before.detail, out.after.detail], ['Rent is 12.', 'Rent is 15.']);
  assert.match(s.raw(), /Rent is 15\./);
  assert.deepEqual(s.order, ['queue', 'step', 'clear', 'done']);
  assert.equal(s.changes[0].before, out.before);
  assert.equal(s.changes[0].after, out.after);
  assert.deepEqual(s.cleared, ['view']);
});

test('edited: the user changed the card since the run read it', async () => {
  const s = await setup();
  await s.repo.updateNote(s.note, { summary: 'Mine now.' });
  await s.untouched({}, 'edited');
});

test('edited: another note is at the path, whatever its text', async () => {
  const s = await setup();
  await s.untouched({ read: { ...s.read, topicId: 'another' } }, 'edited');
  await s.untouched({ read: { ...s.read, mapId: 'another' } }, 'edited');
});

test('edited: another run is on the card, also when it starts between the check and the write', async () => {
  const s = await setup();
  s.busy = true;
  await s.untouched({}, 'edited');
  s.busy = false;
  await s.untouched({ content: () => { s.busy = true; return { patch: { detail: 'late' } }; } }, 'edited');
});

test('edited: what the user types between the check and the write is never overwritten', async () => {
  const s = await setup();
  const { process } = s.app.vault;
  s.app.vault.process = function (file, change) {
    s.app.vault.process = process;
    s.contents.set(s.note, `${s.raw()}\ntyped just now\n`);
    return process.call(this, file, change);
  };
  assert.equal((await s.writer.write(s.job())).answer, 'edited');
  assert.match(s.raw(), /typed just now/);
  assert.doesNotMatch(s.raw(), /Rent is 15/);
  assert.equal(s.changes.length, 0);
});

test('locked: a card locked while the AI ran', async () => {
  const s = await setup();
  s.contents.set(s.note, s.raw().replace('---\n', '---\nai-locked: true\n'));
  await s.untouched({}, 'locked');
});

test('gone: the note is not there any more; the reading error comes along', async () => {
  const s = await setup();
  const { getAbstractFileByPath } = s.app.vault;
  s.app.vault.getAbstractFileByPath = file => (file === s.note ? null : getAbstractFileByPath.call(s.app.vault, file));
  const out = await s.untouched({}, 'gone');
  assert.ok(out.error);
});

test('stopped: before the write, and between the check and the write', async () => {
  const s = await setup();
  s.stopped = true;
  await s.untouched({}, 'stopped');
  s.stopped = false;
  await s.untouched({ content: () => { s.stopped = true; return { patch: { detail: 'late' } }; } }, 'stopped');
});

test('a note an earlier version made an AI card is refused with its own error, not an answer', async () => {
  const s = await setup();
  s.contents.set(s.note, s.raw().replace('---\n', '---\nliving-node-ownership: "x"\n'));
  const before = s.raw();
  await assert.rejects(s.writer.write(s.job()));
  assert.equal(s.raw(), before);
});

test('several reasons at once: a stop is told first, then a lock, then a change', () => {
  const changed = { read: 'a', now: 'b' };
  assert.equal(aiWriteRefusal({ owned: false, aiLocked: true, version: changed }), 'stopped');
  assert.equal(aiWriteRefusal({ owned: true, aiLocked: true, version: changed }), 'locked');
  assert.equal(aiWriteRefusal({ owned: true, version: changed }), 'edited');
  assert.equal(aiWriteRefusal({ owned: true, identity: changed }), 'edited');
  assert.equal(aiWriteRefusal({ owned: true }), undefined);
});

test('the module stands below the features: no obsidian, no view, no feature', () => {
  const source = fs.readFileSync(path.join(__dirname, '..', 'experiences/visual-map/ai-note-write.ts'), 'utf8');
  assert.deepEqual([...source.matchAll(/^import (?!type).* from ["']([^"']+)["']/gm)].map(match => match[1]), ['../../core/ai-write-gate']);
});
