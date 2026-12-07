// A call the provider refuses as overloaded (529) is sent again after a wait; the waits run at once here.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const waits = [];
let onWait = () => {};
const realSetTimeout = global.setTimeout;
// Set before support.cjs loads the product code, which takes its timers from here.
global.setTimeout = (run, ms, ...rest) => {
  if (ms !== 60_000 && ms !== 120_000) return realSetTimeout(run, ms, ...rest);
  waits.push(ms);
  onWait();
  return realSetTimeout(run, 0, ...rest);
};
const S = require('./support.cjs');
const { core, fixture, DEFAULT_SETTINGS, withExpansionCoordinator, attachTopicRuns, startResearch } = S;
const { retryOverloaded, isOverloaded } = S.load('core/overload-retry.ts');
const OVERLOADED = 'API Error: 529 Overloaded. This is a server-side issue, usually temporary';
const reset = () => { waits.length = 0; onWait = () => {}; };
/** A call that fails with the given messages in turn, then answers. */
const failing = (...messages) => {
  const call = async () => { call.count++; const message = messages.shift(); if (message) throw new Error(message); return 'ok'; };
  call.count = 0;
  return call;
};

test('only an overloaded server counts', () => {
  for (const yes of [OVERLOADED, '{"type":"overloaded_error"}']) assert.equal(isOverloaded(new Error(yes)), true, yes);
  for (const no of ['usage limit reached', 'API Error: 500', 'AI timed out', 'the shop has 529 seats', 'not logged in']) assert.equal(isOverloaded(new Error(no)), false, no);
});

test('overloaded: again after 1 minute, then after 2; a third refusal is the failure', async () => {
  reset();
  const twice = failing(OVERLOADED, OVERLOADED);
  assert.equal(await retryOverloaded(new AbortController().signal, twice), 'ok');
  assert.deepEqual([twice.count, waits], [3, [60_000, 120_000]]);
  const always = failing(OVERLOADED, OVERLOADED, OVERLOADED);
  await assert.rejects(retryOverloaded(new AbortController().signal, always), /529/);
  assert.equal(always.count, 3);
});

test('any other failure is not sent again; Stop during the wait sends nothing more', async () => {
  reset();
  const other = failing('usage limit reached');
  await assert.rejects(retryOverloaded(new AbortController().signal, other), /usage limit/);
  assert.deepEqual([other.count, waits], [1, []]);
  const controller = new AbortController(), stopped = failing(OVERLOADED);
  onWait = () => controller.abort();
  await assert.rejects(retryOverloaded(controller.signal, stopped), error => error.name === 'AbortError');
  assert.equal(stopped.count, 1);
});

test('cards that share one condensing of the sources: overloaded, they share one new condensing; another failure is kept', async () => {
  reset();
  const { sharedSourceFindings } = S.load('core/source-gateway.ts');
  const run = async call => {
    const shared = sharedSourceFindings(2, call), { signal } = new AbortController();
    return (await Promise.allSettled([1, 2].map(() => retryOverloaded(signal, () => shared(signal))))).map(one => one.value ?? one.reason.message);
  };
  const overloaded = failing(OVERLOADED);
  assert.deepEqual([await run(overloaded), overloaded.count], [['ok', 'ok'], 2]);
  const other = failing('boom');
  assert.deepEqual([await run(other), other.count], [['boom', 'boom'], 1]);
});

async function card(...messages) {
  reset();
  const MAP = 'Agent Workspace/Topics/map-a/Map.md';
  const { repo, app } = fixture('en');
  const map = { id: 'map-a', title: 'map-a', version: 1, nodes: [], viewport: { x: 0, y: 0, zoom: 1 } };
  await repo.ensureTopicFolders('Agent Workspace/Topics/map-a');
  await app.vault.create(MAP, core.serializeMap(map));
  const node = await repo.createNote('Tower', 'gpt-6-luna', map, MAP, 'workspace');
  await repo.updateNote(node.path, { prompt: 'Research the tower', detail: 'Old text.' });
  map.nodes.push(node);
  const call = failing(...messages), failures = [];
  const host = withExpansionCoordinator({
    repo, settings: { ...DEFAULT_SETTINGS, language: 'en', cliModel: 'gpt-6-luna', cliReasoning: 'low' }, running: new Set(),
    pendingSuggestions: new Map(), pendingResearchOptions: new Map(), rebuildDerivedData: async () => {},
    recordFailure: (_label, error) => String(error?.message ?? error), views: () => [], mutate: async work => work(),
    confirmAiUsage: async (_model, run) => { await run(); return true; },
    askModel: async (_context, _model, _reasoning, _signal, _exchange, accepted) => {
      accepted?.(); await call();
      return { summary: 'AI summary', detail: 'New text.', visualReferences: [], suggestions: [], sourceUrls: [] };
    }
  });
  repo.settings = host.settings;
  attachTopicRuns(host);
  const status = [];
  onWait = () => status.push(host.running.has(node.path));
  const handle = await startResearch(host, node, { map, request: { task: 'go', researchMode: 'local', researchDepth: 'fast', visualMode: 'off', referenceGroups: [] }, failed: message => failures.push(message) });
  await handle?.finished;
  return { note: await repo.readNote(node.path, map), calls: call.count, failures, status };
}

test('a card refused as overloaded stays running through the wait and is written by the next call', async () => {
  const { note, calls, failures, status } = await card(OVERLOADED);
  assert.deepEqual([calls, failures, status], [2, [], [true]]);
  assert.equal(note.status, 'completed');
  assert.match(note.detail, /New text/);
});

test('a card that stays overloaded fails after three calls and keeps its text', async () => {
  const { note, calls, failures } = await card(OVERLOADED, OVERLOADED, OVERLOADED);
  assert.deepEqual([calls, failures.length, note.status], [3, 1, 'error']);
  assert.match(note.detail, /Old text/);
});
