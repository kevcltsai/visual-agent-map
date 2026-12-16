// General research writes the note and ignores the reply's child suggestions.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { core, fixture, DEFAULT_SETTINGS, obsidian, withExpansionCoordinator, until, attachTopicRuns, load } = require('./support.cjs');
const { makeService } = require('./support-replay.cjs');

const MAP = 'Agent Workspace/Topics/map-a/Map.md';
const research = { researchMode: 'local', researchDepth: 'normal', visualMode: 'off', referenceGroups: [] };

async function harness() {
  const { repo, app } = fixture('en');
  const mapDoc = { id: 'map-a', title: 'map-a', version: 1, nodes: [], viewport: { x: 0, y: 0, zoom: 1 } };
  await repo.ensureTopicFolders('Agent Workspace/Topics/map-a');
  await app.vault.create(MAP, core.serializeMap({ ...mapDoc }));
  const node = await repo.createNote('Swing plane', 'gpt-6-luna', mapDoc, MAP, 'workspace', {});
  mapDoc.nodes.push(node);
  await repo.saveMap(MAP, mapDoc);
  const reply = { summary: 'S', detail: 'New detail body.', visualReferences: [], suggestions: [{ title: 'New child', task: 'dig', contribution: '' }] };
  const service = makeService({ runTask: async () => JSON.stringify(reply) }, { language: 'en', reuseModule: true });
  const settings = { ...DEFAULT_SETTINGS, language: 'en', cliModel: 'gpt-6-luna', cliReasoning: 'low' };
  let asked = 0;
  const host = withExpansionCoordinator({
    repo, settings, running: new Set(), rebuildDerivedData: async () => {},
    recordFailure: (_label, error) => String(error?.message ?? error), views: () => [], mutate: async work => work(),
    confirmAiUsage: async (_model, run) => { await run(); return true; },
    researchProgress: { get: () => undefined, begin() {}, newAttempt() {}, stage() {}, preview() {}, markSlow() {}, end() {} },
    askModel: (context, model, reasoning, signal, onExchange, accepted, ...rest) => { asked++; accepted?.(); return service.askModel(context, model, reasoning, signal, onExchange, accepted, ...rest); }
  });
  host.addChartsAfterWrite = () => {};
  repo.settings = host.settings;
  const { VisualAgentMapView } = load('main.ts', { obsidian });
  const view = new VisualAgentMapView({ app }, attachTopicRuns(host));
  view.notes = new Map([[node.id, { title: 'Swing plane' }]]);
  Object.assign(view, { path: MAP, map: mapDoc, contentEl: { querySelector: () => null }, render() {}, ancestorContext: async () => '' }); Object.assign(view.mapWrite ??= {}, { hydrate: async () => {} });
  await view.researchRun.runAgent(node, undefined, undefined, { task: 'go', ...research });
  await until(() => asked === 1 && !host.running.has(node.path));
  await until(() => true);
  return { node, read: () => repo.readNote(node.path, mapDoc) };
}

test('research reply with suggestions writes the note', async () => {
  const h = await harness();
  assert.ok((await h.read()).detail.includes('New detail body.'));
});
