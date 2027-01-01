// 全部研究's levels below 展開: 深摘要 ("outline": a summary and a preview a card), 淺研究 ("preview": one brief a card) and 深研究, offered by the arrow menu.
const { test } = require('node:test');
const { watchDone } = require('./support-just-done.cjs');
const assert = require('node:assert/strict');
const dom = require('./support-dom.cjs');
const { load, obsidian, runCard } = require('./support.cjs');
const { summaryOwner } = load('core/detail-ai-hash.ts', { obsidian });
const { placeholder } = load('core/repository-note-body.ts', { obsidian });
const { answer, fast, raHarness, poll: until, settled, notices } = require('./support-research-plan.cjs');

const deep = id => `OUT-${id} is one short paragraph that explains the one idea, and why it is so.`;
const replyTo = (request, extra = {}) => new Map([...request.write].map(id => [id, { summary: deep(id), preview: `Preview of ${id}.`, ...extra }]));

const ended = async h => { await until(() => !h.view.researchBar.researchAllRunning(), 'the run ends'); await settled(); };
/** The user empties the summaries of the cards (as the card's menu does before it rewrites): a card without a detailed summary is written anew. */
const forget = async (h, nodes = [h.root, ...h.kids], summary = 'Old.') => {
  for (const node of nodes) await h.repo.updateNote(node.path, { summary, aiDetail: 'result' });
  await h.sync();
};
/** The answers that wait for the user, and the window they are taken in. */
const waiting = h => h.view.noteRecord.justDone.draftsOn(h.view.map.id, h.view.map.nodes);
const place = h => ({ map: h.view.map, noteRecord: h.view.noteRecord, origin: h.view });
const titles = h => h.asks.map(entry => entry.title).sort();

/** Root with two Kids; `outline(request, signal)` is the AI's reply to the outline call. The view's notes follow the files. */
async function tree({ outline, lookup, ...rest } = {}) {
  const h = await fast({ make: raHarness, knowledge: true, children: 2, ...rest });
  h.calls = [];
  h.host.topicRuns.outline = async (request, signal) => {
    h.calls.push(request);
    return outline ? outline(request, signal) : replyTo(request);
  };
  h.lookups = [];
  h.host.topicRuns.outlineLookup = async (request, signal) => {
    h.lookups.push(request);
    return lookup ? lookup(request, signal) : 'FOUND';
  };
  h.logged = [];
  h.host.logs = { appendLog: (_level, line) => h.logged.push(line) };
  h.coverRuns = [];
  h.host.researchCovers = { start: jobs => { const run = { jobs, taken: [], put: async path => void run.taken.splice(run.taken.indexOf(path), 1), take: async path => void run.taken.push(path) }; h.coverRuns.push(run); return run; } };
  h.sync = async () => { for (const node of h.view.map.nodes) h.view.notes.set(node.id, await h.repo.readNote(node.path, h.view.map)); };
  h.view.mapWrite.hydrate = h.sync;
  await h.sync();
  return h;
}

test('the deep summary: one call for a small tree writes a summary and a preview a card, marked and still unresearched', async () => {
  const h = await tree();
  await h.view.treeProof.levels.start('outline');
  assert.equal(h.calls.length, 1);
  assert.equal(h.asks.length, 0, 'no card is researched');
  for (const node of [h.root, ...h.kids]) {
    const note = await h.note(node);
    assert.equal(note.summary, deep(node.id));
    assert.match(note.preview, new RegExp(`Preview of ${node.id}`));
    assert.ok(!note.preview.includes('OUT-'), 'the preview does not say the summary again');
    assert.equal(note.researchOutline, true);
    assert.equal(note.status, 'idea');
  }
  assert.ok(h.logged.some(line => /^research-level map=\S+ level=2 written=3 cards=3$/.test(line)));
  assert.ok(notices.at(-1).includes('3 cards: 3 updated.'), notices.at(-1));
});

test('a researched card gets a whole new summary from its own note, in a call of its own with no web, each time it runs', async () => {
  let round = 0;
  const h = await tree({ outline: async request => { const now = ++round; return new Map([...request.write].map(id => [id, { summary: `R${now} ${deep(id)}`, preview: `Preview of ${id}.`, cover: 'coffee roaster' }])); } });
  const steps = [];
  h.view.session.history.pushSolo = step => steps.push(step);
  await h.repo.updateNote(h.kids[0].path, { summary: 'Rent is 30k.', detail: 'Rent rose 5% a year.', status: 'completed', aiDetail: 'result' });
  await h.repo.updateNote(h.kids[0].path, { summary: 'Rent is 30k.', autoPreview: 'Rent is 30k.\n\n| a | b |\n|---|---|\n| 1 | 2 |' });
  await h.sync();
  const before = await h.note(h.kids[0]);
  const id = h.kids[0].id;
  await h.view.treeProof.levels.start('outline');
  // The researched card waits for no look-up, so its call may start first.
  h.calls.sort((a, b) => b.write.length - a.write.length);
  assert.deepEqual(h.calls.map(call => call.write.length), [2, 1]);
  assert.equal(h.calls[0].findings, 'FOUND');
  assert.ok(h.calls[0].cards.every(card => card.content === undefined));
  const asked = h.calls[1].cards.find(card => card.id === id);
  assert.match(asked.content, /Rent rose 5% a year/);
  assert.equal(asked.summary, '', 'the old summary is not what it is written from');
  assert.ok(!asked.content.includes('30k') && asked.content.includes('| 1 | 2 |'), 'nor is its copy in the preview');
  assert.equal(h.calls[1].findings, '', 'a researched card is written from its own content');
  assert.equal(h.lookups.length, 1);
  assert.equal(h.calls[1].covers, false);
  const note = await h.note(h.kids[0]);
  assert.match(note.summary, new RegExp(`^R\\d OUT-${id} is one short paragraph`));
  const rest = item => [item.preview, item.previewAutoHash, item.detail, item.detailAiHash, item.status, item.researchOutline, item.cover];
  assert.deepEqual(rest(note), rest(before));
  assert.equal(summaryOwner(note), 'ai');
  assert.equal(h.view.notes.get(id).summary, note.summary, 'the open map shows it');
  // Again: a card that has its summary is left alone; once the summaries are gone every card is written anew, and the AI's own text needs no backup.
  await h.view.treeProof.levels.start('outline');
  assert.equal(h.calls.length, 2, 'nothing is written again');
  assert.ok(notices.at(-1).includes('already have a detailed summary'), notices.at(-1));
  await forget(h);
  const backups = () => [...h.contents.keys()].filter(file => /note-versions/.test(file)).length;
  const saved = backups();
  const first = await Promise.all([h.root, ...h.kids].map(h.note));
  await h.view.treeProof.levels.start('outline');
  assert.equal(h.calls.length, 4);
  const second = await Promise.all([h.root, ...h.kids].map(h.note));
  second.forEach((item, at) => assert.notEqual(item.summary, first[at].summary));
  assert.equal(backups(), saved);
  assert.ok(notices.at(-1).includes('3 cards: 3 updated.'), notices.at(-1));
  await steps[1].undo();
  assert.deepEqual((await Promise.all([h.root, ...h.kids].map(h.note))).map(item => item.summary), first.map(item => item.summary));
  assert.deepEqual((await Promise.all([h.root, h.kids[1]].map(h.note))).map(item => item.researchOutline), [undefined, undefined], 'the cards are as they were before the second run');
});

test('a second deep summary does not read the first summary that an automatic preview still starts with; a preview the user wrote is read whole', async () => {
  const h = await tree();
  const [auto, own] = h.kids;
  for (const kid of h.kids) await h.repo.updateNote(kid.path, { summary: 'Wages are 10k.', detail: 'Wages are 40k.', status: 'completed', aiDetail: 'result' });
  await h.repo.updateNote(own.path, { preview: 'My view of wages.' });
  await h.sync();
  await h.view.treeProof.levels.start('outline');
  assert.match((await h.note(auto)).preview, /Wages are 10k/, 'the preview stays');
  h.calls.length = 0;
  await forget(h, [h.root, ...h.kids]);
  await h.view.treeProof.levels.start('outline');
  const contentOf = kid => h.calls.flatMap(call => call.cards).find(card => card.id === kid.id && card.content).content;
  assert.equal(contentOf(auto).trim(), 'Wages are 40k.');
  assert.match(contentOf(own), /My view of wages\.[\s\S]*Wages are 40k/);
});

test('a second deep summary of a card that is not researched does not show the AI its first one; a summary from elsewhere is shown', async () => {
  const h = await tree();
  await h.repo.updateNote(h.kids[0].path, { summary: 'What the rent is about.', aiDetail: 'result' });
  await h.sync();
  const shown = () => new Map(h.calls.at(-1).cards.map(card => [card.id, card.summary]));
  await h.view.treeProof.levels.start('outline');
  assert.equal(shown().get(h.kids[0].id), 'What the rent is about.');
  await forget(h, undefined, '');
  await h.view.treeProof.levels.start('outline');
  assert.deepEqual([...shown().values()].join(''), '');
});

test('an older researched card with points and no record of who wrote them is backed up and written anew, not taken for the user\'s', async () => {
  const h = await tree();
  const old = 'Old sentence of 2024.\n\n- a\n- b\n- c';
  await h.repo.updateNote(h.kids[0].path, { summary: old, detail: 'Rent rose 5% a year.', status: 'completed', aiDetail: 'result' });
  await h.app.vault.process(h.app.vault.getAbstractFileByPath(h.kids[0].path), text => text.replace(/^summary-text-hash:.*\n/m, ''));
  await h.sync();
  const note = await h.note(h.kids[0]);
  assert.ok(note.summaryAiHash && !note.summaryTextHash);
  assert.equal(summaryOwner(note), 'unknown');
  await h.view.treeProof.levels.start('outline');
  assert.equal((await h.note(h.kids[0])).summary, deep(h.kids[0].id));
  assert.ok([...h.contents].some(([file, text]) => /note-versions/.test(file) && text.includes('Old sentence of 2024.')));
});

test('a summary whose numbers are not the recorded ones, with no record of its text, is backed up and written anew; a proofread still leaves it alone', async () => {
  const { summaryLeftByProof } = load('core/detail-ai-hash.ts');
  const h = await tree();
  const changed = 'It costs 40 a month since the map chat looked again.';
  await h.repo.updateNote(h.kids[0].path, { summary: 'It costs 50 a month.', detail: 'Rent rose 5% a year.', status: 'completed', aiDetail: 'result' });
  await h.app.vault.process(h.app.vault.getAbstractFileByPath(h.kids[0].path), text => text.replace(/^summary-text-hash:.*\n/m, '').replaceAll('It costs 50 a month.', changed));
  await h.sync();
  const note = await h.note(h.kids[0]);
  assert.equal(note.summary, changed);
  assert.equal(summaryOwner(note), 'unknown');
  assert.equal(summaryLeftByProof(note), true);
  await h.view.treeProof.levels.start('outline');
  assert.equal((await h.note(h.kids[0])).summary, deep(h.kids[0].id));
  assert.ok([...h.contents].some(([file, text]) => /note-versions/.test(file) && text.includes(changed)));
});

test('text that only repeats the title, and the text of an old AI card, are not taken for the user\'s; other typed text is', () => {
  const { readSummaryHashes, summaryLeftByProof } = load('core/detail-ai-hash.ts');
  const owner = (note, fm = {}) => summaryOwner({ ...readSummaryHashes({ 'preview-initialized': false, ...fm }), status: 'idea', ...note });
  assert.equal(owner({ title: 'Question · Which herb first?', summary: 'Which herb first?' }), 'unknown');
  assert.equal(owner({ title: 'Herbs', summary: 'Which herb first?' }), 'user');
  assert.equal(owner({ title: 'Herbs', summary: 'Mint grows fast.' }, { 'ai-card': true }), 'unknown');
  assert.equal(owner({ title: 'Herbs', summary: 'Herbs' }, { 'summary-text-hash': 'manual' }), 'user', 'typed on the card');
  assert.equal(summaryLeftByProof({ title: 'Herbs', summary: 'Mint grows fast.', summaryTextHash: 'manual' }), true);
});

