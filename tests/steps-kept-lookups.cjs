// A research that breaks off after its look-up is tried again from there: what was found on the web is not looked up twice (B03).
const { test } = require('node:test');
const assert = require('node:assert/strict');
const S = require('./support.cjs');
const { core, fixture, DEFAULT_SETTINGS, withExpansionCoordinator, attachTopicRuns, startResearch } = S;
require('./support-dom.cjs');
const { fast, raHarness } = require('./support-research-plan.cjs');
// Loaded where it is used: the tests that go the user's way also run on a program without it.
const keptLookups = (...made) => new (S.load('experiences/visual-map/kept-lookups.ts').KeptLookups)(...made);
const TIMEOUT = 'AI timed out';

async function bench() {
  const MAP = 'Agent Workspace/Topics/map-a/Map.md';
  const { repo, app } = fixture('en');
  const map = { id: 'map-a', title: 'map-a', version: 1, nodes: [], viewport: { x: 0, y: 0, zoom: 1 } };
  await repo.ensureTopicFolders('Agent Workspace/Topics/map-a');
  await app.vault.create(MAP, core.serializeMap(map));
  const node = await repo.createNote('Tower', 'gpt-6-luna', map, MAP, 'workspace');
  await repo.updateNote(node.path, { prompt: 'Research the tower' });
  map.nodes.push(node);
  const log = { looked: 0, written: [], write: [] };
  const host = withExpansionCoordinator({
    repo, settings: { ...DEFAULT_SETTINGS, language: 'en', cliModel: 'gpt-6-luna', cliReasoning: 'low', webResearch: true }, running: new Set(),
    rebuildDerivedData: async () => {}, recordFailure: (_label, error) => String(error?.message ?? error), views: () => [], mutate: async work => work(),
    confirmAiUsage: async (_model, run) => { await run(); return true; },
    stagePorts: { lookUp: async () => ({ text: `FOUND ${++log.looked}`, webEvents: [] }), settle: async () => [] },
    askModel: async (context, _model, _reasoning, signal, _exchange, accepted) => {
      accepted?.(); log.written.push(context.lookup?.text);
      const step = log.write.shift(); await step?.(signal);
      return { summary: 'AI summary', detail: 'New text.', visualReferences: [], suggestions: [], sourceUrls: [] };
    }
  });
  repo.settings = host.settings;
  attachTopicRuns(host);
  const research = async (request = {}) => {
    const handle = await startResearch(host, node, { map, request: { task: 'go', researchMode: 'research', researchDepth: 'normal', visualMode: 'off', referenceGroups: [], ...request }, failed: () => {} });
    await handle?.finished;
    return repo.readNote(node.path, map);
  };
  return { log, research, host, node };
}
const fails = () => { throw new Error(TIMEOUT); };

test('the writing runs out of time: pressing again writes from what was found, without looking it up again', async () => {
  const { log, research } = await bench();
  log.write.push(fails);
  assert.equal((await research()).status, 'error');
  assert.equal((await research({ nearCards: 'a card next to it was written meanwhile' })).status, 'completed');
  assert.deepEqual([log.looked, log.written], [1, ['FOUND 1', 'FOUND 1']]);
  await research();
  assert.equal(log.looked, 2, 'a card that is written is looked up anew');
});
test('another question, or a research the user stopped, looks for itself', async () => {
  const { log, research, host, node } = await bench();
  log.write.push(fails); await research(); await research({ task: 'something else' });
  assert.equal(log.looked, 2);
  log.write.push(async () => { host.activeTasks.get(node.path).abort(); throw new DOMException('Aborted', 'AbortError'); });
  await research(); assert.equal(log.looked, 3); await research();
  assert.equal(log.looked, 4);
});
test('kept for a day; a look-up that failed itself is not kept', async () => {
  let now = 0, asked = 0;
  const kept = keptLookups(() => now), look = async () => ({ text: String(++asked), webEvents: [] });
  const of = () => kept.of('a.md', { title: 'a', scope: 's', language: 'en' }, look);
  await assert.rejects(kept.of('a.md', { title: 'a', scope: 's', language: 'en' }, async () => { throw new Error(TIMEOUT); }));
  assert.equal((await of()).text, '1'); now = 23 * 3_600_000; assert.equal((await of()).text, '1');
  now = 24 * 3_600_000; assert.equal((await of()).text, '2');
  const strict = keptLookups(() => now, found => !!found.text), nothing = async () => ({ text: '', webEvents: [] });
  await strict.of('a.md', 1, nothing); assert.equal((await strict.of('a.md', 1, look)).text, '3', 'nothing found is looked for again');
});
test('the deep summary of a tree that broke off writes the rest from the one look-up of the tree; a finished one looks again', async () => {
  let n = 0;
  const replyTo = request => { if (++n === 2) throw new Error(TIMEOUT); return new Map([...request.write].map(id => [id, { summary: `One short paragraph that explains the one idea of ${id}, and why it is so.`, preview: `Preview of ${id}.` }])); };
  const h = await fast({ make: raHarness, knowledge: true, children: 7 });
  const looked = [], read = [];
  h.host.topicRuns.outline = async request => { read.push(request.findings); return replyTo(request); };
  h.host.topicRuns.outlineLookup = async request => `FOUND ${looked.push(request)}`;
  h.host.logs = { appendLog: () => {} };
  h.host.researchCovers = { start: () => {} };
  h.view.mapWrite.hydrate = async () => { for (const node of h.view.map.nodes) h.view.notes.set(node.id, await h.repo.readNote(node.path, h.view.map)); };
  await h.view.mapWrite.hydrate();
  const press = () => h.view.treeProof.levels.start('outline');
  await press();
  await press();
  assert.deepEqual([looked.length, [...new Set(read)]], [1, ['FOUND 1']]);
  for (const node of [h.root, ...h.kids]) await h.repo.updateNote(node.path, { summary: 'Old.', aiDetail: 'result' });
  await h.view.mapWrite.hydrate();
  await press();
  assert.equal(looked.length, 2);
});
test('a rewritten summary that broke off is written from the same look-up', async () => {
  let n = 0;
  const h = await fast({ make: raHarness, knowledge: true, children: 2 }), looked = [], read = [], [card] = h.kids;
  h.host.topicRuns.outline = async request => { read.push(request.findings); if (++n === 1) throw new Error(TIMEOUT); return new Map([[card.id, { summary: 'One short paragraph that explains the one idea, and why it is so.', preview: 'Preview.' }]]); };
  h.host.topicRuns.outlineLookup = async request => `FOUND ${looked.push(request)}`;
  h.host.logs = { appendLog: () => {} };
  h.view.mapWrite.hydrate = async () => {};
  const press = () => h.view.treeProof.levels.rewriteSummary(card.id);
  for (let i = 0; i < 3; i++) await press();
  assert.deepEqual(read, ['FOUND 1', 'FOUND 1', 'FOUND 2'], 'the third press is a new one: the second was written');
});
