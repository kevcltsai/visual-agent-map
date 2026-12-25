// A batch of research without a view (multi-research.ts): one request in, one result out, when the batch has ended.
// The batch and its coordinator are the real ones; the research of a card is not.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { loadSource } = require('./support-replay.cjs');
const { obsidian } = require('./support.cjs');

const M = loadSource(`export { MultiResearch } from "./experiences/visual-map/multi-research"; export { ShallowExpansionCoordinator } from "./experiences/visual-map/expansion-batch";`, { obsidian });
const plain = value => JSON.parse(JSON.stringify(value));
const soon = () => new Promise(resolve => setImmediate(resolve));
const MAP = 'Maps/M.md', KEY = `multi-research:${MAP}`;

/** Cards a, b and c, all selected; `research(id, options)` is the research of one card. */
function world({ research = async () => {}, locked = [], busy = [], notice = run => run() } = {}) {
  const log = [], runs = new Map(), batches = new Map();
  const nodes = ['a', 'b', 'c'].map(id => ({ id, path: `Maps/${id}.md`, parentId: null }));
  const notes = new Map(nodes.map(node => [node.id, { title: `Card ${node.id}`, detail: '', summary: '' }]));
  const plugin = {
    settings: { webResearch: true },
    expansionBatches: batches,
    expansionCoordinator: new M.ShallowExpansionCoordinator(runs, batches),
    confirmAiUsage: (_model, run) => notice(run),
    topicRuns: { noteRuns: { holds: path => busy.some(id => path === `Maps/${id}.md`) }, proof: { proofreads: () => false }, stagePorts: () => undefined },
    repo: { readNote: async path => notes.get(path.slice(5, 6)) },
    views: () => []
  };
  const selection = { state: { multiSelected: new Set(['a', 'b', 'c']) }, exitMultiSelect: () => log.push('selection left') };
  const session = { path: MAP, map: { id: 'm', nodes }, notes, history: { watchWrites: () => () => {}, takenBack: () => false } };
  const batch = new M.MultiResearch({
    owner: () => session,
    selection: () => selection,
    session: () => session,
    plugin: () => plugin,
    cardContext: () => ({ isFinalQuestionId: () => false, batchLanguageSource: () => ({}), subtreePlanNodes: () => [], basisNodes: () => [], planRequestBase: () => ({ model: 'm' }) }),
    runAvailability: () => ({
      multiResearchKey: () => KEY, researchAllBatchKeys: () => ['all'], treeRunActive: () => false,
      runChoice: () => ({ model: 'm', reasoning: 'low' }), aiLockReason: (_kind, [id]) => (locked.includes(id) ? 'locked' : null)
    }),
    reviewControl: () => ({ treeProposalsReporter: () => () => {} }),
    topicIntegration: () => ({}),
    planBlocks: () => ({ twoBlocksStop: async () => false }),
    researchRun: () => ({
      batchSources: async () => ({ groups: [] }),
      switchesFor: () => ({ researchDepth: 'fast', switches: { web: true, plan: false } }),
      cardLanguage: () => 'en',
      storedPlans: async () => new Map(),
      researchCard: async (node, options) => {
        log.push(`card ${node.id}`);
        options.onStage({ step: 'accepted' });
        return { kind: 'written', result: (await research(node.id, options)) ?? {} };
      }
    }),
    treeAlignment: () => ({ queueSupportLines() {}, markAligned: async () => {} }),
    noteRecord: () => ({}),
    cardsResearched: topics => log.push(`told ${topics.map(topic => `${topic.id} ${topic.status}`).join(', ')}`),
    render() {},
    closed: () => false
  });
  const start = (extra = {}) => batch.startMultiResearch({ request: { requirements: '', researchDepth: 'fast' }, outline: [], ...extra });
  return { batch, start, log, plugin, batches, selection };
}
const held = () => { const gate = {}; gate.wait = new Promise(resolve => { gate.open = resolve; }); return gate; };