test('the numbers of the report add up to the cards of the tree: written, kept, skipped, failed', async () => {
  const h = await tree({ children: 6, outline: async request => { const reply = replyTo(request); reply.delete(h.kids[4].id); return reply; } });
  for (const kid of h.kids.slice(0, 5)) await h.repo.updateNote(kid.path, { summary: 'Old.\n\n- a\n- b\n- c', detail: 'Its note.', status: 'completed', aiDetail: 'result' });
  await typeSummary(h, h.kids[1], 'My own words');
  await h.repo.writeAiLocked(h.kids[2].path, true);
  await h.repo.updateNote(h.kids[3].path, { summary: 'One line' });
  await h.sync();
  const before = await Promise.all(h.kids.map(h.raw));
  await h.view.treeProof.levels.start('outline');
  assert.ok(notices.at(-1).includes('7 cards: 4 updated, 1 of your own kept, 1 skipped, 1 failed.'), notices.at(-1));
  assert.ok(notices.at(-1).includes('Skipped: AI locked 1.'), 'only the reason that happened');
  const after = await Promise.all(h.kids.map(h.raw));
  assert.deepEqual(after.map((text, at) => text === before[at]), [false, true, true, false, true, false], 'kept, locked and failed cards stay byte for byte');
  assert.ok(h.calls.every(call => ![...call.write].some(id => [h.kids[1].id, h.kids[2].id].includes(id))), 'nothing is asked for a card that is not written');
});

test('a new summary of a researched card does not mark the cards built on it as affected; undo and redo neither', async () => {
  const h = await tree();
  const steps = [];
  h.view.session.history.pushSolo = step => steps.push(step);
  for (const node of [h.root, ...h.kids]) await h.repo.updateNote(node.path, { summary: 'Old 1.', detail: `Note of ${node.id}.`, status: 'completed', aiDetail: 'result' });
  await h.sync();
  await h.view.treeAlignment.markAligned([h.root.id]);
  await h.sync();
  const marks = () => { const { changed, affected } = h.view.treeAlignment.treeChanges(); return changed.size + affected.size; };
  assert.equal(marks(), 0);
  const aligned = (await h.note(h.root)).alignedTo;
  assert.ok(aligned.length);
  await h.view.treeProof.levels.start('outline');
  assert.equal((await h.note(h.root)).summary, deep(h.root.id));
  assert.equal(marks(), 0);
  assert.notDeepEqual((await h.note(h.root)).alignedTo, aligned);
  await steps[0].undo();
  await h.sync();
  assert.equal(marks(), 0);
  assert.deepEqual((await h.note(h.root)).alignedTo, aligned);
  await steps[0].redo();
  await h.sync();
  assert.equal(marks(), 0);
  // The summaries are emptied and the tree aligned again; what the user changed in a card before the run is still a change after it.
  await forget(h);
  await h.view.treeAlignment.markAligned([h.root.id]);
  await h.sync();
  assert.equal(marks(), 0);
  await h.repo.updateNote(h.kids[0].path, { detail: 'The user changed the note.' });
  await h.sync();
  assert.ok(marks() > 0);
  await h.view.treeProof.levels.start('outline');
  assert.ok(marks() > 0);
  await steps[1].undo();
  await h.sync();
  // One card written anew from its menu is no change either.
  await h.repo.updateNote(h.kids[0].path, { detail: `Note of ${h.kids[0].id}.` });
  await h.sync();
  assert.equal(marks(), 0);
  await h.view.treeProof.levels.rewriteSummary(h.kids[1].id);
  assert.equal(marks(), 0);
  await steps[2].undo();
  await h.sync();
  assert.equal(marks(), 0);
});

test('an old map with no stored marks is not marked either: what this device remembers follows the new summaries', async () => {
  const h = await tree();
  const kept = new Map();
  h.view.app.loadLocalStorage = key => kept.get(key);
  h.view.app.saveLocalStorage = (key, data) => void kept.set(key, data);
  for (const node of [h.root, ...h.kids]) await h.repo.updateNote(node.path, { summary: 'Old 1.', detail: `Note of ${node.id}.`, status: 'completed', aiDetail: 'result' });
  await h.sync();
  h.view.treeAlignment.alignBaseline = null;
  h.view.treeAlignment.takeAlignBaseline(h.view.map);
  const marks = () => { const { changed, affected } = h.view.treeAlignment.treeChanges(); return changed.size + affected.size; };
  assert.equal(marks(), 0);
  const was = JSON.stringify([...kept]);
  await h.view.treeProof.levels.start('outline');
  assert.equal((await h.note(h.root)).alignedTo, undefined);
  assert.equal(marks(), 0);
  assert.notEqual(JSON.stringify([...kept]), was);
  h.view.treeAlignment.alignBaseline = null;
  h.view.treeAlignment.takeAlignBaseline(h.view.map);
  assert.equal(marks(), 0, 'also after the map is opened again');
});

test('a preview the user writes while the points are written stays the user\'s, also after undo and redo', async () => {
  const steps = [];
  const h = await tree({ outline: async request => {
    if (request.cards.some(card => card.content)) await h.repo.updateNote(h.kids[0].path, { preview: 'My own preview.' });
    return replyTo(request);
  } });
  h.view.session.history.pushSolo = step => steps.push(step);
  await h.repo.updateNote(h.kids[0].path, { summary: 'Rent is 30k.', detail: 'Rent rose 5% a year.', status: 'completed', aiDetail: 'result' });
  await h.sync();
  await h.view.treeProof.levels.start('outline');
  const state = async () => { const note = await h.note(h.kids[0]); return [note.summary.startsWith('OUT-'), note.preview, note.previewAutoHash]; };
  assert.deepEqual(await state(), [true, 'My own preview.', 'manual']);
  await steps[0].undo();
  assert.deepEqual(await state(), [false, 'My own preview.', 'manual']);
  await steps[0].redo();
  assert.deepEqual(await state(), [true, 'My own preview.', 'manual']);
});

test('a researched card, whatever form its summary has, only gets a new summary: no preview, no mark', async () => {
  const h = await tree();
  for (const [kid, summary] of [[h.kids[0], '- Rent is 30k.'], [h.kids[1], 'Rent is 30k.']])
    await h.repo.updateNote(kid.path, { summary, detail: 'Rent rose 5% a year.', status: 'completed', aiDetail: 'result' });
  await h.sync();
  const before = await Promise.all(h.kids.map(h.note));
  await h.view.treeProof.levels.start('outline');
  const after = await Promise.all(h.kids.map(h.note));
  assert.deepEqual(after.map(note => [note.preview, note.researchOutline, note.status]), before.map(note => [note.preview, undefined, 'completed']));
  assert.ok(after.every(note => !note.summary.includes('\n- ')), 'no list in a new summary');
});

test('a hover shows the points also when the preview already has the sentence', () => {
  const { unsaidSummary } = load('core/deep-summary.ts', { obsidian });
  const summary = 'Rent is 30k.\n\n- one\n- two\n- three';
  assert.equal(unsaidSummary(summary, 'Body.'), summary);
  assert.equal(unsaidSummary(summary, 'Rent is 30k.\n\nBody.'), '- one\n- two\n- three');
  assert.equal(unsaidSummary(summary, summary), '');
  assert.equal(unsaidSummary('Rent is 30k.', 'Body.'), '');
});

test('a card never shows the mark of a list line: a short list after a sentence is in the hover, any other list gets bullets', () => {
  const { cardSummary, deepSummaryOf, summaryLead, unsaidSummary } = load('core/deep-summary.ts', { obsidian });
  const two = 'Basil dislikes cold.\n- It turns black below 10 degrees.\n- Pinch it before it flowers.';
  assert.equal(cardSummary(two), 'Basil dislikes cold.');
  assert.equal(unsaidSummary(two, ''), two);
  assert.equal(cardSummary('* soil\n* a pot'), '• soil\n• a pot');
  assert.equal(cardSummary('To buy:\n- soil\nand a pot - the big one'), 'To buy:\n• soil\nand a pot - the big one');
  assert.equal(unsaidSummary('* soil\n* a pot', ''), '', 'the card says it all');
  assert.equal(cardSummary('5 - 3 = 2'), '5 - 3 = 2');
  assert.equal(deepSummaryOf(two), undefined, 'still no deep summary');
  assert.equal(summaryLead(two), two, 'the AI reads all of it');
  // VAM writes an empty line between the two: then one point is enough.
  assert.equal(summaryLead('Basil dislikes cold.\n\n- Pinch it.'), 'Basil dislikes cold.');
});

test('a long note is read whole when the call has room for it', () => {
  const ask = contents => researchOutlineStep.render({ ...REQUEST, cards: [REQUEST.cards[0], ...contents.map((content, at) => ({ ...REQUEST.cards[1], id: `c${at}`, content }))], write: ['c0'] });
  assert.ok(ask(['x'.repeat(9000) + 'THE END']).includes('THE END'));
  assert.ok(!ask(Array(6).fill('x'.repeat(9000) + 'THE END')).includes('THE END'));
});

test('six researched cards with long notes in a tree of 180 cards stay inside the budget', () => {
  const cards = Array.from({ length: 180 }, (_, at) => ({ id: `c${at}`, title: '題'.repeat(60), parentId: at ? 'c0' : null, summary: '摘'.repeat(200), ...(at && at < 7 ? { content: '"內容"\n'.repeat(1000) } : {}) }));
  const request = { ...REQUEST, cards, write: cards.slice(1, 7).map(card => card.id), covers: false };
  researchOutlineStep.policy(researchOutlineStep.render(request), request);
});

test('the outline is one undo step', async () => {
  const h = await tree();
  const before = await Promise.all([h.root, ...h.kids].map(h.note));
  const steps = [];
  h.view.session.history.pushSolo = step => steps.push(step);
  await h.view.treeProof.levels.start('outline');
  assert.equal(steps.length, 1);
  await steps[0].undo();
  const after = await Promise.all([h.root, ...h.kids].map(h.note));
  assert.deepEqual(after.map(note => [note.summary, note.preview, note.researchOutline]), before.map(note => [note.summary, note.preview, undefined]));
});

test('the outline leaves locked cards and the summaries the user wrote alone; they are only context', async () => {
  const h = await tree();
  await h.repo.updateNote(h.kids[0].path, { detail: 'Full note', status: 'completed' });
  await typeSummary(h, h.kids[0], 'MINE\n\n- my own list');
  await h.repo.writeAiLocked(h.kids[1].path, true);
  await h.sync();
  await h.view.treeProof.levels.start('outline');
  assert.deepEqual([...h.calls[0].write], [h.root.id]);
  assert.equal(h.calls[0].cards.length, 3);
  assert.equal((await h.note(h.kids[0])).summary, 'MINE\n\n- my own list');
  await h.repo.writeAiLocked(h.kids[1].path, false);
  await h.sync();
  await h.view.treeProof.levels.start('outline');
  assert.deepEqual([...h.calls[1].write], [h.kids[1].id], 'only the card that has no outline is written');
});

test("a card changed while the outline is written is not overwritten; the user's own sentence is replaced only with a backup", async () => {
  let h;
  h = await tree({ outline: async request => {
    await h.repo.updateNote(h.kids[0].path, { summary: 'TYPED MEANWHILE' });
    return replyTo(request);
  } });
  await h.repo.updateNote(h.kids[1].path, { summary: 'Rent under 30k' });
  await h.sync();
  await h.view.treeProof.levels.start('outline');
  assert.equal(h.calls[0].cards.find(card => card.id === h.kids[1].id).summary, 'Rent under 30k', 'the call reads it');
  assert.equal((await h.note(h.kids[0])).summary, 'TYPED MEANWHILE');
  assert.equal((await h.note(h.kids[1])).summary, deep(h.kids[1].id));
  assert.ok([...h.contents].some(([file, text]) => /note-versions/.test(file) && text.includes('Rent under 30k')));
  const drafts = waiting(h), draft = drafts.get(h.kids[0].id);
  assert.equal(drafts.size, 1, 'only the changed card has a draft');
  assert.ok(draft.text.includes(deep(h.kids[0].id)) && draft.text.includes('Preview of'), draft.text);
  const calls = h.calls.length;
  assert.equal(await draft.use(place(h)), undefined);
  assert.equal((await h.note(h.kids[0])).summary, deep(h.kids[0].id));
  assert.equal(h.calls.length, calls, 'no AI call');
  assert.ok([...h.contents].some(([file, text]) => /note-versions/.test(file) && text.includes('TYPED MEANWHILE')), 'backed up whole');
  await h.view.session.history.undo().undo();
  assert.equal((await h.note(h.kids[0])).summary, 'TYPED MEANWHILE');
});

test('stopped while the outline is written: nothing is written', async () => {
  const h = await tree({ outline: (request, signal) => new Promise((_resolve, reject) => signal.addEventListener('abort', () => reject(Object.assign(new Error('Aborted'), { name: 'AbortError' })))) });
  const run = h.view.treeProof.levels.start('outline');
  await until(() => h.calls.length === 1);
  assert.ok(h.view.treeProof.levels.isWriting(h.root.id));
  h.view.researchAll.stopResearchAll();
  await run;
  assert.equal((await h.note(h.root)).researchOutline, undefined);
  assert.ok(!h.view.treeProof.levels.isWriting(h.root.id));
  assert.ok(notices.at(-1).includes('stopped'));
  assert.match(notices.at(-1), /Not reached: \d+; their content is unchanged/);
  assert.doesNotMatch(notices.at(-1), /Saved:/, 'nothing was finished');
});

