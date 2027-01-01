// Undo and redo of one AI note write (experiences/visual-map/note-undo.ts), over the real repository: write → undo → redo
// gives back the same bytes, whatever the write touched.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { load, obsidian, fixture, topicNote } = require('./support.cjs');
const { fast, answer } = require('./support-research-plan.cjs');
const { noteUndoStep, sameForUndo } = load('experiences/visual-map/note-undo.ts', { obsidian });

test('a research that ends with count issues: undo takes them back with the text', async () => {
  const issue = { section: 'Core conclusions', mode: 'min', n: 3, actual: 1 };
  const h = await fast({ ask: entry => ({ ...answer(entry), formatIssues: [issue] }) });
  await h.start(); await h.finished();
  const paths = [h.root, ...h.kids].map(node => node.path);
  for (const path of paths) assert.equal((await h.repo.readNote(path)).detailFormatIssues.length, 1);
  while (h.view.history.canUndo) await h.view.historyTravel.travel(false);
  for (const path of paths) assert.deepEqual([...(await h.repo.readNote(path)).detailFormatIssues], [], path);
});

const START = '# note', fixedClock = text => text.replace(/^updated: .*$/m, START);
const step = (repo, path, before, after, rest) => noteUndoStep({ repo, path, before, after, label: 'x', ...rest });

/** Writes `patch` over `seed`, then undoes and redoes it: each direction must give back the file it had. */
async function roundTrip(seed, patch, same = text => text) {
  const { repo, contents } = fixture('en'), { path } = await topicNote(repo);
  if (seed) await repo.updateNote(path, seed);
  const raw = () => same(fixedClock(contents.get(path)));
  const before = await repo.readNote(path), was = raw();
  if (patch.alignedTo) await repo.writeAlignedTo(path, patch.alignedTo);
  else await repo.updateNote(path, patch);
  const after = await repo.readNote(path), now = raw();
  assert.notEqual(now, was, 'the write changed the file');
  const entry = step(repo, path, before, after);
  await entry.undo();
  assert.equal(raw(), was, 'undo');
  await entry.redo();
  assert.equal(raw(), now, 'redo');
  return { repo, path, entry, before, after };
}

const SEED = { summary: 'Old summary', detail: 'Old detail', status: 'completed', researchMode: 'local' };
const WRITES = {
  'research result': { summary: 'New summary', detail: 'New detail', aiDetail: 'result', status: 'completed', researchMode: 'research', researchOverview: true, detailFormatIssues: ['too short'], newFindings: '' },
  'detail only': { detail: 'New detail', aiDetail: 'follow-up' },
  'summary only': { summary: 'New summary' },
  'visual references': { visualReferences: '**Colour**\n![c](https://example.com/c.jpg)' },
  'title suggestion': { titleSuggestion: { title: 'Better', reason: 'Why', for: '題目' } },
  // The product writes `aligned-to` with its own key-only write, so this one does too.
  'aligned-to': { alignedTo: ['card:0123456789abcd'] }
};
for (const [name, patch] of Object.entries(WRITES))
  test(`${name}: write, undo, redo give the same bytes`, async () => { await roundTrip(SEED, patch); });

// What the AI writes is made text when it is saved (core/inert-code.ts); the step is of the file, so both directions keep it, and the user's own code.
const CODE = 'Mine: `= this.mine`.';
for (const [name, patch] of Object.entries({
  'a summary': { summary: `${CODE} New \`= this.new\`.`, aiDetail: 'result' },
  'a detail': { detail: `${CODE}\n\n\`\`\`dataviewjs\ndv.new\n\`\`\``, aiDetail: 'result' },
  'both without the user\'s code': { summary: 'New <% tp.new %>', detail: 'New `$= dv.new`', aiDetail: 'result' }
}))
  test(`${name} with code from an AI over the user's own code: write, undo, redo give the same bytes`, async () => {
    const { repo, path, entry } = await roundTrip({ ...SEED, summary: CODE, detail: CODE }, patch);
    await entry.undo();
    const note = await repo.readNote(path);
    assert.deepEqual([note.summary, note.detail], [CODE, CODE]);
  });

test('a failed card that completes: undo brings the error and its status back', async () => {
  // A removed frontmatter key comes back at the end of the block, so this one is compared line by line in any order.
  await roundTrip({ ...SEED, status: 'error', lastError: 'broke' }, { detail: 'New detail', status: 'completed' }, text => text.split('\n').sort().join('\n'));
});

test('a mark made after the step goes back and forth with the text', async () => {
  const { repo, path, before, after } = await roundTrip(SEED, { detail: 'New detail' });
  const entry = step(repo, path, before, after, { followsAligned: true });
  await repo.writeAlignedTo(path, ['card:fedcba98765432']);
  await entry.undo();
  assert.equal((await repo.readNote(path)).alignedTo, undefined);
  await entry.redo();
  assert.deepEqual([...(await repo.readNote(path)).alignedTo], ['card:fedcba98765432']);
});

test('a field the write changed and someone changed since: nothing is written', async () => {
  const { repo, path, entry } = await roundTrip(SEED, { detail: 'New detail' });
  await repo.updateNote(path, { detail: 'Mine' });
  await assert.rejects(() => entry.undo());
  assert.equal((await repo.readNote(path)).detail, 'Mine');
});