test('one result, when every card has come out: the count, each card and what was searched', async () => {
  const gate = held();
  const w = world({ research: async id => { if (id === 'b') throw new Error('quota'); await gate.wait; return { searches: 2, retrievals: 3 }; } });
  let result;
  const run = w.start().then(value => { result = value; });
  while (w.log.filter(line => line.startsWith('card')).length < 3) await soon();
  await soon();
  assert.equal(result, undefined, 'the batch still runs: there is no result');
  gate.open();
  await run;
  assert.deepEqual([result.kind, result.succeeded, result.failed, result.stopped, result.summaryOnly], ['settled', 2, 1, 0, 0]);
  assert.deepEqual(plain(result.topics).sort((x, y) => x.id.localeCompare(y.id)), [
    { id: 'a', title: 'Card a', status: 'succeeded' }, { id: 'b', title: 'Card b', status: 'failed', error: 'quota' }, { id: 'c', title: 'Card c', status: 'succeeded' }
  ]);
  assert.deepEqual([result.web.searches, result.web.opened, result.web.written], [4, 2, true]);
});

test('the map has heard about the cards before the caller gets the result, and the caller hears each card as it comes out', async () => {
  const w = world();
  const cards = [];
  const run = w.start({ ids: ['b', 'a'], onCard: topic => { cards.push(topic.id); throw new Error('the caller broke'); } }).then(() => w.log.push('result'));
  await run;
  assert.deepEqual(cards.sort(), ['a', 'b'], 'the cards named, not the ones selected; a caller that throws stops nothing');
  assert.match(w.log.at(-2), /^told (a|b) succeeded, (a|b) succeeded$/);
  assert.equal(w.log.at(-1), 'result');
});

test('a batch runs under its own key: stopping it leaves the other one running, and its cards are told as stopped', async () => {
  const gate = held();
  const w = world({ research: (id, { signal }) => Promise.race([gate.wait, new Promise((_, reject) => signal.addEventListener('abort', () => reject(new Error('stopped')), { once: true }))]) });
  const own = w.start({ ids: ['a'], key: 'all' });
  const user = w.start({ ids: ['b'] });
  while (w.log.filter(line => line.startsWith('card')).length < 2) await soon();
  w.plugin.expansionCoordinator.stop('all');
  const stopped = await own;
  assert.deepEqual([stopped.kind, stopped.succeeded, stopped.failed], ['settled', 0, 0]);
  assert.deepEqual(plain(stopped.topics.map(topic => [topic.id, topic.status])), [['a', 'stopped']]);
  assert.equal(w.plugin.expansionCoordinator.isRunning(KEY), true);
  gate.open();
  assert.equal((await user).succeeded, 1);
});

test('not started: every way out before the first card says so, asks for no card and never throws', async () => {
  const aborted = new AbortController();
  aborted.abort();
  for (const [why, options, extra] of [
    ['the usage notice was refused', { notice: async () => {} }],
    ['the notice itself failed', { notice: async () => { throw new Error('closed'); } }],
    ['no card was named', {}, { ids: [] }],
    ['every card is locked', { locked: ['a', 'b', 'c'] }],
    ['every card is busy', { busy: ['a', 'b', 'c'] }],
    ['stopped while the notice was open', {}, { signal: aborted.signal }]
  ]) {
    const w = world(options);
    assert.deepEqual(plain(await w.start(extra)), { kind: 'not_started' }, why);
    assert.deepEqual(w.log, [], why);
  }
  const gate = held();
  const w = world({ research: () => gate.wait });
  const first = w.start();
  while (w.log.filter(line => line.startsWith('card')).length < 3) await soon();
  assert.equal((await w.start()).kind, 'not_started', 'one is running already');
  gate.open();
  assert.equal((await first).succeeded, 3);
});

test('trying a batch again takes away what failed in it, and does what that batch did with the old text', async () => {
  const asked = [];
  let fail = true;
  const w = world({ research: async (id, { choices }) => { asked.push([id, choices.rewrite === true]); if (fail && id === 'b') throw new Error('quota'); } });
  await w.start({ key: 'first' });
  assert.equal(w.batches.get('first').failures.length, 1);
  fail = false;
  asked.length = 0;
  await w.start({ ids: ['b'], retryOf: 'first' });
  assert.equal(w.batches.has('first'), false);
  assert.deepEqual(asked, [['b', true]], 'one card alone keeps the old text; one of a batch of several replaces it');
});