test('the web switch off reaches both levels', async () => {
  const h = await tree();
  h.host.settings.webResearch = false;
  await h.view.treeProof.levels.start('outline');
  assert.equal(h.calls[0].findings, '');
  assert.equal(h.lookups.length, 0, 'web off: nothing is looked up');
  assert.equal(h.calls[0].covers, false);
  await h.view.treeProof.levels.start('preview');
  assert.ok(h.asks.length === 3 && h.asks.every(entry => entry.context.researchMode === 'local'));
});

test('the whole-tree quick research is one undo step, named after it, as the deep summary is; undo brings every card back', async () => {
  const h = await tree();
  const before = await Promise.all([h.root, ...h.kids].map(h.note));
  const { history } = h.view.session;
  const pushed = [];
  const push = history.push.bind(history);
  history.push = step => { pushed.push(step.label); push(step); };
  const steps = [];
  history.pushSolo = step => steps.push(step);
  await h.view.treeProof.levels.start('preview');
  await settled();
  assert.deepEqual(pushed, [], 'no step of its own for a card');
  assert.deepEqual(steps.map(step => step.label), ['Quick research']);
  const written = await Promise.all([h.root, ...h.kids].map(h.note));
  assert.ok(written.every(note => note.researchOverview === true));
  await steps[0].undo();
  const after = await Promise.all([h.root, ...h.kids].map(h.note));
  assert.deepEqual(after.map(note => [note.summary, note.detail, note.status, note.researchOverview]), before.map(note => [note.summary, note.detail, note.status, note.researchOverview]));
  await steps[0].redo();
  assert.deepEqual((await Promise.all([h.root, ...h.kids].map(h.note))).map(note => note.detail), written.map(note => note.detail));
  await h.view.treeProof.levels.card(h.kids[0].id);
  await settled();
  assert.equal(pushed.length > 0, true, 'one card researched by itself keeps its own step');
});

test('a card busy with its own research when the whole-tree quick research starts keeps its own undo step', async () => {
  const h = await tree();
  const { history } = h.view.session;
  const pushed = [];
  const push = history.push.bind(history);
  history.push = step => { pushed.push(step.label); push(step); };
  history.pushSolo = () => {};
  const runs = h.view.treeProof.levels.host.cardRuns();
  const holds = runs.holds.bind(runs);
  runs.holds = (node, kind) => node.id === h.kids[0].id || holds(node, kind);
  const record = h.view.treeProof.levels.host.noteRecord();
  const collect = record.collectWrites.bind(record);
  let collected;
  record.collectWrites = paths => (collected = [...paths], collect(collected));
  await h.view.treeProof.levels.start('preview');
  await settled();
  assert.ok(collected.length > 0);
  assert.ok(!collected.includes(h.kids[0].path), 'the busy card is not collected');
});

test('the preview (快速研究): each card one look-up and one brief with no plan, then its charts; then the notes take the same cards, a second preview none', async () => {
  for (const knowledge of [true, false]) {
    const h = await tree({ knowledge });
    await h.view.treeProof.levels.start('outline');
    await h.view.treeProof.levels.start('preview');
    await settled();
    assert.deepEqual(titles(h), ['Kid1', 'Kid2', 'Root']);
    assert.equal(h.planCalls.length + h.settles.length, 0);
    assert.deepEqual(h.looks.map(entry => entry.title).sort(), ['Kid1', 'Kid2', 'Root']);
    for (const { context } of h.asks) {
      assert.equal(context.researchDepth, 'fast');
      assert.equal(context.addCharts, true, '快速研究 adds charts');
    }
    const note = await h.note(h.kids[0]);
    assert.equal(note.researchOverview, true);
    assert.equal(note.researchOutline, undefined, 'the outline mark is gone');
    await h.view.treeProof.levels.start('preview');
    assert.equal(h.asks.length, 3);
    assert.equal(h.calls.length, 1);
    h.asks.length = 0;
    await h.view.researchAll.startResearchAll(undefined, true);
    await ended(h);
    assert.deepEqual([...new Set(titles(h))], ['Kid1', 'Kid2', 'Root']);
    assert.equal((await h.note(h.kids[0])).researchOverview, undefined);
  }
});

test("the preview keeps a card's own text", async () => {
  const h = await tree();
  await h.repo.updateNote(h.kids[0].path, { detail: 'MY OWN LONG TEXT' });
  await h.sync();
  await h.view.treeProof.levels.start('preview');
  assert.match((await h.note(h.kids[0])).detail, /MY OWN LONG TEXT/);
});

test('the arrow menu lists the research levels first, and never the plain-language version (that starts from a tab); a book map only the notes', async () => {
  const h = await tree();
  const listed = () => [...h.view.researchBar.levelItems(dom.element('button')).map(item => item.title)];
  assert.deepEqual(listed(), ['Detailed summary', 'Quick research', 'Full research']);
  h.view.map.aim = {};
  assert.deepEqual(listed(), ['Full research']);
});

test('a large tree is written in calls of 4, five at a time, that share one look-up', async () => {
  let open = 0, most = 0;
  const h = await tree({ children: 30, outline: async request => {
    most = Math.max(most, ++open);
    await new Promise(resolve => setImmediate(resolve));
    open--;
    return replyTo(request);
  } });
  await h.view.treeProof.levels.start('outline');
  assert.deepEqual(h.calls.map(call => call.write.length), [4, 4, 4, 4, 4, 4, 4, 3]);
  assert.equal(most, 5);
  assert.deepEqual(h.lookups.map(call => [call.searches, call.cards.length]), [[5, 31]]);
  assert.ok(h.calls.every(call => call.findings === 'FOUND'));
  assert.ok(h.calls.every(call => call.cards.length === 31), 'each call reads the whole tree');
});

test('a look-up that fails leaves the deep summary without findings; a stop during it writes nothing', async () => {
  const h = await tree({ lookup: async () => { throw new Error('search broke'); } });
  await h.view.treeProof.levels.start('outline');
  assert.equal(h.lookups.length, 1, 'never sent again');
  assert.equal(h.calls[0].findings, '');
  assert.equal((await h.note(h.kids[0])).summary, deep(h.kids[0].id));
  assert.ok(h.logged.some(line => line.includes('search broke')));
  const stopped = await tree({ lookup: (_request, signal) => new Promise((_, reject) => signal.addEventListener('abort', () => reject(new DOMException('x', 'AbortError')))) });
  const run = stopped.view.treeProof.levels.start('outline');
  await until(() => stopped.lookups.length === 1);
  stopped.view.researchAll.stopResearchAll();
  await run;
  assert.equal(stopped.calls.length, 0);
});

test('how long the deep summary went without a result: a look-up that answers starts it again, also with nothing found; one that fails does not', async () => {
  for (const [lookup, restarts] of [[() => '', true], [() => { throw new Error('search broke'); }, false]]) {
    let quiet;
    const h = await tree({
      lookup: () => { h.view.treeProof.levels.outlineClock().movedAt -= 100_000; return lookup(); },
      outline: request => { quiet = h.view.treeProof.levels.outlineClock(); quiet = Date.now() - quiet.movedAt; return replyTo(request); }
    });
    await h.view.treeProof.levels.start('outline');
    assert.equal(quiet < 50_000, restarts, String(quiet));
  }
});

test('the look-up of a deep summary: search only, on the web look-up model; the writing call is offline', async () => {
  const { loadWithAiCalls } = require('./support-ai-calls.cjs');
  const mod = loadWithAiCalls('core/research-outline-service.ts');
  const sent = [];
  const reply = { facts: [{ fact: 'Rent', value: '900', date: '2025', url: 'https://a.example/1', title: 'A', opened: true }, { fact: 'Made up', value: '1', date: '', url: 'https://b.example', title: 'B', opened: true }], media: [], notFound: ['no figure'] };
  const calls = new mod.AiCalls({
    exchanges: () => null,
    webModel: () => 'claude:sonnet',
    runtimeFor: model => ({ capabilities: mod.CLAUDE_CAPABILITIES, prewarm() {}, run: async request => {
      sent.push([model, request.controls]);
      if (!request.controls.webSearch) return JSON.stringify({ cards: [{ card: 'n2', summary: 'One holds.', preview: 'Body text.', cover: 'none' }] });
      request.controls.onWebSearchEvent({ method: 'item/completed', params: { item: { type: 'webSearch', action: { type: 'search', query: 'q', urls: ['https://a.example/1'], structured: true } } } });
      return JSON.stringify(reply);
    } })
  });
  const base = { title: 'M', cards: REQUEST.cards, language: 'en', today: '2026-01-15', model: 'claude:haiku', reasoning: 'low' };
  const findings = await mod.lookUpResearchOutline(calls, { ...base, searches: 5 }, new AbortController().signal);
  assert.match(findings, /Rent: 900/);
  assert.doesNotMatch(findings, /https?:|Made up|no figure/, 'no link, no fact without a search result, nothing about what was not found');
  await mod.runResearchOutline(calls, { ...base, write: ['a'], findings, covers: false }, new AbortController().signal);
  assert.deepEqual(sent.map(([model, controls]) => [model, !!controls.webSearch, controls.webFetch, controls.searchBudget]), [['claude:sonnet', true, false, 5], ['claude:haiku', false, undefined, 0]]);
});

test('a summary the user changed stays; only its preview is written', async () => {
  const h = await tree();
  await h.repo.updateNote(h.kids[0].path, { summary: 'Rent is 30k', aiDetail: 'result' });
  await typeSummary(h, h.kids[0], 'Rent is 45k');
  await h.view.treeProof.levels.start('outline');
  const note = await h.note(h.kids[0]);
  assert.equal(note.summary, 'Rent is 45k');
  assert.match(note.preview, /Preview of/);
  await h.view.treeProof.levels.start('outline');
  assert.equal(h.calls.length, 1, 'nothing is asked for again');
  assert.equal((await h.note(h.kids[0])).summary, 'Rent is 45k');
});

/** The user types a summary on the card, as the card's own field saves it. */
const typeSummary = async (h, node, summary) => {
  await h.view.mapWrite.noteChange(node, { summary, summaryTextHash: summary ? 'manual' : '' });
  await h.sync();
};

test('words the user changed stay at every level, also when no number changed', async () => {
  const h = await tree();
  await h.view.treeProof.levels.start('outline');
  await typeSummary(h, h.kids[0], 'My own words');
  const file = [...h.contents.keys()].find(key => key === h.kids[1].path);
  h.contents.set(file, h.contents.get(file).replaceAll(deep(h.kids[1].id), 'Edited in the note itself.'));
  await h.sync();
  await h.view.treeProof.levels.start('outline');
  assert.equal((await h.note(h.kids[0])).summary, 'My own words');
  assert.match((await h.note(h.kids[1])).summary, /^Edited in the note itself\./);
  await h.view.treeProof.levels.start('preview');
  await settled();
  assert.equal((await h.note(h.kids[0])).summary, 'My own words');
  assert.match((await h.note(h.kids[1])).summary, /^Edited in the note itself\./);
  await h.view.researchAll.startResearchAll(undefined, true);
  await ended(h);
  const note = await h.note(h.kids[0]);
  assert.equal(note.summary, 'My own words', 'a deep research keeps it too');
  assert.equal(note.status, 'completed');
  assert.ok(note.detail.trim() && !note.researchOverview);
});

test('an emptied summary is the AI\'s to write again, and its text is then kept up to date', async () => {
  const h = await tree();
  await typeSummary(h, h.kids[0], 'My own 3 words');
  await h.view.treeProof.levels.start('outline');
  assert.equal((await h.note(h.kids[0])).summary, 'My own 3 words');
  await typeSummary(h, h.kids[0], '');
  await h.view.treeProof.levels.start('outline');
  assert.ok([...h.calls[1].write].includes(h.kids[0].id));
  const note = await h.note(h.kids[0]);
  assert.equal(note.summary, deep(h.kids[0].id));
  assert.equal(summaryOwner(note), 'ai');
});

test('rewrite with AI: the old text is not shown to the AI, is backed up, and comes back with one undo as the user\'s', async () => {
  const h = await tree();
  await typeSummary(h, h.kids[0], 'I do not like this');
  const steps = [];
  h.view.session.history.pushSolo = step => steps.push(step);
  await h.view.treeProof.levels.rewriteSummary(h.kids[0].id);
  assert.deepEqual([...h.calls[0].write], [h.kids[0].id]);
  assert.equal(h.calls[0].cards.length, 3);
  assert.ok(!JSON.stringify(h.calls[0]).includes('I do not like this'));
  // Looked up first, for this card and the one above it; the writing call gets what was found.
  assert.deepEqual(h.lookups.map(call => call.cards.map(card => card.id).join()), [`${h.root.id},${h.kids[0].id}`]);
  assert.ok(!JSON.stringify(h.lookups).includes('I do not like this'));
  assert.equal(h.calls[0].findings, 'FOUND');
  assert.equal((await h.note(h.kids[0])).summary, deep(h.kids[0].id));
  assert.ok([...h.contents].some(([file, text]) => /note-versions/.test(file) && text.includes('I do not like this')));
  assert.ok(!h.view.treeProof.levels.isWriting(h.kids[0].id));
  assert.equal(steps.length, 1);
  await steps[0].undo();
  const back = await h.note(h.kids[0]);
  assert.equal(back.summary, 'I do not like this');
  assert.equal(back.summaryTextHash, 'manual');
  await steps[0].redo();
  assert.equal((await h.note(h.kids[0])).summary, deep(h.kids[0].id));
});