test('a field the write left alone stays as the user changed it', async () => {
  const { repo, path, entry } = await roundTrip(SEED, { detail: 'New detail' });
  await repo.updateNote(path, { newFindings: 'Mine' });
  await entry.undo();
  const note = await repo.readNote(path);
  assert.deepEqual([note.detail, note.newFindings], ['Old detail', 'Mine']);
});

test('two writes are one step for undo only when nothing it restores differs', () => {
  const note = { summary: 's', detail: 'd' };
  assert.ok(sameForUndo(note, { ...note, title: 'renamed', preview: 'derived' }));
  assert.ok(!sameForUndo(note, { ...note, detail: 'e' }));
});

test('a step that only moved the mark is not taken back over text the user typed since', async () => {
  const { repo, path, entry } = await roundTrip(SEED, { alignedTo: ['card:0123456789abcd'] });
  await repo.updateNote(path, { detail: 'Mine' });
  await assert.rejects(() => entry.undo());
  assert.deepEqual([...(await repo.readNote(path)).alignedTo], ['card:0123456789abcd']);
});

test('typing a summary over an AI sentence and undoing it brings the mark of that sentence back, and redo ends it again', async () => {
  const h = await fast({ ask: entry => answer(entry) });
  const { path, id } = h.kids[0], node = h.view.map.nodes.find(item => item.id === id);
  await h.repo.updateNote(path, { summary: 'AI sentence', aiDetail: 'result', researchOutline: true });
  const shown = async () => { const { summary, researchOutline } = await h.repo.readNote(path); return [summary, researchOutline === true]; };
  await h.view.mapWrite.noteChange(node, { summary: 'Mine', summaryTextHash: 'manual' });
  assert.deepEqual(await shown(), ['Mine', false]);
  await h.view.historyTravel.travel(false);
  assert.deepEqual(await shown(), ['AI sentence', true], 'undo');
  await h.view.historyTravel.travel(true);
  assert.deepEqual(await shown(), ['Mine', false], 'redo');
});

test('a mark that changed after a typed summary is not taken back with it', async () => {
  const h = await fast({ ask: entry => answer(entry) });
  const { path, id } = h.kids[0], node = h.view.map.nodes.find(item => item.id === id);
  await h.repo.updateNote(path, { summary: 'AI sentence', aiDetail: 'result', status: 'error', lastError: 'broke' });
  await h.view.mapWrite.noteChange(node, { summary: 'Mine', summaryTextHash: 'manual', status: 'completed' });
  await h.repo.updateNote(path, { researchOverview: true });
  await h.view.historyTravel.travel(false);
  const note = await h.repo.readNote(path);
  assert.deepEqual([note.summary, note.status, note.lastError, note.researchOverview], ['AI sentence', 'error', 'broke', true]);
});

test('a run that ends while a title is written: undoing the title leaves the status the run gave', async () => {
  const h = await fast({ ask: entry => answer(entry) });
  const { path, id } = h.kids[0], node = h.view.map.nodes.find(item => item.id === id);
  await h.repo.updateNote(path, { status: 'running' });
  const guarded = h.repo.updateNoteGuarded.bind(h.repo);
  h.repo.updateNoteGuarded = async (...args) => {
    h.repo.updateNoteGuarded = guarded;
    const outcome = await guarded(...args);
    await h.repo.updateNote(path, { status: 'completed' });
    return outcome;
  };
  await h.view.mapWrite.noteChange(node, { title: 'New name' });
  await h.view.historyTravel.travel(false);
  assert.equal((await h.repo.readNote(path)).status, 'completed');
});

test('the preview edited after a new summary: undoing a summary typed on the map keeps that preview and puts the rest back; an AI step refuses', async () => {
  const h = await fast({ ask: entry => answer(entry) });
  const { path, id } = h.kids[0], node = h.view.map.nodes.find(item => item.id === id);
  await h.repo.updateNote(path, { summary: 'Old sentence' });
  const start = await h.repo.readNote(path);
  await h.view.mapWrite.noteChange(node, { summary: 'Mine', summaryTextHash: 'manual' });
  const typed = await h.repo.readNote(path);
  assert.notEqual(typed.preview, start.preview, 'the preview follows the summary');
  await h.view.historyTravel.travel(false);
  const undone = await h.repo.readNote(path);
  assert.deepEqual([undone.summary, undone.preview, undone.previewAutoHash], ['Old sentence', start.preview, start.previewAutoHash], 'left alone it goes back with it');
  await h.view.historyTravel.travel(true);
  await h.repo.updateNote(path, { preview: 'My own preview' });
  const edited = await h.repo.readNote(path);
  await assert.rejects(() => step(h.repo, path, start, typed).undo());
  assert.equal((await h.repo.readNote(path)).summary, 'Mine', 'the AI step wrote nothing');
  await h.view.historyTravel.travel(false);
  const kept = await h.repo.readNote(path);
  assert.deepEqual([kept.summary, kept.preview, kept.previewAutoHash], ['Old sentence', 'My own preview', edited.previewAutoHash]);
});
