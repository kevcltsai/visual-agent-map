// 研究總編輯 P3b: the research plan wired into a multi-select batch, the conversation's batches and the retries, over the real
// view with a fake vault. The plan service is a fake that records its calls (or the real service over a fake runner).
const { test } = require('node:test');
const { watchDone } = require('./support-just-done.cjs');
const assert = require('node:assert/strict');
const { load, obsidian, until, core } = require('./support.cjs');
const { MAP, KEY, RAW, RA_KEY, notices, harness, raHarness, raFinished, keepText, keepHarness, goodPlan, reportFig1, allIds, startRaw } = require('./support-research-plan.cjs');

const MAP_B = 'Agent Workspace/Topics/map-b/Map.md';
const plain = value => JSON.parse(JSON.stringify(value));


test('the plan is made before any research call; the raw direction never reaches a card, its url reaches the card by the plan', async () => {
  const h = await harness({ plan: goodPlan, ask: reportFig1 });
  h.select(allIds(h));
  await startRaw(h);
  await h.finished();
  assert.equal(h.order[0], 'plan');
  assert.ok(h.order.indexOf('plan-done') < h.order.findIndex(entry => entry.startsWith('ask:')), 'the plan is finished before any research call');
  assert.equal(h.planCalls.length, 1, 'one plan for the one tree');
  assert.equal(h.planCalls[0].requirements, RAW, 'the plan request alone has the raw words');
  assert.deepEqual(plain(h.planCalls[0].userWords), ['user said https://example.com/page']);
  assert.equal(h.asks.length, 3);
  for (const entry of h.asks) assert.equal(JSON.stringify(entry.context).includes(RAW), false, `${entry.title}: no raw direction`);
  assert.match(h.asks.find(e => e.title === 'Kid1').planBrief, /https:\/\/example\.com\/page/);
});

test('B2: a planned card carries only the requirement lines of the links its plan entry lists, as planUserText; the model\'s own links bring nothing', async () => {
  const REQ = `${RAW}\n把 https://example.com/SKILL.md 全文放進去\nwatch https://youtu.be/abcdefghijk and https://example.com/other`;
  const plan = request => ({ ...goodPlan(request), cards: goodPlan(request).cards.map(c => {
    const title = request.nodes.find(n => n.id === c.id).title;
    return { ...c, ask: title === 'Kid1' ? 'read the file' : title === 'Kid2' ? 'read https://youtu.be/abcdefghijk and https://invented.example/x' : '', links: title === 'Kid1' ? ['u1'] : [] };
  }) });
  const h = await harness({ plan, ask: reportFig1 });
  h.select(allIds(h));
  await h.view.multiResearch.startMultiResearch({ requirements: REQ, researchMode: 'local', researchDepth: 'normal', imageSearch: false }, undefined, undefined, undefined, undefined, undefined, undefined, undefined, { userWords: [] });
  await h.finished();
  const kid1 = h.asks.find(e => e.title === 'Kid1').context;
  assert.equal(kid1.planUserText, `${RAW}\n把 https://example.com/SKILL.md 全文放進去`, 'the lines without a link stay with a card that has one (F1a)');
  assert.ok(!/youtu\.be|other/.test(kid1.planUserText), 'only the card\'s own share');
  assert.ok(!(h.asks.find(e => e.title === 'Kid2').context.planUserText), 'an address the model wrote, even a real one, is not a link of the card');
  assert.ok(!h.asks.find(e => e.title === 'Root').context.planUserText, 'a card with no link gets nothing');
});

test('M-e: a full-text request with no link triggers only the card whose own ask asks for the full text', async () => {
  const REQ = '把 SKILL.md 全文放進去';
  const plan = request => ({ ...goodPlan(request), cards: goodPlan(request).cards.map(c => {
    const title = request.nodes.find(n => n.id === c.id).title;
    return { ...c, ask: title === 'Kid1' ? '把 SKILL.md 全文放進去' : title === 'Kid2' ? 'compare prices' : '', links: [] };
  }) });
  const h = await harness({ plan, ask: reportFig1 });
  h.select(allIds(h));
  await h.view.multiResearch.startMultiResearch({ requirements: REQ, researchMode: 'local', researchDepth: 'normal', imageSearch: false }, undefined, undefined, undefined, undefined, undefined, undefined, undefined, { userWords: [] });
  await h.finished();
  assert.equal(h.asks.find(e => e.title === 'Kid1').context.planUserText, REQ);
  assert.ok(!h.asks.find(e => e.title === 'Kid2').context.planUserText, 'another card is not triggered');
  assert.ok(!h.asks.find(e => e.title === 'Root').context.planUserText);
});

test('a dependant waits for its owner and gets the reported value; the parent integrates last with the brief', async () => {
  const h = await harness({ plan: goodPlan, ask: reportFig1 });
  h.select(allIds(h));
  await startRaw(h);
  await h.finished();
  const titles = h.asks.map(e => `${e.mode}:${e.title}`);
  assert.deepEqual(titles.filter(t => t.includes('Kid')).slice(0, 2), ['task:Kid1', 'task:Kid2'], 'Kid2 is after Kid1');
  assert.match(h.asks.find(e => e.title === 'Kid2').planBrief, /42/);
  const last = h.asks.at(-1);
  assert.equal(last.title, 'Root');
  assert.equal(last.mode, 'synthesize');
  assert.ok(last.planBrief && last.planBrief.includes('Q Root'), 'the integration carries the parent brief');
  assert.equal(h.state().status, 'completed');
  assert.equal(h.state().succeeded, 3);
});

test('each card tells the undo step of its first write, a card researched again too; undoing it takes the mark of the card along', async () => {
  const h = await harness({ plan: goodPlan, ask: reportFig1 }); const { history } = h.view;
  const run = async () => { h.select(allIds(h)); const topics = []; await h.view.multiResearch.startMultiResearch({ requirements: RAW, researchMode: 'local', researchDepth: 'normal', imageSearch: false }, undefined, undefined, undefined, undefined, topic => topics.push(topic), undefined, undefined, { userWords: [] }); await h.finished(); return topics; };
  const first = await run(); assert.equal(first.length, 3); assert.equal(new Set(first.map(topic => topic.step)).size, 3); assert.ok(first.every(topic => history.holds(topic.step)));
  const again = await run(); assert.equal(new Set([...first, ...again].map(topic => topic.step)).size, 6, 'the steps of the second run');
});

test('a card whose text was undone during its proofread says so and gets no mark, also when another card came out since', async () => {
  const h = await harness({ plan: goodPlan, ask: reportFig1 }); const { history } = h.view; const topics = []; const marks = watchDone(h.view);
  const { push } = history; let taken; history.push = function (entry) { const out = push.call(this, entry); if (!taken) { taken = entry; assert.equal(this.undo(), entry); } return out; };
  h.select(allIds(h)); await h.view.multiResearch.startMultiResearch({ requirements: RAW, researchMode: 'local', researchDepth: 'normal', imageSearch: false }, undefined, undefined, undefined, undefined, topic => topics.push(topic), undefined, undefined, { userWords: [] }); await h.finished();
  assert.deepEqual(topics.map(topic => !!topic.undone).sort(), [false, false, true]); assert.equal(topics.find(topic => topic.undone).step, taken); assert.equal(history.undone(taken), false, 'redo is gone, the step is still known'); assert.equal(marks().done.length, 2);
});

test('an owner that failed leaves the dependant the gap text and no number', async () => {
  const h = await harness({ plan: goodPlan, ask: entry => { if (entry.title === 'Kid1') throw new Error('boom'); return reportFig1(entry); } });
  h.select(allIds(h));
  await startRaw(h);
  await h.finished();
  const brief = h.asks.find(e => e.title === 'Kid2').planBrief;
  assert.match(brief, /has no figure yet; do not estimate/);
  assert.equal(brief.includes('42'), false);
});

test('the integration that writes nothing is a failed card, not a success', async () => {
  const h = await harness({ plan: goodPlan, ask: entry => { if (entry.mode === 'synthesize') throw new Error('synth down'); return reportFig1(entry); } });
  h.select(allIds(h));
  const topics = [];
  await h.view.multiResearch.startMultiResearch({ requirements: RAW, researchMode: 'local', researchDepth: 'normal', imageSearch: false }, undefined, undefined, undefined, undefined, topic => topics.push(topic), undefined, undefined, { userWords: [] });
  await h.finished();
  assert.equal(h.state().succeeded, 2);
  assert.equal(h.state().failures.length, 1);
  assert.equal(topics.find(t => t.title === 'Root').status, 'failed');
  const kept = h.host.topicRuns.synthesis.syntheses(h.view).topics.get(h.root.path);
  assert.ok(kept, 'the failed integration is kept for a retry');
  assert.equal('planBrief' in kept.options, false, 'the options kept for a retry have no brief');
  assert.equal(h.view.topicIntegration.planBriefs.size, 0, 'the brief is dropped when the run ends');
});

test('rewrite writes the parent whole; with it turned off the parent keeps the update mode the user set (never turned into fresh); the brief is not kept in the task options', async () => {
  for (const rewrite of [true, false]) {
    const h = await harness({ plan: goodPlan });
    h.select(allIds(h));
    await startRaw(h, { rewrite });
    await h.finished();
    const synth = h.asks.find(e => e.mode === 'synthesize');
    assert.ok(synth, 'the parent integrated');
    assert.equal(synth.updateMode, rewrite ? 'fresh' : 'merge', rewrite ? 'rewrite writes whole' : 'no rewrite keeps the update mode the user has (merge when none is set)');
  }
});