test('rewrite of a researched card: from its note, with no web; preview, text and state stay', async () => {
  const h = await tree();
  await h.repo.updateNote(h.kids[0].path, { detail: 'Finished note text', status: 'completed', preview: 'MY PREVIEW' });
  await typeSummary(h, h.kids[0], 'Mine');
  await h.view.treeProof.levels.rewriteSummary(h.kids[0].id);
  assert.match(h.calls[0].cards.find(card => card.id === h.kids[0].id).content, /Finished note text/);
  assert.equal(h.calls[0].findings, '');
  assert.equal(h.lookups.length, 0);
  const note = await h.note(h.kids[0]);
  assert.equal(note.summary, deep(h.kids[0].id));
  assert.match(note.preview, /MY PREVIEW/);
  assert.match(note.detail, /Finished note text/);
  assert.equal(note.status, 'completed');
  assert.equal(note.researchOutline, undefined);
});

test('a deep summary of researched cards: a typed sentence stays as it is, an emptied one is the AI\'s', async () => {
  const h = await tree();
  for (const kid of h.kids) await h.repo.updateNote(kid.path, { detail: 'Finished note text', status: 'completed' });
  await typeSummary(h, h.kids[0], 'My own sentence');
  await typeSummary(h, h.kids[1], '');
  await h.view.treeProof.levels.start('outline');
  const [typed, emptied] = [await h.note(h.kids[0]), await h.note(h.kids[1])];
  assert.equal(typed.summary, 'My own sentence');
  assert.equal(typed.summaryTextHash, 'manual');
  assert.equal(emptied.summary, deep(h.kids[1].id));
  assert.match(emptied.summaryTextHash, /^v1:/);
  assert.match(emptied.detail, /Finished note text/);
});

test('rewrite: a failed call or a card changed meanwhile leaves the text', async () => {
  let h;
  h = await tree({ outline: async request => { if (h.calls.length === 1) throw new Error('down'); await typeSummary(h, h.kids[0], 'Typed later'); return replyTo(request); } });
  await typeSummary(h, h.kids[0], 'Mine');
  await h.view.treeProof.levels.rewriteSummary(h.kids[0].id);
  assert.equal((await h.note(h.kids[0])).summary, 'Mine');
  await h.view.treeProof.levels.rewriteSummary(h.kids[0].id);
  assert.equal((await h.note(h.kids[0])).summary, 'Typed later');
  // The new text is not lost: it waits, and goes in when the user takes it.
  assert.ok(notices.at(-1).includes('waits as a draft'), notices.at(-1));
  assert.equal(await waiting(h).get(h.kids[0].id).use(place(h)), undefined);
  assert.equal((await h.note(h.kids[0])).summary, deep(h.kids[0].id));
});

test('covers: asked for with both switches on, started after the text, taken back by the undo', async () => {
  const h = await tree({ outline: async request => replyTo(request, { cover: 'coffee roaster' }) });
  const steps = [];
  h.view.session.history.pushSolo = step => steps.push(step);
  h.host.settings.mapChatFindImages = false;
  await h.view.treeProof.levels.start('outline');
  assert.equal(h.calls[0].covers, false);
  await steps[0].undo();
  h.host.settings.mapChatFindImages = true;
  await h.sync();
  await h.view.treeProof.levels.start('outline');
  assert.equal(h.calls[1].covers, true);
  const run = h.coverRuns.at(-1);
  assert.equal([...run.jobs].map(job => job.search).join(), 'coffee roaster,coffee roaster,coffee roaster');
  await steps[1].undo();
  assert.equal(run.taken.length, 3);
});

test('light research of one card: one brief, with its own batch', async () => {
  const h = await tree();
  await h.view.treeProof.levels.card(h.kids[0].id);
  await settled();
  assert.deepEqual(titles(h), ['Kid1']);
  assert.equal(h.asks[0].context.researchDepth, 'fast');
});

/** The light research on Claude, with the web look-up model left on automatic; `shown` is what the card's progress line named, in order. */
async function light(options) {
  const h = await tree(options);
  Object.assign(h.host.settings, { cliModel: 'claude:opus', planThenSearch: false });
  h.host.currentModelChoice = () => ({ model: 'claude:opus', reasoning: 'low' });
  const { ResearchProgressStore } = load('experiences/visual-map/research-progress.ts');
  h.host.researchProgress = new ResearchProgressStore();
  h.shown = [];
  h.host.researchProgress.subscribe(path => { const model = h.host.researchProgress.get(path)?.model; if (model && h.shown.at(-1) !== model) h.shown.push(model); });
  return h;
}

test('light research looks up and writes on the quick model, the writing call without the web', async () => {
  for (const start of [h => h.view.treeProof.levels.start('preview'), h => h.view.treeProof.levels.card(h.kids[0].id)]) {
    const h = await light();
    await start(h);
    await settled();
    assert.ok(h.looks.length && h.looks.length === h.asks.length, 'one look-up and one writing call a card');
    assert.ok(h.looks.every(entry => entry.model === 'claude:sonnet' && entry.request.researchDepth === 'fast' && !entry.request.videos));
    assert.ok(h.asks.every(entry => entry.model === 'claude:sonnet' && entry.lookup?.text === `FACTS-${entry.title}`));
    assert.ok(h.looks.find(entry => entry.title === 'Kid1').request.scope.includes('Root'), 'the look-up knows where the card is in the tree');
    if (h.asks.length === 1) assert.deepEqual([...h.shown], ['claude:sonnet']);
    assert.match((await h.note(h.kids[0])).detail, /NEW-Kid1/);
  }
});

test('light research: the automatic look-up model is used for every card, and an old card that stored a model writes on the quick model too', async () => {
  const h = await light();
  await h.app.vault.process(h.app.vault.getAbstractFileByPath(h.kids[1].path), text => text.replace(/^model(-source)?:.*\n/gm, '').replace(/^---\n/, '---\nmodel: claude:fable\nmodel-source: manual\n'));
  await h.sync();
  await h.view.treeProof.levels.start('preview');
  await settled();
  const models = list => Object.fromEntries(list.map(entry => [entry.title, entry.model]));
  assert.deepEqual(models(h.looks), { Root: 'claude:sonnet', Kid1: 'claude:sonnet', Kid2: 'claude:sonnet' });
  assert.deepEqual(models(h.asks), { Root: 'claude:sonnet', Kid1: 'claude:sonnet', Kid2: 'claude:sonnet' });
});

test('light research with the web off: no look-up, one local writing call', async () => {
  const h = await light();
  h.host.settings.webResearch = false;
  await h.view.treeProof.levels.card(h.kids[0].id);
  await settled();
  assert.equal(h.looks.length, 0);
  assert.equal(h.asks.length, 1);
  assert.equal(h.asks[0].context.researchMode, 'local');
  assert.deepEqual([...h.shown], ['claude:sonnet']);
});

test('the calls of one light card are the number that is said, with the web on and off', async () => {
  const { researchCardCalls } = load('core/research-calls.ts');
  for (const web of [true, false]) {
    const h = await light();
    h.host.settings.webResearch = web;
    await h.view.treeProof.levels.card(h.kids[0].id);
    await settled();
    assert.equal(h.looks.length + h.asks.length, researchCardCalls({ ...h.view.runAvailability.researchCallBasis(), depth: 'fast', images: false }), `web ${web}`);
  }
});

test('light research stopped during its look-up: no writing call, the note is as it was', async () => {
  const h = await light({ holds: ['look'] });
  const before = await h.raw(h.kids[0]);
  const run = h.view.treeProof.levels.card(h.kids[0].id);
  await until(() => h.look.hit.length === 1);
  h.host.topicRuns.stop(h.kids[0].path);
  await run;
  await settled();
  assert.equal(h.asks.length, 0);
  assert.equal(await h.raw(h.kids[0]), before, 'the time of the last change too');
});

test('light research: a card changed during the look-up is not overwritten; material too long for one request goes to the look-up model in one call', async () => {
  const h = await light({ holds: ['look'] });
  const run = h.view.treeProof.levels.card(h.kids[0].id);
  await until(() => h.look.hit.length === 1);
  await h.repo.updateNote(h.kids[0].path, { detail: 'TYPED MEANWHILE' });
  h.look.open();
  await run;
  await settled();
  assert.equal((await h.note(h.kids[0])).detail, 'TYPED MEANWHILE');
  const long = await light({ ask: entry => { if (entry.lookup) throw Object.assign(new Error('too long'), { name: 'LookupOverBudgetError' }); return answer(entry); } });
  await long.view.treeProof.levels.card(long.kids[0].id);
  await settled();
  // Material too long for the writing request: one call on the look-up model (AiCalls decides) searches and writes.
  assert.deepEqual(long.asks.map(entry => !!entry.lookup), [true, false]);
  assert.equal(long.shown.at(-1), 'claude:sonnet');
  assert.equal((await long.note(long.kids[0])).status, 'completed');
});

const { researchOutlineStep } = load('core/steps/research-outline/step.ts', { obsidian });
const REQUEST = { title: 'M', cards: [{ id: 'r', title: 'R', parentId: null, summary: '' }, { id: 'a', title: 'A', parentId: 'r', summary: '' }], write: ['a'], findings: '', covers: true, today: '2026-01-15', language: 'en', model: 'm', reasoning: 'low' };
const row = extra => ({ card: 'n2', summary: 'One holds.', preview: 'Body text.', cover: 'none', ...extra });
const parse = (rows, request = REQUEST) => researchOutlineStep.parse(JSON.stringify({ cards: rows }), request);

test('the reply: unknown and repeated cards are dropped, a context card is kept for the caller; one without a preview is left out; an empty reply is refused', () => {
  const reply = parse([row(), row({ summary: 'Two' }), row({ card: 'n1' }), row({ card: 'n9' })]);
  assert.deepEqual([...reply.keys()].sort(), [REQUEST.cards[0].id, 'a'].sort());
  assert.equal(reply.get('a').summary, 'One holds.');
  assert.equal(reply.get('a').cover, undefined);
  assert.throws(() => parse([]));
  assert.deepEqual([...parse([row({ card: 'n1' })]).keys()], [REQUEST.cards[0].id], 'kept even when none of its own cards is there');
  assert.throws(() => parse([row({ preview: '' })]));
  const researched = { ...REQUEST, cards: [REQUEST.cards[0], { ...REQUEST.cards[1], content: 'Its note.' }] };
  assert.deepEqual({ ...parse([row({ preview: 'none', cover: 'espresso machine' })], researched).get('a') }, { summary: 'One holds.', preview: '' });
  assert.ok(researchOutlineStep.render(researched).includes('"content":"Its note."'));
});

test('the reply: what it says about the card instead of its subject goes; a card it says nothing else about is left for the caller to skip', () => {
  const full = extra => row({ summary: '迷迭香耐旱但怕積水。', preview: '根部泡水會缺氧。梅雨季要少澆。', ...extra });
  const said = extra => parse([full(extra)]).get('a');
  for (const summary of ['此卡尚未研究，需要先補充資料。', '目前沒有任何筆記或摘要，此卡的結論尚無法判定。', '目前沒有可依據的內容，只是預留位置。', '尚未定義要討論的問題，需先釐清範圍。', '这张卡还没有研究。', 'This card has not been researched yet.', 'No content is available yet.'])
    assert.deepEqual({ ...said({ summary, preview: 'It keeps. This card has no content.' }) }, { summary: '', preview: '' }, summary);
  assert.match(said({ summary: '此卡尚未研究，需要先補充資料。' }).summary, /^根部泡水會缺氧。$/, 'one sentence alone may be misread: the card is written');
  assert.equal(said({ summary: '陽台種香草先看日照，再控制澆水，其餘分支目前仍待補充。' }).summary, '陽台種香草先看日照，再控制澆水。');
  const cut = said({ preview: '根部泡水會缺氧。此卡只有一句，沒有記錄盆器。\n\n有一張卡尚未研究，無法判斷其內容。梅雨季要少澆。' });
  assert.equal(said({ preview: 'Keep it safe. This card has not been researched yet. Ask for it.' }).preview, 'Keep it safe. Ask for it.');
  assert.equal(cut.preview, '根部泡水會缺氧。\n\n梅雨季要少澆。');
  assert.match(said({ summary: '此卡尚未研究。', preview: '| 品種 | 水 |\n|---|---|\n\n根部泡水會缺氧。梅雨季要少澆。' }).summary, /^根部泡水會缺氧。$/, 'never a table');
  assert.throws(() => said({ summary: '' }), 'no summary is made up for a reply without one');
  const researched = { ...REQUEST, cards: [REQUEST.cards[0], { ...REQUEST.cards[1], content: 'Its note.' }] };
  assert.throws(() => parse([full({ summary: '', preview: 'none' })], researched));
});

