// 研究總編輯 P3b: the research plan wired into a multi-select batch, the conversation's batches and the retries, over the real
// view with a fake vault. The plan service is a fake that records its calls (or the real service over a fake runner).
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { load, fixture, DEFAULT_SETTINGS, obsidian, withExpansionCoordinator, until, attachTopicRuns, core } = require('./support.cjs');

const MAP = 'Agent Workspace/Topics/map-a/Map.md';
const KEY = `multi-research:${MAP}`;
const MAP_B = 'Agent Workspace/Topics/map-b/Map.md';
const RAW = 'RAW-DIRECTION-TEXT';
const plain = value => JSON.parse(JSON.stringify(value));
const notices = [];

/** Map: R with children C1..Cn; optional second tree S with one child T. Every card is an unresearched idea. */
async function harness({ children = 2, extraTree = false, plan, ask } = {}) {
  const { repo, app, contents } = fixture('en');
  const mapDoc = { id: 'map-a', title: 'map-a', version: 1, nodes: [], viewport: { x: 0, y: 0, zoom: 1 } };
  await repo.ensureTopicFolders('Agent Workspace/Topics/map-a');
  await app.vault.create(MAP, core.serializeMap(mapDoc));
  const make = async (title, parent) => {
    const node = await repo.createNote(title, 'gpt-6-luna', mapDoc, MAP, 'workspace');
    if (parent) node.parentId = parent.id;
    mapDoc.nodes.push(node);
    return node;
  };
  const root = await make('Root');
  const kids = [];
  for (let i = 1; i <= children; i++) kids.push(await make(`Kid${i}`, root));
  let other, otherKid;
  if (extraTree) { other = await make('Other'); otherKid = await make('OtherKid', other); }
  await repo.saveMap(MAP, mapDoc);
  const asks = [], planCalls = [], order = [];
  let active = 0, peak = 0;
  const researchPlan = { plan: async (request, signal) => {
    order.push('plan'); planCalls.push(request);
    const made = await plan(request, signal, planCalls.length);
    // The plan takes a while: a research call that starts before 'plan-done' started without waiting for it.
    await new Promise(resolve => setImmediate(resolve));
    order.push('plan-done');
    return made;
  } };
  const host = withExpansionCoordinator({
    repo, settings: { ...DEFAULT_SETTINGS, language: 'en', cliModel: 'gpt-6-luna', cliReasoning: 'low' }, running: new Set(),
    pendingSuggestions: new Map(), pendingResearchOptions: new Map(), rebuildDerivedData: async () => {},
    recordFailure: (_label, error) => String(error?.message ?? error), views: () => [],
    mutate: async work => work(),
    closeStaleDetails() {},
    confirmAiUsage: async (_model, run) => { await run(); return true; },
    currentModelChoice: () => ({ model: 'gpt-6-luna', reasoning: 'low' }),
    researchPlan,
    researchProgress: { get: () => undefined, begin() {}, newAttempt() {}, stage() {}, preview() {}, markSlow() {}, end() {} },
    askModel: async (context, model, reasoning, signal, _exchange, accepted) => {
      accepted?.();
      const entry = { mode: context.mode, title: context.title, task: context.task, planBrief: context.planBrief, names: context.planFigureNames, updateMode: context.updateMode, groups: context.referenceGroups, context };
      order.push(`ask:${context.title}`);
      asks.push(entry);
      active++; peak = Math.max(peak, active);
      try {
        await new Promise(resolve => setImmediate(resolve));
        if (ask) return await ask(entry, signal);
        return { summary: 'S', detail: 'D', visualReferences: [], suggestions: [] };
      } finally { active--; }
    }
  });
  repo.settings = host.settings;
  const { VisualAgentMapView } = load('main.ts', { obsidian: { ...obsidian, Notice: class { constructor(message) { notices.push(message); } } } });
  const view = new VisualAgentMapView({ app }, attachTopicRuns(host));
  Object.assign(view, { path: MAP, map: mapDoc, contentEl: { querySelector: () => null }, render() {}, hydrate: async () => {}, ancestorContext: async () => '', queueCharts() {} });
  view.notes = new Map(mapDoc.nodes.map(node => [node.id, { title: node.path.split('/').pop().replace(/\.md$/, ''), summary: '', status: 'idea', detail: '' }]));
  const state = () => host.expansionBatches.get(KEY);
  const finished = () => until(() => state()?.status && state().status !== 'running');
  const select = ids => view.selection.replaceMulti(ids);
  return { view, host, repo, app, root, kids, other, otherKid, asks, planCalls, order, peak: () => peak, state, finished, select, contents, researchPlan };
}

