// 全部研究's levels below 展開: 深摘要 ("outline": a summary and a preview a card), 淺研究 ("preview": one brief a card) and 深研究, offered by the arrow menu.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const dom = require('./support-dom.cjs');
const { load, obsidian } = require('./support.cjs');
const { fast, raHarness, poll: until, settled, notices } = require('./support-research-plan.cjs');

const deep = id => `OUT-${id}.\n\n- one ${id}\n- two ${id}\n- three ${id}`;
const replyTo = (request, extra = {}) => new Map([...request.write].map(id => [id, { summary: deep(id), preview: `Preview of ${id}.`, ...extra }]));

const ended = async h => { await until(() => !h.view.researchBar.researchAllRunning(), 'the run ends'); await settled(); };
const titles = h => h.asks.map(entry => entry.title).sort();

/** Root with two Kids; `outline(request, signal)` is the AI's reply to the outline call. The view's notes follow the files. */
async function tree({ outline, ...rest } = {}) {
  const h = await fast({ make: raHarness, knowledge: true, children: 2, ...rest });
  h.calls = [];
  h.host.topicRuns.outline = async (request, signal) => {
    h.calls.push(request);
    return outline ? outline(request, signal) : replyTo(request);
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
    return replyTo(request);
  } });
  await h.repo.updateNote(h.kids[1].path, { summary: 'Rent under 30k' });
  await h.sync();
  await h.view.treeProof.levels.start('outline');
  assert.equal(h.calls[0].cards.find(card => card.id === h.kids[1].id).summary, 'Rent under 30k', 'the call reads it');
  assert.equal((await h.note(h.kids[0])).summary, 'TYPED MEANWHILE');
  assert.equal((await h.note(h.kids[1])).summary, deep(h.kids[1].id));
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
  assert.equal(h.calls[0].searches, 0);
  assert.equal(h.calls[0].covers, false);
  await h.view.treeProof.levels.start('preview');
  assert.ok(h.asks.length === 3 && h.asks.every(entry => entry.context.researchMode === 'local'));
});