test('the reply: sentences that only look like it stay, and so does all that is written from a note', () => {
  const { withoutCardStatus } = load('core/steps/research-outline/card-status.ts');
  for (const text of ['這張卡沒有年費，海外手續費 1.5%。', '這種藥的長期安全性尚未研究。', '政府尚未確定補助範圍。', '目前沒有可靠的結論，各研究差異大。', '讀的人只看標題，上下文常被截掉。', '沒有摘要或關鍵字會降低曝光。', '一張信用卡沒有任何資料外洩紀錄。', '這張卡沒有任何資料外洩紀錄。', '這張卡沒有內容審查的限制。', '這篇論文摘要沒有結論，常被退稿。', '沒有子卡的正卡年費較低。', '各分支尚未完成測試前，不應合併到主線。', '決策樹容易過擬合，這個決策樹無法判斷未見過的類別。', '其他卡牌遊戲尚未完成本地化。', '尚未確定研究問題，就不要急著收資料。', '目前沒有內容審查，貼文會直接公開。', 'Each node without content is skipped by the crawler.', 'No content moderation exists so far.', 'The card has no annual fee, 1,000 points a year.', '| 此卡尚未研究 | 1 |'])
    assert.equal(withoutCardStatus(text), text);
  const researched = { ...REQUEST, cards: [REQUEST.cards[0], { ...REQUEST.cards[1], content: 'Its note.' }] };
  assert.match(parse([row({ summary: '這份筆記沒有記錄盆器大小。' })], researched).get('a').summary, /^這份筆記沒有記錄盆器大小。/);
});

test('the reply: what a parent card says about its empty child cards is removed', () => {
  const { withoutCardStatus } = load('core/steps/research-outline/card-status.ts');
  for (const text of ['另有兩張子卡尚未寫內容，這一塊仍不完整。', '部分子卡尚待補充，整體圖像仍不完整', '兩張子卡尚待補充或未研究', '目前澆水的分支仍有未完成的卡片', '另有兩張卡尚未填寫內容', '不確定之處：澆水的部分仍有兩張空白卡，施肥尚未出現在樹中。', '不確定的地方在於：澆水的分支有兩張子卡尚未補寫，整體仍不完整。',
    '目前這一層仍有「待補」與「未研究」兩張空卡，因此內容尚不完整。', '目前只有澆水與日照兩個面向有內容，所以其餘不確定。', '目前澆水的分支已有部分說明，其中兩張子卡尚未補寫。', '另有两张子卡尚未写内容，这一块仍不完整。',
    '具體的澆水量與各品種的差異，這張卡沒有提供，需另外查證。', '不過這張卡沒有提供各品種的澆水量，這些部分需另外查證。', 'Two child cards are still empty.'])
    assert.equal(withoutCardStatus(text), '', text);
  assert.equal(withoutCardStatus('日照不足會讓香草徒長，澆水的分支也還有空卡。'), '日照不足會讓香草徒長。');
  assert.equal(withoutCardStatus('迷迭香耐旱，每週澆水一次即可；確切水量這張卡沒有提供，需另外查證。'), '迷迭香耐旱，每週澆水一次即可。');
  for (const text of ['這張卡沒有提供海外保險。', '有兩張信用卡尚未開卡。', '手上還有兩張卡尚未打出。', '各品種的澆水量尚未量化。', '賀卡尚未寄出。', '目前只有兩個分支通過測試。', '未填寫的問卷不計入。', '悠遊卡掛失後，部分卡片尚未補發，期間無法搭車。', '有些卡片還沒填寫地址，寄出前要先檢查。', '信用卡附卡：子卡尚未補發前，正卡仍可使用。', '製作單字卡時，先準備五張空卡，再逐一填字。',
    'Git 的功能分支已有部分內容合併到主線，要先處理衝突。', '目前只有兩個分支有內容衝突，其餘可直接合併。', '海外刷卡手續費 1.5%，這張卡沒有說明優惠期限，申辦前應向銀行查證。', '學生證遺失，這張卡沒有提供線上掛失，要到櫃台查證身分。', 'Sub-cards are empty until the parent card is activated.'])
    assert.equal(withoutCardStatus(text), text);
});

test('the reply: a parent card that speaks of its empty child cards more than once keeps its summary', () => {
  for (const summary of ['目前只有澆水與日照兩個面向有內容，排水仍不確定。', '兩張子卡尚未補寫，但日照與澆水是香草存活的關鍵。', '其他分支尚未研究。']) {
    const text = parse([row({ summary,
      preview: '香草長得好不好，先看日照再看排水。根部泡水會缺氧。另有兩張子卡尚未寫內容。' })]).get('a');
    assert.match(text.summary, /^香草長得好不好，先看日照再看排水。/, summary);
    assert.equal(text.preview, '根部泡水會缺氧。');
    assert.doesNotMatch(text.summary, /子卡/);
  }
});

/** A card that is called researched, with one sentence and nothing else in its note, as an older version left them. */
const oneSentence = async (h, card, summary = 'Dry soil, no standing water.') => {
  await h.repo.updateNote(card.path, { summary, status: 'completed' });
  await h.app.vault.process(h.app.vault.getAbstractFileByPath(card.path), text => text.replace(/^(summary-ai-hash|summary-text-hash|preview-auto-hash|preview-initialized):.*\n/gm, '').replace(/> \[!info\]- Preview\n(?:>.*\n)+\n/, ''));
  await h.sync();
};

test('a card called researched whose note has no text is written like one that is not, each time it runs; undo brings it back', async () => {
  let round = 0;
  const h = await tree({ outline: async request => { const now = ++round; return new Map([...request.write].map(id => [id, { summary: `R${now} ${deep(id)}`, preview: `Preview ${now} of ${id}.` }])); } });
  const steps = [];
  h.view.session.history.pushSolo = step => steps.push(step);
  const [card] = h.kids;
  await oneSentence(h, card);
  await h.view.treeProof.levels.start('outline');
  assert.equal(h.calls.length, 1, 'in the call of the other cards');
  assert.equal(h.calls[0].findings, 'FOUND');
  const asked = h.calls[0].cards.find(item => item.id === card.id);
  assert.deepEqual([asked.summary, asked.content], ['Dry soil, no standing water.', undefined]);
  let note = await h.note(card);
  assert.deepEqual([note.summary, note.status, note.researchOutline], [`R1 ${deep(card.id)}`, 'completed', true]);
  assert.match(note.preview, /Preview 1 of/);
  assert.ok([...h.contents].some(([file, text]) => /note-versions/.test(file) && text.includes('Dry soil, no standing water.')));
  assert.ok(notices.at(-1).includes('3 cards: 3 updated.'), notices.at(-1));
  const file = async () => (await h.raw(card)).replace(/^updated:.*$/m, '').replace(/^summary:.*$/m, '');
  await forget(h, [card], '');
  const first = await file();
  await h.view.treeProof.levels.start('outline');
  assert.equal(h.calls.length, 2, 'its first preview is not taken for its note');
  assert.equal(h.calls[1].cards.find(item => item.id === card.id).summary, '');
  note = await h.note(card);
  assert.match(note.preview, /Preview 2 of/);
  await steps[1].undo();
  assert.equal(await file(), first);
});

test('a card called researched without text keeps a summary the user wrote; one that got text since is written from it', async () => {
  const h = await tree();
  await oneSentence(h, h.kids[0]);
  await typeSummary(h, h.kids[0], 'My own words');
  await oneSentence(h, h.kids[1]);
  await h.view.treeProof.levels.start('outline');
  assert.equal((await h.note(h.kids[0])).summary, 'My own words');
  // Without the mark (the user removed it) the preview of that run is still not its text.
  await h.repo.updateNote(h.kids[1].path, { researchOutline: false });
  await forget(h, [h.kids[1]], '');
  h.calls.length = 0;
  await h.view.treeProof.levels.start('outline');
  assert.ok(h.calls.length && h.calls.every(call => call.cards.every(item => item.content === undefined)));
  await h.repo.updateNote(h.kids[1].path, { detail: 'Rent rose 5% a year.' });
  await forget(h, [h.kids[1]], '');
  h.calls.length = 0;
  await h.view.treeProof.levels.start('outline');
  const content = () => h.calls.flatMap(call => call.cards).find(item => item.id === h.kids[1].id && item.content).content;
  assert.match(content(), /Rent rose 5%/);
  await h.repo.updateNote(h.kids[1].path, { detail: '', preview: 'My own view of rents.' });
  await forget(h, [h.kids[1]], '');
  h.calls.length = 0;
  await h.view.treeProof.levels.start('outline');
  assert.match(content(), /My own view of rents/);
  assert.equal((await h.note(h.kids[1])).preview, 'My own view of rents.');
});

test('a preview somebody wrote on such a card is its text: it is read and stays, also when nothing says who wrote it', async () => {
  const h = await tree();
  const raw = change => Promise.all(h.kids.map(async kid => { await h.app.vault.process(h.app.vault.getAbstractFileByPath(kid.path), change); }));
  for (const kid of h.kids) await h.repo.updateNote(kid.path, { summary: 'The AI said so.', status: 'completed', aiDetail: 'result' });
  // An old note: a preview of one paragraph, and no record of the writer.
  await raw(text => text.replace(/^preview-auto-hash:.*\n/m, '').replace(/(Preview\n)(?:>.*\n)+/, '$1> I measured pH 6 myself.\n'));
  await h.sync();
  assert.deepEqual([summaryOwner(await h.note(h.kids[0])), (await h.note(h.kids[0])).previewAutoHash], ['ai', '']);
  const read = () => h.calls.flatMap(call => call.cards).filter(item => item.content).map(item => item.content.trim());
  await h.view.treeProof.levels.start('outline');
  assert.deepEqual(read(), ['I measured pH 6 myself.', 'I measured pH 6 myself.']);
  for (const kid of h.kids) assert.equal((await h.note(kid)).preview, 'I measured pH 6 myself.');
});

test('a paragraph the user adds below the preview of a deep summary is the text of the card from then on', async () => {
  const h = await tree();
  await oneSentence(h, h.kids[0]);
  await h.view.treeProof.levels.start('outline');
  await h.app.vault.process(h.app.vault.getAbstractFileByPath(h.kids[0].path), text => text.replace(/(> Preview of .*\n)/, '$1>\n> I measured pH 6 myself.\n'));
  await forget(h, [h.kids[0]], '');
  h.calls.length = 0;
  await h.view.treeProof.levels.start('outline');
  assert.equal(h.calls.flatMap(call => call.cards).find(item => item.content).content.trim(), 'I measured pH 6 myself.');
  assert.match((await h.note(h.kids[0])).preview, /I measured pH 6 myself\./);
});

test('rewrite of a card called researched without text looks up and writes its preview too', async () => {
  const h = await tree();
  await oneSentence(h, h.kids[0]);
  await h.view.treeProof.levels.rewriteSummary(h.kids[0].id);
  assert.equal(h.lookups.length, 1);
  const note = await h.note(h.kids[0]);
  assert.deepEqual([note.summary, note.researchOutline], [deep(h.kids[0].id), true]);
  assert.match(note.preview, /Preview of/);
});

test('a card the reply has nothing to say about stays as it is and is counted with the reason; no call is added', async () => {
  const h = await tree({ outline: async request => new Map([...request.write].map(id => [id, id === h.kids[0].id ? { summary: '', preview: '' } : replyTo(request).get(id)])) });
  const before = await h.raw(h.kids[0]);
  await h.view.treeProof.levels.start('outline');
  assert.equal(h.calls.length, 1);
  assert.equal(await h.raw(h.kids[0]), before);
  assert.ok(notices.at(-1).includes('2 updated, 1 skipped.'), notices.at(-1));
  assert.ok(notices.at(-1).includes('title names no subject 1'), notices.at(-1));
});