/** A plan that covers every batch card: Kid1 owns "Fig1"; Kid2 needs Kid1; the card with an ask text carries the url. */
const goodPlan = request => ({
  assumptions: [{ name: 'Rate', value: '5%', from: 'user' }],
  figures: [{ name: 'Fig1', owner: request.nodes.find(n => n.title === 'Kid1')?.id ?? 'none' }],
  common: 'Plain tone',
  cards: request.nodes.filter(n => n.role !== 'outside').map(n => ({
    id: n.id, question: `Q ${n.title}`, points: ['p'], ask: n.title === 'Kid1' ? 'read https://example.com/page' : '',
    needs: n.title === 'Kid2' ? [request.nodes.find(m => m.title === 'Kid1').id] : []
  }))
});
const reportFig1 = entry => ({ summary: 'S', detail: 'D', visualReferences: [], suggestions: [], ...(entry.names?.includes('Fig1') ? { figures: [{ name: 'Fig1', value: '42', note: 'from kid1' }] } : {}) });
const allIds = h => [h.root.id, ...h.kids.map(k => k.id)];
const startRaw = (h, extra = {}) => h.view.startMultiResearch({ requirements: RAW, researchMode: 'local', researchDepth: 'normal', imageSearch: false, ...extra }, undefined, undefined, undefined, undefined, undefined, undefined, undefined, { userWords: ['user said https://example.com/page'] });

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
  await h.view.startMultiResearch({ requirements: REQ, researchMode: 'local', researchDepth: 'normal', imageSearch: false }, undefined, undefined, undefined, undefined, undefined, undefined, undefined, { userWords: [] });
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
  await h.view.startMultiResearch({ requirements: REQ, researchMode: 'local', researchDepth: 'normal', imageSearch: false }, undefined, undefined, undefined, undefined, undefined, undefined, undefined, { userWords: [] });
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
  await h.view.startMultiResearch({ requirements: RAW, researchMode: 'local', researchDepth: 'normal', imageSearch: false }, undefined, undefined, undefined, undefined, topic => topics.push(topic), undefined, undefined, { userWords: [] });
  await h.finished();
  assert.equal(h.state().succeeded, 2);
  assert.equal(h.state().failures.length, 1);
  assert.equal(topics.find(t => t.title === 'Root').status, 'failed');
  const kept = h.host.topicRuns.syntheses(h.view).topics.get(h.root.path);
  assert.ok(kept, 'the failed integration is kept for a retry');
  assert.equal('planBrief' in kept.options, false, 'the options kept for a retry have no brief');
  assert.equal(h.view.planBriefs.size, 0, 'the brief is dropped when the run ends');
});

test('rewrite writes the parent whole; without it the parent keeps the update mode the user set (never turned into fresh); the brief is not kept in the task options', async () => {
  for (const rewrite of [true, false]) {
    const h = await harness({ plan: goodPlan });
    h.select(allIds(h));
    await startRaw(h, rewrite ? { rewrite: true } : {});
    await h.finished();
    const synth = h.asks.find(e => e.mode === 'synthesize');
    assert.ok(synth, 'the parent integrated');
    assert.equal(synth.updateMode, rewrite ? 'fresh' : 'merge', rewrite ? 'rewrite writes whole' : 'no rewrite keeps the update mode the user has (merge when none is set)');
  }
});