test('cards researched together replace their old text: every card is written fresh with no old line, and the parent is made from the new cards only', async () => {
  const h = await harness({ plan: goodPlan, ask: entry => ({ ...reportFig1(entry), summary: `SUM-${entry.title}`, detail: `NEW-${entry.title}\n\n### Update log\n\n- OLD-LOG-FIGURE` }) });
  for (const node of [h.root, ...h.kids]) await h.repo.updateNote(node.path, { summary: 'OLD-SUMMARY', detail: 'OLD-LINE the price is 180.' });
  h.select(allIds(h));
  await startRaw(h);
  await h.finished();
  assert.ok(h.asks.length >= 2);
  assert.deepEqual([...new Set(h.asks.map(e => e.updateMode))], ['fresh']);
  const parent = h.asks.find(e => e.mode === 'synthesize');
  assert.equal(parent.context.detail, '', 'the parent does not get its own old text');
  const sources = JSON.stringify(parent.groups);
  assert.match(sources, /NEW-/);
  assert.doesNotMatch(sources, /OLD-LOG-FIGURE/);
  for (const node of [h.root, ...h.kids]) assert.doesNotMatch((await h.repo.readNote(node.path)).detail, /OLD-LINE/);
});

test('全部研究 of several cards replaces leaves and parents alike, and the parent is not sent its own old text', async () => {
  const h = await raHarness({ plan: goodPlan, ask: entry => ({ ...reportFig1(entry), summary: `SUM-${entry.title}`, detail: `NEW-${entry.title}` }) });
  for (const node of [h.root, ...h.kids]) await h.repo.updateNote(node.path, { summary: 'OLD-SUMMARY', detail: 'OLD-LINE the price is 180.' });
  await h.view.researchAll.startResearchAll();
  assert.ok(h.asks.some(e => e.mode === 'synthesize'));
  assert.deepEqual([...new Set(h.asks.map(e => e.updateMode))], ['fresh']);
  assert.equal(h.asks.find(e => e.mode === 'synthesize').context.detail, '');
  for (const { title } of h.asks) {
    const node = [h.root, ...h.kids].find(item => item.path.endsWith(`/${title}.md`));
    assert.doesNotMatch((await h.repo.readNote(node.path)).detail, /OLD-LINE/, title);
  }
});

test('a card tried again with the other AI after a batch it did not fail in keeps its text', async () => {
  const h = await harness({ plan: goodPlan, ask: reportFig1 });
  h.view.cardContext.readMapSourceGroups = async () => [];
  h.select(allIds(h));
  await startRaw(h);
  await h.finished();
  const before = h.asks.length;
  await h.repo.updateNote(h.kids[0].path, { detail: 'HAND-LINE' });
  await h.view.researchStatus.retryWithOtherProvider([h.kids[0]], 'claude:sonnet', undefined);
  await h.finished();
  assert.equal(h.asks.length, before + 1);
  assert.notEqual(h.asks.at(-1).updateMode, 'fresh');
  assert.match((await h.repo.readNote(h.kids[0].path)).detail, /HAND-LINE/);
});

test('a retry does what its batch did: a batch of one card keeps the text, one card of a larger batch is replaced', async () => {
  for (const several of [false, true]) {
    const h = await harness({ plan: goodPlan, ask: reportFig1 });
    await h.repo.updateNote(h.kids[0].path, { detail: 'HAND-LINE' });
    h.select(several ? allIds(h) : [h.kids[0].id]);
    await startRaw(h);
    await h.finished();
    const before = h.asks.length;
    h.select([h.kids[0].id]);
    await h.view.multiResearch.startMultiResearch({ requirements: '' }, KEY);
    await h.finished();
    assert.equal(h.asks.length, before + 1);
    assert.equal(h.asks.at(-1).updateMode === 'fresh', several);
  }
});