test('a card that only holds a place ("待補", the default name) is not sent to the AI and the other cards do not hear of it', async () => {
  const h = await tree();
  const [first, second] = h.kids;
  await h.repo.updateNote(first.path, { title: '待補' });
  await h.repo.updateNote(second.path, { title: 'New topic 2', status: 'completed', detail: 'Rent rose 5% a year.' });
  await h.sync();
  const before = await h.raw(first);
  await h.view.treeProof.levels.start('outline');
  assert.ok(h.calls.length && h.calls.every(call => !call.write.includes(first.id) && !call.cards.some(card => card.id === first.id)));
  assert.ok(h.calls.some(call => call.cards.some(card => card.id === second.id)), 'one with text stays');
  assert.equal(await h.raw(first), before);
  assert.ok(notices.at(-1).includes('1 skipped.') && notices.at(-1).includes('title names no subject 1'), notices.at(-1));
  await typeSummary(h, first, 'Shop A asks 30k, shop B 35k. This card has not been researched.');
  h.calls.length = 0;
  await h.view.treeProof.levels.start('outline');
  assert.ok(h.calls.some(call => call.cards.some(card => card.id === first.id && card.summary.includes('30k'))), 'what the user knows about it is still told');
  const { namesNoSubject } = load('core/steps/research-outline/card-status.ts');
  for (const title of ['新議題', '新議題 3', '待補', '待补', '未研究的卡', '未命名主題', 'Untitled', 'TBD']) assert.ok(namesNoSubject(title), title);
  for (const title of ['待補貨流程', '未研究的領域有哪些', '舊版總覽', '其他', '空白卡片教學法', 'Todo apps']) assert.ok(!namesNoSubject(title), title);
});

test('the reply: the preview never repeats the summary and has no chart; a cover is English words only', () => {
  const text = parse([row({ preview: 'One holds. Margin is 60%.\n\n```mermaid\ngraph TD\n```\n\n| a | b |\n|---|---|', cover: 'coffee roaster' })]).get('a');
  assert.ok(!text.preview.includes('One holds') && !text.preview.includes('mermaid'));
  assert.match(text.preview, /Margin is 60%[\s\S]*\| a \| b \|/);
  assert.equal(text.cover, 'coffee roaster');
  assert.equal(parse([row({ cover: 'true：cat cafe, domestic cat' })]).get('a').cover, 'cat cafe');
  assert.equal(parse([row({ cover: '咖啡機' })]).get('a').cover, undefined);
  assert.equal(parse([row({ cover: 'coffee roaster' })], { ...REQUEST, covers: false }).get('a').cover, undefined);
});

test('a light research keeps the deep form of the summary and drops only charts it added', () => {
  const { parseAiResult } = load('core/steps/task/parse.ts', { obsidian });
  const old = '```mermaid\ngraph TD\na-->b\n```';
  const added = '```mermaid\ngraph TD\nc-->d\n```';
  const raw = JSON.stringify({ summary: 'Lead.\n\n- a\n- b\n- c', detail: `Text\n\n${old}\n\n${added}\n\nEnd`, suggestions: [] });
  const read = (deepSummary, before) => parseAiResult(raw, 'x', 'en', false, undefined, false, deepSummary, before);
  assert.equal(read('Was.\n\n- x\n- y\n- z', old).summary, 'Lead.\n\n- a\n- b\n- c');
  assert.equal(read(undefined, undefined).summary, 'Lead.');
  assert.ok(read('Was.\n\n- x\n- y\n- z', old).detail.includes('a-->b') && !read('Was.\n\n- x\n- y\n- z', old).detail.includes('c-->d'));
  assert.ok(read('Was.\n\n- x\n- y\n- z', undefined).detail.includes('c-->d'), 'a deep research keeps its charts');
});

const PARAGRAPH = '租金要看三件事：地點、坪數和租期。地點決定大部分的價差，同一條街的一樓和二樓可以差到一倍；坪數影響的是單價，越大的店面每坪越便宜。租期則決定你能不能把裝潢的錢賺回來，所以簽約前要先算回本時間。';
const ONE_LINE = '租金主要看地點。';

/** The AI's reply read as the product reads it: `summary(context)` is what the model wrote. */
const readAsProduct = summary => {
  const { createTaskStep } = load('core/steps/task/step.ts');
  const step = createTaskStep('task.run', {});
  return entry => step.parse(JSON.stringify({ summary: summary(entry), detail: `NEW-${entry.title}`, suggestions: [] }), { context: entry.context, language: 'zh-TW', providerLabel: 'x' });
};

test('a detailed summary is kept up to date by every later research, never replaced by one sentence; one undo brings the old text back', async () => {
  const runs = {
    card: h => h.view.treeProof.levels.card(h.kids[0].id),
    quick: h => h.view.treeProof.levels.start('preview'),
    full: RA
  };
  for (const [name, run] of Object.entries(runs)) {
    let reply = ONE_LINE;
    const h = await light({ ask: readAsProduct(() => reply), outline: request => new Map([...request.write].map(id => [id, { summary: PARAGRAPH, preview: 'P.' }])) });
    await h.view.treeProof.levels.start('outline');
    assert.equal((await h.note(h.kids[0])).summary, PARAGRAPH);
    await run(h);
    await ended(h);
    const note = await h.note(h.kids[0]);
    assert.match(note.detail, /NEW-Kid1/, name);
    assert.equal(note.summary, PARAGRAPH, `${name}: a reply of one sentence does not take its place`);
    assert.equal(summaryOwner(note), 'ai', name);
    // A second run, now that the card is researched: what the work contradicts is corrected, in the same form.
    reply = PARAGRAPH.replace('一倍', '兩倍');
    await h.view.treeProof.levels.card(h.kids[0].id);
    await ended(h);
    assert.equal((await h.note(h.kids[0])).summary, reply, name);
    await h.view.history.undoEntry.undo();
    assert.equal((await h.note(h.kids[0])).summary, PARAGRAPH, `${name}: undo`);
  }
});

test('the request for a card with a detailed summary shows it and asks for the same form; any other card gets the one-sentence rule', () => {
  const { taskPrompt } = load('core/steps/task/render.ts');
  const context = { title: 'Rent', summary: PARAGRAPH, rules: '', detail: '', task: 'x', ancestors: '', workingFindings: '', sourceContext: '', mode: 'task', researchMode: 'local', researchDepth: 'fast', visualMode: 'off', notePreview: true, planBrief: 'B' };
  const ask = extra => taskPrompt({ ...context, ...extra }, 'zh-TW');
  const { taskResponseShape } = load('core/steps/task/schemas.ts');
  const field = extra => taskResponseShape({ ...context, ...extra }, 'zh-TW').schema.properties.summary.description;
  assert.ok(!field({}).includes('一句') && field({ summary: ONE_LINE }).includes('一句'), 'the reply format asks for the same');
  for (const mode of ['task', 'synthesize']) {
    assert.ok(ask({ mode }).includes('不要縮成一句') && PARAGRAPH.split(/(?<=。)/).every((sentence, index) => ask({ mode }).includes(`${index + 1}. ${sentence}`)), mode);
    assert.ok(!ask({ mode, summary: ONE_LINE }).includes('不要縮成一句'), mode);
  }
  assert.ok(!ask({ notePreview: undefined }).includes('不要縮成一句'), 'a picture book chapter keeps its own rules');
});

test('the points of an older detailed summary stay when the reply lost them; a paragraph does not grow with every run', () => {
  const { parseAiResult } = load('core/steps/task/parse.ts');
  const read = (summary, now) => parseAiResult(JSON.stringify({ summary, detail: 'D', suggestions: [] }), 'x', 'zh-TW', false, undefined, false, now).summary;
  const points = 'Was.\n\n- x\n- y\n- z';
  assert.equal(read('One sentence.', points), points);
  const sentence = '租金主要看地點，同一條街的一樓和二樓可以差到一倍，坪數越大每坪越便宜，簽約前要先算好多久回本，再決定租期要簽幾年。';
  assert.ok(sentence.length > PARAGRAPH.length / 2 && sentence.length <= 80);
  assert.equal(read(sentence, PARAGRAPH), PARAGRAPH, 'one long sentence is no update of a paragraph either');
  assert.ok(read(PARAGRAPH.repeat(4), PARAGRAPH).length <= PARAGRAPH.length * 1.2);
  assert.equal(read(PARAGRAPH.replace('。', '。\n\n'), PARAGRAPH), PARAGRAPH.replace('。', '。 '));
});

test('a card researched by itself (card menu, topic chat, new card) also looks up first, on the web look-up model', async () => {
  const run = async (h, extra = {}) => {
    const handle = await runCard(h.view, h.kids[0], { request: { task: 'find the rent', researchMode: 'research', researchDepth: 'normal', visualMode: 'off', planBrief: 'POINTS', ...extra } });
    await handle.finished;
    await settled();
  };
  const h = await light();
  await h.repo.updateNote(h.kids[0].path, { detail: 'OLD-BODY' });
  await h.sync();
  await run(h);
  assert.deepEqual(h.looks.map(entry => [entry.title, entry.model]), [['Kid1', 'claude:sonnet']]);
  assert.match(h.looks[0].request.scope, /find the rent/);
  assert.match(h.looks[0].request.scope, /POINTS/);
  assert.match(h.looks[0].request.scope, /OLD-BODY/, 'the look-up reads the note it is about');
  assert.deepEqual(h.asks.map(entry => [entry.model, entry.lookup?.text]), [['claude:opus', 'FACTS-Kid1']]);
  // Web off, as the setting or as a local run: one call, nothing looked up.
  for (const off of [local => { local.host.settings.webResearch = false; return {}; }, () => ({ researchMode: 'local' })]) {
    const local = await light();
    await run(local, off(local));
    assert.equal(local.looks.length, 0);
    assert.equal(local.asks.length, 1);
  }
});

// ---- what the user is told when a run ends or has nothing to do, and whose summary it may replace ----
const RA = h => h.view.researchAll.startResearchAll(undefined, true);
test('the arrow menu and the narrow ⋯ list the same entries in the same order: 詳細摘要, 快速研究, 完整研究, then the others', async () => {
  const h = await tree();
  const arrow = [];
  h.view.uiParts.newMenu = () => ({
    addItem: build => {
      const item = { setTitle: title => (item.title = title, item), setIcon: () => item, onClick: () => item, setChecked: () => item, setDisabled: () => item };
      build(item);
      arrow.push(item.title);
    },
    addSeparator: () => {},
    showAtMouseEvent: () => {}
  });
  h.view.treeProofMenu.openTreeProofMenu({}, dom.element('button'));
  const header = { querySelector: selector => (selector.includes('vam-research-all') ? {} : null) };
  const narrow = h.view.headerLayout.narrowHeaderItems(header, undefined).map(item => item.title);
  const from = narrow.indexOf('Research all') + 1;
  assert.deepEqual(arrow.slice(0, 3), ['Detailed summary', 'Quick research', 'Full research']);
  assert.deepEqual([...narrow.slice(from, from + arrow.length)], arrow);
});

const make = (h, node, over = {}) => h.repo.updateNote(node.path, { summary: 'AI words.', detail: 'Its note.', status: 'completed', aiDetail: 'result', ...over });
/** The summary as a person types it straight into a new note's file. */
const typeInFile = async (h, node, text) => {
  h.contents.set(node.path, h.contents.get(node.path).replaceAll(placeholder('en'), text));
  await h.sync();
};

test('the light research writes what is left; a locked card is listed, a researched one is not', async () => {
  const h = await tree({ children: 5 });
  await make(h, h.kids[0]);
  await make(h, h.kids[1]);
  await h.repo.writeAiLocked(h.kids[2].path, true);
  await h.sync();
  const left = watchDone(h.view);
  await h.view.treeProof.levels.start('preview');
  await settled();
  assert.deepEqual(left().done, ['Kid4', 'Kid5', 'Root']);
  assert.deepEqual(left().left, ['locked:Kid3']);
});

test('undoing the one step of a run over the whole map takes its cards out of the "just finished" count, redo brings them back', async () => {
  for (const run of [h => h.view.treeProof.levels.start('preview'), RA]) {
    const h = await light();
    const left = watchDone(h.view);
    await run(h);
    await ended(h);
    const { done } = left();
    assert.equal(done.length, 3, String(run));
    await h.view.historyTravel.travel(false);
    assert.equal(h.view.history.canUndo, false, 'one step');
    assert.deepEqual(left().done, []);
    await h.view.historyTravel.travel(true);
    assert.deepEqual(left().done, done);
  }
});

test('the light level with nothing left says why and what to choose', async () => {
  const h = await tree();
  for (const node of [h.root, ...h.kids]) await make(h, node);
  await h.sync();
  await h.view.treeProof.levels.start('preview');
  assert.equal(h.asks.length, 0);
  assert.match(notices.at(-1), /^All 3 cards already have content.*“Detailed summary”.*“Research all” and choose “All”/);
});