test('a parent of a batch runs the update mode the user chose (top), and rewrite still writes it whole', async () => {
  for (const rewrite of [false, true]) {
    const h = await harness({ plan: goodPlan });
    const original = h.view.detailTemplateFor.bind(h.view);
    h.view.detailTemplateFor = async (...args) => ({ ...(await original(...args)), updateMode: 'top' });
    h.select(allIds(h));
    await startRaw(h, rewrite ? { rewrite: true } : {});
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
  await h.view.startMultiResearch({ requirements: RAW, researchMode: 'local', researchDepth: 'normal', imageSearch: false }, undefined, undefined, o => outcomes.push(o), undefined, topic => topics.push(topic), undefined, undefined, { userWords: [] });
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
  h.view.stopMultiResearch();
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
  assert.equal(h.view.planningBatches.has(KEY), true);
  await h.view.onClose().catch(() => {});
  await run.catch(() => {});
  await h.finished();
  assert.equal(seen.aborted, true);
  assert.equal(h.asks.length, 0);
  assert.equal(h.view.planningBatches.size, 0);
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
  h.view.aiLockReason = (_kind, ids) => (ids.includes(h.kids[1].id) ? 'locked' : undefined);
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

test('one card left on a retry is not planned and runs on the original requirements', async () => {
  const h = await harness({ plan: goodPlan });
  h.select(allIds(h));
  await startRaw(h);
  await h.finished();
  h.asks.length = 0;
  h.planCalls.length = 0;
  h.host.expansionBatches.delete(KEY);
  await h.view.retryWithOtherProvider([h.kids[0]], 'claude:sonnet', KEY);
  await h.finished();
  assert.equal(h.planCalls.length, 0, 'a single card is not planned');
  assert.equal(h.asks.length, 1);
  assert.ok(h.asks[0].task.includes(RAW), 'the original requirements are used');
  assert.equal(h.asks[0].planBrief, undefined);
});

test('a retry of two cards plans again with the original requirements and the kept words', async () => {
  const h = await harness({ plan: goodPlan });
  h.select(allIds(h));
  await startRaw(h);
  await h.finished();
  h.planCalls.length = 0;
  h.host.expansionBatches.delete(KEY);
  await h.view.retryWithOtherProvider(h.kids, 'claude:sonnet', KEY);
  await h.finished();
  assert.equal(h.planCalls.length, 1);
  assert.equal(h.planCalls[0].requirements, RAW);
  assert.deepEqual(plain(h.planCalls[0].userWords), ['user said https://example.com/page']);
});

test('two trees plan once each; a tree with one card is left unplanned', async () => {
  const h = await harness({ extraTree: true, plan: goodPlan });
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
  assert.deepEqual(h.view.chatUserWords(), ['one', 'two', 'three']);
});

// ---- P3c: research all ----
const RA_KEY = `research-all-leaves:${MAP}`;
const raFinished = h => until(() => h.state2()?.status && h.state2().status !== 'running');
async function raHarness(options) {
  const h = await harness(options);
  h.view.readMapSourceGroups = async () => [];
  // The fake vault write does not move the view's notes: hydrate marks the cards that were researched or integrated as completed.
  h.view.hydrate = async () => {
    for (const entry of h.asks) for (const [id, note] of h.view.notes) if (note.title === entry.title) note.status = 'completed';
  };
  h.state2 = () => h.host.expansionBatches.get(RA_KEY);
  h.restore = () => {};
  return h;
}
const lastNotice = () => String(notices.at(-1));

test('research all: one plan before any research, the leaf batch does not plan again, the parent integrates last with its brief, the session is ended', async () => {
  const h = await raHarness({ plan: goodPlan, ask: reportFig1 });
  try {
    notices.length = 0;
    await h.view.startResearchAll();
    assert.equal(h.planCalls.length, 1, 'the plan is made once for the whole run');
    assert.equal(h.order[0], 'plan');
    assert.ok(h.order.indexOf('plan-done') < h.order.findIndex(entry => entry.startsWith('ask:')), 'the plan is finished before any research call');
    assert.equal(h.planCalls[0].requirements, '');
    assert.deepEqual(h.asks.map(e => `${e.mode}:${e.title}`), ['task:Kid1', 'task:Kid2', 'synthesize:Root']);
    assert.match(h.asks.find(e => e.title === 'Kid2').planBrief, /42/, 'the dependant gets the owner value');
    assert.ok(h.asks.at(-1).planBrief.includes('Q Root'), 'the parent integration carries its brief');
    assert.match(lastNotice(), /3 done, 0 skipped, 0 failed/);
  } finally { h.restore(); }
});

test('research all: a planned parent keeps the update mode the user has (a style that sets none is merge, not whole; H2 keeps the handwriting)', async () => {
  const h = await raHarness({ plan: goodPlan, ask: reportFig1 });
  try {
    await h.view.startResearchAll();
    assert.equal(h.asks.find(e => e.mode === 'synthesize').updateMode, 'merge');
  } finally { h.restore(); }
});

test('research all: the plan fails twice: no research, no integration, the covered cards are failed, the reason is told', async () => {
  const rp = load('core/research-plan-service.ts');
  const h = await raHarness({ plan: () => assert.fail('replaced') });
  try {
    h.host.researchPlan = new rp.ResearchPlanService(async () => { throw new Error('plan runner down'); });
    notices.length = 0;
    await h.view.startResearchAll();
    assert.equal(h.asks.length, 0);
    assert.ok(notices.some(text => String(text).includes('plan runner down')), 'the reason is shown');
    assert.match(lastNotice(), /0 done, 0 skipped, 3 failed/);
  } finally { h.restore(); }
});

test('research all: stopped while the plan is made: stopped, no research', async () => {
  let seen;
  const h = await raHarness({ plan: (_request, signal) => new Promise((_resolve, reject) => { seen = signal; signal.addEventListener('abort', () => reject(Object.assign(new Error('stopped'), { code: 'stopped' }))); }) });
  try {
    notices.length = 0;
    const run = h.view.startResearchAll();
    await until(() => seen);
    h.view.stopResearchAll();
    await run;
    assert.equal(h.asks.length, 0);
    assert.match(lastNotice(), /stopped: 0 done, 0 skipped, 0 failed/);
  } finally { h.restore(); }
});

test('research all: closing the view while the plan is made: no research', async () => {
  let seen;
  const h = await raHarness({ plan: (_request, signal) => new Promise((_resolve, reject) => { seen = signal; signal.addEventListener('abort', () => reject(Object.assign(new Error('stopped'), { code: 'stopped' }))); }) });
  try {
    const run = h.view.startResearchAll();
    await until(() => seen);
    await h.view.onClose().catch(() => {});
    await run;
    assert.equal(seen.aborted, true);
    assert.equal(h.asks.length, 0);
  } finally { h.restore(); }
});

test('research all: a tree with one card is not planned and runs as before; a second tree with several is planned', async () => {
  const h = await raHarness({ children: 2, extraTree: true, plan: goodPlan, ask: reportFig1 });
  try {
    // OtherKid is researched already: its parent is the only card of that tree (one integrating parent).
    h.view.notes.get(h.otherKid.id).status = 'completed';
    await h.view.startResearchAll();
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
    await h.view.startResearchAll();
    assert.ok(h.order.indexOf('confirm') < h.order.indexOf('plan'), 'confirm first');
  } finally { h.restore(); }
});

test('research all: a usage notice that is refused starts nothing and plans nothing', async () => {
  const h = await raHarness({ plan: goodPlan, ask: reportFig1 });
  try {
    h.host.confirmAiUsage = async () => false;
    notices.length = 0;
    await h.view.startResearchAll();
    assert.equal(h.planCalls.length, 0);
    assert.equal(h.asks.length, 0);
  } finally { h.restore(); }
});

// ---- F2: the map on screen changes during a batch (B1) ----
/** A second map in the same vault: shown through the real openMap by `showOther`, and the first one again by `showFirst`. */
async function otherMap(h) {
  // What the real openMap touches beyond the vault: the workspace layout and the host's model and run lists.
  h.app.workspace = h.app.workspace ?? { requestSaveLayout() {} };
  Object.assign(h.host, { argumentRuns: { isRunning: () => false }, availableModels: () => [], isNoteTaskBusy: () => false, modelLabel: model => model, refreshModelDiscovery() {}, subscribeModelDiscovery: () => () => {} });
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
    await h.view.startMultiResearch({ requirements: RAW, researchMode: 'local', researchDepth: 'normal', imageSearch: false, referenceGroups: [SRC] }, undefined, undefined, undefined, undefined, topic => topics.push(topic), undefined, undefined, { userWords: [] });
    await h.finished();
    assert.deepEqual(h.asks.map(e => `${e.mode}:${e.title}`), ['task:Kid1', 'task:Kid2'], 'the research cards run on, the parent is never asked');
    assert.equal(await rootDetail(h), 'HANDWRITTEN ROOT', 'the parent keeps its text');
    assert.equal(h.state().succeeded, 2);
    assert.equal(h.state().failures.length, 1, 'the parent is a failure, not a success');
    assert.match(h.state().failures[0], new RegExp(`^${h.root.path.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}: .*map`), 'the reason names the map change');
    assert.equal(topics.find(t => t.title === 'Root').status, 'failed');
    assert.match(topics.find(t => t.title === 'Root').error, /map/);
    assert.equal(h.view.integrationScopes.size, 0);
  });
}

test('B1: the screen changes to another map right as the parent integration starts (after its first check): it still asks nothing and writes nothing, with the map sources on the batch', async () => {
  const h = await harness({ plan: goodPlan, ask: reportFig1 });
  await otherMap(h);
  await handWrite(h);
  const second = await h.repo.readMap(MAP_B);
  const busy = h.host.topicRuns.isBusy.bind(h.host.topicRuns);
  // The change lands inside the integration's own start, where only the second fence can see it.
  h.host.topicRuns.isBusy = path => { if (path === h.root.path && h.view.integrationScopes.has(path)) Object.assign(h.view, { path: MAP_B, map: second }); return busy(path); };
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
    const run = h.view.startResearchAll();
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
    h.view.readMapSourceGroups = async () => [SRC];
    hook.during = () => leave(h, how);
    notices.length = 0;
    await h.view.startResearchAll();
    assert.equal(h.asks.some(e => e.mode === 'synthesize'), false, `${how}: the parent is never asked`);
    assert.equal(await rootDetail(h), 'HANDWRITTEN ROOT', how);
    assert.match(lastNotice(), /stopped|0 done/, how);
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
  await h.view.startMultiResearch({ requirements: RAW, researchMode: 'local', researchDepth: 'normal', imageSearch: false }, undefined, undefined, undefined, undefined, topic => topics.push(topic), undefined, undefined, { userWords: [] });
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
  hook.during = () => setImmediate(() => h.view.stopMultiResearch());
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
const summaryOnlyLine = count => translate('en', 'ui.research_plan_summary_only_0', count);

test('M2: the parent reads the full text of the cards this batch wrote and only the summary of the older ones; the notice says how many', async () => {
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
  assert.ok(String(notices.at(-1)).includes(summaryOnlyLine(1)), 'one older note (the one with a summary) was read as a summary only; the one without a summary was read in full');
});

test('M2: no older note with a text: no summary-only line; a source whose summary changes while the parent is asked still blocks the write', async () => {
  const h = await harness({ children: 3, plan: goodPlan, ask: async entry => { if (entry.mode === 'synthesize') await h.repo.updateNote(h.kids[2].path, { summary: 'CHANGED-UNDER-US' }); return reportFig1(entry); } });
  h.select([h.root.id, h.kids[0].id, h.kids[1].id]);
  notices.length = 0;
  await startRaw(h);
  await h.finished();
  assert.equal(String(notices.at(-1)).includes(summaryOnlyLine('').replace(/[:.\s]*$/, '')), false, 'no line when nothing was read as a summary');
  assert.ok(failureOf(h, h.root), 'the older note changed while it was read, so the parent was not written');
});

test('M2 (research all): the parent reads the full text of the cards this run wrote, the summary of the older ones, and the notice counts them', async () => {
  const h = await olderNotes({ research: true });
  for (const kid of h.kids.slice(2)) h.view.notes.get(kid.id).status = 'completed';
  notices.length = 0;
  await h.view.startResearchAll();
  assert.ok(synthOf(h), 'the parent integrated');
  assert.ok(docOf(h, h.kids[0]).content.includes('NEW-Kid1'));
  assert.equal(docOf(h, h.kids[2]).content.includes('OLD-DETAIL-3'), false);
  assert.ok(docOf(h, h.kids[2]).content.includes('SUM-OLD-3'));
  assert.ok(String(notices.at(-1)).includes(summaryOnlyLine(1)));
});

test('M2: an integration with no plan reads every sub-card in full, as before', async () => {
  const h = await olderNotes();
  await h.view.integrateSubtree(h.root, new AbortController().signal, [], {});
  assert.ok(synthOf(h), 'asked');
  assert.ok(docOf(h, h.kids[2]).content.includes('OLD-DETAIL-3'), 'full text of an older note');
  assert.ok(docOf(h, h.kids[3]).content.includes('OLD-DETAIL-4'));
});

test('B5 (research all): every leaf failed and none had a text before: the parent is not asked and keeps its text', async () => {
  const h = await raHarness({ plan: goodPlan, ask: failTasks });
  await handWrite(h);
  // The harness's hydrate marks every card that was asked as completed, failed or not: only the parent's own check can stop it.
  notices.length = 0;
  await h.view.startResearchAll();
  assert.equal(h.asks.some(e => e.mode === 'synthesize'), false, 'the integration is never asked');
  assert.equal(await rootDetail(h), 'HANDWRITTEN ROOT');
  assert.match(lastNotice(), /0 done/);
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

test('R2-2: one older card with a text and no summary, none of the sub-cards failed: it is sent in full, and the notice counts only the ones read as summaries', async () => {
  const h = await olderNotes();
  h.select([h.root.id, h.kids[0].id, h.kids[1].id]);
  notices.length = 0;
  await startRaw(h);
  await h.finished();
  assert.ok(docOf(h, h.kids[3]).content.includes('OLD-DETAIL-4'), 'no summary: the text is sent');
  assert.equal(docOf(h, h.kids[4]).content.includes('OLD-DETAIL'), false, 'a card with nothing gives nothing');
  assert.ok(String(notices.at(-1)).includes(summaryOnlyLine(1)), 'only the card that had a summary and a text counts as read by summary');
  assert.equal(String(notices.at(-1)).includes(summaryOnlyLine(2)), false);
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
    await h.view.startResearchAll();
    assert.equal(synthOf(h).context.outputLanguage, mapLanguage);
    for (const entry of h.asks.filter(e => e.mode === 'task')) assert.equal(entry.context.outputLanguage, mapLanguage);
  });
}

test('R2-3: an integration with no plan keeps the interface language, as before', async () => {
  const h = await harness({ children: 1, plan: goodPlan, ask: reportFig1 });
  h.host.settings.language = 'ja';
  h.view.map.outputLanguage = 'zh-TW';
  await h.view.integrateSubtree(h.root, new AbortController().signal, [], {});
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
  await h.view.startResearchAll();
  claims.assertParentWithGap(await gapRun(h, 'ja'));
});

test('shared claims, research all: nothing for the parent to read: not miswritten', async () => {
  const h = await raHarness({ plan: goodPlan, ask: failTasks });
  await handWrite(h);
  await h.view.startResearchAll();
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

// H2: the user's own Detail text a planned merge drops is kept (ai/detail-ledger.ts), through the real write path.
const ledgerApi = load('ai/detail-ledger.ts');
const KEPT_TITLE = translate('en', 'note.kept_section_title');
/** The text of the kept part inside the Detail markers of a note file, without its title. */
const keptAfter = raw => {
  const detail = raw.slice(raw.indexOf('<!-- visual-agent-map:detail:start -->'), raw.indexOf('<!-- visual-agent-map:detail:end -->'));
  const range = ledgerApi.keptRange(detail);
  return range ? detail.slice(range.start, range.end).split('\n').slice(1).join('\n').trim() : '';
};
const mainOf = async (h, node) => ledgerApi.detailWithoutKept((await h.repo.readNote(node.path)).detail);
const rawOf = (h, node) => h.contents.get(node.path);
/** Root's first state: handwritten Detail (no ledger, as an older note); the next reply of the parent is `reply`. */
async function keepHarness({ research = false, detail, reply = 'NEW-ROOT-TEXT', style } = {}) {
  const h = await (research ? raHarness : harness)({ plan: goodPlan, ask: entry => ({ ...reportFig1(entry), summary: `SUM-${entry.title}`, detail: entry.mode === 'synthesize' ? h.reply : `NEW-${entry.title}` }) });
  h.reply = reply;
  await h.repo.updateNote(h.root.path, { summary: 'HAND-S', detail });
  if (style) {
    const original = h.view.detailTemplateFor.bind(h.view);
    h.view.detailTemplateFor = async (...args) => ({ ...(await original(...args)), ...style });
  }
  h.run = async () => {
    if (research) await h.view.startResearchAll();
    else { h.select(allIds(h)); await startRaw(h); await h.finished(); }
  };
  return h;
}
const HAND = ['Mine one, a handwritten paragraph without any figure.', 'Mine two, also handwritten and plain.'];

test('H2 a: a planned merge parent whose reply omits a handwritten paragraph keeps its exact text', async () => {
  const h = await keepHarness({ detail: HAND.join('\n\n') });
  await h.run();
  const raw = rawOf(h, h.root);
  assert.ok(h.asks.some(e => e.mode === 'synthesize' && e.updateMode === 'merge' && e.planBrief));
  assert.ok(raw.includes('NEW-ROOT-TEXT'));
  for (const paragraph of HAND) assert.ok(keptAfter(raw).includes(paragraph), paragraph);
  assert.ok(raw.includes(`\n### ${KEPT_TITLE}\n`));
  assert.equal((await mainOf(h, h.root)).includes(HAND[0]), false, 'only in the kept part');
});

const countOf = (text, part) => text.split(part).length - 1;

test('H2 b: the same through planned research all with an unset style', async () => {
  const h = await keepHarness({ research: true, detail: HAND.join('\n\n') });
  await h.run();
  assert.equal(h.asks.find(e => e.mode === 'synthesize').updateMode, 'merge');
  for (const paragraph of HAND) assert.ok(keptAfter(rawOf(h, h.root)).includes(paragraph), paragraph);
});

test('H2 c: a second run neither loses nor duplicates the kept text', async () => {
  const h = await keepHarness({ detail: HAND.join('\n\n') });
  await h.run();
  h.reply = 'NEW-ROOT-TEXT-TWO';
  await h.run();
  const raw = rawOf(h, h.root);
  for (const paragraph of HAND) assert.equal(countOf(raw, paragraph), 1, paragraph);
  assert.equal(countOf(raw, `## ${KEPT_TITLE}`), 1);
  assert.ok(raw.includes('NEW-ROOT-TEXT-TWO'));
});

test('H2 d: with a ledger, an AI block the next reply drops is not kept', async () => {
  const h = await keepHarness({ detail: HAND.join('\n\n') });
  await h.run();
  h.reply = 'NEW-ROOT-TEXT-TWO';
  await h.run();
  assert.equal(keptAfter(rawOf(h, h.root)).includes('NEW-ROOT-TEXT'), false, 'the first AI text is not the user\'s');
  assert.equal(countOf(rawOf(h, h.root), 'NEW-ROOT-TEXT\n'), 0);
});

test('H2 e: a note without a ledger keeps every dropped block once, even one that looks AI-written', async () => {
  const h = await keepHarness({ detail: `${HAND.join('\n\n')}\n\n- a list\n- of two lines` });
  assert.equal('detailAiBlocks' in (await h.repo.readNote(h.root.path)) && !!(await h.repo.readNote(h.root.path)).detailAiBlocks, false, 'no ledger yet (a hand write is no AI write)');
  await h.run();
  const first = keptAfter(rawOf(h, h.root));
  for (const part of [...HAND, '- a list\n- of two lines']) assert.equal(countOf(first, part), 1, part);
  h.reply = 'NEW-ROOT-TEXT-TWO';
  await h.run();
  assert.equal(keptAfter(rawOf(h, h.root)), first, 'the second run adds nothing');
});

test('H2 f: a handwritten block that survived one merge is still the user\'s on the next', async () => {
  const h = await keepHarness({ detail: HAND.join('\n\n'), reply: `NEW-ROOT-TEXT\n\n${HAND[0]}` });
  await h.run();
  assert.ok((await mainOf(h, h.root)).includes(HAND[0]), 'it survived in the Detail');
  assert.equal(keptAfter(rawOf(h, h.root)).includes(HAND[0]), false, 'nothing to keep for it yet');
  assert.ok(keptAfter(rawOf(h, h.root)).includes(HAND[1]));
  h.reply = 'NEW-ROOT-TEXT-TWO';
  await h.run();
  assert.equal(countOf(keptAfter(rawOf(h, h.root)), HAND[0]), 1, 'kept now that the reply dropped it');
  assert.equal(countOf(keptAfter(rawOf(h, h.root)), HAND[1]), 1);
});

/** The same scenario with the program's keep step removed (what a write gave before H2): the Detail must be identical. */
async function detailWithoutLedger(make, run) {
  const h = await make();
  for (const name of ['updateNoteGuarded', 'updateNote']) {
    const original = h.repo[name].bind(h.repo);
    h.repo[name] = (path, patch, ...rest) => { const { aiDetail, ...plainPatch } = patch; return original(path, plainPatch, ...rest); };
  }
  await run(h);
  return (await h.repo.readNote(h.root.path)).detail;
}

test('H2 g: top mode, explicit rewrite and unplanned writes give the Detail they gave before and create no kept section', async () => {
  const topStyle = { updateMode: 'top' };
  const cases = [
    { name: 'top', make: () => keepHarness({ detail: HAND.join('\n\n'), style: topStyle }), run: async h => h.run() },
    { name: 'rewrite', make: () => keepHarness({ detail: HAND.join('\n\n') }), run: async h => { h.select(allIds(h)); await startRaw(h, { rewrite: true }); await h.finished(); } },
    { name: 'unplanned', make: () => keepHarness({ detail: HAND.join('\n\n') }), run: async h => { await h.view.integrateSubtree(h.root, new AbortController().signal, [], {}); } }
  ];
  for (const item of cases) {
    const h = await item.make();
    await item.run(h);
    assert.ok(h.asks.some(e => e.mode === 'synthesize'), `${item.name}: the parent was written`);
    const raw = rawOf(h, h.root);
    assert.equal(raw.includes(KEPT_TITLE), false, `${item.name}: no kept section`);
    const before = await detailWithoutLedger(item.make, item.run);
    assert.equal((await h.repo.readNote(h.root.path)).detail, before, `${item.name}: the Detail is what it was without the keep step`);
  }
});

test('H2 h: undo and redo of such a write restore the kept section and the ledger without duplicates', async () => {
  const h = await keepHarness({ detail: HAND.join('\n\n') });
  await h.run();
  const written = rawOf(h, h.root);
  const ledgerOf = raw => /detail-ai-blocks: (.*)/.exec(raw)?.[1];
  assert.ok(ledgerOf(written), 'a ledger was written');
  const entry = h.view.history.undoEntry;
  await entry.undo();
  const undone = rawOf(h, h.root);
  assert.equal(undone.includes(KEPT_TITLE), false, 'undo removes the kept section');
  assert.equal(ledgerOf(undone), undefined, 'undo puts "no ledger" back');
  for (const paragraph of HAND) assert.equal(countOf(undone, paragraph), 1, paragraph);
  await entry.redo();
  const redone = rawOf(h, h.root);
  assert.equal(ledgerOf(redone), ledgerOf(written));
  assert.equal(countOf(redone, `## ${KEPT_TITLE}`), 1);
  for (const paragraph of HAND) assert.equal(countOf(redone, paragraph), 1, paragraph);
  assert.equal(keptAfter(redone), keptAfter(written));
});

test('H2 i: a planned merge of a researched, not integrated child card is protected too', async () => {
  const h = await keepHarness({ detail: HAND.join('\n\n') });
  await h.repo.updateNote(h.kids[0].path, { summary: 'OLD-K', detail: 'Kid handwritten paragraph, plain.' });
  await h.run();
  const kid = h.asks.find(e => e.mode === 'task' && e.title === 'Kid1');
  assert.ok(kid.planBrief, 'planned');
  assert.notEqual(kid.updateMode, 'top');
  assert.notEqual(kid.updateMode, 'fresh');
  const raw = rawOf(h, h.kids[0]);
  assert.ok(raw.includes('NEW-Kid1'));
  assert.ok(keptAfter(raw).includes('Kid handwritten paragraph, plain.'), raw);
});

// H2 edge cases through Repository.updateNote (the write every planned write ends in).
const aiWrite = (h, detail, options = {}) => h.repo.updateNote(h.root.path, { detail, aiDetail: { keepDropped: true } }, options);
const TITLES = ['en', 'zh-TW'].map(language => translate(language, 'note.kept_section_title'));

test('H2 edge: the map language changes between two runs: one kept part, both texts, the title it has', async () => {
  const h = await harness({ plan: goodPlan });
  await h.repo.updateNote(h.root.path, { detail: 'Mine one, plain.\n\nMine two, plain.' });
  await aiWrite(h, 'AI one\n\nMine two, plain.', { contentLanguage: 'en' });
  assert.ok(rawOf(h, h.root).includes(`## ${TITLES[0]}`));
  await aiWrite(h, 'AI two', { contentLanguage: 'zh-TW' });
  const raw = rawOf(h, h.root);
  assert.equal(TITLES.reduce((n, title) => n + countOf(raw, `## ${title}`), 0), 1, 'one kept section');
  assert.ok(raw.includes(`\n### ${TITLES[0]}\n`), 'the kept part stays as it is, its title included');
  assert.equal(countOf(raw, 'Mine one, plain.'), 1);
  assert.equal(countOf(raw, 'Mine two, plain.'), 1);
  for (const text of ['Mine one, plain.', 'Mine two, plain.']) assert.ok(keptAfter(raw).includes(text), text);
});

test('H2 edge: a fence with a "## " line inside a kept block, a Detail heading with the title of the kept part (it is the kept part), and the same paragraph twice', async () => {
  const h = await harness({ plan: goodPlan });
  const fence = '```md\n## inside the fence\n\n## also inside\n```';
  const old = `### ${KEPT_TITLE}\n\nUnder a heading named like the kept section.\n\n### Mine\n\n${fence}\n\nTwice, plain.\n\nTwice, plain.\n\n\`\`\`md\n## ${KEPT_TITLE}\n\nfenced title line\n\`\`\``;
  await h.repo.updateNote(h.root.path, { detail: old });
  await aiWrite(h, 'AI one');
  const first = rawOf(h, h.root);
  const kept = keptAfter(first);
  for (const part of [fence, 'Under a heading named like the kept section.', 'fenced title line']) assert.equal(countOf(kept, part), 1, part);
  assert.equal(countOf(kept, 'Twice, plain.'), 1, 'the same paragraph twice is kept once');
  assert.equal(countOf(first, `\n### ${KEPT_TITLE}\n`), 1, 'one kept heading');
  assert.equal(countOf(first, `\n## ${KEPT_TITLE}\n`), 1, 'and the user\'s fenced line, kept inside it');
  assert.equal(await mainOf(h, h.root), 'AI one', 'nothing of it is left outside the part');
  // a later write adds to the same section and keeps the earlier text, with the fence still whole
  await aiWrite(h, 'AI two');
  const again = rawOf(h, h.root);
  assert.equal(keptAfter(again), keptAfter(first));
  await h.repo.updateNote(h.root.path, { detail: `${(await h.repo.readNote(h.root.path)).detail}\n\nAdded later, plain.` });
  await aiWrite(h, 'AI three');
  const last = keptAfter(rawOf(h, h.root));
  assert.ok(last.startsWith(kept) && last.includes('Added later, plain.'));
  assert.equal(countOf(last, fence), 1);
});

test('H2 edge: a Detail the format step re-formats (the chart write) keeps its user blocks the user\'s', async () => {
  const h = await harness({ plan: goodPlan });
  const user = 'Mine  with   odd spacing.  \nsecond line';
  await h.repo.updateNote(h.root.path, { detail: user });
  await aiWrite(h, `AI block\n\n${user}`);
  const { canonicalDetail } = load('ai/result-utils.ts');
  const charted = (await h.repo.readNote(h.root.path)).detail;
  await h.repo.updateNote(h.root.path, { detail: canonicalDetail(charted, 'en'), aiDetail: { keepDropped: false, beforeFormat: charted } });
  await aiWrite(h, 'AI two');
  assert.equal(countOf(keptAfter(rawOf(h, h.root)), 'Mine  with   odd spacing.'), 1, 'still protected after the re-format');
});

// D14 b: a planned run carries the old sources as links only, never the old sentence with its old figures.
const OLD_WITH_FIGURES = 'Old sentence: revenue was 42M last year [Report A](https://old.example/a)[^1].\n\n[^1]: Annual report, revenue 42M, https://old.example/report';
test('D14 b: a planned parent write carries the links of its old sources, not the old sentence or footnote text with its figures; an unplanned one is unchanged', async () => {
  const planned = await keepHarness({ detail: OLD_WITH_FIGURES });
  await planned.run();
  const detail = await mainOf(planned, planned.root);
  assert.match(detail, /https:\/\/old\.example\/a/);
  assert.match(detail, /https:\/\/old\.example\/report/);
  assert.equal(detail.includes('revenue was 42M'), false, detail);
  assert.equal(detail.includes('revenue 42M'), false, detail);
  const unplanned = await keepHarness({ detail: OLD_WITH_FIGURES });
  await unplanned.view.integrateSubtree(unplanned.root, new AbortController().signal, [], { keepUpdateMode: true });
  const before = (await unplanned.repo.readNote(unplanned.root.path)).detail;
  assert.match(before, /revenue was 42M last year \[Report A\]/, 'the unplanned write carries the sentence as before');
  assert.match(before, /Annual report, revenue 42M/);
});
test('D14 b: a planned "AI suggested" research puts back the links it dropped, never the old line with its figure; its old text is only in the kept part', async () => {
  const detail = '### Findings\n\nOld sentence: revenue was 42M last year [Report A](https://old.example/a).\n\n### Sources\n\n- https://old.example/a';
  const h = await keepHarness({ detail: HAND[0] });
  await h.repo.updateNote(h.kids[0].path, { summary: 'OLD-K', detail });
  const original = h.view.detailTemplateFor.bind(h.view);
  h.view.detailTemplateFor = async (...args) => {
    const style = await original(...args);
    return { ...style, contextFields: { ...style.contextFields, aiSections: 'general' } };
  };
  await h.run();
  const kid = h.asks.find(e => e.mode === 'task' && e.title === 'Kid1');
  assert.equal(kid.context.aiSections, 'general', 'the run really is the AI suggested one');
  const after = await mainOf(h, h.kids[0]);
  assert.match(after, /NEW-Kid1/);
  assert.match(after, /https:\/\/old\.example\/a/);
  assert.equal(after.includes('42M'), false, after);
  assert.ok(keptAfter(rawOf(h, h.kids[0])).includes('revenue was 42M last year'));
});

// H3: the AI does not read the kept part, and a chart write leaves the user's lines the user's.
const withKept = (main, kept) => [main, `### ${KEPT_TITLE}\n\n${kept}`].filter(Boolean).join('\n\n');

test('H3: the kept part is in none of the planned AI contexts (research, integration, sub-card text); the rest is, and the part stays in the notes', async () => {
  const h = await keepHarness({ detail: withKept('ROOT-MAIN', 'ROOT-KEPT') });
  await h.repo.updateNote(h.kids[0].path, { summary: '', detail: withKept('KID-MAIN', 'KID-KEPT 99M ![k](https://example.test/k.png)') });
  await h.run();
  const task = h.asks.find(e => e.mode === 'task' && e.title === 'Kid1'), parent = h.asks.find(e => e.mode === 'synthesize');
  assert.equal(task.context.detail, 'KID-MAIN');
  assert.equal(parent.context.detail, 'ROOT-MAIN');
  const child = docOf(h, h.kids[0]).content;
  assert.ok(child.includes('NEW-Kid1'), child);
  assert.equal(/KID-KEPT|k\.png/.test(child), false, child);
  for (const [node, text] of [[h.root, 'ROOT-KEPT'], [h.kids[0], 'KID-KEPT 99M']]) assert.equal(countOf(keptAfter(rawOf(h, node)), text), 1, text);
});

test('H3: a card that has only a kept part gives the parent nothing, and that part is not written over', async () => {
  const { childContribution } = load('core/integration-content.ts');
  const only = withKept('', 'KID-KEPT');
  for (const written of [true, false]) {
    assert.equal(childContribution({ summary: '', detail: only }, written), 'none');
    assert.equal(childContribution({ summary: 'S', detail: only }, written), 'summary');
    assert.equal(childContribution({ summary: '', detail: withKept('text', 'KID-KEPT') }, written), written ? 'full' : 'detail');
  }
  const h = await keepHarness({ detail: HAND[0] });
  await h.repo.updateNote(h.kids[0].path, { summary: '', detail: only });
  await h.run();
  assert.equal(h.asks.find(e => e.mode === 'task' && e.title === 'Kid1').context.detail, '');
  assert.equal(await mainOf(h, h.kids[0]).then(text => text.includes('NEW-Kid1')), true);
  assert.equal(keptAfter(rawOf(h, h.kids[0])), 'KID-KEPT');
});

test('H3: the real chart write formats the text but not the kept part, a user line it changes stays the user\'s, and undo puts the ledger back', async () => {
  const h = await keepHarness({ detail: HAND[0] });
  const { guardInlineHtmlLinks } = load('ai/markdown-blocks.ts');
  const line = name => `${name} <sup><https://example.test/${name}></sup> end.`;
  assert.notEqual(guardInlineHtmlLinks(line('MINE')), line('MINE'), 'the format step changes such a line');
  await h.repo.updateNote(h.root.path, { detail: withKept(line('MINE'), line('KEPT')) });
  await h.repo.updateNote(h.root.path, { detail: withKept(`AI text.\n\n${line('MINE')}`, line('KEPT')), aiDetail: { keepDropped: true } });
  const saved = await h.repo.readNote(h.root.path), jobs = [];
  h.host.addChartsAfterWrite = job => jobs.push(job);
  delete h.view.queueCharts;
  h.view.queueCharts({ path: h.root.path, saved, context: { title: 'Root' }, detail: saved.detail, model: 'gpt-6-luna', language: 'en' });
  const chart = '```mermaid\nflowchart LR\n  A --> B\n```';
  assert.equal(await jobs[0].apply(saved.detail.replace('AI text.', `AI text.\n\n${chart}`)), true);
  const charted = await h.repo.readNote(h.root.path);
  assert.ok(charted.detail.includes('A --> B') && charted.detail.includes(guardInlineHtmlLinks(line('MINE'))), charted.detail);
  assert.equal(keptAfter(rawOf(h, h.root)), line('KEPT'), 'the kept part as it was');
  const entry = h.view.history.undoEntry;
  await entry.undo();
  const undone = await h.repo.readNote(h.root.path);
  assert.deepEqual([undone.detail, undone.detailAiBlocks], [saved.detail, saved.detailAiBlocks]);
  await entry.redo();
  assert.equal((await h.repo.readNote(h.root.path)).detailAiBlocks, charted.detailAiBlocks);
  await aiWrite(h, 'AI two');
  const kept = keptAfter(rawOf(h, h.root));
  assert.equal(countOf(kept, guardInlineHtmlLinks(line('MINE'))), 1, kept);
  assert.equal(/A --> B|AI text/.test(kept), false, kept);
});
