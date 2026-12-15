// The hypothesis-research (argument map) feature was removed. A vault that still holds such a map opens it as an ordinary map: every
// card, no note rewritten or renamed, and what the feature stored (the map's `argumentMap` key, the notes' topic fields) stays.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const support = require('./support.cjs');
const dom = require('./support-dom.cjs');

const MAP = 'Agent Workspace/Topics/map-old/Map.md';
// [key, parent, topic-kind]: the tree the removed flow wrote (proposition, situation and a datum, conclusion, groups, hypothesis, need).
const CARDS = [
  ['prop', null, 'topic'],
  ['situation', 'prop', 'topic'],
  ['datum', 'situation', 'evidence'],
  ['conclusion', 'prop', 'conclusion'],
  ['verified', 'conclusion', 'topic'],
  ['eliminated', 'conclusion', 'topic'],
  ['hyp', 'verified', 'hypothesis'],
  ['need', 'hyp', 'evidence']
];

async function oldVault() {
  const { repo, app, contents } = support.fixture('en', { linkIndex: true });
  repo.settings = { ...support.DEFAULT_SETTINGS, language: 'en', cliModel: 'gpt-6-luna' };
  const map = { id: 'map-old', title: 'Old claim', version: 1, nodes: [], viewport: { x: 0, y: 0, zoom: 1 } };
  await repo.ensureTopicFolders('Agent Workspace/Topics/map-old');
  const ids = {};
  for (const [key, parent, topicKind] of CARDS) {
    const node = await repo.createNote(`Card ${key}`, 'gpt-6-luna', map, MAP, 'workspace', { summary: `Summary ${key}`, topicKind });
    Object.assign(node, { parentId: parent ? ids[parent] : null, x: 0, y: 0 });
    ids[key] = node.id;
    map.nodes.push(node);
  }
  // The Inspector wrote the person's verdict into the hypothesis note's frontmatter.
  const hyp = map.nodes.find(node => node.id === ids.hyp);
  contents.set(hyp.path, contents.get(hyp.path).replace(/^hypothesis-leaning: .*$/m, 'hypothesis-leaning: supports').replace(/^hypothesis-strength: .*$/m, 'hypothesis-strength: strong'));
  map.argumentMap = {
    v: 1,
    roles: { proposition: ids.prop, situation: ids.situation, conclusion: ids.conclusion, verified: ids.verified, eliminated: ids.eliminated },
    run: { runId: 'run-1', phase: 'analysis', status: 'running', researchCalls: 3 },
    situation: { data: [{ id: ids.datum, need: 'n', attempts: 1, state: 'pending' }], gate: { state: 'matched', citedData: [ids.datum] } },
    hypotheses: [{ id: ids.hyp, citedData: [], round: 1, location: 'verifying', userVerdict: 'supported', needs: [{ id: ids.need, text: 'n', addedRound: 1, state: 'pending' }] }],
    conclusion: { state: 'pending', basedOn: [], missing: [] }
  };
  await app.vault.create(MAP, support.core.serializeMap(map));
  await repo.rebuildDerivedData();
  return { repo, app, contents, ids, stored: JSON.parse(JSON.stringify(map.argumentMap)) };
}

const notesOf = contents => [...contents].filter(([file]) => file.startsWith('Agent Workspace/Topics/map-old/')).sort();

test('an old argument map opens as an ordinary map: every card, nothing written or renamed', async () => {
  const h = await oldVault();
  const before = notesOf(h.contents);
  const Plugin = support.load('main.ts', { obsidian: { ...support.obsidian, Modal: dom.makeModal(), Notice: dom.makeNotice([]) } }, { createFragment: dom.createFragment, createSvg: dom.createSvg, requestAnimationFrame: () => 0 });
  const plugin = support.withExpansionCoordinator({ repo: h.repo, settings: h.repo.settings, running: new Set(), logs: { appendLog() {} }, expansionBatches: new Map(), pendingSuggestions: new Map() });
  const view = new Plugin.VisualAgentMapView({ app: h.app }, plugin);
  Object.assign(view, { path: MAP, map: await h.repo.readMap(MAP), render() {}, refreshCard() {}, restoreCrossProxies() {}, hydrateFailedReportTargets: async () => {} });
  view.edgeLayer.drawEdges = () => {};
  view.historyTravel.updateHistoryButtons = () => {};
  view.mapCanvas.typingInField = () => false;
  await view.mapWrite.hydrate();
  assert.deepEqual([...view.map.nodes.map(node => node.id)].sort(), Object.values(h.ids).sort(), 'every card is on the map');
  assert.equal(view.notes.size, CARDS.length, 'every card has its note');
  assert.deepEqual(
    [...view.notes].filter(([, note]) => note.aiLocked).map(([id]) => id).sort(),
    Object.entries(h.ids).map(([, id]) => id).sort(),
    'the cards the old map owned stay locked against the AI'
  );
  assert.deepEqual(notesOf(h.contents), before, 'opening changes no file');
});

test('saving keeps what the removed feature stored, in the map and in the notes', async () => {
  const h = await oldVault();
  const map = await h.repo.readMap(MAP);
  map.viewport.x = 40;
  await h.repo.saveMap(MAP, map);
  assert.deepEqual(support.plain((await h.repo.readMap(MAP)).argumentMap), h.stored);
  const hyp = map.nodes.find(node => node.id === h.ids.hyp);
  assert.equal(await h.repo.updateNoteGuarded(hyp.path, { summary: 'Rewritten' }), 'written');
  const text = h.contents.get(hyp.path);
  assert.match(text, /Rewritten/, 'control: the note was saved');
  for (const line of ['topic-kind: hypothesis', 'hypothesis-leaning: supports', 'hypothesis-strength: strong'])
    assert.ok(text.includes(line), line);
});

test('an old data.json that still has experimentalArgumentMap loads', () => {
  const { settingsFromSaved } = support.load('settings-from-saved.ts');
  const loaded = settingsFromSaved({ experimentalArgumentMap: true, language: 'en' });
  assert.equal(loaded.language, 'en');
});

test('unsent AI card prompts in data.json survive a load', () => {
  const { settingsFromSaved } = support.load('settings-from-saved.ts');
  assert.deepEqual(support.plain(settingsFromSaved({ livingEditorDrafts: { a: 'half typed' } }).livingEditorDrafts), { a: 'half typed' });
});