test('the deep research lists the locked card; a second one says why nothing starts', async () => {
  const h = await tree({ children: 4 });
  await make(h, h.kids[0]);
  await h.repo.writeAiLocked(h.kids[1].path, true);
  await h.sync();
  const left = watchDone(h.view);
  await RA(h);
  await ended(h);
  assert.deepEqual(left().done, ['Kid3', 'Kid4', 'Root']);
  assert.deepEqual(left().left, ['locked:Kid2']);
  await h.repo.writeAiLocked(h.kids[1].path, false);
  await make(h, h.kids[1]);
  await h.sync();
  const asked = h.asks.length;
  assert.equal(await RA(h), true);
  assert.equal(h.asks.length, asked);
  assert.match(notices.at(-1), /^All 5 cards already have content.*select a card and press "AI", then "Full research".*“Research all” and choose “All”/);
});

test('a question tree that is all researched says so too, before anything is asked', async () => {
  const h = await tree({ knowledge: false });
  for (const node of [h.root, ...h.kids]) await make(h, node);
  await h.sync();
  assert.equal(await RA(h), true);
  assert.equal(h.asks.length, 0);
  assert.match(notices.at(-1), /^All 3 cards already have content/);
});

test('a map without a tree says that there is no tree', async () => {
  const h = await tree({ children: 0 });
  for (const run of [RA(h), h.view.treeProof.levels.start('preview'), h.view.treeProof.levels.start('outline')]) {
    await run;
    assert.match(notices.at(-1), /^No tree to research/);
  }
});

test('a summary typed into the file of a card nobody researched stays at every level and comes back unchanged', async () => {
  const own = 'My rosemary rotted last year; noting it here.';
  const h = await tree();
  await typeInFile(h, h.kids[0], own);
  assert.equal(summaryOwner(await h.note(h.kids[0])), 'user');
  await h.view.treeProof.levels.start('outline');
  assert.equal((await h.note(h.kids[0])).summary, own);
  assert.match(notices.at(-1), /2 updated, 1 of your own kept/);
  await h.view.treeProof.levels.card(h.kids[0].id);
  await settled();
  assert.equal((await h.note(h.kids[0])).summary, own);
  await RA(h);
  await ended(h);
  assert.equal((await h.note(h.kids[0])).summary, own);
});

test('summaries of an unknown writer: backed up and replaced; the deep summary says so at its end, a research lists the card with its old text one press away', async () => {
  for (const run of [h => h.view.treeProof.levels.start('outline'), h => h.view.treeProof.levels.start('preview'), h => h.view.treeProof.levels.card(h.kids[0].id), RA]) {
    const h = await tree();
    await h.repo.updateNote(h.kids[0].path, { summary: 'Imported long ago.' });
    await h.sync();
    assert.equal(summaryOwner(await h.note(h.kids[0])), 'unknown');
    const left = watchDone(h.view), outline = String(run).includes('outline');
    await run(h);
    await ended(h);
    if (outline) assert.match(notices.at(-1), / 1 summary\(ies\) of unknown origin were updated\. To get the old text back/);
    else {
      assert.deepEqual(left().left, ['unsure:Kid1'], String(run));
      assert.ok(h.contents.get(left().items[0].backup)?.includes('Imported long ago.'), `${run}: ${left().items[0].backup}`);
    }
    assert.ok([...h.contents].some(([file, text]) => /note-versions/.test(file) && text.includes('Imported long ago.')), String(run));
    assert.notEqual((await h.note(h.kids[0])).summary, 'Imported long ago.');
  }
});

test('the same for the single-card light research and the deep research when no other level ran first', async () => {
  const own = 'My rosemary rotted last year; noting it here.';
  for (const run of [h => h.view.treeProof.levels.card(h.kids[0].id), h => h.view.treeProof.levels.start('preview'), RA]) {
    const h = await tree();
    await typeInFile(h, h.kids[0], own);
    await run(h);
    await ended(h);
    const note = await h.note(h.kids[0]);
    assert.equal(note.status, 'completed', String(run));
    assert.equal(note.summary, own, String(run));
    assert.equal(summaryOwner(note), 'user', String(run));
  }
});

test('undoing a summary the chat wrote leaves no trace of the AI\'s text on an older note', async () => {
  const h = await tree();
  await h.repo.updateNote(h.kids[0].path, { summary: 'Old 3 words.' });
  await h.sync();
  const marks = () => [...h.contents.get(h.kids[0].path).matchAll(/^summary-\S+:.*$/gm)].map(match => match[0]);
  const before = marks();
  await h.view.mapWrite.noteChange(h.kids[0], { summary: 'New 7 words.', aiDetail: 'result' });
  assert.equal(summaryOwner(await h.note(h.kids[0])), 'ai');
  await h.view.history.undoEntry.undo();
  assert.equal((await h.note(h.kids[0])).summary, 'Old 3 words.');
  assert.deepEqual(marks(), before);
  assert.equal(summaryOwner(await h.note(h.kids[0])), 'unknown');
});

/** A tree with one researched card: the deep summary makes two calls, one for it and one for the cards nobody researched. */
async function twoCalls(outline) {
  const h = await tree({ outline: (request, signal) => outline(request, h, signal) });
  await make(h, h.kids[0]);
  await h.sync();
  return h;
}

test('a card its own call leaves out is written from the other call that answered for it; no call is added, and one undo takes all back', async () => {
  for (const order of ['the other call first', 'its own call first']) {
    let open; const gate = new Promise(resolve => { open = resolve; });
    const h = await twoCalls(async (request, at) => {
      const own = request.write.includes(at.root.id);
      const reply = replyTo(request);
      if (own === (order === 'the other call first')) await gate; else setTimeout(open, 5);
      if (own) reply.delete(at.root.id);
      else reply.set(at.root.id, { summary: 'From the other call.\n\n- a\n- b\n- c', preview: 'P.' });
      return reply;
    });
    const before = await Promise.all([h.root, ...h.kids].map(h.raw));
    await h.view.treeProof.levels.start('outline');
    assert.equal(h.calls.length, 2, order);
    assert.ok((await h.note(h.root)).summary.startsWith('From the other call.'), order);
    assert.ok(notices.at(-1).includes('3 updated.'), notices.at(-1));
    await h.view.historyTravel.travel(false);
    assert.deepEqual((await Promise.all([h.root, ...h.kids].map(h.note))).map(note => note.summary.includes('From the other')), [false, false, false]);
    assert.equal(before.length, 3);
  }
});

test('an answer for a researched card from a call that did not read its note is never used; the old summary stays and the message names the card', async () => {
  const h = await twoCalls(async (request, at) => {
    const reply = replyTo(request);
    if (request.write.includes(at.kids[0].id)) { reply.delete(at.kids[0].id); return reply; }
    return reply.set(at.kids[0].id, { summary: 'Made up.\n\n- a\n- b\n- c', preview: '' });
  });
  const before = await h.raw(h.kids[0]);
  await h.view.treeProof.levels.start('outline');
  assert.equal(await h.raw(h.kids[0]), before);
  assert.ok(notices.at(-1).includes('1 failed. Failed: Kid1.'), notices.at(-1));
});

test('a card the user locked or wrote meanwhile is not filled in from the other call', async () => {
  const h = await twoCalls(async (request, at) => {
    const reply = replyTo(request);
    if (request.write.includes(at.root.id)) { reply.delete(at.root.id); await at.repo.updateNote(at.root.path, { summary: 'Typed while it ran.' }); return reply; }
    return reply.set(at.root.id, { summary: 'From the other call.\n\n- a\n- b\n- c', preview: 'P.' });
  });
  await h.view.treeProof.levels.start('outline');
  assert.equal((await h.note(h.root)).summary, 'Typed while it ran.');
});

test('a deep summary whose call failed names the first three cards and how many failed', async () => {
  const h = await tree({ children: 5, outline: async () => { throw new Error('no reply'); } });
  await h.view.treeProof.levels.start('outline');
  assert.ok(notices.at(-1).includes('6 failed. Failed: Root, Kid1, Kid2 and others, 6 cards in all.'), notices.at(-1));
});

test('the light and the deep research list the card that failed, with why', async () => {
  for (const start of [h => h.view.treeProof.levels.start('preview'), h => h.view.treeProof.levels.card(h.kids[1].id), async h => { await RA(h); await ended(h); }]) {
    const h = await tree();
    const research = h.view.researchRun.researchCard.bind(h.view.researchRun);
    h.view.researchRun.researchCard = (child, ...rest) => child.id === h.kids[1].id ? Promise.reject(new Error('no reply')) : research(child, ...rest);
    const left = watchDone(h.view);
    await start(h);
    await settled();
    assert.deepEqual(left().left, ['failed:Kid2']);
    assert.match(left().items[0].why ?? '', /no reply/);
  }
});

test('a research report tells no process: no media settings, searches, proofread or picture search, only what the user may act on', async () => {
  const h = await tree();
  await h.view.treeProof.levels.start('preview');
  await settled();
  assert.ok(!/looks for neither/.test(notices.at(-1)), notices.at(-1));
  assert.ok(!/Find videos/.test(notices.at(-1)), notices.at(-1));
  const { researchWebText } = load('experiences/visual-map/chat-research-run.ts', { obsidian });
  const proof = [{ fixed: 0, unverified: 0, unreadable: 0, unchanged: 0, noSources: false, skipped: { phase: 'fix', reason: 'refused' } }];
  assert.equal(researchWebText({ searches: 3, opened: 4, proof, image: [{ added: true }, { added: true }] }), '');
  assert.match(researchWebText({ searches: 0, unsure: 1 }), /[.。]$/);
});

test('one topic researched alone (an outline of one title) runs, is counted as its own batch, and can run again', async () => {
  const h = await tree();
  for (let run = 1; run <= 2; run++) {
    await h.view.researchRun.startShallowResearch(h.kids[0], [h.kids[0]], { ...h.view.runAvailability.modeOptions(), referenceGroups: [] });
    await settled();
    assert.equal(h.asks.length, run);
    assert.equal(h.asks.at(-1).title, 'Kid1');
    assert.equal(h.host.quickExpandPending.size, 0);
  }
  assert.match((await h.note(h.kids[0])).detail, /NEW-Kid1/);
});

test('a call that failed but whose card another call answered for shows no error, and a first answer is kept', async () => {
  const h = await twoCalls(async (request, at) => {
    if (request.write.includes(at.root.id)) { await new Promise(resolve => { setTimeout(resolve, 5); }); throw new Error('timed out'); }
    const reply = replyTo(request);
    for (const card of [at.root, at.kids[1]]) reply.set(card.id, { summary: 'From the other call.\n\n- a\n- b\n- c', preview: 'P.' });
    return reply;
  });
  const shown = notices.length;
  await h.view.treeProof.levels.start('outline');
  assert.ok(notices.at(-1).includes('3 updated.'), notices.at(-1));
  assert.ok(!notices.slice(shown).some(text => /timed out/.test(text)), notices.slice(shown).join(' | '));
});

test('a deep research lists the cards of a failed plan', async () => {
  const q = await tree({ knowledge: false });
  const left = watchDone(q.view);
  q.view.planBlocks.twoBlocksStop = async () => true;
  await RA(q);
  await ended(q);
  assert.deepEqual(left().left, ['failed:Kid1', 'failed:Kid2', 'failed:Root']);
});

test('the message of a stopped run says what is saved and what was not written', () => {
  const { runReport } = load('experiences/visual-map/research-report.ts');
  const say = input => runReport({ name: 'Run', total: 5, done: 2, failed: 0, reasons: [], stopped: true, ...input });
  assert.equal(say({}), 'Run stopped, 5 cards: 2 updated, 3 skipped. Saved: 2 finished. Not reached: 3; their content is unchanged.');
  assert.match(say({ reasons: ['locked'] }), /AI[ -]locked 1.*Not reached: 2;/i, 'a card left for another reason keeps that reason');
  assert.doesNotMatch(say({ reasons: ['locked', 'left', 'left'] }), /left 2|reached 2/i, 'the ones not reached are counted once');
  assert.doesNotMatch(say({ done: 0 }), /Saved:/);
  assert.doesNotMatch(say({ stopped: false }), /Saved:|Not reached: /);
  assert.equal(say({ kept: 1 }), 'Run stopped, 5 cards: 2 updated, 1 of your own kept, 2 skipped. Saved: 3 finished. Not reached: 2; their content is unchanged.', 'the kept ones are counted in the same sentence, as 詳細摘要 does');
});

