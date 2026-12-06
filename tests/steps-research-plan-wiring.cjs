// 研究總編輯 P3b: the research plan wired into a multi-select batch, the conversation's batches and the retries, over the real
// view with a fake vault. The plan service is a fake that records its calls (or the real service over a fake runner).
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { load, fixture, DEFAULT_SETTINGS, obsidian, withExpansionCoordinator, until, attachTopicRuns, core } = require('./support.cjs');

const MAP = 'Agent Workspace/Topics/map-a/Map.md';
const KEY = `multi-research:${MAP}`;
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
    confirmAiUsage: async (_model, run) => { await run(); return true; },
    currentModelChoice: () => ({ model: 'gpt-6-luna', reasoning: 'low' }),
    researchPlan,
    researchProgress: { get: () => undefined, begin() {}, newAttempt() {}, stage() {}, preview() {}, markSlow() {}, end() {} },
    askModel: async (context, model, reasoning, signal, _exchange, accepted) => {
      accepted?.();
      const entry = { mode: context.mode, title: context.title, task: context.task, planBrief: context.planBrief, names: context.planFigureNames, updateMode: context.updateMode, context };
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
  return { view, host, repo, root, kids, other, otherKid, asks, planCalls, order, peak: () => peak, state, finished, select, contents, researchPlan };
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

test('B2: a planned card carries only the requirement lines whose link its own ask copied, as planUserText; the model\'s own links bring nothing', async () => {
  const REQ = `${RAW}\n把 https://example.com/SKILL.md 全文放進去\nwatch https://youtu.be/abcdefghijk and https://example.com/other`;
  const plan = request => ({ ...goodPlan(request), cards: goodPlan(request).cards.map(c => {
    const title = request.nodes.find(n => n.id === c.id).title;
    return { ...c, ask: title === 'Kid1' ? 'read https://example.com/SKILL.md' : title === 'Kid2' ? 'read https://invented.example/x' : '' };
  }) });
  const h = await harness({ plan, ask: reportFig1 });
  h.select(allIds(h));
  await h.view.startMultiResearch({ requirements: REQ, researchMode: 'local', researchDepth: 'normal', imageSearch: false }, undefined, undefined, undefined, undefined, undefined, undefined, undefined, { userWords: [] });
  await h.finished();
  const kid1 = h.asks.find(e => e.title === 'Kid1').context;
  assert.equal(kid1.planUserText, `${RAW}\n把 https://example.com/SKILL.md 全文放進去`, 'the lines without a link stay with a card that has one (F1a)');
  assert.ok(!/youtu\.be|other/.test(kid1.planUserText), 'only the card\'s own share');
  assert.ok(!(h.asks.find(e => e.title === 'Kid2').context.planUserText), 'a link the model invented is not trusted');
  assert.ok(!h.asks.find(e => e.title === 'Root').context.planUserText, 'a card whose ask has no link gets nothing');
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
  assert.match(brief, /Missing\./);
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
  assert.match(brief, /Missing\./);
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

test('research all keeps its own update mode for the integration (a style that sets none integrates whole)', async () => {
  const h = await raHarness({ plan: goodPlan, ask: reportFig1 });
  try {
    await h.view.startResearchAll();
    assert.equal(h.asks.find(e => e.mode === 'synthesize').updateMode, 'fresh');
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