test('the log sections leave a source text; a code block and the footnotes below the log stay', () => {
  const { withoutLogSections } = load('core/steps/task/merge-check.ts');
  const foot = withoutLogSections('### A\n\nFact 5[^1]\n\n### 更新紀錄\n\n- OLD\n\n[^1]: [src](https://a.b/c)');
  assert.doesNotMatch(foot, /OLD|更新紀錄/);
  assert.match(foot, /\[\^1\]: \[src\]/);
  const fence = '### A\n\n~~~sh\n# Update log\nrun\n~~~\n\nAFTER\n\n### B\n\nBB';
  assert.equal(withoutLogSections(fence), fence);
  assert.doesNotMatch(withoutLogSections('### A\n\nx\n\n### 研究備註\n\n> [!note]- 研究備註\n> OLD'), /OLD/);
  assert.match(withoutLogSections('### 更新紀錄\n\n- OLD\n\n### B\n\nBB'), /^### B/);
});

test('a parent of a batch runs the update mode the user chose (top), and rewrite still writes it whole', async () => {
  for (const rewrite of [false, true]) {
    const h = await harness({ plan: goodPlan });
    const original = h.view.cardContext.detailTemplateFor.bind(h.view.cardContext);
    h.view.cardContext.detailTemplateFor = async (...args) => ({ ...(await original(...args)), updateMode: 'top' });
    h.select(allIds(h));
    await startRaw(h, { rewrite });
    await h.finished();
    assert.equal(h.asks.find(e => e.mode === 'synthesize').updateMode, rewrite ? 'fresh' : 'top');
  }
});

test('a card locked for the AI while the batch runs is not written: the research card and the integrated parent both keep their notes', async () => {
  const h = await harness({ plan: goodPlan, ask: async entry => {
    // Locked straight in the note while the card is being asked (another device, a hand edit): only the write fence can stop it.
    const target = [...h.kids, h.root].find(node => node.path.endsWith(`/${entry.title}.md`));
    if (entry.title === 'Kid2' || entry.title === 'Root') await h.repo.writeAiLocked(target.path, true);
    return { summary: 'WRITTEN-SUMMARY', detail: 'WRITTEN-DETAIL', visualReferences: [], suggestions: [] };
  } });
  h.select(allIds(h));
  await startRaw(h);
  await h.finished();
  for (const node of [h.kids[1], h.root]) {
    const note = await h.repo.readNote(node.path);
    assert.notEqual(note.summary, 'WRITTEN-SUMMARY', `${node.path} not written`);
    assert.equal(note.detail.includes('WRITTEN-DETAIL'), false);
    assert.notEqual(note.status, 'running');
  }
  assert.equal((await h.repo.readNote(h.kids[0].path)).summary, 'WRITTEN-SUMMARY', 'the unlocked card is written');
  assert.equal(h.state().failures.length, 2, 'the two locked cards are failed, not succeeded');
});

test('the plan failing twice starts no research; every card is failed and the chat is told so', async () => {
  const load2 = load('core/research-plan-service.ts');
  let runs = 0;
  const service = new load2.ResearchPlanService(async () => { runs++; throw new Error('plan runner down'); });
  const h = await harness({ plan: () => assert.fail('replaced below') });
  h.host.researchPlan = service;
  h.select(allIds(h));
  const topics = [];
  const outcomes = [];
  await h.view.multiResearch.startMultiResearch({ requirements: RAW, researchMode: 'local', researchDepth: 'normal', imageSearch: false }, undefined, undefined, o => outcomes.push(o), undefined, topic => topics.push(topic), undefined, undefined, { userWords: [] });
  await h.finished();
  assert.equal(runs, 2, 'one retry');
  assert.equal(h.asks.length, 0, 'no research call');
  assert.equal(h.state().failures.length, 3);
  assert.equal(outcomes.at(-1).kind, 'settled');
  assert.equal(outcomes.at(-1).failed, 3);
  assert.equal(outcomes.at(-1).topics.every(t => t.status === 'failed'), true);
  assert.ok(notices.some(text => String(text).includes('plan')), 'a notice says the plan failed');
});

test('stopping while the plan is made: no research call, the plan signal is aborted', async () => {
  let seen;
  const h = await harness({ plan: (_request, signal) => new Promise((_resolve, reject) => { seen = signal; signal.addEventListener('abort', () => reject(Object.assign(new Error('stopped'), { code: 'stopped' }))); }) });
  h.select(allIds(h));
  const run = startRaw(h);
  await until(() => seen);
  assert.equal(h.state().status, 'running');
  h.view.multiResearch.stopMultiResearch();
  await run.catch(() => {});
  await h.finished();
  assert.equal(seen.aborted, true);
  assert.equal(h.asks.length, 0);
  assert.equal(h.state().status, 'stopped');
  assert.equal(h.state().failures.length, 0);
});

test('closing the view while the plan is made stops it: no research call', async () => {
  let seen;
  const h = await harness({ plan: (_request, signal) => new Promise((_resolve, reject) => { seen = signal; signal.addEventListener('abort', () => reject(Object.assign(new Error('stopped'), { code: 'stopped' }))); }) });
  h.select(allIds(h));
  const run = startRaw(h);
  await until(() => seen);
  assert.equal(h.view.multiResearch.planningBatches.has(KEY), true);
  await h.view.onClose().catch(() => {});
  await run.catch(() => {});
  await h.finished();
  assert.equal(seen.aborted, true);
  assert.equal(h.asks.length, 0);
  assert.equal(h.view.multiResearch.planningBatches.size, 0);
});

test('more than 12 cards that wait: all run, never more than 12 at once', async () => {
  const h = await harness({ children: 15, plan: request => {
    const first = request.nodes.find(n => n.title === 'Kid1').id;
    return { assumptions: [], figures: [], common: '', cards: request.nodes.filter(n => n.role !== 'outside').map(n => ({ id: n.id, question: `Q ${n.title}`, points: [], ask: '', needs: n.title === 'Kid1' || n.role === 'integrate' ? [] : [first] })) };
  } });
  h.select(h.kids.map(k => k.id));
  await startRaw(h);
  await h.finished();
  assert.equal(h.asks.length, 15);
  assert.ok(h.peak() <= 12, `peak ${h.peak()}`);
  assert.equal(h.state().succeeded, 15);
});

test('a card locked for the AI is left out and never asked', async () => {
  const h = await harness({ plan: goodPlan, ask: reportFig1 });
  h.view.runAvailability.aiLockReason = (_kind, ids) => (ids.includes(h.kids[1].id) ? 'locked' : undefined);
  h.select(allIds(h));
  await startRaw(h);
  await h.finished();
  assert.equal(h.asks.some(e => e.title === 'Kid2'), false);
});

test('two batches never share plans or reported values', async () => {
  const h = await harness({ plan: goodPlan, ask: reportFig1 });
  h.select(allIds(h));
  await startRaw(h);
  await h.finished();
  h.host.expansionBatches.delete(KEY);
  const before = h.asks.length;
  h.view.notes.forEach(note => { note.status = 'idea'; });
  h.select(allIds(h));
  // The second batch's owner reports nothing: the dependant must see the gap, not the first batch's 42.
  const second = h.asks;
  const original = h.host.askModel;
  h.host.askModel = (context, ...rest) => original({ ...context, planFigureNames: undefined }, ...rest);
  await startRaw(h);
  await h.finished();
  const brief = second.slice(before).find(e => e.title === 'Kid2').planBrief;
  assert.equal(brief.includes('42'), false);
  assert.match(brief, /has no figure yet; do not estimate/);
});

test('one card left on a retry is not planned again: it follows its stored plan and keeps the original requirements', async () => {
  const h = await harness({ plan: goodPlan });
  h.select(allIds(h));
  await startRaw(h);
  await h.finished();
  h.asks.length = 0;
  h.planCalls.length = 0;
  h.host.expansionBatches.delete(KEY);
  await h.view.researchStatus.retryWithOtherProvider([h.kids[0]], 'claude:sonnet', KEY);
  await h.finished();
  assert.equal(h.planCalls.length, 0, 'a single card is not planned');
  assert.equal(h.asks.length, 1);
  assert.ok(h.asks[0].task.includes(RAW), 'the original requirements are used');
  assert.match(h.asks[0].planBrief, /Q Kid1/, 'the outline the first run stored in the note');
});

test('a retry of two cards plans again with the original requirements and the kept words', async () => {
  const h = await harness({ plan: goodPlan });
  h.select(allIds(h));
  await startRaw(h);
  await h.finished();
  h.planCalls.length = 0;
  h.host.expansionBatches.delete(KEY);
  await h.view.researchStatus.retryWithOtherProvider(h.kids, 'claude:sonnet', KEY);
  await h.finished();
  assert.equal(h.planCalls.length, 1);
  assert.equal(h.planCalls[0].requirements, RAW);
  assert.deepEqual(plain(h.planCalls[0].userWords), ['user said https://example.com/page']);
});

test('two trees plan once each; a tree with one card is left unplanned', async () => {
  const h = await harness({ extraTree: true, plan: goodPlan });
  h.view.plugin.settings.planThenSearch = false;
  h.select([h.root.id, h.kids[0].id, h.kids[1].id, h.otherKid.id]);
  await startRaw(h);
  await h.finished();
  assert.equal(h.planCalls.length, 1, 'only the tree with several cards is planned');
  const lone = h.asks.find(e => e.title === 'OtherKid');
  assert.equal(lone.planBrief, undefined);
  assert.ok(lone.task.includes(RAW));
});

test('the conversation words reach the plan: the chat helper reads user messages and follow-ups, not the plugin rounds', async () => {
  const h = await harness({ plan: goodPlan });
  h.view.chat = { transcript: () => [{ role: 'user', text: 'one' }, { role: 'assistant', text: 'no' }, { role: 'user', text: 'auto', auto: true }, { role: 'user', text: 'two', steers: [{ text: 'three' }] }] };
  assert.deepEqual(h.view.chatTurns.research.chatUserWords(), ['one', 'two', 'three']);
});

// ---- P3c: research all ----
const lastNotice = () => String(notices.at(-1));

test('research all: one plan before any research, the leaf batch does not plan again, the parent integrates last with its brief, the session is ended', async () => {
  const h = await raHarness({ plan: goodPlan, ask: reportFig1 });
  try {
    notices.length = 0;
    const left = watchDone(h.view);
    await h.view.researchAll.startResearchAll();
    assert.equal(h.planCalls.length, 1, 'the plan is made once for the whole run');
    assert.equal(h.order[0], 'plan');
    assert.ok(h.order.indexOf('plan-done') < h.order.findIndex(entry => entry.startsWith('ask:')), 'the plan is finished before any research call');
    assert.equal(h.planCalls[0].requirements, '');
    assert.deepEqual(h.asks.map(e => `${e.mode}:${e.title}`), ['task:Kid1', 'task:Kid2', 'synthesize:Root']);
    assert.match(h.asks.find(e => e.title === 'Kid2').planBrief, /42/, 'the dependant gets the owner value');
    assert.ok(h.asks.at(-1).planBrief.includes('Q Root'), 'the parent integration carries its brief');
    assert.deepEqual(left().done, ['Kid1', 'Kid2', 'Root']);
    assert.deepEqual(notices, [], 'the cards show it, nothing is said');
  } finally { h.restore(); }
});

test('research all in a mode that keeps the text: a planned parent keeps the update mode the user has (a style that sets none is merge, not whole)', async () => {
  const h = await raHarness({ plan: goodPlan, ask: reportFig1 });
  keepText(h, true);
  try {
    await h.view.researchAll.startResearchAll();
    assert.equal(h.asks.find(e => e.mode === 'synthesize').updateMode, 'merge');
  } finally { h.restore(); }
});

test('research all: the plan fails twice: no research, no integration, the covered cards are failed, the reason is told', async () => {
  const rp = load('core/research-plan-service.ts');
  const h = await raHarness({ plan: () => assert.fail('replaced') });
  try {
    h.host.researchPlan = new rp.ResearchPlanService(async () => { throw new Error('plan runner down'); });
    notices.length = 0;
    const left = watchDone(h.view);
    await h.view.researchAll.startResearchAll();
    assert.equal(h.asks.length, 0);
    assert.ok(notices.some(text => String(text).includes('plan runner down')), 'the reason is shown');
    assert.deepEqual(left().left, ['failed:Kid1', 'failed:Kid2', 'failed:Root']);
  } finally { h.restore(); }
});

test('research all: stopped while the plan is made: stopped, no research', async () => {
  let seen;
  const h = await raHarness({ plan: (_request, signal) => new Promise((_resolve, reject) => { seen = signal; signal.addEventListener('abort', () => reject(Object.assign(new Error('stopped'), { code: 'stopped' }))); }) });
  try {
    notices.length = 0;
    const run = h.view.researchAll.startResearchAll();
    await until(() => seen);
    h.view.researchAll.stopResearchAll();
    await run;
    assert.equal(h.asks.length, 0);
    assert.deepEqual(notices, [], 'the user pressed Stop: nothing to say');
  } finally { h.restore(); }
});

test('research all: closing the view while the plan is made: no research', async () => {
  let seen;
  const h = await raHarness({ plan: (_request, signal) => new Promise((_resolve, reject) => { seen = signal; signal.addEventListener('abort', () => reject(Object.assign(new Error('stopped'), { code: 'stopped' }))); }) });
  try {
    const run = h.view.researchAll.startResearchAll();
    await until(() => seen);
    await h.view.onClose().catch(() => {});
    await run;
    assert.equal(seen.aborted, true);
    assert.equal(h.asks.length, 0);
  } finally { h.restore(); }
});

test('research all: a tree with one card is not planned and runs as before; a second tree with several is planned', async () => {
  const h = await raHarness({ children: 2, extraTree: true, plan: goodPlan, ask: reportFig1 });
  h.view.plugin.settings.planThenSearch = false;
  try {
    // OtherKid is researched already: its parent is the only card of that tree (one integrating parent).
    h.view.notes.get(h.otherKid.id).status = 'completed';
    await h.view.researchAll.startResearchAll();
    assert.equal(h.planCalls.length, 1, 'only the tree with several cards is planned');
    const lone = h.asks.find(e => e.title === 'Other');
    assert.equal(lone.mode, 'synthesize');
    assert.equal(lone.planBrief, undefined);
  } finally { h.restore(); }
});

test('research all: the usage notice comes before the plan', async () => {
  const h = await raHarness({ plan: goodPlan, ask: reportFig1 });
  try {
    const original = h.host.confirmAiUsage;
    h.host.confirmAiUsage = async (model, run) => { h.order.push('confirm'); return original(model, run); };
    await h.view.researchAll.startResearchAll();
    assert.ok(h.order.indexOf('confirm') < h.order.indexOf('plan'), 'confirm first');
  } finally { h.restore(); }
});

test('research all: a usage notice that is refused starts nothing and plans nothing', async () => {
  const h = await raHarness({ plan: goodPlan, ask: reportFig1 });
  try {
    h.host.confirmAiUsage = async () => false;
    notices.length = 0;
    await h.view.researchAll.startResearchAll();
    assert.equal(h.planCalls.length, 0);
    assert.equal(h.asks.length, 0);
  } finally { h.restore(); }
});

// ---- F2: the map on screen changes during a batch (B1) ----
/** A second map in the same vault: shown through the real openMap by `showOther`, and the first one again by `showFirst`. */
async function otherMap(h) {
  // What the real openMap touches beyond the vault: the workspace layout and the host's model and run lists.
  h.app.workspace = h.app.workspace ?? { requestSaveLayout() {} };
  Object.assign(h.host, { availableModels: () => [], modelLabel: model => model, refreshModelDiscovery() {}, subscribeModelDiscovery: () => () => {} });
  const doc = { id: 'map-b', title: 'map-b', version: 1, nodes: [], viewport: { x: 0, y: 0, zoom: 1 } };
  await h.repo.ensureTopicFolders('Agent Workspace/Topics/map-b');
  await h.app.vault.create(MAP_B, core.serializeMap(doc));
  const node = await h.repo.createNote('Elsewhere', 'gpt-6-luna', doc, MAP_B, 'workspace');
  doc.nodes.push(node);
  await h.repo.saveMap(MAP_B, doc);
}
const showOther = h => h.view.openMap(MAP_B);
const showFirst = h => h.view.openMap(MAP);
const gate = () => { let open; const promise = new Promise(resolve => { open = resolve; }); return { promise, open }; };
const SRC = { id: 'src', name: 'src', location: 'l', documents: [{ path: 'S.md', content: 'SOURCE-S' }] };
const handWrite = h => h.repo.updateNote(h.root.path, { summary: 'HAND-S', detail: 'HANDWRITTEN ROOT' });
const rootDetail = async h => (await h.repo.readNote(h.root.path)).detail;
const hangingPlan = seen => (_request, signal) => new Promise((_resolve, reject) => { seen.signal = signal; signal.addEventListener('abort', () => reject(Object.assign(new Error('stopped'), { code: 'stopped' }))); });
/** Leaves the screen the way the test asks: another map, or the view closed. */
const leave = (h, how) => (how === 'close' ? h.view.onClose().catch(() => {}) : showOther(h));

for (const how of ['swap', 'close']) {
  test(`B1: ${how === 'swap' ? 'another map shown' : 'the view closed'} while the plan is made: the plan stops, no research call, the parent keeps its text, nothing is written afterwards`, async () => {
    const seen = {};
    const h = await harness({ plan: hangingPlan(seen) });
    await otherMap(h);
    await handWrite(h);
    h.select(allIds(h));
    const run = startRaw(h, { referenceGroups: [SRC] });
    await until(() => seen.signal);
    await leave(h, how);
    assert.equal(seen.signal.aborted, true, 'the plan is told to stop');
    await run.catch(() => {});
    await h.finished();
    assert.equal(h.planCalls.length, 1);
    assert.equal(h.asks.length, 0, 'no research call');
    assert.equal(h.state().status, 'stopped');
    assert.equal(await rootDetail(h), 'HANDWRITTEN ROOT');
    if (how === 'swap') {
      await showFirst(h);
      await new Promise(resolve => setTimeout(resolve, 30));
      assert.equal(h.asks.length, 0, 'coming back to the first map starts nothing');
      assert.equal(await rootDetail(h), 'HANDWRITTEN ROOT');
    }
  });

  test(`B1: ${how === 'swap' ? 'another map shown' : 'the view closed'} while the research cards run (map sources on the batch): the cards finish, the parent asks nothing, writes nothing and is failed for the map change`, async () => {
    const hook = {};
    const h = await harness({ plan: goodPlan, ask: async entry => { if (entry.title === 'Kid1') await hook.during(); return reportFig1(entry); } });
    await otherMap(h);
    await handWrite(h);
    hook.during = () => leave(h, how);
    h.select(allIds(h));
    const topics = [];
    await h.view.multiResearch.startMultiResearch({ requirements: RAW, researchMode: 'local', researchDepth: 'normal', imageSearch: false, referenceGroups: [SRC] }, undefined, undefined, undefined, undefined, topic => topics.push(topic), undefined, undefined, { userWords: [] });
    await h.finished();
    assert.deepEqual(h.asks.map(e => `${e.mode}:${e.title}`), ['task:Kid1', 'task:Kid2'], 'the research cards run on, the parent is never asked');
    assert.equal(await rootDetail(h), 'HANDWRITTEN ROOT', 'the parent keeps its text');
    assert.equal(h.state().succeeded, 2);
    assert.equal(h.state().failures.length, 1, 'the parent is a failure, not a success');
    assert.match(h.state().failures[0], new RegExp(`^${h.root.path.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}: .*map`), 'the reason names the map change');
    assert.equal(topics.find(t => t.title === 'Root').status, 'failed');
    assert.match(topics.find(t => t.title === 'Root').error, /map/);
    assert.equal(h.view.topicIntegration.integrationScopes.size, 0);
  });
}

test('B1: the screen changes to another map right as the parent integration starts (after its first check): it still asks nothing and writes nothing, with the map sources on the batch', async () => {
  const h = await harness({ plan: goodPlan, ask: reportFig1 });
  await otherMap(h);
  await handWrite(h);
  const second = await h.repo.readMap(MAP_B);
  const { noteRuns } = h.host.topicRuns, holds = noteRuns.holds.bind(noteRuns);
  // The change lands inside the integration's own start, where only the second fence can see it.
  noteRuns.holds = (path, question) => { if (path === h.root.path && h.view.topicIntegration.integrationScopes.has(path)) Object.assign(h.view, { path: MAP_B, map: second }); return holds(path, question); };
  h.select(allIds(h));
  await startRaw(h, { referenceGroups: [SRC] });
  await h.finished();
  assert.equal(h.asks.some(e => e.mode === 'synthesize'), false);
  assert.equal(await rootDetail(h), 'HANDWRITTEN ROOT');
  assert.equal(h.state().failures.length, 1);
});

test('B1: another map shown and then the first one again while the cards run: it is the same map, so the parent integrates normally', async () => {
  const hook = {};
  const h = await harness({ plan: goodPlan, ask: async entry => { if (entry.title === 'Kid1') await hook.during(); return reportFig1(entry); } });
  await otherMap(h);
  hook.during = async () => { await showOther(h); await showFirst(h); };
  h.select(allIds(h));
  await startRaw(h, { referenceGroups: [SRC] });
  await h.finished();
  assert.deepEqual(h.asks.map(e => `${e.mode}:${e.title}`), ['task:Kid1', 'task:Kid2', 'synthesize:Root']);
  assert.equal(h.state().failures.length, 0);
  const paths = h.asks.at(-1).groups.flatMap(group => group.documents.map(doc => doc.path));
  assert.ok(paths.includes(h.kids[0].path) && paths.includes(h.kids[1].path), 'the integration reads the sub-cards of the first map');
});

test('B1: the batch keeps the titles and the waiting order of the map it started on after another map is shown', async () => {
  const hook = {};
  const h = await harness({ plan: goodPlan, ask: async entry => { if (entry.title === 'Kid1') await hook.during(); return reportFig1(entry); } });
  await otherMap(h);
  hook.during = () => showOther(h);
  h.select(allIds(h));
  await startRaw(h);
  await h.finished();
  const kid2 = h.asks.find(e => e.title === 'Kid2');
  assert.ok(kid2, 'Kid2 still waited for Kid1 and ran after it');
  assert.ok(h.asks.findIndex(e => e.title === 'Kid1') < h.asks.findIndex(e => e.title === 'Kid2'));
  assert.match(kid2.planBrief, /Kid1/, 'the brief names the owner card by its title, not by its id or path');
  assert.equal(kid2.planBrief.includes('Agent Workspace'), false);
  assert.match(kid2.planBrief, /42/, 'the value the owner reported still reaches the dependant');
});

test('B1 (research all): another map shown or the view closed while the plan is made: stopped, no research, no integration', async () => {
  for (const how of ['swap', 'close']) {
    const seen = {};
    const h = await raHarness({ plan: hangingPlan(seen) });
    await otherMap(h);
    await handWrite(h);
    const run = h.view.researchAll.startResearchAll();
    await until(() => seen.signal);
    await leave(h, how);
    await run;
    assert.equal(seen.signal.aborted, true, how);
    assert.equal(h.asks.length, 0, how);
    assert.equal(await rootDetail(h), 'HANDWRITTEN ROOT', how);
  }
});

test('B1 (research all): another map shown or the view closed while the leaves run: the leaves stop, the parent is not asked and keeps its text', async () => {
  for (const how of ['swap', 'close']) {
    const hook = {};
    const h = await raHarness({ plan: goodPlan, ask: async (entry, signal) => { if (entry.title === 'Kid1') { await hook.during(); await new Promise(resolve => setTimeout(resolve, 20)); } return reportFig1(entry); } });
    await otherMap(h);
    await handWrite(h);
    h.view.cardContext.readMapSourceGroups = async () => [SRC];
    hook.during = () => leave(h, how);
    notices.length = 0;
    await h.view.researchAll.startResearchAll();
    assert.equal(h.asks.some(e => e.mode === 'synthesize'), false, `${how}: the parent is never asked`);
    assert.equal(await rootDetail(h), 'HANDWRITTEN ROOT', how);
  }
});

// ---- F2: B5 no content to integrate, B6 how the cards came out, M2 full text only for this batch's cards ----
const { translate } = load('i18n.ts');
const rp = load('core/research-plan.ts');
const synthOf = h => h.asks.find(e => e.mode === 'synthesize');
const docsOf = h => synthOf(h).groups.at(-1).documents;
const docOf = (h, node) => docsOf(h).find(doc => doc.path === node.path);
const failureOf = (h, node) => h.state().failures.find(line => line.startsWith(`${node.path}: `));
const failTasks = entry => { if (entry.mode === 'task') throw new Error('boom'); return reportFig1(entry); };

test('B5: every sub-card failed and none had a text before: the parent is not asked, keeps its text and is failed for having no content', async () => {
  const h = await harness({ plan: goodPlan, ask: failTasks });
  await handWrite(h);
  h.select(allIds(h));
  const topics = [];
  await h.view.multiResearch.startMultiResearch({ requirements: RAW, researchMode: 'local', researchDepth: 'normal', imageSearch: false }, undefined, undefined, undefined, undefined, topic => topics.push(topic), undefined, undefined, { userWords: [] });
  await h.finished();
  assert.equal(h.asks.some(e => e.mode === 'synthesize'), false, 'the integration is never asked');
  assert.equal(await rootDetail(h), 'HANDWRITTEN ROOT');
  assert.equal(h.state().succeeded, 0);
  assert.equal(h.state().failures.length, 3, 'the two cards and the parent are all failures');
  assert.match(failureOf(h, h.root), /content/, 'the reason says there was nothing to integrate');
  assert.doesNotMatch(failureOf(h, h.root), /map on screen/, 'not the map-change reason');
  assert.equal(topics.find(t => t.title === 'Root').status, 'failed');
});

test('B5: every sub-card failed but they still have their old text: the parent integrates that old text, and each document says it is old (B6)', async () => {
  const h = await harness({ plan: goodPlan, ask: failTasks });
  for (const kid of h.kids) await h.repo.updateNote(kid.path, { summary: `SUM-${kid.path}`, detail: `OLD-${kid.path}` });
  h.select(allIds(h));
  await startRaw(h);
  await h.finished();
  assert.ok(synthOf(h), 'the integration runs on the old text');
  for (const kid of h.kids) {
    const doc = docOf(h, kid);
    assert.ok(doc.content.includes(`SUM-${kid.path}`), 'the old summary is there');
    assert.ok(doc.content.includes(rp.staleSourceNote('failed', 'en')), 'and the document says this update failed and the text is old');
  }
});

test('B6: a failed card that owns no figure is still named in the parent brief; a card that succeeded is not', async () => {
  const run = async failKid2 => {
    const h = await harness({ plan: goodPlan, ask: entry => { if (failKid2 && entry.title === 'Kid2') throw new Error('boom'); return reportFig1(entry); } });
    h.select(allIds(h));
    await startRaw(h);
    await h.finished();
    return h;
  };
  const ok = await run(false), bad = await run(true);
  const lines = (h, text) => synthOf(h).planBrief.split('\n').filter(line => line.includes(text));
  assert.equal(lines(ok, '[[Kid2]]').length, 0, 'a card that was updated is not listed as missing');
  assert.ok(lines(bad, '[[Kid2]]').length >= 1, 'the failed card is named in the parent brief');
  assert.deepEqual(lines(bad, '[[Kid1]]'), lines(ok, '[[Kid1]]'), 'the card that succeeded reads as it does when nothing failed');
  const kid2 = bad.kids[1].id;
  assert.equal(goodPlan(bad.planCalls[0]).figures.some(figure => figure.owner === kid2), false, 'Kid2 owns no figure: the naming does not come from a figure gap');
  assert.ok(docOf(bad, bad.kids[1]).content.includes(rp.staleSourceNote('failed', 'en')), 'its document carries the failure note');
  assert.equal(docOf(bad, bad.kids[0]).content.includes(rp.staleSourceNote('failed', 'en')), false);
});

test('B6: a card skipped (it became busy after the batch started) is named and marked as skipped, differently from a failed one', async () => {
  const hook = {};
  const h = await harness({ plan: goodPlan, ask: async entry => { if (entry.title === 'Kid1') hook.during?.(); return reportFig1(entry); } });
  hook.during = () => h.host.quickExpandPending.add(h.kids[1].path);
  h.select(allIds(h));
  await startRaw(h);
  await h.finished();
  assert.deepEqual(h.asks.map(e => e.title), ['Kid1', 'Root'], 'Kid2 was skipped');
  assert.ok(synthOf(h).planBrief.includes('[[Kid2]]'), 'the parent brief names the skipped card');
  const note = docOf(h, h.kids[1]).content;
  assert.ok(note.includes(rp.staleSourceNote('skipped', 'en')));
  assert.equal(note.includes(rp.staleSourceNote('failed', 'en')), false);
});

test('B6: the notes for failed, skipped and stopped differ from each other and from nothing; a written card has none', () => {
  const notes = ['failed', 'skipped', 'stopped'].map(outcome => rp.staleSourceNote(outcome, 'en'));
  assert.equal(new Set(notes).size, 3);
  const plan = { assumptions: [], figures: [], common: '', cards: [{ id: 'root', question: 'Q', points: [], needs: [], ask: '' }] };
  const briefOf = outcome => rp.buildCardBrief({ plan, cardId: 'root', titleOf: id => id.toUpperCase(), prerequisites: ['kid'], reported: new Map(), outcomes: outcome ? new Map([['kid', outcome]]) : undefined, language: 'en' });
  const lineOf = outcome => briefOf(outcome).split('\n').filter(line => line.includes('[[KID]]'));
  assert.equal(lineOf('written').length, 0);
  assert.equal(lineOf(undefined).length, 0);
  const lines = ['failed', 'skipped', 'stopped'].map(outcome => lineOf(outcome).join('|'));
  for (const line of lines) assert.ok(line, 'named');
  assert.equal(new Set(lines).size, 3, 'each outcome reads differently');
});

test('B6: stopping while a card runs: the batch is stopped and the parent is never asked', async () => {
  const hook = {};
  const h = await harness({ plan: goodPlan, ask: async (entry, signal) => { if (entry.title === 'Kid1') { hook.during(); await new Promise(resolve => { signal.addEventListener('abort', resolve); setTimeout(resolve, 200); }); } return reportFig1(entry); } });
  hook.during = () => setImmediate(() => h.view.multiResearch.stopMultiResearch());
  h.select(allIds(h));
  await startRaw(h);
  await h.finished();
  assert.equal(h.state().status, 'stopped');
  assert.equal(h.asks.some(e => e.mode === 'synthesize'), false);
});

const DETAIL_AND_SUMMARY = (h, node, text) => h.repo.updateNote(node.path, text);
/** Root with Kid1, Kid2 in the batch and Kid3 (summary and text), Kid4 (text only), Kid5 (nothing) older notes under it. */
async function olderNotes(options = {}) {
  const h = await (options.research ? raHarness : harness)({ children: 5, plan: goodPlan, ask: entry => ({ ...reportFig1(entry), summary: `SUM-${entry.title}`, detail: `NEW-${entry.title}` }), ...options.harness });
  const [, , k3, k4] = h.kids;
  await DETAIL_AND_SUMMARY(h, k3, { summary: 'SUM-OLD-3', detail: 'OLD-DETAIL-3' });
  await DETAIL_AND_SUMMARY(h, k4, { summary: '', detail: 'OLD-DETAIL-4' });
  return h;
}

test('M2: the parent reads the full text of the cards this batch wrote and only the summary of the older ones', async () => {
  const h = await olderNotes();
  h.select([h.root.id, h.kids[0].id, h.kids[1].id]);
  notices.length = 0;
  await startRaw(h);
  await h.finished();
  assert.equal(h.state().failures.length, 0, 'the check that sources did not change still passes, so the parent is written');
  assert.equal(h.state().succeeded, 3);
  assert.ok(docOf(h, h.kids[0]).content.includes('NEW-Kid1') && docOf(h, h.kids[1]).content.includes('NEW-Kid2'), 'this batch: full text');
  const k3 = docOf(h, h.kids[2]).content, k4 = docOf(h, h.kids[3]).content, k5 = docOf(h, h.kids[4]).content;
  assert.ok(k3.includes('SUM-OLD-3'), 'an older note gives its summary');
  assert.equal(k3.includes('OLD-DETAIL-3'), false, 'and not its text');
  assert.ok(k4.includes('OLD-DETAIL-4'), 'R2-2: an older note without a summary gives its text (a card that gives nothing would mislead the parent)');
  assert.notEqual(k4, k5, 'and it no longer reads as a note with nothing');
  for (const doc of docsOf(h)) assert.ok(doc.nodeId && doc.rev, `${doc.path} keeps its node id and revision for the citation link and the change check`);
});

test('M2: no older note with a text: a source whose summary changes while the parent is asked still blocks the write', async () => {
  const h = await harness({ children: 3, plan: goodPlan, ask: async entry => { if (entry.mode === 'synthesize') await h.repo.updateNote(h.kids[2].path, { summary: 'CHANGED-UNDER-US' }); return reportFig1(entry); } });
  h.select([h.root.id, h.kids[0].id, h.kids[1].id]);
  notices.length = 0;
  await startRaw(h);
  await h.finished();
  assert.ok(failureOf(h, h.root), 'the older note changed while it was read, so the parent was not written');
});

test('M2 (research all): the parent reads the full text of the cards this run wrote, the summary of the older ones', async () => {
  const h = await olderNotes({ research: true });
  for (const kid of h.kids.slice(2)) h.view.notes.get(kid.id).status = 'completed';
  notices.length = 0;
  await h.view.researchAll.startResearchAll();
  assert.ok(synthOf(h), 'the parent integrated');
  assert.ok(docOf(h, h.kids[0]).content.includes('NEW-Kid1'));
  assert.equal(docOf(h, h.kids[2]).content.includes('OLD-DETAIL-3'), false);
  assert.ok(docOf(h, h.kids[2]).content.includes('SUM-OLD-3'));
});

test('M2: an integration with no plan reads every sub-card in full, as before', async () => {
  const h = await olderNotes();
  await h.view.topicIntegration.integrateSubtree(h.root, new AbortController().signal, [], {});
  assert.ok(synthOf(h), 'asked');
  assert.ok(docOf(h, h.kids[2]).content.includes('OLD-DETAIL-3'), 'full text of an older note');
  assert.ok(docOf(h, h.kids[3]).content.includes('OLD-DETAIL-4'));
});

test('B5 (research all): every leaf failed and none had a text before: the parent is not asked and keeps its text', async () => {
  const h = await raHarness({ plan: goodPlan, ask: failTasks });
  await handWrite(h);
  // The harness's hydrate marks every card that was asked as completed, failed or not: only the parent's own check can stop it.
  const left = watchDone(h.view);
  await h.view.researchAll.startResearchAll();
  assert.equal(h.asks.some(e => e.mode === 'synthesize'), false, 'the integration is never asked');
  assert.equal(await rootDetail(h), 'HANDWRITTEN ROOT');
  assert.deepEqual(left().left, ['failed:Kid1', 'failed:Kid2', 'failed:Root']);
});

// ---- Research editor round 2, G2: R2-2 (one rule for what a card gives), R2-3 (the map's language), M-c (cards that did not run), M-d (map changed before the plan) ----
const claims = require('./support-parent-claims.cjs');
const asksOf = h => h.asks.map(e => ({ mode: e.mode, title: e.title, planBrief: e.planBrief, groups: e.groups, context: e.context }));
const claimRun = async (h, extra) => ({ asks: asksOf(h), parent: { title: 'Root', path: h.root.path, detail: await rootDetail(h), before: 'HANDWRITTEN ROOT' }, failed: h.state() ? failureOf(h, h.root) : undefined, ...extra });
const gapRun = async (h, language) => claimRun(h, { language, gap: { title: 'Kid2', path: h.kids[1].path, outcome: 'skipped', oldSummary: 'OLD-SUM-2' } });
const oldKid2 = h => h.repo.updateNote(h.kids[1].path, { summary: 'OLD-SUM-2', detail: 'OLD-DETAIL-2' });

test('R2-2: sub-cards that failed and have an old text but no summary: the parent receives that text (never an empty document) and is written', async () => {
  const h = await harness({ plan: goodPlan, ask: failTasks });
  await handWrite(h);
  for (const kid of h.kids) await h.repo.updateNote(kid.path, { summary: '', detail: `OLD-TEXT-${kid.path}` });
  h.select(allIds(h));
  await startRaw(h);
  await h.finished();
  assert.ok(synthOf(h), 'there is a text to integrate, so the parent is asked');
  for (const kid of h.kids) {
    const doc = docOf(h, kid);
    assert.ok(doc.content.includes(`OLD-TEXT-${kid.path}`), 'the old text is what is sent');
    assert.ok(doc.content.includes(rp.staleSourceNote('failed', 'en')), 'and it is marked old');
  }
});

test('R2-2: one older card with a text and no summary, none of the sub-cards failed: it is sent in full', async () => {
  const h = await olderNotes();
  h.select([h.root.id, h.kids[0].id, h.kids[1].id]);
  notices.length = 0;
  await startRaw(h);
  await h.finished();
  assert.ok(docOf(h, h.kids[3]).content.includes('OLD-DETAIL-4'), 'no summary: the text is sent');
  assert.equal(docOf(h, h.kids[4]).content.includes('OLD-DETAIL'), false, 'a card with nothing gives nothing');
});

test('R2-2: every direct card gives nothing (no summary, no text): no AI call, nothing written, a failure', async () => {
  const h = await harness({ plan: goodPlan, ask: failTasks });
  await handWrite(h);
  h.select(allIds(h));
  await startRaw(h);
  await h.finished();
  claims.assertParentNotMiswritten(await claimRun(h));
  assert.match(failureOf(h, h.root), /content/);
});

test('R2-2: the source check reads what is sent: an older card without a summary whose text changes while the parent is asked blocks the write', async () => {
  const h = await harness({ children: 3, plan: goodPlan, ask: async entry => { if (entry.mode === 'synthesize') await h.repo.updateNote(h.kids[2].path, { detail: 'CHANGED-TEXT' }); return reportFig1(entry); } });
  await h.repo.updateNote(h.kids[2].path, { summary: '', detail: 'OLD-TEXT-3' });
  h.select([h.root.id, h.kids[0].id, h.kids[1].id]);
  await startRaw(h);
  await h.finished();
  assert.ok(docOf(h, h.kids[2]).content.includes('OLD-TEXT-3'));
  assert.ok(failureOf(h, h.root), 'its text changed after the read: not written');
});

for (const [ui, mapLanguage] of [['en', 'ja'], ['ja', 'zh-TW'], ['zh-TW', 'en']]) {
  test(`R2-3: interface ${ui}, map written in ${mapLanguage}: the parent of a multi-selection is written in the map language, like its cards`, async () => {
    const h = await harness({ plan: goodPlan, ask: reportFig1 });
    h.host.settings.language = ui;
    h.view.map.outputLanguage = mapLanguage;
    await oldKid2(h);
    h.view.plugin.quickExpandPending.add(h.kids[1].path);
    h.select(allIds(h));
    await startRaw(h);
    await h.finished();
    assert.equal(synthOf(h).context.outputLanguage, mapLanguage);
    for (const entry of h.asks.filter(e => e.mode === 'task')) assert.equal(entry.context.outputLanguage, mapLanguage);
  });
  test(`R2-3: interface ${ui}, map written in ${mapLanguage}: the parent of research all is written in the map language too`, async () => {
    const h = await raHarness({ plan: goodPlan, ask: reportFig1 });
    h.host.settings.language = ui;
    h.view.map.outputLanguage = mapLanguage;
    await h.view.researchAll.startResearchAll();
    assert.equal(synthOf(h).context.outputLanguage, mapLanguage);
    for (const entry of h.asks.filter(e => e.mode === 'task')) assert.equal(entry.context.outputLanguage, mapLanguage);
  });
}

test('R2-3: an integration with no plan keeps the interface language, as before', async () => {
  const h = await harness({ children: 1, plan: goodPlan, ask: reportFig1 });
  h.host.settings.language = 'ja';
  h.view.map.outputLanguage = 'zh-TW';
  await h.view.topicIntegration.integrateSubtree(h.root, new AbortController().signal, [], {});
  assert.equal(synthOf(h).context.outputLanguage, 'ja');
});

test('shared claims, multi-selection: a card that did not run (busy after the plan) leaves the parent unmiswritten, named, marked old, in the map language', async () => {
  const hook = {};
  const h = await harness({ plan: goodPlan, ask: async entry => { if (entry.title === 'Kid1') hook.during?.(); return reportFig1(entry); } });
  hook.during = () => h.host.quickExpandPending.add(h.kids[1].path);
  h.host.settings.language = 'en';
  h.view.map.outputLanguage = 'ja';
  await handWrite(h);
  await oldKid2(h);
  h.select(allIds(h));
  await startRaw(h);
  await h.finished();
  claims.assertParentWithGap(await gapRun(h, 'ja'));
});

test('shared claims, multi-selection: nothing for the parent to read: not miswritten', async () => {
  const h = await harness({ plan: goodPlan, ask: failTasks });
  await handWrite(h);
  h.select(allIds(h));
  await startRaw(h);
  await h.finished();
  claims.assertParentNotMiswritten(await claimRun(h));
});

test('M-c (research all): a leaf that became busy while the plan was made is skipped: the parent brief names it and its old summary is marked old, in the map language', async () => {
  const box = {};
  const h = await raHarness({ plan: r => { box.h.host.quickExpandPending.add(box.h.kids[1].path); return goodPlan(r); }, ask: reportFig1 });
  box.h = h;
  h.view.map.outputLanguage = 'ja';
  await handWrite(h);
  await oldKid2(h);
  await h.view.researchAll.startResearchAll();
  claims.assertParentWithGap(await gapRun(h, 'ja'));
});

test('shared claims, research all: nothing for the parent to read: not miswritten', async () => {
  const h = await raHarness({ plan: goodPlan, ask: failTasks });
  await handWrite(h);
  await h.view.researchAll.startResearchAll();
  claims.assertParentNotMiswritten({ ...(await claimRun(h)), failed: 'research all counts it in its notice' });
});

test('M-d: another map is shown while the usage notice is open (before the plan starts): no plan, no research, nothing written', async () => {
  const h = await harness({ plan: goodPlan, ask: reportFig1 });
  await otherMap(h);
  await handWrite(h);
  h.host.confirmAiUsage = async (_m, run) => { await h.view.openMap(MAP_B); await run(); return true; };
  h.select(allIds(h));
  await startRaw(h);
  await h.finished();
  assert.equal(h.planCalls.length, 0, 'no plan is made');
  assert.equal(h.asks.length, 0, 'no card is researched on its raw direction, no parent rewritten');
  assert.equal(await rootDetail(h), 'HANDWRITTEN ROOT');
});

// The user's own Detail text in a planned run: a Detail that is not exactly what the AI last wrote gets new findings on top and
// stays (core/detail-ai-hash.ts). The matrix over kinds of text is in steps-detail-user-text.cjs.
const rawOf = (h, node) => h.contents.get(node.path);
const hashOf = (h, node) => /^detail-ai-hash: (.*)$/m.exec(rawOf(h, node))?.[1];
const synthModes = h => h.asks.filter(e => e.mode === 'synthesize').map(e => e.updateMode);
/** A Detail the AI wrote (the mark every AI write carries). */
const aiDetail = (h, node, detail, summary = 'AI-S') => h.repo.updateNote(node.path, { summary, detail, aiDetail: 'rewrite' });
const HAND = ['Mine one, a handwritten paragraph without any figure.', 'Mine two, also handwritten and plain.'];
/** A top reply is read by its sections: text without a heading is not written (as on origin/main). */
const inSection = text => `### Core conclusions\n\n${text}`;
const countOf = (text, part) => text.split(part).length - 1;

test('H2 a: a planned merge parent whose reply omits a handwritten paragraph runs as top and keeps its exact text', async () => {
  const h = await keepHarness({ detail: HAND.join('\n\n'), reply: inSection('NEW-ROOT-TEXT') });
  await h.run();
  assert.deepEqual(synthModes(h), ['top']);
  assert.ok(synthOf(h).planBrief);
  assert.ok((await rootDetail(h)).includes('NEW-ROOT-TEXT'));
  assert.ok((await rootDetail(h)).includes(HAND.join('\n\n')));
});

test('H2 b: the same through planned research all with an unset style', async () => {
  const h = await keepHarness({ research: true, detail: HAND.join('\n\n') });
  await h.run();
  assert.deepEqual(synthModes(h), ['top']);
  assert.ok((await rootDetail(h)).includes(HAND.join('\n\n')));
});

test('H2 c: a second run neither loses nor duplicates the handwritten text', async () => {
  const h = await keepHarness({ detail: HAND.join('\n\n') });
  await h.run();
  h.reply = inSection('NEW-ROOT-TEXT-TWO');
  await h.run();
  assert.deepEqual(synthModes(h), ['top', 'top']);
  for (const paragraph of HAND) assert.equal(countOf(rawOf(h, h.root), paragraph), 1, paragraph);
  assert.ok((await rootDetail(h)).includes('NEW-ROOT-TEXT-TWO'));
});

test('H2 d: in a pure AI note, an AI block the next reply drops is gone', async () => {
  const h = await keepHarness({ detail: '' });
  await h.run();
  h.reply = 'NEW-ROOT-SECOND';
  await h.run();
  assert.deepEqual(synthModes(h), ['merge', 'merge']);
  assert.equal((await rootDetail(h)).includes('NEW-ROOT-TEXT'), false);
  assert.ok((await rootDetail(h)).includes('NEW-ROOT-SECOND'));
});

test('H2 e: a note without a hash keeps every block once, even one that looks AI-written, and gets no hash', async () => {
  const old = `${HAND.join('\n\n')}\n\n- a list\n- of two lines`;
  const h = await keepHarness({ detail: old });
  assert.equal(hashOf(h, h.root), undefined, 'a hand write is no AI write');
  for (const text of ['NEW-ROOT-TEXT', 'NEW-ROOT-TEXT-TWO']) {
    h.reply = text;
    await h.run();
    assert.equal(countOf(await rootDetail(h), old), 1, text);
    assert.equal(hashOf(h, h.root), undefined);
  }
});

test('H2 f: a handwritten block the reply repeats is still the user\'s on the next run', async () => {
  const h = await keepHarness({ detail: HAND.join('\n\n'), reply: `NEW-ROOT-TEXT\n\n${HAND[0]}` });
  await h.run();
  h.reply = 'NEW-ROOT-TEXT-TWO';
  await h.run();
  assert.deepEqual(synthModes(h), ['top', 'top']);
  assert.ok((await rootDetail(h)).includes(HAND.join('\n\n')));
});

/** The same scenario with the program's mark removed (what a write gives on origin/main): the Detail must be identical. */
async function detailWithoutMark(make, run) {
  const h = await make();
  for (const name of ['updateNoteGuarded', 'updateNote']) {
    const original = h.repo[name].bind(h.repo);
    h.repo[name] = (path, { aiDetail: _mark, ...patch }, ...rest) => original(path, patch, ...rest);
  }
  await run(h);
  return rootDetail(h);
}

test('H2 g: top mode, explicit rewrite and unplanned writes give the Detail they gave before', async () => {
  const cases = [
    { name: 'top', make: () => keepHarness({ detail: HAND.join('\n\n'), style: { updateMode: 'top' } }), run: async h => h.run() },
    { name: 'rewrite', make: () => keepHarness({ detail: HAND.join('\n\n') }), run: async h => { h.select(allIds(h)); await startRaw(h, { rewrite: true }); await h.finished(); } },
    { name: 'unplanned', make: () => keepHarness({ detail: HAND.join('\n\n') }), run: async h => { await h.view.topicIntegration.integrateSubtree(h.root, new AbortController().signal, [], {}); } }
  ];
  for (const item of cases) {
    const h = await item.make();
    await item.run(h);
    assert.ok(h.asks.some(e => e.mode === 'synthesize'), `${item.name}: the parent was written`);
    // The backup name in the log line holds the time of day: the two runs may be in different seconds.
    const timeless = text => text.replace(/\b\d{6}\b/g, 'HHMMSS');
    assert.equal(timeless(await rootDetail(h)), timeless(await detailWithoutMark(item.make, item.run)), item.name);
    assert.equal(!!hashOf(h, h.root), item.name !== 'top', `${item.name}: a rewrite records the hash, top over handwriting does not`);
  }
});

test('H2 h: undo and redo of a planned write restore the Detail and the hash', async () => {
  const h = await keepHarness({ detail: '' });
  await aiDetail(h, h.root, 'AI first text.');
  const first = [await rootDetail(h), hashOf(h, h.root)];
  await h.run();
  const second = [await rootDetail(h), hashOf(h, h.root)];
  assert.ok(first[1] && second[1] && first[1] !== second[1]);
  const entry = h.view.history.undoEntry;
  await entry.undo();
  assert.deepEqual([await rootDetail(h), hashOf(h, h.root)], first);
  await entry.redo();
  assert.deepEqual([await rootDetail(h), hashOf(h, h.root)], second);
});

test('H2 i: a planned merge of a researched, not integrated child card is protected too', async () => {
  const h = await keepHarness({ detail: HAND.join('\n\n') });
  await h.repo.updateNote(h.kids[0].path, { summary: 'OLD-K', detail: 'Kid handwritten paragraph, plain.' });
  h.kidReply = entry => inSection(`NEW-${entry.title}`);
  await h.run();
  const kid = h.asks.find(e => e.mode === 'task' && e.title === 'Kid1');
  assert.ok(kid.planBrief, 'planned');
  assert.equal(kid.updateMode, 'top');
  const { detail } = await h.repo.readNote(h.kids[0].path);
  assert.ok(detail.includes('NEW-Kid1') && detail.includes('Kid handwritten paragraph, plain.'), detail);
});

test('H2 edge: the interface language changes between two runs: the handwriting stays, and a pure AI note is still pure', async () => {
  for (const pure of [true, false]) {
    const h = await keepHarness({ detail: pure ? '' : HAND.join('\n\n') });
    await h.run();
    h.host.settings.language = 'zh-TW';
    await h.run();
    assert.deepEqual(synthModes(h), pure ? ['merge', 'merge'] : ['top', 'top']);
    if (!pure) for (const text of HAND) assert.equal(countOf(await rootDetail(h), text), 1, text);
  }
});

test('H2 edge: a fence with a "## " line and the same paragraph twice stay whole, as often as they were', async () => {
  const fence = '```md\n## inside the fence\n\n## also inside\n```';
  const old = `### Mine\n\n${fence}\n\nTwice, plain.\n\nTwice, plain.`;
  const h = await keepHarness({ detail: old });
  for (const text of ['AI one', 'AI two']) {
    h.reply = text;
    await h.run();
    assert.equal(countOf(await rootDetail(h), old), 1, text);
  }
});

for (const style of ['builtin:general', undefined]) {
  test(`H2 style ${style ?? 'the default (AI suggested)'}: a handwritten note keeps its text whole and its own sections get nothing inserted; the findings go on top`, async () => {
    const old = '### Mine\n\nMy own paragraph.\n\n### Notes\n\nMore of mine.';
    const h = await keepHarness({ detail: old });
    if (style) h.host.settings.noteStyleByKind = { topic: style };
    h.reply = 'AI one';
    await h.run();
    const detail = await rootDetail(h);
    assert.equal(countOf(detail, old), 1, detail);
    assert.ok(detail.includes('AI one'), detail);
    assert.ok(detail.indexOf('AI one') < detail.indexOf('### Mine'), 'the findings sit above the writer\'s sections');
  });
}

// D14 b: a planned run carries the old sources as links only, never the old sentence with its old figures.
const OLD_WITH_FIGURES = 'Old sentence: revenue was 42M last year [Report A](https://old.example/a)[^1].\n\n[^1]: Annual report, revenue 42M, https://old.example/report';
test('D14 b: a planned parent write carries the links of its old sources, not the old sentence or footnote text with its figures; an unplanned one is unchanged', async () => {
  const planned = await keepHarness({ detail: '' });
  await aiDetail(planned, planned.root, OLD_WITH_FIGURES);
  await planned.run();
  assert.deepEqual(synthModes(planned), ['merge']);
  const detail = await rootDetail(planned);
  assert.match(detail, /https:\/\/old\.example\/a/);
  assert.match(detail, /https:\/\/old\.example\/report/);
  assert.equal(detail.includes('revenue was 42M'), false, detail);
  assert.equal(detail.includes('revenue 42M'), false, detail);
  const unplanned = await keepHarness({ detail: OLD_WITH_FIGURES });
  await unplanned.view.topicIntegration.integrateSubtree(unplanned.root, new AbortController().signal, [], { keepUpdateMode: true });
  const before = await rootDetail(unplanned);
  assert.match(before, /revenue was 42M last year \[Report A\]/, 'the unplanned write carries the sentence as before');
  assert.match(before, /Annual report, revenue 42M/);
});
test('D14 b: a planned "AI suggested" research puts back the links it dropped, never the old line with its figure', async () => {
  const detail = '### Findings\n\nOld sentence: revenue was 42M last year [Report A](https://old.example/a).\n\n### Sources\n\n- https://old.example/a';
  const h = await keepHarness({ detail: '' });
  await aiDetail(h, h.kids[0], detail);
  const original = h.view.cardContext.detailTemplateFor.bind(h.view.cardContext);
  h.view.cardContext.detailTemplateFor = async (...args) => {
    const style = await original(...args);
    return { ...style, contextFields: { ...style.contextFields, aiSections: 'general' } };
  };
  await h.run();
  const kid = h.asks.find(e => e.mode === 'task' && e.title === 'Kid1');
  assert.deepEqual([kid.context.aiSections, kid.updateMode], ['general', 'merge'], 'the run really is the AI suggested one');
  const { detail: after } = await h.repo.readNote(h.kids[0].path);
  assert.match(after, /NEW-Kid1/);
  assert.match(after, /https:\/\/old\.example\/a/);
  assert.equal(after.includes('42M'), false, after);
});

test('H3: the planned AI contexts get the whole Detail (research, integration, sub-card text)', async () => {
  const h = await keepHarness({ detail: 'ROOT-MAIN\n\n### Mine\n\nROOT-MINE' });
  await h.repo.updateNote(h.kids[0].path, { summary: '', detail: 'KID-MAIN\n\n### Mine\n\nKID-MINE' });
  h.kidReply = entry => inSection(`NEW-${entry.title}`);
  await h.run();
  assert.equal(h.asks.find(e => e.title === 'Kid1').context.detail, 'KID-MAIN\n\n### Mine\n\nKID-MINE');
  assert.equal(synthOf(h).context.detail, 'ROOT-MAIN\n\n### Mine\n\nROOT-MINE');
  const child = docOf(h, h.kids[0]).content;
  for (const part of ['NEW-Kid1', 'KID-MAIN', 'KID-MINE']) assert.ok(child.includes(part), child);
});

test('H3: what a card gives its parent follows its whole Detail', () => {
  const { childContribution } = load('core/integration-content.ts');
  for (const written of [true, false]) {
    assert.equal(childContribution({ summary: '', detail: ' ' }, written), 'none');
    assert.equal(childContribution({ summary: 'S', detail: '' }, written), 'summary');
    assert.equal(childContribution({ summary: 'S', detail: 'text' }, written), written ? 'full' : 'summary');
    assert.equal(childContribution({ summary: '', detail: 'text' }, written), written ? 'full' : 'detail');
  }
});

test('H3: a Detail the real chart write re-formats is still the AI\'s; undo and redo put the hash back with it', async () => {
  const h = await keepHarness({ detail: '' });
  const { guardInlineHtmlLinks } = load('ai/markdown-blocks.ts');
  const line = 'AI <sup><https://example.test/a></sup> end.';
  assert.notEqual(guardInlineHtmlLinks(line), line, 'the format step changes such a line');
  await aiDetail(h, h.root, `AI text.\n\n${line}`);
  const saved = await h.repo.readNote(h.root.path), jobs = [];
  h.host.addChartsAfterWrite = job => jobs.push(job);
  delete h.view.noteRecord.queueCharts;
  h.view.noteRecord.queueCharts({ path: h.root.path, saved, context: { title: 'Root' }, detail: saved.detail, model: 'gpt-6-luna', language: 'en' });
  h.view.noteRecord.queueCharts = () => {};
  assert.equal(await jobs[0].apply(saved.detail.replace('AI text.', 'AI text.\n\n```mermaid\nflowchart LR\n  A --> B\n```')), true);
  const charted = await h.repo.readNote(h.root.path);
  assert.ok(charted.detail.includes('A --> B') && charted.detail.includes(guardInlineHtmlLinks(line)), charted.detail);
  const entry = h.view.history.undoEntry;
  await entry.undo();
  const undone = await h.repo.readNote(h.root.path);
  assert.deepEqual([undone.detail, undone.detailAiHash], [saved.detail, saved.detailAiHash]);
  await entry.redo();
  assert.equal((await h.repo.readNote(h.root.path)).detailAiHash, charted.detailAiHash);
  await h.run();
  assert.deepEqual(synthModes(h), ['merge']);
  assert.equal((await rootDetail(h)).includes('AI text.'), false);
});

// A card's picture search can take minutes: what rests on the card goes on once its note is saved and proofread.
const PIC = { title: 'Pic', url: 'https://img.example.org/kid1.jpg', source: 'https://example.org/kid1' };
/** Kid1's picture search stays open until `release`; every other card finds nothing. */
const holdKid1Picture = h => {
  let release;
  const held = new Promise(resolve => (release = resolve));
  const searched = [];
  h.host.imagePorts = {
    search: async query => { searched.push(query); if (!query.includes('Kid1')) return []; await held; return [PIC]; },
    probe: async found => found,
    timeoutMs: () => 60_000
  };
  return { searched, release };
};
const startPictures = h => h.view.multiResearch.startMultiResearch({ requirements: RAW, researchMode: 'local', researchDepth: 'normal', imageSearch: true }, undefined, undefined, undefined, undefined, undefined, undefined, undefined, { userWords: [] });

test('a dependant and the parent do not wait for a picture search; the picture is written after them', async () => {
  const h = await harness({ plan: goodPlan, ask: reportFig1 });
  const picture = holdKid1Picture(h);
  h.select(allIds(h));
  await startPictures(h);
  await until(() => h.asks.some(e => e.title === 'Root'));
  assert.match(h.asks.find(e => e.title === 'Kid2').planBrief, /42/, 'the dependant has the figure of the card whose picture is still searched for');
  const rootPath = h.root.path;
  await until(() => (h.contents.get(rootPath) ?? '').includes('\nD'));
  assert.ok(!h.contents.get(h.kids[0].path).includes(PIC.url), 'no picture yet');
  picture.release();
  await h.finished();
  assert.equal(h.state().succeeded, 3);
  assert.equal(h.state().failures.length, 0);
  assert.ok(h.contents.get(h.kids[0].path).includes(PIC.url), 'the picture still lands in its note');
});

test('a picture found while the parent is written waits for the parent: neither write is lost', async () => {
  let finishRoot;
  const rootAsked = new Promise(resolve => (finishRoot = resolve));
  let picture;
  const h = await harness({
    plan: goodPlan,
    ask: async entry => {
      if (entry.title !== 'Root') return reportFig1(entry);
      picture.release();
      await rootAsked;
      return { summary: 'ROOT', detail: 'ROOT-TEXT', visualReferences: [], suggestions: [] };
    }
  });
  picture = holdKid1Picture(h);
  h.select(allIds(h));
  await startPictures(h);
  await until(() => h.asks.some(e => e.title === 'Root'));
  for (let i = 0; i < 20; i++) await new Promise(resolve => setImmediate(resolve));
  assert.ok(!h.contents.get(h.kids[0].path).includes(PIC.url), 'held while the parent reads the note');
  finishRoot();
  await h.finished();
  assert.equal(h.state().failures.length, 0);
  assert.ok(h.contents.get(h.root.path).includes('ROOT-TEXT'), 'the parent is written');
  assert.ok(h.contents.get(h.kids[0].path).includes(PIC.url), 'then the picture');
});
