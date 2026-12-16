// 全部研究's three levels: the outline (one call a tree), the preview (one brief a card) and the full notes, offered by the arrow menu.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const dom = require('./support-dom.cjs');
const { load, obsidian } = require('./support.cjs');
const { fast, raHarness, poll: until, settled, notices } = require('./support-research-plan.cjs');

const ended = async h => { await until(() => !h.view.researchBar.researchAllRunning(), 'the run ends'); await settled(); };
const titles = h => h.asks.map(entry => entry.title).sort();

/** Root with two Kids; `outline(request, signal)` is the AI's reply to the outline call. The view's notes follow the files. */
async function tree({ outline, ...rest } = {}) {
  const h = await fast({ make: raHarness, knowledge: true, children: 2, ...rest });
  h.calls = [];
  h.host.topicRuns.outline = async (request, signal) => {
    h.calls.push(request);
    return outline ? outline(request, signal) : { summaries: new Map(request.write.map(id => [id, `OUT-${id}`])), overall: request.write.includes(h.root.id) ? 'The whole conclusion.' : '' };
  };
  h.sync = async () => { for (const node of h.view.map.nodes) h.view.notes.set(node.id, await h.repo.readNote(node.path, h.view.map)); };
  h.view.mapWrite.hydrate = h.sync;
  await h.sync();
  return h;
}

test('the outline: one call for the tree writes one sentence a card and the conclusion in the root, marked and still unresearched', async () => {
  const h = await tree();
  await h.view.treeProof.levels.start('outline');
  assert.equal(h.calls.length, 1);
  assert.equal(h.asks.length, 0, 'no card is researched');
  for (const node of [h.root, ...h.kids]) {
    const note = await h.note(node);
    assert.equal(note.summary, `OUT-${node.id}`);
    assert.equal(note.researchOutline, true);
    assert.equal(note.status, 'idea');
  }
  assert.match((await h.note(h.root)).preview, /The whole conclusion/);
  assert.ok(notices.at(-1).includes('3 done, 0 skipped, 0 failed'));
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

test('the outline leaves researched, locked and outlined cards alone; they are only context', async () => {
  const h = await tree();
  await h.repo.updateNote(h.kids[0].path, { summary: 'MINE', detail: 'Full note', status: 'completed' });
  await h.repo.writeAiLocked(h.kids[1].path, true);
  await h.sync();
  await h.view.treeProof.levels.start('outline');
  assert.deepEqual([...h.calls[0].write], [h.root.id]);
  assert.equal(h.calls[0].cards.length, 3);
  assert.equal((await h.note(h.kids[0])).summary, 'MINE');
  await h.repo.writeAiLocked(h.kids[1].path, false);
  await h.sync();
  await h.view.treeProof.levels.start('outline');
  assert.deepEqual([...h.calls[1].write], [h.kids[1].id], 'only the card that has no outline yet');
  await h.view.treeProof.levels.start('outline');
  assert.equal(h.calls.length, 2, 'nothing left: no call');
});

test("a card changed while the outline is written is not overwritten; the user's own sentence is replaced only with a backup", async () => {
  let h;
  h = await tree({ outline: async request => {
    await h.repo.updateNote(h.kids[0].path, { summary: 'TYPED MEANWHILE' });
    return { summaries: new Map(request.write.map(id => [id, `OUT-${id}`])), overall: '' };
  } });
  await h.repo.updateNote(h.kids[1].path, { summary: 'Rent under 30k' });
  await h.sync();
  await h.view.treeProof.levels.start('outline');
  assert.equal(h.calls[0].cards.find(card => card.id === h.kids[1].id).summary, 'Rent under 30k', 'the call reads it');
  assert.equal((await h.note(h.kids[0])).summary, 'TYPED MEANWHILE');
  assert.equal((await h.note(h.kids[1])).summary, `OUT-${h.kids[1].id}`);
  assert.ok([...h.contents].some(([file, text]) => /Backup/i.test(file) && text.includes('Rent under 30k')));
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
});

test('the web switch off reaches both levels', async () => {
  const h = await tree();
  h.host.settings.webResearch = false;
  await h.view.treeProof.levels.start('outline');
  assert.equal(h.calls[0].web, false);
  await h.view.treeProof.levels.start('preview');
  assert.ok(h.asks.length === 3 && h.asks.every(entry => entry.context.researchMode === 'local'));
});

test('the preview: each card one brief with no plan, look-up, images or charts; then the notes take the same cards, a second preview none', async () => {
  for (const knowledge of [true, false]) {
    const h = await tree({ knowledge });
    await h.view.treeProof.levels.start('outline');
    await h.view.treeProof.levels.start('preview');
    await settled();
    assert.deepEqual(titles(h), ['Kid1', 'Kid2', 'Root']);
    assert.equal(h.planCalls.length + h.looks.length, 0);
    for (const { context } of h.asks) {
      assert.equal(context.researchDepth, 'fast');
      assert.equal(context.visualMode, 'off');
      assert.ok(!context.addCharts);
    }
    const note = await h.note(h.kids[0]);
    assert.equal(note.researchOverview, true);
    assert.equal(note.researchOutline, undefined, 'the outline mark is gone');
    await h.view.treeProof.levels.start('preview');
    await h.view.treeProof.levels.start('outline');
    assert.equal(h.asks.length, 3);
    assert.equal(h.calls.length, 1);
    h.asks.length = 0;
    await h.view.researchAll.startResearchAll(undefined, false, true);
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

test('the arrow menu lists the three levels first; a book map only the notes', async () => {
  const h = await tree();
  const listed = () => [...h.view.researchBar.levelItems(dom.element('button')).map(item => item.title)];
  assert.deepEqual(listed(), ['Research all: outline', 'Research all: preview', 'Research all: full notes']);
  h.view.map.aim = {};
  assert.deepEqual(listed(), ['Research all: full notes']);
});

test('the outline reply: unknown, context and repeated cards are dropped; an empty reply is refused', () => {
  const { researchOutlineStep } = load('core/steps/research-outline/step.ts', { obsidian });
  const request = { title: 'M', cards: [{ id: 'r', title: 'R', parentId: null, summary: '' }, { id: 'a', title: 'A', parentId: 'r', summary: '' }], write: ['a'], web: false, today: '2026-01-15', language: 'en', model: 'm', reasoning: 'low' };
  const reply = researchOutlineStep.parse(JSON.stringify({ cards: [{ card: 'n2', summary: 'One' }, { card: 'n2', summary: 'Two' }, { card: 'n1', summary: 'X' }, { card: 'n9', summary: 'Y' }], overall: 'Z' }), request);
  assert.deepEqual([...reply.summaries].map(pair => [...pair]), [['a', 'One']]);
  assert.equal(reply.overall, '', 'the root is not written');
  assert.throws(() => researchOutlineStep.parse('{"cards":[],"overall":""}', request));
});

test("the outline reply: a root answered only in `overall` gets its first sentence", () => {
  const { researchOutlineStep } = load('core/steps/research-outline/step.ts', { obsidian });
  const request = { title: 'M', cards: [{ id: 'r', title: 'R', parentId: null, summary: '' }, { id: 'a', title: 'A', parentId: 'r', summary: '' }], write: ['r', 'a'], web: false, today: '2026-01-15', language: 'zh-TW', model: 'm', reasoning: 'low' };
  const reply = researchOutlineStep.parse(JSON.stringify({ cards: [{ card: 'n2', summary: '甲' }], overall: '先看毛利。再看選址。' }), request);
  assert.equal(reply.summaries.get('r'), '先看毛利。');
  assert.equal(reply.overall, '先看毛利。再看選址。');
});
