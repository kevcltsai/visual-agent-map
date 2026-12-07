// The view, repository and fake AI that the planned-research tests share: a map Root with children, run through the real batch paths.
const { load, fixture, DEFAULT_SETTINGS, obsidian, withExpansionCoordinator, until, attachTopicRuns, core } = require('./support.cjs');

const MAP = 'Agent Workspace/Topics/map-a/Map.md';
const KEY = `multi-research:${MAP}`;
const RAW = 'RAW-DIRECTION-TEXT';
const notices = [];

/** `lookUp(entry, signal)` and `settle(request, signal)` give the host the calls of the fast flow (both or none): `order` gets `look:<title>` and `figures`.
 *  Map: R with children C1..Cn; optional second tree S with one child T. Every card is an unresearched idea. */
async function harness({ children = 2, extraTree = false, plan, ask, language = 'en', lookUp, settle } = {}) {
  const { repo, app, contents } = fixture(language);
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
    repo, settings: { ...DEFAULT_SETTINGS, language, cliModel: 'gpt-6-luna', cliReasoning: 'low' }, running: new Set(),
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
      const entry = { model, lookup: context.lookup, mode: context.mode, title: context.title, task: context.task, planBrief: context.planBrief, names: context.planFigureNames, updateMode: context.updateMode, groups: context.referenceGroups, context };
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
  const looks = [], settles = [];
  if (lookUp && settle) host.stagePorts = {
    lookUp: async (request, model, reasoning, signal, accepted) => {
      accepted();
      const entry = { title: request.title, request, model, reasoning };
      order.push(`look:${request.title}`); looks.push(entry);
      return lookUp(entry, signal);
    },
    settle: async (request, signal) => { order.push('figures'); settles.push(request); return settle(request, signal); }
  };
  repo.settings = host.settings;
  const { VisualAgentMapView } = load('main.ts', { obsidian: { ...obsidian, Notice: class { constructor(message) { notices.push(message); } } } });
  const view = new VisualAgentMapView({ app }, attachTopicRuns(host));
  Object.assign(view, { path: MAP, map: mapDoc, contentEl: { querySelector: () => null }, render() {}, hydrate: async () => {}, ancestorContext: async () => '', queueCharts() {} });
  view.notes = new Map(mapDoc.nodes.map(node => [node.id, { title: node.path.split('/').pop().replace(/\.md$/, ''), summary: '', status: 'idea', detail: '' }]));
  const state = () => host.expansionBatches.get(KEY);
  const finished = () => until(() => state()?.status && state().status !== 'running');
  const select = ids => view.selection.replaceMulti(ids);
  return { view, host, repo, app, root, kids, other, otherKid, asks, planCalls, order, peak: () => peak, state, finished, select, contents, researchPlan, looks, settles };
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

/** Cards researched together replace their old text by default; for the tests that are about the modes that keep it. */
function keepText(h, research) {
  const runBatch = h.view.runMultiResearch.bind(h.view);
  h.view.runMultiResearch = (request, ...rest) => runBatch({ rewrite: false, ...request, ...(research ? { rewrite: false } : {}) }, ...rest);
  const integrateOne = h.view.integrateOne.bind(h.view);
  h.view.integrateOne = (id, signal, groups, live, planRun) => integrateOne(id, signal, groups, live, planRun && { ...planRun, rewrite: false });
}

/** Root's first state: `detail` as the user's own text (no hash, as an older note). The next reply of the parent is `h.reply`, of a card `h.kidReply(entry)`. */
async function keepHarness({ research = false, detail, reply = 'NEW-ROOT-TEXT', style, language } = {}) {
  const h = await (research ? raHarness : harness)({ plan: goodPlan, language, ask: entry => ({ ...reportFig1(entry), summary: `SUM-${entry.title}`, detail: entry.mode === 'synthesize' ? h.reply : h.kidReply(entry) }) });
  h.reply = reply;
  h.kidReply = entry => `NEW-${entry.title}`;
  await h.repo.updateNote(h.root.path, { summary: 'HAND-S', detail });
  if (style) {
    const original = h.view.detailTemplateFor.bind(h.view);
    h.view.detailTemplateFor = async (...args) => ({ ...(await original(...args)), ...style });
  }
  keepText(h, research);
  h.run = async () => {
    if (research) await h.view.startResearchAll();
    else { h.select(allIds(h)); await startRaw(h); await h.finished(); }
  };
  return h;
}

module.exports = { MAP, KEY, RAW, RA_KEY, notices, harness, raHarness, raFinished, keepText, keepHarness, goodPlan, reportFig1, allIds, startRaw };