test('every run over whole trees ends with one form of message: 更新、（保留手寫、）略過、失敗', () => {
  const { translate } = load('i18n.ts');
  const { runReport } = load('experiences/visual-map/research-report.ts');
  const parts = [['updated', 1], ['kept', 2], ['skipped', 3], ['failed', 4]].map(([part, count]) => translate('zh-TW', `ui.run_count_${part}_0`, count)).join('、');
  assert.equal(translate('zh-TW', 'ui.run_finished_0_1_2', '名', 10, parts), '名結束，共 10 張：更新 1、保留手寫 2、略過 3、失敗 4。');
  assert.equal(translate('zh-TW', 'ui.run_stopped_0_1_2', '名', 10, parts), '名已停止，共 10 張：更新 1、保留手寫 2、略過 3、失敗 4。');
  const say = input => runReport({ name: 'Run', stopped: false, total: 3, done: 3, failed: 0, reasons: [], ...input });
  assert.equal(say({}), 'Run finished, 3 cards: 3 updated.', 'no row of zeros');
  assert.equal(say({ done: 0, failed: 3, failedTitles: ['A', 'B', 'C'] }), 'Run finished, 3 cards: 3 failed. Failed: A, B, C. To try again, select these cards and research them.');
  assert.equal(say({ done: 1, reasons: ['researched', 'filled'] }), 'Run finished, 3 cards: 1 updated, 2 skipped. Skipped: already researched 1, have content but no web source 1. To look them up on the web, select a card and press "AI", then "Full research".', 'a card no web page stands behind is not called researched');
  assert.doesNotMatch(say({ done: 2, reasons: ['researched'] }), /Legend/);
  assert.match(say({ done: 2, failed: 1, failedTitles: ['A'], again: 'Run “X” again to do only what is left.' }), /Failed: A\. Run “X” again to do only what is left\./);
  assert.equal(say({ total: 0, done: 0 }), 'Run finished, 0 cards: 0 updated.');
  assert.equal(runReport({ name: 'Quick research', stopped: false, total: 4, done: 1, kept: 2, failed: 0, reasons: ['locked'] }), 'Quick research finished, 4 cards: 1 updated, 2 of your own kept, 1 skipped. Skipped: AI locked 1.');
});

test('a deep summary shorter than 60 characters is still one: it carries the mark, and the next run does not show it to the AI', async () => {
  const short = id => `短的深摘要${id}。`;
  const h = await tree({ outline: request => new Map([...request.write].map(id => [id, { summary: short(id), preview: `Preview of ${id}.` }])) });
  await h.view.treeProof.levels.start('outline');
  assert.equal((await h.note(h.kids[0])).summary, short(h.kids[0].id));
  await h.view.treeProof.levels.start('outline');
  assert.deepEqual(h.calls.at(-1).cards.map(card => card.summary).join(''), '');
  assert.equal((await h.note(h.kids[0])).researchOutline, true);
});

test('詳細摘要字數上限: on the settings page, not in the menus; the menus end with 研究設定…, which opens it; the number goes to every call', async () => {
  const h = await tree();
  await h.view.treeProof.levels.start('outline');
  assert.equal(h.calls[0].summaryMax, 200);
  const arrow = [];
  h.view.uiParts.newMenu = () => ({
    addItem: build => {
      const item = { setTitle: title => (item.title = title, item), setIcon: () => item, onClick: run => (item.run = run, item), setChecked: () => { item.checked = true; return item; }, setDisabled: () => item };
      build(item);
      arrow.push(item);
    },
    addSeparator: () => {},
    showAtMouseEvent: () => {}
  });
  h.view.treeProofMenu.openTreeProofMenu({}, dom.element('button'));
  assert.ok(!arrow.some(item => item.checked), 'no switch in the menu');
  assert.ok(!arrow.some(item => /limit/i.test(item.title)));
  assert.equal(arrow.at(-1).title, 'Research settings…');
  let opened = 0;
  h.view.plugin.openSettingsTab = () => { opened++; };
  arrow.at(-1).run();
  assert.equal(opened, 1);
  const header = { querySelector: selector => (selector.includes('vam-research-all') ? {} : null) };
  assert.equal(h.view.headerLayout.narrowHeaderItems(header, undefined).filter(item => item.title === 'Research settings…').length, 1);
  const { summaryMaxFrom } = load('ui/research-setting.ts', { obsidian });
  assert.deepEqual([summaryMaxFrom('120'), summaryMaxFrom(' 250 '), summaryMaxFrom('12a'), summaryMaxFrom('49'), summaryMaxFrom('251')], [120, 250, undefined, undefined, undefined]);
  h.view.plugin.settings.deepSummaryMax = 120;
  await h.view.treeProof.levels.rewriteSummary(h.kids[0].id);
  assert.equal(h.calls.at(-1).summaryMax, 120);
});

test('a full research says nothing as it starts and nothing as it ends: the header and the cards show it', async () => {
  const h = await tree();
  const left = watchDone(h.view);
  const from = notices.length;
  await RA(h);
  await ended(h);
  assert.deepEqual(notices.slice(from), []);
  assert.deepEqual(left(), { done: ['Kid1', 'Kid2', 'Root'], left: [], items: [] });
});

/** A tree whose calls wait until the test answers them; a stop rejects the ones still out. */
async function gated(children) {
  const gates = [];
  const h = await tree({ children, outline: (request, signal) => new Promise((resolve, reject) => {
    gates.push({ request, resolve: () => resolve(replyTo(request)), reject });
    signal.addEventListener('abort', () => reject(new Error('aborted')));
  }) });
  return { h, gates, levels: h.view.treeProof.levels, all: [h.root, ...h.kids].map(node => node.id) };
}

test('the deep summary goes a few cards at a time: the rest wait, each written card shows at once, one undo takes all back', async () => {
  const { h, gates, levels, all } = await gated(23);
  const steps = [];
  h.view.session.history.pushSolo = step => steps.push(step);
  const seen = [];
  const render = h.view.render.bind(h.view);
  h.view.render = (...args) => {
    const now = levels.outlineProgress();
    if (now) seen.push([now.done, all.filter(id => levels.isWriting(id)).length]);
    return render(...args);
  };
  const run = levels.start('outline');
  await until(() => gates.length === 5, 'five calls run');
  await settled();
  assert.equal(gates.length, 5, 'no sixth call');
  assert.ok(gates.every(gate => gate.request.write.length === 4));
  assert.equal(all.filter(id => levels.isWriting(id)).length, 20);
  assert.equal(all.filter(id => levels.isQueued(id)).length, 4);
  assert.equal(JSON.stringify(levels.outlineProgress()), JSON.stringify({ done: 0, total: 24, looking: false }));
  assert.ok(notices.some(line => line.includes('rewriting all 24 cards')));
  const first = [...gates[0].request.write];
  seen.length = 0;
  gates[0].resolve();
  await until(() => gates.length === 6, 'the next group starts');
  const counts = JSON.stringify(seen);
  for (const card of [[1, 19], [2, 18], [3, 17], [4, 16]]) assert.ok(counts.includes(JSON.stringify(card)), counts);
  for (const id of first) {
    assert.equal(h.view.notes.get(id).summary, deep(id), 'shown before the run ends');
    assert.equal(levels.isWriting(id), false);
    assert.equal(levels.holdsStep(id), true, 'its undo step is still to come');
  }
  // A failed group is its own: the others go on, and it is not asked again.
  const failed = [...gates[1].request.write];
  gates[1].reject(new Error('boom'));
  await settled();
  assert.ok(failed.every(id => !levels.isWriting(id)));
  for (const gate of gates.slice(2)) gate.resolve();
  await run;
  await settled();
  assert.equal(gates.length, 6);
  assert.equal(levels.outlineProgress(), null);
  assert.equal(all.filter(id => levels.isWriting(id) || levels.isQueued(id) || levels.holdsStep(id)).length, 0);
  assert.ok(notices.at(-1).includes('24 cards: 20 updated'), notices.at(-1));
  assert.equal(steps.length, 1);
  await steps[0].undo();
  await h.sync();
  for (const id of first) assert.notEqual(h.view.notes.get(id).summary, deep(id));
});

test('after a failed call the next deep summary writes only the failed cards, then none', async () => {
  let n = 0;
  const h = await tree({ children: 7, outline: async request => { if (++n === 2) throw new Error('boom'); return replyTo(request); } });
  await h.view.treeProof.levels.start('outline');
  const failed = [...h.calls[1].write];
  h.calls.length = 0;
  await h.view.treeProof.levels.start('outline');
  assert.ok(notices.some(line => line.includes('only the 4 cards without one')));
  assert.deepEqual(h.calls.flatMap(call => [...call.write]), failed);
  h.calls.length = 0;
  await h.view.treeProof.levels.start('outline');
  assert.equal(h.calls.flatMap(call => [...call.write]).length, 0, 'everything was written: nothing again');
  assert.ok(notices.at(-1).includes('already have a detailed summary'), notices.at(-1));
});

test('after a stop the next deep summary writes only the cards left; a finished one writes none', async () => {
  const { h, gates, levels, all } = await gated(23);
  const steps = [];
  h.view.session.history.pushSolo = step => steps.push(step);
  /** One press, stopped after its first call is answered; returns the cards that call wrote. */
  const stopped = async () => {
    const from = gates.length;
    const run = levels.start('outline');
    await until(() => gates.length === from + 5, 'five calls run');
    const written = [...gates[from].request.write];
    gates[from].resolve();
    await until(() => gates.length === from + 6, 'the next group starts');
    h.view.researchAll.stopResearchAll();
    await run;
    await settled();
    assert.equal(all.filter(id => levels.isWriting(id) || levels.isQueued(id)).length, 0);
    return written;
  };
  /** One press to the end; returns the cards it wrote. */
  const finish = async () => {
    const from = gates.length;
    let ended = false;
    const run = levels.start('outline').then(() => (ended = true));
    let answered = from;
    while (!ended) {
      await settled();
      if (answered < gates.length) gates[answered++].resolve();
    }
    await run;
    return gates.slice(from).flatMap(gate => [...gate.request.write]);
  };
  const first = await stopped();
  assert.ok(notices.at(-1).includes('24 cards: 4 updated'), notices.at(-1));
  const second = await finish();
  assert.ok(notices.some(line => line.includes('only the 20 cards without one')));
  assert.deepEqual([...second].sort(), all.filter(id => !first.includes(id)).sort());
  assert.ok(notices.at(-1).includes('20 cards: 20 updated'), notices.at(-1));
  assert.equal((await finish()).length, 0, 'a finished run: nothing is written again');
  assert.ok(notices.at(-1).includes('All 24 cards already have a detailed summary'), notices.at(-1));
});

test('a stop while a card is being written is reported as not written yet, not as changed meanwhile', async () => {
  const h = await tree({ children: 7 });
  const write = h.host.topicRuns.writeOutline.bind(h.host.topicRuns);
  h.host.topicRuns.writeOutline = input => {
    h.view.researchAll.stopResearchAll();
    return write(input);
  };
  await h.view.treeProof.levels.start('outline');
  assert.ok(notices.at(-1).includes('Not reached: 8'), notices.at(-1));
  assert.ok(!/\bchanged/i.test(notices.at(-1)), notices.at(-1));
});

test('the deep summary writes the root and the first level before the cards further down, then branch after branch', async () => {
  const h = await tree({ children: 6 });
  const map = h.view.map;
  const [a, b] = h.kids;
  // The last four cards go under the first two.
  h.kids.slice(2).forEach((kid, at) => (map.nodes.find(node => node.id === kid.id).parentId = at < 2 ? a.id : b.id));
  await h.view.treeProof.levels.start('outline');
  assert.deepEqual(h.calls.flatMap(call => [...call.write]), [h.root.id, a.id, b.id, h.kids[2].id, h.kids[3].id, h.kids[4].id, h.kids[5].id]);
});

test('a whole tree that is already a detailed summary writes only the cards added since, and says so when nothing is left', async () => {
  const h = await tree({ children: 2 });
  await h.view.treeProof.levels.start('outline');
  assert.deepEqual(h.calls.flatMap(call => [...call.write]).sort(), [h.root.id, ...h.kids.map(kid => kid.id)].sort());
  // A new card (as 展開 adds) has only a quick summary: it is the only card asked for, the others are context.
  await forget(h, [h.kids[1]], '');
  h.calls.length = 0;
  const before = await Promise.all([h.root, h.kids[0]].map(h.raw));
  await h.view.treeProof.levels.start('outline');
  assert.deepEqual(h.calls.flatMap(call => [...call.write]), [h.kids[1].id]);
  assert.ok(h.calls.every(call => call.cards.length === 3), 'the whole tree is still read');
  assert.ok(notices.some(line => line.includes('only the 1 cards without one; the 2 that have one stay')), notices.join('|'));
  assert.deepEqual(await Promise.all([h.root, h.kids[0]].map(h.raw)), before, 'the others are not touched');
  // Everything has one: a clear notice, no call, no AI-use prompt.
  h.calls.length = 0;
  await h.view.treeProof.levels.start('outline');
  assert.equal(h.calls.length, 0);
  assert.ok(notices.at(-1).includes('All 3 cards already have a detailed summary'), notices.at(-1));
  assert.ok(notices.at(-1).includes('Rewrite summary with AI'), 'it says how to write one again');
});