test('the preview: each card one brief with no plan, look-up or charts; then the notes take the same cards, a second preview none', async () => {
  for (const knowledge of [true, false]) {
    const h = await tree({ knowledge });
    await h.view.treeProof.levels.start('outline');
    await h.view.treeProof.levels.start('preview');
    await settled();
    assert.deepEqual(titles(h), ['Kid1', 'Kid2', 'Root']);
    assert.equal(h.planCalls.length + h.looks.length, 0);
    for (const { context } of h.asks) {
      assert.equal(context.researchDepth, 'fast');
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
  assert.deepEqual(listed(), ['Deep summary', 'Light research', 'Deep research']);
  h.view.map.aim = {};
  assert.deepEqual(listed(), ['Deep research']);
});

test('a large tree is written in calls of 12 at the same time that share its searches', async () => {
  let open = 0, most = 0;
  const h = await tree({ children: 30, outline: async request => {
    most = Math.max(most, ++open);
    await new Promise(resolve => setImmediate(resolve));
    open--;
    return replyTo(request);
  } });
  await h.view.treeProof.levels.start('outline');
  assert.deepEqual(h.calls.map(call => call.write.length), [12, 12, 7]);
  assert.equal(most, 3);
  assert.deepEqual(h.calls.map(call => call.searches), [2, 2, 1]);
  assert.ok(h.calls.every(call => call.cards.length === 31), 'each call reads the whole tree');
});

test('searches are shared by the calls of a tree and never exceed its number', () => {
  const { shareSearches } = load('experiences/visual-map/research-levels.ts', { obsidian });
  assert.deepEqual([...shareSearches(1)], [5]);
  assert.deepEqual([...shareSearches(7)], [1, 1, 1, 1, 1, 0, 0]);
});

test('a summary the user changed stays; only its preview is written', async () => {
  const h = await tree();
  await h.repo.updateNote(h.kids[0].path, { summary: 'Rent is 30k', aiDetail: 'result' });
  await h.repo.updateNote(h.kids[0].path, { summary: 'Rent is 45k' });
  await h.sync();
  await h.view.treeProof.levels.start('outline');
  const note = await h.note(h.kids[0]);
  assert.equal(note.summary, 'Rent is 45k');
  assert.match(note.preview, /Preview of/);
  await h.view.treeProof.levels.start('outline');
  assert.equal(h.calls.length, 1, 'it counts as done');
});

/** The user types a summary on the card, as the card's own field saves it. */
const typeSummary = async (h, node, summary) => {
  await h.view.mapWrite.noteChange(node, { summary, summaryTextHash: summary ? 'manual' : '' });
  await h.sync();
};

test('words the user changed stay at every level, also when no number changed; the report says how many', async () => {
  const h = await tree();
  await h.view.treeProof.levels.start('outline');
  await typeSummary(h, h.kids[0], 'My own words');
  const file = [...h.contents.keys()].find(key => key === h.kids[1].path);
  h.contents.set(file, h.contents.get(file).replaceAll(`OUT-${h.kids[1].id}.`, 'Edited in the note itself.'));
  await h.sync();
  await h.view.treeProof.levels.start('outline');
  assert.equal((await h.note(h.kids[0])).summary, 'My own words');
  assert.match((await h.note(h.kids[1])).summary, /^Edited in the note itself\./);
  await h.view.treeProof.levels.start('preview');
  await settled();
  assert.equal((await h.note(h.kids[0])).summary, 'My own words');
  assert.match((await h.note(h.kids[1])).summary, /^Edited in the note itself\./);
  assert.ok(notices.some(text => text.includes('Your own summaries kept: 2.')));
  await h.view.researchAll.startResearchAll(undefined, false, true);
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
  assert.deepEqual([...h.calls[1].write], [h.kids[0].id]);
  const note = await h.note(h.kids[0]);
  assert.equal(note.summary, deep(h.kids[0].id));
  const { summaryOwner } = load('core/detail-ai-hash.ts', { obsidian });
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
  assert.equal((await h.note(h.kids[0])).summary, deep(h.kids[0].id));
  assert.ok([...h.contents].some(([file, text]) => /Backup/i.test(file) && text.includes('I do not like this')));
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
  assert.match(h.calls[0].cards.find(card => card.id === h.kids[0].id).text, /Finished note text/);
  assert.equal(h.calls[0].searches, 0);
  const note = await h.note(h.kids[0]);
  assert.equal(note.summary, deep(h.kids[0].id));
  assert.match(note.preview, /MY PREVIEW/);
  assert.match(note.detail, /Finished note text/);
  assert.equal(note.status, 'completed');
  assert.equal(note.researchOutline, undefined);
});

test('rewrite: a failed call or a card changed meanwhile leaves the text', async () => {
  let h;
  h = await tree({ outline: async request => { if (h.calls.length === 1) throw new Error('down'); await typeSummary(h, h.kids[0], 'Typed later'); return replyTo(request); } });
  await typeSummary(h, h.kids[0], 'Mine');
  await h.view.treeProof.levels.rewriteSummary(h.kids[0].id);
  assert.equal((await h.note(h.kids[0])).summary, 'Mine');
  await h.view.treeProof.levels.rewriteSummary(h.kids[0].id);
  assert.equal((await h.note(h.kids[0])).summary, 'Typed later');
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

const { researchOutlineStep } = load('core/steps/research-outline/step.ts', { obsidian });
const REQUEST = { title: 'M', cards: [{ id: 'r', title: 'R', parentId: null, summary: '' }, { id: 'a', title: 'A', parentId: 'r', summary: '' }], write: ['a'], searches: 0, covers: true, today: '2026-01-15', language: 'en', model: 'm', reasoning: 'low' };
const row = extra => ({ card: 'n2', summary: 'One holds.', points: ['p1', 'p2', 'p3'], preview: 'Body text.', cover: 'none', ...extra });
const parse = (rows, request = REQUEST) => researchOutlineStep.parse(JSON.stringify({ cards: rows }), request);

test('the reply: unknown, context and repeated cards are dropped; one without points or a preview is left out; an empty reply is refused', () => {
  const reply = parse([row(), row({ summary: 'Two' }), row({ card: 'n1' }), row({ card: 'n9' })]);
  assert.deepEqual([...reply.keys()], ['a']);
  assert.equal(reply.get('a').summary, 'One holds.\n\n- p1\n- p2\n- p3');
  assert.equal(reply.get('a').cover, undefined);
  assert.throws(() => parse([]));
  assert.throws(() => parse([row({ points: ['p1'] })]));
  assert.throws(() => parse([row({ preview: '' })]));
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
  assert.equal(read(true, old).summary, 'Lead.\n\n- a\n- b\n- c');
  assert.equal(read(false, undefined).summary, 'Lead.');
  assert.ok(read(true, old).detail.includes('a-->b') && !read(true, old).detail.includes('c-->d'));
  assert.ok(read(true, undefined).detail.includes('c-->d'), 'a deep research keeps its charts');
});
